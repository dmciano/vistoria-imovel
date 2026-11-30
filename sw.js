// Cache simples para o app abrir sem internet depois do primeiro acesso.
const CACHE = 'vistoria-v3';
const CORE = ['./', './index.html', './styles.css', './app.js', './lib/jspdf.umd.min.js', './lib/html-docx.js', './lib/piexif.js',
  './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Rede primeiro (pega atualizações), cache como reserva offline.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  // Consulta de endereço: sempre direto na rede, sem cache
  if (new URL(e.request.url).hostname === 'nominatim.openstreetmap.org') return;
  e.respondWith(
    fetch(e.request).then(r => {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return r;
    }).catch(() => caches.match(e.request).then(m => m || caches.match('./index.html')))
  );
});
