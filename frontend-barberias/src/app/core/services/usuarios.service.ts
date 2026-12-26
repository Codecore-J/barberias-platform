import { Injectable, inject, signal } from '@angular/core';
import { mensajeDeError } from '../utils/error-message.js';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, tap, map, catchError, of, finalize } from 'rxjs';
import { API_URL } from '../constants/api.constants.js';

/**
 * Contrato de `GET /plataforma/usuarios` (backend, `UsuarioListResponseDto`).
 *
 * Solo trae campos de lectura aprobada: el backend ni siquiera selecciona
 * `password_hash`, `token_version` ni `cedula`, así que aquí no hay nada
 * sensible que ocultar. `fechaRegistro` viaja como ISO-8601 (o `null` si la
 * cuenta no tiene fecha), por eso el tipo es el del contrato y el `DatePipe`
 * hace el formateo en la tabla.
 */
export interface UsuarioListResponse {
  id: string;
  nombreCompleto: string;
  correo: string;
  telefono: string | null;
  estadoCuenta: string;
  fechaRegistro: Date | null;
  roles: string[];
}

/**
 * Respuesta de `PATCH /plataforma/usuarios/:id/estado`
 * (`CambioEstadoCuentaResultado` del backend).
 *
 * `tokenVersion` sube al suspender: es la prueba de que los JWT ya firmados
 * quedaron inválidos, así que el usuario pierde la sesión en todos sus
 * dispositivos. Reactivar no la toca.
 */
export interface CambioEstadoCuentaResponse {
  id: string;
  estadoCuenta: 'ACTIVO' | 'SUSPENDIDO';
  tokenVersion: number;
  sesionesCerradas: boolean;
}

/** Sede afectada por una eliminación o transferencia (F7). */
export interface SedeAfectada {
  id: string;
  nombre: string;
}

/** `GET /plataforma/usuarios/:id/eliminacion` · resumen previo al borrado (T-74). */
export interface EliminacionPreview {
  id: string;
  correo: string;
  reservasFuturas: number;
  pagosDesvinculados: number;
  cajasDesvinculadas: number;
  sedesAdministradas: SedeAfectada[];
  sedesResponsable: SedeAfectada[];
  propuestasHorario: number;
  solicitudesResueltas: number;
  puedeEliminar: boolean;
  bloqueos: string[];
}

/** `DELETE /plataforma/usuarios/:id` · resultado del borrado real (T-72). */
export interface EliminarUsuarioResponse {
  id: string;
  correo: string;
  correoLiberado: boolean;
  respaldoId: string;
  reservasCanceladas: number;
  pagosDesvinculados: number;
  cajasDesvinculadas: number;
}

/**
 * Roles que el ADMINISTRADOR puede asignar al dar de alta una cuenta. Espejo
 * de `ROLES_PLATAFORMA` en el `CrearUsuarioPlataformaDto` del backend.
 */
export const ROLES_PLATAFORMA = [
  'ADMINISTRADOR',
  'ADMIN_BARBERIA',
  'BARBERO',
  'CLIENTE',
] as const;

export type RolPlataforma = (typeof ROLES_PLATAFORMA)[number];

/** Cuerpo de `POST /plataforma/usuarios` (mismo DTO que valida el backend). */
export interface CrearUsuarioRequest {
  nombreCompleto: string;
  correo: string;
  password: string;
  telefono: string;
  cedula?: string;
  rolNombre: RolPlataforma;
  /** Obligatorio para ADMIN_BARBERIA y BARBERO; prohibido para roles GLOBAL. */
  barberiaId?: string;
  /** Segunda confirmación: reemplaza al admin activo de la sede. */
  reemplazarAdminActual?: boolean;
  /** Si true y rol ADMIN_BARBERIA, también asigna BARBERO en la misma sede. */
  tambienBarbero?: boolean;
}

/**
 * Evento del historial de una cuenta (`GET /plataforma/usuarios/:id/auditoria`).
 *
 * `motivo` y `actor` llegan ya extraídos por el backend; `contexto` conserva el
 * JSON completo (`anterior`, `nuevo`, `sesionesCerradas`, `rol`). `creadoAt`
 * viaja como ISO-8601 en el cable, igual que `fechaRegistro`.
 */
export interface UsuarioAuditoriaEvento {
  id: string;
  accion: string;
  entidad: string;
  entidadId: string | null;
  barberiaId: string | null;
  motivo: string | null;
  contexto: Record<string, unknown> | null;
  actor: { id: string; nombreCompleto: string; correo: string } | null;
  creadoAt: string | null;
}

/** Sede para el selector del alta (`GET /barberias/all`, solo ADMINISTRADOR). */
/**
 * I-05 · un vínculo de rol de la cuenta, tal y como lo devuelve
 * `GET /plataforma/usuarios/:id/roles`.
 *
 * `barberiaId` es `null` en los roles GLOBALES (CLIENTE y ADMINISTRADOR): esos
 * no pertenecen a ninguna sede y solo el de administrador se gestiona aquí.
 */
export interface RolDeUsuario {
  id: string;
  rolNombre: string;
  ambito: string;
  estado: string;
  barberiaId: string | null;
  barberiaNombre: string | null;
}

/** `PATCH /plataforma/usuarios/:id/administrador` (I-05). */
export interface CambioAdministradorResponse {
  id: string;
  esAdministrador: boolean;
}

export interface BarberiaOpcion {
  id: string;
  nombre: string;
}

/** Admin de barbería disponible para asignar a una sede nueva. */
export interface AdminBarberiaOpcion {
  id: string;
  nombreCompleto: string;
  correo: string;
  estadoCuenta: string;
  vinculado: boolean;
  barberias: { id: string; nombre: string }[];
}

/**
 * F8 / T-81 · KPI de la bandeja, calculados en la BASE sobre TODA la plataforma.
 *
 * Antes salían de `usuarios()`, que era la tabla entera; con paginación de
 * servidor esas tarjetas medirían 25 filas y dirían mentiras, así que el backend
 * los manda aparte del total filtrado.
 */
export interface ResumenUsuarios {
  total: number;
  activos: number;
  suspendidos: number;
  porRol: Record<string, number>;
}

/**
 * F8 / T-81 · contrato de `GET /plataforma/usuarios`.
 *
 * `datos` es la página pedida y `total` el tamaño del conjunto FILTRADO (de ahí
 * salen las páginas). El KPI de la plataforma es otro recurso
 * (`GET /plataforma/usuarios/resumen`): así no se paga en cada tecla.
 */
export interface UsuariosPaginados {
  datos: UsuarioListResponse[];
  total: number;
  pagina: number;
  porPagina: number;
}

/** Filtros que viajan al backend; `TODOS`/vacío se omiten de la URL. */
export interface FiltrosUsuarios {
  page?: number;
  pageSize?: number;
  busqueda?: string;
  estado?: 'TODOS' | 'ACTIVO' | 'SUSPENDIDO' | 'PENDIENTE_VERIFICACION';
  rol?: string;
}

/** Resumen vacío: la pantalla pinta ceros mientras llega la primera respuesta. */
const RESUMEN_VACIO = (): ResumenUsuarios => ({
  total: 0,
  activos: 0,
  suspendidos: 0,
  porRol: { ADMINISTRADOR: 0, ADMIN_BARBERIA: 0, BARBERO: 0, CLIENTE: 0 },
});

/**
 * Bandeja de usuarios de la PLATAFORMA.
 *
 * Es una ruta transversal (`@Roles('ADMINISTRADOR')` en el backend), así que no
 * depende de una sede activa: no lleva `barberiaId` ni pasa por `tenantGuard`.
 * El estado de la pantalla vive en señales, igual que en `VinculacionesService`,
 * para que el componente solo pinte.
 */
@Injectable({
  providedIn: 'root',
})
export class UsuariosService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = `${API_URL}/plataforma/usuarios`;

  /** Filas de la página visible (nunca la tabla entera). */
  readonly usuarios = signal<UsuarioListResponse[]>([]);
  /** Tamaño del conjunto FILTRADO: es lo que da el número de páginas. */
  readonly total = signal<number>(0);
  readonly pagina = signal<number>(1);
  readonly porPagina = signal<number>(25);
  readonly resumen = signal<ResumenUsuarios>(RESUMEN_VACIO());
  readonly resumenCargando = signal<boolean>(false);
  readonly isLoading = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  /** La foto del KPI ya se pidió en esta visita (ver `cargarResumen`). */
  private resumenPedido = false;

  /**
   * `GET /plataforma/usuarios?page&pageSize&busqueda&estado&rol`.
   *
   * F8 / T-81 · el backend pagina con `skip`/`take` y devuelve
   * `{ datos, total, pagina, porPagina, resumen }`. El buscador y los filtros
   * viajan como query params (los resuelve SQL): filtrar en el navegador después
   * de paginar mostraría páginas medio vacías y un `total` que no cuadra.
   *
   * Un cuerpo ausente no puede romper la tabla (se pinta vacío), y el `mensaje`
   * del contrato de errores D40 se guarda tal cual para que la pantalla explique
   * el 403 en vez de un texto genérico.
   */
  obtenerUsuarios(filtros: FiltrosUsuarios = {}): Observable<UsuariosPaginados> {
    this.isLoading.set(true);
    this.error.set(null);

    return this.http
      .get<UsuariosPaginados>(this.apiUrl, { params: this.aParams(filtros) })
      .pipe(
        map((respuesta) => ({
          datos: respuesta?.datos ?? [],
          total: respuesta?.total ?? 0,
          pagina: respuesta?.pagina ?? 1,
          porPagina: respuesta?.porPagina ?? 25,
        })),
        tap((respuesta) => {
          this.usuarios.set(respuesta.datos);
          this.total.set(respuesta.total);
          this.pagina.set(respuesta.pagina);
          this.porPagina.set(respuesta.porPagina);
          this.isLoading.set(false);
        }),
        catchError((err) => {
          this.isLoading.set(false);
          this.usuarios.set([]);
          this.total.set(0);
          this.error.set(
            mensajeDeError(err, 'No se pudieron cargar los usuarios'),
          );
          throw err;
        }),
      );
  }

  /**
   * KPI de la plataforma · `GET /plataforma/usuarios/resumen`.
   *
   * F8 / T-81 · es un recurso aparte del listado: son dos `count(*)` y un
   * `groupBy` de TODOS los vínculos, y el listado se pide en cada tecla del
   * buscador. La pantalla llama aquí en cada `cargar()`, pero esta caché de
   * visita hace que la base los pague una sola vez.
   *
   * `invalidarResumen()` marca la foto como vieja: tras un alta, una suspensión,
   * un borrado o un cambio de rol los contadores cambian y hay que releerlos.
   * Si la petición falla, la foto se queda como estaba y la próxima visita
   * reintenta (no se cachea un error).
   */
  cargarResumen(forzar = false): void {
    if (this.resumenPedido && !forzar) return;
    this.resumenPedido = true;
    this.resumenCargando.set(true);

    this.http
      .get<ResumenUsuarios>(`${this.apiUrl}/resumen`)
      .pipe(
        map((respuesta) => respuesta ?? RESUMEN_VACIO()),
        tap((resumen) => this.resumen.set(resumen)),
        catchError(() => {
          this.resumenPedido = false;
          return of(null);
        }),
        finalize(() => this.resumenCargando.set(false)),
      )
      .subscribe();
  }

  /** La foto del KPI dejó de ser válida (se escribió en la bandeja). */
  invalidarResumen(): void {
    this.resumenPedido = false;
  }

  /**
   * Query params limpios: `page=1` y `estado=TODOS` son el estado por defecto y
   * no ensucian la URL ni el caché del navegador.
   */
  private aParams(filtros: FiltrosUsuarios): HttpParams {
    let params = new HttpParams();
    const busqueda = filtros.busqueda?.trim() ?? '';

    if (filtros.page && filtros.page > 1) params = params.set('page', String(filtros.page));
    if (filtros.pageSize && filtros.pageSize !== 25) {
      params = params.set('pageSize', String(filtros.pageSize));
    }
    if (busqueda) params = params.set('busqueda', busqueda);
    if (filtros.estado && filtros.estado !== 'TODOS') {
      params = params.set('estado', filtros.estado);
    }
    if (filtros.rol && filtros.rol !== 'TODOS') params = params.set('rol', filtros.rol);

    return params;
  }

  /**
   * `PATCH /plataforma/usuarios/:id/estado` · suspende o reactiva la CUENTA.
   *
   * El cuerpo lleva `{ estadoCuenta, motivo }` porque el DTO del backend
   * (`CambiarEstadoCuentaDto`) declara `estadoCuenta` como campo obligatorio y
   * `@IsIn(['ACTIVO', 'SUSPENDIDO'])`: sin él el `ValidationPipe` responde 400
   * antes de llegar al servicio. El `motivo` es obligatorio para el servicio
   * (422 `MOTIVO_REQUERIDO` si va vacío) y queda auditado con el estado anterior
   * y el nuevo.
   *
   * Un 409 `ESTADO_INVALIDO` significa que la cuenta ya estaba en ese estado
   * (otra pestaña, otro administrador): la pantalla lo muestra tal cual.
   *
   * Este método NO toca las señales de la lista: el error pertenece al modal y
   * la recarga la decide el componente cuando la operación sale bien.
   */
  cambiarEstadoUsuario(
    id: string,
    motivo: string,
    estadoCuenta: 'ACTIVO' | 'SUSPENDIDO',
  ): Observable<CambioEstadoCuentaResponse> {
    return this.http.patch<CambioEstadoCuentaResponse>(`${this.apiUrl}/${id}/estado`, {
      estadoCuenta,
      motivo,
    });
  }

  /** `GET /plataforma/usuarios/:id/eliminacion` · resumen previo al borrado. */
  previsualizarEliminacion(id: string): Observable<EliminacionPreview> {
    return this.http.get<EliminacionPreview>(`${this.apiUrl}/${id}/eliminacion`);
  }

  /**
   * `DELETE /plataforma/usuarios/:id` · borrado REAL.
   *
   * La contraseña del administrador viaja en el CUERPO (`{ password }`): un
   * DELETE con cuerpo es válido y es la forma de exigir la verificación sin
   * meterla en la URL.
   */
  eliminarUsuario(id: string, password?: string): Observable<EliminarUsuarioResponse> {
    return this.http.delete<EliminarUsuarioResponse>(`${this.apiUrl}/${id}`, {
      body: password ? { password } : {},
    });
  }

  /**
   * `POST /plataforma/usuarios` · alta administrativa de una cuenta.
   *
   * El error NO se guarda en `error()`: pertenece al modal de alta, que muestra
   * el `mensaje` del contrato D40 (409 de duplicado, 422 de ámbito, 404 de sede)
   * sin tapar la tabla. La recarga la decide el componente cuando sale bien.
   */
  crearUsuario(dto: CrearUsuarioRequest): Observable<UsuarioListResponse> {
    return this.http.post<UsuarioListResponse>(this.apiUrl, dto);
  }

  /**
   * `GET /plataforma/usuarios/:id/auditoria` · línea de tiempo de la cuenta,
   * del evento más reciente al más antiguo.
   */
  obtenerAuditoriaUsuario(id: string): Observable<UsuarioAuditoriaEvento[]> {
    return this.http
      .get<UsuarioAuditoriaEvento[]>(`${this.apiUrl}/${id}/auditoria`)
      .pipe(map((eventos) => eventos ?? []));
  }

  /**
   * `GET /plataforma/usuarios/:id/roles` · vínculos de rol con su sede (I-05).
   */
  obtenerRolesUsuario(id: string): Observable<RolDeUsuario[]> {
    return this.http
      .get<RolDeUsuario[]>(`${this.apiUrl}/${id}/roles`)
      .pipe(map((roles) => roles ?? []));
  }

  /**
   * `GET /plataforma/usuarios/:id/tarjeta` · datos de la cuenta para la
   * tarjeta de administración (sedes admin activas, límite, otorgante).
   */
  obtenerTarjetaCuenta(id: string): Observable<{
    id: string;
    nombreCompleto: string;
    correo: string;
    estadoCuenta: string;
    fechaRegistro: string | null;
    sedesAdminActivas: { id: string; nombre: string; estado: string }[];
    sedesActivasCount: number;
    limiteSedes: number;
    limiteExpiraAt: string | null;
    limiteOtorgadoPor: { id: string; nombreCompleto: string } | null;
    limiteOtorgadoAt: string | null;
    limiteMotivo: string | null;
  }> {
    return this.http.get<any>(`${this.apiUrl}/${id}/tarjeta`);
  }

  /**
   * `PATCH /plataforma/sedes/:sedeId/transferir-admin` · transfiere la
   * administración de una sede.
   */
  transferirAdministracion(sedeId: string, nuevoAdminId: string): Observable<any> {
    return this.http.patch(`${API_URL}/plataforma/sedes/${sedeId}/transferir-admin`, { nuevoAdminId });
  }

  /**
   * `PATCH /plataforma/usuarios/:id/limite-sedes` · otorga o revoca el
   * privilegio de sedes de la cuenta.
   */
  actualizarLimiteSedes(
    id: string,
    dto: { limite: number; motivo: string; password: string; expiraAt?: string | null },
  ): Observable<any> {
    return this.http.patch(`${this.apiUrl}/${id}/limite-sedes`, dto);
  }

  /**
   * `PATCH /plataforma/usuarios/:id/administrador` · concede o retira el rol
   * GLOBAL de administrador. El backend rechaza el autobloqueo (422
   * `ADMIN_PROPIO_ROL`) y dejar la plataforma sin administradores (422
   * `ULTIMO_ADMINISTRADOR`).
   */
  cambiarAdministrador(
    id: string,
    habilitado: boolean,
    motivo?: string,
  ): Observable<CambioAdministradorResponse> {
    return this.http.patch<CambioAdministradorResponse>(
      `${this.apiUrl}/${id}/administrador`,
      { habilitado, ...(motivo ? { motivo } : {}) },
    );
  }

  /**
   * `PATCH /shops/:shopId/staff/:userId` · cambia el rol de sede o su estado.
   *
   * I-06: los dos campos son opcionales por separado —apagar a un miembro no
   * obliga a reenviar el rol—, y `estado: 'INACTIVO'` es la forma de revocar el
   * acceso sin borrar nada (este backend no tiene rutas `@Delete`).
   */
  actualizarVinculoSede(
    barberiaId: string,
    usuarioId: string,
    dto: { rolNombre?: 'BARBERO' | 'ADMIN_BARBERIA'; estado?: 'ACTIVO' | 'INACTIVO' },
  ): Observable<unknown> {
    return this.http.patch(`${API_URL}/shops/${barberiaId}/staff/${usuarioId}`, dto);
  }

  /**
   * `GET /barberias/all` · todas las sedes, para elegir la de un rol de sede.
   * Solo el ADMINISTRADOR global recibe esta lista (`@Roles` en el backend).
   */
  listarBarberias(): Observable<BarberiaOpcion[]> {
    return this.http
      .get<BarberiaOpcion[]>(`${API_URL}/shops/all`)
      .pipe(map((barberias) => barberias ?? []));
  }

  /** GET /plataforma/usuarios/admins-barberia · admins disponibles para una sede. */
  listarAdminsBarberia(): Observable<AdminBarberiaOpcion[]> {
    return this.http
      .get<AdminBarberiaOpcion[]>(`${this.apiUrl}/admins-barberia`)
      .pipe(map((admins) => admins ?? []));
  }
}
