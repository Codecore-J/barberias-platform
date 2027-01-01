import 'reflect-metadata';
import { beforeAll, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { ExecutionContext, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AppModule } from '../src/app.module.js';
import { ROLES_KEY } from '../src/iam/infrastructure/roles.decorator.js';
import { AUTENTICADO_KEY } from '../src/iam/infrastructure/autenticado.decorator.js';
import { IS_PUBLIC_KEY } from '../src/iam/infrastructure/public.decorator.js';
import { RolesGuard } from '../src/iam/infrastructure/roles.guard.js';
import {
  AMBITO_BARBERIA,
  AMBITO_GLOBAL,
  ROL_ADMINISTRADOR,
  ROL_ADMIN_BARBERIA,
  ROL_BARBERO,
  ROL_CLIENTE,
} from '../src/iam/domain/roles.js';
import type { UsuarioAutenticado } from '../src/iam/domain/jwt.interface.js';

/**
 * E1-05 · Matriz de permisos rol × ruta.
 *
 * El test no necesita base de datos: compila `AppModule` (sin inicializar los
 * módulos) y lee SOLO los metadatos de los decoradores, igual que
 * `test/route-security.spec.ts`.
 *
 * Comprueba dos cosas distintas y ambas son la política del dueño:
 *
 *  1. `POLITICA_DECLARADA`: los roles que declara cada decorador. Es lo que el
 *     código tiene que escribir, sin deducciones ni atajos.
 *  2. `MATRIZ_ESPERADA`: a qué roles `RolesGuard` concede realmente la ruta.
 *     T-11 (opción A): el guard ya no tiene jerarquía y concede exactamente la
 *     lista declarada, así que una ruta 📕 `ADMINISTRADOR ❌` en la matriz no
 *     deja entrar al global.
 *
 * Cualquier ruta nueva que no esté en las dos constantes hace fallar el test:
 * una ruta sin decisión de permisos no puede entrar en `main`.
 */

const ROLES = [ROL_ADMINISTRADOR, ROL_ADMIN_BARBERIA, ROL_BARBERO, ROL_CLIENTE] as const;
type Rol = (typeof ROLES)[number];

const BARBERIA_ID = '11111111-1111-4111-8111-111111111111';

const VERBO: Record<RequestMethod, string> = {
  [RequestMethod.GET]: 'GET',
  [RequestMethod.POST]: 'POST',
  [RequestMethod.PUT]: 'PUT',
  [RequestMethod.DELETE]: 'DELETE',
  [RequestMethod.PATCH]: 'PATCH',
  [RequestMethod.ALL]: 'ALL',
  [RequestMethod.OPTIONS]: 'OPTIONS',
  [RequestMethod.HEAD]: 'HEAD',
  [RequestMethod.SEARCH]: 'SEARCH',
} as Record<RequestMethod, string>;

const TODOS: Rol[] = [ROL_ADMINISTRADOR, ROL_ADMIN_BARBERIA, ROL_BARBERO, ROL_CLIENTE];

/**
 * Roles que declara cada decorador. Las rutas `@Public` y `@Autenticado` no
 * declaran lista, así que admiten a los cuatro.
 *
 * T-11 (23 nov 2026): esta es la política OBJETIVO de la matriz. Con la opción
 * A, `RolesGuard` no concede nada por jerarquía, así que cada lista es la
 * decisión completa de la ruta. Los comentarios de más abajo que digan «el
 * ADMINISTRADOR entra por jerarquía» describen el estado anterior a T-11.
 */
const POLITICA_DECLARADA: Record<string, Rol[]> = {
  'GET /': TODOS,
  'POST /auth/register': TODOS,
  'POST /auth/login': TODOS,
  'GET /auth/me': TODOS,
  // QA2-02 · cierre de sesión: `@Autenticado` sin lista de roles, igual que
  // `GET /auth/me`. No hay rol que exigir —cierra la sesión del propio token— y
  // el usuario sale del JWT, no del cuerpo. Sin token el guard responde 401.
  'POST /auth/logout': TODOS,
  'POST /auth/forgot-password': TODOS,
  'POST /auth/reset-password': TODOS,
  'POST /auth/verify-password': TODOS,
  // Diagnóstico de correo (Pieza 2): solo ADMINISTRADOR.
  'POST /auth/diagnostico-correo': [ROL_ADMINISTRADOR],
  // V2.1 · verificación OTP: son rutas `@Autenticado`, sin lista de roles, así
  // que admiten a los cuatro. Lo que las acota no es el rol sino la bandera de
  // teléfono verificado, y esa comprobación la hace `VerificacionGuard` en las
  // rutas de RESERVA, no aquí.
  'POST /auth/send-otp': TODOS,
  'POST /auth/verify-otp': TODOS,
  // T-21 · salida de la cuenta pendiente: también `@Autenticado` sin lista de
  // roles. El límite no es el rol sino el estado de verificación del canal (403
  // si ya está verificado), y el `usuarioId` sale del token.
  'POST /auth/otp/resend': TODOS,
  'PATCH /auth/otp/update-contact': TODOS,
  'GET /health,api/v1/health': TODOS,
  // H64 (2026-10-14): sonda de VIDA separada de la de preparación. Es `@Public`
  // como la otra (la consulta la infraestructura, sin token) y no comprueba nada
  // externo: si dependiera de Redis, un parpadeo de la cola se convertiría en un
  // reinicio de la instancia.
  'GET /health/liveness,api/v1/health/liveness': TODOS,
  'GET /notificaciones/mis-notificaciones': TODOS,
  'PATCH /notificaciones/:id/leida': TODOS,
  'POST /notificaciones/marcar-todas-leidas': TODOS,
  // Aviso de reservas · push real del propio usuario autenticado (la clave
  // pública es necesaria para suscribirse; las privadas no salen del backend).
  'GET /notificaciones/push/clave-publica': TODOS,
  'POST /notificaciones/push/suscribir': TODOS,
  'POST /notificaciones/push/desuscribir': TODOS,
  // Refresco suave · firma de cambios del usuario/sede, solo autenticado.
  'GET /sincronizacion/revision': TODOS,
  // Fase 7 · el webhook de WhatsApp es `@Public` (lo llama un proveedor, no un
  // navegador) y su autenticación es el secreto x-webhook-secret, que el
  // RolesGuard no conoce: por eso la decisión del guard es «deja pasar a los
  // cuatro», igual que el resto de rutas públicas.
  'POST /webhooks/whatsapp/': TODOS,

  'GET /auditoria/': [ROL_ADMINISTRADOR],
  'GET /auditoria/estadisticas': [ROL_ADMINISTRADOR],
  'POST /auditoria/purgar': [ROL_ADMINISTRADOR],

  'GET /shops/': TODOS,
  'POST /shops/': [ROL_ADMINISTRADOR, ROL_ADMIN_BARBERIA],
  'GET /shops/all': [ROL_ADMINISTRADOR],
  'GET /shops/:shopId/staff': [ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  'POST /shops/:shopId/staff': [ROL_ADMIN_BARBERIA],
  'PATCH /shops/:shopId/staff/:userId': [ROL_ADMIN_BARBERIA],
  'GET /shops/:shopId': TODOS,
  'PATCH /shops/:shopId/select': [ROL_CLIENTE, ROL_BARBERO, ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  'PATCH /shops/:shopId': [ROL_ADMINISTRADOR],
  // E2-07 (2026-10-13): el borrado lógico de la sede pasa a ser un cambio de
  // estado explícito. La ruta usa `:id` (no `:barberiaId`), así que el guard NO
  // resuelve la sede del parámetro y la política es la lista plana: el
  // ADMINISTRADOR global (decisión 4).
  'PATCH /shops/:shopId/status': [ROL_ADMINISTRADOR],
  'DELETE /shops/:shopId': [ROL_ADMINISTRADOR],
  // F6 / T-64 · el logo lo sube SOLO el ADMIN_BARBERIA de la sede. El
  // ADMINISTRADOR global no sube logos: crear y suspender sedes es suyo
  // (T-11), la marca de la sede es de su dueño.
  'PATCH /shops/:shopId/logo': [ROL_ADMIN_BARBERIA],
  // F6 / T-66 · catálogo público de divisiones: sin sesión, así que el guard
  // deja pasar a cualquier rol (mismo criterio que `/health`).
  'GET /divisiones/:paisCodigo': TODOS,
  // F6 / T-66 · confirmación por coordenadas: pública, igual que el catálogo.
  'GET /divisiones/ubicacion': TODOS,
  'POST /shops/link': [ROL_CLIENTE, ROL_ADMINISTRADOR],
  // E3-12/2 (2026-10-17): la invitación de la sede (regla 1.10). La ruta usa
  // `:id`, así que el guard NO resuelve la sede del parámetro y la política es
  // la lista plana del decorador: la pertenencia la exige
  // `BarberiaService.obtenerInvitacion` (403) con la MISMA regla que ya entrega
  // `codigoAcceso` en la lectura por id (E1-05/E1-07). El CLIENTE queda fuera
  // —no es él quien comparte la puerta de entrada— y el ADMINISTRADOR entra por
  // jerarquía (E1-04).
  'GET /shops/:shopId/invitation': [ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  // E3-11 (2026-10-11): la configuración de la barbería la consulta y la
  // modifica la SEDE; el `RolesGuard` la acota al `barberiaId` del parámetro.
  'GET /shops/:shopId/settings/': [ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  // Decisión 8 (T-11): el ADMINISTRADOR global lee la configuración y no la
  // escribe. La ruta declara su política completa, sin fail-open.
  'PATCH /shops/:shopId/settings/': [ROL_ADMIN_BARBERIA],
  // Paso 10: analíticas operativas y de retención (solo admin de sede / plataforma).
  'GET /shops/:shopId/analytics/': [ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  // Paso 13: descarga CSV del mismo panel. Es el mismo balance financiero, así
  // que la política es idéntica y el guard vuelve a acotar la sede del parámetro.
  'GET /shops/:shopId/analytics/export': [ROL_ADMIN_BARBERIA],
  // T-15 · métricas consolidadas de la PLATAFORMA: solo el ADMINISTRADOR
  // global. Un ADMIN_BARBERIA no ve la facturación de otras sedes (D05).
  'GET /analytics/plataforma/hoy': [ROL_ADMINISTRADOR],
  // Paso 12: resumen consolidado multisede / franquicia. E4-04: la ruta vive en
  // `BarberiaController` (antes que `:shopId`), así que ya no lleva la barra
  // final que arrastraba el controlador propio con `@Controller('shops/overview')`.
  // QA prod 22 dic 2026: el consolidado lo consume también el ADMINISTRADOR
  // global sin sede (`/admin/analiticas`); el alcance lo decide el servicio
  // (`esAdministradorGlobal`). Sin el rol global la ruta respondía 403 a la
  // pantalla de analíticas consolidada.
  'GET /shops/overview': [ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],

  // E3-13 (2026-10-11): el nombre y el responsable solo cambian por solicitud
  // aprobada. La ruta usa `:id` (no `:barberiaId`), así que el guard NO resuelve
  // la sede del parámetro: la pertenencia real la comprueba el servicio
  // (`SOLO_ADMIN_BARBERIA`, 403) y eso lo cubre el E2E de E3-13. La bandeja de
  // plataforma es exclusiva del ADMINISTRADOR global.
  'POST /shops/:shopId/change-requests': [ROL_ADMIN_BARBERIA],
  // La sede necesita ver el estado de lo que propuso; la resolución sigue
  // siendo de la plataforma (D26), así que esta lectura no tiene acciones de
  // escritura. El ADMINISTRADOR global la lee en solo lectura (23 dic 2026).
  'GET /shops/:shopId/change-requests': [ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  // E4-03 (2026-10-12): la bandeja de restringidos es de la SEDE. Como en
  // E3-13 la ruta usa `:id` y el guard no resuelve la sede del parámetro, así
  // que la pertenencia la exige el servicio (403). D48: la lista es local y no
  // existe ninguna acción de cuenta global en estos dos endpoints.
  'GET /shops/:shopId/restricted-clients/': [ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  // Decisión 8: el global ve la bandeja (GET) y no levanta la restricción.
  'POST /shops/:shopId/restricted-clients/:clientId/reactivate': [ROL_ADMIN_BARBERIA],
  'GET /plataforma/solicitudes-cambio/': [ROL_ADMINISTRADOR],
  'POST /plataforma/solicitudes-cambio/:id/resolver': [ROL_ADMINISTRADOR],
  // E3-12 (2026-10-15): la 6.ª vinculación (D10) la resuelve la PLATAFORMA.
  // El límite se cuenta por USUARIO, no por sede, así que la sede es parte
  // interesada y no puede decidir: `@Roles(ADMINISTRADOR)` en las tres rutas,
  // como las otras dos bandejas globales. `test/e3-12-vinculacion.e2e-spec.ts`
  // comprueba además que el ADMIN_BARBERIA de la sede recibe 403.
  'GET /plataforma/vinculaciones/pendientes': [ROL_ADMINISTRADOR],
  'POST /plataforma/vinculaciones/:id/aprobar': [ROL_ADMINISTRADOR],
  'POST /plataforma/vinculaciones/:id/rechazar': [ROL_ADMINISTRADOR],
  // H54 (E4-03/2, 2026-10-12): el cliente consulta su PROPIO estado en esa sede.
  // La ruta usa `:barberiaId`, así que el guard SÍ acota por el parámetro; el
  // servicio vuelve a acotar por el usuario del token (nunca datos de otro).
  // `@Get()` sin argumento compone la ruta con barra final (igual que `GET /barberias/`).
  'GET /shops/:shopId/membership/': [ROL_CLIENTE],
  // E3-12/3 (2026-10-15): la desvinculación a petición del cliente (la otra
  // mitad de 1.9). Misma ruta base que `mi-estado` y por la misma razón: el
  // `:barberiaId` deja que el guard acote la sede del parámetro, y el servicio
  // vuelve a acotar por el usuario del token. Solo `CLIENTE`: cerrar el vínculo
  // de otro no es una operación de nadie más.
  'POST /shops/:shopId/membership/unlink': [ROL_CLIENTE],
  // H72 (2026-10-16): `GET /mi-estado/barberias` lista las sedes PROPIAS del
  // CLIENTE con vínculo `ACTIVO` o `PENDIENTE_APROBACION`, excluyendo
  // `DESVINCULADO` y las barberías inactivas. No cuelga de `/barberias` porque
  // esa base ya significa «donde YO SOY responsable» (E1-07). Sin `:barberiaId`,
  // así que el guard solo filtra el rol y el acotado por el usuario del token lo
  // exige el servicio. Solo CLIENTE: el staff tiene sus propios listados.
  'GET /mi-estado/barberias': [ROL_CLIENTE],

  // Fase 3: el estado de fidelización de TODAS sus sedes en una sola lectura,
  // para que el cliente no abra una petición por sede.
  'GET /mi-estado/membresias': [ROL_CLIENTE],
  // E3-12/2 (2026-10-17): la entrada del cliente por invitación (regla 1.10).
  // Hermana de `desvincular`: vive bajo `mi-estado` —el espacio del vínculo
  // propio— y es del CLIENTE, porque el vínculo que se crea es el suyo. Sin
  // `:barberiaId` (la sede se nombra por código o por enlace en el CUERPO), así
  // que el guard solo filtra el rol y el acotado por usuario lo hace el
  // servicio con el usuario del token. Reutiliza `vincularCliente`, así que D10
  // y la reapertura de H71 son las mismas que en la fila 20.
  'POST /mi-estado/unirse': [ROL_CLIENTE],
  // E4-03/5 (2026-10-12): suspender o reactivar la CUENTA global es exclusivo del
  // ADMINISTRADOR de la plataforma (D05/D09/D48). La sede no entra por aquí: su
  // penalización es local y su vía es `clientes/:clienteId/reactivar`.
  'PATCH /plataforma/usuarios/:id/estado': [ROL_ADMINISTRADOR],
  // Bandeja de usuarios de la plataforma: la lista completa de cuentas es del
  // ADMINISTRADOR global, igual que cambiarles el estado. La sede no la ve.
  'GET /plataforma/usuarios/': [ROL_ADMINISTRADOR],
  // F8 / T-81: los KPI de la bandeja son la misma capacidad que gestionar
  // cuentas; leerlos no es una acción nueva de la matriz.
  'GET /plataforma/usuarios/resumen': [ROL_ADMINISTRADOR],
  // Admins de barbería disponibles para asignar a una sede nueva (alta de sede).
  'GET /plataforma/usuarios/admins-barberia': [ROL_ADMINISTRADOR],
  // Alta administrativa de una cuenta: el ADMINISTRADOR elige el rol y, para los
  // roles de sede, la barbería. La sede no crea cuentas (eso es `personal`).
  'POST /plataforma/usuarios/': [ROL_ADMINISTRADOR],
  // Historial de auditoría de UNA cuenta (suspensiones, reactivaciones, motivos).
  // Es la vista global del comportamiento de una cuenta: solo plataforma.
  'GET /plataforma/usuarios/:id/auditoria': [ROL_ADMINISTRADOR],
  // I-05 (2026-11-05): vínculos de rol de una cuenta, con su sede. Alimenta el
  // modal de roles de la bandeja; la sede no los ve.
  'GET /plataforma/usuarios/:id/roles': [ROL_ADMINISTRADOR],
  // I-05: conceder o retirar el rol GLOBAL de administrador. Es el único que
  // tiene sentido desde plataforma; los de sede se cambian en `.../staff`.
  'PATCH /plataforma/usuarios/:id/administrador': [ROL_ADMINISTRADOR],
  // Límite de sedes por admin de barbería: otorgar/revocar es exclusivo del
  // ADMINISTRADOR global.
  'PATCH /plataforma/usuarios/:id/limite-sedes': [ROL_ADMINISTRADOR],
  // Tarjeta de cuenta: vista resumida de una cuenta (admin global).
  'GET /plataforma/usuarios/:id/tarjeta': [ROL_ADMINISTRADOR],
  // F7 / T-72: eliminación REAL de la cuenta. Sustituye al cambio de estado
  // cuando lo que se quiere es que el correo vuelva a estar libre.
  'DELETE /plataforma/usuarios/:id': [ROL_ADMINISTRADOR],
  // F7 / T-74: resumen de solo lectura del borrado para el modal.
  'GET /plataforma/usuarios/:id/eliminacion': [ROL_ADMINISTRADOR],
  // F7 / T-73: transferir la administración de una sede antes de eliminar al
  // dueño actual. Es gestión de sedes: solo el ADMINISTRADOR global.
  'PATCH /plataforma/sedes/:sedeId/transferir-admin': [ROL_ADMINISTRADOR],

  // 23 dic 2026 · el ADMINISTRADOR global lee los bloqueos en solo lectura.
  'GET /shops/:shopId/appointments/schedule/blocks': [ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  'POST /shops/:shopId/appointments/schedule/blocks': [ROL_ADMIN_BARBERIA],
  // E2-07: `DELETE .../bloqueos/:id` —que borraba la fila— pasa a
  // `POST .../bloqueos/:id/liberar`, que fija `liberado_at` y conserva el rastro.
  'POST /shops/:shopId/appointments/schedule/blocks/:id/release': [ROL_ADMIN_BARBERIA],
  'GET /shops/:shopId/appointments/schedule/availability': TODOS,
  'POST /shops/:shopId/appointments/schedule/availability': TODOS,
  'GET /shops/:shopId/appointments/schedule/availability/detail': TODOS,
  // E4-02 (2026-10): los huecos de espacio son lectura de la capacidad de venta
  // de la sede, no gestión de agenda, así que el BARBERO queda fuera (§E4-02/2).
  // El CLIENTE los consulta para su propia reserva y el ADMINISTRADOR es
  // transversal por jerarquía (E1-04), que MATRIZ_ESPERADA lo añade solo.
  'GET /shops/:shopId/appointments/schedule/slots': [
    ROL_CLIENTE,
    ROL_ADMIN_BARBERIA,
    ROL_ADMINISTRADOR,
  ],

  // F5 · solicitar es de la sede (ADMIN_BARBERIA y BARBERO); resolver sigue
  // siendo solo de la plataforma. Las cuatro rutas `records` del flujo viejo
  // se eliminaron: la sede pide y la plataforma decide.
  'POST /shops/:shopId/antecedentes/solicitudes/': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  // 23 dic 2026 · el ADMINISTRADOR global lee la bandeja de la sede en solo lectura.
  'GET /shops/:shopId/antecedentes/solicitudes/': [ROL_BARBERO, ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  // F5-03 · la bandeja global y la decisión son de la plataforma.
  'GET /antecedentes/solicitudes/': [ROL_ADMINISTRADOR],
  'PATCH /antecedentes/solicitudes/:id': [ROL_ADMINISTRADOR],
  'GET /shops/:shopId/antecedentes/clientes/': [ROL_BARBERO, ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],

  // 23 dic 2026 · el ADMINISTRADOR global lee los horarios de la sede en solo lectura.
  'GET /shops/:shopId/hours/': [ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  'POST /shops/:shopId/hours/': [ROL_ADMIN_BARBERIA],
  // T-11: la lectura acompaña a la escritura. Quien declara su horario propio
  // puede consultarlo; el `barberoId` sale del JWT en las dos.
  'GET /shops/:shopId/hours/mine': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'POST /shops/:shopId/hours/mine': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  // V3 fase 5 · semana propia del barbero (días libres y descansos). El
  // `barberoId` sale del JWT: la ruta no lo lleva ni en la ruta ni en el cuerpo.
  // T-11 (23 nov 2026): la lectura acompaña a la escritura, igual que en
  // `/hours/mine`. Quien declara su semana puede consultarla.
  'GET /shops/:shopId/mi-horario/': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'PUT /shops/:shopId/mi-horario/': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  // V3 · plantilla base semanal (recurrente, sin sede). Misma política que la
  // semana de la sede: es el barbero quien declara su horario, y el `barberoId`
  // sale del JWT. La sede del path solo autoriza el vínculo.
  // T-11 (23 nov 2026): la lectura acompaña a la escritura también aquí. Quien
  // puede guardar su plantilla puede leerla.
  'GET /shops/:shopId/mi-horario/base': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'PUT /shops/:shopId/mi-horario/base': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  // F4-02: el barbero lee las de la sede y las suyas; el filtro por barbero sale
  // del token, así que la ruta no le abre las de un compañero.
  'GET /shops/:shopId/hours/exceptions': [ROL_ADMIN_BARBERIA, ROL_BARBERO, ROL_ADMINISTRADOR],
  'POST /shops/:shopId/hours/exceptions': [ROL_ADMIN_BARBERIA],
  // F4-01: el barbero registra su propia excepción; el servicio rechaza la de
  // un compañero (403 «tu propia agenda»), así que la lista incluye los dos.
  'POST /shops/:shopId/hours/barbers/:barberoId/exceptions': [ROL_ADMIN_BARBERIA, ROL_BARBERO],
  // F4-04: resolver la propuesta de horario base es `horario.base.aprobar`, que
  // la matriz da solo al ADMIN_BARBERIA. El barbero PROPONE (PUT …/mi-horario/base)
  // y el ADMINISTRADOR global no gobierna la plantilla de nadie.
  'PATCH /shops/:shopId/hours/barbers/:barberoId/base': [ROL_ADMIN_BARBERIA],

  'GET /shops/:shopId/payments/audit': [ROL_ADMIN_BARBERIA],
  // E3-09 (2026-10): el guard admite al BARBERO y al ADMIN_BARBERIA en
  // POST /cobros (decisiones 2 y 3: el global no cobra). Lo que se añade es una
  // comprobación de SERVICIO: un BARBERO solo cobra las reservas asignadas a
  // él (y las sin asignar solo las cobra un ADMIN), que el guard no puede ver
  // porque no consulta la reserva. Cubierto por
  // `test/pago-barbero-asignado.e2e-spec.ts` (5 casos, rojo→verde) y por el
  // describe E3-09 de `src/pago/application/pago.service.spec.ts`.
  'POST /shops/:shopId/payments/': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  // H68 (2026-10-18): §7.3 · corregir un cobro. El recibo de la sede es la
  // lectura del dinero cobrado y la anulación es una decisión administrativa,
  // así que las dos son de la SEDE: el BARBERO cobra (E3-09) pero no deshace un
  // ingreso. La ruta de anulación usa `:id` (no `:barberiaId`), así que el guard
  // NO resuelve la sede del parámetro y la pertenencia la vuelve a exigir
  // `PagoService.anularPago` con la sede del PAGO (403 `ANULACION_SOLO_ADMIN` si
  // quien anula es barbero de esa sede, 404 si el cobro es de otra sede).
  // 23 dic 2026 · el ADMINISTRADOR global lee el historial de pagos en solo lectura.
  'GET /shops/:shopId/payments/history': [ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  // V3 fase 6: el cobro desde la agenda (mismos roles que la caja histórica) y
  // el arqueo diario, que es decisión de la sede.
  'POST /pagos/cobrar': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'GET /caja/hoy': [ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  'POST /caja/cierre': [ROL_ADMIN_BARBERIA],
  'POST /shops/:shopId/payments/:id/void': [ROL_ADMIN_BARBERIA],

  // E3-03 (2026-10): la única fila de cuatro roles se parte en dos. El alias
  // `/reservas` lo usaban DOS pantallas: el wizard del cliente
  // (`reserva-wizard.component.ts`, manda `barberoId: null`) y el modal de
  // walk-in de la agenda (`walk-in-modal.component.ts`, exige `barberoId`).
  // Con la ruta walk-in separada, cada una recibe su política real: el alias
  // vuelve a ser exclusivo del CLIENTE y el walk-in, que solo ocurre en la
  // sede y siempre con barbero, queda para el staff. No se debilita ninguna
  // de las dos: se sustituyen 4 aserciones mezcladas por 2 + 2 más estrictas.
  'POST /shops/:shopId/appointments/': [ROL_CLIENTE],
  'POST /shops/:shopId/appointments/walk-in': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  // Fase 3 · cita directa COBRADA en un solo paso. No lo declara el BARBERO a
  // propósito: abrir una cita al vuelo y cobrarla mueve la caja del día, y
  // deshacer un cobro ya es una decisión administrativa (H68, §7.3). El barbero
  // sigue cobrando lo suyo desde su agenda con `POST /shops/:shopId/payments`.
  'POST /shops/:shopId/appointments/walk-in-pago': [ROL_ADMIN_BARBERIA],
  // D44: la cotización sin persistir la usan tanto el wizard del cliente (que
  // necesita cotizar antes de crear su propia reserva) como el modal de
  // walk-in, así que declara los cuatro roles: cotizar no persiste nada y el
  // CLIENTE debe poder consultar el precio de su futura reserva.
  'POST /shops/:shopId/appointments/quote': [ROL_CLIENTE, ROL_BARBERO, ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  'GET /shops/:shopId/appointments/mine': [ROL_CLIENTE],
  // Aviso de reservas · contador de pendientes para la campana del staff.
  'GET /shops/:shopId/appointments/pending-count': [ROL_ADMIN_BARBERIA, ROL_BARBERO, ROL_ADMINISTRADOR],
  'GET /shops/:shopId/appointments/:id': [ROL_ADMIN_BARBERIA, ROL_BARBERO, ROL_CLIENTE],
  // E2-02 (2026-10-11): `PATCH .../reservas/:id/estado` se eliminó. Era un
  // «pon el estado que quieras» que escribía directo sobre `reservas.estado`
  // sin comprobar el grafo de §5.2: con ella, un ADMIN podía saltarse
  // aceptar/rechazar/cancelar y hasta cobrar sin pasar por caja. La matriz
  // pierde esa fila (64 → 63 rutas) y el único escritor de estado es ahora
  // `ReservaService.cambiarEstado`, privado y con la máquina delante.
  'POST /shops/:shopId/appointments/:id/no-show': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  // E3-04 (2026-10-09): aceptar y rechazar una solicitud son decisiones de la
  // SEDE, no del barbero: la misma matriz que el no presentado (D02) y que el
  // cambio de estado (decisión 11, hoy ya sin ruta genérica). El `RolesGuard`
  // las acota al `barberiaId` del parámetro, así que un admin de otra sede
  // recibe 403.
  'POST /shops/:shopId/appointments/:id/accept': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'POST /shops/:shopId/appointments/:id/reject': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  // E3-05 (2026-10-09): cancelar la declaran los tres roles. El CLIENTE dueño
  // cancela lo suyo y la sede cancela por mostrador; lo que el guard NO puede
  // ver —que la reserva sea del CLIENTE que la cancela— lo exige el servicio
  // (403 RESERVA_AJENA) y lo cubren las pruebas de servicio y el E2E.
  'POST /shops/:shopId/appointments/:id/cancel': [ROL_CLIENTE, ROL_BARBERO, ROL_ADMIN_BARBERIA],
  // E3-06 (2026-10-09): reprogramar una reserva vigente es una decisión de la
  // SEDE, como aceptar, rechazar o marcar el no presentado: la misma política y
  // el mismo acotado por `barberiaId` del parámetro. La vía del CLIENTE para
  // cambiar de horario es la propuesta con ventana de 10 minutos (§5.4), que
  // sigue pendiente como tarea del backlog.
  'PATCH /shops/:shopId/appointments/:id/reschedule': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  // E3-08 (2026-10-10): la cancelación especial (D17) es una decisión de la SEDE
  // con motivo obligatorio, así que declara los mismos dos roles que aceptar,
  // rechazar o reprogramar. La propuesta de horario (D18) es la vía del CLIENTE
  // dueño y su bandeja de resolución (aceptar/rechazar) vuelve a ser de la SEDE.
  'POST /shops/:shopId/appointments/:id/special-cancellation': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'POST /shops/:shopId/appointments/:id/propose-time': [ROL_CLIENTE],
  'POST /shops/:shopId/appointments/exceptional-proposals': [ROL_CLIENTE],
  'POST /shops/:shopId/appointments/:id/propose-exceptional-time': [ROL_CLIENTE],
  'POST /shops/:shopId/appointments/proposals/:proposalId/exceptional/accept': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'POST /shops/:shopId/appointments/proposals/:proposalId/exceptional/reject': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'POST /shops/:shopId/appointments/proposals/:proposalId/withdraw': [ROL_CLIENTE],
  'POST /shops/:shopId/appointments/:id/proposed-time/accept': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'POST /shops/:shopId/appointments/:id/proposed-time/reject': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  // H-03: bandeja de propuestas de horario pendientes de la sede. Misma política
  // que aceptar/rechazar (D02): es decisión de la SEDE, no del barbero ni del
  // cliente. El ADMINISTRADOR global entra por jerarquía (E1-04).
  // 23 dic 2026 · el ADMINISTRADOR global lee la bandeja en solo lectura.
  'GET /shops/:shopId/appointments/proposals/pending': [ROL_BARBERO, ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  // Decisión del dueño (23 nov 2026, opción a): el BARBERO sigue leyendo la
  // agenda con `agenda.propia.ver`; `obtenerAgendaDiaria` recorta la respuesta a
  // SU columna (T-18) y el ADMINISTRADOR global deja de entrar.
  'GET /shops/:shopId/appointments/day': [ROL_ADMIN_BARBERIA, ROL_BARBERO, ROL_ADMINISTRADOR],
  // Plan «reserva en cola y hora exacta» (31 dic 2026).
  'GET /shops/:shopId/appointments/queue/estimate': [ROL_CLIENTE, ROL_BARBERO, ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  'POST /shops/:shopId/appointments/queue/': [ROL_CLIENTE],
  'GET /shops/:shopId/appointments/queue/': [ROL_BARBERO, ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  'POST /shops/:shopId/appointments/queue/delay': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'POST /shops/:shopId/appointments/queue/pause': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'POST /shops/:shopId/appointments/queue/:id/start': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'POST /shops/:shopId/appointments/queue/:id/finish': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  'POST /shops/:shopId/appointments/queue/:id/to-exact': [ROL_BARBERO, ROL_ADMIN_BARBERIA],
  // D16 (Especificación §2/§3.1): el catálogo lo opera el personal de la sede.
  // Las escrituras son del BARBERO y del ADMIN_BARBERIA (en V1 suele ser el
  // único responsable/operador). El ADMINISTRADOR global queda FUERA de la
  // escritura aunque `RolesGuard` le conceda acceso por jerarquía (E1-04); de eso
  // se ocupa `OperadorBarberiaGuard`. Las lecturas conservan al CLIENTE porque
  // son la vitrina pública y el wizard.
  'GET /shops/:shopId/services/': [ROL_ADMIN_BARBERIA, ROL_BARBERO, ROL_CLIENTE, ROL_ADMINISTRADOR],
  'POST /shops/:shopId/services/': [ROL_ADMIN_BARBERIA],
  'GET /shops/:shopId/services/:id': [ROL_ADMIN_BARBERIA, ROL_BARBERO, ROL_CLIENTE, ROL_ADMINISTRADOR],
  'PATCH /shops/:shopId/services/:id': [ROL_ADMIN_BARBERIA],
  // E2-07: el `DELETE` del catálogo se parte en los dos verbos del cambio de
  // estado. Desactivar tiene reglas de negocio (422) que el guard no puede ver.
  'PATCH /shops/:shopId/services/:id/deactivate': [ROL_ADMIN_BARBERIA],
  'PATCH /shops/:shopId/services/:id/reactivate': [ROL_ADMIN_BARBERIA],
  'PATCH /shops/:shopId/services/:id/imagen': [ROL_ADMIN_BARBERIA],

  'GET /shops/:shopId/combos/': [ROL_ADMIN_BARBERIA, ROL_BARBERO, ROL_CLIENTE, ROL_ADMINISTRADOR],
  'POST /shops/:shopId/combos/': [ROL_ADMIN_BARBERIA],
  'GET /shops/:shopId/combos/:id': [ROL_ADMIN_BARBERIA, ROL_BARBERO, ROL_CLIENTE, ROL_ADMINISTRADOR],
  'PATCH /shops/:shopId/combos/:id': [ROL_ADMIN_BARBERIA],
  'PATCH /shops/:shopId/combos/:id/deactivate': [ROL_ADMIN_BARBERIA],
  'PATCH /shops/:shopId/combos/:id/reactivate': [ROL_ADMIN_BARBERIA],

  // E4-02 · D22 (2026-10-20): el alta de la lista de espera es del CLIENTE: el
  // `usuarioId` sale del token, así que la ruta no lleva `:barberiaId` y el
  // guard solo filtra el rol. El ADMINISTRADOR global entra por jerarquía
  // (E1-04), que MATRIZ_ESPERADA añade solo.
  'POST /lista-espera/': [ROL_CLIENTE],
  // V3 · catálogo híbrido (2026-10-29). La taxonomía es de la SEDE: las
  // categorías las crea y edita su ADMIN_BARBERIA —OperadorBarberiaGuard cierra
  // el paso del ADMINISTRADOR global por jerarquía, igual que en el catálogo de
  // E1-05— y el BARBERO solo las lee para publicar dentro.
  'POST /shops/:shopId/categorias/': [ROL_ADMINISTRADOR],
  'GET /shops/:shopId/categorias/': [ROL_CLIENTE, ROL_BARBERO, ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],
  'PATCH /shops/:shopId/categorias/:id': [ROL_ADMINISTRADOR],
  // T-21 (backlog de catálogo, fase 2) · borrado de una categoría GLOBAL. La
  // política es la misma que la escritura de la taxonomía y solo procede si
  // ningún servicio de barbero la usa (409 `CATEGORIA_CON_SERVICIOS`). Ojo: este
  // `T-21` es el del catálogo, no el `T-21` de OTP que suma otra ruta más abajo.
  'DELETE /shops/:shopId/categorias/:id': [ROL_ADMINISTRADOR],
  // T-17 · detalle de categoría: misma política de lectura que el listado
  // (el ADMINISTRADOR global entra por la jerarquía de E1-04, en solo lectura).
  'GET /shops/:shopId/categorias/:id': [ROL_CLIENTE, ROL_BARBERO, ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],

  // V3 · catálogo de plataforma (ADMINISTRADOR global, sin sede). La taxonomía
  // es global: nace con barberiaId = null y aplica a todas las sedes.
  'POST /categorias/': [ROL_ADMINISTRADOR],
  'GET /categorias/': [ROL_ADMINISTRADOR],
  'GET /categorias/:id': [ROL_ADMINISTRADOR],
  'PATCH /categorias/:id': [ROL_ADMINISTRADOR],
  'DELETE /categorias/:id': [ROL_ADMINISTRADOR],

  // V3 · el catálogo anidado que consume el frontend del cliente. Se declaran los
  // cuatro roles porque es la vitrina (como GET /shops/:shopId/services): la
  // pertenencia a la sede la exige VinculoBarberiaGuard, no la lista de roles.
  'GET /shops/:shopId/servicios': [ROL_CLIENTE, ROL_BARBERO, ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR],

  // V3 · servicios PROPIOS del barbero. Solo BARBERO: el barberoId sale del JWT
  // y SoloBarberoGuard impide que el ADMINISTRADOR global (jerarquía de E1-04) o
  // el ADMIN_BARBERIA publiquen «en su nombre». El ADMINISTRADOR aparece en la
  // matriz esperada porque el guard global lo deja pasar; la denegación efectiva
  // es del guard de la ruta, que la matriz no modela.
  'POST /shops/:shopId/mis-servicios': [ROL_BARBERO],
  'GET /shops/:shopId/mis-servicios': [ROL_BARBERO],
  'PATCH /shops/:shopId/mis-servicios/:id': [ROL_BARBERO],
  // T-24 · imagen del servicio: misma política que editarlo, solo el BARBERO
  // dueño (el `barberoId` sale del JWT).
  'PATCH /shops/:shopId/mis-servicios/:id/imagen': [ROL_BARBERO],

  // T-27/T-28 · solicitudes de servicio: el barbero pide (su barberoId sale del
  // JWT) y el ADMIN_BARBERIA de la sede ve la bandeja y la resuelve; el
  // ADMINISTRADOR global no entra por jerarquía (T-11).
  'POST /shops/:shopId/solicitudes-servicio/': [ROL_BARBERO],
  'GET /shops/:shopId/solicitudes-servicio/': [ROL_ADMIN_BARBERIA],
  'PATCH /shops/:shopId/solicitudes-servicio/:id': [ROL_ADMIN_BARBERIA],
  // T-28 · foto de la solicitud PENDIENTE: la sube su barbero dueño, igual que
  // la manda; la sede no edita la foto de una solicitud, la resuelve.
  'PATCH /shops/:shopId/solicitudes-servicio/:id/imagen': [ROL_BARBERO],

  // V3 · reasignar barbero. Es una decisión de la SEDE (D02), como aceptar o
  // reprogramar. La ruta NO lleva :shopId, así que el guard solo filtra el rol y
  // la pertenencia la exige ReservaService.asignarBarbero contra la sede de la
  // reserva (403 RESERVA_AJENA); mismo patrón que la anulación de un cobro (H68).
  'PATCH /reservas/:id/asignar-barbero': [ROL_BARBERO, ROL_ADMIN_BARBERIA],

};

/**
 * Decisión efectiva de `RolesGuard` por ruta y rol. T-11 (opción A): el guard
 * ya no concede nada por jerarquía, así que la decisión efectiva es exactamente
 * la lista declarada. Si una ruta no declara `ADMINISTRADOR`, el global no entra.
 */
const MATRIZ_ESPERADA: Record<string, Rol[]> = POLITICA_DECLARADA;

interface RutaDescubierta {
  clave: string;
  verbo: string;
  ruta: string;
  metodo: string;
  controlador: string;
  handler: (...args: unknown[]) => unknown;
  clase: object;
  esPublica: boolean;
  esAutenticada: boolean;
  roles: string[] | undefined;
  esTenant: boolean;
}

describe('Matriz de permisos rol × ruta (E1-05)', () => {
  let rutas: RutaDescubierta[] = [];
  let guard: RolesGuard;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const discovery = moduleRef.get(DiscoveryService);
    const scanner = new MetadataScanner();
    const reflector = moduleRef.get(Reflector);
    guard = moduleRef.get(RolesGuard);

    rutas = [];

    for (const { instance, metatype } of discovery
      .getControllers()
      .filter((wrapper) => !!wrapper.instance && !!wrapper.metatype)) {
      const prefijo = Reflect.getMetadata(PATH_METADATA, metatype as object);
      if (!prefijo) continue;

      const prototipo = Object.getPrototypeOf(instance);

      for (const nombre of scanner.getAllMethodNames(prototipo)) {
        if (nombre === 'constructor') continue;

        const descriptor = Object.getOwnPropertyDescriptor(prototipo, nombre);
        const manejador = descriptor?.value;
        if (typeof manejador !== 'function') continue;

        const verbo = Reflect.getMetadata(METHOD_METADATA, manejador);
        if (verbo === undefined) continue;

        const sufijo = Reflect.getMetadata(PATH_METADATA, manejador) ?? '';
        const ruta = `/${[prefijo, sufijo].filter(Boolean).join('/')}`.replace(/\/+/g, '/');

        const objetivos = [manejador, metatype as object];
        const esPublica = reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, objetivos) === true;
        const esAutenticada = reflector.getAllAndOverride<boolean>(AUTENTICADO_KEY, objetivos) === true;
        const roles = reflector.getAllAndOverride<string[]>(ROLES_KEY, objetivos);

        const verboTexto = VERBO[verbo as RequestMethod] ?? String(verbo);

        rutas.push({
          clave: `${verboTexto} ${ruta}`,
          verbo: verboTexto,
          ruta,
          metodo: nombre,
          controlador: (metatype as { name: string }).name,
          handler: manejador,
          clase: metatype as object,
          esPublica,
          esAutenticada: esAutenticada,
          roles,
          esTenant: ruta.includes(':shopId'),
        });
      }
    }

    rutas.sort((a, b) => a.clave.localeCompare(b.clave));
  }, 60_000);

  /** Usuario sintético con UN solo rol, para no medir nada que no sea la ruta. */
  function usuario(rol: Rol): UsuarioAutenticado {
    const global = rol === ROL_ADMINISTRADOR;
    return {
      id: 'usuario-de-prueba',
      correo: 'matriz@prueba.local',
      roles: [rol],
      rolesDetallados: [
        {
          nombre: rol,
          barberiaId: global ? null : BARBERIA_ID,
          ambito: global ? AMBITO_GLOBAL : AMBITO_BARBERIA,
        },
      ],
    };
  }

  function contexto(ruta: RutaDescubierta, rol: Rol): ExecutionContext {
    const request = {
      method: ruta.verbo,
      originalUrl: ruta.ruta,
      params: ruta.esTenant ? { shopId: BARBERIA_ID } : {},
      headers: {},
      query: {},
      user: usuario(rol),
    };

    return {
      getHandler: () => ruta.handler,
      getClass: () => ruta.clase,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  }

  /** El guard lanza `ForbiddenException` cuando deniega: eso es un `false`. */
  function permite(ruta: RutaDescubierta, rol: Rol): boolean {
    try {
      return guard.canActivate(contexto(ruta, rol)) === true;
    } catch {
      return false;
    }
  }

  // E2-02 (2026-10-11): eran 64 rutas; `PATCH /reservas/:id/estado` se eliminó
  // (ver la nota del diccionario), así que quedaban 63. E3-11 sumó los dos
  // endpoints de configuración (GET y PATCH /barberias/:barberiaId/configuracion)
  // y quedaban 65. E3-13 sumó la solicitud de la sede y la bandeja de plataforma
  // (listar y resolver): 68. E4-02 sumó los huecos de espacio (69) y E4-03 la
  // bandeja local de restringidos con su reactivación: 71. La Ola 2 del sprint
  // sumó `mi-estado` (H54) y la suspensión de cuenta (E4-03/5): 73. La Ola 3
  // (E2-07) retiró los cuatro `@Delete` y añadió los verbos del vocabulario del
  // diseño: `PATCH /barberias/:id/estado`, `POST .../bloqueos/:id/liberar` y los
  // cuatro `desactivar`/`reactivar` del catálogo → 73 − 4 + 6 = 75. La Fase 2
  // (H63, 2026-10-14) no añadió rutas. H64 suma la sonda de vida separada: 76.
  // E3-12 (2026-10-15) suma la bandeja de plataforma de la 6.ª vinculación y sus
  // dos resoluciones (aprobar y rechazar): 79. E3-12/3 suma la salida del
  // cliente (`POST .../mi-estado/desvincular`): 80. E3-12/2 sumó la invitación de
  // la sede y la unión del cliente: 83. H68 (2026-10-18) suma el historial de
  // cobros y la anulación de un pago: 85. E4-02 (2026-10-20) suma el alta de la
  // lista de espera (Carril B): 86. El listado de usuarios de plataforma suma
  // `GET /plataforma/usuarios`: 87. La bandeja de administración suma el alta
  // (`POST /plataforma/usuarios`) y el historial de una cuenta
  // (`GET /plataforma/usuarios/:id/auditoria`): 89. La Fase 7 suma el webhook de
  // retención (`POST /webhooks/whatsapp`, @Public): 90.
  it('descubrir las rutas del servidor y todas tienen decision', () => {
    const claves = rutas.map((r) => r.clave);
    expect(claves.length).toBeGreaterThanOrEqual(90);

    const sinDecision = claves.filter((clave) => !(clave in POLITICA_DECLARADA));
    expect(
      sinDecision.length === 0
        ? ''
        : `rutas sin decision en la matriz:\n${sinDecision.join('\n')}`,
    ).toBe('');

    const sobrantes = Object.keys(POLITICA_DECLARADA).filter((clave) => !claves.includes(clave));
    expect(
      sobrantes.length === 0
        ? ''
        : `decisiones de la matriz que ya no existen en el servidor:\n${sobrantes.join('\n')}`,
    ).toBe('');
  }, 60_000);

  it('declarar en cada decorador la politica aprobada', () => {
    const desviaciones: string[] = [];

    for (const ruta of rutas) {
      const esperados = POLITICA_DECLARADA[ruta.clave];
      const declarados = ruta.roles ?? [];

      if (declarados.length > 0) {
        // El orden de la lista de roles no significa nada para el guard: se
        // compara como conjunto.
        const mismaLista =
          declarados.length === esperados.length &&
          declarados.every((rol) => esperados.includes(rol as Rol));
        if (!mismaLista) {
          desviaciones.push(
            `${ruta.clave} · declara @Roles(${declarados.join(', ')}) y la politica es @Roles(${esperados.join(', ')})`,
          );
        }
        continue;
      }

      // Sin `@Roles`: solo se admiten las rutas abiertas a cualquier autenticado.
      if (!ruta.esPublica && !ruta.esAutenticada) {
        desviaciones.push(`${ruta.clave} · sin @Public, @Autenticado ni @Roles`);
        continue;
      }
      if (ruta.esPublica && ruta.esAutenticada) {
        desviaciones.push(`${ruta.clave} · declara @Public y @Autenticado a la vez`);
      }
    }

    expect(
      desviaciones.length === 0
        ? ''
        : `${desviaciones.length} desviaciones:\n${desviaciones.join('\n')}`,
    ).toBe('');
  }, 60_000);

  it('quien puede escribir su semana propia también puede leerla (GET y PUT /mi-horario)', () => {
    const lectura = POLITICA_DECLARADA['GET /shops/:shopId/mi-horario/'];
    const escritura = POLITICA_DECLARADA['PUT /shops/:shopId/mi-horario/'];

    // La lectura y la escritura son la MISMA decisión: si se separan, el admin
    // de la sede puede guardar un horario que después no puede abrir.
    expect(escritura.length).toBeGreaterThan(0);
    expect([...lectura].sort()).toEqual([...escritura].sort());
    expect(lectura).toContain(ROL_BARBERO);
    expect(lectura).toContain(ROL_ADMIN_BARBERIA);

    // El `barberoId` sale del JWT: ni el global ni el cliente tienen semana
    // propia que leer aquí, y la matriz no les da esa vía.
    expect(lectura).not.toContain(ROL_ADMINISTRADOR);
    expect(lectura).not.toContain(ROL_CLIENTE);
  });

  it('quien puede escribir su plantilla base también puede leerla (GET y PUT /mi-horario/base)', () => {
    const lectura = POLITICA_DECLARADA['GET /shops/:shopId/mi-horario/base'];
    const escritura = POLITICA_DECLARADA['PUT /shops/:shopId/mi-horario/base'];

    // Misma decisión que en la semana propia: si se separan, el admin de la
    // sede guarda una plantilla que después no puede abrir.
    expect(escritura.length).toBeGreaterThan(0);
    expect([...lectura].sort()).toEqual([...escritura].sort());
    expect(lectura).toContain(ROL_BARBERO);
    expect(lectura).toContain(ROL_ADMIN_BARBERIA);

    // El `barberoId` sale del JWT: ni el global ni el cliente tienen plantilla
    // propia que leer aquí, y la matriz no les da esa vía.
    expect(lectura).not.toContain(ROL_ADMINISTRADOR);
    expect(lectura).not.toContain(ROL_CLIENTE);
  });

  it('el ADMINISTRADOR global lee en solo lectura las pantallas de sede (decisión 23 dic 2026)', () => {
    const lecturas = [
      'GET /shops/:shopId/payments/history',
      'GET /caja/hoy',
      'GET /shops/:shopId/hours/',
      'GET /shops/:shopId/hours/exceptions',
      'GET /shops/:shopId/appointments/schedule/blocks',
      'GET /shops/:shopId/appointments/proposals/pending',
      'GET /shops/:shopId/change-requests',
      'GET /shops/:shopId/antecedentes/solicitudes/',
      'GET /shops/:shopId/antecedentes/clientes/',
      'GET /shops/:shopId/staff',
      'GET /shops/:shopId/services/',
      'GET /shops/:shopId/services/:id',
      'GET /shops/:shopId/combos/',
      'GET /shops/:shopId/combos/:id',
      'GET /shops/:shopId/analytics/',
    ];
    for (const clave of lecturas) {
      expect(POLITICA_DECLARADA[clave]).toContain(ROL_ADMINISTRADOR);
      expect(POLITICA_DECLARADA[clave]).toContain(ROL_ADMIN_BARBERIA);
    }

    const escrituras = [
      'POST /caja/cierre',
      'POST /shops/:shopId/payments/:id/void',
      'POST /shops/:shopId/payments/',
      'POST /pagos/cobrar',
      'POST /shops/:shopId/hours/',
      'POST /shops/:shopId/hours/exceptions',
      'POST /shops/:shopId/appointments/schedule/blocks',
      'POST /shops/:shopId/appointments/schedule/blocks/:id/release',
      'PATCH /shops/:shopId/hours/barbers/:barberoId/base',
      'POST /shops/:shopId/appointments/:id/proposed-time/accept',
      'POST /shops/:shopId/appointments/:id/proposed-time/reject',
      'POST /shops/:shopId/change-requests',
      'POST /shops/:shopId/antecedentes/solicitudes/',
    ];
    for (const clave of escrituras) {
      expect(POLITICA_DECLARADA[clave]).not.toContain(ROL_ADMINISTRADOR);
    }
  });

  it('la propuesta de horario base la resuelve solo el ADMIN_BARBERIA de la sede', () => {
    const resolucion = POLITICA_DECLARADA['PATCH /shops/:shopId/hours/barbers/:barberoId/base'];

    // Quien propone (PUT …/mi-horario/base: BARBERO y ADMIN_BARBERIA) no puede
    // aprobar lo que propone; el barbero necesita que otro firme su semana.
    expect(resolucion).toEqual([ROL_ADMIN_BARBERIA]);
  });

  it('quien puede escribir su horario propio también puede leerlo (GET y POST /hours/mine)', () => {
    const lectura = POLITICA_DECLARADA['GET /shops/:shopId/hours/mine'];
    const escritura = POLITICA_DECLARADA['POST /shops/:shopId/hours/mine'];

    expect(escritura.length).toBeGreaterThan(0);
    expect([...lectura].sort()).toEqual([...escritura].sort());
    expect(lectura).toContain(ROL_ADMIN_BARBERIA);

    // El `barberoId` sale del JWT: la lectura no abre el horario de un compañero
    // ni concede al ADMINISTRADOR global una vía que la matriz no le da.
    expect(lectura).not.toContain(ROL_ADMINISTRADOR);
    expect(lectura).not.toContain(ROL_CLIENTE);
  });

  it('RolesGuard concede a cada rol exactamente lo que declara la ruta (sin jerarquía)', () => {
    const desviaciones: string[] = [];
    let evaluaciones = 0;

    for (const ruta of rutas) {
      const esperados = MATRIZ_ESPERADA[ruta.clave];
      if (!esperados || !Array.isArray(esperados)) {
        desviaciones.push(`${ruta.clave} · sin matriz esperada`);
        continue;
      }
      for (const rol of ROLES) {
        evaluaciones += 1;
        const esperado = esperados.includes(rol);
        const obtenido = permite(ruta, rol);
        if (obtenido !== esperado) {
          desviaciones.push(
            `${ruta.clave} · ${rol} · guard=${obtenido ? 'permite' : 'deniega'} · matriz=${esperado ? 'permite' : 'deniega'}`,
          );
        }
      }
    }

    console.log(
      `\n=== MATRIZ ROL × RUTA (${rutas.length} rutas × ${ROLES.length} roles = ${evaluaciones} decisiones) ===`,
    );
    for (const ruta of rutas) {
      const celdas = ROLES.map((rol) =>
        (MATRIZ_ESPERADA[ruta.clave].includes(rol) === permite(ruta, rol) ? 'si' : 'NO').padEnd(4),
      );
      console.log(`${ruta.clave.padEnd(58)} | ${celdas.join('| ')}`);
    }
    console.log('');

    // 68 rutas × 4 roles: la partición de E3-03 añadió POST /reservas/walk-in,
    // el endpoint de cotización (D44) añadió POST /reservas/cotizar, E3-04
    // añadió POST /reservas/:id/aceptar y POST /reservas/:id/rechazar, E3-05
    // añadió POST /reservas/:id/cancelar, E3-06 añadió
    // PATCH /reservas/:id/reprogramar, E3-08 añadió cuatro (cancelación
    // especial, proponer-horario y su bandeja de aceptar/rechazar), E2-02
    // quitó PATCH /reservas/:id/estado, E3-11 añadió las dos de configuración
    // (GET y PATCH /barberias/:barberiaId/configuracion), E3-13 las tres de
    // solicitudes de cambio, E4-02 la de huecos de espacio y E4-03 las dos de
    // restringidos: 71. La Ola 2 del sprint sumó `mi-estado` (H54) y
    // `PATCH /plataforma/usuarios/:id/estado` (E4-03/5): 73. La Ola 3 sumó los
    // seis verbos de E2-07 y retiró cuatro `@Delete`: 75 × 4 = 300. H64 sumó la
    // sonda de vida separada (76 rutas) y con ella la decisión de sus 4 roles:
    // 304. E3-12 sumó las tres rutas de la 6.ª vinculación (79 rutas) y E3-12/3
  // la desvinculación del cliente: 80 × 4 = 320. H72 sumó la lista de sedes
  // del cliente (H72): 81 × 4 = 324. E3-12/2 suma la puerta de entrada
  // (regla 1.10) —la invitación de la sede y la unión del cliente—: 83 × 4 = 332.
  // H68 suma las dos del recibo de cobros (historial y anulación): 85 × 4 = 340.
  // E4-02 suma el alta de la lista de espera: 86 × 4 = 344. El listado de
  // usuarios de plataforma suma la 87: 348. El alta de cuenta y su historial de
  // auditoría suman las 88 y 89: 356. El webhook de WhatsApp de la Fase 7 suma
  // la 90: 360. El panel de analíticas (Pasos 10 y 12) sumó dos rutas: 92 × 4 =
  // 368. La exportación CSV del Paso 13 suma la 93: 372. V2.1 suma las dos
  // rutas de verificación OTP (`send-otp` y `verify-otp`, ambas `@Autenticado`):
  // 95 × 4 = 380. V3 suma ocho rutas del catálogo híbrido y la asignación: 103
  // × 4 = 412. V3 fase 5 suma `mi-horario` (GET y PUT, solo BARBERO): 105 × 4 =
  // 420. V3 fase 6 suma el cobro de la agenda y las dos de caja: 108 × 4 = 432.
  // Fase 3 suma la cita directa cobrada (`walk-in-pago`): 109 × 4 = 436. La
  // plantilla base semanal del barbero suma sus dos verbos: 111 × 4 = 444.
  // La bandeja local de solicitudes de cambio (E3-13, lectura de la sede) suma
  // la 112: 112 × 4 = 448. La gestión local de personal añade POST y PATCH:
  // 114 rutas con política × 4 roles = 448. I-05 suma los vínculos de rol de
  // una cuenta (GET) y la concesión/retirada del rol global (PATCH): 116 rutas
  // con política × 4 roles = 464 decisiones. H-03 suma la bandeja de
  // propuestas de horario pendientes: 117 × 4 = 468 decisiones. La Fase 3
  // suma el lote de membresías del cliente: 118 × 4 = 472 decisiones. T-21
  // suma el reenvío del OTP y la corrección del contacto: 120 × 4 = 480. T-15
  // suma las métricas de plataforma: 122 × 4 = 488 (T-17 añade
  // `GET /shops/:shopId/categorias/:id`, el detalle de categoría). QA2-02 suma
  // `POST /auth/logout`: 123 × 4 = 492. El borrado de categorías globales del
  // backlog de catálogo (T-21, fase 2) suma la 124. T-24 suma la imagen del
  // servicio: 125 × 4 = 500. T-27/T-28 suman las tres rutas de la solicitud de
  // servicio (alta, bandeja y resolución): 128 × 4 = 512. La foto de la
  // solicitud pendiente (T-28) suma la 129: 129 × 4 = 516. F4-04 suma la
  // resolución de la propuesta de horario base: 130 × 4 = 520. F5-02 suma la
  // creación y la lectura de solicitudes de antecedente: 132 × 4 = 528. F5-03
  // suma la bandeja global y su resolución: 134 × 4 = 536. F5-05 suma el
  // selector de clientes de la sede: 135 × 4 = 540. Al eliminar las cuatro rutas
  // `records` del flujo viejo quedan 131 × 4 = 524. F6 sumó la ruta del logo de
  // la sede (T-64) y la del catálogo de divisiones (T-66): 133 × 4 = 532.
  // F7 / T-72 suma el borrado real de una cuenta, T-73 la transferencia de
  // administración de una sede y T-74 su resumen previo: 137. F8 / T-81 suma el
    // KPI de la bandeja en su propia ruta: 140 × 4 = 560.
    // El aviso de reservas suma el contador de pendientes, el push (clave,
    // suscribir y desuscribir) y la firma de sincronización: 152 × 4 = 608.
    expect(evaluaciones).toBe(684);

    const resumen =
      desviaciones.length > 40
        ? `${desviaciones.slice(0, 40).join('\n')}\n… y ${desviaciones.length - 40} desviaciones más`
        : desviaciones.join('\n');

    expect(
      desviaciones.length === 0 ? '' : `${desviaciones.length} desviaciones:\n${resumen}`,
    ).toBe('');
  }, 60_000);
});
