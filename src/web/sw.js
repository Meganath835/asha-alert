// Service worker: shows phone notifications and opens the page when tapped.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch { msg = { body: event.data && event.data.text() }; }
  event.waitUntil((async () => {
    await self.registration.showNotification(msg.title || 'Shishu Suraksha', {
      body: msg.body || '',
      tag: msg.tag,
      renotify: Boolean(msg.tag),
      requireInteraction: Boolean(msg.urgent),
      vibrate: msg.urgent ? [300, 120, 300, 120, 600] : [200],
      icon: '/icon.svg',
      badge: '/icon.svg',
      data: { url: msg.url || '/' },
    });
    // Tell open pages to refresh right away.
    for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'refresh' });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (new URL(c.url).origin === self.location.origin) { await c.focus(); c.postMessage({ type: 'open', url }); return; }
    }
    await self.clients.openWindow(url);
  })());
});
