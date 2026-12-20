// Service worker: lets phones install the app and shows notifications.
// Always uses the network so new versions show straight away.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});

self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data ? e.data.json() : {}; } catch { m = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(m.title || "Squad Streak", {
    body: m.body || "", icon: "/icons/icon-192.png", badge: "/icons/icon-192.png",
    tag: m.tag || "ss", data: { url: m.url || "/" },
    renotify: !!m.renotify,        // buzz again even when it replaces an earlier one
    requireInteraction: !!m.sticky, // stays on screen until tapped, where the phone allows
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) { if ("focus" in c) { await c.focus(); if ("navigate" in c) await c.navigate(url).catch(() => {}); return; } }
    if (self.clients.openWindow) await self.clients.openWindow(url);
  })());
});
