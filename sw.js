// アプリ本体だけをキャッシュ（API通信はキャッシュしない）
const CACHE = "jarvis-v21";
const FILES = ["./", "index.html", "jarvis-core.js", "garoon.js", "weather.js", "rhythm.js", "fonts/rajdhani-400.woff2", "fonts/rajdhani-500.woff2", "fonts/rajdhani-600.woff2", "manifest.webmanifest", "icon.svg", "icon-180.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))));
self.addEventListener("fetch", (e) => {
  if (new URL(e.request.url).origin !== location.origin || e.request.method !== "GET") return;
  // ブラウザの一時保存（最大10分）を通さず、毎回サーバーに新しい版がないか確かめる
  e.respondWith(fetch(e.request.url, { cache: "no-cache", credentials: "same-origin" }).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
