import { BaseRouteReuseStrategy, type ActivatedRouteSnapshot, type DetachedRouteHandle } from '@angular/router';

/**
 * Bandera de un solo uso: cuando el refresco automático pide reactivar la ruta
 * actual, la estrategia deja de reutilizar el componente para que se destruya
 * y se cree de nuevo (ngOnInit + peticiones de datos), sin recargar la página.
 */
export let forzarReactivacionRuta = false;

export function marcarReactivacionRuta(activo: boolean): void {
  forzarReactivacionRuta = activo;
}

export class RefrescoRouteReuseStrategy extends BaseRouteReuseStrategy {
  override shouldReuseRoute(
    future: ActivatedRouteSnapshot,
    curr: ActivatedRouteSnapshot,
  ): boolean {
    if (forzarReactivacionRuta) return false;
    return super.shouldReuseRoute(future, curr);
  }

  override shouldDetach(route: ActivatedRouteSnapshot): boolean {
    // No se guarda el componente en caché: cada visita vuelve a pedir datos.
    return false;
  }

  override store(route: ActivatedRouteSnapshot, handle: DetachedRouteHandle): void {
    void route;
    void handle;
  }
}
