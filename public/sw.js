// Service worker: installs the app, opens it without signal, keeps photos so they don't download twice,
// and shows notifications. The app's own files always come from the network when there is one, so new
// versions show straight away.
const SHELL = "ss-shell-2", PHOTOS = "ss-photos", KEEP = 250;
const FILES = ["/", "/app.js", "/ui.js", "/outbox.js", "/share.js", "/streak.js", "/badges.js", "/sprite.svg", "/manifest.webmanifest", "/icons/logo.svg", "/icons/icon-192.png",
  "/fonts/barlow-latin-400-normal.woff2", "/fonts/barlow-latin-500-normal.woff2", "/fonts/barlow-latin-600-normal.woff2", "/fonts/barlow-latin-700-normal.woff2", "/fonts/barlow-condensed-latin-700-normal.woff2", "/fonts/barlow-condensed-latin-800-normal.woff2"];

self.addEventListener("install", (e) => { self.skipWaiting(); e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES))); });
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("ss-shell") && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  if (/^\/api\/(photo|avatar)\//.test(u.pathname)) e.respondWith(photo(e.request)); // photos never change once posted
  else if (u.pathname.startsWith("/api/")) return;
  else if (/^\/(fonts|icons)\//.test(u.pathname)) e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
  else if (e.request.mode === "navigate") e.respondWith(fresh(e.request, "/"));
  else if (FILES.includes(u.pathname)) e.respondWith(fresh(e.request, u.pathname));
});
// Network first; if that fails or takes over 4 seconds, the copy on the phone.
async function fresh(req, key) {
  const c = await caches.open(SHELL), saved = await c.match(key);
  const net = fetch(req).then((r) => { if (r.ok) c.put(key, r.clone()); return r; });
  if (!saved) return net;
  net.catch(() => {});
  return Promise.race([net.catch(() => saved), new Promise((ok) => setTimeout(() => ok(saved), 4000))]);
}
async function photo(req) {
  const c = await caches.open(PHOTOS), hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok) { const copy = r.clone(); c.put(req, copy).then(async () => { const ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - KEEP))) await c.delete(k); }).catch(() => {}); }
  return r;
}

/* ---------- notifications ---------- */
self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data && e.data.text() }; }
  const actions = (Array.isArray(m.actions) ? m.actions : []).slice(0, 2);
  e.waitUntil(Promise.all([
    self.registration.showNotification(m.title || "Squad Streak", {
      body: m.body || "", icon: "/icons/icon-192.png", badge: "/icons/badge-96.png",
      tag: m.tag || "ss", data: { url: m.url || "/", actions },
      actions: actions.map((a, i) => ({ action: "a" + i, title: a.title })), // buttons, on phones that show them
      renotify: !!m.renotify,        // buzz again even when it replaces an earlier one
      requireInteraction: !!m.sticky, // stays on screen until tapped, where the phone allows
    }),
    tell({ refresh: true }), // if the app is open, bring it up to date
  ]));
});
const tell = async (msg) => { for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage(msg); };

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const d = e.notification.data || {}, a = /^a\d$/.test(e.action) ? (d.actions || [])[+e.action[1]] : null;
  if (a && /^(workouts|events)\/[\w-]+\/(vote|tag|respond)$/.test(a.path)) return e.waitUntil(answer(a, d, e.notification));
  e.waitUntil(open(d.url));
});
// A button on the notification: answer without opening the app.
async function answer(a, d, n) {
  let ok = false;
  try { ok = (await fetch("/api/" + a.path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-requested-with": "squad" }, body: JSON.stringify(a.body) })).ok; } catch { /* no signal */ }
  if (!ok) return open(d.url);
  await tell({ refresh: true });
  return self.registration.showNotification(a.done || "Done", { body: n.title, icon: "/icons/icon-192.png", badge: "/icons/badge-96.png", tag: n.tag, silent: true, data: { url: d.url } });
}
async function open(to) {
  const url = new URL(to || "/", location.origin);
  for (const c of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
    if (new URL(c.url).origin !== location.origin) continue;
    try { await c.focus(); } catch { /* not allowed to focus */ }
    c.postMessage({ go: url.hash || "#feed" }); return;
  }
  if (self.clients.openWindow) await self.clients.openWindow(url.href);
}
