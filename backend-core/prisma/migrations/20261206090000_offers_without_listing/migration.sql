-- "I have this property" can now be said without a listing or an account.
ALTER TABLE "demand_matches" ALTER COLUMN "listing_id" DROP NOT NULL;
ALTER TABLE "demand_matches" ALTER COLUMN "user_id" DROP NOT NULL;
ALTER TABLE "demand_matches" ADD COLUMN "name" TEXT;
ALTER TABLE "demand_matches" ADD COLUMN "phone" TEXT;
