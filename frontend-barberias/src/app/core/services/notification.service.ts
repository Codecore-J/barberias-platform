import { Injectable, signal, inject } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { Observable, tap, catchError, of, finalize, shareReplay } from 'rxjs';
import { SILENCIAR_TOAST } from '../interceptors/error.interceptor';

export interface NotificacionItem {
  id: string;
  tipo: string;
  titulo: string;
  mensaje: string;
  leido: boolean;
  creadoAt: string;
}

import { API_URL } from '../constants/api.constants.js';

@Injectable({
  providedIn: 'root',
})
export class NotificationService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${API_URL}/notificaciones`;

  readonly notificaciones = signal<NotificacionItem[]>([]);
  readonly noLeidasCount = signal<number>(0);
  readonly isLoading = signal<boolean>(false);
  /** `true` tras la primera carga correcta; un fallo de red no lo fija. */
  readonly sincronizado = signal<boolean>(false);

  /**
   * Fase 2b · instante en que se resolvió la última carga (`0` = nunca).
   *
   * Marca la edad del listado que hay en pantalla. Las acciones que lo dejan
   * al día por su cuenta —marcar leída, marcar todas— la reescriben, porque
   * entonces el estado local es la verdad que dejó el backend.
   */
  private ultimaCarga = 0;

  /**
   * Fase 2b · cuánto vale el listado antes de volver a preguntarlo.
   *
   * No es una caché «a ciegas»: el endpoint SÍ cambia solo (reservas, cobros),
   * así que el listado caduca. Lo que se evita es la petición por cada apertura
   * del panel, y no se reintroduce ningún sondeo de fondo.
   */
  private readonly VIGENCIA_MS = 60_000;

  /** Fase 2b · la carga en vuelo, compartida por quien la pida a la vez. */
  private enVuelo$: Observable<NotificacionItem[]> | null = null;

  /**
   * Fase 2b · el listado si sigue vigente, o una carga nueva si caducó.
   *
   * Es la puerta que usa el layout: al montar y al abrir la campana. Abrir y
   * cerrar el panel no dispara peticiones; dejarlo cerrado media hora y abrirlo
   * sí, que es cuando el dato importa.
   */
  asegurarCargadas(): Observable<NotificacionItem[]> {
    const vigente =
      this.ultimaCarga > 0 && Date.now() - this.ultimaCarga < this.VIGENCIA_MS;

    if (vigente) return of([...this.notificaciones()]);

    return this.cargarNotificaciones();
  }

  /** Carga explícita: siempre pregunta, ignorando la vigencia. */
  cargarNotificaciones(): Observable<NotificacionItem[]> {
    if (this.enVuelo$) return this.enVuelo$;

    this.isLoading.set(true);
    // Sondeo de fondo del layout: si falla, la campana se queda sin datos pero
    // el usuario no necesita un toast rojo cada pocos segundos (ya lo hizo el
    // `catchError` de abajo devolviendo la lista vacía).
    this.enVuelo$ = this.http
      .get<NotificacionItem[]>(`${this.apiUrl}/mis-notificaciones`, {
        context: new HttpContext().set(SILENCIAR_TOAST, true),
      })
      .pipe(
        tap((items) => {
          const raw = Array.isArray(items) ? items : (items as any).data || [];
          const list = raw.map((n: any) => this.normalizar(n));
          this.notificaciones.set(list);
          this.noLeidasCount.set(list.filter((n: NotificacionItem) => !n.leido).length);
          // Un fallo no llega aqui: el `catchError` de abajo se queda sin fijar
          // la vigencia, y el siguiente `asegurarCargadas` vuelve a intentarlo.
          this.ultimaCarga = Date.now();
          this.sincronizado.set(true);
          this.isLoading.set(false);
        }),
        catchError(() => {
          this.isLoading.set(false);
          return of([]);
        }),
        finalize(() => {
          this.enVuelo$ = null;
        }),
        shareReplay({ bufferSize: 1, refCount: true }),
      );

    return this.enVuelo$;
  }

  /**
   * El backend devuelve la fila cruda de la tabla (`tipo`, `contenido`,
   * `estado`, `enviadoAt`). La campana pinta `titulo`, `mensaje`, `leido` y
   * `creadoAt`; este adaptador evita avisos en blanco sin cambiar el contrato
   * con la API y sigue aceptando el formato ya normalizado (pruebas/antiguos).
   */
  private normalizar(item: any): NotificacionItem {
    return {
      ...item,
      titulo: item.titulo ?? this.tituloDe(item.tipo),
      mensaje: item.mensaje ?? item.contenido ?? 'Sin detalle disponible.',
      leido: item.leido ?? (item.estado === 'LEIDA' || item.estado === 'LEIDO'),
      creadoAt: item.creadoAt ?? item.enviadoAt ?? '',
    };
  }

  private tituloDe(tipo?: string): string {
    const etiquetas: Record<string, string> = {
      RESERVA_CREADA: 'Reserva registrada',
      RESERVA_PENDIENTE: 'Nueva reserva pendiente',
      PROPUESTA_CITA: 'Nueva propuesta de cita',
      COLA_ENTRADA: 'Estás en cola',
      COLA_CAMBIO_HORA: 'Cambió tu hora en cola',
      COLA_PROXIMO: 'Tu turno está por empezar',
      RESERVA_ASIGNADA: 'Cita asignada',
      RESERVA_CONFIRMADA: 'Reserva confirmada',
      RESERVA_CANCELADA: 'Reserva cancelada',
      RESERVA_EXPIRADA: 'Reserva expirada',
      RESERVA_RECORDATORIO: 'Recordatorio de cita',
      RECORDATORIO_CITA: 'Recordatorio de cita',
      PAGO_REGISTRADO: 'Pago registrado',
      PAGO_ANULADO: 'Pago anulado',
      CUENTA_SUSPENDIDA: 'Cuenta suspendida',
      CUENTA_REACTIVADA: 'Cuenta reactivada',
    };
    if (!tipo) return 'Aviso';
    return (
      etiquetas[tipo] ??
      tipo
        .replace(/_/g, ' ')
        .toLowerCase()
        .replace(/^./, (c) => c.toUpperCase())
    );
  }

  marcarComoLeida(id: string): Observable<any> {
    return this.http.patch(`${this.apiUrl}/${id}/leida`, {}).pipe(
      tap(() => {
        const actualizadas = this.notificaciones().map((n: NotificacionItem) => 
          n.id === id ? { ...n, leido: true } : n
        );
        this.notificaciones.set(actualizadas);
        this.noLeidasCount.set(actualizadas.filter((n: NotificacionItem) => !n.leido).length);
        // El backend ya confirmo: el listado local es la version vigente.
        this.ultimaCarga = Date.now();
      })
    );
  }

  marcarTodasComoLeidas(): Observable<any> {
    return this.http.post(`${this.apiUrl}/marcar-todas-leidas`, {}).pipe(
      tap(() => {
        const actualizadas = this.notificaciones().map((n: NotificacionItem) => ({ ...n, leido: true }));
        this.notificaciones.set(actualizadas);
        this.noLeidasCount.set(0);
        // Marcar todo como leido deja el listado al dia sin pedirlo otra vez.
        this.ultimaCarga = Date.now();
      })
    );
  }
}
