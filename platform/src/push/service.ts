// Push notifications: devices, the on/off setting, and sending.
// Where it fits: notify() (platform/src/notify) calls pushHook() after it writes the bell rows, so every existing notice (new lead, payment, leave decision…)
// can also reach a phone or browser. The API routes (backend-core/src/modules/push.ts) register devices and change the setting.
// How it works: a person has any number of devices (Android token for Firebase, or a browser/Windows subscription for Web Push). Sending looks up the
// people's devices, skips people who switched push off, and posts to Firebase or the browser's push service. A device the provider calls gone is deleted.
// Rules: the provider keys come from the Setup center (readKeys), never from a file. Without keys nothing is sent and nothing fails. A push never
// breaks the action that caused it: errors are swallowed. The message carries only the title, a short text and the link, nothing private beyond what the bell shows.

import type { Db } from "../db/client.js";
import { sendFcm, type ServiceAccount } from "./fcm.js";
import { sendWebPush, type VapidKeys } from "./webpush.js";

export interface PushKeys { vapid?: VapidKeys; fcm?: { account: ServiceAccount; projectId: string } }
export interface PushNote { type: string; title: string; message?: string; link?: string; tenantId?: string | null }
export interface DeviceInput { kind: "fcm" | "webpush"; token: string; p256dh?: string; auth?: string; platform?: "android" | "web" | "windows"; label?: string }

export class PushService {
  constructor(private readonly db: Db, private readonly readKeys: () => Promise<PushKeys>, private readonly doFetch: typeof fetch = fetch) {}

  /** What the app needs to subscribe: the public Web Push key, and whether Android push is set up. Nothing secret. */
  async config() {
    const k = await this.readKeys().catch((): PushKeys => ({}));
    return { webPublicKey: k.vapid?.publicKey ?? null, android: !!k.fcm, web: !!k.vapid };
  }

  async register(userId: string, d: DeviceInput) {
    const row = {
      userId, kind: d.kind, p256dh: d.kind === "webpush" ? d.p256dh ?? null : null, auth: d.kind === "webpush" ? d.auth ?? null : null,
      platform: d.platform ?? (d.kind === "fcm" ? "android" : "web"), label: d.label?.slice(0, 80) ?? null, lastSeenAt: new Date(),
    };
    // The same device token moving to another person (a shared phone, a new sign-in) belongs to the newest person.
    await this.db.deviceToken.upsert({ where: { token: d.token }, create: { token: d.token, ...row }, update: row });
  }

  async remove(userId: string, token: string) {
    return (await this.db.deviceToken.deleteMany({ where: { userId, token } })).count;
  }

  async devices(userId: string) {
    const rows = await this.db.deviceToken.findMany({ where: { userId }, orderBy: { lastSeenAt: "desc" } });
    return rows.map((r) => ({ id: r.id, kind: r.kind, platform: r.platform, label: r.label, lastSeenAt: r.lastSeenAt }));
  }

  async enabled(userId: string) {
    return (await this.db.pushPref.findUnique({ where: { userId } }))?.enabled ?? true;
  }

  async setEnabled(userId: string, enabled: boolean) {
    await this.db.pushPref.upsert({ where: { userId }, create: { userId, enabled }, update: { enabled } });
    return enabled;
  }

  /** Sends a notice to these people's devices. Returns how many devices were reached. */
  async send(userIds: string[], note: PushNote): Promise<number> {
    const ids = [...new Set(userIds)];
    if (!ids.length) return 0;
    const devices = await this.db.deviceToken.findMany({ where: { userId: { in: ids } } });
    if (!devices.length) return 0;
    const off = new Set((await this.db.pushPref.findMany({ where: { userId: { in: ids }, enabled: false }, select: { userId: true } })).map((p) => p.userId));
    const targets = devices.filter((d) => !off.has(d.userId));
    if (!targets.length) return 0;
    const keys = await this.readKeys().catch((): PushKeys => ({}));
    const title = note.title.slice(0, 120), body = (note.message ?? "").slice(0, 200);
    let reached = 0;
    const gone: string[] = [];
    await Promise.all(targets.map(async (d) => {
      let r: "ok" | "gone" | "failed" = "failed";
      if (d.kind === "fcm" && keys.fcm) r = await sendFcm(d.token, { title, body, link: note.link }, keys.fcm.account, keys.fcm.projectId, this.doFetch);
      else if (d.kind === "webpush" && keys.vapid && d.p256dh && d.auth) {
        r = await sendWebPush({ endpoint: d.token, p256dh: d.p256dh, auth: d.auth }, { title, body, link: note.link ?? "/", tag: note.type, tenantId: note.tenantId ?? null }, keys.vapid, this.doFetch);
      }
      if (r === "ok") reached++; else if (r === "gone") gone.push(d.id);
    }));
    if (gone.length) await this.db.deviceToken.deleteMany({ where: { id: { in: gone } } });
    return reached;
  }
}

/** Set once when an API starts; notify() calls it without waiting. Null (the default, and in tests) = no push. */
type Hook = (userIds: string[], note: PushNote) => Promise<unknown>;
let hook: Hook | null = null;
export const setPushHook = (h: Hook | null) => { hook = h; };
export const firePush = (userIds: string[], note: PushNote) => { if (hook) void hook(userIds, note).catch(() => undefined); };
