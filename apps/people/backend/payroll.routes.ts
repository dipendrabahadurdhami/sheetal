// Payroll addresses (People app). Registered by peopleRoutes() with the request's own context (payroll is business-wide, not cut by branch).
//   GET  /payroll/staff                    everyone with their pay set-up          PUT /payroll/staff/:userId   save a person's pay set-up
//   GET  /payroll/rules                    SSF and TDS rules                       PUT /payroll/rules           save them
//   GET  /payroll/runs                     the monthly runs                        POST /payroll/runs           { month } make a draft run
//   GET  /payroll/runs/:id                 one run with its payslips               DELETE /payroll/runs/:id     delete a draft
//   POST /payroll/runs/:id/refresh | approve | reopen | pay | email
//   PATCH /payroll/slips/:id               extra pay or a deduction on a draft payslip
//   GET  /payroll/my                       the person's own payslips (any member)
//   GET  /payroll/slips/:id                one payslip (own or with payroll.read)  GET /payroll/slips/:id/pdf   the PDF
// Rules: every check is in payroll.service.ts.

import type { FastifyInstance, FastifyRequest } from "fastify";
import type { BusinessContext } from "@sheetal/platform/core/context";
import type { EventBus } from "@sheetal/platform/core/events";
import { PayrollService } from "./payroll.service.js";

export function payrollRoutes(app: FastifyInstance, contextOf: (req: FastifyRequest) => Promise<BusinessContext>, bus: EventBus) {
  const s = new PayrollService({ bus });
  type P = { Params: { id: string } };
  app.get("/payroll/staff", async (req) => ({ data: await s.staff(await contextOf(req)) }));
  app.put<{ Params: { userId: string } }>("/payroll/staff/:userId", async (req) => s.savePay(await contextOf(req), req.params.userId, req.body));
  app.get("/payroll/rules", async (req) => ({ data: await s.getRules(await contextOf(req)) }));
  app.put("/payroll/rules", async (req) => s.saveRules(await contextOf(req), req.body));
  app.get("/payroll/runs", async (req) => ({ data: await s.runs(await contextOf(req)) }));
  app.post("/payroll/runs", async (req) => s.createRun(await contextOf(req), req.body));
  app.get<P>("/payroll/runs/:id", async (req) => ({ data: await s.run(await contextOf(req), req.params.id) }));
  app.delete<P>("/payroll/runs/:id", async (req) => s.deleteRun(await contextOf(req), req.params.id));
  app.post<P>("/payroll/runs/:id/refresh", async (req) => s.refreshRun(await contextOf(req), req.params.id));
  app.post<P>("/payroll/runs/:id/approve", async (req) => s.approve(await contextOf(req), req.params.id));
  app.post<P>("/payroll/runs/:id/reopen", async (req) => s.reopen(await contextOf(req), req.params.id));
  app.post<P>("/payroll/runs/:id/pay", async (req) => s.markPaid(await contextOf(req), req.params.id, req.body));
  app.post<P>("/payroll/runs/:id/email", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req) => s.emailRun(await contextOf(req), req.params.id));
  app.patch<P>("/payroll/slips/:id", async (req) => s.editSlip(await contextOf(req), req.params.id, req.body));
  app.get("/payroll/my", async (req) => ({ data: await s.mine(await contextOf(req)) }));
  app.get<P>("/payroll/slips/:id", async (req) => ({ data: await s.slip(await contextOf(req), req.params.id) }));
  app.get<P>("/payroll/slips/:id/pdf", async (req, reply) => {
    const f = await s.pdf(await contextOf(req), req.params.id);
    return reply.header("content-type", "application/pdf").header("content-disposition", `inline; filename="${f.name}"`).header("cache-control", "private, no-store").send(f.data);
  });
}
