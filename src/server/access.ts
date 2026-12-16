import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmod, link, lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DeviceSessions } from './device-sessions.ts';

declare module 'fastify' {
  interface FastifyRequest {
    deviceSessionId?: string;
    remoteDesktop?: boolean;
  }
}

const token = /^[A-Za-z0-9_-]{43}$/;

async function localKey(dataRoot: string, name: 'access-key' | 'trace-key') {
  const path = join(dataRoot, name);
  if (!token.test(await readFile(path, 'utf8').catch(() => ''))) {
    await mkdir(dataRoot, { recursive: true, mode: 0o700 });
    const draft = `${path}.${randomUUID()}`;
    await writeFile(draft, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 });
    await link(draft, path)
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      })
      .finally(() => rm(draft, { force: true }));
  }
  const info = await lstat(path);
  const key = info.isFile() ? await readFile(path, 'utf8') : '';
  if (!token.test(key)) throw new Error(`Delete ${path} and restart Nod.`);
  if (info.mode & 0o077) await chmod(path, 0o600);
  return key;
}

export const accessKey = (dataRoot: string) => localKey(dataRoot, 'access-key');
export const traceKey = (dataRoot: string) => localKey(dataRoot, 'trace-key');

export const accessCookie = (port: number) => `nod-access-${port}`;

export const formatAccessCookie = (port: number, value: string, secure: boolean) =>
  `${accessCookie(port)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=34560000${secure ? '; Secure' : ''}`;

export const clearAccessCookie = (port: number, secure: boolean) =>
  `${accessCookie(port)}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;

export function registerLocalAccess(
  app: FastifyInstance,
  port: number,
  access: {
    key: string;
    desktop?: boolean;
    origin?: string;
    remoteOrigin?: string;
    bearer?: boolean;
    deviceSessions?: DeviceSessions;
  },
) {
  if (!app.hasRequestDecorator('deviceSessionId'))
    app.decorateRequest('deviceSessionId', undefined);
  if (!app.hasRequestDecorator('remoteDesktop')) app.decorateRequest('remoteDesktop', false);
  const desktop = access.desktop === true;
  const localHost = `127.0.0.1:${port}`;
  const localOrigin = `http://127.0.0.1:${port}`;
  const origin = access.origin ? new URL(access.origin) : undefined;
  const remoteOrigin = desktop && access.remoteOrigin ? new URL(access.remoteOrigin) : undefined;
  if (
    remoteOrigin &&
    (remoteOrigin.protocol !== 'https:' ||
      ['localhost', '127.0.0.1', '[::1]', '::1'].includes(remoteOrigin.hostname))
  )
    throw new Error('Desktop remote access requires a non-loopback HTTPS origin.');
  const loopbackOrigin =
    !desktop &&
    origin?.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  const hosts = new Set(
    desktop
      ? remoteOrigin
        ? [localHost, remoteOrigin.host]
        : [localHost]
      : loopbackOrigin
        ? ['localhost', '127.0.0.1', '[::1]'].map((name) => {
            const url = new URL(origin.origin);
            url.hostname = name;
            return url.host;
          })
        : origin
          ? [origin.host]
          : ['localhost', '127.0.0.1', '[::1]'].map(
              (name) => new URL(`http://${name}:${port}`).host,
            ),
  );
  const isRemoteDesktop = (request: FastifyRequest) =>
    Boolean(remoteOrigin && request.headers.host === remoteOrigin.host);
  const expected = Buffer.from(access.key);
  const cookie = accessCookie(port);
  const matches = (value: unknown) => {
    const actual = typeof value === 'string' ? Buffer.from(value) : undefined;
    return !!actual && actual.length === expected.length && timingSafeEqual(actual, expected);
  };
  const cookieToken = (request: FastifyRequest) =>
    request.headers.cookie
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${cookie}=`))
      ?.slice(cookie.length + 1);
  const authenticate = async (request: FastifyRequest) => {
    if (desktop) {
      if (isRemoteDesktop(request)) {
        if (!access.deviceSessions) return false;
        const presented = cookieToken(request);
        if (!presented) return false;
        const verified = await access.deviceSessions.verify(presented);
        if (!verified) return false;
        request.deviceSessionId = verified.id;
        request.remoteDesktop = true;
        return true;
      }
      return matches(request.headers['x-nod-desktop-token']);
    }
    if (access.bearer && request.headers.authorization !== undefined)
      return matches(/^Bearer ([^\s]+)$/i.exec(request.headers.authorization)?.[1]);
    const presented = cookieToken(request);
    if (!presented) return false;
    if (access.deviceSessions) {
      const verified = await access.deviceSessions.verify(presented);
      if (verified) {
        request.deviceSessionId = verified.id;
        return true;
      }
    }
    return matches(presented);
  };
  const pages = new Set([
    '/',
    '/pair',
    '/tasks',
    '/memory',
    '/usage',
    '/vault',
    '/artifacts',
    '/trust',
    '/apps',
    '/onboarding',
    '/connected.html',
    '/channels',
    '/settings',
    '/settings/models',
    '/settings/apps',
    '/settings/memory',
    '/settings/skills',
    '/settings/devices',
    '/settings/notifications',
    '/settings/voice',
    '/settings/computer-use',
    '/settings/privacy',
    '/browser',
    '/privacy',
    '/privacy/',
  ]);
  app.addHook('onRequest', async (request, reply) => {
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('Cache-Control', 'no-store')
      .header('Content-Security-Policy', "frame-ancestors 'none'");
    const path = request.url.split('?')[0];
    if (!hosts.has(request.headers.host || ''))
      return reply.code(403).send({ error: 'This host is not permitted.' });
    const remoteDesktop = isRemoteDesktop(request);
    if (
      !desktop &&
      request.method === 'POST' &&
      ['/api/webhooks/composio', '/api/webhooks/telegram', '/api/webhooks/whatsapp'].includes(path)
    )
      return;
    if (!desktop && request.method === 'GET' && path === '/api/webhooks/whatsapp') return;
    if (request.headers.origin) {
      let requested: URL;
      try {
        requested = new URL(request.headers.origin);
      } catch {
        return reply.code(403).send({ error: 'Invalid origin.' });
      }
      if (desktop) {
        if (request.headers.origin !== (remoteDesktop ? remoteOrigin!.origin : localOrigin))
          return reply.code(403).send({ error: 'This origin is not permitted.' });
      } else if (
        origin && !loopbackOrigin
          ? request.headers.origin !== origin.origin
          : requested.protocol !== 'http:' ||
            request.headers.origin !== requested.origin ||
            !hosts.has(requested.host)
      )
        return reply.code(403).send({ error: 'This origin is not permitted.' });
    }
    if (remoteDesktop && (path === '/api/desktop' || path.startsWith('/api/desktop/')))
      return reply.code(403).send({ error: 'This endpoint is only available in the desktop app.' });
    if (desktop && !remoteDesktop && path === '/api/access/pair')
      return reply.code(403).send({ error: 'Pair devices from the remote HTTPS address.' });
    const pageNavigation =
      request.method === 'GET' &&
      (pages.has(path) ||
        /^\/payments\/[A-Za-z0-9_-]+\/?$/.test(path) ||
        /^\/bot\/[A-Za-z0-9_-]+\/?$/.test(path)) &&
      request.headers['sec-fetch-mode'] === 'navigate' &&
      request.headers['sec-fetch-dest'] === 'document';
    const state = new URLSearchParams(request.url.split('?')[1]).getAll('state');
    const appCallback =
      !remoteDesktop &&
      request.method === 'GET' &&
      ['/api/apps/callback', '/api/models/oauth/callback'].includes(path) &&
      state.length === 1 &&
      token.test(state[0]);
    const connectionBridge =
      !desktop &&
      ['GET', 'POST'].includes(request.method) &&
      /^\/api\/apps\/connect\/[A-Za-z0-9_-]{43}$/.test(request.url);
    const signIn = desktop
      ? remoteDesktop && request.method === 'POST' && path === '/api/access/pair'
      : request.method === 'POST' && ['/api/access', '/api/access/pair'].includes(path);
    if (signIn) await authenticate(request);
    const open =
      appCallback ||
      connectionBridge ||
      signIn ||
      ((!desktop || remoteDesktop) && request.method === 'GET' && path === '/api/privacy');
    if (
      !open &&
      (path === '/api' ||
        path.startsWith('/api/') ||
        request.routeOptions.url?.startsWith('/api/')) &&
      !(await authenticate(request))
    )
      return reply.code(401).send({
        ...(remoteDesktop ? { code: 'pairing_required' } : {}),
        error: remoteDesktop
          ? 'Pair this device from Settings → Devices in the Nod desktop app.'
          : desktop
            ? 'Open Nod in the desktop app.'
            : access.bearer
              ? 'Enter your server authentication token.'
              : 'Open Nod from the link in your terminal.',
      });
    if (
      request.headers['sec-fetch-site'] === 'cross-site' &&
      !appCallback &&
      !pageNavigation &&
      !(
        connectionBridge &&
        request.method === 'GET' &&
        request.headers['sec-fetch-mode'] === 'navigate' &&
        request.headers['sec-fetch-dest'] === 'document'
      )
    )
      return reply.code(403).send({ error: 'Cross-site requests are not permitted.' });
  });
  app.addHook('onSend', async (request, reply, payload) => {
    if (
      (request.method === 'GET' || request.method === 'HEAD') &&
      reply.statusCode >= 200 &&
      reply.statusCode < 400
    ) {
      const path = request.url.split('?')[0];
      if (path === '/sw.js' || path === '/manifest.webmanifest' || path === '/offline.html') {
        reply.header('Cache-Control', 'no-cache');
      } else if (path.startsWith('/assets/')) {
        reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      }
    }
    return payload;
  });
  if (!desktop)
    app.post('/api/access', { bodyLimit: 4096 }, async (request, reply) => {
      const body = request.body as { key?: unknown; standalone?: unknown } | undefined;
      if (!matches(body?.key))
        return reply.code(401).send({ error: 'This link is no longer valid.' });
      if (request.deviceSessionId) return reply.code(204).send();
      const value = access.deviceSessions
        ? (
            await access.deviceSessions.issue({
              userAgent: request.headers['user-agent'],
              standalone: body?.standalone === true,
            })
          ).token
        : access.key;
      return reply
        .header('Set-Cookie', formatAccessCookie(port, value, origin?.protocol === 'https:'))
        .code(204)
        .send();
    });
}
