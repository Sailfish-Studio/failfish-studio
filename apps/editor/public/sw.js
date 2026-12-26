/*
 * failfish Studio Service Worker（PWA）。
 * 注意：Service Worker 必须以 .js 由浏览器直接执行，不经任何构建步骤，
 * 这是 public/ 下的静态资产而非源码（仓库 TS-only 规则针对 src/ 源码）。
 *
 * - install：预缓存 app shell（失败单条不阻塞整体）
 * - activate：清理旧版本缓存并立即接管
 * - fetch（仅同源 GET）：
 *   - 导航请求 → cache-first（离线可用），网络成功后回填
 *   - 静态资源 → stale-while-revalidate
 */

const CACHE_VERSION = 'failfish-shell-v1';
const APP_SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      await Promise.allSettled(APP_SHELL.map((url) => cache.add(url)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

/** 导航请求：cache-first，未命中走网络并回填（离线首屏可用） */
async function handleNavigation(request) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) cache.put('/', response.clone());
    return response;
  } catch (err) {
    const fallback = await cache.match('/');
    if (fallback) return fallback;
    throw err;
  }
}

/** 静态资源：stale-while-revalidate */
async function handleStatic(request) {
  const cache = await caches.open(CACHE_VERSION);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response && response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  if (cached) {
    void network; // 后台回填，命中即返回
    return cached;
  }
  const fresh = await network;
  if (fresh) return fresh;
  throw new Error('离线且缓存未命中: ' + new URL(request.url).pathname);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // 跨域（如云变量 ws）不经过 SW
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/samples/') || url.pathname === '/icon.svg' || url.pathname === '/manifest.webmanifest') {
    event.respondWith(handleStatic(request));
  }
});
