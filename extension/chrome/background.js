import { checkPublicHttpUrl } from './url-guard.js';

const HOST_NAME = 'com.nod.chrome';
let port = null;
let connected = false;
let disconnectedByUser = false;
let reconnectTimer = null;
let reconnectDelayMs = 1000;
let nodGroupId = null;
let activeTab = null;
const managedTabs = new Set();
const takenOverTabs = new Set();

function extensionVersion() {
  return chrome.runtime.getManifest().version;
}

function send(message) {
  if (!port) return;
  try {
    port.postMessage(message);
  } catch {
    connected = false;
  }
}

function scheduleReconnect() {
  if (disconnectedByUser || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectNative();
  }, reconnectDelayMs);
  reconnectDelayMs = Math.min(reconnectDelayMs * 2, 15000);
}

function connectNative() {
  if (disconnectedByUser || port) return;
  try {
    port = chrome.runtime.connectNative(HOST_NAME);
    connected = true;
    reconnectDelayMs = 1000;
    send({
      type: 'hello',
      extensionId: chrome.runtime.id,
      version: extensionVersion(),
      profileName: 'Chrome',
    });
    port.onMessage.addListener((message) => {
      void handleHostMessage(message);
    });
    port.onDisconnect.addListener(() => {
      port = null;
      connected = false;
      activeTab = null;
      scheduleReconnect();
    });
  } catch {
    port = null;
    connected = false;
    scheduleReconnect();
  }
}

async function ensureNodGroup(tabId) {
  try {
    if (nodGroupId !== null) {
      await chrome.tabs.group({ groupId: nodGroupId, tabIds: [tabId] });
      return;
    }
    nodGroupId = await chrome.tabs.group({ tabIds: [tabId] });
    await chrome.tabGroups.update(nodGroupId, { title: 'Nod', color: 'blue', collapsed: false });
  } catch {
    nodGroupId = null;
  }
}

async function waitForTabComplete(tabId, timeoutMs = 15000) {
  const existing = await chrome.tabs.get(tabId);
  if (existing.status === 'complete') return existing;
  return new Promise((resolve) => {
    const timer = setTimeout(async () => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve(await chrome.tabs.get(tabId).catch(() => existing));
    }, timeoutMs);
    function onUpdated(id, info, tab) {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve(tab);
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

function assertTabAccessible(tab) {
  if (!tab || typeof tab.id !== 'number') throw new Error('Tab is no longer open.');
  if (takenOverTabs.has(tab.id)) {
    throw new Error('OWNER_ACTIVE: You took over this tab. Resume before Nod continues.');
  }
  const checked = checkPublicHttpUrl(tab.url || '');
  if (!checked.ok) throw new Error(`POLICY_DENIED: ${checked.reason}`);
  return checked;
}

async function snapshotTab(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const checked = assertTabAccessible(tab);
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const sensitiveAutocomplete = /password|cc-|one-time-code|current-password|new-password/i;
      const isSensitive = (el) => {
        if (!(el instanceof HTMLElement)) return false;
        if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'password') return true;
        const ac = el.getAttribute('autocomplete') || '';
        return sensitiveAutocomplete.test(ac);
      };
      const selector =
        'a[href],button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="menuitem"],[role="tab"]';
      const nodes = Array.from(document.querySelectorAll(selector));
      const controls = [];
      let index = 0;
      for (const el of nodes) {
        if (controls.length >= 120) break;
        if (!(el instanceof HTMLElement)) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        if (isSensitive(el)) continue;
        index += 1;
        const ref = `@c:e${index}`;
        el.dataset.nodRef = ref;
        const tag = el.tagName.toLowerCase();
        const role = el.getAttribute('role') || tag;
        const label = (
          el.getAttribute('aria-label') ||
          el.textContent ||
          el.getAttribute('placeholder') ||
          el.getAttribute('name') ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120);
        const value =
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement
            ? String(el.value || '').slice(0, 120)
            : undefined;
        controls.push({ ref, role, label, value });
      }
      const text = (document.body?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 8000);
      return {
        title: document.title || '',
        url: location.href,
        origin: location.origin,
        text,
        controls,
      };
    },
  });
  activeTab = {
    id: tabId,
    url: checked.url,
    host: checked.host,
    title: result?.title || tab.title || '',
  };
  return { tabId, ...result };
}

async function performControlAction(tabId, ref, kind, payload) {
  const tab = await chrome.tabs.get(tabId);
  const checked = assertTabAccessible(tab);
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    args: [ref, kind, payload || {}],
    func: (targetRef, actionKind, data) => {
      const el = document.querySelector(`[data-nod-ref="${CSS.escape(targetRef)}"]`);
      if (!(el instanceof HTMLElement))
        return { error: 'STALE_REF: Control is no longer on the page.' };
      if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'password') {
        return { error: 'POLICY_DENIED: Nod cannot interact with password fields.' };
      }
      const ac = el.getAttribute('autocomplete') || '';
      if (/password|cc-|one-time-code/i.test(ac)) {
        return { error: 'POLICY_DENIED: Nod cannot interact with sensitive fields.' };
      }
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      if (actionKind === 'click') {
        el.click();
        return { ok: true, url: location.href, title: document.title || '' };
      }
      if (actionKind === 'type') {
        el.focus();
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          el.value = String(data.text || '');
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (el.isContentEditable) {
          el.textContent = String(data.text || '');
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return { ok: true, url: location.href, title: document.title || '' };
      }
      if (actionKind === 'press') {
        el.focus();
        const key = String(data.key || 'Enter');
        el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        el.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
        if (key === 'Enter' && el.closest('form')) {
          el.closest('form').requestSubmit();
        }
        return { ok: true, url: location.href, title: document.title || '' };
      }
      return { error: 'Unsupported action.' };
    },
  });
  if (result?.error) throw new Error(result.error);
  activeTab = {
    id: tabId,
    url: result?.url || checked.url,
    host: checked.host,
    title: result?.title || '',
  };
  return { tabId, ...result };
}

async function runOp(request) {
  const op = request.op;
  if (op === 'status') {
    return {
      connected,
      version: extensionVersion(),
      profileName: 'Chrome',
      activeTab,
      managedTabCount: managedTabs.size,
    };
  }
  if (op === 'tabs') {
    const all = await chrome.tabs.query({});
    return {
      tabs: all
        .filter((t) => typeof t.id === 'number' && checkPublicHttpUrl(t.url || '').ok)
        .map((t) => ({
          tabId: t.id,
          title: t.title || '',
          url: t.url || '',
          active: Boolean(t.active),
          managed: managedTabs.has(t.id),
        })),
    };
  }
  if (op === 'open') {
    const checked = checkPublicHttpUrl(String(request.url || ''));
    if (!checked.ok) throw new Error(`POLICY_DENIED: ${checked.reason}`);
    const created = await chrome.tabs.create({ url: checked.url, active: false });
    if (typeof created.id === 'number') {
      managedTabs.add(created.id);
      takenOverTabs.delete(created.id);
      await ensureNodGroup(created.id);
      const loaded = await waitForTabComplete(created.id);
      activeTab = {
        id: created.id,
        url: loaded.url || checked.url,
        host: checked.host,
        title: loaded.title || '',
      };
      return { tabId: created.id, url: loaded.url || checked.url, title: loaded.title || '' };
    }
    throw new Error('Chrome could not open a tab.');
  }
  if (op === 'navigate') {
    const tabId = Number(request.tabId);
    const checked = checkPublicHttpUrl(String(request.url || ''));
    if (!checked.ok) throw new Error(`POLICY_DENIED: ${checked.reason}`);
    takenOverTabs.delete(tabId);
    await chrome.tabs.update(tabId, { url: checked.url });
    const loaded = await waitForTabComplete(tabId);
    activeTab = {
      id: tabId,
      url: loaded.url || checked.url,
      host: checked.host,
      title: loaded.title || '',
    };
    return { tabId, url: loaded.url || checked.url, title: loaded.title || '' };
  }
  if (op === 'snapshot') return snapshotTab(Number(request.tabId));
  if (op === 'click')
    return performControlAction(Number(request.tabId), String(request.ref || ''), 'click');
  if (op === 'type') {
    return performControlAction(Number(request.tabId), String(request.ref || ''), 'type', {
      text: request.text,
    });
  }
  if (op === 'press') {
    return performControlAction(Number(request.tabId), String(request.ref || ''), 'press', {
      key: request.key,
    });
  }
  if (op === 'focus') {
    const tabId = Number(request.tabId);
    const tab = await chrome.tabs.update(tabId, { active: true });
    if (typeof tab?.windowId === 'number') {
      await chrome.windows.update(tab.windowId, { focused: true });
    }
    return { tabId, focused: true };
  }
  if (op === 'close') {
    const tabId = Number(request.tabId);
    if (!managedTabs.has(tabId)) {
      throw new Error('POLICY_DENIED: Nod can only close tabs it opened.');
    }
    managedTabs.delete(tabId);
    takenOverTabs.delete(tabId);
    await chrome.tabs.remove(tabId);
    if (activeTab?.id === tabId) activeTab = null;
    return { closed: true, tabId };
  }
  if (op === 'stop' || op === 'cancel') {
    activeTab = null;
    return { stopped: true };
  }
  if (op === 'disconnect') {
    disconnectedByUser = true;
    activeTab = null;
    if (port) {
      port.disconnect();
      port = null;
    }
    connected = false;
    return { disconnected: true };
  }
  throw new Error(`Unknown Chrome operation: ${String(op)}`);
}

async function handleHostMessage(message) {
  if (!message || typeof message.id !== 'string') return;
  try {
    const result = await runOp(message.request || {});
    send({ type: 'response', id: message.id, result });
  } catch (error) {
    send({
      type: 'response',
      id: message.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  managedTabs.delete(tabId);
  takenOverTabs.delete(tabId);
  if (activeTab?.id === tabId) activeTab = null;
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'popup_status') {
    sendResponse({
      connected,
      disconnectedByUser,
      version: extensionVersion(),
      activeTab,
    });
    return true;
  }
  if (msg?.type === 'popup_stop') {
    activeTab = null;
    send({ type: 'event', event: 'stopped' });
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === 'popup_disconnect') {
    disconnectedByUser = true;
    activeTab = null;
    if (port) {
      port.disconnect();
      port = null;
    }
    connected = false;
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === 'popup_reconnect') {
    disconnectedByUser = false;
    connectNative();
    sendResponse({ ok: true });
    return true;
  }
  return false;
});

chrome.runtime.onInstalled.addListener(() => {
  disconnectedByUser = false;
  connectNative();
});

chrome.runtime.onStartup.addListener(() => {
  connectNative();
});

connectNative();
