-- 22 dic 2026 · ADMIN_BARBERIA global (sin sede) es válido.
--
-- El panel global (`POST /plataforma/usuarios`) crea un `ADMIN_BARBERIA` sin
-- sede: el administrador de la plataforma lo vincula a una sede después. El
-- trigger anterior (`trg_usuario_rol_sede_obligatoria`) rechazaba CUALQUIER rol
-- de ámbito BARBERIA con `barberia_id = NULL`, incluido `ADMIN_BARBERIA`, lo
-- que producía un 500 "Error inesperado en la base de datos." al crearlo.
--
-- Se exime `ADMIN_BARBERIA`: solo los demás roles de ámbito BARBERIA (BARBERO,
-- etc.) siguen obligando a indicar sede. El trigger de administrador único
-- (`trg_admin_barberia_unico_por_sede`) ya sale temprano con `barberia_id IS
-- NULL`, así que no compite por una sede inexistente.

CREATE OR REPLACE FUNCTION fn_usuario_rol_sede_obligatoria() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  nombre_del_rol text;
  ambito_del_rol text;
BEGIN
  SELECT r."nombre", r."ambito"
    INTO nombre_del_rol, ambito_del_rol
    FROM "roles" r
   WHERE r."id" = NEW."rol_id";

  IF ambito_del_rol = 'BARBERIA'
     AND NEW."barberia_id" IS NULL
     AND nombre_del_rol <> 'ADMIN_BARBERIA' THEN
    RAISE EXCEPTION
      'Un rol de ámbito BARBERIA requiere barberia_id (rol %)',
      NEW."rol_id"
      USING ERRCODE = '23514',
            CONSTRAINT = 'chk_usuario_rol_sede_obligatoria',
            HINT = 'Indica la sede del vínculo o usa un rol de ámbito GLOBAL.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_usuario_rol_sede_obligatoria ON "usuario_roles";

CREATE TRIGGER trg_usuario_rol_sede_obligatoria
BEFORE INSERT OR UPDATE OF "rol_id", "barberia_id" ON "usuario_roles"
FOR EACH ROW EXECUTE FUNCTION fn_usuario_rol_sede_obligatoria();
