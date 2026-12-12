/* 健身课表 · 离线缓存 Service Worker
 * 策略：Cache-First（MDN 推荐）。页面所有图片已内嵌在 index.html，
 * 因此缓存下面 8 个文件即可在完全断网时完整打开并使用。
 */
const CACHE = 'gym-plan-v171';

const ASSETS = [
  './',
  './index.html',
  './logo.svg',
  './favicon.ico',
  './favicon-16.png',
  './favicon-32.png',
  './icon-96.png',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './manifest.webmanifest'
];

// 安装：预缓存全部资源；即使单个失败也不中断整体安装
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(
        ASSETS.map((url) =>
          cache.add(url).catch(() => null) // 单个失败不影响其它
        )
      )
    ).then(() => self.skipWaiting())
  );
});

// 激活：清理旧版本缓存，接管已有页面
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => clients.forEach((c) => c.postMessage({ type: 'CACHE_UPDATED' })))
  );
});

// 页面通知 SKIP_WAITING 时立即激活新版本
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

// 请求：缓存命中直接返回；未命中走网络并回填；离线回退到 index.html
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  // 只处理同源请求
  if (new URL(req.url).origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return response;
      }).catch(() => {
        // 导航请求离线回退到已缓存的首页
        if (req.mode === 'navigate') {
          return caches.match('./index.html').then((r) =>
            r || new Response('离线不可用：请先联网打开一次本页', {
              status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' }
            })
          );
        }
        return new Response('', { status: 408 });
      });
    })
  );
});
