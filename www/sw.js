// Increment this version when changing the app shell.
const cachePrefix = `mecipe-book:${self.registration.scope}:`;
const cacheName = cachePrefix + 'v4';
const scope = self.registration.scope;
const shell = new Set([
  'index.html', 'style.css', 'archive.js', 'app.js',
  'manifest.webmanifest', 'icon.png', 'icon-192.png', 'icon-512.png',
].map(path => new URL(path, scope).href));
const index = new URL('index.html', scope).href;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll([...shell].map(url => new Request(url, { cache: 'reload' }))),
  ));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(cachePrefix) && key !== cacheName)
      .map(key => caches.delete(key)),
  )));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('Range')) return;

  const url = new URL(request.url);
  url.search = '';
  const isStartPage = request.mode === 'navigate' && url.href === scope;
  if (!isStartPage && !shell.has(url.href)) return;

  event.respondWith(fetch(request).catch(async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(isStartPage ? index : url.href)) ?? Response.error();
  }));
});
