// Service worker of the business panel for push notifications (browser and installed web app).
// Where it fits: registered by src/phone/push.js with scope /business/. It first loads the site's offline worker (/sw.js) so offline pages keep working,
// then shows each push as a notification and opens the right page when it is tapped.
// Rules: the message holds only a title, a short text and a link inside the site; any other link is ignored.
try { importScripts("/sw.js"); } catch (e) { /* the offline worker is optional */ }

self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = {}; }
  const link = typeof d.link === "string" && d.link.startsWith("/") ? d.link : "/business/";
  event.waitUntil(self.registration.showNotification(d.title || "Sheetal", {
    body: d.body || "", tag: d.tag || undefined, data: { link },
    icon: "/business/brand/icon-192.png", badge: "/business/brand/icon-192.png",
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.link) || "/business/", self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { if (c.url.startsWith(self.location.origin + "/business") && "focus" in c) { c.navigate(url).catch(() => undefined); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
