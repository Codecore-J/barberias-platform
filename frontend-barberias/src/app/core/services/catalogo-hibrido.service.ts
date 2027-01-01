import { Injectable, inject, signal } from '@angular/core';
import { mensajeDeError as mensajeDelBackend } from '../utils/error-message.js';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, of, tap, throwError } from 'rxjs';
import { API_URL } from '../constants/api.constants.js';
import { TenantService } from './tenant.service.js';

/** Categoría de servicio de la sede (V3 · catálogo híbrido). */
export interface CategoriaServicio {
  id: string;
  barberiaId: string;
  nombre: string;
  descripcion: string | null;
  activa: boolean;
  /** Cuántos servicios ACTIVOS cuelgan de ella; lo calcula el backend. */
  serviciosActivos: number;
}

/** Servicio propio de un barbero dentro de una categoría de la sede. */
export interface ServicioBarbero {
  id: string;
  categoriaId: string;
  barberoId: string;
  nombrePersonalizado: string;
  /** T-23 · descripción opcional del servicio (500 caracteres en el backend). */
  descripcion?: string | null;
  /** T-24 · URL de la foto en Cloudinary; `null` si el servicio no tiene. */
  imagenUrl?: string | null;
  precio: number;
  duracionMinutos: number;
  activo: boolean;
  categoria?: { id: string; nombre: string; activa?: boolean };
}

/** Servicio de la vitrina del cliente: ya normalizado para pintarlo. */
export interface ServicioDeCatalogo {
  id: string;
  nombre: string;
  precio: number;
  duracionMinutos: number;
  barbero: { id: string; nombre: string };
  /** T-24 · URL de la foto en Cloudinary; `null` si el servicio no tiene. */
  imagenUrl?: string | null;
}

/** Categoría con sus servicios activos, como los agrupa la vitrina. */
export interface CategoriaDelCatalogo {
  id: string;
  nombre: string;
  descripcion: string | null;
  servicios: ServicioDeCatalogo[];
}

export interface CrearCategoriaDto {
  nombre: string;
  descripcion?: string;
}

export interface ActualizarCategoriaDto {
  nombre?: string;
  descripcion?: string;
  activa?: boolean;
}

export interface CrearServicioBarberoDto {
  nombre: string;
  precio: number;
  duracionMinutos: number;
  categoriaId: string;
  descripcion?: string;
}

/**
 * El alta del barbero ya no publica: crea una solicitud que el ADMIN_BARBERIA
 * de la sede aprueba o rechaza. El servicio aparece en el catálogo cuando se
 * aprueba.
 */
export interface SolicitudServicioBarbero {
  id: string;
  tipo: 'ALTA' | 'DESACTIVACION';
  estado: 'PENDIENTE' | 'APROBADA' | 'RECHAZADA';
  motivoRechazo?: string | null;
  creadoAt?: string;
}

export interface ActualizarServicioBarberoDto {
  nombre?: string;
  precio?: number;
  duracionMinutos?: number;
  categoriaId?: string;
  activo?: boolean;
  /** El vacío se manda como `''` y el backend lo guarda NULL. */
  descripcion?: string | null;
}

/**
 * V3 · tarjetas HTTP del catálogo híbrido.
 *
 * El modelo es «categorización estricta con nomenclatura libre»: el ADMIN de la
 * sede crea las CATEGORÍAS y cada BARBERO publica dentro sus servicios con
 * precio y duración propios. La sede viaja siempre en la ruta (Fase 5), así que
 * el `barberiaId` no aparece en ningún cuerpo.
 *
 * Los errores NO se silencian: se traduce el contrato D40 del backend
 * (`{ statusCode, codigo, mensaje }`) a un texto mostrable y se relanza el error
 * para que la pantalla decida si lo pinta como alerta o como toast. El 403 y el
 * 409 tienen mensaje propio porque son los dos que el usuario provoca con
 * facilidad: tocar la sede equivocada o repetir una categoría que ya existe.
 */
@Injectable({
  providedIn: 'root',
})
export class CatalogoHibridoService {
  private readonly http = inject(HttpClient);
  private readonly tenant = inject(TenantService);

  constructor() {
    this.tenant.registrarPurgadorLocal(() => this.limpiarEstadoLocal());
  }

  private get categoriasUrl(): string {
    return `${API_URL}/shops/${this.tenant.barberiaActivaId()}/categorias`;
  }

  /** Ruta de plataforma: el ADMINISTRADOR gestiona la taxonomía global sin sede. */
  private get categoriasGlobalesUrl(): string {
    return `${API_URL}/categorias`;
  }

  private get misServiciosUrl(): string {
    return `${API_URL}/shops/${this.tenant.barberiaActivaId()}/mis-servicios`;
  }

  private get catalogoUrl(): string {
    return `${API_URL}/shops/${this.tenant.barberiaActivaId()}/servicios`;
  }

  private get solicitudesUrl(): string {
    return `${API_URL}/shops/${this.tenant.barberiaActivaId()}/solicitudes-servicio`;
  }

  // ── Estado de las categorías (panel del ADMIN de la sede) ────────────────
  readonly categorias = signal<CategoriaServicio[]>([]);
  readonly cargandoCategorias = signal<boolean>(false);
  readonly guardandoCategoria = signal<boolean>(false);
  readonly errorCategorias = signal<string | null>(null);

  // ── Estado de los servicios propios (panel del BARBERO) ──────────────────
  readonly misServicios = signal<ServicioBarbero[]>([]);
  readonly cargandoMisServicios = signal<boolean>(false);
  readonly guardandoServicio = signal<boolean>(false);
  readonly errorMisServicios = signal<string | null>(null);

  // ── Estado de la vitrina del cliente ────────────────────────────────────
  readonly catalogo = signal<CategoriaDelCatalogo[]>([]);
  readonly cargandoCatalogo = signal<boolean>(false);
  readonly errorCatalogo = signal<string | null>(null);

  private limpiarEstadoLocal(): void {
    this.categorias.set([]);
    this.cargandoCategorias.set(false);
    this.guardandoCategoria.set(false);
    this.errorCategorias.set(null);
    this.misServicios.set([]);
    this.cargandoMisServicios.set(false);
    this.guardandoServicio.set(false);
    this.errorMisServicios.set(null);
    this.catalogo.set([]);
    this.cargandoCatalogo.set(false);
    this.errorCatalogo.set(null);
  }

  /** Texto mostrable de un error HTTP, con el mensaje D40 del backend si lo hay. */
  static mensajeDeError(error: any, porDefecto: string): string {
    const mensaje: string | undefined = mensajeDelBackend(error, '') || undefined;

    switch (error?.status) {
      case 403:
        return mensaje || 'No tienes permisos para esta acción en esta sede.';
      case 404:
        return mensaje || 'El recurso ya no existe en esta sede.';
      case 409:
        return mensaje || 'La operación choca con el estado actual. Recarga e inténtalo de nuevo.';
      case 422:
        return mensaje || 'La operación no cumple una regla de negocio.';
      default:
        return mensaje || porDefecto;
    }
  }

  private sinSede<T>(valorPorDefecto: T): Observable<T> | null {
    if (!this.tenant.barberiaActivaId()) {
      return of(valorPorDefecto);
    }
    return null;
  }

  // ── Categorías ──────────────────────────────────────────────────────────

  cargarCategorias(): Observable<CategoriaServicio[]> {
    const sinSede = this.sinSede<CategoriaServicio[]>([]);
    if (sinSede) return sinSede;

    this.cargandoCategorias.set(true);
    this.errorCategorias.set(null);

    return this.http.get<CategoriaServicio[]>(this.categoriasUrl).pipe(
      tap((categorias) => {
        this.categorias.set(Array.isArray(categorias) ? categorias : []);
        this.cargandoCategorias.set(false);
      }),
      catchError((error) => {
        this.cargandoCategorias.set(false);
        this.errorCategorias.set(
          CatalogoHibridoService.mensajeDeError(error, 'No se pudieron cargar las categorías.'),
        );
        return of([]);
      }),
    );
  }

  /** Listado global desde `/categorias` (sin sede activa). */
  cargarCategoriasGlobales(): Observable<CategoriaServicio[]> {
    this.cargandoCategorias.set(true);
    this.errorCategorias.set(null);

    return this.http.get<CategoriaServicio[]>(this.categoriasGlobalesUrl).pipe(
      tap((categorias) => {
        this.categorias.set(Array.isArray(categorias) ? categorias : []);
        this.cargandoCategorias.set(false);
      }),
      catchError((error) => {
        this.cargandoCategorias.set(false);
        this.errorCategorias.set(
          CatalogoHibridoService.mensajeDeError(error, 'No se pudieron cargar las categorías.'),
        );
        return of([]);
      }),
    );
  }

  crearCategoriaGlobal(dto: CrearCategoriaDto): Observable<CategoriaServicio> {
    this.guardandoCategoria.set(true);
    this.errorCategorias.set(null);

    return this.http.post<CategoriaServicio>(this.categoriasGlobalesUrl, dto).pipe(
      tap(() => {
        this.guardandoCategoria.set(false);
        this.cargarCategoriasGlobales().subscribe();
      }),
      catchError((error) => {
        this.guardandoCategoria.set(false);
        this.errorCategorias.set(
          CatalogoHibridoService.mensajeDeError(error, 'No se pudo crear la categoría.'),
        );
        return throwError(() => error);
      }),
    );
  }

  actualizarCategoriaGlobal(id: string, dto: ActualizarCategoriaDto): Observable<CategoriaServicio> {
    this.guardandoCategoria.set(true);
    this.errorCategorias.set(null);

    return this.http.patch<CategoriaServicio>(`${this.categoriasGlobalesUrl}/${id}`, dto).pipe(
      tap(() => {
        this.guardandoCategoria.set(false);
        this.cargarCategoriasGlobales().subscribe();
      }),
      catchError((error) => {
        this.guardandoCategoria.set(false);
        this.errorCategorias.set(
          CatalogoHibridoService.mensajeDeError(error, 'No se pudo actualizar la categoría.'),
        );
        return throwError(() => error);
      }),
    );
  }

  eliminarCategoriaGlobal(id: string): Observable<{ id: string; nombre: string; eliminada: boolean }> {
    this.guardandoCategoria.set(true);
    this.errorCategorias.set(null);

    return this.http
      .delete<{ id: string; nombre: string; eliminada: boolean }>(
        `${this.categoriasGlobalesUrl}/${id}`,
      )
      .pipe(
        tap(() => {
          this.guardandoCategoria.set(false);
          this.cargarCategoriasGlobales().subscribe();
        }),
        catchError((error) => {
          this.guardandoCategoria.set(false);
          this.errorCategorias.set(
            CatalogoHibridoService.mensajeDeError(error, 'No se pudo retirar la categoría.'),
          );
          return throwError(() => error);
        }),
      );
  }

  crearCategoria(dto: CrearCategoriaDto): Observable<CategoriaServicio> {
    this.guardandoCategoria.set(true);
    this.errorCategorias.set(null);

    return this.http.post<CategoriaServicio>(this.categoriasUrl, dto).pipe(
      tap(() => {
        this.guardandoCategoria.set(false);
        this.cargarCategorias().subscribe();
      }),
      catchError((error) => {
        this.guardandoCategoria.set(false);
        this.errorCategorias.set(
          CatalogoHibridoService.mensajeDeError(error, 'No se pudo crear la categoría.'),
        );
        return throwError(() => error);
      }),
    );
  }

  actualizarCategoria(id: string, dto: ActualizarCategoriaDto): Observable<CategoriaServicio> {
    this.guardandoCategoria.set(true);
    this.errorCategorias.set(null);

    return this.http.patch<CategoriaServicio>(`${this.categoriasUrl}/${id}`, dto).pipe(
      tap(() => {
        this.guardandoCategoria.set(false);
        this.cargarCategorias().subscribe();
      }),
      catchError((error) => {
        this.guardandoCategoria.set(false);
        this.errorCategorias.set(
          CatalogoHibridoService.mensajeDeError(error, 'No se pudo actualizar la categoría.'),
        );
        return throwError(() => error);
      }),
    );
  }

  /**
   * T-21 · borrado REAL de una categoría global. Solo procede si ningún servicio
   * la usa; el 409 `CATEGORIA_CON_SERVICIOS` llega con `servicios` en el cuerpo y
   * la pantalla ofrece desactivarla. El error se relanza para que el componente
   * distinga ese caso de un fallo de red.
   */
  eliminarCategoria(id: string): Observable<{ id: string; nombre: string; eliminada: boolean }> {
    this.guardandoCategoria.set(true);
    this.errorCategorias.set(null);

    return this.http
      .delete<{ id: string; nombre: string; eliminada: boolean }>(`${this.categoriasUrl}/${id}`)
      .pipe(
        tap(() => {
          this.guardandoCategoria.set(false);
          this.cargarCategorias().subscribe();
        }),
        catchError((error) => {
          this.guardandoCategoria.set(false);
          this.errorCategorias.set(
            CatalogoHibridoService.mensajeDeError(error, 'No se pudo retirar la categoría.'),
          );
          return throwError(() => error);
        }),
      );
  }

  // ── Servicios propios del barbero ───────────────────────────────────────

  cargarMisServicios(): Observable<ServicioBarbero[]> {
    const sinSede = this.sinSede<ServicioBarbero[]>([]);
    if (sinSede) return sinSede;

    this.cargandoMisServicios.set(true);
    this.errorMisServicios.set(null);

    return this.http.get<any[]>(this.misServiciosUrl).pipe(
      tap((servicios) => {
        this.misServicios.set(
          (Array.isArray(servicios) ? servicios : []).map((s) => this.aServicioBarbero(s)),
        );
        this.cargandoMisServicios.set(false);
      }),
      catchError((error) => {
        this.cargandoMisServicios.set(false);
        this.errorMisServicios.set(
          CatalogoHibridoService.mensajeDeError(error, 'No se pudieron cargar tus servicios.'),
        );
        return of([]);
      }),
    );
  }

  crearServicio(dto: CrearServicioBarberoDto): Observable<SolicitudServicioBarbero> {
    this.guardandoServicio.set(true);
    this.errorMisServicios.set(null);

    return this.http
      .post<SolicitudServicioBarbero>(this.misServiciosUrl, { ...dto, tipo: 'ALTA' })
      .pipe(
      tap(() => {
        this.guardandoServicio.set(false);
        this.cargarMisServicios().subscribe();
      }),
      catchError((error) => {
        this.guardandoServicio.set(false);
        this.errorMisServicios.set(
          CatalogoHibridoService.mensajeDeError(
            error,
            'No se pudo enviar la solicitud de servicio.',
          ),
        );
        return throwError(() => error);
      }),
    );
  }

  actualizarServicio(id: string, dto: ActualizarServicioBarberoDto): Observable<ServicioBarbero> {
    this.guardandoServicio.set(true);
    this.errorMisServicios.set(null);

    return this.http.patch<ServicioBarbero>(`${this.misServiciosUrl}/${id}`, dto).pipe(
      tap(() => {
        this.guardandoServicio.set(false);
        this.cargarMisServicios().subscribe();
      }),
      catchError((error) => {
        this.guardandoServicio.set(false);
        this.errorMisServicios.set(
          CatalogoHibridoService.mensajeDeError(error, 'No se pudo actualizar el servicio.'),
        );
        return throwError(() => error);
      }),
    );
  }

  /**
   * T-25 · foto del servicio. Viaja como `multipart/form-data` en el campo
   * `archivo`, que es el que lee `FileInterceptor` en el backend; el 400
   * `IMAGEN_DEMASIADO_GRANDE` o `IMAGEN_TIPO_INVALIDO` se muestra tal cual.
   */
  subirImagenServicio(id: string, archivo: File): Observable<ServicioBarbero> {
    this.guardandoServicio.set(true);
    this.errorMisServicios.set(null);

    const cuerpo = new FormData();
    cuerpo.append('archivo', archivo);

    return this.http.patch<ServicioBarbero>(`${this.misServiciosUrl}/${id}/imagen`, cuerpo).pipe(
      tap(() => {
        this.guardandoServicio.set(false);
        this.cargarMisServicios().subscribe();
      }),
      catchError((error) => {
        this.guardandoServicio.set(false);
        this.errorMisServicios.set(
          CatalogoHibridoService.mensajeDeError(error, 'No se pudo subir la foto del servicio.'),
        );
        return throwError(() => error);
      }),
    );
  }

  /**
   * T-28 · foto de la solicitud PENDIENTE.
   *
   * El alta ya no publica el servicio, así que la foto no puede subirse contra
   * `/mis-servicios/:id/imagen` (ese id todavía no existe). Esta ruta adjunta la
   * imagen a la solicitud y la aprobación la copia al servicio publicado.
   */
  subirImagenSolicitud(
    solicitudId: string,
    archivo: File,
  ): Observable<{ id: string; imagenUrl: string; imagenPublicId: string }> {
    this.guardandoServicio.set(true);
    this.errorMisServicios.set(null);

    const cuerpo = new FormData();
    cuerpo.append('archivo', archivo);

    return this.http
      .patch<{ id: string; imagenUrl: string; imagenPublicId: string }>(
        `${this.solicitudesUrl}/${solicitudId}/imagen`,
        cuerpo,
      )
      .pipe(
        tap(() => this.guardandoServicio.set(false)),
        catchError((error) => {
          this.guardandoServicio.set(false);
          this.errorMisServicios.set(
            CatalogoHibridoService.mensajeDeError(
              error,
              'No se pudo subir la foto de la solicitud.',
            ),
          );
          return throwError(() => error);
        }),
      );
  }

  // ── Vitrina del cliente ─────────────────────────────────────────────────

  /**
   * `GET /shops/:shopId/servicios` devuelve las categorías con sus servicios
   * activos y el barbero de cada uno. El backend ya omite las categorías vacías
   * y las inactivas; aquí solo se normaliza el precio, que viaja como `Decimal`
   * serializado (string) y en la plantilla tiene que ser número.
   */
  cargarCatalogo(): Observable<CategoriaDelCatalogo[]> {
    const sinSede = this.sinSede<CategoriaDelCatalogo[]>([]);
    if (sinSede) return sinSede;

    this.cargandoCatalogo.set(true);
    this.errorCatalogo.set(null);

    return this.http.get<any[]>(this.catalogoUrl).pipe(
      tap((categorias) => {
        this.catalogo.set(
          (Array.isArray(categorias) ? categorias : []).map((categoria) => ({
            id: categoria.id,
            nombre: categoria.nombre,
            descripcion: categoria.descripcion ?? null,
            servicios: (categoria.servicios ?? []).map((servicio: any) => ({
              id: servicio.id,
              nombre: servicio.nombre,
              precio: Number(servicio.precio),
              duracionMinutos: Number(servicio.duracionMinutos),
              imagenUrl: servicio.imagenUrl ?? null,
              barbero: {
                id: servicio.barbero?.id ?? '',
                nombre: servicio.barbero?.nombre ?? 'Barbero',
              },
            })),
          })),
        );
        this.cargandoCatalogo.set(false);
      }),
      catchError((error) => {
        this.cargandoCatalogo.set(false);
        this.errorCatalogo.set(
          CatalogoHibridoService.mensajeDeError(error, 'No se pudo cargar el catálogo.'),
        );
        return of([]);
      }),
    );
  }

  private aServicioBarbero(servicio: any): ServicioBarbero {
    return {
      id: servicio.id,
      categoriaId: servicio.categoriaId,
      barberoId: servicio.barberoId,
      nombrePersonalizado: servicio.nombrePersonalizado,
      descripcion: servicio.descripcion ?? null,
      imagenUrl: servicio.imagenUrl ?? null,
      precio: Number(servicio.precio),
      duracionMinutos: Number(servicio.duracionMinutos),
      activo: servicio.activo !== false,
      categoria: servicio.categoria,
    };
  }
}
