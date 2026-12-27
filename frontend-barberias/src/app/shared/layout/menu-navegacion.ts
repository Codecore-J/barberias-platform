import type { RolSesion } from '../../core/utils/rol';

/** Una entrada del menú lateral. `ruta` es la MISMA que declara `app.routes.ts`. */
export interface ItemNav {
  ruta: string;
  etiqueta: string;
  icono: string;
}

export interface GrupoNav {
  titulo: string;
  items: ItemNav[];
}

/**
 * F9 · T-91 · definición declarativa de la navegación del panel.
 *
 * Cada entrada declara ruta, ícono, etiqueta y los roles que pueden verla. El
 * sidebar solo filtra esta matriz por el rol efectivo de la sesión; así una
 * ruta nueva se declara una vez y el menú no queda desincronizado.
 *
 * Una misma ruta puede aparecer más de una vez con etiqueta y grupo distintos:
 * `/admin/agenda` es «Agenda de sede» para el ADMINISTRADOR, «Agenda» para el
 * ADMIN_BARBERIA y «Mi agenda» para el BARBERO. El resultado visual por rol es
 * idéntico al del menú anterior.
 */
export interface DefinicionNav extends ItemNav {
  grupo: string;
  roles: readonly RolSesion[];
}

const PLATAFORMA: readonly RolSesion[] = ['ADMINISTRADOR'];
const SEDE_ADMIN: readonly RolSesion[] = ['ADMIN_BARBERIA'];
const BARBERO: readonly RolSesion[] = ['BARBERO'];

export const DEFINICIONES_MENU: readonly DefinicionNav[] = [
  // ADMINISTRADOR · Plataforma
  { grupo: 'Plataforma', ruta: '/barberias', etiqueta: 'Barberías', icono: 'pi pi-building', roles: PLATAFORMA },
  { grupo: 'Plataforma', ruta: '/admin/usuarios', etiqueta: 'Usuarios', icono: 'pi pi-id-card', roles: PLATAFORMA },
  { grupo: 'Plataforma', ruta: '/admin/vinculaciones', etiqueta: 'Vinculaciones', icono: 'pi pi-user-plus', roles: PLATAFORMA },
  {
    grupo: 'Plataforma',
    ruta: '/admin/antecedentes/solicitudes',
    etiqueta: 'Solicitudes de antecedentes',
    icono: 'pi pi-shield',
    roles: PLATAFORMA,
  },

  // ADMINISTRADOR · Operación de sede
  { grupo: 'Operación de sede', ruta: '/admin/agenda', etiqueta: 'Agenda de sede', icono: 'pi pi-calendar', roles: PLATAFORMA },
  { grupo: 'Operación de sede', ruta: '/admin/categorias', etiqueta: 'Categorías', icono: 'pi pi-tags', roles: PLATAFORMA },
  { grupo: 'Operación de sede', ruta: '/admin/analiticas', etiqueta: 'Analíticas', icono: 'pi pi-chart-bar', roles: PLATAFORMA },

  // ADMINISTRADOR · Gobernanza de sede
  {
    grupo: 'Gobernanza de sede',
    ruta: '/admin/propuestas-horario',
    etiqueta: 'Propuestas de horario',
    icono: 'pi pi-inbox',
    roles: PLATAFORMA,
  },
  { grupo: 'Gobernanza de sede', ruta: '/admin/tickets', etiqueta: 'Pagos', icono: 'pi pi-receipt', roles: PLATAFORMA },
  {
    grupo: 'Gobernanza de sede',
    ruta: '/admin/solicitudes-cambio',
    etiqueta: 'Solicitudes de cambio',
    icono: 'pi pi-send',
    roles: PLATAFORMA,
  },
  {
    grupo: 'Gobernanza de sede',
    ruta: '/admin/clientes-restringidos',
    etiqueta: 'Clientes restringidos',
    icono: 'pi pi-shield',
    roles: PLATAFORMA,
  },
  { grupo: 'Gobernanza de sede', ruta: '/admin/antecedentes', etiqueta: 'Antecedentes', icono: 'pi pi-flag', roles: PLATAFORMA },

  // ADMIN_BARBERIA · Operación diaria
  { grupo: 'Operación diaria', ruta: '/admin/agenda', etiqueta: 'Agenda', icono: 'pi pi-calendar', roles: SEDE_ADMIN },
  { grupo: 'Operación diaria', ruta: '/admin/servicios', etiqueta: 'Servicios', icono: 'pi pi-list', roles: SEDE_ADMIN },
  { grupo: 'Operación diaria', ruta: '/admin/personal', etiqueta: 'Equipo', icono: 'pi pi-users', roles: SEDE_ADMIN },
  // La plantilla horaria del barbero vive junto al resto de opciones del
  // panel, con el mismo estilo; ya no queda escondida en un pie aparte.
  { grupo: 'Operación diaria', ruta: '/admin/horarios', etiqueta: 'Horarios', icono: 'pi pi-clock', roles: SEDE_ADMIN },
  { grupo: 'Operación diaria', ruta: '/admin/analiticas', etiqueta: 'Analíticas', icono: 'pi pi-chart-bar', roles: SEDE_ADMIN },

  // ADMIN_BARBERIA · Gobernanza de sede
  {
    grupo: 'Gobernanza de sede',
    ruta: '/admin/propuestas-horario',
    etiqueta: 'Propuestas de horario',
    icono: 'pi pi-inbox',
    roles: SEDE_ADMIN,
  },
  { grupo: 'Gobernanza de sede', ruta: '/admin/tickets', etiqueta: 'Pagos', icono: 'pi pi-receipt', roles: SEDE_ADMIN },
  {
    grupo: 'Gobernanza de sede',
    ruta: '/admin/solicitudes-cambio',
    etiqueta: 'Solicitudes de cambio',
    icono: 'pi pi-send',
    roles: SEDE_ADMIN,
  },
  {
    grupo: 'Gobernanza de sede',
    ruta: '/admin/clientes-restringidos',
    etiqueta: 'Clientes restringidos',
    icono: 'pi pi-shield',
    roles: SEDE_ADMIN,
  },
  { grupo: 'Gobernanza de sede', ruta: '/admin/antecedentes', etiqueta: 'Antecedentes', icono: 'pi pi-flag', roles: SEDE_ADMIN },

  // BARBERO · Mi operación
  { grupo: 'Mi operación', ruta: '/admin/agenda', etiqueta: 'Mi agenda', icono: 'pi pi-calendar', roles: BARBERO },
  { grupo: 'Mi operación', ruta: '/barbero/servicios', etiqueta: 'Mis servicios', icono: 'pi pi-briefcase', roles: BARBERO },
  { grupo: 'Mi operación', ruta: '/barbero/horarios', etiqueta: 'Mis horarios', icono: 'pi pi-clock', roles: BARBERO },
  { grupo: 'Mi operación', ruta: '/admin/servicios', etiqueta: 'Catálogo de sede', icono: 'pi pi-list', roles: BARBERO },
  { grupo: 'Mi operación', ruta: '/catalogo', etiqueta: 'Catálogo', icono: 'pi pi-shop', roles: BARBERO },
  { grupo: 'Mi operación', ruta: '/barbero/antecedentes', etiqueta: 'Antecedentes', icono: 'pi pi-flag', roles: BARBERO },
];

/** Devuelve los grupos visibles para el rol efectivo, en el orden declarado. */
export function gruposVisiblesPara(rol: RolSesion): GrupoNav[] {
  const grupos: GrupoNav[] = [];

  for (const definicion of DEFINICIONES_MENU) {
    if (!definicion.roles.includes(rol)) continue;

    let grupo = grupos.find((existente) => existente.titulo === definicion.grupo);
    if (!grupo) {
      grupo = { titulo: definicion.grupo, items: [] };
      grupos.push(grupo);
    }
    grupo.items.push({
      ruta: definicion.ruta,
      etiqueta: definicion.etiqueta,
      icono: definicion.icono,
    });
  }

  return grupos;
}
