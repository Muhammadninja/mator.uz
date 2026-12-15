-- Driver's Village market API sync. Additive only: a nullable column and a unique
-- index over it (NULLs are distinct, so every existing row stays valid and no row
-- is rewritten). Application code from before this migration keeps working.
-- Deploy this migration BEFORE the application version that reads it.

-- AlterTable
ALTER TABLE "stocks" ADD COLUMN     "source_item_code" VARCHAR(64);

-- CreateIndex
CREATE UNIQUE INDEX "stocks_seller_id_source_system_source_item_code_key" ON "stocks"("seller_id", "source_system", "source_item_code");
