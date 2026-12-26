-- Añade 'LEIDA' al catálogo de estados de notificaciones para marcar lectura
-- sin cambiar el esquema (reutiliza la columna `estado` existente).
ALTER TABLE "notificaciones"
  DROP CONSTRAINT "notificaciones_estado_check";

ALTER TABLE "notificaciones"
  ADD CONSTRAINT "notificaciones_estado_check"
  CHECK ("estado" IN ('PENDIENTE', 'ENVIADO', 'FALLIDO', 'LEIDA'));
