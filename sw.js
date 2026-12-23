const VERSION = 'hidden-word-shell-v9-school-limits-20261224';
const root = new URL('./', self.location.href);
const shell = ['./', './index.html', './public/style.css', './public/app.js', './worker.mjs', './engine.mjs', './lexicon-core.mjs', './semantic-core.mjs', './calibration.mjs', './context-calibration.mjs', './usage-core.mjs', './usage-calibration.mjs'].map(path => new URL(path, root).href);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(shell)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('hidden-word-shell-') && key !== VERSION).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(root.href)) return;
  if (!shell.includes(request.url) && request.mode !== 'navigate') return;
  event.respondWith(fetch(request).then(response => {
    if (response.ok) {
      const clone = response.clone();
      event.waitUntil(caches.open(VERSION).then(cache => cache.put(request, clone)).catch(() => {}));
    }
    return response;
  }).catch(async () => (await caches.match(request)) || (await caches.match(new URL('./index.html', root))) || Response.error()));
});
