-- Payroll and payslips (People app): pay set-up per staff member, the business's payroll rules, monthly runs and payslips. New tables only.
CREATE TABLE "staff_pay" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "basic_paisa" BIGINT NOT NULL,
    "allowances" JSONB NOT NULL DEFAULT '[]',
    "ssf" BOOLEAN NOT NULL DEFAULT true,
    "married" BOOLEAN NOT NULL DEFAULT false,
    "by_attendance" BOOLEAN NOT NULL DEFAULT false,
    "pan_no" TEXT,
    "ssf_no" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" TEXT,

    CONSTRAINT "staff_pay_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "staff_pay_tenant_id_user_id_key" ON "staff_pay"("tenant_id", "user_id");

CREATE TABLE "payroll_rules" (
    "tenant_id" TEXT NOT NULL,
    "rules" JSONB NOT NULL,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_rules_pkey" PRIMARY KEY ("tenant_id")
);

CREATE TABLE "pay_runs" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "note" TEXT,
    "approved_by" TEXT,
    "approved_at" TIMESTAMP(3),
    "paid_on" DATE,
    "paid_method" TEXT,
    "paid_by" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pay_runs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "pay_runs_tenant_id_month_key" ON "pay_runs"("tenant_id", "month");

CREATE TABLE "payslips" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "working_days" INTEGER NOT NULL,
    "paid_days" DOUBLE PRECISION NOT NULL,
    "unpaid_days" DOUBLE PRECISION NOT NULL,
    "basic_paisa" BIGINT NOT NULL,
    "allowances" JSONB NOT NULL DEFAULT '[]',
    "gross_paisa" BIGINT NOT NULL,
    "extra_paisa" BIGINT NOT NULL DEFAULT 0,
    "extra_note" TEXT,
    "absence_deduction_paisa" BIGINT NOT NULL DEFAULT 0,
    "ssf_employee_paisa" BIGINT NOT NULL DEFAULT 0,
    "ssf_employer_paisa" BIGINT NOT NULL DEFAULT 0,
    "tds_paisa" BIGINT NOT NULL DEFAULT 0,
    "other_deduction_paisa" BIGINT NOT NULL DEFAULT 0,
    "other_note" TEXT,
    "net_paisa" BIGINT NOT NULL,
    "details" JSONB NOT NULL DEFAULT '{}',
    "emailed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "payslips_run_id_user_id_key" ON "payslips"("run_id", "user_id");
CREATE INDEX "payslips_tenant_id_user_id_idx" ON "payslips"("tenant_id", "user_id");
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "pay_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
