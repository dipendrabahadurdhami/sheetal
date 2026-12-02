// Firebase Cloud Messaging (HTTP v1) for the Android app.
// Where it fits: service.ts calls sendFcm() for every "fcm" device of a person.
// How it works: the Firebase service account (the JSON file the owner downloads from Firebase) signs a short-lived token (RS256), Google swaps it for an
// access token, which is kept for about 50 minutes. The message goes to https://fcm.googleapis.com/v1/projects/<id>/messages:send.
// Rules: the service account is read from the Setup center and never logged. A "not registered" answer means the app was removed ("gone").

import { createSign } from "node:crypto";
import type { PushResult } from "./webpush.js";

type Fetch = typeof fetch;
export interface ServiceAccount { client_email: string; private_key: string; project_id?: string }
const b64u = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** Reads the service account JSON the owner pasted; null when it is not usable. */
export function parseServiceAccount(text: string | undefined): ServiceAccount | null {
  try {
    const j = JSON.parse(text ?? "") as Partial<ServiceAccount>;
    return j.client_email && j.private_key?.includes("PRIVATE KEY") ? { client_email: j.client_email, private_key: j.private_key, project_id: j.project_id } : null;
  } catch { return null; }
}

const tokens = new Map<string, { token: string; until: number }>();

export async function accessToken(sa: ServiceAccount, doFetch: Fetch = fetch, now = Date.now()): Promise<string | null> {
  const hit = tokens.get(sa.client_email);
  if (hit && hit.until > now) return hit.token;
  const iat = Math.floor(now / 1000);
  const claims = b64u(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600 }));
  const unsigned = `${b64u(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${claims}`;
  const sig = createSign("RSA-SHA256").update(unsigned).sign(sa.private_key).toString("base64url");
  const res = await doFetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${sig}` }).toString(),
  });
  const j = (await res.json().catch(() => null)) as { access_token?: string } | null;
  if (!res.ok || !j?.access_token) return null;
  tokens.set(sa.client_email, { token: j.access_token, until: now + 50 * 60 * 1000 });
  return j.access_token;
}

export async function sendFcm(deviceToken: string, note: { title: string; body: string; link?: string }, sa: ServiceAccount, projectId: string, doFetch: Fetch = fetch): Promise<PushResult> {
  try {
    const access = await accessToken(sa, doFetch);
    if (!access) return "failed";
    const res = await doFetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`, {
      method: "POST", headers: { authorization: `Bearer ${access}`, "content-type": "application/json" },
      body: JSON.stringify({ message: { token: deviceToken, notification: { title: note.title, body: note.body }, data: { link: note.link ?? "" }, android: { priority: "HIGH", notification: { channel_id: "sheetal" } } } }),
    });
    if (res.ok) return "ok";
    const j = (await res.json().catch(() => null)) as { error?: { status?: string } } | null;
    return res.status === 404 || j?.error?.status === "NOT_FOUND" || j?.error?.status === "UNREGISTERED" ? "gone" : "failed";
  } catch { return "failed"; }
}
