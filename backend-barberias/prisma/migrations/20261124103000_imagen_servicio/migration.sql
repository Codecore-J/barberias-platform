-- AlterTable
ALTER TABLE "servicios" ADD COLUMN IF NOT EXISTS "imagen_url" VARCHAR(500);
ALTER TABLE "servicios" ADD COLUMN IF NOT EXISTS "imagen_public_id" VARCHAR(255);