// Web Push for the website, the business panel in a browser and the Windows app (RFC 8030 + VAPID RFC 8292 + message encryption RFC 8291).
// Where it fits: service.ts calls sendWebPush() for every "webpush" device of a person. The browser (or the Windows app's page) gives a subscription
// (endpoint, p256dh, auth); this file encrypts the message for it and posts it to the browser vendor's push service, signed with Sheetal's VAPID key.
// How it works: plain Node crypto, no extra package. aes128gcm content coding, one record. VAPID keys: the public key is the 65-byte point and the
// private key the 32-byte number, both base64url (the format every VAPID generator prints).
// Rules: no key is ever logged or returned. A 404 or 410 from the push service means the device is gone (result "gone").

import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from "node:crypto";

export interface VapidKeys { publicKey: string; privateKey: string; subject: string }
export interface WebSubscription { endpoint: string; p256dh: string; auth: string }
export type PushResult = "ok" | "gone" | "failed";
type Fetch = typeof fetch;

const b64u = (b: Buffer) => b.toString("base64url");
const unb64u = (s: string) => Buffer.from(s, "base64url");

/** Makes a fresh VAPID key pair (for the owner's setup helper and the tests). */
export function makeVapidKeys(): { publicKey: string; privateKey: string } {
  const e = createECDH("prime256v1");
  e.generateKeys();
  return { publicKey: b64u(e.getPublicKey()), privateKey: b64u(e.getPrivateKey()) };
}

/** Whether the pair looks right: a 65-byte public point and a 32-byte private number. */
export function vapidLooksRight(k: { publicKey?: string; privateKey?: string }): boolean {
  try { return unb64u(k.publicKey ?? "").length === 65 && unb64u(k.privateKey ?? "").length === 32; } catch { return false; }
}

/** The VAPID "Authorization" header value for a push service address. */
export function vapidHeader(endpoint: string, keys: VapidKeys, now = Date.now()): string {
  const pub = unb64u(keys.publicKey);
  const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: keys.privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) } });
  const aud = new URL(endpoint).origin;
  const head = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(Buffer.from(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: keys.subject })));
  const sig = sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${keys.publicKey}`;
}

/** Encrypts a message for one subscription (aes128gcm, a single record). */
export function encryptPayload(sub: Pick<WebSubscription, "p256dh" | "auth">, payload: Buffer, fixed?: { salt?: Buffer; ecdhPrivate?: Buffer }): Buffer {
  const uaPublic = unb64u(sub.p256dh), authSecret = unb64u(sub.auth);
  const ecdh = createECDH("prime256v1");
  if (fixed?.ecdhPrivate) ecdh.setPrivateKey(fixed.ecdhPrivate); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32));
  const salt = fixed?.salt ?? randomBytes(16);
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/** Sends one message to one browser subscription. */
export async function sendWebPush(sub: WebSubscription, message: object, keys: VapidKeys, doFetch: Fetch = fetch): Promise<PushResult> {
  try {
    const body = encryptPayload(sub, Buffer.from(JSON.stringify(message)));
    const res = await doFetch(sub.endpoint, {
      method: "POST",
      headers: { authorization: vapidHeader(sub.endpoint, keys), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "86400", urgency: "normal" },
      body: new Uint8Array(body),
    });
    if (res.status === 404 || res.status === 410) return "gone";
    return res.ok ? "ok" : "failed";
  } catch { return "failed"; }
}
