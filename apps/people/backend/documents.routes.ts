// Staff documents addresses (People app). Registered by peopleRoutes() with the request's own context (documents are business-wide).
//   GET  /staff-docs                      everyone with their document count and nearest expiry (people.documents.read)
//   GET  /staff-docs/expiring             documents expiring within 30 days or already expired
//   GET  /staff-docs/mine                 the person's own documents that are visible to them (any member)
//   GET  /staff-docs/person/:userId       one person's documents (own, or with people.documents.read)
//   POST /staff-docs                      upload (people.documents.manage): { userId, kind, title, issuedOn?, expiresOn?, note?, visibleToStaff, data (base64) }
//   PATCH /staff-docs/:id   DELETE /staff-docs/:id
//   GET  /staff-docs/:id/file             the file itself (own visible document, or with documents access)
// Rules: every check is in documents.service.ts.

import type { FastifyInstance, FastifyRequest } from "fastify";
import type { BusinessContext } from "@sheetal/platform/core/context";
import { DocumentService } from "./documents.service.js";
import { nepalDay } from "@sheetal/backend-core/domain/payouts";

export function documentRoutes(app: FastifyInstance, contextOf: (req: FastifyRequest) => Promise<BusinessContext>) {
  const s = new DocumentService({ mediaDir: () => (app as unknown as { config?: { MEDIA_DIR?: string } }).config?.MEDIA_DIR, today: () => nepalDay() });
  type P = { Params: { id: string } };
  app.get("/staff-docs", async (req) => ({ data: await s.summary(await contextOf(req)) }));
  app.get("/staff-docs/expiring", async (req) => ({ data: await s.expiring(await contextOf(req)) }));
  app.get("/staff-docs/mine", async (req) => ({ data: await s.mine(await contextOf(req)) }));
  app.get<{ Params: { userId: string } }>("/staff-docs/person/:userId", async (req) => ({ data: await s.list(await contextOf(req), req.params.userId) }));
  app.post("/staff-docs", { bodyLimit: 16 * 1024 * 1024, config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => s.upload(await contextOf(req), req.body));
  app.patch<P>("/staff-docs/:id", { bodyLimit: 16 * 1024 * 1024 }, async (req) => s.edit(await contextOf(req), req.params.id, req.body));
  app.delete<P>("/staff-docs/:id", async (req) => s.remove(await contextOf(req), req.params.id));
  app.get<P>("/staff-docs/:id/file", async (req, reply) => {
    const f = await s.file(await contextOf(req), req.params.id);
    return reply.header("content-type", f.type).header("content-disposition", `inline; filename="${f.name}"`).header("cache-control", "private, no-store").header("x-content-type-options", "nosniff").send(f.data);
  });
}
