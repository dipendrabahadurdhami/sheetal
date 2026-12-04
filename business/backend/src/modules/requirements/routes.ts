// Business -> Requirements: the buyer requirements sent to this business, who says they have a property, and the form's settings.
// Where it fits: LiveRequirements.jsx. The website takes the requirements (website/backend engage and board routes).
// How it works: a requirement with a fee waits for the business to check the payment screenshot; confirming puts it on the public
// board. Settings (questions, fee, QR, payment alert people) live in the business's settings under "requirementForm".
// Rules: people who handle leads see requirements; only people who manage settings check payments or change the form; a business
// sees only its own, on the branches in view.

import type { FastifyInstance } from "fastify";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { dbOf } from "@sheetal/platform/db/client";
import { badRequest, forbidden, notFound } from "@sheetal/platform/core/errors";
import { readPrivateFile } from "@sheetal/backend-core/lib/files";
import { QUESTIONS, RequirementForm, formIn, requirementHome } from "@sheetal/backend-core/domain/requirementForm";
import { SETTINGS_PERM } from "../../../../../apps/workspace/backend/workspace.service.js";
import { workspaceOf, type Workspace } from "../access.js";
import { fit, wantedFrom } from "./match.js";

const code = (ref: number) => `REQ-${String(ref).padStart(4, "0")}`;

export async function requirementRoutes(app: FastifyInstance) {
  const db = () => dbOf(app);
  const see = (ws: Workspace) => { if (!ws.can("crm.lead.read") && !ws.can(SETTINGS_PERM)) throw forbidden("Your role can't see requirements."); };
  const manage = (ws: Workspace) => { if (!ws.can(SETTINGS_PERM)) throw forbidden("Only the owner or a manager can do this."); };
  const scope = (ws: Workspace): Prisma.LeadWhereInput => ({ tenantId: ws.tenantId, kind: "requirement", deletedAt: null, ...(ws.branchIds === "all" ? {} : { branchId: { in: ws.branchIds } }) });
  const mine = async (ws: Workspace, id: string) => {
    const l = await db().lead.findFirst({ where: { id: id.slice(0, 40), ...scope(ws) } });
    if (!l) throw notFound("Requirement not found.");
    return l;
  };

  app.get("/requirements", async (request) => {
    const ws = workspaceOf(request);
    see(ws);
    const [rows, t, home, members] = await Promise.all([
      db().lead.findMany({ where: scope(ws), orderBy: { createdAt: "desc" }, take: 200, include: { matches: { orderBy: { createdAt: "desc" } } } }),
      db().tenant.findUniqueOrThrow({ where: { id: ws.tenantId }, select: { settings: true } }),
      requirementHome(db()),
      ws.can(SETTINGS_PERM) ? db().membership.findMany({ where: { tenantId: ws.tenantId, status: "active" }, select: { user: { select: { id: true, userName: true, email: true } } } }) : [],
    ]);
    const listingIds = rows.flatMap((l) => l.matches.map((m) => m.listingId)).filter((x): x is number => x != null);
    const listings = new Map((await db().listing.findMany({ where: { id: { in: listingIds } }, select: { id: true, title: true, code: true, slug: true } })).map((l) => [l.id, l]));
    const site = app.config.SITE_URL.replace(/\/$/, "");
    return {
      data: rows.map((l) => ({
        id: l.id, code: code(l.ref), name: l.name, phone: l.phone, email: l.email, message: l.message, details: l.details, createdAt: l.createdAt, public: l.public,
        feeStatus: l.feeStatus, feeAmount: l.feeAmount, feeRef: l.feeRef, hasProof: !!l.feeProof,
        offers: l.matches.map((m) => ({ id: m.id, name: m.name, phone: m.phone, message: m.message, createdAt: m.createdAt, listing: m.listingId ? listings.get(m.listingId) ?? null : null })),
      })),
      meta: {
        canManage: ws.can(SETTINGS_PERM), settings: formIn(t.settings), questions: QUESTIONS, isHome: home === ws.tenantId,
        members: members.map((m) => ({ id: m.user.id, name: m.user.userName, email: m.user.email })),
        link: home === ws.tenantId ? `${site}/requirement` : `${site}/requirement?agent=${ws.tenantId}`,
      },
    };
  });

  // "Find match": this business's own listings (public and private) and other businesses' public ones that fit what was asked.
  app.get<{ Params: { id: string } }>("/requirements/:id/matches", async (request) => {
    const ws = workspaceOf(request);
    see(ws);
    const l = await mine(ws, request.params.id);
    const w = wantedFrom(l.details);
    const base: Prisma.ListingWhereInput = {
      deletedAt: null, ...(w.purpose ? { purpose: w.purpose } : {}),
      ...(w.categories.length ? { category: { in: w.categories, mode: "insensitive" } } : {}),
    };
    const select = { id: true, tenantId: true, code: true, slug: true, title: true, purpose: true, category: true, area: true, city: true, district: true, price: true, bedrooms: true, status: true, reviewHold: true } as const;
    // Private (unpublished) listings only for people who may see this business's listings, on their branches.
    const unpublished = ws.can("listings.listing.read") || ws.can(SETTINGS_PERM);
    const [own, others] = await Promise.all([
      db().listing.findMany({ where: { ...base, tenantId: ws.tenantId, status: { in: unpublished ? ["published", "draft", "pending", "paused"] : ["published"] }, ...(ws.branchIds === "all" ? {} : { branchId: { in: ws.branchIds } }) }, select, orderBy: { createdAt: "desc" }, take: 1000 }),
      db().listing.findMany({ where: { ...base, status: "published", reviewHold: false, OR: [{ tenantId: null }, { tenantId: { not: ws.tenantId } }] }, select, orderBy: { publishedAt: "desc" }, take: 1000 }),
    ]);
    const site = app.config.SITE_URL.replace(/\/$/, "");
    const best = (rows: typeof own) => rows
      .map((r) => ({ r, f: fit(w, { ...r, price: r.price != null ? Number(r.price) : null }) }))
      .filter((x) => x.f && (x.f.score > 0 || (!w.areas.length && !w.min && !w.max)))
      .sort((a, b) => b.f!.score - a.f!.score)
      .slice(0, 15);
    const [mineBest, otherBest] = [best(own), best(others)];
    const names = new Map((await db().tenant.findMany({ where: { id: { in: otherBest.map((x) => x.r.tenantId).filter((x): x is string => !!x) } }, select: { id: true, name: true } })).map((t) => [t.id, t.name]));
    const show = ({ r, f }: (typeof mineBest)[number]) => {
      const open = r.status === "published" && !r.reviewHold;
      return {
        id: r.id, code: r.code, title: r.title, price: r.price != null ? Number(r.price) : null, purpose: r.purpose, place: [...new Set([r.area, r.city].filter(Boolean))].join(", "),
        bedrooms: r.bedrooms, public: open, url: open ? `${site}/property/${r.slug}` : null, business: r.tenantId ? names.get(r.tenantId) ?? null : null, fits: f!.fits, misses: f!.misses,
      };
    };
    return { data: { mine: mineBest.map(show), others: otherBest.map(show) } };
  });

  app.put("/requirements/settings", { bodyLimit: 1024 * 1024 }, async (request) => {
    const ws = workspaceOf(request);
    manage(ws);
    const b = RequirementForm.parse(request.body);
    if (b.fee > 0 && !b.qrUrl) throw badRequest("Add your payment QR picture, or set the fee to 0.");
    const t = await db().tenant.findUniqueOrThrow({ where: { id: ws.tenantId }, select: { settings: true } });
    await db().tenant.update({ where: { id: ws.tenantId }, data: { settings: { ...(t.settings as object), requirementForm: b } as Prisma.InputJsonValue } });
    await db().auditLog.create({ data: { actorId: ws.user.id, tenantId: ws.tenantId, action: "requirements.form_saved", target: b.enabled ? `on, Rs. ${b.fee}` : "off", ip: request.ip } });
    return { message: b.enabled ? "Saved. Your requirement form is on." : "Saved. Your profile shows only the contact form." };
  });

  app.get<{ Params: { id: string } }>("/requirements/:id/proof", async (request, reply) => {
    const ws = workspaceOf(request);
    manage(ws);
    const l = await mine(ws, request.params.id);
    const f = l.feeProof ? await readPrivateFile(app.config.MEDIA_DIR, "proofs", l.feeProof) : null;
    if (!f) throw notFound("No payment screenshot.");
    return reply.header("content-type", f.type).header("cache-control", "private, no-store").send(f.data);
  });

  app.patch<{ Params: { id: string } }>("/requirements/:id", async (request) => {
    const ws = workspaceOf(request);
    manage(ws);
    const b = z.object({ fee: z.enum(["confirmed", "rejected"]).optional(), public: z.boolean().optional(), note: z.string().trim().max(500).optional() }).parse(request.body);
    const l = await mine(ws, request.params.id);
    if (b.fee && l.feeStatus !== "pending") throw badRequest("This payment was already checked.");
    if (b.fee === "rejected" && !b.note) throw badRequest("Say why, so the buyer can fix it.");
    if (b.public && l.feeStatus === "pending") throw badRequest("Check the payment first.");
    const pub = b.fee === "confirmed" ? true : b.fee === "rejected" ? false : b.public;
    await db().lead.update({ where: { id: l.id }, data: { feeStatus: b.fee, public: pub } });
    await db().auditLog.create({ data: { actorId: ws.user.id, tenantId: ws.tenantId, action: b.fee ? `requirements.fee_${b.fee}` : "requirements.visibility", target: code(l.ref), ip: request.ip } });
    if (b.fee && l.email) {
      const name = (await db().tenant.findUniqueOrThrow({ where: { id: ws.tenantId }, select: { name: true } })).name;
      await app.mailer.send({
        to: l.email, subject: b.fee === "confirmed" ? `Your requirement ${code(l.ref)} is live` : `About your payment for ${code(l.ref)}`,
        text: b.fee === "confirmed" ? `Namaste ${l.name},\n\nWe confirmed your payment. Your requirement ${code(l.ref)} is now listed, and we will contact you with matching properties.\n\n${name}`
          : `Namaste ${l.name},\n\nWe couldn't confirm the payment for your requirement ${code(l.ref)}: ${b.note}\n\nPlease reply to this email or call us.\n\n${name}`,
      });
    }
    return { message: b.fee === "confirmed" ? "Payment confirmed. The requirement is listed." : b.fee === "rejected" ? "Payment rejected; the buyer was emailed." : pub ? "Shown publicly." : "Hidden from the public list." };
  });
}
