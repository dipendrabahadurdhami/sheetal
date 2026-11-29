-- Webmail mail admin: a mailbox that can manage the business's mailboxes from sheetalproperty.com/mail.
ALTER TABLE "mailboxes" ADD COLUMN "web_admin" BOOLEAN NOT NULL DEFAULT false;
