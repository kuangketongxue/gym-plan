/* 健身课表 · 离线缓存 Service Worker
 * v19.4：修「离线模式图片没加载」。
 *   根因：v17.8 起只预缓存 index.html，器械图靠「用户滚到才加载」回填缓存 ⇒
 *         没滚到的动作图、以及换课表后新出现的图，断网必然显示破图（实测 50 张里 35 张加载失败）。
 *   做法：安装阶段仍只预缓存 index.html（遵守 v17.7 的教训：一次装 55 个请求要 24 秒，离线迟迟不可用），
 *         秒级激活；激活后在后台低并发（3）把 55 张图预热进缓存，不阻塞首屏。
 *   续跑：已缓存的跳过；SW 被回收后，下次打开页面时页面会 postMessage('WARM') 接着补。
 */
const CACHE = 'gym-plan-v194';

// 安装阶段只预缓存页面骨架（1 个请求，秒级完成）
const CORE = [
  './index.html'
];

// 封面 + 器械图全量清单（后台预热用，与 public/img/ 一一对应）
const IMAGES = [
  './img/hero.webp',
  './img/l01.webp', './img/l02.webp', './img/l03.webp', './img/l04.webp',
  './img/l05.webp', './img/l06.webp', './img/l07.webp', './img/l08.webp',
  './img/l09.webp', './img/l10.webp', './img/l11.webp', './img/l12.webp',
  './img/l13.webp',
  './img/s01.webp', './img/s02.webp', './img/s03.webp', './img/s04.webp',
  './img/s05.webp', './img/s06.webp', './img/s07.webp', './img/s08.webp',
  './img/s09.webp', './img/s10.webp', './img/s11.webp', './img/s12.webp',
  './img/s13.webp', './img/s14.webp', './img/s15.webp', './img/s16.webp',
  './img/s17.webp', './img/s18.webp', './img/s19.webp', './img/s20.webp',
  './img/s21.webp', './img/s22.webp',
  './img/u01.webp', './img/u02.webp', './img/u03.webp', './img/u04.webp',
  './img/u05.webp', './img/u06.webp', './img/u07.webp', './img/u08.webp',
  './img/u09.webp', './img/u10.webp', './img/u11.webp', './img/u13.webp',
  './img/u14.webp', './img/u15.webp', './img/u16.webp', './img/u17.webp',
  './img/u18.webp', './img/u19.webp', './img/u20.webp'
];

const WARM_CONCURRENCY = 3;

// 离线且未命中缓存时，给图片一个中性占位（避免破图图标）；导航请求才回退首页
const PLACEHOLDER = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#12161c"/>' +
  '<text x="160" y="104" fill="#5b6673" font-family="system-ui,sans-serif" font-size="13" text-anchor="middle">离线图片缓存中</text></svg>'
);

const abs = (u) => new URL(u, self.location.href).href;

// 安装：预缓存页面骨架；单个失败不影响整体安装
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) =>
      Promise.all(
        CORE.map((url) => cache.add(url).catch(() => null))
      )
    ).then(() => self.skipWaiting())
  );
});

// 后台预热：已缓存的跳过，失败静默（下次打开页面会再补）
async function warmImages() {
  const cache = await caches.open(CACHE);
  const queue = IMAGES.slice();
  const worker = async () => {
    for (;;) {
      const url = queue.shift();
      if (!url) return;
      try {
        if (await cache.match(abs(url))) continue;
        const res = await fetch(url, { cache: 'no-cache' });
        if (res && res.ok) await cache.put(abs(url), res);
      } catch (e) { /* 断网 / 被中断：下一轮接着补 */ }
    }
  };
  await Promise.all(Array.from({ length: WARM_CONCURRENCY }, worker));
}

// 激活：清理旧版本缓存，接管已有页面，然后开始后台预热
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => clients.forEach((c) => c.postMessage({ type: 'CACHE_UPDATED' })))
      .then(() => warmImages())
  );
});

// 页面通知：SKIP_WAITING 立即激活；WARM 触发/续跑预热
self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') self.skipWaiting();
  if (type === 'WARM') event.waitUntil(warmImages());
});

// 请求：缓存命中直接返回；未命中走网络并回填；离线回退（导航→首页，图片→占位）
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
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => null);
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
        // 图片还没预热完时给占位，避免破图
        if (req.destination === 'image') {
          return new Response(PLACEHOLDER, { status: 200, headers: { 'Content-Type': 'image/svg+xml' } });
        }
        return new Response('', { status: 408 });
      });
    })
  );
});
