import { Pipe, PipeTransform } from '@angular/core';
import { ETIQUETA_ROL, type RolSesion } from '../../core/utils/rol';

/**
 * F9 · T-90 · etiqueta legible de un rol.
 *
 * Reutiliza el mapa único `ETIQUETA_ROL` para que cabecera, tablas y tarjetas
 * muestren exactamente las mismas etiquetas de negocio. Un rol desconocido (uno
 * nuevo del backend, o un dato heredado) se muestra como llegó: nunca se oculta
 * ni se inventa una etiqueta.
 */
@Pipe({ name: 'rolLabel', standalone: true })
export class RolLabelPipe implements PipeTransform {
  transform(rol: string | null | undefined): string {
    if (!rol) return '—';
    return ETIQUETA_ROL[rol as RolSesion] ?? rol;
  }
}
