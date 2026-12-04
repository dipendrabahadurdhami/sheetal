// The Workspace's growth tools on the kernel: AI credits used this month, analytics for the branches in view, and connecting chat channels (WhatsApp,
// Messenger, Instagram). Moved from business/backend/src/modules/growth/routes.ts in P2-W6; every rule, message and status code unchanged. The lead
// finder and Meta's webhook moved to the CRM app, the calendar feeds to the Hotel app.
// Where it fits: GrowthController (the panel's Analytics and Channels pages, the AI meter).
// How it works: analytics count real visitors (bots excluded when they were saved) of the business's listings; for one branch (or staff limited to
// some) only that branch's listings and leads. A channel's access token is sealed with SECRETS_KEY and never sent back. Connecting and disconnecting
// write their audit line and event in ONE transaction.
// Rules: analytics need a role that sees the overview, listings or leads; channels are set up by people who manage the business settings and seen by
// those and people who reply to messages.

import { z } from "zod";
import { badRequest, forbidden, notFound } from "@sheetal/platform/core/errors";
import type { BusinessContext } from "@sheetal/platform/core/context";
import type { EventBus } from "@sheetal/platform/core/events";
import { BaseRepository, type BusinessEntity } from "@sheetal/platform/core/repository";
import { BaseService } from "@sheetal/platform/core/service";
import type { Vault } from "@sheetal/platform/auth/vault";
import { aiFor, creditsUsed, type AiClient } from "@sheetal/backend-core/lib/ai";
import { GrowthRepository } from "./growth.repository.js";
import { SETTINGS_PERM } from "./workspace.service.js";
import { dialogUrl, pagesFor, subscribePage, type MetaApp, type Page } from "./facebook.js";
import { actorIdOf } from "@sheetal/platform/core/context";
import type { Fetch } from "@sheetal/backend-core/lib/payments";

type Ai = { client: AiClient; model: string; credits: Record<string, number>; own?: boolean; cap?: number };
class GrowthBase extends BaseRepository<BusinessEntity, never, never> {
  constructor() { super({ model: "channelAccount", branchField: null, ownerField: null, label: "This channel", filterable: {}, sortable: ["createdAt"], defaultSort: [{ field: "createdAt", dir: "asc" }] }); }
}
export interface GrowthDeps { bus: EventBus; db: unknown; vault: Vault; ai?: Ai; siteUrl?: string; fetch?: Fetch }

// The two short-lived sealed values of "Continue with Facebook": which business and person started it, and the pages Facebook returned.
type Sealed = { t: string; u: string | null; e: number; k?: "instagram"; pages?: Page[] };

export class GrowthService extends BaseService<BusinessEntity, never, never> {
  readonly growth = new GrowthRepository();
  constructor(private readonly x: GrowthDeps) {
    super({ app: "workspace", resource: "channel", repo: new GrowthBase(), permissions: { read: SETTINGS_PERM, create: SETTINGS_PERM, update: SETTINGS_PERM, delete: SETTINGS_PERM },
      schemas: { create: z.never(), update: z.never() }, audit: { entity: "channel", label: (c) => c.id }, bus: x.bus, requireVersion: false });
  }
  private need(ctx: BusinessContext, ...perms: string[]) { if (!perms.some((p) => ctx.permissions.can(p))) throw forbidden("Your role can't do this."); }

  async aiUsage(ctx: BusinessContext) {
    const a = this.x.ai ?? (await aiFor(this.x.db as never, this.x.vault, ctx.business.id));
    const plan = await this.growth.planOf(ctx);
    const limit = a?.own ? (a.cap || -1) : (a?.credits[plan.name] ?? 0);
    return { enabled: !!a, own: !!a?.own, used: await creditsUsed(this.x.db as never, ctx.business.id, new Date(), !!a?.own), limit };
  }

  async analytics(ctx: BusinessContext, rawQuery: unknown) {
    this.need(ctx, "workspace.overview.read", "listings.listing.read+listings.listing.create+listings.listing.update+listings.listing.delete+listings.listing.publish", "crm.lead.read");
    const { days } = z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }).parse(rawQuery);
    const since = new Date(Date.now() - days * 864e5);
    // For one branch (or staff limited to some): views of that branch's listings and its leads only.
    const branchIds = ctx.branches.idsFor("branch");
    const ids = branchIds ? await this.growth.listingIdsInView(ctx, branchIds) : null;
    const [views, visitors, byListing, leads, byDay] = await this.growth.analytics(ctx, since, ids, branchIds);
    const titles = new Map((await this.growth.listingTitles(ctx, byListing.map((b) => b.listingId!).filter(Boolean))).map((l) => [l.id, l]));
    const leadsBy = new Map(leads.map((l) => [l.listingId, l._count]));
    return {
      days, views, visitors, leads: leads.reduce((s, l) => s + l._count, 0), byDay,
      topListings: byListing.map((b) => ({ ...titles.get(b.listingId!), views: b._count, leads: leadsBy.get(b.listingId) ?? 0 })),
    };
  }

  async channels(ctx: BusinessContext) {
    this.need(ctx, SETTINGS_PERM, "crm.message.reply");
    return (await this.growth.channels(ctx)).map(({ accessToken: _t, ...r }) => r);
  }
  async connect(ctx: BusinessContext, raw: unknown) {
    this.refuseReadOnly(ctx);
    this.need(ctx, SETTINGS_PERM);
    const b = z.object({ kind: z.enum(["whatsapp", "messenger", "instagram"]), externalId: z.string().trim().regex(/^\d{5,30}$/, "Use the numeric id from Meta."), name: z.string().trim().min(2).max(80), accessToken: z.string().trim().min(20).max(1000), accountId: z.string().trim().regex(/^(\d{5,30})?$/, "Use the numeric id from Meta.").optional() }).parse(raw);
    if (await this.growth.channelByExternalId(ctx, b.externalId)) throw badRequest("That account is already connected.");
    // WhatsApp only delivers a number's messages once its business account is linked to the app; do that with the business's own token.
    if (b.kind === "whatsapp" && b.accountId) await this.linkWhatsApp(b.accountId, b.accessToken);
    await this.inTransaction(ctx, async (tx) => {
      const c = await this.growth.addChannel(tx, { kind: b.kind, externalId: b.externalId, name: b.name, accessToken: this.x.vault.seal(b.accessToken) });
      await this.writeAudit(tx, "channel.connected", `${b.kind} ${b.name}`);
      await this.deps.bus.publish(tx, "workspace.channel.connected", { id: c.id, kind: b.kind }, 1);
    });
    return { message: `${b.name} connected. New messages arrive in the Inbox.` };
  }
  private async linkWhatsApp(accountId: string, token: string) {
    const res = await (this.x.fetch ?? fetch)(`https://graph.facebook.com/v21.0/${accountId}/subscribed_apps`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{}" });
    if (res.ok) return;
    const e = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw badRequest(`WhatsApp didn't accept these details: ${e?.error?.message ?? `Meta answered ${res.status}`}`);
  }

  // ── Continue with Facebook ──
  private async metaApp(): Promise<MetaApp | null> {
    const db = this.x.db as { appSetting: { findUnique(a: { where: { key: string } }): Promise<{ value: unknown } | null> } };
    const v = ((await db.appSetting.findUnique({ where: { key: "meta" } }))?.value ?? {}) as { appId?: string; appSecret?: string; configId?: string };
    return v.appId && v.appSecret ? { appId: v.appId, appSecret: this.x.vault.open(v.appSecret), configId: v.configId || undefined } : null;
  }
  private redirectUri() { return `${(this.x.siteUrl ?? "https://sheetalproperty.com").replace(/\/$/, "")}/business/channels`; }
  private seal(ctx: BusinessContext, aad: string, extra: { k?: "instagram"; pages?: Page[] } = {}) {
    return this.x.vault.seal(JSON.stringify({ t: ctx.business.id, u: actorIdOf(ctx), e: Date.now() + 15 * 60_000, ...extra } satisfies Sealed), aad);
  }
  private unseal(ctx: BusinessContext, aad: string, value: string): Sealed {
    let s: Sealed;
    try { s = JSON.parse(this.x.vault.open(value, aad)) as Sealed; } catch { throw badRequest("That Facebook sign-in can't be used. Click Continue with Facebook again."); }
    if (s.e < Date.now()) throw badRequest("That took too long. Click Continue with Facebook again.");
    if (s.t !== ctx.business.id || s.u !== actorIdOf(ctx)) throw badRequest("You started this from another business or account. Switch back to it and click Continue with Facebook again.");
    return s;
  }
  private async facebook(ctx: BusinessContext) {
    this.refuseReadOnly(ctx);
    this.need(ctx, SETTINGS_PERM);
    const app = await this.metaApp();
    if (!app) throw badRequest("Continue with Facebook isn't switched on yet.");
    return app;
  }
  async facebookStatus(ctx: BusinessContext) {
    this.need(ctx, SETTINGS_PERM, "crm.message.reply");
    return { enabled: !!(await this.metaApp()) };
  }
  async facebookStart(ctx: BusinessContext, raw?: unknown) {
    const app = await this.facebook(ctx);
    const ig = (raw as { channel?: string } | undefined)?.channel === "instagram";
    return { url: dialogUrl(app, this.redirectUri(), this.seal(ctx, "fb-state", ig ? { k: "instagram" } : {}), ig) };
  }
  async facebookPages(ctx: BusinessContext, raw: unknown) {
    const app = await this.facebook(ctx);
    const b = z.object({ code: z.string().min(5).max(2000), state: z.string().min(20).max(2000) }).parse(raw);
    const ig = this.unseal(ctx, "fb-state", b.state).k === "instagram";
    let pages = await pagesFor(this.x.fetch ?? fetch, app, this.redirectUri(), b.code, ig);
    if (!pages.length) throw badRequest("Facebook returned no pages. Sign in with the account that manages your page, and tick the page when Facebook asks.");
    // For Instagram each entry is the Instagram account linked to a page; replies go out with that page's token.
    if (ig) {
      pages = pages.filter((p) => p.ig).map((p) => ({ ...p, name: `@${p.ig!.name}` }));
      if (!pages.length) throw badRequest("No Instagram business account is linked to that page. In the Instagram app switch to a professional account and link it to your Facebook page, then try again.");
    }
    const idOf = (p: Page) => (ig ? p.ig!.id : p.id);
    const mine = new Set((await this.growth.channels(ctx)).map((c) => (c as unknown as { externalId: string }).externalId));
    return { pages: pages.map((p) => ({ id: idOf(p), name: p.name, connected: mine.has(idOf(p)) })), ticket: this.seal(ctx, "fb-pages", { pages, ...(ig ? { k: "instagram" as const } : {}) }) };
  }
  async facebookConnect(ctx: BusinessContext, raw: unknown) {
    await this.facebook(ctx);
    const b = z.object({ ticket: z.string().min(20).max(200_000), pageId: z.string().regex(/^\d{5,30}$/) }).parse(raw);
    const sealed = this.unseal(ctx, "fb-pages", b.ticket);
    const kind = sealed.k ?? "messenger";
    const page = sealed.pages?.find((p) => (kind === "instagram" ? p.ig?.id : p.id) === b.pageId);
    if (!page) throw badRequest("Pick one of the listed pages.");
    const before = (await this.growth.channelByExternalId(ctx, b.pageId)) as unknown as { id: string; tenantId: string } | null;
    if (before && before.tenantId !== ctx.business.id) throw badRequest("That page is already connected to another business.");
    await subscribePage(this.x.fetch ?? fetch, page);
    await this.inTransaction(ctx, async (tx) => {
      if (before) await this.growth.removeChannel(tx, before.id); // connecting again just renews the token
      const c = await this.growth.addChannel(tx, { kind, externalId: b.pageId, name: page.name.slice(0, 80), accessToken: this.x.vault.seal(page.token) });
      await this.writeAudit(tx, "channel.connected", `${kind} ${page.name}`);
      await this.deps.bus.publish(tx, "workspace.channel.connected", { id: c.id, kind }, 1);
    });
    return { message: `${page.name} connected. New messages arrive in the Inbox.` };
  }
  async disconnect(ctx: BusinessContext, id: string) {
    this.refuseReadOnly(ctx);
    this.need(ctx, SETTINGS_PERM);
    await this.inTransaction(ctx, async (tx) => {
      if (!(await this.growth.removeChannel(tx, id))) throw notFound("Channel not found.");
      await this.writeAudit(tx, "channel.disconnected", id);
      await this.deps.bus.publish(tx, "workspace.channel.disconnected", { id }, 1);
    });
    return { message: "Disconnected." };
  }
}
