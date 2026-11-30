const CACHE_NAME = 'navidad-magica-static-v10';
const OFFLINE_URL = '/offline';

// La pantalla sin conexión se guarda junto con sus scripts y estilos: si faltara alguno, sin internet el
// navegador mostraría el error genérico de la aplicación en lugar del aviso.
async function precacheOffline() {
  const cache = await caches.open(CACHE_NAME);
  const response = await fetch(OFFLINE_URL, { cache: 'reload' });
  if (!response.ok) throw new Error('No se pudo guardar la pantalla sin conexión.');
  const html = await response.clone().text();
  await cache.put(OFFLINE_URL, response);
  const assets = [...new Set([...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"?#]+)"/g)].map((match) => match[1]))];
  await Promise.all(assets.map((asset) => cache.add(asset).catch(() => undefined)));
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(precacheOffline());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith('navidad-magica-static-') && key !== CACHE_NAME).map((key) => caches.delete(key)),
  )).then(() => self.clients.claim()));
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

// Avisos opcionales (cupón por vencer, pista nueva). Solo se aceptan rutas internas de la app.
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const url = typeof data.url === 'string' && data.url.startsWith('/') && !data.url.startsWith('//') ? data.url : '/';
  event.waitUntil(self.registration.showNotification(data.title || 'Toque Navideño', {
    body: data.body || '',
    tag: data.tag,
    icon: '/pwa/navidad-magica-192.png',
    badge: '/pwa/navidad-magica-192.png',
    data: { url },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    const existing = windows.find((client) => client.url.startsWith(self.location.origin));
    if (existing) return existing.navigate(target).then((client) => (client || existing).focus());
    return self.clients.openWindow(target);
  }));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  // Never store participation, account, admin, redemption, or other API responses.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin') || url.pathname.startsWith('/qa')) return;

  // Esferas (QR/NFC), bases y rutas de participación: nunca se guardan, pero si alguien escanea sin conexión
  // ve la pantalla "Te quedaste sin conexión" en lugar del error del navegador.
  if (/^\/(?:centenario|uniplaza|sarmiento)\/[^/]+/.test(url.pathname) || url.pathname.startsWith('/participar/')) {
    if (request.mode === 'navigate') {
      event.respondWith(fetch(request).catch(async () => (await caches.match(OFFLINE_URL)) || Response.error()));
    }
    return;
  }

  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
      return response;
    }));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => (await caches.match(OFFLINE_URL)) || Response.error()));
  }
});
