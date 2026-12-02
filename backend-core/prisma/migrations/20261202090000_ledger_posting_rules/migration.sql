-- Accounting posts by itself: each business's posting rules (on or off per source, start date, which accounts). New table only.
CREATE TABLE "ledger_posting_rules" (
    "tenant_id" TEXT NOT NULL,
    "rules" JSONB NOT NULL,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_posting_rules_pkey" PRIMARY KEY ("tenant_id")
);

