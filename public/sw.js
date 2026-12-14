/* Tracker service worker: shows deadline reminders sent by the server (Web Push).
   It doesn't cache or intercept page requests. */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Tracker", {
      body: data.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      tag: data.tag || "tracker",
      renotify: true,
      data: { url: data.url || "/tracker" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/tracker", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // Reuse an open Tracker tab if there is one, otherwise open a new window.
      const existing = windows.find((w) => w.url.startsWith(self.location.origin + "/tracker")) || windows.find((w) => w.url.startsWith(self.location.origin));
      if (existing) {
        if (existing.url !== target && "navigate" in existing) await existing.navigate(target).catch(() => {});
        return existing.focus();
      }
      return self.clients.openWindow(target);
    })()
  );
});
