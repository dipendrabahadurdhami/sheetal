// The People app's reminder job: tells managers (and the staff member) when a staff document is within 30 days of expiring, within 7 days, and expired. Checked every
// 6 hours; safe to repeat (each stage is sent once per document). business/backend/src/jobs.ts registers it.

import type { FastifyInstance } from "fastify";
import type { JobSpec } from "@sheetal/platform/jobs/registry";
import { dbOf } from "@sheetal/platform/db/client";
import { nepalDay } from "@sheetal/backend-core/domain/payouts";
import { runDocumentReminders } from "./documents.service.js";

export const documentJob = (app: FastifyInstance): JobSpec => ({
  id: "people.documents", everyMs: 6 * 3600_000, firstRunMs: 80_000, failMessage: "staff document reminders failed",
  run: () => runDocumentReminders(dbOf(app as never), { today: nepalDay() }).then((r) => { if (r.notes) app.log.info(r, "staff document reminders"); }),
});
