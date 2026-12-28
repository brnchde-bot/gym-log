// Bump VERSION with every release (and app.js?v= in index.html). Phones notice the
// changed file, fetch the new app, and reload themselves once.
const VERSION = 10, C = 'gym-v' + VERSION, SHELL = ['./', 'app.js?v=' + VERSION, 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(SHELL.map(u => new Request(u, {cache: 'reload'})))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  const old = (await caches.keys()).filter(k => k.startsWith('gym-v') && k !== C);
  await Promise.all(old.map(k => caches.delete(k))); // app files only; workouts and photos live in IndexedDB
  await self.clients.claim();
  if (old.length) for (const w of await self.clients.matchAll({type: 'window'})) w.navigate(w.url).catch(() => {});
})()));
// Network first, so updates arrive; the saved copy is used with no signal.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith('http')) return;
  const page = e.request.mode === 'navigate', req = page ? new Request(e.request.url, {cache: 'no-cache'}) : e.request;
  const saved = () => caches.match(e.request, {ignoreSearch: page}).then(r => r || (page ? caches.match('./') : undefined));
  const net = fetch(req).then(r => { if (r.ok || r.type === 'opaque') { const k = r.clone(); e.waitUntil(caches.open(C).then(c => c.put(e.request, k))); } return r; });
  const slow = new Promise(ok => setTimeout(ok, 3000)).then(saved).then(r => r || net);
  e.respondWith(Promise.race([net, slow]).catch(() => saved().then(r => r || Response.error())));
});
