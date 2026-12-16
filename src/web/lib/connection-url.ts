import type { AppSetupStatus } from '../../shared/contracts';
import { api, post } from './api';

const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

function sameInstance(url: URL, instance?: string) {
  const typed = instance ? URL.parse(instance) : null;
  if (!typed || url.port !== typed.port || url.protocol !== typed.protocol) return false;
  return (
    url.hostname === typed.hostname || (loopback.has(url.hostname) && loopback.has(typed.hostname))
  );
}

function isConnectionBridge(url: URL) {
  return (
    ((url.protocol === 'http:' &&
      url.hostname === '127.0.0.1' &&
      Boolean(url.port) &&
      /^\/[A-Za-z0-9_-]{43}$/.test(url.pathname)) ||
      ((url.protocol === 'https:' || (url.protocol === 'http:' && loopback.has(url.hostname))) &&
        /^\/api\/apps\/connect\/[A-Za-z0-9_-]{43}$/.test(url.pathname))) &&
    !url.username &&
    !url.password &&
    !url.href.includes('?') &&
    !url.href.includes('#')
  );
}

export const desktopSignInMessage = 'Open Nod on your desktop to connect this app.';

export function connectionBridge(url: URL, origin: string) {
  if (!isConnectionBridge(url)) return;
  return url.protocol === 'http:' && !loopback.has(new URL(origin).hostname)
    ? 'desktop-only'
    : 'available';
}

export function connectionUrl(value: string, origin: string, instance?: string) {
  const url = new URL(value, origin);
  if (
    !url.username &&
    !url.password &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' && (url.origin === origin || sameInstance(url, instance))))
  )
    return url.href;
  const bridge = connectionBridge(url, origin);
  if (bridge === 'desktop-only') throw new Error(desktopSignInMessage);
  if (bridge === 'available') return url.href;
  throw new Error('The sign-in address could not be verified.');
}

export async function setupLinkHash(url: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function cancelSetup(url: string) {
  void setupLinkHash(url)
    .then((hash) => post('/api/apps/setup-cancel', { hash }))
    .catch(() => {});
}

export async function readSetup(url: string, signal?: AbortSignal) {
  const hash = await setupLinkHash(url);
  const result = await api<AppSetupStatus>('/api/apps/setup-status', {
    method: 'POST',
    body: JSON.stringify({ hashes: [hash], pairingUrl: url }),
    signal: AbortSignal.any([AbortSignal.timeout(10_000), ...(signal ? [signal] : [])]),
    cache: 'no-store',
  });
  return {
    completed: result.completed.includes(hash),
    app: result.apps.find((app) => app.hash === hash),
  };
}
