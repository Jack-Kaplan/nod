(() => {
  const CACHE_NAME = 'nod-static-v2';
  const PRECACHE_URLS = [
    '/offline.html',
    '/manifest.webmanifest',
    '/icons/icon-192.png',
    '/nod-logo.png',
  ];

  function sanitizeRoute(value) {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return '/';
    try {
      const resolved = new URL(value, self.location.origin);
      if (resolved.origin !== self.location.origin) return '/';
      return `${resolved.pathname}${resolved.search}${resolved.hash}`;
    } catch {
      return '/';
    }
  }

  function isCacheable(response) {
    return (
      response.ok &&
      response.type === 'basic' &&
      !response.headers.has('set-cookie') &&
      !(response.headers.get('content-type') || '').startsWith('text/html')
    );
  }

  async function fetchAndCache(cache, request) {
    const response = await fetch(request);
    if (isCacheable(response)) {
      await cache.put(request, response.clone());
    }
    return response;
  }

  self.addEventListener('install', (event) => {
    event.waitUntil(
      caches
        .open(CACHE_NAME)
        .then((cache) => cache.addAll(PRECACHE_URLS))
        .then(() => self.skipWaiting()),
    );
  });

  self.addEventListener('activate', (event) => {
    event.waitUntil(
      caches
        .keys()
        .then((keys) =>
          Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))),
        )
        .then(() => self.clients.claim()),
    );
  });

  self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (
      url.pathname.startsWith('/api/') ||
      url.pathname.startsWith('/uploads/') ||
      url.pathname.startsWith('/payments/')
    ) {
      return;
    }
    if (request.mode === 'navigate') {
      event.respondWith(
        fetch(request).catch(async () => (await caches.match('/offline.html')) || Response.error()),
      );
      return;
    }
    if (
      url.pathname.startsWith('/assets/') ||
      url.pathname.startsWith('/fonts/') ||
      url.pathname.startsWith('/icons/') ||
      url.pathname.startsWith('/logos/')
    ) {
      const cachePromise = caches.open(CACHE_NAME);
      const networkPromise = cachePromise.then((cache) => fetchAndCache(cache, request));
      event.waitUntil(networkPromise.catch(() => {}));
      event.respondWith(
        cachePromise
          .then((cache) => cache.match(request))
          .then((cached) => cached || networkPromise),
      );
    }
  });

  self.addEventListener('push', (event) => {
    let raw = null;
    try {
      raw = event.data ? event.data.json() : null;
    } catch {
      raw = null;
    }
    const payload = raw && typeof raw === 'object' ? raw : {};
    const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title : 'Nod';
    const body =
      typeof payload.body === 'string' && payload.body.trim()
        ? payload.body
        : 'Nod has a new update.';
    const route = sanitizeRoute(payload.route);
    const tag = typeof payload.tag === 'string' && payload.tag.trim() ? payload.tag : 'nod-update';
    const unreadCount =
      typeof payload.unreadCount === 'number' && Number.isFinite(payload.unreadCount)
        ? payload.unreadCount
        : null;

    event.waitUntil(
      (async () => {
        if (unreadCount !== null && self.navigator && 'setAppBadge' in self.navigator) {
          try {
            if (unreadCount > 0) await self.navigator.setAppBadge(unreadCount);
            else if ('clearAppBadge' in self.navigator) await self.navigator.clearAppBadge();
          } catch {}
        }
        if (tag !== 'nod-test') {
          const clients = await self.clients.matchAll({
            type: 'window',
            includeUncontrolled: true,
          });
          const targetPath = new URL(route, self.location.origin).pathname;
          const focusedOnTarget = clients.some((client) => {
            if (!client.focused) return false;
            try {
              const clientUrl = new URL(client.url);
              return clientUrl.origin === self.location.origin && clientUrl.pathname === targetPath;
            } catch {
              return false;
            }
          });
          if (focusedOnTarget) return;
        }
        await self.registration.showNotification(title, {
          body,
          icon: '/icons/icon-192.png',
          badge: '/icons/icon-192.png',
          tag,
          data: { route },
        });
      })(),
    );
  });

  self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const route = sanitizeRoute(event.notification.data?.route);
    event.waitUntil(
      (async () => {
        const clients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        const sameOriginClients = clients.filter((client) => {
          try {
            return new URL(client.url).origin === self.location.origin;
          } catch {
            return false;
          }
        });
        const target = sameOriginClients.find((client) => client.focused) ?? sameOriginClients[0];
        if (target) {
          await target.focus();
          target.postMessage({ type: 'nod:open-route', route });
          return;
        }
        await self.clients.openWindow(route);
      })(),
    );
  });
})();
