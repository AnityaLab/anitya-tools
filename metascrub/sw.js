/* MetaScrub Pro — Offline-First Service Worker (Microsoft Store MSIX / PWA Compliant) */
const CACHE_NAME = "metascrub-pro-v1.0.0";

const APP_SHELL = [
  "./",
  "./index.html",
  "./offline.html",
  "./styles.css",
  "./app.js",
  "./manifest.webmanifest",
  "./lib/license.js",
  "./lib/conversion.js",
  "./lib/metadata-engine.js",
  "./lib/zip-builder.js",
  "./lib/renamer-engine.js",
  "./lib/text-scrubber.js",
  "./lib/redactor-engine.js",
  "./icons/icon-44.png",
  "./icons/icon-50.png",
  "./icons/icon-71.png",
  "./icons/icon-150.png",
  "./icons/icon-192.png",
  "./icons/icon-300.png",
  "./icons/icon-310.png",
  "./icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin) return;

  if (event.request.mode === "navigate") {
    event.respondWith(
      caches.match("./index.html").then((cached) =>
        cached || fetch(event.request).catch(() => caches.match("./offline.html"))
      )
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return res;
      });
    })
  );
});
