-- Plan «reserva en cola y hora exacta» (31 dic 2026)
-- Margen de preparación por sede (5 min por defecto) y por barbero (opcional).
ALTER TABLE "configuracion_barberia" ADD COLUMN "margen_preparacion_minutos" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "horarios_barbero" ADD COLUMN "margen_preparacion_minutos" INTEGER;

-- Reserva: modalidad (HORA_EXACTA / COLA), orden en cola, aviso próximo y
-- marcas de atención (Empezar / Terminar).
ALTER TABLE "reservas" ADD COLUMN "modalidad" VARCHAR(20) NOT NULL DEFAULT 'HORA_EXACTA';
ALTER TABLE "reservas" ADD COLUMN "orden_cola" INTEGER;
ALTER TABLE "reservas" ADD COLUMN "aviso_proximo_enviado" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "reservas" ADD COLUMN "atencion_iniciada_at" TIMESTAMPTZ(6);
ALTER TABLE "reservas" ADD COLUMN "atencion_terminada_at" TIMESTAMPTZ(6);

-- Estado diario de la cola por barbero (pausa y retraso).
CREATE TABLE "cola_estados" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "barberia_id" UUID NOT NULL,
  "barbero_id" UUID NOT NULL,
  "fecha" DATE NOT NULL,
  "pausada" BOOLEAN NOT NULL DEFAULT false,
  "retraso_minutos" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "cola_estados_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "cola_estados_barberia_id_barbero_id_fecha_key" ON "cola_estados"("barberia_id", "barbero_id", "fecha");
