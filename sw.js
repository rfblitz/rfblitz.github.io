/* Keeps a copy of the game so it opens without a connection. Online, the newest version always wins. */
const CACHE = 'rfblitz';
const FILES = ['./', 'index.html', 'style.css', 'questions.js', 'progress.js', 'app.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
const WAIT_MS = 3000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const fromNet = fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy))); }
    return res;
  });
  const slow = new Promise((_, no) => setTimeout(() => no(new Error('slow')), WAIT_MS));
  e.respondWith(Promise.race([fromNet, slow]).catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fromNet)));
});
