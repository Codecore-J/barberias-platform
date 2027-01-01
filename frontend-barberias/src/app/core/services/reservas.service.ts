import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { Observable, tap, catchError, of, throwError, map } from 'rxjs';
import { API_URL } from '../constants/api.constants.js';
import { SILENCIAR_TOAST } from '../interceptors/error.interceptor.js';
import { TenantService } from './tenant.service.js';
import { AuthService } from '../../auth/auth.service.js';
import { rolEfectivo } from '../utils/rol.js';
import type { ReservaCliente, Turno } from '../models/turno.model.js';
import { mensajeDeError } from '../utils/error-message.js';
import { MENSAJE_SIN_SEDE, haySede } from '../utils/sede.js';

export interface DisponibilidadSlot {
  inicio: string;
  fin: string;
}

export interface BloqueoDisponibilidad {
  inicio: string;
  fin: string;
  motivo: 'COLA' | 'RESERVA' | 'BLOQUEO' | 'DESCANSO';
}

export interface DisponibilidadDetalle {
  fecha: string | null;
  duracionMinutos: number;
  slots: DisponibilidadSlot[];
  bloqueados: BloqueoDisponibilidad[];
}

/**
 * E3-contrato: el backend exige `tipo` en `CreateReservaDto`
 * (@IsIn(['INDIVIDUAL','GRUPAL','AUTOMATICO','MANUAL'])) y su ValidationPipe
 * global responde 400 si falta. El servicio lo inyecta por defecto para que
 * ninguna pantalla dependa de recordarlo.
 */
export type TipoReserva = 'INDIVIDUAL' | 'GRUPAL' | 'AUTOMATICO' | 'MANUAL';

/** Cuerpo de `POST /shops/:shopId/appointments/:id/propose-time` (E3-08 · D18). */
export interface PropuestaHorarioDto {
  fecha: string;
  horaInicio: string;
  horaFin: string;
}

/** Detalle mínimo de la cita (`GET /shops/:shopId/appointments/:id`). */
export interface DetalleReserva {
  id: string;
  barberiaId?: string;
  barberoId?: string | null;
  estado?: string;
}

/** Plan «reserva en cola y hora exacta». */
export interface EstimacionCola {
  disponible: boolean;
  motivo: string | null;
  horaEstimada: string | null;
  posicion: number | null;
  pausada: boolean;
}

export interface CrearReservaColaDto {
  fecha: string;
  barberoId: string;
  serviciosIds?: string[];
  serviciosBarberoIds?: string[];
  comboId?: string;
  precioTotalEsperado: number;
}

export interface ItemCola {
  id: string;
  ordenCola: number;
  clienteNombre: string;
  horaInicio: string;
  horaFin: string;
  duracionMinutos: number;
  estado: string;
  atencionIniciadaAt: string | null;
  atencionTerminadaAt: string | null;
  enCurso: boolean;
}

export interface ColaBarbero {
  barberoId: string;
  barberoNombre: string;
  pausada: boolean;
  retrasoMinutos: number;
  items: ItemCola[];
}

export interface CrearReservaDto {
  fecha: string;
  horaInicio: string;
  horaFin: string;
  /** Catálogo heredado de la sede. Excluyente con `serviciosBarberoIds`. */
  serviciosIds?: string[];
  /**
   * V3 fase 4 · servicios propios de un barbero. El backend exige además
   * `barberoId` y calcula el precio y la duración sumando su catálogo.
   */
  serviciosBarberoIds?: string[];
  comboId?: string;
  precioTotalEsperado: number;
  barberoId?: string | null;
  nombreInvitado?: string;
  tipo?: TipoReserva;
}

@Injectable({
  providedIn: 'root'
})
export class ReservasService {
  private readonly http = inject(HttpClient);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly apiUrl = `${API_URL}`;

  constructor() {
    this.tenant.registrarPurgadorLocal(() => this.limpiarEstadoLocal());
  }

  /**
   * Fase 5 (Punto 5.3): reservas y agenda se anidan bajo la sede en la ruta
   * (`/shops/:shopId/appointments`), en vez de resolverla por cabecera.
   */
  private get appointmentsUrl(): string | null {
    const sedeId = this.tenant.barberiaActivaId();
    return haySede(sedeId) ? `${API_URL}/shops/${sedeId}/appointments` : null;
  }

  readonly isLoading = signal<boolean>(false);
  readonly error = signal<string | null>(null);

  private limpiarEstadoLocal(): void {
    this.isLoading.set(false);
    this.error.set(null);
  }

  /**
   * Obtiene los slots de disponibilidad para un día específico
   */
  obtenerDisponibilidad(fecha: string, duracionTotalMinutos: number, barberoId?: string): Observable<DisponibilidadSlot[]> {
    const base = this.appointmentsUrl;
    if (!base) {
      this.isLoading.set(false);
      this.error.set(MENSAJE_SIN_SEDE);
      return of([]);
    }

    this.isLoading.set(true);
    this.error.set(null);
    
    let url = `${base}/schedule/availability?fecha=${fecha}&duracionMinutos=${duracionTotalMinutos}`;
    if (barberoId) {
      url += `&barberoId=${barberoId}`;
    }

    return this.http.get<any>(url).pipe(
      tap(() => this.isLoading.set(false)),
      catchError(err => {
        this.isLoading.set(false);
        this.error.set(mensajeDeError(err, 'Error al consultar disponibilidad'));
        return of([]);
      })
    );
  }

  /**
   * Plan «hora exacta» · disponibilidad con el motivo de cada tramo ocupado.
   * Los `slots` ya excluyen las horas bloqueadas por la cola y las citas.
   */
  obtenerDisponibilidadDetalle(
    fecha: string,
    duracionTotalMinutos: number,
    barberoId?: string,
  ): Observable<DisponibilidadDetalle> {
    const base = this.appointmentsUrl;
    const vacio: DisponibilidadDetalle = {
      fecha: fecha ?? null,
      duracionMinutos: duracionTotalMinutos,
      slots: [],
      bloqueados: [],
    };
    if (!base) {
      this.isLoading.set(false);
      this.error.set(MENSAJE_SIN_SEDE);
      return of(vacio);
    }

    this.isLoading.set(true);
    this.error.set(null);

    let url = `${base}/schedule/availability/detail?fecha=${fecha}&duracionMinutos=${duracionTotalMinutos}`;
    if (barberoId) {
      url += `&barberoId=${barberoId}`;
    }

    return this.http.get<DisponibilidadDetalle>(url).pipe(
      tap(() => this.isLoading.set(false)),
      catchError((err) => {
        this.isLoading.set(false);
        this.error.set(mensajeDeError(err, 'Error al consultar disponibilidad'));
        return of(vacio);
      }),
    );
  }

  /**
   * Crea una nueva reserva
   */
  crearReserva(dto: CrearReservaDto): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));

    this.isLoading.set(true);
    this.error.set(null);

    // E3-contrato: el campo `tipo` es obligatorio en el backend; el wizard
    // del cliente siempre crea reservas INDIVIDUAL.
    const payload: CrearReservaDto = { ...dto, tipo: dto.tipo ?? 'INDIVIDUAL' };

    return this.http.post(`${base}`, payload).pipe(
      tap(() => this.isLoading.set(false)),
      catchError(err => {
        this.isLoading.set(false);
        this.error.set(mensajeDeError(err, 'Error al crear la reserva'));
        return throwError(() => err);
      })
    );
  }

  /**
   * Crea un turno walk-in desde la pantalla de agenda (E3-03).
   * Ruta aparte de `crearReserva`: ese alias es exclusivo del CLIENTE y este
   * lo usan el BARBERO / ADMIN de la sede, así que no comparten decorador.
   */
  crearReservaWalkIn(dto: CrearReservaDto): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));

    this.isLoading.set(true);
    this.error.set(null);

    // E3-contrato: igual que en `crearReserva`, el backend exige `tipo`.
    // El turno walk-in lo teclea el staff sobre un solo cliente: INDIVIDUAL.
    const payload: CrearReservaDto = { ...dto, tipo: dto.tipo ?? 'INDIVIDUAL' };

    return this.http.post(`${base}/walk-in`, payload).pipe(
      tap(() => this.isLoading.set(false)),
      catchError(err => {
        this.isLoading.set(false);
        this.error.set(mensajeDeError(err, 'Error al crear la reserva walk-in'));
        return throwError(() => err);
      })
    );
  }

  /**
   * Obtiene las reservas del cliente actual
   */
  obtenerMisReservas(): Observable<ReservaCliente[]> {
    // El endpoint `/appointments/mine` solo tiene sentido para CLIENTE: para
    // ADMINISTRADOR y BARBERO el backend responde 403. Evitamos la petición
    // (y el ruido en consola) devolviendo vacío cuando el rol no es CLIENTE.
    if (rolEfectivo(this.auth.authState().user?.roles) !== 'CLIENTE') {
      this.isLoading.set(false);
      return of([]);
    }

    const base = this.appointmentsUrl;
    if (!base) {
      this.isLoading.set(false);
      this.error.set(MENSAJE_SIN_SEDE);
      return of([]);
    }

    this.isLoading.set(true);
    this.error.set(null);

    return this.http.get<ReservaCliente[]>(`${base}/mine`).pipe(
      tap(() => this.isLoading.set(false)),
      catchError(err => {
        this.isLoading.set(false);
        this.error.set(mensajeDeError(err, 'Error al obtener tus reservas'));
        return of([]);
      })
    );
  }

  /**
   * Contador de reservas pendientes de la sede activa. Solo para staff: el
   * CLIENTE no pide un endpoint que le respondería 403.
   */
  contarReservasPendientes(): Observable<{ pendientes: number; proximaFecha: string | null }> {
    const roles = this.auth.authState().user?.roles ?? [];
    const esStaff = roles.some((r) =>
      ['ADMINISTRADOR', 'ADMIN_BARBERIA', 'BARBERO'].includes(r),
    );
    const base = this.appointmentsUrl;
    if (!esStaff || !base) return of({ pendientes: 0, proximaFecha: null });

    return this.http
      .get<{ pendientes?: number }>(`${base}/pending-count`, {
        context: new HttpContext().set(SILENCIAR_TOAST, true),
      })
      .pipe(
        map((res) => ({
          pendientes: Number(res?.pendientes ?? 0),
          proximaFecha: (res as { proximaFecha?: string | null })?.proximaFecha ?? null,
        })),
        catchError(() => of({ pendientes: 0, proximaFecha: null })),
      );
  }

  /**
   * Obtiene la agenda de reservas de una barbería para una fecha específica (Para barberos/admins)
   *
   * Fase 4 · devuelve `Turno[]`, no `any[]`: es la MISMA forma que el backend
   * arma en `obtenerAgendaDiaria` (cliente siempre presente, barbero nullable) y
   * así la agenda no necesita castear la respuesta para pintarla.
   */
  obtenerAgendaDiaria(fecha: string): Observable<Turno[]> {
    const base = this.appointmentsUrl;
    if (!base) {
      this.isLoading.set(false);
      this.error.set(MENSAJE_SIN_SEDE);
      return of([]);
    }

    this.isLoading.set(true);
    this.error.set(null);

    return this.http.get<Turno[]>(`${base}/day?fecha=${fecha}`).pipe(
      tap(() => this.isLoading.set(false)),
      catchError(err => {
        this.isLoading.set(false);
        this.error.set(mensajeDeError(err, 'Error al obtener la agenda'));
        return of([]);
      })
    );
  }

  /**
   * E3-04 · confirma una solicitud MANUAL: `PENDIENTE → CONFIRMADA`.
   * Solo la sede y el ADMINISTRADOR global; el backend responde 403 al barbero.
   */
  aceptarReserva(reservaId: string): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));

    this.isLoading.set(true);
    this.error.set(null);

    return this.http.post(`${base}/${reservaId}/accept`, {}).pipe(
      tap(() => this.isLoading.set(false)),
      catchError(err => {
        this.isLoading.set(false);
        this.error.set(mensajeDeError(err, 'No se pudo confirmar la reserva'));
        return throwError(() => err);
      })
    );
  }

  /**
   * E3-05 · cancela una reserva vigente: `→ CANCELADA`.
   * La sede cancela por teléfono o mostrador; el cliente solo las suyas.
   */
  cancelarReserva(reservaId: string): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));

    this.isLoading.set(true);
    this.error.set(null);

    return this.http.post(`${base}/${reservaId}/cancel`, {}).pipe(
      tap(() => this.isLoading.set(false)),
      catchError(err => {
        this.isLoading.set(false);
        this.error.set(mensajeDeError(err, 'No se pudo cancelar la reserva'));
        return throwError(() => err);
      })
    );
  }

  /** E3-04 · La sede rechaza una solicitud PENDIENTE con motivo del catálogo §5.5. */
  rechazarReserva(
    reservaId: string,
    dto: { motivoCodigo: string; motivoDetalle?: string },
  ): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));

    this.isLoading.set(true);
    this.error.set(null);

    return this.http.post(`${base}/${reservaId}/reject`, dto).pipe(
      tap(() => this.isLoading.set(false)),
      catchError(err => {
        this.isLoading.set(false);
        this.error.set(mensajeDeError(err, 'No se pudo rechazar la reserva'));
        return throwError(() => err);
      })
    );
  }

  /** Plan «reserva en cola y hora exacta» · estimación antes de confirmar. */
  estimarCola(fecha: string, barberoId: string, duracionMinutos: number): Observable<EstimacionCola> {
    const base = this.appointmentsUrl;
    if (!base) {
      return of({ disponible: false, motivo: MENSAJE_SIN_SEDE, horaEstimada: null, posicion: null, pausada: false });
    }
    return this.http
      .get<EstimacionCola>(`${base}/queue/estimate`, {
        params: { fecha, barberoId, duracionMinutos: String(duracionMinutos) },
        context: new HttpContext().set(SILENCIAR_TOAST, true),
      })
      .pipe(
        catchError(() =>
          of({ disponible: false, motivo: 'No se pudo consultar la cola.', horaEstimada: null, posicion: null, pausada: false }),
        ),
      );
  }

  /** Alta de una reserva en cola (mismo día, hora estimada real). */
  crearReservaEnCola(dto: CrearReservaColaDto): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));
    this.isLoading.set(true);
    this.error.set(null);
    return this.http.post(`${base}/queue`, dto).pipe(
      tap(() => this.isLoading.set(false)),
      catchError((err) => {
        this.isLoading.set(false);
        this.error.set(mensajeDeError(err, 'No se pudo entrar en la cola'));
        return throwError(() => err);
      }),
    );
  }

  obtenerCola(fecha: string): Observable<ColaBarbero[]> {
    const base = this.appointmentsUrl;
    if (!base) return of([]);
    return this.http
      .get<ColaBarbero[]>(`${base}/queue`, {
        params: { fecha },
        context: new HttpContext().set(SILENCIAR_TOAST, true),
      })
      .pipe(catchError(() => of([])));
  }

  accionCola(reservaId: string, accion: 'start' | 'finish' | 'to-exact'): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));
    return this.http.post(`${base}/queue/${reservaId}/${accion}`, {}).pipe(
      catchError((err) => {
        this.error.set(mensajeDeError(err, 'No se pudo actualizar la cola'));
        return throwError(() => err);
      }),
    );
  }

  retrasoCola(barberoId: string, minutos: number, fecha?: string): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));
    const body: any = { barberoId, minutos };
    if (fecha) body.fecha = fecha;
    return this.http.post(`${base}/queue/delay`, body).pipe(
      catchError((err) => {
        this.error.set(mensajeDeError(err, 'No se pudo aplicar el retraso'));
        return throwError(() => err);
      }),
    );
  }

  pausarCola(barberoId: string, pausada: boolean, fecha?: string): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));
    const body: any = { barberoId, pausada };
    if (fecha) body.fecha = fecha;
    return this.http.post(`${base}/queue/pause`, body).pipe(
      catchError((err) => {
        this.error.set(mensajeDeError(err, 'No se pudo cambiar la pausa de la cola'));
        return throwError(() => err);
      }),
    );
  }

  /**
   * Detalle de una cita propia. Sirve para leer el barbero asignado que
   * `/appointments/mine` no devuelve.
   */
  obtenerDetalleReserva(reservaId: string): Observable<DetalleReserva> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));

    return this.http.get<DetalleReserva>(`${base}/${reservaId}`);
  }

  /**
   * Propone un horario excepcional para una cita ya existente.
   */
  proponerHorarioExcepcionalExistente(reservaId: string, dto: any): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));
    this.error.set(null);
    return this.http.post(`${base}/${reservaId}/propose-exceptional-time`, dto).pipe(
      catchError(err => {
        this.error.set(mensajeDeError(err, 'No se pudo enviar la solicitud de horario excepcional'));
        return throwError(() => err);
      })
    );
  }

  /**
   * Solicita una cita nueva en un horario excepcional.
   */
  proponerHorarioExcepcionalNuevo(dto: any): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));
    this.error.set(null);
    return this.http.post(`${base}/exceptional-proposals`, dto).pipe(
      catchError(err => {
        this.error.set(mensajeDeError(err, 'No se pudo enviar la solicitud de horario excepcional'));
        return throwError(() => err);
      })
    );
  }

  /**
   * El cliente retira su solicitud de horario excepcional.
   */
  retirarPropuestaExcepcional(propuestaId: string): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));
    this.error.set(null);
    return this.http.post(`${base}/proposals/${propuestaId}/withdraw`, {}).pipe(
      catchError(err => {
        this.error.set(mensajeDeError(err, 'No se pudo retirar la solicitud'));
        return throwError(() => err);
      })
    );
  }

  /**
   * E3-08 · el CLIENTE dueño propone un bloque nuevo para su cita. No ocupa
   * agenda: deja una propuesta PENDIENTE que la sede resuelve en 10 minutos.
   */
  proponerHorario(reservaId: string, dto: PropuestaHorarioDto): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));

    this.error.set(null);

    return this.http.post(`${base}/${reservaId}/propose-time`, dto).pipe(
      catchError(err => {
        this.error.set(mensajeDeError(err, 'No se pudo enviar la propuesta de horario'));
        return throwError(() => err);
      })
    );
  }

  /**
   * Marca un turno como no presentado (D02).
   *
   * E2-02: antes esto llamaba a `PATCH /reservas/:id/estado`, un endpoint
   * genérico que escribía cualquier estado sin comprobar el grafo de §5.2 y que
   * se eliminó. La ruta dedicada es `POST /shops/:shopId/appointments/:id/no-show`,
   * y la máquina solo la admite desde `CONFIRMADA`.
   */
  marcarInasistencia(reservaId: string): Observable<any> {
    const base = this.appointmentsUrl;
    if (!base) return throwError(() => new Error(MENSAJE_SIN_SEDE));

    this.isLoading.set(true);
    this.error.set(null);

    return this.http.post(`${base}/${reservaId}/no-show`, {}).pipe(
      tap(() => this.isLoading.set(false)),
      catchError(err => {
        this.isLoading.set(false);
        this.error.set(mensajeDeError(err, 'Error al cambiar estado de la reserva'));
        return throwError(() => err);
      })
    );
  }

  /**
   * Registra el cobro de una reserva y la marca como COMPLETADA
   */
  /**
   * V3 · reasigna el barbero de una reserva viva (antes solo se podía cancelar
   * y volver a crear la cita).
   *
   * Es la ÚNICA ruta del recurso que no cuelga de `/shops/:shopId`: el backend
   * saca la sede de la PROPIA reserva, así que aquí no viaja el `barberiaId`. El
   * 403 (otra sede) y el 409 (barbero ocupado o bloqueado) llegan con el mensaje
   * del contrato D40 y la agenda los muestra en el modal.
   */
  asignarBarbero(reservaId: string, barberoId: string): Observable<any> {
    this.isLoading.set(true);
    this.error.set(null);

    return this.http
      .patch(`${API_URL}/reservas/${reservaId}/asignar-barbero`, { barberoId })
      .pipe(
        tap(() => this.isLoading.set(false)),
        catchError((err) => {
          this.isLoading.set(false);
          this.error.set(
            mensajeDeError(err, 'No se pudo asignar el barbero'),
          );
          return throwError(() => err);
        }),
      );
  }

  registrarCobro(reservaId: string, metodoPago: string, monto?: number): Observable<any> {
    const sedeId = this.tenant.barberiaActivaId();
    if (!haySede(sedeId)) return throwError(() => new Error(MENSAJE_SIN_SEDE));

    this.isLoading.set(true);
    this.error.set(null);

    const body: any = { reservaId, metodoPago };
    if (monto) body.monto = monto;

    return this.http.post(`${API_URL}/shops/${sedeId}/payments`, body).pipe(
      tap(() => this.isLoading.set(false)),
      catchError(err => {
        this.isLoading.set(false);
        this.error.set(mensajeDeError(err, 'Error al procesar el cobro'));
        return throwError(() => err);
      })
    );
  }
}
