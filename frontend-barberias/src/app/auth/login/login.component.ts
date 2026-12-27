import { Component, DestroyRef, inject, isDevMode, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { Subscription } from 'rxjs';
import { AuthService } from '../auth.service';
import { CommonModule } from '@angular/common';
import { PARAM_RETURN_URL } from '../../core/utils/return-url.util';
import { mensajeDeError } from '../../core/utils/error-message';
import { API_URL } from '../../core/constants/api.constants';

import { ModalShellComponent } from '../../shared/ui/modal-shell/modal-shell.component';
import { BackgroundRotatorComponent, FondoRotativo } from '../background-rotator.component';

/**
 * T-26 · a partir de aquí la espera deja de parecer un cuelgue.
 *
 * El backend vive en Render Free: tras un rato sin tráfico el servicio se
 * duerme y la primera petición tarda ~40 s en despertarlo. Ocho segundos es el
 * punto donde el usuario ya cree que el botón no responde.
 */
const UMBRAL_AVISO_ESPERA_MS = 8000;

/**
 * F8 / T-83 · tiempos de la sonda de vida del backend.
 *
 * - 3 s es el plazo para considerar que el servidor no está despierto. Por
 *   debajo, una red móvil lenta pintaría el aviso sin motivo.
 * - El reintento es de 5 s: el arranque de Render tarda decenas de segundos y no
 *   tiene sentido sondear más a menudo.
 * - A los 90 s se deja de intentar y se dice la verdad en vez de seguir
 *   esperando un servidor que no va a responder.
 */
const SONDA_PLAZO_MS = 3000;
const SONDA_REINTENTO_MS = 5000;
const SONDA_LIMITE_MS = 90_000;

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink, ModalShellComponent, BackgroundRotatorComponent],
  template: `
    <div class="relative min-h-screen bg-[#0d0c0b] text-[#ece4d4] font-sans">

      <!-- Fondo difuminado para móvil (<820px) -->
      <div class="absolute inset-0 min-[820px]:hidden">
        <app-background-rotator [fondos]="fondos" class="block absolute inset-0"></app-background-rotator>
        <div class="absolute inset-0 bg-gradient-to-b from-[#0d0c0b]/80 to-[#0d0c0b]/95"></div>
        <div class="absolute inset-0 backdrop-blur-sm"></div>
      </div>

      <div class="relative z-10 grid min-h-screen min-[820px]:grid-cols-2">

        <!-- Panel de marca (izquierda) -->
        <section class="hidden min-[820px]:relative min-[820px]:flex min-[820px]:flex-col min-[820px]:justify-between min-[820px]:p-14 overflow-hidden">
          <app-background-rotator [fondos]="fondos" class="block absolute inset-0"></app-background-rotator>
          <div class="absolute inset-0 bg-gradient-to-t from-[#0d0c0b]/95 via-[#0d0c0b]/40 to-[#0d0c0b]/20"></div>
          <div class="absolute inset-0 bg-gradient-to-r from-transparent to-[#0d0c0b]/30"></div>

          <div class="relative z-10">
            <div class="inline-flex items-center justify-center w-20 h-20 border border-[#c9a35a]/70 bg-[#0d0c0b]/95">
              <span class="font-display text-3xl text-[#c9a35a] tracking-widest">IB</span>
            </div>
          </div>

          <div class="relative z-10 space-y-4">
            <h1 class="font-display text-6xl leading-none text-[#f1d89a]">Imperial Barbers</h1>
            <p class="font-display italic text-lg text-[#ece4d4]/90 max-w-md">
              Un lugar con historia, criterio y oficio.
            </p>
          </div>

          <div class="relative z-10">
            <p class="uppercase tracking-[0.35em] text-xs text-[#8d8170]">
              Acceso reservado · Est. 2026
            </p>
          </div>
        </section>

        <!-- Panel de acceso (derecha) -->
        <section class="flex items-center justify-center px-6 py-10 min-[820px]:px-16">
          <div class="w-full max-w-md space-y-10">

            <div class="space-y-2">
              <p class="uppercase tracking-[0.35em] text-xs text-[#8d8170]">Acceso</p>
              <h2 class="font-display text-4xl text-[#f1d89a]">Bienvenido de vuelta</h2>
              <p class="font-display italic text-sm text-[#8d8170]">Ingresa a tu cuenta para continuar.</p>
            </div>

            @if (!showRecoveryModal()) {
            <form id="login-form" [formGroup]="loginForm" (ngSubmit)="onSubmit()" novalidate class="space-y-7">

              <div class="space-y-2 group">
                <label for="correo" class="block uppercase tracking-[0.25em] text-[11px] text-[#8d8170] group-focus-within:text-[#c9a35a] transition-colors">Correo electrónico</label>
                <div class="relative">
                  <input id="correo" name="correo" type="email" autocomplete="email" autocapitalize="none" autocorrect="off" spellcheck="false"
                         formControlName="correo" placeholder="tu@correo.com"
                         class="w-full bg-transparent border-0 border-b border-[#3a3329] px-0 py-2.5 text-[#ece4d4] placeholder:text-[#8d8170]/60 focus:outline-none focus:border-[#c9a35a] transition-colors" />
                </div>
              </div>

              <div class="space-y-2 group">
                <label for="password" class="block uppercase tracking-[0.25em] text-[11px] text-[#8d8170] group-focus-within:text-[#c9a35a] transition-colors">Contraseña</label>
                <div class="relative">
                  <input id="password" name="password" [type]="showPassword() ? 'text' : 'password'" autocomplete="current-password"
                         formControlName="password" placeholder="••••••••"
                         class="w-full bg-transparent border-0 border-b border-[#3a3329] px-0 py-2.5 pr-10 text-[#ece4d4] placeholder:text-[#8d8170]/60 focus:outline-none focus:border-[#c9a35a] transition-colors" />
                  <button type="button" (click)="showPassword.set(!showPassword())" aria-label="Mostrar u ocultar contraseña"
                          class="absolute right-0 top-1/2 -translate-y-1/2 text-[#8d8170] hover:text-[#c9a35a] focus:outline-none">
                    <i class="pi" [ngClass]="showPassword() ? 'pi-eye-slash' : 'pi-eye'"></i>
                  </button>
                </div>
              </div>

              <div class="flex items-center justify-between text-xs">
                <label class="flex items-center gap-2 text-[#8d8170] cursor-pointer">
                  <input type="checkbox" class="accent-[#c9a35a]" />
                  <span>Mantener la sesión</span>
                </label>
                <button type="button" (click)="openRecoveryModal()" class="text-[#c9a35a] hover:text-[#f1d89a] transition-colors">
                  Recuperar acceso
                </button>
              </div>

              @if (authService.authState().error) {
                <p class="font-display italic text-sm text-[#d08a74]">{{ authService.authState().error }}</p>
              }

              @if (servidorDespertando()) {
                <p id="aviso-servidor-despertando" data-testid="aviso-servidor" role="status" aria-live="polite"
                   class="text-[11px] text-[#f1d89a]/80 border border-[#3a3329] rounded-md p-3">
                  Despertando el servidor, puede tardar hasta 60 segundos.
                </p>
              }
              @if (servidorNoDisponible()) {
                <p id="aviso-servidor-no-disponible" role="alert" class="text-[11px] text-[#d08a74] border border-[#3a3329] rounded-md p-3 flex flex-col gap-2">
                  <span>El servidor no está disponible. Intenta de nuevo en unos minutos.</span>
                  <button type="button" (click)="reintentarConexion()" class="self-start text-[11px] uppercase tracking-widest text-[#c9a35a] hover:text-[#f1d89a]">Reintentar</button>
                </p>
              }
              @if (esperaProlongada()) {
                <p class="text-[11px] text-[#f1d89a]/80 border border-[#3a3329] rounded-md p-3" role="status" aria-live="polite">
                  El servidor está despertando. No cierres esta página.
                </p>
              }

              <button type="submit"
                      [disabled]="authService.authState().isLoading || servidorDespertando() || servidorNoDisponible()"
                      class="btn btn-primary btn-acceso w-full py-3.5 text-sm uppercase tracking-[0.3em] font-sans">
                @if (authService.authState().isLoading) {
                  <i class="pi pi-spin pi-spinner mr-2"></i> Ingresando...
                } @else {
                  Iniciar sesión <i class="pi pi-arrow-right ml-2"></i>
                }
              </button>

              @if (esModoDesarrollo) {
                <div class="pt-4 border-t border-[#3a3329] text-center">
                  <p class="text-[10px] uppercase tracking-widest text-[#8d8170] mb-2">Acceso rápido demo</p>
                  <div class="flex flex-wrap items-center justify-center gap-2">
                    <button type="button" (click)="fillDemo('cliente@demo.com')" class="px-3 py-1.5 text-xs border border-[#3a3329] text-[#ece4d4] hover:border-[#c9a35a] hover:text-[#c9a35a] transition-colors">Cliente</button>
                    <button type="button" (click)="fillDemo('barbero@demo.com')" class="px-3 py-1.5 text-xs border border-[#3a3329] text-[#ece4d4] hover:border-[#c9a35a] hover:text-[#c9a35a] transition-colors">Barbero</button>
                    <button type="button" (click)="fillDemo('admin@demo.com')" class="px-3 py-1.5 text-xs border border-[#3a3329] text-[#ece4d4] hover:border-[#c9a35a] hover:text-[#c9a35a] transition-colors">Admin</button>
                  </div>
                </div>
              }

              <div class="text-center space-y-3 pt-2">
                <p class="text-sm text-[#8d8170]">
                  ¿No tienes una cuenta?
                  <a routerLink="/auth/register" [queryParams]="queryParamsDelRetorno" class="text-[#c9a35a] hover:text-[#f1d89a] ml-1">Solicitar acceso</a>
                </p>
              </div>
            </form>
            }
            </div>
        </section>
      </div>
    </div>

        <!-- Modal de Recuperación de Contraseña (SEC-01) -->
        <app-modal-shell
          [visible]="showRecoveryModal()"
          titulo="Recuperar Contraseña"
          [subtitulo]="
            recoveryStep() === 1
              ? 'Ingresa tu correo para recibir un enlace/token de restablecimiento.'
              : 'Ingresa el token recibido y tu nueva contraseña.'
          "
          icono="pi pi-key"
          [cerrarBloqueado]="isRecoveryLoading()"
          (cerrar)="closeRecoveryModal()">
          @if (showRecoveryModal()) {
              @if (recoverySuccessMsg()) {
                <div class="mb-4 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3 flex items-center gap-2">
                  <i class="pi pi-check-circle text-base"></i> {{ recoverySuccessMsg() }}
                </div>
              }

              @if (recoveryErrorMsg()) {
                <div class="mb-4 text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-xl p-3 flex items-center gap-2">
                  <i class="pi pi-exclamation-triangle text-base"></i> {{ recoveryErrorMsg() }}
                </div>
              }

              @if (recoveryStep() === 1) {
                <form id="recovery-form" [formGroup]="forgotForm" (ngSubmit)="onForgotSubmit()" novalidate class="space-y-4">
                  <div class="space-y-1.5">
                    <label for="recoveryEmail" class="text-xs font-bold text-zinc-400 uppercase tracking-widest pl-1">Correo Electrónico</label>
                    <input id="recoveryEmail" type="email" name="correo" autocomplete="email" formControlName="correo" placeholder="tu@correo.com"
                           class="w-full bg-zinc-900 border border-zinc-700 rounded-xl py-3 px-4 text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 transition-colors shadow-inner text-sm">
                  </div>

                  <button type="submit" [disabled]="forgotForm.invalid || isRecoveryLoading()"
                          class="w-full py-3.5 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-md hover:shadow-lg disabled:opacity-50 transition-all flex items-center justify-center gap-2 cursor-pointer mt-2">
                    @if (isRecoveryLoading()) {
                      <i class="pi pi-spin pi-spinner"></i> Enviando...
                    } @else {
                      Enviar Instrucciones <i class="pi pi-arrow-right"></i>
                    }
                  </button>

                  <div class="text-center pt-2">
                    <button type="button" (click)="goToStep(2)" class="text-xs text-zinc-400 hover:text-amber-400 transition-colors cursor-pointer">
                      ¿Ya tienes un token de recuperación? Ingresar aquí
                    </button>
                  </div>
                </form>
              } @else {
                <form id="recovery-reset-form" [formGroup]="resetForm" (ngSubmit)="onResetSubmit()" novalidate class="space-y-4">
                  <div class="space-y-1.5">
                    <label for="recoveryToken" class="text-xs font-bold text-zinc-400 uppercase tracking-widest pl-1">Token de Recuperación</label>
                    <input id="recoveryToken" type="text" name="token" autocomplete="one-time-code" formControlName="token" placeholder="Pega el token aquí"
                           class="w-full bg-zinc-900 border border-zinc-700 rounded-xl py-3 px-4 text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 transition-colors shadow-inner text-sm font-mono">
                    <!--
                      T-28 · el validador exige 10 caracteres y el botón se
                      deshabilita sin decir por qué: el usuario con un token
                      corto se quedaba sin pistas. El aviso aparece en cuanto
                      hay algo escrito pero aún no llega al mínimo.
                    -->
                    @if (tokenIncompleto) {
                      <p class="text-[11px] text-amber-300 flex items-center gap-1.5" role="alert">
                        <i class="pi pi-info-circle"></i>
                        El token tiene {{ resetForm.get('token')?.value?.length ?? 0 }} caracteres y necesita
                        al menos 10.
                      </p>
                    } @else {
                      <p class="text-[11px] text-zinc-400">Pega el token completo que recibiste por correo.</p>
                    }
                  </div>

                  <div class="space-y-1.5">
                    <label for="recoveryNewPassword" class="text-xs font-bold text-zinc-400 uppercase tracking-widest pl-1">Nueva Contraseña (mín. 8 caracteres)</label>
                    <input id="recoveryNewPassword" type="password" name="newPassword" autocomplete="new-password" formControlName="newPassword" placeholder="••••••••"
                           class="w-full bg-zinc-900 border border-zinc-700 rounded-xl py-3 px-4 text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 transition-colors shadow-inner text-sm">
                  </div>

                  <button type="submit" [disabled]="resetForm.invalid || isRecoveryLoading()"
                          class="w-full py-3.5 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-md hover:shadow-lg disabled:opacity-50 transition-all flex items-center justify-center gap-2 cursor-pointer mt-2">
                    @if (isRecoveryLoading()) {
                      <i class="pi pi-spin pi-spinner"></i> Actualizando...
                    } @else {
                      Restablecer Contraseña <i class="pi pi-check"></i>
                    }
                  </button>

                  <div class="text-center pt-2">
                    <button type="button" (click)="goToStep(1)" class="text-xs text-zinc-400 hover:text-amber-400 transition-colors cursor-pointer">
                      ← Volver a solicitar token
                    </button>
                  </div>
                </form>
              }
          }
        </app-modal-shell>
  `,
  styles: [`
    .animate-fade-in-up { animation: fadeInUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
    .animate-shake { animation: shake 0.4s cubic-bezier(.36,.07,.19,.97) both; }
    @keyframes fadeInUp {
      0% { opacity: 0; transform: translateY(30px) scale(0.95); }
      100% { opacity: 1; transform: translateY(0) scale(1); }
    }
    @keyframes shake {
      10%, 90% { transform: translate3d(-1px, 0, 0); }
      20%, 80% { transform: translate3d(2px, 0, 0); }
      30%, 50%, 70% { transform: translate3d(-3px, 0, 0); }
      40%, 60% { transform: translate3d(3px, 0, 0); }
    }
  `]
})
export class LoginComponent {
  private fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  authService = inject(AuthService);

  /**
   * H75 · la ruta que la persona pedía antes de que el `authGuard` la mandara
   * aquí. Se lee de la query (por eso sobrevive a una recarga del formulario) y
   * se le pasa a `AuthService`, que la valida antes de navegar: este parámetro
   * lo puede escribir cualquiera.
   */
  readonly returnUrl = this.route.snapshot.queryParamMap.get(PARAM_RETURN_URL);

  /** El destino también viaja al registro: quien no tiene cuenta suele ser
   * justo quien escanea el QR de una sede por primera vez. */
  get queryParamsDelRetorno(): Record<string, string> {
    return this.returnUrl ? { [PARAM_RETURN_URL]: this.returnUrl } : {};
  }

  /**
   * `true` solo en desarrollo (`ng serve`, tests). En el build de producción
   * `isDevMode()` es `false` y el bloque de accesos demo no llega al DOM: sus
   * cuentas viven únicamente en la base local del seed demo (regla E0-07), y
   * mostrarlas en producción ofrecía credenciales que siempre daban 401.
   */
  readonly esModoDesarrollo = isDevMode();

  readonly fondos: FondoRotativo[] = [
    { src: 'img/fondo-sillon.webp', srcset: 'img/fondo-sillon-768.webp 768w, img/fondo-sillon.webp 1392w' },
    { src: 'img/fondo-estacion.webp', srcset: 'img/fondo-estacion-768.webp 768w, img/fondo-estacion.webp 1392w' },
    { src: 'img/fondo-herramientas.webp', srcset: 'img/fondo-herramientas-768.webp 768w, img/fondo-herramientas.webp 1392w' },
    { src: 'img/fondo-hero.webp', srcset: 'img/fondo-hero-768.webp 768w, img/fondo-hero.webp 1392w' },
  ];

  showPassword = signal(false);
  showRecoveryModal = signal(false);
  recoveryStep = signal<1 | 2>(1);
  isRecoveryLoading = signal(false);
  recoverySuccessMsg = signal<string | null>(null);
  recoveryErrorMsg = signal<string | null>(null);

  /** T-26 · `true` cuando el login ya lleva demasiado tiempo esperando. */
  readonly esperaProlongada = signal(false);

  /** F8 / T-83 · el servidor no respondió a `GET /health/liveness` en 3 s. */
  readonly servidorDespertando = signal(false);
  /** F8 / T-83 · 90 s sin respuesta: se deja de sondear y se avisa. */
  readonly servidorNoDisponible = signal(false);

  private readonly destroyRef = inject(DestroyRef);
  private readonly http = inject(HttpClient);
  private avisoDeEspera?: ReturnType<typeof setTimeout>;
  private sonda?: Subscription;
  private plazoDeSonda?: ReturnType<typeof setTimeout>;
  private reintentoDeSonda?: ReturnType<typeof setTimeout>;
  private limiteDeSonda?: ReturnType<typeof setTimeout>;

  constructor() {
    // Los temporizadores no pueden sobrevivir al componente: si se navega fuera
    // con la petición en vuelo, el aviso no debe pintarse sobre otra pantalla.
    this.destroyRef.onDestroy(() => {
      this.limpiarAvisoDeEspera();
      this.limpiarSonda();
    });

    // F8 / T-83 · la pantalla de login se pinta antes de que el backend exista
    // para el usuario: se sondea la vida mientras el formulario ya es usable.
    this.iniciarSondaDeServidor();
  }

  // ── F8 / T-83 · cold start de Render ───────────────────────────────────────

  /**
   * Sondea `GET /health/liveness` con 3 s de plazo y reintenta cada 5 s.
   *
   * Se hace a mano con `setTimeout` y no con `timeout()` de RxJS porque el plazo
   * tiene que ABORTAR la petición colgada: si Render duerme la instancia, el
   * fetch puede quedarse 60 s en vuelo y una sonda nueva encima duplicaría la
   * espera. Al vencer el plazo se cancela la suscripción y se vuelve a probar.
   */
  private iniciarSondaDeServidor(): void {
    this.limiteDeSonda = setTimeout(() => this.declararServidorNoDisponible(), SONDA_LIMITE_MS);
    this.lanzarSonda();
  }

  private lanzarSonda(): void {
    this.sonda?.unsubscribe();
    this.limpiarPlazo();

    let respondio = false;

    this.plazoDeSonda = setTimeout(() => {
      if (respondio) return;
      this.servidorDespertando.set(true);
      this.programarReintento();
    }, SONDA_PLAZO_MS);

    this.sonda = this.http.get(`${API_URL}/health/liveness`).subscribe({
      next: () => {
        respondio = true;
        this.marcarServidorListo();
      },
      error: () => {
        respondio = true;
        // Respondió con error: la instancia está despierta (aunque no lista), así
        // que no se miente diciendo que está arrancando. Se reintenta en
        // silencio y el aviso, si estaba, se queda hasta que conteste 200.
        this.programarReintento();
      },
    });
  }

  private programarReintento(): void {
    this.limpiarPlazo();
    if (this.reintentoDeSonda) clearTimeout(this.reintentoDeSonda);
    this.reintentoDeSonda = setTimeout(() => this.lanzarSonda(), SONDA_REINTENTO_MS);
  }

  private marcarServidorListo(): void {
    this.limpiarSonda();
    this.servidorDespertando.set(false);
    this.servidorNoDisponible.set(false);
  }

  private declararServidorNoDisponible(): void {
    this.limpiarSonda();
    this.servidorDespertando.set(false);
    this.servidorNoDisponible.set(true);
  }

  private limpiarPlazo(): void {
    if (this.plazoDeSonda) clearTimeout(this.plazoDeSonda);
    this.plazoDeSonda = undefined;
  }

  private limpiarSonda(): void {
    this.sonda?.unsubscribe();
    this.sonda = undefined;
    this.limpiarPlazo();

    if (this.reintentoDeSonda) clearTimeout(this.reintentoDeSonda);
    this.reintentoDeSonda = undefined;
    if (this.limiteDeSonda) clearTimeout(this.limiteDeSonda);
    this.limiteDeSonda = undefined;
  }

  /** El botón «Reintentar» del aviso de servidor no disponible. */
  reintentarConexion(): void {
    this.servidorNoDisponible.set(false);
    this.servidorDespertando.set(false);
    this.iniciarSondaDeServidor();
  }

  private programarAvisoDeEspera(): void {
    this.limpiarAvisoDeEspera();
    this.avisoDeEspera = setTimeout(
      () => this.esperaProlongada.set(true),
      UMBRAL_AVISO_ESPERA_MS,
    );
  }

  private limpiarAvisoDeEspera(): void {
    if (this.avisoDeEspera) clearTimeout(this.avisoDeEspera);
    this.avisoDeEspera = undefined;
    this.esperaProlongada.set(false);
  }

  loginForm = this.fb.group({
    correo: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  forgotForm = this.fb.group({
    correo: ['', [Validators.required, Validators.email]],
  });

  resetForm = this.fb.group({
    token: ['', [Validators.required, Validators.minLength(10)]],
    newPassword: ['', [Validators.required, Validators.minLength(8)]],
  });

  fillDemo(correo: string, pass: string = 'Password123!') {
    this.loginForm.patchValue({ correo, password: pass });
  }

  togglePassword() {
    this.showPassword.update(v => !v);
  }

  /**
   * Abre la recuperación con el correo ya escrito (si lo hay) y el resto en
   * limpio: el modal se monta desde cero y no hereda marcas ni errores del
   * intento de login anterior.
   */
  openRecoveryModal() {
    this.recoveryStep.set(1);
    this.isRecoveryLoading.set(false);
    this.recoverySuccessMsg.set(null);
    this.recoveryErrorMsg.set(null);
    this.forgotForm.reset({ correo: this.loginForm.value.correo || '' });
    this.forgotForm.markAsUntouched();
    this.resetForm.reset();
    this.resetForm.markAsUntouched();
    this.authService.limpiarError();
    this.showRecoveryModal.set(true);
  }

  closeRecoveryModal() {
    this.showRecoveryModal.set(false);
    this.recoveryStep.set(1);
    this.isRecoveryLoading.set(false);
    this.recoverySuccessMsg.set(null);
    this.recoveryErrorMsg.set(null);
    // El modal se desmonta: al volver a abrirlo no puede reaparecer ni el
    // correo ni el token de la vez anterior.
    this.forgotForm.reset({ correo: '' });
    this.forgotForm.markAsUntouched();
    this.resetForm.reset();
    this.resetForm.markAsUntouched();
  }

  goToStep(step: 1 | 2) {
    this.recoveryStep.set(step);
    this.recoverySuccessMsg.set(null);
    this.recoveryErrorMsg.set(null);
    // Cada paso estrena su propio formulario: no se reutilizan las marcas del
    // anterior (un campo tocado en el paso 1 no debe pintarse sucio en el 2).
    this.forgotForm.markAsUntouched();
    this.resetForm.markAsUntouched();
  }

  onForgotSubmit() {
    if (this.forgotForm.invalid) return;
    this.isRecoveryLoading.set(true);
    this.recoveryErrorMsg.set(null);
    this.recoverySuccessMsg.set(null);

    const email = this.forgotForm.value.correo!;
    this.authService.forgotPassword(email).subscribe({
      next: (res) => {
        this.isRecoveryLoading.set(false);
        this.recoverySuccessMsg.set(res.message);
        // Si en desarrollo/demo devuelve debugToken, lo pre-cargamos para facilitar la prueba
        if (res.debugToken) {
          this.resetForm.patchValue({ token: res.debugToken });
        }
        setTimeout(() => {
          this.recoveryStep.set(2);
        }, 1500);
      },
      error: (err) => {
        this.isRecoveryLoading.set(false);
        this.recoveryErrorMsg.set(mensajeDeError(err, 'Error al procesar la solicitud.'));
      }
    });
  }

  /**
   * T-28 · aviso temprano del mínimo del token (el formulario sigue validando).
   *
   * Es un getter y NO un `computed()`: el valor sale de un `FormControl`, que no
   * es una señal, así que el `computed` no tenía de qué invalidarse y se quedaba
   * cacheado en `false` —el aviso no aparecía nunca—. Verificado en navegador.
   */
  get tokenIncompleto(): boolean {
    const valor = (this.resetForm.get('token')?.value ?? '') as string;
    return valor.length > 0 && valor.length < 10;
  }

  onResetSubmit() {
    if (this.resetForm.invalid) return;
    this.isRecoveryLoading.set(true);
    this.recoveryErrorMsg.set(null);
    this.recoverySuccessMsg.set(null);

    const { token, newPassword } = this.resetForm.value;
    this.authService.resetPassword(token!, newPassword!).subscribe({
      next: (res) => {
        this.isRecoveryLoading.set(false);
        this.recoverySuccessMsg.set(res.message);
        setTimeout(() => {
          this.closeRecoveryModal();
          this.loginForm.patchValue({ password: newPassword });
        }, 2000);
      },
      error: (err) => {
        this.isRecoveryLoading.set(false);
        this.recoveryErrorMsg.set(mensajeDeError(err, 'El token es inválido o ha expirado.'));
      }
    });
  }

  onSubmit() {
    // Sincroniza el formulario con lo que hay en el DOM: el autocompletado del
    // navegador no siempre dispara los eventos que Angular escucha, así que los
    // valores del formulario pueden quedar vacíos aunque los inputs tengan texto.
    const correoEl = document.getElementById('correo') as HTMLInputElement | null;
    const passEl = document.getElementById('password') as HTMLInputElement | null;
    this.loginForm.patchValue(
      {
        correo: correoEl?.value ?? this.loginForm.value.correo ?? '',
        password: passEl?.value ?? this.loginForm.value.password ?? '',
      },
      { emitEvent: false },
    );

    // F8 / T-83 · con el servidor despertando o caído no se envía: el POST
    // quedaría colgado y el usuario creería que su contraseña es la incorrecta.
    const valor = this.loginForm.value;
    const correo = (valor.correo ?? '').trim();
    const password = (valor.password ?? '').trim();
    if (!correo || !password || this.servidorDespertando() || this.servidorNoDisponible()) {
      return;
    }

    this.programarAvisoDeEspera();
    // Normaliza el correo: el backend busca sin distinguir mayúsculas, y así
    // el autocompletado del navegador con una mayúscula inicial no rompe el acceso.
    const valorFinal = this.loginForm.value;
    this.authService.login(
      {
        correo: (valorFinal.correo ?? '').trim().toLowerCase(),
        password: valorFinal.password ?? '',
      },
      this.returnUrl,
    ).subscribe({
      next: () => this.limpiarAvisoDeEspera(),
      error: () => this.limpiarAvisoDeEspera(),
    });
  }
}

