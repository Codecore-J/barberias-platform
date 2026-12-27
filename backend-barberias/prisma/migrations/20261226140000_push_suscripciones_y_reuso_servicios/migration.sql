-- Push real (VAPID) · suscripciones de navegador/PWA por usuario.
CREATE TABLE IF NOT EXISTS "suscripciones_push" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "usuario_id" UUID NOT NULL,
  "endpoint" TEXT NOT NULL,
  "p256dh" VARCHAR(255) NOT NULL,
  "auth" VARCHAR(255) NOT NULL,
  "creado_en" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "actualizado_en" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "suscripciones_push_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "suscripciones_push_endpoint_key"
  ON "suscripciones_push" ("endpoint");

CREATE INDEX IF NOT EXISTS "idx_suscripciones_push_usuario"
  ON "suscripciones_push" ("usuario_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'suscripciones_push_usuario_id_fkey'
  ) THEN
    ALTER TABLE "suscripciones_push"
      ADD CONSTRAINT "suscripciones_push_usuario_id_fkey"
      FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Cuenta dual ADMIN_BARBERIA + BARBERO · el servicio declarado en la sede se
-- reutiliza como espejo en el catálogo del barbero sin volver a crearlo.
ALTER TABLE "servicios_barbero"
  ADD COLUMN IF NOT EXISTS "servicio_id" UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'servicios_barbero_servicio_id_fkey'
  ) THEN
    ALTER TABLE "servicios_barbero"
      ADD CONSTRAINT "servicios_barbero_servicio_id_fkey"
      FOREIGN KEY ("servicio_id") REFERENCES "servicios"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "servicios_barbero_servicio_id_key"
  ON "servicios_barbero" ("servicio_id");

-- Backfill: servicios ya declarados en "Administrar sede" por una cuenta que
-- también es BARBERO en esa misma sede. Idempotente gracias a ON CONFLICT.
INSERT INTO "servicios_barbero" (
  "servicio_id",
  "categoria_id",
  "barbero_id",
  "barberia_id",
  "nombre_personalizado",
  "descripcion",
  "imagen_url",
  "imagen_public_id",
  "precio",
  "duracion_minutos",
  "activo"
)
SELECT
  s."id",
  s."categoria_id",
  ur_barbero."usuario_id",
  s."barberia_id",
  s."nombre",
  s."descripcion",
  s."imagen_url",
  s."imagen_public_id",
  s."precio",
  s."duracion_estimada",
  (s."estado" = 'ACTIVO')
FROM "servicios" s
JOIN "usuario_roles" ur_admin
  ON ur_admin."barberia_id" = s."barberia_id"
 AND ur_admin."estado" = 'ACTIVO'
JOIN "roles" r_admin
  ON r_admin."id" = ur_admin."rol_id"
 AND r_admin."nombre" = 'ADMIN_BARBERIA'
JOIN "usuario_roles" ur_barbero
  ON ur_barbero."barberia_id" = s."barberia_id"
 AND ur_barbero."usuario_id" = ur_admin."usuario_id"
 AND ur_barbero."estado" = 'ACTIVO'
JOIN "roles" r_barbero
  ON r_barbero."id" = ur_barbero."rol_id"
 AND r_barbero."nombre" = 'BARBERO'
WHERE s."categoria_id" IS NOT NULL
ON CONFLICT DO NOTHING;
