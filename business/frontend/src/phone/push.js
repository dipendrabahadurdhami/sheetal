// Switching push notifications on and off for this phone or browser.
// Where it fits: the Me tab's "Notifications" switch calls enablePush() / disablePush(). The server side is backend-core/src/modules/push.ts (/v1/push).
// How it works: in the Android app (Capacitor with the push plugin) the phone gives a Firebase token, sent as { kind: "fcm" }. In a browser the page
// subscribes through the service worker /business/push-sw.js with the public Web Push key from the server, sent as { kind: "webpush" }.
// The Windows app has no browser push service; its program polls instead (native/desktop/main.js), so here it only keeps the person's switch.
// Rules: nothing secret is handled here (only the public key). Failures come back as a sentence, never a thrown error.

import { bizApi } from "../api.js";

const KEY = "sheetal_push_device";
const store = {
  get: () => { try { return localStorage.getItem(KEY); } catch { return null; } },
  set: (v) => { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* storage off */ } },
};

const cap = () => (typeof window !== "undefined" ? window.Capacitor : null);
const androidPlugin = () => (cap()?.getPlatform?.() === "android" ? cap()?.Plugins?.PushNotifications || null : null);

/** "android" | "web" | "windows" | null: how this device can get push. */
export function pushKind() {
  if (typeof window === "undefined") return null;
  if (/SheetalApp\/windows/i.test(navigator.userAgent || "")) return "windows";
  if (androidPlugin()) return "android";
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) return "web";
  return null;
}

const urlKey = (b64) => { const p = "=".repeat((4 - (b64.length % 4)) % 4); const raw = atob((b64 + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };

async function androidToken(plugin) {
  const perm = await plugin.requestPermissions();
  if (perm.receive !== "granted") throw new Error("Notifications are blocked. Allow them for Sheetal in the phone's settings.");
  return new Promise((ok, fail) => {
    const done = (fn) => (v) => { plugin.removeAllListeners?.(); fn(v); };
    plugin.addListener("registration", done((t) => ok(t.value)));
    plugin.addListener("registrationError", done(() => fail(new Error("The phone could not be set up for notifications."))));
    plugin.register();
  });
}

/** Turns push on for this device and for the person. Returns { ok, message }. */
export async function enablePush() {
  try {
    const kind = pushKind();
    if (!kind) return { ok: false, message: "This device cannot show notifications." };
    const info = (await bizApi("GET", "/push")).data;
    if (kind === "android") {
      if (!info.android) return { ok: false, message: "Phone notifications are not switched on by Sheetal yet." };
      const token = await androidToken(androidPlugin());
      await bizApi("POST", "/push/devices", { kind: "fcm", token, platform: "android" });
      store.set(token);
    } else if (kind === "web") {
      if (!info.web || !info.webPublicKey) return { ok: false, message: "Browser notifications are not switched on by Sheetal yet." };
      if ((await Notification.requestPermission()) !== "granted") return { ok: false, message: "Notifications are blocked. Allow them for this site in the browser settings." };
      const reg = await navigator.serviceWorker.register("/business/push-sw.js", { scope: "/business/" });
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlKey(info.webPublicKey) }));
      const j = sub.toJSON();
      await bizApi("POST", "/push/devices", { kind: "webpush", token: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, platform: "web" });
      store.set(j.endpoint);
    }
    await bizApi("PUT", "/push/settings", { enabled: true });
    return { ok: true, message: "Notifications are on." };
  } catch (e) {
    return { ok: false, message: e?.message || "Could not switch notifications on." };
  }
}

/** Turns push off for the person (the bell still fills) and forgets this device. */
export async function disablePush() {
  try {
    const token = store.get();
    if (token) { await bizApi("DELETE", "/push/devices", { token }).catch(() => undefined); store.set(null); }
    await bizApi("PUT", "/push/settings", { enabled: false });
    return { ok: true, message: "Notifications are off." };
  } catch (e) {
    return { ok: false, message: e?.message || "Could not switch notifications off." };
  }
}

/** When push was already on, refreshes this device's token quietly (tokens change). */
export async function refreshPush() {
  const kind = pushKind();
  if (kind !== "android" && kind !== "web") return;
  try {
    const info = (await bizApi("GET", "/push")).data;
    if (info.enabled && store.get() && Notification?.permission !== "denied") await enablePush();
  } catch { /* try again next time */ }
}

/** On sign-out: this phone stops getting this person's notifications (their switch stays as it was). */
export async function forgetDevice() {
  const token = store.get();
  if (!token) return;
  await bizApi("DELETE", "/push/devices", { token }).catch(() => undefined);
  store.set(null);
}
