-- Staff documents (People app): contracts, IDs and certificates per staff member, with expiry reminders. New table only.
CREATE TABLE "staff_documents" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "file" TEXT NOT NULL,
    "file_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "issued_on" DATE,
    "expires_on" DATE,
    "note" TEXT,
    "visible_to_staff" BOOLEAN NOT NULL DEFAULT true,
    "last_reminder" TEXT,
    "uploaded_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" TEXT,

    CONSTRAINT "staff_documents_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "staff_documents_tenant_id_user_id_idx" ON "staff_documents"("tenant_id", "user_id");
CREATE INDEX "staff_documents_expires_on_idx" ON "staff_documents"("expires_on");
