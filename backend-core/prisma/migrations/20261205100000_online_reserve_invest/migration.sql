-- Reserve a project unit and invest from the website: the buyer payment screenshot (private file name) and the transaction id they typed.
ALTER TABLE "reservations" ADD COLUMN "payment_proof" TEXT;
ALTER TABLE "reservations" ADD COLUMN "payment_ref" TEXT;
ALTER TABLE "commitments" ADD COLUMN "payment_proof" TEXT;
ALTER TABLE "commitments" ADD COLUMN "payment_ref" TEXT;
