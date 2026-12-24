-- AlterTable
ALTER TABLE "servicios" ADD COLUMN IF NOT EXISTS "categoria_id" UUID;

-- Data migration: ensure a global default category exists and backfill.
INSERT INTO "categorias_servicio" ("id", "barberia_id", "nombre", "descripcion", "activa", "orden", "creado_at", "actualizado_at")
SELECT gen_random_uuid(), NULL, 'General', 'Categoría general', true, 0, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "categorias_servicio" WHERE "barberia_id" IS NULL);

UPDATE "servicios"
SET "categoria_id" = (SELECT "id" FROM "categorias_servicio" WHERE "barberia_id" IS NULL ORDER BY "creado_at" ASC LIMIT 1)
WHERE "categoria_id" IS NULL;

-- FK (nullable: legacy/test rows may have no category; new services require it at API level).

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'servicios_categoria_id_fkey'
  ) THEN
    ALTER TABLE "servicios"
      ADD CONSTRAINT "servicios_categoria_id_fkey"
      FOREIGN KEY ("categoria_id") REFERENCES "categorias_servicio"("id") ON DELETE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "idx_servicios_categoria" ON "servicios"("categoria_id");