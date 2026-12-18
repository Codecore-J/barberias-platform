# Decisión · índice de `usuario_roles` (postergado)

**Fecha:** 2026-12-03
**Alcance:** Fase 8.1 · auditoría de repositorio sin modificaciones
**Estado:** **POSTERGADO**. No se crea ningún índice en esta fase.

## 1. Qué se propuso y qué hay realmente

La propuesta era crear un índice sobre `usuario_roles` para la consulta que
resuelve la pertenencia a una sede (`usuario_id` + `barberia_id` + `estado`),
que hoy ejecuta `VinculoBarberiaGuard` en una sola consulta con dos `EXISTS`.

Índices reales en `usuario_roles` (verificados con `pg_indexes`, no solo con el
esquema Prisma):

| Índice | Columnas / orden | Predicado |
|---|---|---|
| `usuario_roles_pkey` | `id` | — |
| `uk_usuario_rol_global` | `usuario_id`, `rol_id` | `barberia_id IS NULL` |
| `uk_usuario_rol_sede` | `usuario_id`, `rol_id`, `barberia_id` | `barberia_id IS NOT NULL` |

No existe un índice que empiece por `(usuario_id, barberia_id)` ni por
`(barberia_id)`. El único reutilizable, `uk_usuario_rol_sede`, sirve **solo por
su prefijo `usuario_id`**: `barberia_id` es la tercera columna.

## 2. Por qué se posterga

No hay evidencia de que el índice mejore nada hoy; hay evidencia de lo
contrario. Medido en la instancia que usa el backend (`backend-barberias/.env`,
Neon, PostgreSQL 18.7), en la auditoría del 2026-12-03:

- `usuario_roles`: **24 filas**, `pg_relation_size` = **8 kB** (una página),
  `pg_total_relation_size` = 88 kB.
- `EXPLAIN` de la consulta del guard: `Seq Scan` con coste **0.00..1.03**; los
  dos `EXISTS` se resuelven como `SubPlan` con el mismo `Seq Scan`. El
  planificador elige seq scan porque la tabla cabe en una página: un índice
  nuevo **no se usaría**.
- Tamaño del resto del entorno medido: 6 sedes, 18 usuarios, 1 fila en
  `cliente_barberias`.

Crear el índice ahora solo añadiría coste de mantenimiento en cada escritura de
`usuario_roles` (altas, cambios de rol, suspensiones, borrados de sede) sin
ningún plan que lo aproveche. Un índice sin uso es deuda, no optimización.

## 3. Restricción del protocolo de migraciones

- Las **48** migraciones del proyecto no usan `CONCURRENTLY`.
- Prisma Migrate aplica cada migración dentro de una transacción y
  `render.yaml` ejecuta `prisma migrate deploy` en **cada arranque en frío**.
- Por tanto `BEGIN; CREATE INDEX CONCURRENTLY …; ROLLBACK;` **no es una opción
  viable**: PostgreSQL rechaza `CONCURRENTLY` dentro de un bloque de transacción
  explícito y Prisma lo rechazaría dentro del implícito.
- Si algún día se crea el índice, la vía compatible es un `CREATE INDEX` normal
  dentro de una migración versionada (Opción A de la auditoría 8.1). Bloquea
  escrituras de `usuario_roles` mientras construye, algo asumible con la tabla
  pequeña y con una ventana de baja actividad. `CONCURRENTLY` exigiría aplicar
  el SQL fuera de Prisma y registrar la migración con `prisma migrate resolve`,
  además de un procedimiento para detectar y eliminar índices inválidos
  (`pg_index.indisvalid = false`).

## 4. Qué medición activaría la decisión

La decisión se revisa cuando se cumpla **al menos una** de estas condiciones,
con datos de la instancia que sirve tráfico real:

1. **Volumen.** `usuario_roles` supera las **50 000 filas** (o el heap deja de
   caber holgadamente en caché), y el plan del guard deja de ser `Seq Scan`.
2. **Coste real.** `pg_stat_statements` sitúa la consulta del guard entre las
   más costosas por `total_exec_time` en una ventana de 7 días, con
   `mean_exec_time > 5 ms` y `calls` representativo del tráfico de sede.
3. **Plan medido.** `EXPLAIN (ANALYZE, BUFFERS)` sobre una copia/rama con datos
   representativos muestra filtrado secuencial costoso en `usuario_roles` para
   `usuario_id` + `barberia_id` + `estado`.

Consultas de solo lectura para revisarlo (ninguna escribe):

```sql
-- 1. Tamaño y volumen
SELECT count(*) FROM usuario_roles;
SELECT pg_size_pretty(pg_total_relation_size('usuario_roles'));

-- 2. Uso real de los índices existentes
SELECT indexrelname, idx_scan, idx_tup_read
FROM pg_stat_user_indexes
WHERE relname = 'usuario_roles';

-- 3. Plan del guard (sustituir los UUID)
EXPLAIN (ANALYZE, BUFFERS)
SELECT b.estado,
       EXISTS (SELECT 1 FROM usuario_roles ur
                WHERE ur.usuario_id = '…'::uuid
                  AND ur.barberia_id = b.id
                  AND ur.estado = 'ACTIVO') AS es_personal,
       EXISTS (SELECT 1 FROM cliente_barberias cb
                WHERE cb.usuario_id = '…'::uuid
                  AND cb.barberia_id = b.id
                  AND cb.estado_vinculacion = 'ACTIVO') AS es_cliente
FROM barberias b
WHERE b.id = '…'::uuid;

-- 4. Consultas más costosas (requiere pg_stat_statements)
SELECT calls, mean_exec_time, total_exec_time, query
FROM pg_stat_statements
WHERE query ILIKE '%usuario_roles%'
ORDER BY total_exec_time DESC
LIMIT 20;
```

Si se activa, la forma a evaluar con el plan delante es
`(usuario_id, barberia_id)` para el guard y, si aparece una consulta de
"personal por sede", `(barberia_id, estado)`. No se crean ambos "por si acaso".

## 5. Qué NO hacer

- No crear el índice dentro de esta fase ni "de paso" en otra migración.
- No usar `CREATE INDEX CONCURRENTLY` dentro de Prisma ni dentro de
  `BEGIN … ROLLBACK`.
- No convertir un `Seq Scan` barato en un índice sin uso apoyándose en
  intuiciones: la decisión se toma con el plan y con `pg_stat_statements`.

## 6. Revisión

Se revisa al cerrar la Fase 8.1 o cuando se cumpla alguna condición de §4.
La aprobación del cambio de esquema corresponde al usuario, no al agente.
