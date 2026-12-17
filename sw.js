const CACHE_NAME = 'synctronome-cache-v101';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/i18n.js',
  './js/app.js',
  './js/audio-device-detect.js',
  './js/audio-engine.js',
  './js/setlist.js',
  './js/band-sync.js',
  './js/qr.js',
  './js/jsqr.js',
  './audio/cues/female/1.mp3',
  './audio/cues/female/2.mp3',
  './audio/cues/female/3.mp3',
  './audio/cues/female/4.mp3',
  './audio/cues/female/5.mp3',
  './audio/cues/female/6.mp3',
  './audio/cues/female/7.mp3',
  './audio/cues/female/8.mp3',
  './audio/cues/female/9.mp3',
  './audio/cues/female/10.mp3',
  './audio/cues/female/11.mp3',
  './audio/cues/female/12.mp3',
  './audio/cues/female/music.mp3',
  './audio/cues/female/verse.mp3',
  './audio/cues/female/chorus.mp3',
  './audio/cues/female/bridge.mp3',
  './audio/cues/female/ending.mp3',
  './audio/cues/female/go.mp3',
  './audio/cues/female/ready.mp3',
  './audio/cues/female/bars.mp3',
  './audio/cues/male/1.mp3',
  './audio/cues/male/2.mp3',
  './audio/cues/male/3.mp3',
  './audio/cues/male/4.mp3',
  './audio/cues/male/5.mp3',
  './audio/cues/male/6.mp3',
  './audio/cues/male/7.mp3',
  './audio/cues/male/8.mp3',
  './audio/cues/male/9.mp3',
  './audio/cues/male/10.mp3',
  './audio/cues/male/11.mp3',
  './audio/cues/male/12.mp3',
  './audio/cues/male/music.mp3',
  './audio/cues/male/verse.mp3',
  './audio/cues/male/chorus.mp3',
  './audio/cues/male/bridge.mp3',
  './audio/cues/male/ending.mp3',
  './audio/cues/male/go.mp3',
  './audio/cues/male/ready.mp3',
  './audio/cues/male/bars.mp3',
  './audio/cues/zh-HK/female/1.mp3',
  './audio/cues/zh-HK/female/2.mp3',
  './audio/cues/zh-HK/female/3.mp3',
  './audio/cues/zh-HK/female/4.mp3',
  './audio/cues/zh-HK/female/5.mp3',
  './audio/cues/zh-HK/female/6.mp3',
  './audio/cues/zh-HK/female/7.mp3',
  './audio/cues/zh-HK/female/8.mp3',
  './audio/cues/zh-HK/female/9.mp3',
  './audio/cues/zh-HK/female/10.mp3',
  './audio/cues/zh-HK/female/11.mp3',
  './audio/cues/zh-HK/female/12.mp3',
  './audio/cues/zh-HK/female/music.mp3',
  './audio/cues/zh-HK/female/verse.mp3',
  './audio/cues/zh-HK/female/chorus.mp3',
  './audio/cues/zh-HK/female/bridge.mp3',
  './audio/cues/zh-HK/female/ending.mp3',
  './audio/cues/zh-HK/female/go.mp3',
  './audio/cues/zh-HK/female/ready.mp3',
  './audio/cues/zh-HK/female/bars.mp3',
  './audio/cues/zh-HK/male/1.mp3',
  './audio/cues/zh-HK/male/2.mp3',
  './audio/cues/zh-HK/male/3.mp3',
  './audio/cues/zh-HK/male/4.mp3',
  './audio/cues/zh-HK/male/5.mp3',
  './audio/cues/zh-HK/male/6.mp3',
  './audio/cues/zh-HK/male/7.mp3',
  './audio/cues/zh-HK/male/8.mp3',
  './audio/cues/zh-HK/male/9.mp3',
  './audio/cues/zh-HK/male/10.mp3',
  './audio/cues/zh-HK/male/11.mp3',
  './audio/cues/zh-HK/male/12.mp3',
  './audio/cues/zh-HK/male/music.mp3',
  './audio/cues/zh-HK/male/verse.mp3',
  './audio/cues/zh-HK/male/chorus.mp3',
  './audio/cues/zh-HK/male/bridge.mp3',
  './audio/cues/zh-HK/male/ending.mp3',
  './audio/cues/zh-HK/male/go.mp3',
  './audio/cues/zh-HK/male/ready.mp3',
  './audio/cues/zh-HK/male/bars.mp3',
  './icons/icon.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })))
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isAppShellRequest(request, url) {
  if (request.mode === 'navigate') return true;
  const p = url.pathname || '';
  return (
    p.endsWith('/') ||
    p.endsWith('.html') ||
    p.endsWith('.js') ||
    p.endsWith('.css') ||
    p.endsWith('.webmanifest')
  );
}

// Network-First for same-origin assets; revalidate app shell with no-cache to bypass CDN/GitHub Pages max-age=600
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  const isShell = isAppShellRequest(event.request, url);
  const fetchPromise = isShell
    ? fetch(event.request, { cache: 'no-cache' })
    : fetch(event.request);

  event.respondWith(
    fetchPromise
      .then((networkResponse) => {
        if (
          networkResponse &&
          networkResponse.status === 200 &&
          networkResponse.type === 'basic'
        ) {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return networkResponse;
      })
      .catch(() =>
        caches.match(event.request, {
          ignoreSearch: event.request.mode === 'navigate',
        })
      )
  );
});
