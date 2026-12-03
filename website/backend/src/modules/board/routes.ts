// The requirement board, offers on requirements, and the signed-in person's notifications.
// Where it fits: the website's Requirements page and the notification bell.
// How it works: buyers' requirements are listed so anyone can say "I have this property" (with a listing, or a name and phone);
// only the business that owns the requirement is told.
// Rules: only first name, area, budget and type are shown: never phone or email, and numbers or links typed into the
// description are hidden. With a requirement fee on, a requirement appears only after the payment is confirmed.

import type { FastifyInstance } from "fastify";
import type { Lead } from "@prisma/client";
import { z } from "zod";
import { dbOf } from "@sheetal/platform/db/client";
import { badRequest, forbidden, notFound } from "@sheetal/platform/core/errors";
import { requireUser } from "@sheetal/backend-core/modules/auth/sessions";
import { hasPerm } from "@sheetal/backend-core/domain/permissions";
import { STAFF_FOR, leadPeople, notify, notifyStaff } from "@sheetal/platform/notify/index";
import { SHEETAL_QR, formIn, requirementHome } from "@sheetal/backend-core/domain/requirementForm";

export const FEE_KEY = "requirement_fee";
export interface FeeSettings { enabled: boolean; amount: number; note?: string }
export async function feeSettings(app: FastifyInstance): Promise<FeeSettings> {
  const row = await dbOf(app).appSetting.findUnique({ where: { key: FEE_KEY } });
  const v = (row?.value ?? {}) as Partial<FeeSettings>;
  return { enabled: !!v.enabled && Number(v.amount) > 0, amount: Number(v.amount) || 0, note: v.note };
}

/** Removes phone numbers, emails and links people type into free text. */
export const hideContacts = (s: string) => s
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email hidden]")
  .replace(/https?:\/\/\S+|www\.\S+/gi, "[link hidden]")
  .replace(/(\+?977[\s-]?)?\b9[78]\d[\s-]?\d{3}[\s-]?\d{4}\b|\b0\d{1,2}[\s-]?\d{6,7}\b/g, "[number hidden]");

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "Buyer";

export async function boardRoutes(app: FastifyInstance) {
  const db = () => dbOf(app);
  const OPEN = { kind: "requirement", public: true, status: { notIn: ["won", "lost"] } };

  const demand = (l: Lead) => {
    const d = (l.details ?? {}) as Record<string, unknown>;
    return {
      id: l.ref, name: firstName(l.name), first_name: firstName(l.name),
      requirement: d.property_type ?? null, property_type: d.property_type ?? null, purpose: d.tenant_option ?? null, tenant_option: d.tenant_option ?? null,
      location: d.location ?? null, prefered_location: d.location ?? null, preferred_location: d.location ?? null,
      minimum_budget: d.min_budget ?? null, maximum_budget: d.max_budget ?? null, bedrooms: d.bedrooms ?? null, vehicles: d.vehicles ?? null, facilities: d.facilities ?? [],
      description: l.message ? hideContacts(l.message).slice(0, 1000) : null, created_at: l.createdAt,
    };
  };

  app.get("/requirement-fee/settings-public", async () => {
    const f = await feeSettings(app);
    return { status: 200, data: { enabled: f.enabled, amount: f.amount, currency: "NPR", note: f.note ?? null } };
  });

  // What the step-by-step requirement page shows: the business it goes to (the profile's, else the menu's business) and its questions and fee.
  app.get("/requirement-form", async (request) => {
    const { agent } = z.object({ agent: z.string().max(40).optional() }).parse(request.query);
    const id = agent || (await requirementHome(db()));
    const t = id ? await db().tenant.findFirst({ where: { id, status: { notIn: ["suspended", "cancelled"] } }, select: { id: true, name: true, logoUrl: true, settings: true } }) : null;
    const own = t ? formIn(t.settings) : null;
    const platform = !t ? await feeSettings(app) : null;
    const fee = own?.enabled ? own.fee : platform?.enabled ? platform.amount : 0;
    return {
      status: 200,
      data: {
        business: t ? { id: t.id, name: t.name, logoUrl: t.logoUrl } : null, enabled: !!own?.enabled,
        hidden: own?.enabled ? own.hidden : [], extra: own?.enabled ? own.extra : [],
        fee, qrUrl: own?.enabled ? own.qrUrl || SHEETAL_QR : SHEETAL_QR, note: own?.enabled ? own.note : platform?.note ?? "",
      },
    };
  });

  app.get("/property-demand-list", async () => {
    const rows = await db().lead.findMany({ where: { ...OPEN, createdAt: { gte: new Date(Date.now() - 180 * 864e5) } }, orderBy: { createdAt: "desc" }, take: 300 });
    return { status: 200, data: rows.map(demand) };
  });

  app.get("/demand-matches-by-requirements", async (request) => {
    const { requirement_form_ids } = z.object({ requirement_form_ids: z.string().max(4000).default("") }).parse(request.query);
    const refs = requirement_form_ids.split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 300);
    const leads = await db().lead.findMany({ where: { ...OPEN, ref: { in: refs } }, select: { id: true, ref: true, _count: { select: { matches: true } } } });
    return { status: 200, data: leads.map((l) => ({ requirement_form_id: l.ref, matches_count: l._count.matches })) };
  });

  // "I have this property": anyone may say so. With a signed-in person's own live listing, or just a name and phone number.
  // Only the team that owns the requirement is told; they contact the buyer themselves.
  app.post("/demand-match", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (request) => {
    const user = request.user ?? null;
    const b = z.object({
      requirement_form_id: z.coerce.number().int().positive(), property_id: z.coerce.number().int().positive().optional(), message: z.string().trim().max(1000).optional(),
      name: z.string().trim().max(80).optional(), phone: z.string().trim().max(30).optional().transform((v) => v?.replace(/[^\d+]/g, "")),
      website: z.string().max(500).optional(), // spam trap: a hidden field people never fill
    }).parse(request.body);
    const done = { status: 200, message: "Sent. The team will contact you about your property." };
    if (b.website) return done;
    const lead = await db().lead.findFirst({ where: { ...OPEN, ref: b.requirement_form_id } });
    if (!lead) throw notFound("This requirement isn't open any more.");
    let listing = null;
    if (b.property_id) {
      const me = requireUser(request);
      listing = await db().listing.findFirst({ where: { id: b.property_id, status: "published" } });
      if (!listing) throw notFound("Choose one of your live listings.");
      const mine = listing.userId === me.id || (!!listing.tenantId && me.memberships.some((m) => m.tenantId === listing!.tenantId && hasPerm(m.role.perms, "listings.listing.read+listings.listing.create+listings.listing.update+listings.listing.delete+listings.listing.publish")));
      if (!mine) throw forbidden("You can offer only your own listings.");
    }
    const name = b.name || user?.userName || "";
    const phone = b.phone || null;
    if (!listing && (name.length < 2 || (phone?.replace(/\D/g, "").length ?? 0) < 7)) throw badRequest("Add your name and phone number so the team can reach you.");
    if (!listing && !b.message) throw badRequest("Say a little about your property: where it is, its size and price.");
    if (lead.userId && lead.userId === user?.id) throw badRequest("This is your own requirement.");
    const exists = await db().demandMatch.findFirst({ where: listing ? { leadId: lead.id, listingId: listing.id } : { leadId: lead.id, listingId: null, phone } });
    if (exists) throw badRequest("You already sent this for this requirement.");
    await db().demandMatch.create({ data: { leadId: lead.id, listingId: listing?.id, userId: user?.id, name: name || null, phone, message: b.message ?? "" } });

    const code = `REQ-${String(lead.ref).padStart(4, "0")}`;
    const what = listing ? `${listing.title} (${listing.code})` : b.message!.slice(0, 140);
    const note = { type: "demand_match", title: `Someone has a property for ${code}`, message: [name, phone, what].filter(Boolean).join(" · ") };
    if (!lead.tenantId) await notifyStaff(db(), STAFF_FOR.leads, { ...note, link: "/admin/leads" });
    else {
      await notify(db(), await leadPeople(db(), lead.tenantId, lead.branchId), { ...note, tenantId: lead.tenantId, link: "/business/requirements" });
      const to = (await db().tenant.findUnique({ where: { id: lead.tenantId }, select: { email: true } }))?.email;
      if (to) {
        await app.mailer.send({
          to, subject: `A property for requirement ${code}`,
          text: [`Someone says they have a property for ${code} (${firstName(lead.name)}).`, "", `Name: ${name}`, phone ? `Phone: ${phone}` : "", listing ? `Listing: ${listing.title} (${listing.code})` : "", b.message ? `\n${b.message}` : "", "", "See it in Business -> Requirements."].filter((x) => x !== "").join("\n"),
        });
      }
    }
    return done;
  });

  // ───── Notifications ─────
  app.get("/agent-notifications", async (request) => {
    const user = requireUser(request);
    const [rows, unread] = await Promise.all([
      db().notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 50 }),
      db().notification.count({ where: { userId: user.id, readAt: null } }),
    ]);
    return {
      status: 200, unread_count: unread, meta: { unread_count: unread },
      data: rows.map((n) => ({ id: n.id, type: n.type, title: n.title, message: n.message, link: n.link, read: !!n.readAt, read_at: n.readAt, created_at: n.createdAt })),
    };
  });

  app.post("/agent-notifications/read-all", async (request) => {
    const user = requireUser(request);
    await db().notification.updateMany({ where: { userId: user.id, readAt: null }, data: { readAt: new Date() } });
    return { status: 200 };
  });
}
