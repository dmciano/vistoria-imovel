// Cópia local do app: abre na hora, mesmo sem internet ou com sinal fraco.
// A cada publicação, troque o número da versão abaixo. O app avisa que há versão nova e atualiza com um toque.
const CACHE = 'vistoria-v4';
const CORE = ['./', './index.html', './styles.css', './app.js', './lib/jspdf.umd.min.js', './lib/html-docx.js', './lib/piexif.js',
  './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  // Baixa a versão nova inteira, sem depender do cache HTTP do navegador
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE.map(u => new Request(u, {cache: 'reload'})))));
});
self.addEventListener('message', e => { if (e.data === 'skipWaiting') self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Consulta de endereço: sempre direto na rede, sem cache
  if (url.hostname === 'nominatim.openstreetmap.org') return;
  // Páginas: sempre o index.html guardado
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('./index.html', {ignoreSearch: true}).then(m => m || fetch(req)));
    return;
  }
  // Arquivos do app e fontes: cópia guardada primeiro; o que não estiver guardado vem da rede e é guardado
  e.respondWith(
    caches.match(req, {ignoreSearch: url.origin === location.origin}).then(m => m || fetch(req).then(r => {
      if (r && (r.ok || r.type === 'opaque')) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return r;
    }))
  );
});
