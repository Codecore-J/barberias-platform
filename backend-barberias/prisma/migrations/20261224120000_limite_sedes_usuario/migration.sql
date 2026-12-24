ALTER TABLE "usuarios" ADD COLUMN IF NOT EXISTS "limite_sedes" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "usuarios" ADD COLUMN IF NOT EXISTS "limite_sedes_expira_at" TIMESTAMPTZ;
ALTER TABLE "usuarios" ADD COLUMN IF NOT EXISTS "limite_sedes_otorgado_por" UUID;
ALTER TABLE "usuarios" ADD COLUMN IF NOT EXISTS "limite_sedes_otorgado_at" TIMESTAMPTZ;
ALTER TABLE "usuarios" ADD COLUMN IF NOT EXISTS "limite_sedes_motivo" VARCHAR(500);
