import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { catchError, firstValueFrom, forkJoin, of } from 'rxjs';
import { AuthService } from '../../auth/auth.service';
import { NotificacionItem, NotificationService } from './notification.service';
import { ReservasService } from './reservas.service';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { rolEfectivo } from '../utils/rol.js';
import { API_URL } from '../constants/api.constants.js';

const INTERVALO_MS = 15_000;
const STORAGE_ACTIVOS = 'avisos_reserva_activos';
const TIPOS_AVISO = new Set(['RESERVA_PENDIENTE', 'RESERVA_ASIGNADA']);

/**
 * Avisos de nuevas reservas para el staff de la sede.
 *
 * Sondea en segundo plano las notificaciones y el contador de pendientes.
 * Cuando llega una notificación nueva de cita:
 *  - sube `avisoTick` para que la agenda recargue,
 *  - muestra un toast con el número de reservas pendientes,
 *  - reproduce un sonido corto (WebAudio),
 *  - muestra una notificación del sistema si el usuario dio permiso.
 */
@Injectable({ providedIn: 'root' })
export class AvisosReservaService {
  private readonly auth = inject(AuthService);
  private readonly notificaciones = inject(NotificationService);
  private readonly reservas = inject(ReservasService);
  private readonly toast = inject(ToastService);
  private readonly http = inject(HttpClient);

  readonly pendientes = signal(0);
  readonly permiso = signal<NotificationPermission | 'no-soportado'>(this.leerPermiso());
  /** `true` cuando este navegador quedó suscrito a push real (VAPID). */
  readonly pushActivo = signal(false);
  /** Incrementa cuando llega una cita nueva; la agenda lo observa para recargar. */
  readonly avisoTick = signal(0);

  private temporizador: ReturnType<typeof setInterval> | null = null;
  private idsConocidos = new Set<string>();
  private inicializado = false;
  private audioCtx: AudioContext | null = null;
  private desbloqueoInstalado = false;

  private leerPermiso(): NotificationPermission | 'no-soportado' {
    if (typeof Notification === 'undefined') return 'no-soportado';
    return Notification.permission;
  }

  iniciar(): void {
    if (this.temporizador) return;
    this.instalarDesbloqueoAudio();
    this.actualizar();
    this.temporizador = setInterval(() => this.actualizar(), INTERVALO_MS);
    // Si el permiso ya estaba concedido, renueva la suscripción push sin pedir
    // nada (por ejemplo tras instalar la PWA o cambiar de navegador).
    void this.suscribirPush(false);
  }

  detener(): void {
    if (this.temporizador) {
      clearInterval(this.temporizador);
      this.temporizador = null;
    }
  }

  /**
   * Pide permiso para notificaciones del sistema y desbloquea el audio. Debe
   * llamarse desde un clic: los navegadores exigen un gesto del usuario.
   */
  activarAvisos(): void {
    this.desbloquearAudio();

    if (typeof Notification === 'undefined') {
      this.permiso.set('no-soportado');
      this.toast.warning(
        'Este navegador no permite avisos del sistema. El aviso dentro de la app y el sonido seguirán funcionando.',
      );
      return;
    }

    if (Notification.permission === 'granted') {
      this.permiso.set('granted');
      try {
        localStorage.setItem(STORAGE_ACTIVOS, '1');
      } catch {
        // Sin almacenamiento: el permiso ya está concedido en el navegador.
      }
      void this.suscribirPush(true);
      this.toast.success('Los avisos y el sonido ya están activados.', 'Avisos activados');
      return;
    }

    if (Notification.permission === 'denied') {
      this.permiso.set('denied');
      this.toast.warning(
        'Los avisos están bloqueados en este navegador. Actívalos en los ajustes del sitio.',
        'Avisos bloqueados',
      );
      return;
    }

    void Notification.requestPermission().then((permiso) => {
      this.permiso.set(permiso);
      if (permiso === 'granted') {
        try {
          localStorage.setItem(STORAGE_ACTIVOS, '1');
        } catch {
          // Sin almacenamiento: el permiso ya está concedido en el navegador.
        }
        void this.suscribirPush(true);
        this.toast.success('Los avisos y el sonido ya están activados.', 'Avisos activados');
      } else {
        this.toast.warning(
          'No se permitieron los avisos del sistema. El aviso dentro de la app y el sonido seguirán funcionando.',
        );
      }
    });
  }

  /**
   * Suscribe este navegador al push real del backend (VAPID). Debe llamarse
   * desde un gesto del usuario la primera vez; después se renueva solo.
   * No pide permiso: si no está concedido, no hace nada.
   */
  async suscribirPush(avisarSiFalla: boolean): Promise<void> {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (!('PushManager' in window)) {
      if (avisarSiFalla) {
        this.toast.warning(
          'Este navegador no soporta notificaciones push con la app cerrada. El aviso con la app abierta sigue activo.',
        );
      }
      return;
    }

    try {
      const claveResp = await firstValueFrom(
        this.http.get<{ publicKey: string | null }>(`${API_URL}/notificaciones/push/clave-publica`),
      );
      const clave = claveResp?.publicKey;
      if (!clave) {
        if (avisarSiFalla) {
          this.toast.warning(
            'El servidor aún no tiene las claves VAPID configuradas: el push con la app cerrada no está disponible. El aviso con la app abierta sigue activo.',
          );
        }
        return;
      }

      const registro = await navigator.serviceWorker.ready;
      let suscripcion = await registro.pushManager.getSubscription();
      if (!suscripcion) {
        suscripcion = await registro.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: this.claveBase64AArray(clave),
        });
      }

      await firstValueFrom(
        this.http.post(`${API_URL}/notificaciones/push/suscribir`, suscripcion.toJSON()),
      );
      this.pushActivo.set(true);
    } catch {
      this.pushActivo.set(false);
      if (avisarSiFalla) {
        this.toast.warning(
          'No se pudo activar el push con la app cerrada. El aviso con la app abierta y el sonido siguen funcionando.',
        );
      }
    }
  }

  private claveBase64AArray(base64: string): Uint8Array<ArrayBuffer> {
    const padding = '='.repeat((4 - (base64.length % 4)) % 4);
    const normalizada = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(normalizada);
    const salida = new Uint8Array(new ArrayBuffer(raw.length));
    for (let i = 0; i < raw.length; i += 1) {
      salida[i] = raw.charCodeAt(i);
    }
    return salida;
  }

  /** Una pasada de sondeo: contador de pendientes + notificaciones. */
  actualizar(): void {
    const user = this.auth.authState().user;
    if (!user) return;

    const rol = rolEfectivo(user.roles);
    if (rol !== 'ADMINISTRADOR' && rol !== 'ADMIN_BARBERIA' && rol !== 'BARBERO') return;

    forkJoin({
      lista: this.notificaciones
        .cargarNotificaciones()
        .pipe(catchError(() => of([] as NotificacionItem[]))),
      pendientes: this.reservas
        .contarReservasPendientes()
        .pipe(catchError(() => of({ pendientes: 0, proximaFecha: null }))),
    }).subscribe(({ lista, pendientes }) => {
      const total = pendientes?.pendientes ?? 0;
      this.pendientes.set(total);
      this.procesar(lista, total);
    });
  }

  private procesar(lista: NotificacionItem[], pendientes: number): void {
    // Un fallo de red deja la lista vacía sin haber sincronizado: no se toma
    // como «no hay nada» ni se marcan las existentes como ya vistas.
    if (!this.notificaciones.sincronizado()) return;

    if (!this.inicializado) {
      this.inicializado = true;
      this.idsConocidos = new Set(lista.map((n) => n.id));
      return;
    }

    const nuevos = lista.filter(
      (n) => !this.idsConocidos.has(n.id) && !n.leido && TIPOS_AVISO.has(n.tipo),
    );
    this.idsConocidos = new Set(lista.map((n) => n.id));
    if (nuevos.length === 0) return;

    const aviso = nuevos[0];
    const total = pendientes > 0 ? pendientes : null;
    const textoPendientes =
      total === null
        ? ''
        : ` Tienes ${total} ${total === 1 ? 'reserva pendiente' : 'reservas pendientes'}.`;
    const cuerpo = `${aviso.mensaje}${textoPendientes}`.trim();

    this.avisoTick.update((n) => n + 1);
    this.toast.warning(cuerpo, 'Nueva reserva pendiente');
    this.sonarAviso();
    this.vibrar();
    void this.mostrarNotificacionSistema(
      total === null
        ? 'Nueva reserva pendiente'
        : total === 1
          ? 'Tienes 1 reserva pendiente'
          : `Tienes ${total} reservas pendientes`,
      cuerpo,
    );
  }

  private vibrar(): void {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([120, 60, 120]);
      }
    } catch {
      // Vibración no disponible en este navegador.
    }
  }

  private async mostrarNotificacionSistema(titulo: string, cuerpo: string): Promise<void> {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

    const opciones = {
      body: cuerpo,
      icon: '/img/brand/icon-192.png',
      badge: '/img/brand/favicon-32.png',
      tag: 'reserva-pendiente',
      renotify: true,
      data: { url: '/admin/agenda' },
      vibrate: [120, 60, 120],
    } as NotificationOptions;

    try {
      if ('serviceWorker' in navigator) {
        const registro = await navigator.serviceWorker.getRegistration();
        if (registro) {
          await registro.showNotification(titulo, opciones);
          return;
        }
      }
    } catch {
      // Si el service worker falla, se intenta la notificación directa.
    }

    try {
      new Notification(titulo, opciones);
    } catch {
      // Algunos navegadores móviles solo permiten notificar vía service worker.
    }
  }

  private asegurarContextoAudio(): AudioContext | null {
    if (this.audioCtx) return this.audioCtx;
    try {
      const Ctor =
        (globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
          .AudioContext ||
        (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.audioCtx = new Ctor();
      return this.audioCtx;
    } catch {
      return null;
    }
  }

  private desbloquearAudio(): void {
    const ctx = this.asegurarContextoAudio();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
  }

  private instalarDesbloqueoAudio(): void {
    if (this.desbloqueoInstalado || typeof document === 'undefined') return;
    this.desbloqueoInstalado = true;
    const abortador = new AbortController();
    const handler = () => {
      this.desbloquearAudio();
      abortador.abort();
    };
    document.addEventListener('pointerdown', handler, { passive: true, signal: abortador.signal });
    document.addEventListener('keydown', handler, { signal: abortador.signal });
  }

  private sonarAviso(): void {
    const ctx = this.asegurarContextoAudio();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    try {
      const base = ctx.currentTime;
      [880, 1318.51].forEach((frecuencia, indice) => {
        const osc = ctx.createOscillator();
        const ganancia = ctx.createGain();
        const inicio = base + indice * 0.16;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(frecuencia, inicio);
        ganancia.gain.setValueAtTime(0.0001, inicio);
        ganancia.gain.exponentialRampToValueAtTime(0.18, inicio + 0.02);
        ganancia.gain.exponentialRampToValueAtTime(0.0001, inicio + 0.2);
        osc.connect(ganancia);
        ganancia.connect(ctx.destination);
        osc.start(inicio);
        osc.stop(inicio + 0.22);
      });
    } catch {
      // Sin audio disponible: el resto del aviso ya se mostró.
    }
  }
}
