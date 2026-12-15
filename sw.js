// Calificador (desarrollado por JMV) — funciona sin internet: guarda la app en caché la primera vez
const CACHE = 'calificador-v10';
const FILES = ["./", "./index.html", "./gen.html", "./banco.html", "./portal.html", "./datos.js", "./exporta.js", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./katex/katex.min.js", "./katex/katex.min.css", "./katex/mhchem.min.js", "./katex/mml2omml.min.js", "./katex/fonts/KaTeX_AMS-Regular.woff2", "./katex/fonts/KaTeX_Caligraphic-Bold.woff2", "./katex/fonts/KaTeX_Caligraphic-Regular.woff2", "./katex/fonts/KaTeX_Fraktur-Bold.woff2", "./katex/fonts/KaTeX_Fraktur-Regular.woff2", "./katex/fonts/KaTeX_Main-Bold.woff2", "./katex/fonts/KaTeX_Main-BoldItalic.woff2", "./katex/fonts/KaTeX_Main-Italic.woff2", "./katex/fonts/KaTeX_Main-Regular.woff2", "./katex/fonts/KaTeX_Math-BoldItalic.woff2", "./katex/fonts/KaTeX_Math-Italic.woff2", "./katex/fonts/KaTeX_SansSerif-Bold.woff2", "./katex/fonts/KaTeX_SansSerif-Italic.woff2", "./katex/fonts/KaTeX_SansSerif-Regular.woff2", "./katex/fonts/KaTeX_Script-Regular.woff2", "./katex/fonts/KaTeX_Size1-Regular.woff2", "./katex/fonts/KaTeX_Size2-Regular.woff2", "./katex/fonts/KaTeX_Size3-Regular.woff2", "./katex/fonts/KaTeX_Size4-Regular.woff2", "./katex/fonts/KaTeX_Typewriter-Regular.woff2"];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // red primero (para recibir versiones nuevas), caché si no hay conexión
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(ca => ca.put(e.request, c)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
