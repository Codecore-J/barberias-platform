import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, finalize, of } from 'rxjs';
import { API_URL } from '../constants/api.constants.js';
import { AuthService } from '../../auth/auth.service.js';
import { TenantService } from './tenant.service.js';
import { SILENCIAR_TOAST } from '../interceptors/error.interceptor';
import { marcarReactivacionRuta } from './refresco-route-reuse.strategy.js';

const INTERVALO_MS = 12_000;

/**
 * Refresco suave y compartido de pantallas con sesión iniciada.
 *
 * Una sola petición ligera cada 12 s (solo con la pestaña visible) compara la
 * firma de cambios del backend. Si nada cambió, no recarga nada. Si cambió,
 * reactiva la ruta actual sin recargar la página ni perder la sesión, salvo que
 * el usuario esté escribiendo en un campo o tenga un diálogo abierto: en ese
 * caso espera a que termine.
 */
@Injectable({ providedIn: 'root' })
export class RefrescoService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly tenant = inject(TenantService);
  private readonly router = inject(Router);

  /** Se incrementa cuando se refresca algo; útil para componentes que quieran reaccionar. */
  readonly tick = signal(0);

  private temporizador: ReturnType<typeof setInterval> | null = null;
  private abortador: AbortController | null = null;
  private ultimaRevision: string | null = null;
  private enVuelo = false;
  private recargando = false;
  private readonly alCambiarVisibilidad = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      this.consultar();
    }
  };

  iniciar(): void {
    if (this.temporizador) return;
    this.consultar();
    this.temporizador = setInterval(() => this.consultar(), INTERVALO_MS);
    if (typeof document !== 'undefined') {
      this.abortador = new AbortController();
      document.addEventListener('visibilitychange', this.alCambiarVisibilidad, {
        signal: this.abortador.signal,
      });
    }
  }

  detener(): void {
    if (this.temporizador) {
      clearInterval(this.temporizador);
      this.temporizador = null;
    }
    this.abortador?.abort();
    this.abortador = null;
  }

  /** Fuerza una comprobación inmediata (por ejemplo tras un cambio local). */
  consultarAhora(): void {
    this.consultar();
  }

  private consultar(): void {
    if (this.enVuelo || this.recargando) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (!this.auth.authState().user) return;

    this.enVuelo = true;
    const sedeId = this.tenant.barberiaActivaId();
    const params: Record<string, string> = {};
    if (sedeId) params['barberiaId'] = sedeId;

    this.http
      .get<{ revision: string }>(`${API_URL}/sincronizacion/revision`, {
        params,
        context: new HttpContext().set(SILENCIAR_TOAST, true),
      })
      .pipe(
        catchError(() => of(null)),
        finalize(() => {
          this.enVuelo = false;
        }),
      )
      .subscribe((respuesta) => {
        const revision = respuesta?.revision;
        if (!revision) return;

        if (this.ultimaRevision === null) {
          this.ultimaRevision = revision;
          return;
        }
        if (revision === this.ultimaRevision) return;

        // Hay cambios. Si el usuario está escribiendo, hay un diálogo abierto o
        // está en un flujo con estado local (el asistente de reserva, que puede
        // estar confirmando o eligiendo horario), no se interrumpe: se reintenta
        // en la próxima pasada.
        if (this.usuarioOcupado() || this.enFlujoLocal()) return;

        this.ultimaRevision = revision;
        this.recargarPantalla();
      });
  }

  /**
   * Rutas con estado local que se perdería al reactivar el componente desde
   * cero: el asistente de reserva (paso elegido, servicios marcados, horario y
   * la tarjeta de éxito con los botones de siguiente paso). Reutilizar la ruta
   * ahí borraba la confirmación de la cita a los pocos segundos de crearla.
   */
  private enFlujoLocal(): boolean {
    const url = this.router.url.split('?')[0].split('#')[0];
    return (
      url === '/reservas/nueva' ||
      url.startsWith('/reservas/nueva/') ||
      url === '/reservar' ||
      url.startsWith('/reservar/')
    );
  }

  private usuarioOcupado(): boolean {
    if (typeof document === 'undefined') return false;
    const activo = document.activeElement as HTMLElement | null;
    if (activo) {
      const etiqueta = activo.tagName;
      if (
        etiqueta === 'INPUT' ||
        etiqueta === 'TEXTAREA' ||
        etiqueta === 'SELECT' ||
        activo.isContentEditable
      ) {
        return true;
      }
    }
    return Boolean(document.querySelector('[role="dialog"], .p-dialog'));
  }

  private recargarPantalla(): void {
    const url = this.router.url;
    if (!url) {
      this.tick.update((n) => n + 1);
      return;
    }

    const scrollX = typeof window !== 'undefined' ? window.scrollX : 0;
    const scrollY = typeof window !== 'undefined' ? window.scrollY : 0;

    this.recargando = true;
    marcarReactivacionRuta(true);
    void this.router
      .navigateByUrl(url, { replaceUrl: true })
      .catch(() => undefined)
      .finally(() => {
        marcarReactivacionRuta(false);
        // La estrategia de reutilización se consulta durante la navegación;
        // se libera en el siguiente microtask para no afectar a otras rutas.
        setTimeout(() => {
          this.recargando = false;
        }, 150);
        if (typeof window !== 'undefined') {
          window.scrollTo(scrollX, scrollY);
        }
        this.tick.update((n) => n + 1);
      });
  }
}
