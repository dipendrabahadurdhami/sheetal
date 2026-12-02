// Tests of push sending on stand-ins: no network, no database.
// Where it fits: platform/src/push (Web Push encryption and signing, Firebase, the service). The Web Push test plays the browser's part:
// it decrypts what we send, with the keys a real browser would hold, and checks the VAPID signature with Sheetal's public key.
// Run with: npm run test -w @sheetal/platform
import { createDecipheriv, createECDH, createPublicKey, generateKeyPairSync, hkdfSync, randomBytes, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { encryptPayload, makeVapidKeys, sendWebPush, vapidHeader, vapidLooksRight } from "../src/push/webpush.js";
import { parseServiceAccount, sendFcm } from "../src/push/fcm.js";
import { keysFrom } from "../src/push/keys.js";
import { PushService } from "../src/push/service.js";
import { notify } from "../src/notify/index.js";
import { setPushHook } from "../src/push/service.js";

const b64u = (b: Buffer) => b.toString("base64url");

function browser() {
  const e = createECDH("prime256v1"); e.generateKeys();
  const auth = randomBytes(16);
  const sub = { endpoint: "https://push.example.test/abc", p256dh: b64u(e.getPublicKey()), auth: b64u(auth) };
  const decrypt = (body: Buffer) => {
    const salt = body.subarray(0, 16), idlen = body[20]!, asPublic = body.subarray(21, 21 + idlen), data = body.subarray(21 + idlen);
    const ikm = Buffer.from(hkdfSync("sha256", e.computeSecret(asPublic), auth, Buffer.concat([Buffer.from("WebPush: info\0"), e.getPublicKey(), asPublic]), 32));
    const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
    const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    const d = createDecipheriv("aes-128-gcm", cek, nonce);
    d.setAuthTag(data.subarray(data.length - 16));
    const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
    return plain.subarray(0, plain.length - 1).toString("utf8");   // the last byte is the padding marker
  };
  return { sub, decrypt };
}

describe("Web Push", () => {
  it("encrypts so that the browser can read it, and not otherwise", () => {
    const { sub, decrypt } = browser();
    const body = encryptPayload(sub, Buffer.from("hello नमस्ते"));
    expect(decrypt(body)).toBe("hello नमस्ते");
    expect(body.subarray(16, 20).readUInt32BE()).toBe(4096);
    const other = browser();
    expect(() => other.decrypt(body)).toThrow();
  });

  it("signs with the VAPID key so the push service can check it with the public key", () => {
    const k = makeVapidKeys();
    expect(vapidLooksRight(k)).toBe(true);
    expect(vapidLooksRight({ publicKey: "abc", privateKey: "def" })).toBe(false);
    const h = vapidHeader("https://push.example.test/abc", { ...k, subject: "mailto:a@b.test" }, 1_800_000_000_000);
    const [, t] = /t=([^,]+), k=(.+)$/.exec(h)!;
    const [head, claims, sig] = t!.split(".");
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toMatchObject({ aud: "https://push.example.test", sub: "mailto:a@b.test", exp: 1_800_000_000 + 12 * 3600 });
    const pub = Buffer.from(k.publicKey, "base64url");
    const key = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) } });
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(sig!, "base64url"))).toBe(true);
    expect(h.endsWith(`k=${k.publicKey}`)).toBe(true);
  });

  it("posts the message, and reads 410 as a device that is gone", async () => {
    const { sub, decrypt } = browser();
    const keys = { ...makeVapidKeys(), subject: "mailto:a@b.test" };
    let seen: { url: string; body: Buffer; headers: Record<string, string> } | null = null;
    const ok = vi.fn(async (url: string | URL | Request, init?: RequestInit) => { seen = { url: String(url), body: Buffer.from(init!.body as Uint8Array), headers: init!.headers as Record<string, string> }; return new Response(null, { status: 201 }); });
    expect(await sendWebPush(sub, { title: "Hi", link: "/business/inbox" }, keys, ok as never)).toBe("ok");
    expect(seen!.url).toBe(sub.endpoint);
    expect(seen!.headers["content-encoding"]).toBe("aes128gcm");
    expect(JSON.parse(decrypt(seen!.body))).toEqual({ title: "Hi", link: "/business/inbox" });
    expect(await sendWebPush(sub, {}, keys, (async () => new Response(null, { status: 410 })) as never)).toBe("gone");
    expect(await sendWebPush(sub, {}, keys, (async () => new Response(null, { status: 500 })) as never)).toBe("failed");
    expect(await sendWebPush(sub, {}, keys, (async () => { throw new Error("offline"); }) as never)).toBe("failed");
  });
});

describe("Firebase", () => {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const account = { client_email: "push@demo.iam.gserviceaccount.com", private_key: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), project_id: "demo" };

  it("reads only a real service account file", () => {
    expect(parseServiceAccount(JSON.stringify(account))?.client_email).toBe(account.client_email);
    expect(parseServiceAccount("not json")).toBeNull();
    expect(parseServiceAccount(JSON.stringify({ client_email: "a", private_key: "x" }))).toBeNull();
  });

  it("gets a token, sends the message, and reads NOT_FOUND as gone", async () => {
    const calls: string[] = [];
    const doFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(String(url));
      if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "tok-1" }), { status: 200 });
      expect((init!.headers as Record<string, string>).authorization).toBe("Bearer tok-1");
      const sent = JSON.parse(String(init!.body)).message;
      return sent.token === "dead-token-dead-token-dead" ? new Response(JSON.stringify({ error: { status: "NOT_FOUND" } }), { status: 404 }) : new Response("{}", { status: 200 });
    });
    const note = { title: "New lead", body: "Sita asked about a flat", link: "/business/inbox" };
    expect(await sendFcm("phone-token-phone-token-1", note, account, "demo", doFetch as never)).toBe("ok");
    expect(await sendFcm("dead-token-dead-token-dead", note, account, "demo", doFetch as never)).toBe("gone");
    expect(calls.filter((u) => u.includes("oauth2")).length).toBe(1);   // the access token is kept, not asked for twice
    expect(calls.some((u) => u.includes("/v1/projects/demo/messages:send"))).toBe(true);
  });
});

describe("keys from the Setup center", () => {
  it("builds the usable half only, and ignores wrong keys", () => {
    const v = makeVapidKeys();
    const got = keysFrom({ vapidPublicKey: v.publicKey }, (f) => (f === "vapidPrivateKey" ? v.privateKey : undefined));
    expect(got.vapid?.subject).toBe("mailto:support@sheetalproperty.com");
    expect(got.fcm).toBeUndefined();
    expect(keysFrom({ vapidPublicKey: v.publicKey }, () => "short")).toEqual({});
    expect(keysFrom({}, () => undefined)).toEqual({});
  });
});

describe("PushService.send", () => {
  const v = makeVapidKeys();
  const keys = async () => ({ vapid: { ...v, subject: "mailto:a@b.test" } });
  function fakeDb(devices: { id: string; userId: string; kind: string; token: string; p256dh: string | null; auth: string | null }[], off: string[] = []) {
    const deleted: string[] = [];
    return { deleted, db: {
      deviceToken: { findMany: vi.fn(async () => devices), deleteMany: vi.fn(async (a: { where: { id: { in: string[] } } }) => { deleted.push(...a.where.id.in); return { count: 1 }; }) },
      pushPref: { findMany: vi.fn(async () => off.map((userId) => ({ userId }))) },
    } as never };
  }

  it("skips people who switched push off, sends to the rest, and removes gone devices", async () => {
    const a = browser(), b = browser(), c = browser();
    const { db, deleted } = fakeDb([
      { id: "d1", userId: "u1", kind: "webpush", token: "https://push.example.test/1", p256dh: a.sub.p256dh, auth: a.sub.auth },
      { id: "d2", userId: "u2", kind: "webpush", token: "https://push.example.test/2", p256dh: b.sub.p256dh, auth: b.sub.auth },
      { id: "d3", userId: "u3", kind: "webpush", token: "https://push.example.test/gone", p256dh: c.sub.p256dh, auth: c.sub.auth },
    ], ["u2"]);
    const urls: string[] = [];
    const svc = new PushService(db, keys, (async (url: string) => { urls.push(url); return new Response(null, { status: url.endsWith("gone") ? 410 : 201 }); }) as never);
    expect(await svc.send(["u1", "u2", "u3", "u1"], { type: "lead", title: "New lead" })).toBe(1);
    expect(urls.sort()).toEqual(["https://push.example.test/1", "https://push.example.test/gone"]);   // u2 is off
    expect(deleted).toEqual(["d3"]);
  });

  it("sends nothing and does not fail when no keys are saved or nobody has a device", async () => {
    const { db } = fakeDb([{ id: "d1", userId: "u1", kind: "fcm", token: "t".repeat(30), p256dh: null, auth: null }]);
    const f = vi.fn();
    expect(await new PushService(db, async () => ({}), f as never).send(["u1"], { type: "x", title: "t" })).toBe(0);
    expect(f).not.toHaveBeenCalled();
    expect(await new PushService(fakeDb([]).db, keys, f as never).send(["u1"], { type: "x", title: "t" })).toBe(0);
    expect(await new PushService(db, keys, f as never).send([], { type: "x", title: "t" })).toBe(0);
  });
});

describe("notify also pushes", () => {
  it("calls the push hook with the same people and note, and a failing push never breaks notify", async () => {
    const hook = vi.fn(async () => { throw new Error("push down"); });
    setPushHook(hook);
    try {
      const db = { notification: { createMany: vi.fn(async () => ({ count: 1 })) } } as never;
      await expect(notify(db, ["u1", "u1", null], { type: "lead", title: "T", link: "/business/inbox" })).resolves.toBeUndefined();
      expect(hook).toHaveBeenCalledWith(["u1"], expect.objectContaining({ title: "T", link: "/business/inbox" }));
    } finally { setPushHook(null); }
  });
});
