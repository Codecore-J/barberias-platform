/**
 * Fase 3 · derivación del rol que se pinta en la cabecera.
 *
 * El token puede no traer ningún rol (cuenta recién creada, invitación sin
 * aceptar o membresía todavía no aprobada). Ese caso NO es `CLIENTE`: forzar
 * ese rol mostraba una navegación de cliente a quien aún no tiene permisos.
 * Aquí se devuelve `SIN_ROL`, que la cabecera pinta como estado neutro.
 *
 * La jerarquía replica la del backend (E1-04): el rol más alto del token manda.
 */
export type RolSesion =
  | 'ADMINISTRADOR'
  | 'ADMIN_BARBERIA'
  | 'BARBERO'
  | 'CLIENTE'
  | 'SIN_ROL';

/** Orden de precedencia: el primero que aparezca en el token gana. */
const PRIORIDAD: readonly Exclude<RolSesion, 'SIN_ROL'>[] = [
  'ADMINISTRADOR',
  'ADMIN_BARBERIA',
  'BARBERO',
  'CLIENTE',
];

/** Etiqueta legible de cada rol; `SIN_ROL` es el estado neutro de la cabecera. */
export const ETIQUETA_ROL: Readonly<Record<RolSesion, string>> = {
  ADMINISTRADOR: 'Administrador de plataforma',
  ADMIN_BARBERIA: 'Administrador de sede',
  BARBERO: 'Barbero',
  CLIENTE: 'Cliente',
  SIN_ROL: 'Sin rol asignado',
};

/**
 * Rol efectivo de la sesión. Sin roles (o con roles que el frontend no
 * conoce) devuelve `SIN_ROL`, nunca `CLIENTE`.
 */
export function esCuentaDualAdminBarbero(
  roles: readonly string[] | null | undefined,
): boolean {
  if (!roles) return false;
  return roles.includes('ADMIN_BARBERIA') && roles.includes('BARBERO');
}

export function rolEfectivo(roles: readonly string[] | null | undefined): RolSesion {
  if (!roles || roles.length === 0) return 'SIN_ROL';
  return PRIORIDAD.find((rol) => roles.includes(rol)) ?? 'SIN_ROL';
}

/**
 * T-30 · ¿puede este rol gestionar los COMBOS de la sede?
 *
 * Solo el ADMIN_BARBERIA. El backend lo exige con `@Roles('ADMIN_BARBERIA')`
 * más `OperadorBarberiaGuard` en crear, editar, desactivar y reactivar; el
 * BARBERO opera los servicios y el ADMINISTRADOR global supervisa. Esta función
 * existe para que el panel no ofrezca una escritura que la API va a denegar.
 */
export function esAdminDeSede(rol: RolSesion): boolean {
  return rol === 'ADMIN_BARBERIA';
}

/**
 * 23 dic 2026 · ¿la sesión es del ADMINISTRADOR de plataforma sin rol de sede?
 *
 * En las pantallas de sede que comparte con el ADMIN_BARBERIA, el ADMINISTRADOR
 * global supervisa en solo lectura: el backend le da los GET y le niega las
 * escrituras. Una cuenta dual (ADMINISTRADOR + ADMIN_BARBERIA) conserva la
 * escritura, igual que en analíticas.
 */
export function esAdministradorPlataforma(
  roles: readonly string[] | null | undefined,
): boolean {
  if (!roles) return false;
  return roles.includes('ADMINISTRADOR') && !roles.includes('ADMIN_BARBERIA');
}
