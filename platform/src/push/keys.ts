// Reads the push keys the owner pasted in Super Admin → Setup center → Push notifications.
// Where it fits: the APIs build a PushService with platformPushKeys(); the connection's own test() uses the same parsing.
// Rules: only when the connection is live. Nothing is cached for long and nothing is logged.

import { parseServiceAccount } from "./fcm.js";
import { vapidLooksRight } from "./webpush.js";
import type { PushKeys } from "./service.js";

interface Resolver { resolve(owner: { scope: "platform"; tenantId: null }, id: string): Promise<{ config: Record<string, string>; secrets: { get(f: string): string | undefined } } | null> }

export const PUSH_ID = "push";

/** Turns a resolved Setup center connection into usable keys. */
export function keysFrom(config: Record<string, string>, secret: (f: string) => string | undefined): PushKeys {
  const out: PushKeys = {};
  const priv = secret("vapidPrivateKey");
  if (config.vapidPublicKey && priv && vapidLooksRight({ publicKey: config.vapidPublicKey, privateKey: priv })) {
    out.vapid = { publicKey: config.vapidPublicKey, privateKey: priv, subject: config.vapidSubject || "mailto:support@sheetalproperty.com" };
  }
  const account = parseServiceAccount(secret("fcmServiceAccount"));
  const projectId = config.fcmProjectId || account?.project_id;
  if (account && projectId) out.fcm = { account, projectId };
  return out;
}

export function platformPushKeys(svc: Resolver): () => Promise<PushKeys> {
  return async () => {
    const r = await svc.resolve({ scope: "platform", tenantId: null }, PUSH_ID);
    return r ? keysFrom(r.config, (f) => r.secrets.get(f)) : {};
  };
}
