-- Long-stay prices per room type (e.g. 3+ nights Rs. 3,800 a night; 15 nights Rs. 45,000). New optional column only.
ALTER TABLE "room_rules" ADD COLUMN "long_stay" JSONB;
