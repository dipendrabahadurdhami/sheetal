-- Housekeeping board (Hotel app): who cleans a room, and the log of every room state change. One new column and one new table; nothing is changed or removed.
ALTER TABLE "rooms" ADD COLUMN "assignee_id" TEXT;

CREATE TABLE "housekeeping_log" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "room_id" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT NOT NULL,
    "assignee_id" TEXT,
    "note" TEXT,
    "by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "housekeeping_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "housekeeping_log_tenant_id_room_id_created_at_idx" ON "housekeeping_log"("tenant_id", "room_id", "created_at");
CREATE INDEX "housekeeping_log_tenant_id_created_at_idx" ON "housekeeping_log"("tenant_id", "created_at");
