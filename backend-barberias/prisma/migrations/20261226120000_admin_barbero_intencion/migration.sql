-- Add intention flag for admin barbero dual
ALTER TABLE "usuarios"
ADD COLUMN IF NOT EXISTS "tambien_atiende_como_barbero" BOOLEAN NOT NULL DEFAULT false;
