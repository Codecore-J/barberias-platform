import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import type { Observable } from 'rxjs';
import type { SendOtpResponseDto } from '../interfaces/auth.interface';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../auth.service';
import { AuthShowcaseComponent } from '../auth-showcase.component';
import { AuthBackdropComponent } from '../auth-backdrop.component';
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
  imports: [CommonModule, ReactiveFormsModule, RouterLink, AuthShowcaseComponent, AuthBackdropComponent],
  template: `
    <div class="relative min-h-screen grid min-[820px]:grid-cols-[52%_48%] bg-[#0d0c0b] text-[#ece4d4] font-sans">

      <app-auth-showcase class="hidden min-[820px]:block"></app-auth-showcase>
      <div class="absolute inset-0 min-[820px]:hidden">
        <app-auth-showcase class="block absolute inset-0"></app-auth-showcase>
        <div class="absolute inset-0 bg-gradient-to-b from-[#0d0c0b]/70 to-[#0d0c0b]/95"></div>
      </div>

      <section class="relative der-panel flex items-center justify-center px-6 py-10 min-[820px]:px-12 overflow-hidden">
        <app-auth-backdrop></app-auth-backdrop>
        <div class="der-line"></div>

        <div class="marco">
          <div class="filete"></div>
          <div class="filete2"></div>
          <div class="mc a"><svg viewBox="0 0 86 86"><use href="#orn"/></svg></div>
          <div class="mc b"><svg viewBox="0 0 86 86"><use href="#orn"/></svg></div>
          <div class="mc c"><svg viewBox="0 0 86 86"><use href="#orn"/></svg></div>
          <div class="mc d"><svg viewBox="0 0 86 86"><use href="#orn"/></svg></div>

          <div class="cont">
            <p class="sec">Verificación</p>
            <h2>Verificar correo</h2>
            <p class="sub">
              Ingresa el código de 6 dígitos que enviamos por correo
              @if (authService.authState().user?.correo; as correo) {
                <span class="block text-[#c9a35a] font-semibold mt-1 break-all">{{ correo }}</span>
              }
            </p>

            <form [formGroup]="codigoForm" (ngSubmit)="verificar()" novalidate>

              <label>
                <span class="cap">Código de verificación</span>
                <input id="codigo" name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6"
                       formControlName="codigo" placeholder="000000"
                       (input)="soloDigitos($event)"
                       class="v-input-line text-center tracking-[0.6em] text-2xl font-bold" />
              </label>

              @if (error()) {
                <p class="font-display italic text-sm text-[#d08a74]">{{ error() }}</p>
              }
              @if (aviso()) {
                <p class="font-display italic text-sm text-emerald-400">{{ aviso() }}</p>
              }

              <button type="submit" [disabled]="codigoForm.invalid || verificando()" class="btn">
                <b>@if (verificando()) { Verificando... } @else { Verificar }</b>
                <b>→</b>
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

              <div class="border-t border-[#3a3329] pt-4">
                @if (!mostrandoCambio()) {
                  <button type="button" (click)="abrirCambio()"
                          class="w-full text-xs text-[#b7a894] hover:text-[#c9a35a] transition-colors underline-offset-4 hover:underline">
                    ¿Te equivocaste de correo?
                    <span class="font-bold text-[#c9a35a]">Cambiar correo electrónico</span>
                  </button>
                } @else {
                  <form id="cambio-contacto-form" [formGroup]="contactoForm" (ngSubmit)="guardarContacto()" novalidate class="space-y-4">
                    <label>
                      <span class="cap">Nuevo correo electrónico</span>
                      <input id="nuevoCorreo" name="nuevoCorreo" type="email" autocomplete="email"
                             formControlName="correo" placeholder="tu@correo.com"
                             class="v-input-line" />
                      @if (contactoForm.get('correo')?.invalid && contactoForm.get('correo')?.touched) {
                        <p class="font-display italic text-xs text-[#d08a74]">Escribe un correo electrónico válido.</p>
                      }
                    </label>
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
            </form>
          </div>
        </div>
      </section>
    </div>
  `,
  styles: [`
    .der-panel { background: radial-gradient(110% 85% at 100% 0%, #3a2c18 0%, #1c160f 38%, #0b0a09 78%); }
    .der-line { position: absolute; left: 0; top: 8%; bottom: 8%; width: 1px; background: linear-gradient(180deg, transparent, rgba(201,163,90,.5), transparent); z-index: 2; pointer-events: none; }
    .marco { position: relative; width: 100%; max-width: 470px; padding: 54px 50px 46px; border-radius: 4px; background: linear-gradient(158deg, rgba(30,26,21,.94), rgba(15,13,11,.97)); box-shadow: 0 44px 90px rgba(0,0,0,.7), inset 0 1px 0 rgba(255,255,255,.06); z-index: 2; }
    .filete { position: absolute; inset: 0; border-radius: 4px; pointer-events: none; background: linear-gradient(#0d0c0b,#0d0c0b) padding-box, linear-gradient(135deg, #f6e2b0, rgba(201,163,90,.35) 28%, rgba(201,163,90,.06) 50%, rgba(201,163,90,.35) 72%, #f6e2b0) border-box; border: 1px solid transparent; }
    .filete2 { position: absolute; inset: 9px; border: 1px solid rgba(201,163,90,.28); border-radius: 2px; pointer-events: none; }
    .mc { position: absolute; width: 34px; height: 34px; pointer-events: none; }
    .mc svg { width: 100%; height: 100%; }
    .mc.a { top: -2px; left: -2px; }
    .mc.b { top: -2px; right: -2px; transform: scaleX(-1); }
    .mc.c { bottom: -2px; left: -2px; transform: scaleY(-1); }
    .mc.d { bottom: -2px; right: -2px; transform: scale(-1,-1); }
    .cont { position: relative; z-index: 2; }
    .sec { font-size: 10px; letter-spacing: .34em; color: #d9b569; text-transform: uppercase; margin: 0 0 14px; display: flex; align-items: center; gap: 12px; }
    .sec::after { content: ""; height: 1px; flex: 1; background: linear-gradient(90deg, rgba(201,163,90,.55), transparent); }
    .marco h2 { font-family: Georgia, serif; font-weight: 400; font-size: 40px; line-height: 1.1; margin: 0; color: #fdf9ef; }
    .sub { font-family: Georgia, serif; font-style: italic; color: #dccfba; font-size: 16px; margin: 10px 0 32px; }
    label { display: block; margin: 0 0 16px; background: rgba(255,255,255,.035); border: 1px solid rgba(201,163,90,.28); border-radius: 8px; padding: 10px 14px 11px; box-shadow: inset 0 1px 0 rgba(255,255,255,.03); transition: border-color .2s, box-shadow .2s; }
    label:focus-within, label:hover { border-color: rgba(201,163,90,.7); box-shadow: 0 0 0 3px rgba(201,163,90,.08), inset 0 1px 0 rgba(255,255,255,.04); }
    .cap { font-size: 9px; letter-spacing: .24em; text-transform: uppercase; color: #c5b7a1; display: block; margin-bottom: 2px; }
    .v-input-line { width: 100%; background: transparent; border: 0; padding: 0; color: #faf5ea; font-family: Georgia, serif; font-style: italic; font-size: 17px; outline: none; }
    .v-input-line::placeholder { color: #b3a58e; }
    .btn { display: flex; justify-content: center; align-items: center; gap: 10px; width: 100%; border: 0; border-radius: 10px; padding: 16px 20px; font-family: inherit; font-size: 15px; font-weight: 600; letter-spacing: .01em; text-transform: none; color: #f1d89a; background: linear-gradient(135deg, rgba(201,163,90,.16), rgba(201,163,90,.03)); box-shadow: inset 0 0 0 1px rgba(201,163,90,.6), 0 10px 24px rgba(0,0,0,.4); cursor: pointer; }
    .btn:hover { background: linear-gradient(135deg, rgba(201,163,90,.22), rgba(201,163,90,.06)); box-shadow: inset 0 0 0 1px rgba(201,163,90,.9), 0 10px 24px rgba(0,0,0,.4); }
    .btn:disabled { opacity: .6; cursor: not-allowed; }
    .pie { margin: 24px 0 0; font-size: 13px; color: #d2c6b2; text-align: center; }
    .pie .link { color: #f0cc86; }
    .legal { margin: 22px 0 0; font-size: 11px; color: #a99c88; line-height: 1.7; text-align: center; }
    @media (max-width: 820px) { .marco { padding: 40px 26px 32px; } .marco h2 { font-size: 33px; } }
  `],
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
