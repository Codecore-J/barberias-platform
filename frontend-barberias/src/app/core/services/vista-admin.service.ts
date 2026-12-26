import { Injectable, signal } from '@angular/core';

/**
 * Vista elegida por una cuenta dual ADMIN_BARBERIA + BARBERO.
 * Se comparte entre el shell (selector) y las vistas que la necesitan
 * (por ejemplo, la agenda multi-columna).
 */
@Injectable({ providedIn: 'root' })
export class VistaAdminService {
  readonly vista = signal<'admin' | 'barbero'>(
    (typeof localStorage !== 'undefined' &&
      localStorage.getItem('vista_admin_barbero') === 'barbero')
      ? 'barbero'
      : 'admin',
  );

  set(v: 'admin' | 'barbero'): void {
    this.vista.set(v);
    try {
      localStorage.setItem('vista_admin_barbero', v);
    } catch {
      /* ignore */
    }
  }
}