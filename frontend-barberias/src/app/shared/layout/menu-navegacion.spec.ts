import { describe, expect, it } from 'vitest';
import { DEFINICIONES_MENU, gruposVisiblesPara } from './menu-navegacion';

/**
 * F9 · T-91 · el menú del sidebar se genera desde una matriz de definiciones.
 *
 * Cada entrada declara ruta, ícono, etiqueta y roles que pueden verla. Este
 * test fija el resultado visible por rol: un ADMINISTRADOR ve exactamente sus
 * entradas y un BARBERO solo las suyas.
 */
describe('Menú de navegación por rol (T-91)', () => {
  const rutas = (rol: 'ADMINISTRADOR' | 'ADMIN_BARBERIA' | 'BARBERO') =>
    gruposVisiblesPara(rol).flatMap((grupo) => grupo.items.map((item) => item.ruta));

  it('cada definición declara ruta, ícono, etiqueta y al menos un rol', () => {
    expect(DEFINICIONES_MENU.length).toBeGreaterThan(0);
    for (const item of DEFINICIONES_MENU) {
      expect(item.ruta).toBeTruthy();
      expect(item.icono).toBeTruthy();
      expect(item.etiqueta).toBeTruthy();
      expect(item.roles.length).toBeGreaterThan(0);
    }
  });

  it('un ADMINISTRADOR ve exactamente las entradas de plataforma y sede', () => {
    expect(rutas('ADMINISTRADOR')).toEqual([
      '/barberias',
      '/admin/usuarios',
      '/admin/vinculaciones',
      '/admin/antecedentes/solicitudes',
      '/admin/agenda',
      '/admin/servicios',
      '/admin/categorias',
      '/admin/analiticas',
      '/admin/propuestas-horario',
      '/admin/tickets',
      '/admin/solicitudes-cambio',
      '/admin/clientes-restringidos',
      '/admin/antecedentes',
    ]);
  });

  it('un ADMIN_BARBERIA ve solo la operación y gobernanza de su sede', () => {
    expect(rutas('ADMIN_BARBERIA')).toEqual([
      '/admin/agenda',
      '/admin/servicios',
      '/admin/categorias',
      '/admin/personal',
      '/admin/analiticas',
      '/admin/propuestas-horario',
      '/admin/tickets',
      '/admin/solicitudes-cambio',
      '/admin/clientes-restringidos',
      '/admin/antecedentes',
    ]);
  });

  it('un BARBERO ve solo sus entradas de operación personal', () => {
    expect(rutas('BARBERO')).toEqual([
      '/admin/agenda',
      '/barbero/servicios',
      '/admin/servicios',
      '/catalogo',
      '/barbero/antecedentes',
    ]);
  });
});
