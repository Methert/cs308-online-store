-- Distributors become their own table, and every order is split into one shipment per
-- distributor, so part of an order can be delivered while the rest is still on the way.
-- Generated with prisma migrate diff, then reordered by hand so existing rows are copied over
-- before the old products.distributor column is dropped.

-- CreateTable
CREATE TABLE "distributors" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "distributors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "distributors_name_key" ON "distributors"("name");

-- Copy the distributor names products already have.
INSERT INTO "distributors" ("name")
SELECT DISTINCT "distributor" FROM "products";

-- AlterTable: point every product at its distributor row, then drop the text column.
ALTER TABLE "products" ADD COLUMN "distributor_id" INTEGER;
UPDATE "products" p SET "distributor_id" = d."id" FROM "distributors" d WHERE d."name" = p."distributor";
ALTER TABLE "products" ALTER COLUMN "distributor_id" SET NOT NULL;
ALTER TABLE "products" DROP COLUMN "distributor";

-- CreateTable
CREATE TABLE "shipments" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "distributor_id" INTEGER NOT NULL,
    "status" "order_status" NOT NULL DEFAULT 'processing',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "shipments_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN "shipment_id" INTEGER;

-- CreateIndex
CREATE INDEX "shipments_distributor_id_idx" ON "shipments"("distributor_id");

-- CreateIndex
CREATE INDEX "shipments_status_idx" ON "shipments"("status");

-- CreateIndex
CREATE UNIQUE INDEX "shipments_order_id_distributor_id_key" ON "shipments"("order_id", "distributor_id");

-- CreateIndex
CREATE INDEX "products_distributor_id_idx" ON "products"("distributor_id");

-- CreateIndex
CREATE INDEX "order_items_shipment_id_idx" ON "order_items"("shipment_id");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_distributor_id_fkey" FOREIGN KEY ("distributor_id") REFERENCES "distributors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_distributor_id_fkey" FOREIGN KEY ("distributor_id") REFERENCES "distributors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing orders: one shipment per distributor in the order, with the order's current status.
INSERT INTO "shipments" ("order_id", "distributor_id", "status", "created_at", "updated_at")
SELECT DISTINCT o."id", p."distributor_id", o."status", o."created_at", o."updated_at"
FROM "orders" o
JOIN "order_items" oi ON oi."order_id" = o."id"
JOIN "products" p ON p."id" = oi."product_id";

UPDATE "order_items" oi SET "shipment_id" = s."id"
FROM "products" p, "shipments" s
WHERE p."id" = oi."product_id" AND s."order_id" = oi."order_id" AND s."distributor_id" = p."distributor_id";


-- Rules Prisma cannot express in the schema
-- A distributor has a real name.
ALTER TABLE "distributors" ADD CONSTRAINT "distributors_name_check" CHECK (length(btrim("name")) > 0 AND length("name") <= 200);

-- An order item may only sit in a shipment of its own order and of its product's distributor.
CREATE FUNCTION "order_items_shipment_check"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."shipment_id" IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM "shipments" s
        JOIN "products" p ON p."id" = NEW."product_id"
        WHERE s."id" = NEW."shipment_id"
          AND s."order_id" = NEW."order_id"
          AND s."distributor_id" = p."distributor_id"
    ) THEN
        RAISE EXCEPTION 'order item % does not belong to shipment %', NEW."id", NEW."shipment_id"
            USING ERRCODE = 'check_violation', CONSTRAINT = 'order_items_shipment_check';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "order_items_shipment_check"
    BEFORE INSERT OR UPDATE OF "shipment_id", "order_id", "product_id" ON "order_items"
    FOR EACH ROW EXECUTE FUNCTION "order_items_shipment_check"();

-- Keep Supabase's public API closed: no policies, so only the backend (table owner) can read or write.
ALTER TABLE "distributors" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shipments" ENABLE ROW LEVEL SECURITY;
