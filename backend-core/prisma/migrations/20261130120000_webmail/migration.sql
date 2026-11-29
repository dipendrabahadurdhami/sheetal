-- Webmail (sheetalproperty.com/mail): a mailbox's own password and its sign-ins.
ALTER TABLE "mailboxes" ADD COLUMN "web_password_hash" TEXT;
ALTER TABLE "mailboxes" ADD COLUMN "web_password_set_at" TIMESTAMP(3);
ALTER TABLE "mailboxes" ADD COLUMN "web_fails" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "mailboxes" ADD COLUMN "web_locked_until" TIMESTAMP(3);

CREATE TABLE "webmail_sessions" (
    "id" TEXT NOT NULL,
    "mailbox_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "ip" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "webmail_sessions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "webmail_sessions_token_hash_key" ON "webmail_sessions"("token_hash");
CREATE INDEX "webmail_sessions_mailbox_id_idx" ON "webmail_sessions"("mailbox_id");
ALTER TABLE "webmail_sessions" ADD CONSTRAINT "webmail_sessions_mailbox_id_fkey" FOREIGN KEY ("mailbox_id") REFERENCES "mailboxes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
