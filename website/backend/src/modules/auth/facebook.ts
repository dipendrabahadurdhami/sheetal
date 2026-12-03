// "Continue with Facebook": sign in or sign up with a Facebook account (connecting a business's page is separate: apps/workspace/backend/facebook.ts).
// Where it fits: the website's sign-in window and the business sign-in screen open GET /v1/auth/facebook/start; Facebook sends the person back to
// GET /v1/auth/facebook/callback, which returns to the same two pages as Google (google.ts) with &via=facebook after the token or error.
// How it works: Admin -> Setup center -> Meta holds the app id and secret and the On/Off switch (a separate login app may be given).
// A one-time state (cache plus short cookie) stops forged or replayed returns.
// Rules: Facebook does not say whether an email is verified the way Google does, so an account that already exists is signed in only if this same
// Facebook account created it; others are told to use their password or Google. Staff and suspended accounts never sign in this way.

import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { Vault } from "@sheetal/platform/auth/vault";
import { createSession } from "@sheetal/backend-core/modules/auth/sessions";
import type { Fetch } from "@sheetal/backend-core/lib/payments";
import { BUSINESS_TYPES, createSocialUser, type SocialBusiness } from "./google.js";

export interface FacebookSignInSettings { appId: string; appSecret: string; configId?: string }
export interface FacebookRouteOptions {
  /** The app id and secret when sign-in is switched on; null otherwise (tests swap it). */
  facebook?: () => Promise<FacebookSignInSettings | null>;
  fetch?: Fetch;
}
type Pending = { business?: SocialBusiness };

const GRAPH = "https://graph.facebook.com/v21.0";
const COOKIE = "f_state";

export const facebookSignInOn = async (read: () => Promise<FacebookSignInSettings | null>) => !!(await read().catch(() => null));

export function platformFacebookReader(app: FastifyInstance): () => Promise<FacebookSignInSettings | null> {
  const cfg = app.config as { SECRETS_KEY: string; NODE_ENV: string };
  return async () => {
    const v = ((await app.db!.appSetting.findUnique({ where: { key: "meta" } }))?.value ?? {}) as
      { signIn?: string; appId?: string; appSecret?: string; loginAppId?: string; loginAppSecret?: string; loginConfigId?: string };
    const own = !!v.loginAppId;
    const appId = own ? v.loginAppId : v.appId, sealed = own ? v.loginAppSecret : v.appSecret;
    if (v.signIn !== "on" || !appId || !sealed) return null;
    return { appId, appSecret: new Vault(cfg.SECRETS_KEY, cfg.NODE_ENV === "production").open(sealed), configId: v.loginConfigId || undefined };
  };
}

export async function facebookRoutes(app: FastifyInstance, opts: FacebookRouteOptions) {
  const read = opts.facebook ?? platformFacebookReader(app);
  const doFetch: Fetch = opts.fetch ?? fetch;
  const site = () => app.config.SITE_URL.replace(/\/$/, "");
  const callbackUrl = () => `${app.config.API_URL.replace(/\/$/, "")}/v1/auth/facebook/callback`;
  const flags = () => `Path=/v1/auth/facebook; HttpOnly; SameSite=Lax${app.config.NODE_ENV === "production" ? "; Secure" : ""}`;
  const back = (reply: FastifyReply, what: string, business?: SocialBusiness) =>
    reply.redirect(business ? `${site()}/business/#google_error=${what}&via=facebook` : `${site()}/google-signin#error=${what}&via=facebook`);
  const cookieOf = (request: FastifyRequest) => (request.headers.cookie ?? "").split(";").map((c) => c.trim().split("=")).find(([k]) => k === COOKIE)?.[1];

  app.get("/auth/facebook/start", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    const from = request.query as { from?: string; type?: string; name?: string };
    const name = typeof from.name === "string" ? from.name.trim().slice(0, 80) : "";
    const business = from.from === "business" ? { type: BUSINESS_TYPES.find((t) => t === from.type), name: name.length >= 2 ? name : undefined } : undefined;
    const g = await read().catch(() => null);
    if (!g) return back(reply, "off", business);
    const state = randomBytes(24).toString("base64url");
    await app.cache.set(`fsign:${state}`, { business } satisfies Pending, 600);
    reply.header("set-cookie", `${COOKIE}=${state}; Max-Age=600; ${flags()}`);
    const q = new URLSearchParams({ client_id: g.appId, redirect_uri: callbackUrl(), state, response_type: "code" });
    if (g.configId) { q.set("config_id", g.configId); q.set("override_default_response_type", "true"); } else q.set("scope", "public_profile,email");
    return reply.redirect(`https://www.facebook.com/v21.0/dialog/oauth?${q}`);
  });

  app.get("/auth/facebook/callback", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    reply.header("set-cookie", `${COOKIE}=; Max-Age=0; ${flags()}`);
    const q = request.query as { code?: string; state?: string; error?: string };
    const state = typeof q.state === "string" ? q.state : "";
    const pending = state ? await app.cache.get<Pending>(`fsign:${state}`) : undefined;
    if (state) await app.cache.del(`fsign:${state}`); // one use only
    const biz = pending?.business;
    if (q.error) return back(reply, "cancelled", biz);
    const g = await read().catch(() => null);
    if (!g) return back(reply, "off", biz);
    if (!pending || cookieOf(request) !== state || typeof q.code !== "string" || !q.code) return back(reply, "expired", biz);

    let me: { id?: string; email?: string; name?: string; first_name?: string; last_name?: string };
    try {
      const res = await doFetch(`${GRAPH}/oauth/access_token?${new URLSearchParams({ client_id: g.appId, client_secret: g.appSecret, redirect_uri: callbackUrl(), code: q.code })}`);
      const j = (await res.json().catch(() => null)) as { access_token?: string } | null;
      if (!res.ok || !j?.access_token) return back(reply, "failed", biz);
      const who = await doFetch(`${GRAPH}/me?fields=id,name,first_name,last_name,email`, { headers: { Authorization: `Bearer ${j.access_token}` } });
      me = ((await who.json().catch(() => null)) ?? {}) as typeof me;
      if (!who.ok || !me.id) return back(reply, "failed", biz);
    } catch (e) {
      app.log.warn({ err: (e as Error).message }, "facebook sign-in: could not complete");
      return back(reply, "failed", biz);
    }
    const email = me.email?.trim().toLowerCase();
    if (!email) return back(reply, "noemail", biz);

    const db = app.db!;
    let user = await db.user.findUnique({ where: { email } });
    if (user?.platformRole) return back(reply, "staff", biz);
    if (user && user.status !== "active") return back(reply, "suspended", biz);
    if (user && !(await db.auditLog.findFirst({ where: { action: "register", actorId: user.id, meta: { path: ["fb"], equals: me.id } } }))) return back(reply, "exists", biz);
    if (!user) {
      user = await createSocialUser(db, { email, name: me.name, first: me.first_name?.trim().slice(0, 60), last: me.last_name?.trim().slice(0, 60) }, biz);
      await db.auditLog.create({ data: { action: "register", actorId: user.id, ip: request.ip, meta: { via: "facebook", fb: me.id } } });
    }
    const token = await createSession(app as never, user.id, request);
    await db.auditLog.create({ data: { action: "login", actorId: user.id, ip: request.ip, meta: { via: "facebook" } } });
    return reply.redirect(biz ? `${site()}/business/#google_token=${encodeURIComponent(token)}&via=facebook` : `${site()}/google-signin#token=${encodeURIComponent(token)}&via=facebook`);
  });
}
