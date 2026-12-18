import { Pipe, PipeTransform } from '@angular/core';

/**
 * F9 · T-90 · etiqueta legible de un rol.
 *
 * La UI pintaba los códigos crudos del backend (`ADMIN_BARBERIA`, `CLIENTE`,
 * `BARBERO`, `ADMINISTRADOR`), que no son lenguaje de negocio para quien
 * administra la plataforma. El mapa vive aquí para que todas las pantallas
 * usen exactamente las mismas etiquetas.
 *
 * Un rol desconocido (uno nuevo del backend, o un dato heredado) se muestra
 * como llegó: nunca se oculta ni se inventa una etiqueta.
 */
const ETIQUETA_ROL_UI: Readonly<Record<string, string>> = {
  ADMINISTRADOR: 'Administrador de plataforma',
  ADMIN_BARBERIA: 'Administrador de sede',
  BARBERO: 'Barbero',
  CLIENTE: 'Cliente',
};

@Pipe({ name: 'rolLabel', standalone: true })
export class RolLabelPipe implements PipeTransform {
  transform(rol: string | null | undefined): string {
    if (!rol) return '—';
    return ETIQUETA_ROL_UI[rol] ?? rol;
  }
}
