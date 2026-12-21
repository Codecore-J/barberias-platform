-- 20 dic 2026 · el registro público pasa a verificar por correo y deja de
-- pedir teléfono. La columna `usuarios.telefono` era NOT NULL con UNIQUE; pasa
-- a admitir NULL. En PostgreSQL un índice UNIQUE permite múltiples NULL, así
-- que varias cuentas sin teléfono conviven sin chocar.
-- El CHECK `chk_usuario_telefono_10_digitos` ya contempla `telefono IS NULL`.
ALTER TABLE "usuarios" ALTER COLUMN "telefono" DROP NOT NULL;
