/* ============================================================
   sw.js — オフライン用サービスワーカー
   ファイルを足したり中身を変えたら CACHE の版番号を上げること
   ============================================================ */

const CACHE = 'ugokue-v2';

const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/main.js',
  './js/state.js',
  './js/geom.js',
  './js/delaunay.js',
  './js/mesh.js',
  './js/skeleton.js',
  './js/params.js',
  './js/model.js',
  './js/renderer.js',
  './js/overlay.js',
  './js/editor.js',
  './js/anim.js',
  './js/ui.js',
  './js/storage.js',
  './js/record.js',
  './js/sample.js',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(ASSETS);
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// キャッシュ優先。裏でこっそり更新しておく（次回起動から新しくなる）
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  e.respondWith((async () => {
    const cached = await caches.match(req);
    const net = fetch(req).then(res => {
      if (res && res.ok) caches.open(CACHE).then(c => c.put(req, res.clone()));
      return res;
    }).catch(() => null);
    return cached || (await net) || new Response('offline', { status: 503 });
  })());
});
