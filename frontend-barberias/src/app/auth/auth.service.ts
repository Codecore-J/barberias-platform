import { Injectable, signal, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap, catchError, of, shareReplay, finalize } from 'rxjs';
import { Router } from '@angular/router';
import { mensajeDeError } from '../core/utils/error-message.js';
import {
  AuthResponseDto,
  LoginDto,
  RegisterDto,
  SendOtpResponseDto,
  TipoOtp,
  UpdateContactDto,
  UpdateContactResponseDto,
  UsuarioResponseDto,
  VerifyOtpResponseDto
} from './interfaces/auth.interface';

export interface AuthState {
  user: UsuarioResponseDto | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
}

import { API_URL } from '../core/constants/api.constants.js';
import { TenantService } from '../core/services/tenant.service';
import { PARAM_RETURN_URL, returnUrlSeguro } from '../core/utils/return-url.util';

/**
 * Clave bajo la que vive el JWT. Se exporta porque `authInterceptor` la lee
 * directamente en lugar de pedirle el token a este servicio: inyectarlo allí
 * crea un ciclo real (ver el comentario del interceptor).
 */
export const ACCESS_TOKEN_KEY = 'access_token';

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly tenantService = inject(TenantService);
  private readonly apiUrl = `${API_URL}/auth`;
  private readonly tokenKey = ACCESS_TOKEN_KEY;

  /**
   * H-02 · hidratación de la sesión COMARTIDA: una sola petición `GET /me` por
   * token, compartida entre el constructor (`checkSession`) y los guards que
   * necesitan el usuario ya cargado antes de decidir —tras un F5, el
   * `roleGuard` espera este observable en vez de redirigir a login con el
   * token aún válido. Se invalida al cambiar el token (login/logout).
   */
  private sesionCargada$: Observable<UsuarioResponseDto | null> | null = null;

  /** QA2-02 · evita el bucle `logout → 401 → logout` con el interceptor. */
  private cerrandoSesion = false;

  /**
   * Limpia la sesión en el navegador sin avisar al backend. Se usa cuando el
   * token ya no sirve (vencido o rechazado con 401): llamar a `POST /auth/logout`
   * en ese caso solo produciría otro 401 en la consola, así que se resuelve en
   * local. `navegar` permite no mover la ruta cuando quien llama es un guard que
   * va a redirigir por su cuenta.
   */
  cerrarSesionSilenciosa(navegar = true): void {
    if (this.cerrandoSesion) return;
    this.cerrandoSesion = true;
    this.limpiarSesionLocal(navegar);
    this.cerrandoSesion = false;
  }

  /** Decodifica el `exp` del JWT sin verificarlo (solo para decidir si vale la
   * pena avisar al backend; la verificación real la hace el servidor). */
  private tokenExpirado(token: string): boolean {
    try {
      const partes = token.split('.');
      // Si no es un JWT (por ejemplo, tokens de prueba o formatos legacy),
      // no se puede saber si venció: se intenta el backend y él decide.
      if (partes.length !== 3) return false;
      const base64 = partes[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = atob(base64);
      const payload = JSON.parse(json) as { exp?: unknown };
      if (typeof payload.exp !== 'number') return false;
      return Date.now() >= payload.exp * 1000;
    } catch {
      return false;
    }
  }

  // Reactive state using Angular Signals
  readonly authState = signal<AuthState>({
    user: null,
    isAuthenticated: !!localStorage.getItem('access_token'),
    isLoading: !!localStorage.getItem('access_token'),
    error: null
  });

  constructor() {
    this.checkSession();
  }

  private setToken(token: string) {
    localStorage.setItem(this.tokenKey, token);
    this.sesionCargada$ = null;
  }

  getToken(): string | null {
    return localStorage.getItem(this.tokenKey);
  }

  private removeToken() {
    localStorage.removeItem(this.tokenKey);
    this.sesionCargada$ = null;
  }

  private updateState(partialState: Partial<AuthState>) {
    this.authState.update(state => ({ ...state, ...partialState }));
  }

  /**
   * H75 · `returnUrl` es la ruta que la persona pedía cuando el `authGuard` la
   * mandó a la pantalla de sesión. Llega por query y NO se usa tal cual:
   * `returnUrlSeguro` la filtra antes de navegar (solo rutas internas).
   */
  register(data: RegisterDto, returnUrl?: string | null): Observable<AuthResponseDto> {
    this.updateState({ isLoading: true, error: null });
    return this.http.post<AuthResponseDto>(`${this.apiUrl}/register`, data).pipe(
      tap(response => {
        this.setToken(response.accessToken);
        this.updateState({
          user: response.usuario,
          isAuthenticated: true,
          isLoading: false,
          error: null
        });
        // Una cuenta recién creada también puede venir de un enlace (el QR de
        // una sede): la manda PRIMERO a la verificación de su correo y no al
        // panel, porque sin canal confirmado no podrá reservar (el backend
        // devuelve 403 en POST /shops/:id/appointments). El destino que traía
        // viaja como query para retomarlo al acabar la verificación.
        this.router.navigate(['/auth/verify'], {
          queryParams: returnUrl ? { [PARAM_RETURN_URL]: returnUrl } : {},
        });
      }),
      catchError(error => {
        const errorMsg = mensajeDeError(error, 'Error en el registro');
        this.updateState({ isLoading: false, error: errorMsg });
        throw error;
      })
    );
  }

  /**
   * H75 · `returnUrl` es la ruta que la persona pedía cuando el `authGuard` la
   * mandó al login; viaja por query y `returnUrlSeguro` la filtra antes de
   * navegar. Si no hay destino válido se aplica el destino por rol de siempre.
   */
  login(data: LoginDto, returnUrl?: string | null): Observable<AuthResponseDto> {
    this.updateState({ isLoading: true, error: null });
    return this.http.post<AuthResponseDto>(`${this.apiUrl}/login`, data).pipe(
      tap(response => {
        this.setToken(response.accessToken);
        this.updateState({
          user: response.usuario,
          isAuthenticated: true,
          isLoading: false,
          error: null
        });

        // H75 · si la persona venía de una ruta concreta, esa ruta manda sobre
        // el destino por rol: ya había dicho a dónde iba al abrir el enlace (el
        // QR de una sede, por ejemplo) y devolverla al dashboard sería perderla
        // otra vez. Que la pantalla de destino pueda o no hacer algo con ese
        // usuario lo decide ella, no este método.
        const destino = returnUrlSeguro(returnUrl);
        if (destino) {
          this.router.navigateByUrl(destino);
          return;
        }

        const roles = response.usuario.roles || [];
        const esGlobal = roles.includes('ADMINISTRADOR');
        const isAdmin =
          esGlobal || roles.includes('ADMIN_BARBERIA') || roles.includes('ADMIN');
        const isBarbero = roles.includes('BARBERO');

        // D05 · el superadmin no pertenece a ninguna sede: el hub ES su pantalla
        // de entrada —el listado global de sedes que va a auditar—, no el estado
        // vacío al que lo llevaba una lista filtrada por pertenencia. Se pide el
        // listado SIN autoasignar sede para que la elección sea suya.
        if (esGlobal) {
          // I-10 · el ADMINISTRADOR global no necesita sede activa: su pantalla de entrada
          // es el panel transversal de la plataforma, no /barberias (que requiere
          // barbería individual). Cargar barberias solo para disponer del listado,
          // sin autoasignar sede.
          // El listado de sedes se carga en segundo plano: la bandeja de
          // usuarios no lo necesita para pintar y esperar su respuesta retrasaba
          // la entrada al panel. Si falla, la pantalla que lo use lo reintenta.
          this.tenantService.cargarBarberias({ autoSeleccionar: false }).subscribe({
            error: () => undefined,
          });
          this.router.navigate(['/admin/usuarios']);
          return;
        }

        if (isAdmin) {
          this.tenantService.cargarBarberias().subscribe({
            next: (barberias) => {
              if (barberias.length > 0) {
                this.router.navigate(['/admin/agenda']); // Admin va directo a la agenda
              } else {
                this.router.navigate(['/barberias/nueva']); // Sin sede: crear la suya
              }
            },
            error: () => this.router.navigate(['/barberias/nueva'])
          });
        } else if (isBarbero) {
          this.tenantService.cargarBarberias().subscribe({
            next: (barberias) => {
              if (barberias.length > 0) {
                this.router.navigate(['/admin/agenda']); // Barbero también va a la agenda
              } else {
                this.router.navigate(['/barberias']);
              }
            },
            error: () => this.router.navigate(['/barberias'])
          });
        } else {
          this.router.navigate(['/']); // Home cliente
        }
      }),
      catchError(error => {
        const errorMsg = mensajeDeError(error, 'Credenciales inválidas');
        this.updateState({ isLoading: false, error: errorMsg });
        throw error;
      })
    );
  }

  /**
   * Descarta el error de la última operación. Lo usa el login al abrir la
   * recuperación: el aviso de «credenciales inválidas» pertenece a ESE intento
   * y no debe seguir visible detrás de otro formulario.
   */
  limpiarError(): void {
    this.updateState({ error: null });
  }

  /**
   * QA2-02 · cerrar sesión invalida el token EN EL SERVIDOR, no solo en el
   * navegador.
   *
   * Antes se borraba `localStorage` y se navegaba: el JWT seguía siendo válido
   * 24 h para cualquiera que lo hubiera copiado. Ahora se llama a
   * `POST /auth/logout` (que sube `token_version`) ANTES de borrar el token
   * local —el interceptor adjunta el `Authorization` desde el almacenamiento,
   * así que el orden importa— y el estado se limpia en `finalize`, pase lo que
   * pase: si la red falla o el token ya venció (401), la sesión local se cierra
   * igual y la persona vuelve al login.
   *
   * `cerrandoSesion` evita el bucle con `authInterceptor`: un 401 de cualquier
   * petición dispara `logout()`, y el propio `POST /auth/logout` puede responder
   * 401 si el token ya no valía. En ese caso la segunda llamada no vuelve a
   * pedir nada y solo limpia.
   */
  logout() {
    if (this.cerrandoSesion) return;

    const token = this.getToken();
    // Sin token o con token ya vencido: no se avisa al backend (no serviría o
    // devolvería 401). Se resuelve en local y la consola queda limpia.
    if (!token || this.tokenExpirado(token)) {
      this.cerrarSesionSilenciosa();
      return;
    }

    this.cerrandoSesion = true;
    this.http
      .post<void>(`${this.apiUrl}/logout`, null)
      .pipe(
        finalize(() => {
          this.cerrandoSesion = false;
          this.limpiarSesionLocal();
        }),
      )
      .subscribe({ error: () => undefined });
  }

  private limpiarSesionLocal(navegar = true) {
    this.removeToken();
    this.updateState({
      user: null,
      isAuthenticated: false,
      isLoading: false,
      error: null
    });
    if (navegar) {
      this.router.navigate(['/auth/login']);
    }
  }

  checkSession(): void {
    this.cargarSesion().subscribe();
  }

  /**
   * H-02 · resuelve la sesión hidratando el usuario (`GET /me`) UNA sola vez
   * por token. Sin token no hay nada que hidratar; con token, la primera
   * suscripción dispara la petición y el resto espera el MISMO resultado
   * (shareReplay), así que un guard puede llamarla en paralelo al constructor
   * sin duplicar la llamada. `catchError` cierra la sesión inválida y devuelve
   * `null`, que el caller interpreta como «sin usuario».
   */
  cargarSesion(): Observable<UsuarioResponseDto | null> {
    if (!this.sesionCargada$) {
      const tokenActual = this.getToken();
      // Sin token, o con token ya vencido según su `exp`, no se pide nada al
      // backend: un token vencido haría responder 401 y el navegador dejaría
      // un «Failed to load resource» en la consola. Se limpia en local.
      if (!tokenActual || this.tokenExpirado(tokenActual)) {
        if (tokenActual) {
          this.cerrarSesionSilenciosa();
        } else {
          this.updateState({ user: null, isAuthenticated: false, isLoading: false, error: null });
        }
        this.sesionCargada$ = of(null);
      } else {
        this.sesionCargada$ = this.http.get<UsuarioResponseDto>(`${this.apiUrl}/me`).pipe(
          tap(user => {
            this.updateState({
              user,
              isAuthenticated: true,
              isLoading: false,
              error: null,
            });
          }),
          catchError(() => {
            // Token inválido o vencido: el interceptor ya limpió la sesión y
            // navegó al login; aquí solo se asegura el estado local sin disparar
            // otra petición ni otra navegación.
            this.limpiarSesionLocal(false);
            return of(null);
          }),
          shareReplay(1),
        );
      }
    }
    return this.sesionCargada$;
  }

  forgotPassword(correo: string): Observable<{ message: string; debugToken?: string }> {
    return this.http.post<{ message: string; debugToken?: string }>(`${this.apiUrl}/forgot-password`, { correo });
  }

  /**
   * V2.1 · pide un código OTP por el canal indicado. El usuario sale del JWT
   * en el backend, así que el cuerpo solo lleva el canal.
   */
  sendOtp(tipo: TipoOtp): Observable<SendOtpResponseDto> {
    return this.http.post<SendOtpResponseDto>(`${this.apiUrl}/send-otp`, { tipo });
  }

  /**
   * V2.1 · valida el código. Al acertar se refresca el usuario en memoria y se
   * invalida la sesión cacheada (`sesionCargada$`), porque sin eso la siguiente
   * consulta de guard seguiría leyendo el `correoVerificado: false` de
   * antes y devolvería al usuario a la pantalla de verificación.
   */
  verifyPassword(password: string): Observable<void> {
    return this.http.post<void>(`${this.apiUrl}/verify-password`, { password });
  }

  verifyOtp(codigo: string, tipo: TipoOtp): Observable<VerifyOtpResponseDto> {
    return this.http
      .post<VerifyOtpResponseDto>(`${this.apiUrl}/verify-otp`, { codigo, tipo })
      .pipe(
        tap(() => {
          const usuario = this.authState().user;
          // Solo se levanta la bandera del CANAL que se verificó.
          const bandera =
            tipo === 'TELEFONO' ? { telefonoVerificado: true } : { correoVerificado: true };
          this.updateState({
            user: usuario ? { ...usuario, ...bandera } : usuario,
          });
          this.sesionCargada$ = null;
        }),
      );
  }

  /**
   * T-21 · Reenvío del código de una cuenta pendiente.
   *
   * Endpoint propio (`/otp/resend`) en vez de reutilizar `send-otp` para que el
   * límite de tasa y la auditoría del reenvío puedan divergir del envío inicial
   * sin cambiar el contrato del flujo de alta. La invalidación del código
   * anterior es del backend: aquí no hay nada que hacer antes de llamar.
   */
  resendOtp(tipo: TipoOtp): Observable<SendOtpResponseDto> {
    return this.http.post<SendOtpResponseDto>(`${this.apiUrl}/otp/resend`, { tipo });
  }

  /**
   * T-21 · Corrige el contacto antes de verificar.
   *
   * La respuesta trae el contacto resultante, así que el estado local se
   * actualiza con lo que el backend ACABA de guardar y no con lo que el usuario
   * tecleó: si otro proceso normalizara el valor, la UI seguiría mostrando la
   * verdad. `sesionCargada$` se invalida para que un guard no vuelva a leer el
   * perfil anterior desde la caché de la sesión.
   */
  updateContact(datos: UpdateContactDto): Observable<UpdateContactResponseDto> {
    return this.http
      .patch<UpdateContactResponseDto>(`${this.apiUrl}/otp/update-contact`, datos)
      .pipe(
        tap((respuesta) => {
          const usuario = this.authState().user;
          if (usuario) {
            this.updateState({
              user: {
                ...usuario,
                telefono: respuesta.telefono,
                correo: respuesta.correo,
              },
            });
          }
          this.sesionCargada$ = null;
        }),
      );
  }

  resetPassword(token: string, newPassword: string): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(`${this.apiUrl}/reset-password`, { token, newPassword });
  }
}
