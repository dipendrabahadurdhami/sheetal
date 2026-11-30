-- Online booking from the website: the guest's payment screenshot (private file name) and the transaction id they typed.
ALTER TABLE "bookings" ADD COLUMN "payment_proof" TEXT;
ALTER TABLE "bookings" ADD COLUMN "payment_ref" TEXT;
