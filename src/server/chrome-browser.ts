import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { ChromeBridge } from '../ports/chrome.ts';
import { isPublicHttpUrl } from '../shared/public-address.ts';
import { IntegrationError } from './integration-connection.ts';
import { assertStartedByOwner as startedByOwner, type OwnedTurn } from './owner-started.ts';

type Query = Pick<Pool, 'query'>;

const hostLimit = 100;
const tabId = z.number().int().positive();
const ref = z
  .string()
  .regex(/^@c:e\d{1,5}$/, 'Use a ref like @c:e12 from your latest Chrome snapshot.');
const urlString = z.string().trim().min(1).max(2048);

const schemas = {
  CHROME_STATUS: z.object({}).strict(),
  CHROME_TABS: z.object({}).strict(),
  CHROME_OPEN: z.object({ url: urlString }).strict(),
  CHROME_NAVIGATE: z.object({ tabId, url: urlString }).strict(),
  CHROME_SNAPSHOT: z.object({ tabId }).strict(),
  CHROME_CLICK: z.object({ tabId, ref }).strict(),
  CHROME_TYPE: z.object({ tabId, ref, text: z.string().max(10_000) }).strict(),
  CHROME_PRESS: z.object({ tabId, ref, key: z.string().min(1).max(40).default('Enter') }).strict(),
  CHROME_FOCUS: z.object({ tabId }).strict(),
  CHROME_CLOSE: z.object({ tabId }).strict(),
};

type Action = keyof typeof schemas;

const observing = new Set<Action>(['CHROME_STATUS', 'CHROME_TABS', 'CHROME_SNAPSHOT']);
const targeted = new Set<Action>(['CHROME_CLICK', 'CHROME_TYPE', 'CHROME_PRESS']);

export const chromeInternalArgs = ['tabId', 'ref', 'tabBinding'];
export const chromeRequestArgs = [...chromeInternalArgs, 'pageContext'];

export function isChromeAction(action: string): action is Action {
  return Object.hasOwn(schemas, action);
}

function normalizeHost(raw: string): string {
  const trimmed =
    raw
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .split('/')[0] ?? '';
  const withoutPort = trimmed.split(':')[0] ?? '';
  const checked = isPublicHttpUrl(`https://${withoutPort}`);
  if (!checked.ok) throw new IntegrationError(checked.reason, 400);
  return checked.host;
}

function unavailable() {
  return new IntegrationError('Chrome browser access works in the Nod desktop app.', 503);
}

function disabled() {
  return new IntegrationError(
    'Chrome browser access is turned off. Turn it on in Settings > Computer use to let Nod use your Chrome browser.',
    403,
  );
}

function notRun(message: string, status = 409) {
  return Object.assign(new IntegrationError(message, status), { notRun: true });
}

type BoundSnapshot = {
  tabId: number;
  url: string;
  origin: string;
  host: string;
  title: string;
  controls: Map<string, { role: string; label: string }>;
};

export function createChromeBrowser(
  pool: Query,
  ownerId: string,
  options: { chrome?: ChromeBridge } = {},
) {
  const { chrome } = options;
  let access = new AbortController();
  const onceHosts = new Set<string>();
  const snapshots = new Map<string, BoundSnapshot>();

  const snapshotKey = (turnId: string, id: number) => `${turnId}:${id}`;

  async function preferences() {
    const row = (
      await pool.query<{
        chrome_browser: boolean;
        chrome_allow_all_sites: boolean;
        chrome_allowed_hosts: string[];
      }>(
        'SELECT chrome_browser, chrome_allow_all_sites, chrome_allowed_hosts FROM preferences WHERE owner_id=$1',
        [ownerId],
      )
    ).rows[0];
    return {
      enabled: row?.chrome_browser ?? false,
      allowAllSites: row?.chrome_allow_all_sites ?? true,
      allowedHosts: row?.chrome_allowed_hosts ?? [],
    };
  }

  function hostAllowed(
    host: string,
    prefs: { allowAllSites: boolean; allowedHosts: string[] },
  ): boolean {
    return prefs.allowAllSites || prefs.allowedHosts.includes(host) || onceHosts.has(host);
  }

  async function assertHostAllowed(host: string) {
    const prefs = await preferences();
    if (!prefs.enabled) throw disabled();
    if (!hostAllowed(host, prefs)) {
      throw notRun(
        `SITE_ACCESS_REQUIRED: Allow Nod to use ${host} before accessing it in Chrome.`,
        403,
      );
    }
  }

  async function status() {
    const prefs = await preferences();
    if (!chrome) {
      return {
        available: false,
        enabled: false,
        allowAllSites: true,
        chromeInstalled: false,
        nativeHostRegistered: false,
        connected: false,
        extensionVersion: null,
        profileName: null,
        activeTab: null,
        installUrl: null,
        allowedHosts: [],
        onceHosts: [],
      };
    }
    const bridge: Record<string, unknown> = await chrome
      .request({ op: 'status' })
      .catch(() => ({}));
    return {
      available: true,
      enabled: prefs.enabled,
      allowAllSites: prefs.allowAllSites,
      chromeInstalled: Boolean(bridge.chromeInstalled),
      nativeHostRegistered: Boolean(bridge.nativeHostRegistered),
      connected: Boolean(bridge.connected),
      extensionVersion:
        typeof bridge.extensionVersion === 'string' ? bridge.extensionVersion : null,
      profileName: typeof bridge.profileName === 'string' ? bridge.profileName : null,
      activeTab: bridge.activeTab && typeof bridge.activeTab === 'object' ? bridge.activeTab : null,
      installUrl: typeof bridge.installUrl === 'string' ? bridge.installUrl : null,
      allowedHosts: prefs.allowedHosts,
      onceHosts: [...onceHosts].sort(),
    };
  }

  async function ensureAllowed(turn: OwnedTurn) {
    if (!chrome) throw unavailable();
    await startedByOwner(
      pool,
      ownerId,
      turn,
      'Chrome browser access works only in requests you started.',
    );
    const prefs = await preferences();
    if (!prefs.enabled) throw disabled();
    return prefs;
  }

  function combinedSignal(signal?: AbortSignal) {
    return signal ? AbortSignal.any([signal, access.signal]) : access.signal;
  }

  async function prepare(
    turn: OwnedTurn,
    action: Action,
    raw: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const parsed = schemas[action].safeParse(raw);
    if (!parsed.success) {
      throw notRun(parsed.error.issues[0]?.message ?? 'Invalid Chrome browser arguments.', 400);
    }
    const args = parsed.data as Record<string, unknown>;
    if (action === 'CHROME_STATUS') {
      await startedByOwner(
        pool,
        ownerId,
        turn,
        'Chrome browser access works only in requests you started.',
      );
      return args;
    }
    const prefs = await ensureAllowed(turn);
    signal?.throwIfAborted();
    if (action === 'CHROME_OPEN' || action === 'CHROME_NAVIGATE') {
      const checked = isPublicHttpUrl(String(args.url));
      if (!checked.ok) throw notRun(`POLICY_DENIED: ${checked.reason}`, 403);
      if (!hostAllowed(checked.host, prefs)) {
        throw notRun(
          `SITE_ACCESS_REQUIRED: Allow Nod to use ${checked.host} in Chrome before opening it.`,
          403,
        );
      }
      return { ...args, url: checked.url.toString(), host: checked.host };
    }
    if (targeted.has(action)) {
      const bound = snapshots.get(snapshotKey(turn.turnId, Number(args.tabId)));
      if (!bound) {
        throw notRun('Take a Chrome snapshot of this tab before interacting with it.', 409);
      }
      if (!hostAllowed(bound.host, prefs)) {
        throw notRun(
          `SITE_ACCESS_REQUIRED: Access to ${bound.host} was revoked. Allow it again before continuing.`,
          403,
        );
      }
      const control = bound.controls.get(String(args.ref));
      if (!control) {
        throw notRun(
          'That control was not in the latest Chrome snapshot. Take a fresh snapshot.',
          409,
        );
      }
      return {
        ...args,
        control,
        host: bound.host,
        tabBinding: { tabId: bound.tabId, origin: bound.origin, url: bound.url },
        pageContext: { title: bound.title, url: bound.url, host: bound.host },
      };
    }
    return args;
  }

  function needsCheck(action: Action): boolean {
    return !observing.has(action);
  }

  function checked(_action: Action, prepared: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(prepared)) {
      if (!chromeInternalArgs.includes(key)) out[key] = value;
    }
    return out;
  }

  async function execute(
    turn: OwnedTurn,
    action: Action,
    prepared: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (!chrome) throw unavailable();
    if (action === 'CHROME_STATUS') return status();
    const prefs = await ensureAllowed(turn);
    const sig = combinedSignal(signal);
    sig.throwIfAborted();

    if (action === 'CHROME_OPEN' || action === 'CHROME_NAVIGATE') {
      const checkedUrl = isPublicHttpUrl(String(prepared.url));
      if (!checkedUrl.ok) throw notRun(`POLICY_DENIED: ${checkedUrl.reason}`, 403);
      if (!hostAllowed(checkedUrl.host, prefs)) {
        throw notRun(
          `SITE_ACCESS_REQUIRED: Allow Nod to use ${checkedUrl.host} before continuing.`,
          403,
        );
      }
      const op = action === 'CHROME_OPEN' ? 'open' : 'navigate';
      return chrome.request(
        op === 'open'
          ? { op, url: checkedUrl.url.toString() }
          : { op, tabId: prepared.tabId, url: checkedUrl.url.toString() },
        sig,
      );
    }

    if (action === 'CHROME_TABS') {
      const res = await chrome.request({ op: 'tabs' }, sig);
      const rawTabs = Array.isArray(res.tabs) ? res.tabs : [];
      return {
        tabs: rawTabs.filter((entry) => {
          if (!entry || typeof entry !== 'object') return false;
          const url = String((entry as { url?: unknown }).url ?? '');
          const checkedUrl = isPublicHttpUrl(url);
          return checkedUrl.ok;
        }),
      };
    }

    if (action === 'CHROME_SNAPSHOT') {
      const result = await chrome.request({ op: 'snapshot', tabId: prepared.tabId }, sig);
      const checkedUrl = isPublicHttpUrl(String(result.url ?? ''));
      if (!checkedUrl.ok) throw notRun(`POLICY_DENIED: ${checkedUrl.reason}`, 403);
      await assertHostAllowed(checkedUrl.host);
      const controls = new Map<string, { role: string; label: string }>();
      if (Array.isArray(result.controls)) {
        for (const item of result.controls) {
          if (
            item &&
            typeof item === 'object' &&
            typeof (item as { ref?: unknown }).ref === 'string'
          ) {
            controls.set(String((item as { ref: string }).ref), {
              role: String((item as { role?: unknown }).role ?? ''),
              label: String((item as { label?: unknown }).label ?? ''),
            });
          }
        }
      }
      snapshots.set(snapshotKey(turn.turnId, Number(prepared.tabId)), {
        tabId: Number(prepared.tabId),
        url: checkedUrl.url.toString(),
        origin: checkedUrl.url.origin,
        host: checkedUrl.host,
        title: String(result.title ?? ''),
        controls,
      });
      return result;
    }

    if (targeted.has(action)) {
      const binding = prepared.tabBinding as
        { tabId?: number; origin?: string; url?: string } | undefined;
      if (!binding || typeof binding.tabId !== 'number' || typeof binding.url !== 'string') {
        throw notRun('Take a fresh Chrome snapshot before repeating this action.', 409);
      }
      const latest = snapshots.get(snapshotKey(turn.turnId, binding.tabId));
      if (!latest || latest.url !== binding.url || latest.origin !== binding.origin) {
        throw notRun('The Chrome tab changed since approval. Inspect it again before acting.', 409);
      }
      if (!hostAllowed(latest.host, prefs)) {
        throw notRun(`SITE_ACCESS_REQUIRED: Access to ${latest.host} was revoked.`, 403);
      }
      const op = action.slice('CHROME_'.length).toLowerCase();
      return chrome.request(
        {
          op,
          tabId: binding.tabId,
          ref: prepared.ref,
          ...(typeof prepared.text === 'string' ? { text: prepared.text } : {}),
          ...(typeof prepared.key === 'string' ? { key: prepared.key } : {}),
        },
        sig,
      );
    }

    if (action === 'CHROME_FOCUS') {
      return chrome.request({ op: 'focus', tabId: prepared.tabId }, sig);
    }
    if (action === 'CHROME_CLOSE') {
      snapshots.delete(snapshotKey(turn.turnId, Number(prepared.tabId)));
      return chrome.request({ op: 'close', tabId: prepared.tabId }, sig);
    }

    throw notRun(`Unsupported Chrome action: ${action}`, 400);
  }

  async function abortActive(reason: string) {
    access.abort(new IntegrationError(reason, 403));
    access = new AbortController();
    snapshots.clear();
  }

  function registerRoutes(app: FastifyInstance) {
    app.get('/api/chrome-browser', status);

    app.patch('/api/chrome-browser', async (request, reply) => {
      if (!chrome) return reply.code(503).send({ error: unavailable().message });
      const input = z
        .object({
          enabled: z.boolean().optional(),
          allowAllSites: z.boolean().optional(),
        })
        .strict()
        .refine((data) => data.enabled !== undefined || data.allowAllSites !== undefined, {
          message: 'Send enabled or allowAllSites as true or false.',
        })
        .safeParse(request.body);
      if (!input.success) {
        return reply.code(400).send({ error: 'Send enabled or allowAllSites as true or false.' });
      }
      if (input.data.enabled !== undefined) {
        await pool.query(
          `INSERT INTO preferences(owner_id, chrome_browser) VALUES($1, $2)
           ON CONFLICT(owner_id) DO UPDATE SET chrome_browser=EXCLUDED.chrome_browser`,
          [ownerId, input.data.enabled],
        );
        if (!input.data.enabled) {
          onceHosts.clear();
          await abortActive('Chrome browser access was turned off, so this step did not run.');
          await chrome.request({ op: 'stop' }).catch(() => {});
        }
      }
      if (input.data.allowAllSites !== undefined) {
        await pool.query(
          `INSERT INTO preferences(owner_id, chrome_allow_all_sites) VALUES($1, $2)
           ON CONFLICT(owner_id) DO UPDATE SET chrome_allow_all_sites=EXCLUDED.chrome_allow_all_sites`,
          [ownerId, input.data.allowAllSites],
        );
      }
      return status();
    });

    app.post('/api/chrome-browser/connect', async (_request, reply) => {
      if (!chrome) return reply.code(503).send({ error: unavailable().message });
      await pool.query(
        `INSERT INTO preferences(owner_id, chrome_browser) VALUES($1, true)
         ON CONFLICT(owner_id) DO UPDATE SET chrome_browser=true`,
        [ownerId],
      );
      await chrome.request({ op: 'connect' });
      return status();
    });

    app.post('/api/chrome-browser/disconnect', async (_request, reply) => {
      if (!chrome) return reply.code(503).send({ error: unavailable().message });
      onceHosts.clear();
      await abortActive('Chrome was disconnected, so this step did not run.');
      await chrome.request({ op: 'disconnect' }).catch(() => {});
      return status();
    });

    app.post('/api/chrome-browser/stop', async (_request, reply) => {
      if (!chrome) return reply.code(503).send({ error: unavailable().message });
      await abortActive('Stopped Chrome browser task.');
      await chrome.request({ op: 'stop' }).catch(() => {});
      return status();
    });

    app.post('/api/chrome-browser/allow-host', async (request, reply) => {
      if (!chrome) return reply.code(503).send({ error: unavailable().message });
      const input = z
        .object({
          host: z.string().min(1).max(255),
          mode: z.enum(['once', 'always']).default('always'),
        })
        .strict()
        .safeParse(request.body);
      if (!input.success) {
        return reply
          .code(400)
          .send({ error: 'Send a valid public host and mode (once or always).' });
      }
      let host: string;
      try {
        host = normalizeHost(input.data.host);
      } catch (error) {
        return reply
          .code(400)
          .send({ error: error instanceof Error ? error.message : 'Invalid host.' });
      }
      if (input.data.mode === 'once') {
        onceHosts.add(host);
        return status();
      }
      const current = (await preferences()).allowedHosts;
      if (!current.includes(host) && current.length >= hostLimit) {
        return reply.code(400).send({ error: `You can allow up to ${hostLimit} websites.` });
      }
      const next = current.includes(host) ? current : [...current, host].sort();
      await pool.query(
        `INSERT INTO preferences(owner_id, chrome_allowed_hosts) VALUES($1, $2)
         ON CONFLICT(owner_id) DO UPDATE SET chrome_allowed_hosts=EXCLUDED.chrome_allowed_hosts`,
        [ownerId, next],
      );
      onceHosts.delete(host);
      return status();
    });

    app.delete('/api/chrome-browser/allow-host', async (request, reply) => {
      if (!chrome) return reply.code(503).send({ error: unavailable().message });
      const input = z
        .object({ host: z.string().min(1).max(255) })
        .strict()
        .safeParse(request.body);
      if (!input.success) return reply.code(400).send({ error: 'Name the website to remove.' });
      const target = input.data.host.trim().toLowerCase();
      onceHosts.delete(target);
      const current = (await preferences()).allowedHosts;
      const next = current.filter((item) => item !== target);
      await pool.query(
        `INSERT INTO preferences(owner_id, chrome_allowed_hosts) VALUES($1, $2)
         ON CONFLICT(owner_id) DO UPDATE SET chrome_allowed_hosts=EXCLUDED.chrome_allowed_hosts`,
        [ownerId, next],
      );
      return status();
    });
  }

  return {
    available: Boolean(chrome),
    status,
    prepare,
    needsCheck,
    checked,
    execute,
    registerRoutes,
  };
}

export type ChromeBrowser = ReturnType<typeof createChromeBrowser>;
