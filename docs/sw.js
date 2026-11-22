// PRISMA Service Worker — Cache inteligente & Suporte Offline
const CACHE_NAME = 'prisma-pwa-v7';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable.png',
  './apple-touch-icon.png'
];

// Instalação: Pré-cache do app shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(APP_SHELL).catch((err) => {
        console.warn('[SW] Pré-cache parcial:', err);
      });
    }).then(() => self.skipWaiting())
  );
});

// Ativação: Limpeza de caches obsoletos e controle imediato
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Interceptação de requisições
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Não interceptar requisições não-GET, extensões ou origens externas (ex.: APIs Câmara/Senado)
  if (req.method !== 'GET' || url.protocol.startsWith('chrome-extension') || url.origin !== self.location.origin) {
    return;
  }

  // Não cachear streams contínuos de rádio ou vídeo (preserva /api/live/channels JSON)
  if (
    (!url.pathname.includes('/api/') && url.pathname.includes('/live')) ||
    url.pathname.endsWith('.m3u8') ||
    url.pathname.endsWith('.ts') ||
    url.pathname.endsWith('.aac') ||
    url.pathname.endsWith('.mp3') ||
    url.searchParams.has('stream')
  ) {
    return;
  }

  // Navegação HTML: Network-first com fallback para index.html em cache (offline instantâneo)
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((networkRes) => {
          if (networkRes.status === 200) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return networkRes;
        })
        .catch(() => caches.match('./index.html') || caches.match('./'))
    );
    return;
  }

  // Não interceptar proxy de PDFs oficiais binários nem caches de streams
  if (url.pathname.includes('/api/official-pdf')) {
    return;
  }

  // Requisições para API (/api/ ou /prisma/api/): Network-first com fallback para cache se offline
  if (url.pathname.includes('/api/')) {
    event.respondWith(
      fetch(req)
        .then((networkRes) => {
          if (networkRes.status === 200) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return networkRes;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Recursos estáticos locais (imagens, fontes, ícones): Stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cachedRes) => {
      const fetchPromise = fetch(req)
        .then((networkRes) => {
          if (networkRes.status === 200) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return networkRes;
        })
        .catch(() => null);

      return cachedRes || fetchPromise;
    })
  );
});
