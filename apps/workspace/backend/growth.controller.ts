// The HTTP side of the Workspace's growth tools, exactly as the panel calls them: GET /ai/usage, GET /analytics, GET /channels, POST /channels,
// POST /channels/:id/disconnect, and "Continue with Facebook": GET /channels/facebook, POST /channels/facebook/start, /pages, /connect. Rules: no business logic and no Prisma here.

import type { FastifyInstance, FastifyRequest } from "fastify";
import { BaseController } from "@sheetal/platform/core/controller";
import type { BusinessContext } from "@sheetal/platform/core/context";
import type { GrowthService } from "./growth.service.js";

export class GrowthController extends BaseController<never, never, never> {
  constructor(private readonly s: GrowthService, contextOf: (req: FastifyRequest) => Promise<BusinessContext>) {
    super(s as never, { basePath: "/channels", standardRoutes: [], contextOf });
  }
  protected override routes(app: FastifyInstance): void {
    const s = this.s, ctx = (req: FastifyRequest) => this.ctxOf(req);
    app.get("/ai/usage", async (req) => ({ data: await s.aiUsage(await ctx(req)) }));
    app.get("/analytics", async (req) => ({ data: await s.analytics(await ctx(req), req.query) }));
    app.get("/channels", async (req) => ({ data: await s.channels(await ctx(req)) }));
    app.post("/channels", async (req) => s.connect(await ctx(req), req.body));
    app.get("/channels/facebook", async (req) => ({ data: await s.facebookStatus(await ctx(req)) }));
    app.post("/channels/facebook/start", async (req) => ({ data: await s.facebookStart(await ctx(req), req.body) }));
    app.post("/channels/facebook/pages", async (req) => {
      // The reason is logged (Facebook's words, never a token) so a failed connect can be traced.
      try { return { data: await s.facebookPages(await ctx(req), req.body) }; }
      catch (e) { req.log.warn({ reason: (e as Error).message }, "facebook connect: no pages"); throw e; }
    });
    app.post("/channels/facebook/connect", async (req) => s.facebookConnect(await ctx(req), req.body));
    app.post<{ Params: { id: string } }>("/channels/:id/disconnect", async (req) => s.disconnect(await ctx(req), req.params.id));
  }
}
