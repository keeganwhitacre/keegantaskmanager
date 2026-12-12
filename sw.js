const CACHE_VERSION = 'kw-v55';
const entry = new URL('./', self.registration.scope);
const assets = ['./', 'index.html', 'manifest.json', 'favicon.png', 'icon-192.png', 'icon-512.png',
  'launch/iphone-393-light.png', 'launch/iphone-393-dark.png',
  'launch/iphone-390-light.png', 'launch/iphone-390-dark.png',
  'launch/iphone-402-light.png', 'launch/iphone-402-dark.png',
  'launch/iphone-430-light.png', 'launch/iphone-430-dark.png',
  'launch/iphone-440-light.png', 'launch/iphone-440-dark.png',
  'desktop-shell.css', 'workspace.css', 'workspace.js', 'app.js', 'state.js', 'sync.js'].map(path => new URL(path, entry).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_VERSION).then(cache => cache.addAll(
    assets.map(url => new Request(url, { cache: 'reload' }))
  )).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('kw-') && key !== CACHE_VERSION).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== entry.origin) return;
  if (event.request.mode === 'navigate') {
    const url = new URL(event.request.url);
    if (url.pathname !== entry.pathname && url.pathname !== new URL('index.html', entry).pathname) return;
    event.respondWith(caches.open(CACHE_VERSION).then(cache => cache.match(entry.href))
      .then(response => response || fetch(event.request)));
  } else if (assets.includes(event.request.url)) {
    event.respondWith(caches.open(CACHE_VERSION).then(cache => cache.match(event.request))
      .then(response => response || fetch(event.request)));
  }
});
