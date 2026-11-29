-- Complaints desk: ticket numbers, categories, timeline, attachments, feedback, reopen, idempotency.
-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ComplaintStatus" ADD VALUE 'CANCELLED';
ALTER TYPE "ComplaintStatus" ADD VALUE 'REOPENED';

-- AlterTable
ALTER TABLE "complaints" ADD COLUMN     "cancel_reason" TEXT,
ADD COLUMN     "cancelled_at" TIMESTAMP(3),
ADD COLUMN     "category_id" TEXT,
ADD COLUMN     "closed_at" TIMESTAMP(3),
ADD COLUMN     "feedback_at" TIMESTAMP(3),
ADD COLUMN     "last_reopened_at" TIMESTAMP(3),
ADD COLUMN     "rating" INTEGER,
ADD COLUMN     "reopen_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "review" TEXT,
ADD COLUMN     "sub_category_id" TEXT,
ADD COLUMN     "ticket_number" TEXT;

-- CreateTable
CREATE TABLE "complaint_events" (
    "id" TEXT NOT NULL,
    "complaint_id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "from_status" "ComplaintStatus",
    "to_status" "ComplaintStatus",
    "actor_type" TEXT NOT NULL,
    "actor_id" TEXT,
    "actor_name" TEXT,
    "message" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "complaint_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "complaint_attachments" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "complaint_id" TEXT NOT NULL,
    "comment_id" TEXT,
    "file_key" TEXT NOT NULL,
    "resource_type" TEXT NOT NULL DEFAULT 'image',
    "format" TEXT,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "uploaded_by_type" TEXT NOT NULL,
    "uploaded_by_id" TEXT NOT NULL,
    "presign_expires_at" TIMESTAMP(3) NOT NULL,
    "attached_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "complaint_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "complaint_sequences" (
    "tenant_id" TEXT NOT NULL,
    "last_value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "complaint_sequences_pkey" PRIMARY KEY ("tenant_id")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'IN_PROGRESS',
    "response_status" INTEGER,
    "response_body" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "complaint_events_complaint_id_created_at_idx" ON "complaint_events"("complaint_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "complaint_attachments_file_key_key" ON "complaint_attachments"("file_key");

-- CreateIndex
CREATE INDEX "complaint_attachments_complaint_id_status_idx" ON "complaint_attachments"("complaint_id", "status");

-- CreateIndex
CREATE INDEX "complaint_attachments_uploaded_by_id_created_at_idx" ON "complaint_attachments"("uploaded_by_id", "created_at");

-- CreateIndex
CREATE INDEX "idempotency_keys_expires_at_idx" ON "idempotency_keys"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_keys_scope_key_key" ON "idempotency_keys"("scope", "key");

-- CreateIndex
CREATE INDEX "complaints_resident_id_created_at_idx" ON "complaints"("resident_id", "created_at");

-- CreateIndex
CREATE INDEX "complaints_building_id_status_idx" ON "complaints"("building_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "complaints_tenant_id_ticket_number_key" ON "complaints"("tenant_id", "ticket_number");

-- CreateIndex
CREATE INDEX "complaint_comments_user_id_created_at_idx" ON "complaint_comments"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "complaint_events" ADD CONSTRAINT "complaint_events_complaint_id_fkey" FOREIGN KEY ("complaint_id") REFERENCES "complaints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaint_attachments" ADD CONSTRAINT "complaint_attachments_complaint_id_fkey" FOREIGN KEY ("complaint_id") REFERENCES "complaints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaint_attachments" ADD CONSTRAINT "complaint_attachments_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "complaint_comments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Give every existing complaint a ticket number (per tenant, oldest first) and move the counter past them.
WITH numbered AS (
  SELECT "id", "tenant_id", ROW_NUMBER() OVER (PARTITION BY "tenant_id" ORDER BY "created_at", "id") AS n
  FROM "complaints" WHERE "ticket_number" IS NULL
)
UPDATE "complaints" c
SET "ticket_number" = 'CMP-' || LPAD(numbered.n::text, 6, '0')
FROM numbered WHERE c."id" = numbered."id";

ALTER TABLE "complaints" ALTER COLUMN "ticket_number" SET NOT NULL;

INSERT INTO "complaint_sequences" ("tenant_id", "last_value")
SELECT "tenant_id", COUNT(*)::int FROM "complaints" GROUP BY "tenant_id"
ON CONFLICT ("tenant_id") DO UPDATE SET "last_value" = EXCLUDED."last_value";

-- Map the old free-text category to the stable category codes used by the complaint config.
UPDATE "complaints" SET "category_id" = CASE LOWER(TRIM("category"))
  WHEN 'plumbing' THEN 'PLUMBING' WHEN 'electrical' THEN 'ELECTRICAL' WHEN 'cleaning' THEN 'CLEANING'
  WHEN 'pest control' THEN 'PEST_CONTROL' WHEN 'food quality' THEN 'FOOD_QUALITY' WHEN 'noise' THEN 'NOISE'
  WHEN 'security' THEN 'SECURITY' WHEN 'wifi' THEN 'WIFI' ELSE 'OTHER' END
WHERE "category_id" IS NULL;

-- Give old tickets a starting timeline entry so every ticket has one.
INSERT INTO "complaint_events" ("id", "complaint_id", "type", "to_status", "actor_type", "message", "created_at")
SELECT gen_random_uuid()::text, "id", 'CREATED', 'OPEN', 'SYSTEM', 'Complaint submitted', "created_at" FROM "complaints";
