/* sw.js - Offline-first (precache + stale-while-revalidate) */
const VERSION = "v1.0.0";
const CACHE = `finanzas_raul_${VERSION}`;
const PRECACHE = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./db.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(PRECACHE);
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map(k => (k !== CACHE) ? caches.delete(k) : Promise.resolve()));
    self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if(event.data && event.data.type === "SKIP_WAITING"){
    self.skipWaiting();
  }
});

function isSameOrigin(request){
  try{
    const url = new URL(request.url);
    return url.origin === self.location.origin;
  }catch(e){ return false; }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if(req.method !== "GET") return;

  if(req.mode === "navigate"){
    event.respondWith((async () => {
      try{
        const net = await fetch(req);
        const cache = await caches.open(CACHE);
        cache.put("./index.html", net.clone());
        return net;
      }catch(e){
        const cache = await caches.open(CACHE);
        return (await cache.match("./index.html")) || (await cache.match("./"));
      }
    })());
    return;
  }

  if(!isSameOrigin(req)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, {ignoreSearch: true});
    const fetchPromise = fetch(req).then((res) => {
      if(res && res.ok) cache.put(req, res.clone());
      return res;
    }).catch(() => null);

    return cached || (await fetchPromise) || new Response("", {status: 504});
  })());
});
