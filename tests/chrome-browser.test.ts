import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { createChromeBrowser, isChromeAction } from '../src/server/chrome-browser.ts';
import { isPublicHttpUrl } from '../src/shared/public-address.ts';

function fakePool(options: { originSource?: string } = {}) {
  let enabled = false;
  let allowAllSites = true;
  let allowedHosts: string[] = [];
  const originSource = options.originSource ?? 'user';

  return {
    setOriginSource(next: string) {
      options.originSource = next;
    },
    async query(sql: string, params: unknown[] = []) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      if (
        normalized.includes(
          'SELECT chrome_browser, chrome_allow_all_sites, chrome_allowed_hosts FROM preferences',
        )
      ) {
        return {
          rows: [
            {
              chrome_browser: enabled,
              chrome_allow_all_sites: allowAllSites,
              chrome_allowed_hosts: [...allowedHosts],
            },
          ],
        };
      }
      if (normalized.includes('INSERT INTO preferences(owner_id, chrome_browser)')) {
        enabled = typeof params[1] === 'boolean' ? params[1] : true;
        return { rows: [] };
      }
      if (normalized.includes('INSERT INTO preferences(owner_id, chrome_allow_all_sites)')) {
        allowAllSites = typeof params[1] === 'boolean' ? params[1] : true;
        return { rows: [] };
      }
      if (normalized.includes('INSERT INTO preferences(owner_id, chrome_allowed_hosts)')) {
        allowedHosts = Array.isArray(params[1]) ? [...(params[1] as string[])] : [];
        return { rows: [] };
      }
      if (normalized.includes('FROM turns')) {
        const src = options.originSource ?? originSource;
        return {
          rows: [
            {
              id: params[0],
              parent_turn_id: null,
              source: src,
              message_id: src === 'user' ? 'msg-1' : null,
              proactive: false,
            },
          ],
        };
      }
      return { rows: [] };
    },
  };
}

test('isPublicHttpUrl enforces public http/https addresses only', () => {
  assert.equal(isPublicHttpUrl('https://vercel.com/billing').ok, true);
  assert.equal(isPublicHttpUrl('http://127.0.0.1:8080').ok, false);
  assert.equal(isPublicHttpUrl('http://localhost').ok, false);
  assert.equal(isPublicHttpUrl('http://10.1.2.3').ok, false);
  assert.equal(isPublicHttpUrl('http://192.168.0.1').ok, false);
  assert.equal(isPublicHttpUrl('http://[::1]').ok, false);
  assert.equal(isPublicHttpUrl('http://intranet').ok, false);
  assert.equal(isPublicHttpUrl('file:///Users/test/secret.txt').ok, false);
  assert.equal(isPublicHttpUrl('chrome://settings').ok, false);
});

test('chrome browser enforces site allowlist, owner-only turns, tab binding, and stop/disconnect', async () => {
  const pool = fakePool();
  const bridgeCalls: Array<Record<string, unknown>> = [];
  let connected = true;
  let currentUrl = 'https://vercel.com/billing';

  const chrome = createChromeBrowser(pool as never, 'owner-1', {
    chrome: {
      async request(req) {
        bridgeCalls.push(req);
        if (req.op === 'status') {
          return {
            chromeInstalled: true,
            nativeHostRegistered: true,
            connected,
            extensionVersion: '0.1.0',
            profileName: 'Chrome',
            activeTab: connected
              ? { tabId: 7, url: currentUrl, host: 'vercel.com', title: 'Billing' }
              : null,
            installUrl: 'https://chromewebstore.google.com/detail/nod',
          };
        }
        if (req.op === 'connect') return { opened: true };
        if (req.op === 'disconnect') {
          connected = false;
          return { disconnected: true };
        }
        if (req.op === 'stop') return { stopped: true };
        if (req.op === 'open') return { tabId: 7, url: req.url, title: 'Billing' };
        if (req.op === 'snapshot') {
          return {
            tabId: req.tabId,
            url: currentUrl,
            origin: new URL(currentUrl).origin,
            title: 'Billing',
            text: 'Current spend $48.00',
            controls: [{ ref: '@c:e1', role: 'button', label: 'Download invoice' }],
          };
        }
        if (req.op === 'click') return { tabId: req.tabId, ok: true, url: currentUrl };
        return {};
      },
    },
  });

  const app = Fastify();
  chrome.registerRoutes(app);

  assert.equal(isChromeAction('CHROME_OPEN'), true);
  assert.equal(isChromeAction('COMPUTER_OPEN'), false);

  const initial = (await app.inject({ method: 'GET', url: '/api/chrome-browser' })).json();
  assert.equal(initial.available, true);
  assert.equal(initial.enabled, false);
  assert.equal(initial.allowAllSites, true);

  const enabledRes = (
    await app.inject({ method: 'PATCH', url: '/api/chrome-browser', payload: { enabled: true } })
  ).json();
  assert.equal(enabledRes.enabled, true);
  assert.equal(enabledRes.allowAllSites, true);

  const turn = { threadId: 'thread-1', turnId: 'turn-1' };

  await assert.rejects(
    chrome.prepare(turn, 'CHROME_OPEN', { url: 'http://127.0.0.1:9222' }),
    /POLICY_DENIED/,
  );

  const defaultOpen = await chrome.prepare(turn, 'CHROME_OPEN', {
    url: 'https://vercel.com/billing',
  });
  assert.equal(defaultOpen.host, 'vercel.com');

  const restrictedRes = (
    await app.inject({
      method: 'PATCH',
      url: '/api/chrome-browser',
      payload: { allowAllSites: false },
    })
  ).json();
  assert.equal(restrictedRes.allowAllSites, false);

  await assert.rejects(
    chrome.prepare(turn, 'CHROME_OPEN', { url: 'https://vercel.com/billing' }),
    /SITE_ACCESS_REQUIRED/,
  );

  const badHost = await app.inject({
    method: 'POST',
    url: '/api/chrome-browser/allow-host',
    payload: { host: '127.0.0.1', mode: 'always' },
  });
  assert.equal(badHost.statusCode, 400);

  const allowed = (
    await app.inject({
      method: 'POST',
      url: '/api/chrome-browser/allow-host',
      payload: { host: 'vercel.com', mode: 'always' },
    })
  ).json();
  assert.deepEqual(allowed.allowedHosts, ['vercel.com']);

  const preparedOpen = await chrome.prepare(turn, 'CHROME_OPEN', {
    url: 'https://vercel.com/billing',
  });
  const opened = await chrome.execute(turn, 'CHROME_OPEN', preparedOpen);
  assert.equal(opened.tabId, 7);

  await assert.rejects(
    chrome.prepare(turn, 'CHROME_CLICK', { tabId: 7, ref: '@c:e1' }),
    /Take a Chrome snapshot/,
  );

  const snap = await chrome.execute(turn, 'CHROME_SNAPSHOT', { tabId: 7 });
  assert.equal(snap.title, 'Billing');

  const preparedClick = await chrome.prepare(turn, 'CHROME_CLICK', { tabId: 7, ref: '@c:e1' });
  const clicked = await chrome.execute(turn, 'CHROME_CLICK', preparedClick);
  assert.equal(clicked.ok, true);

  currentUrl = 'https://vercel.com/settings';
  await chrome.execute(turn, 'CHROME_SNAPSHOT', { tabId: 7 });
  await assert.rejects(
    chrome.execute(turn, 'CHROME_CLICK', preparedClick),
    /Chrome tab changed since approval/,
  );

  pool.setOriginSource('schedule');
  await assert.rejects(
    chrome.prepare(turn, 'CHROME_OPEN', { url: 'https://vercel.com/billing' }),
    /requests you started/,
  );
  pool.setOriginSource('user');

  const removed = (
    await app.inject({
      method: 'DELETE',
      url: '/api/chrome-browser/allow-host',
      payload: { host: 'vercel.com' },
    })
  ).json();
  assert.deepEqual(removed.allowedHosts, []);

  await assert.rejects(
    chrome.prepare(turn, 'CHROME_OPEN', { url: 'https://vercel.com/billing' }),
    /SITE_ACCESS_REQUIRED/,
  );

  await app.inject({ method: 'POST', url: '/api/chrome-browser/disconnect' });
  assert.equal(
    bridgeCalls.some((c) => c.op === 'disconnect'),
    true,
  );
  await app.close();
});
