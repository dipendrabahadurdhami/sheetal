// Push notification endpoints, shared by the website, business and admin APIs.
// Where it fits: each API calls pushRoutes(app) once. The apps (Android, Windows, browser) call these to switch push on for this device, off again,
// and to turn it on or off for the person.
//   GET    /push            what the app needs: public Web Push key, what is set up, whether this person has push on, their devices
//   POST   /push/devices    register this device: { kind: "fcm", token } or { kind: "webpush", token (endpoint), p256dh, auth }
//   DELETE /push/devices    remove this device: { token }
//   PUT    /push/settings   { enabled: boolean } this person's switch (off = no push, the bell still fills)
// Rules: every call is about the signed-in person's own devices. The sending hook is set here, except in tests (they pass `push` to try it).

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Vault } from "@sheetal/platform/auth/vault";
import { IntegrationService } from "@sheetal/platform/integrations/service";
import { platformPushKeys } from "@sheetal/platform/push/keys";
import { PushService, setPushHook } from "@sheetal/platform/push/service";
import { dbOf } from "@sheetal/platform/db/client";
import { requireUser } from "./auth/sessions.js";

const Device = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fcm"), token: z.string().min(20).max(400), platform: z.enum(["android"]).optional(), label: z.string().max(80).optional() }),
  z.object({
    kind: z.literal("webpush"), token: z.url().max(1000).refine((u) => u.startsWith("https://"), "The push address must be https."),
    p256dh: z.string().min(80).max(120), auth: z.string().min(16).max(40), platform: z.enum(["web", "windows"]).optional(), label: z.string().max(80).optional(),
  }),
]);

export interface PushOptions { push?: PushService }

export function platformPushService(app: FastifyInstance): PushService {
  const cfg = app.config as { SECRETS_KEY: string; NODE_ENV: string };
  const env = cfg.NODE_ENV === "production" ? "production" : cfg.NODE_ENV === "test" ? "test" : "development";
  const svc = new IntegrationService({ db: app.db as never, vault: new Vault(cfg.SECRETS_KEY, cfg.NODE_ENV === "production"), env, log: app.log });
  return new PushService(dbOf(app), platformPushKeys(svc as never));
}

export async function pushRoutes(app: FastifyInstance, opts: PushOptions = {}) {
  // Built on first use (an API with no database, as in some tests, never needs it).
  let built: PushService | null = null;
  const get = () => (built ??= opts.push ?? platformPushService(app));
  const service = { config: () => get().config(), enabled: (u: string) => get().enabled(u), devices: (u: string) => get().devices(u), register: (u: string, d: Parameters<PushService["register"]>[1]) => get().register(u, d), remove: (u: string, t: string) => get().remove(u, t), setEnabled: (u: string, e: boolean) => get().setEnabled(u, e) };
  // In real running the notification code sends through this service; tests stay quiet unless they hand one in.
  if (opts.push || app.config.NODE_ENV !== "test") setPushHook((ids, note) => get().send(ids, note));

  app.get("/push", async (request) => {
    const user = requireUser(request);
    const [config, enabled, devices] = await Promise.all([service.config(), service.enabled(user.id), service.devices(user.id)]);
    return { data: { ...config, enabled, devices } };
  });
  app.post("/push/devices", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request) => {
    const user = requireUser(request);
    await service.register(user.id, Device.parse(request.body));
    return { status: 201, message: "This device will get notifications.", data: { enabled: await service.enabled(user.id) } };
  });
  app.delete("/push/devices", async (request) => {
    const user = requireUser(request);
    const { token } = z.object({ token: z.string().min(10).max(1000) }).parse(request.body);
    return { data: { removed: await service.remove(user.id, token) } };
  });
  app.put("/push/settings", async (request) => {
    const user = requireUser(request);
    const { enabled } = z.object({ enabled: z.boolean() }).parse(request.body);
    return { status: 200, message: enabled ? "Notifications are on." : "Notifications are off.", data: { enabled: await service.setEnabled(user.id, enabled) } };
  });
}
