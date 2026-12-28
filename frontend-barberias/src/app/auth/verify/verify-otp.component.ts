import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Observable } from 'rxjs';
import type { SendOtpResponseDto } from '../interfaces/auth.interface';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../auth.service';
import { BackgroundRotatorComponent, FondoRotativo } from '../background-rotator.component';
import { PARAM_RETURN_URL, returnUrlSeguro } from '../../core/utils/return-url.util';
import { mensajeDeError } from '../../core/utils/error-message';

/**
 * Verificación de la cuenta (`/auth/verify`).
 *
 * Una sola cosa hace: pedir un código de 6 dígitos por CORREO al email del
 * usuario, comprobarlo y dejar pasar. El envío es automático al entrar
 * (`ngOnInit`), así que quien llega del registro solo tiene que teclear; el
 * botón de reenvío lleva un temporizador de 60 s porque cada envío consume el
 * presupuesto de rate limit del backend (3 por minuto por IP).
 *
 * T-21 · la pantalla también es la salida de la «cuenta zombie»: si el correo
 * se tecleó mal, ningún código llegará nunca y reenviar solo gastaría envíos
 * hacia un destino ajeno. Por eso hay un formulario en línea que corrige el
 * correo (`PATCH /auth/otp/update-contact`) y, al guardarlo, pide de inmediato
 * un código nuevo al correo corregido, sin esperar al temporizador.
 *
 * Si la sesión no existe se manda al login, y si el correo ya estaba verificado
 * se sale sin esperar: la pantalla es una barrera de paso, no un destino.
 */
@Component({
  selector: 'app-verify-otp',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink, BackgroundRotatorComponent],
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
              <img src="img/brand/logo-256.png" alt="Imperial Barbers" class="w-12 h-12 object-contain" />
            </div>
          </div>

          <div class="relative z-10 space-y-4">
            <h1 class="font-display text-6xl leading-none text-[#f1d89a]">Imperial Barbers</h1>
            <p class="font-display italic text-lg text-[#ece4d4]/90 max-w-md">
              Verifica tu correo y entra.
            </p>
          </div>

          <div class="relative z-10">
            <p class="uppercase tracking-[0.35em] text-xs text-[#b7a894]">
              Acceso reservado · Est. 2026
            </p>
          </div>
        </section>

        <!-- Panel de acceso (derecha) -->
        <section class="flex items-center justify-center px-6 py-10 min-[820px]:px-16">
          <div class="w-full max-w-md space-y-8">

            <div class="space-y-2">
              <p class="uppercase tracking-[0.35em] text-xs text-[#b7a894]">Verificación</p>
              <h2 class="font-display text-4xl text-[#f1d89a]">Verificar correo</h2>
              <p class="font-display italic text-sm text-[#b7a894]">
                Ingresa el código de 6 dígitos que enviamos por correo
                @if (authService.authState().user?.correo; as correo) {
                  <span class="block text-[#c9a35a] font-semibold mt-1 break-all">{{ correo }}</span>
                }
              </p>
            </div>

            <form [formGroup]="codigoForm" (ngSubmit)="verificar()" novalidate class="space-y-6">

              <div class="space-y-2 group">
                <label for="codigo" class="block uppercase tracking-[0.25em] text-[11px] text-[#cdbfa8] group-focus-within:text-[#c9a35a] transition-colors">Código de verificación</label>
                <input id="codigo" name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6"
                       formControlName="codigo" placeholder="000000"
                       (input)="soloDigitos($event)"
                       class="w-full text-center tracking-[0.6em] text-2xl font-bold bg-transparent border-0 border-b border-[#3a3329] py-4 px-0 text-[#ece4d4] placeholder:text-[#b7a894]/60 focus:outline-none focus:border-[#c9a35a] transition-colors" />
              </div>

              @if (error()) {
                <p class="font-display italic text-sm text-[#d08a74]">{{ error() }}</p>
              }

              @if (aviso()) {
                <p class="font-display italic text-sm text-emerald-400">{{ aviso() }}</p>
              }

              <button type="submit" [disabled]="codigoForm.invalid || verificando()"
                      class="btn btn-primary btn-acceso w-full py-3.5 text-sm uppercase tracking-[0.3em] font-sans">
                @if (verificando()) {
                  <i class="pi pi-spin pi-spinner mr-2"></i> Verificando...
                } @else {
                  Verificar <i class="pi pi-check ml-2"></i>
                }
              </button>

              <div class="flex items-center justify-between text-xs">
                <button type="button" (click)="enviar()" [disabled]="!puedeReenviar()"
                        class="text-[#c9a35a] hover:text-[#f1d89a] disabled:text-[#b7a894] disabled:cursor-not-allowed transition-colors">
                  @if (enviando()) {
                    <span><i class="pi pi-spin pi-spinner"></i> Enviando...</span>
                  } @else if (segundosRestantes() > 0) {
                    Reenviar en {{ segundosRestantes() }} s
                  } @else {
                    Reenviar código
                  }
                </button>
                <a routerLink="/auth/login" class="text-[#b7a894] hover:text-[#ece4d4] transition-colors">Cambiar de cuenta</a>
              </div>

            </form>

            <!-- Cambio de correo -->
            <div class="border-t border-[#3a3329] pt-4">
              @if (!mostrandoCambio()) {
                <button type="button" (click)="abrirCambio()"
                        class="w-full text-xs text-[#b7a894] hover:text-[#c9a35a] transition-colors underline-offset-4 hover:underline">
                  ¿Te equivocaste de correo?
                  <span class="font-bold text-[#c9a35a]">Cambiar correo electrónico</span>
                </button>
              } @else {
                <form id="cambio-contacto-form" [formGroup]="contactoForm" (ngSubmit)="guardarContacto()" novalidate class="space-y-4">
                  <div class="space-y-2 group">
                    <label for="nuevoCorreo" class="block uppercase tracking-[0.25em] text-[11px] text-[#cdbfa8] group-focus-within:text-[#c9a35a] transition-colors">Nuevo correo electrónico</label>
                    <input id="nuevoCorreo" name="nuevoCorreo" type="email" autocomplete="email"
                           formControlName="correo" placeholder="tu@correo.com"
                           class="w-full bg-transparent border-0 border-b border-[#3a3329] px-0 py-2.5 text-[#ece4d4] placeholder:text-[#b7a894]/60 focus:outline-none focus:border-[#c9a35a] transition-colors" />
                    @if (contactoForm.get('correo')?.invalid && contactoForm.get('correo')?.touched) {
                      <p class="font-display italic text-xs text-[#d08a74]">Escribe un correo electrónico válido.</p>
                    }
                  </div>

                  <div class="flex gap-2">
                    <button type="submit" [disabled]="contactoForm.invalid || cambiando()"
                            class="flex-1 py-3 rounded-xl font-bold text-xs text-[#0a0a0c] gold-gradient-bg disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2">
                      @if (cambiando()) {
                        <i class="pi pi-spin pi-spinner"></i> Actualizando...
                      } @else {
                        Guardar y enviar código
                      }
                    </button>
                    <button type="button" (click)="cancelarCambio()" [disabled]="cambiando()"
                            class="px-4 py-3 rounded-xl font-bold text-xs text-[#ece4d4] border border-[#3a3329] hover:border-[#c9a35a] disabled:opacity-50 transition-colors">
                      Cancelar
                    </button>
                  </div>
                </form>
              }
            </div>

            <p class="text-center text-[11px] text-[#b7a894]">
              ¿No recibes el correo? Revisa la carpeta de spam o vuelve a intentarlo en unos segundos.
            </p>

          </div>
        </section>
      </div>
    </div>
  `,
  styles: [
    `
      .animate-fade-in-up {
        animation: fadeInUp 0.6s cubic-bezier(0.16, 1, 0.3, 1) forwards;
      }
      @keyframes fadeInUp {
        0% {
          opacity: 0;
          transform: translateY(30px) scale(0.95);
        }
        100% {
          opacity: 1;
          transform: translateY(0) scale(1);
        }
      }
    `,
  ],
})
export class VerifyOtpComponent implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly authService = inject(AuthService);

  /** V2.1 · ruta pedida antes de caer en verificación, para volverla al acabar. */
  readonly returnUrl = this.route.snapshot.queryParamMap.get(PARAM_RETURN_URL);

  readonly enviando = signal(false);
  readonly verificando = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly segundosRestantes = signal(0);
  /** T-21 · el formulario de corrección del correo está desplegado. */
  readonly mostrandoCambio = signal(false);

  readonly fondos: FondoRotativo[] = [
    { src: 'img/fondo-sillon.webp', srcset: 'img/fondo-sillon-768.webp 768w, img/fondo-sillon.webp 1392w' },
    { src: 'img/fondo-estacion.webp', srcset: 'img/fondo-estacion-768.webp 768w, img/fondo-estacion.webp 1392w' },
    { src: 'img/fondo-herramientas.webp', srcset: 'img/fondo-herramientas-768.webp 768w, img/fondo-herramientas.webp 1392w' },
    { src: 'img/fondo-hero.webp', srcset: 'img/fondo-hero-768.webp 768w, img/fondo-hero.webp 1392w' },
  ];
  readonly cambiando = signal(false);

  /** El reenvío solo se habilita cuando no hay nada en vuelo y el temporizador llegó a cero. */
  readonly puedeReenviar = computed(
    () => !this.enviando() && !this.verificando() && this.segundosRestantes() === 0,
  );

  private temporizador: ReturnType<typeof setInterval> | null = null;

  /** Un solo campo de 6 dígitos con validación, en vez de seis inputs: mismo contrato y un solo focus. */
  codigoForm = this.fb.group({
    codigo: ['', [Validators.required, Validators.pattern(/^\d{6}$/)]],
  });

  /** T-21 · mismo formato que el alta: correo electrónico válido. */
  contactoForm = this.fb.group({
    correo: ['', [Validators.required, Validators.email]],
  });

  ngOnInit(): void {
    if (!this.authService.getToken()) {
      this.router.navigate(['/auth/login']);
      return;
    }

    // Al cargar se comprueba el estado REAL de la cuenta: si el correo ya
    // estaba verificado no se pide código (evita un envío inútil) y se sale
    // directo. La hidratación es la misma `GET /me` compartida que ya disparó
    // el AuthService, así que un F5 no duplica la petición.
    this.authService.cargarSesion().subscribe((usuario) => {
      if (usuario?.correoVerificado) {
        this.entrar();
        return;
      }
      this.solicitarCodigo(() => this.authService.sendOtp('CORREO'));
    });
  }

  ngOnDestroy(): void {
    this.detenerTemporizador();
  }

  /** Deja solo dígitos: pegar "123-456" o con espacios queda como 123456. */
  soloDigitos(event: Event): void {
    const input = event.target as HTMLInputElement;
    const limpio = input.value.replace(/\D/g, '').slice(0, 6);
    if (input.value !== limpio) {
      input.value = limpio;
    }
    this.codigoForm.get('codigo')?.setValue(limpio, { emitEvent: false });
  }

  /**
   * Botón «Reenviar código»: usa el endpoint de reenvío (T-21), que invalida el
   * código vivo y emite uno nuevo. Sigue atado al temporizador de 60 s.
   */
  enviar(): void {
    if (!this.puedeReenviar()) {
      return;
    }

    this.solicitarCodigo(() => this.authService.resendOtp('CORREO'));
  }

  /**
   * Un solo camino para pedir un código, sea el inicial o un reenvío: así el
   * temporizador, el aviso y el estado de carga se comportan igual en todos los
   * casos y no hay dos implementaciones que se desincronicen.
   */
  private solicitarCodigo(
    peticion: () => Observable<SendOtpResponseDto>,
    /** Prefijo opcional: el cambio de correo tiene que seguir a la vista. */
    prefijo?: string,
  ): void {
    this.enviando.set(true);
    this.error.set(null);

    peticion().subscribe({
      next: (respuesta) => {
        this.enviando.set(false);
        this.aviso.set(prefijo ? `${prefijo} ${respuesta.mensaje}` : respuesta.mensaje);
        this.iniciarTemporizador(60);
      },
      error: (e) => {
        this.enviando.set(false);
        this.error.set(mensajeDeError(e, 'No se pudo enviar el código. Inténtalo de nuevo.'));
      },
    });
  }

  /** T-21 · abre el formulario con el correo actual ya cargado, para editarlo. */
  abrirCambio(): void {
    const actual = this.authService.authState().user?.correo ?? '';
    this.contactoForm.reset({ correo: actual });
    this.error.set(null);
    this.mostrandoCambio.set(true);
  }

  cancelarCambio(): void {
    if (this.cambiando()) {
      return;
    }
    this.mostrandoCambio.set(false);
    this.contactoForm.reset({ correo: '' });
    this.error.set(null);
  }

  /**
   * T-21 · guarda el correo corregido y pide el código al nuevo destino en la
   * misma acción.
   *
   * El estado de la cuenta NO cambia con esto: sigue pendiente hasta que el
   * código se valide. Lo que cambia es a dónde viaja. Y el reenvío se dispara
   * forzado —sin esperar los 60 s— porque el código que estaba en el aire se
   * invalidó en el backend: dejar el temporizador activo solo dejaría al
   * usuario mirando una pantalla sin código válido durante un minuto.
   */
  guardarContacto(): void {
    if (this.contactoForm.invalid || this.cambiando()) {
      this.contactoForm.markAllAsTouched();
      return;
    }

    const correo = (this.contactoForm.get('correo')?.value ?? '').trim();
    this.cambiando.set(true);
    this.error.set(null);
    this.aviso.set(null);

    this.authService.updateContact({ correo }).subscribe({
      next: (respuesta) => {
        this.cambiando.set(false);
        this.mostrandoCambio.set(false);
        this.contactoForm.reset({ correo: '' });
        // El código que había escrito era para el destino anterior: se limpia.
        this.codigoForm.reset({ codigo: '' });
        this.solicitarCodigo(
          () => this.authService.resendOtp('CORREO'),
          `Correo actualizado a ${respuesta.correo}.`,
        );
      },
      error: (e) => {
        this.cambiando.set(false);
        this.error.set(
          mensajeDeError(e, 'No se pudo actualizar el correo. Inténtalo de nuevo.'),
        );
      },
    });
  }

  verificar(): void {
    if (this.codigoForm.invalid) {
      this.codigoForm.markAllAsTouched();
      return;
    }

    this.verificando.set(true);
    this.error.set(null);
    this.aviso.set(null);

    const codigo = this.codigoForm.get('codigo')?.value ?? '';

    this.authService.verifyOtp(codigo, 'CORREO').subscribe({
      next: () => {
        this.verificando.set(false);
        this.aviso.set('¡Correo verificado! Ya puedes reservar.');
        // Breve pausa para que la persona vea la confirmación antes de salir.
        setTimeout(() => this.entrar(), 700);
      },
      error: (e) => {
        this.verificando.set(false);
        this.error.set(mensajeDeError(e, 'El código no es válido o ya expiró.'));
        this.codigoForm.reset({ codigo: '' });
      },
    });
  }

  /** V2.1 · al salir se retoma la ruta que había pedido, o el panel principal. */
  private entrar(): void {
    this.router.navigateByUrl(returnUrlSeguro(this.returnUrl) ?? '/');
  }

  private iniciarTemporizador(segundos: number): void {
    this.detenerTemporizador();
    this.segundosRestantes.set(segundos);
    this.temporizador = setInterval(() => {
      const restantes = this.segundosRestantes() - 1;
      this.segundosRestantes.set(Math.max(restantes, 0));
      if (restantes <= 0) {
        this.detenerTemporizador();
      }
    }, 1000);
  }

  private detenerTemporizador(): void {
    if (this.temporizador) {
      clearInterval(this.temporizador);
      this.temporizador = null;
    }
  }
}
