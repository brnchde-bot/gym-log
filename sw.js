// Network first, so updates arrive; the saved copy is used with no signal.
const C = 'gym-v1', SHELL = ['./', 'app.js?v=2', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith('http')) return;
  const net = fetch(e.request).then(r => { if (r.ok || r.type === 'opaque') { const k = r.clone(); e.waitUntil(caches.open(C).then(c => c.put(e.request, k))); } return r; });
  const slow = new Promise(ok => setTimeout(ok, 3000)).then(() => caches.match(e.request)).then(r => r || net);
  e.respondWith(Promise.race([net, slow]).catch(() => caches.match(e.request).then(r => r || Response.error())));
});
