// 离线缓存应用外壳（网络优先，失败时回退到缓存）
const CACHE = 'landrop-v2';
const ASSETS = ['./', 'index.html', 'style.css', 'icon.svg', 'manifest.webmanifest',
  'src/app.js', 'src/room.js', 'src/transfer.js', 'src/protocol.js', 'src/signal.js', 'vendor/peerjs.min.js', 'vendor/qrcode.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
