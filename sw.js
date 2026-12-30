// PWA 서비스 워커. 온라인이면 항상 새로 받고, 받지 못할 때만 저장해 둔 사본을 쓴다
// (뉴스·지표가 매일 바뀌므로 저장본을 먼저 보여주지 않는다).
const CACHE = 'buyeo-kpi-v1';

const SHELL = [
  './', 'index.html', 'manifest.webmanifest',
  'css/styles.css', 'css/news.css',
  'vendor/echarts.min.js',
  'js/data.js', 'js/geo.js', 'js/onto.js', 'js/ask.js', 'js/metrics.js', 'js/charts.js',
  'js/maps.js', 'js/views.js', 'js/news.js', 'js/newsfeed.js', 'js/app.js', 'js/pwa.js',
  'img/buyeo-logo.png', 'img/icon-192.png',
  'fonts/GowunDodum-Regular.woff', 'fonts/SongMyung-Regular.woff',
];

const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function store(request, response) {
  const cache = await caches.open(CACHE);
  // 같은 파일의 예전 ?v= 사본은 지운다.
  if (new URL(request.url).origin === self.location.origin) {
    await cache.delete(request, { ignoreSearch: true });
  }
  await cache.put(request, response);
}

async function networkFirst(event) {
  const { request } = event;
  try {
    const response = await fetch(request);
    if (response.ok || response.type === 'opaque') {
      event.waitUntil(store(request, response.clone()));
    }
    return response;
  } catch (err) {
    const cached = await caches.match(request)
      || await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const own = url.origin === self.location.origin;
  if (!own && !FONT_HOSTS.includes(url.hostname)) return;
  if (own && url.pathname.includes('/api/')) return; // 업무함 엔진 응답은 저장하지 않는다
  event.respondWith(networkFirst(event));
});
