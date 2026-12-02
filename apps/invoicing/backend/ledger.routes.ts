// The books' addresses (Accounting, inside the Invoicing app). Registered by invoicingRoutes with the same capped business context.
//   GET  /ledger/overview                 money in hand, owed to you, you owe, VAT due, this year's profit
//   GET  /ledger/accounts                 the chart with balances (created the first time)
//   POST /ledger/accounts                 add an account          PATCH /ledger/accounts/:id   rename, renumber, turn off
//   GET  /ledger/entries?fy|from&to&accountId&page                 POST /ledger/entries         a manual entry
//   POST /ledger/entries/:id/reverse      the mirror entry
//   GET  /ledger/accounts/:id/ledger?fy|from&to    one account with opening, running and closing balance
//   GET  /ledger/posting                  the posting rules page     PUT /ledger/posting   save them     POST /ledger/posting/catch-up   post earlier records
//   GET  /ledger/reports/trial-balance | profit-loss | balance-sheet | vat  ?fy|from&to
// Rules: all checks are in ledger.service.ts.

import type { FastifyInstance, FastifyRequest } from "fastify";
import type { BusinessContext } from "@sheetal/platform/core/context";
import { LedgerService } from "./ledger.service.js";
import { PostingService } from "./ledger.posting.js";

export function ledgerRoutes(app: FastifyInstance, contextOf: (req: FastifyRequest) => Promise<BusinessContext>) {
  const s = new LedgerService();
  type P = { Params: { id: string } };
  app.get("/ledger/overview", async (req) => ({ data: await s.overview(await contextOf(req)) }));
  app.get("/ledger/accounts", async (req) => ({ data: await s.listAccounts(await contextOf(req)) }));
  app.post("/ledger/accounts", async (req) => s.addAccount(await contextOf(req), req.body));
  app.patch<P>("/ledger/accounts/:id", async (req) => s.editAccount(await contextOf(req), req.params.id, req.body));
  app.get<P>("/ledger/accounts/:id/ledger", async (req) => ({ data: await s.ledger(await contextOf(req), req.params.id, req.query) }));
  app.get("/ledger/entries", async (req) => s.listEntries(await contextOf(req), req.query));
  app.post("/ledger/entries", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => s.postManual(await contextOf(req), req.body));
  app.post<P>("/ledger/entries/:id/reverse", async (req) => s.reverse(await contextOf(req), req.params.id, req.body));
  app.get("/ledger/reports/trial-balance", async (req) => ({ data: await s.trialBalance(await contextOf(req), req.query) }));
  app.get("/ledger/reports/profit-loss", async (req) => ({ data: await s.profitLoss(await contextOf(req), req.query) }));
  app.get("/ledger/reports/balance-sheet", async (req) => ({ data: await s.balanceSheet(await contextOf(req), req.query) }));
  app.get("/ledger/reports/vat", async (req) => ({ data: await s.vat(await contextOf(req), req.query) }));
  const rules = new PostingService(s);
  app.get("/ledger/posting", async (req) => ({ data: await rules.page(await contextOf(req)) }));
  app.put("/ledger/posting", async (req) => rules.saveRules(await contextOf(req), req.body));
  app.post("/ledger/posting/catch-up", { config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async (req) => rules.catchUp(await contextOf(req)));
}
