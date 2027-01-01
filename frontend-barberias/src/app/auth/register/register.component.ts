import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../auth.service';
import { CommonModule } from '@angular/common';
import { RegisterDto } from '../interfaces/auth.interface';
import { PARAM_RETURN_URL } from '../../core/utils/return-url.util';
import { cedulaDominicana } from '../../shared/validators/identidad.validators';
import { AuthShowcaseComponent } from '../auth-showcase.component';
import { AuthBackdropComponent } from '../auth-backdrop.component';

@Component({
  selector: 'app-register',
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
            <p class="sec">Registro</p>
            <h2>Crear cuenta</h2>
            <p class="sub">Únete a la plataforma de barberías más exclusiva.</p>

            <form [formGroup]="registerForm" (ngSubmit)="onSubmit()" novalidate>

              <label>
                <span class="cap">Nombre completo</span>
                <input id="nombreCompleto" name="nombreCompleto" type="text" autocomplete="name" formControlName="nombreCompleto" placeholder="Ej. Juan Pérez"
                       class="v-input-line" />
                @if (registerForm.get('nombreCompleto')?.touched && registerForm.get('nombreCompleto')?.invalid) {
                  <p class="font-display italic text-xs text-[#d08a74]">El nombre debe tener al menos 3 caracteres.</p>
                }
              </label>

              <label>
                <span class="cap">Correo electrónico</span>
                <input id="correo" name="correo" type="email" autocomplete="email" formControlName="correo" placeholder="tu@correo.com"
                       class="v-input-line" />
                <p class="text-[10px] text-[#b7a894]">Te enviaremos un código de 6 dígitos a este correo.</p>
                @if (registerForm.get('correo')?.touched && registerForm.get('correo')?.invalid) {
                  <p class="font-display italic text-xs text-[#d08a74]">Ingresa un correo válido.</p>
                }
              </label>

              <label>
                <span class="cap">Cédula <span class="text-[#b7a894]/70 normal-case tracking-normal">(opcional · 11 dígitos)</span></span>
                <input id="cedula" name="cedula" type="text" inputmode="numeric" formControlName="cedula" placeholder="Opcional: 11 dígitos"
                       maxlength="11" (input)="onCedulaInput($event)"
                       class="v-input-line" />
                @if (registerForm.get('cedula')?.touched && registerForm.get('cedula')?.hasError('cedulaDominicana')) {
                  <p class="font-display italic text-xs text-[#d08a74]">La cédula no es válida: revisa los 11 dígitos y el verificador.</p>
                }
              </label>

              <label>
                <span class="cap">Contraseña</span>
                <span class="v">
                  <input id="password" name="password" [type]="showPassword() ? 'text' : 'password'" autocomplete="new-password" formControlName="password" placeholder="••••••••"
                         class="v-input" />
                  <button type="button" (click)="showPassword.set(!showPassword())" aria-label="Mostrar u ocultar contraseña" class="ojo">
                    <i class="pi" [ngClass]="showPassword() ? 'pi-eye-slash' : 'pi-eye'"></i>
                  </button>
                </span>
                @if (registerForm.get('password')?.touched && registerForm.get('password')?.invalid) {
                  <p class="font-display italic text-xs text-[#d08a74]">Mínimo 8 caracteres, con letra y número.</p>
                }
              </label>

              @if (authService.authState().error) {
                <p class="font-display italic text-sm text-[#d08a74]">{{ authService.authState().error }}</p>
              }

              <button type="submit" [disabled]="authService.authState().isLoading" class="btn">
                <b>@if (authService.authState().isLoading) { Creando cuenta... } @else { Crear cuenta }</b>
                <b>→</b>
              </button>

              <p class="pie">¿Ya tienes una cuenta? <a routerLink="/auth/login" [queryParams]="queryParamsDelRetorno" class="link">Iniciar sesión</a></p>
              <p class="legal">Al continuar aceptas los términos de uso y la política de privacidad de Imperial Barbers.</p>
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
    .v { font-family: Georgia, serif; font-style: italic; font-size: 17px; color: #faf5ea; border: 0; padding: 0; display: flex; justify-content: space-between; align-items: center; background: transparent; }
    .v-input { flex: 1; background: transparent; border: 0; outline: none; font: inherit; color: inherit; padding: 0; width: 100%; }
    .v-input-line { width: 100%; background: transparent; border: 0; padding: 0; color: #faf5ea; font-family: Georgia, serif; font-style: italic; font-size: 17px; outline: none; }
    .v-input-line::placeholder { color: #b3a58e; }
    .ojo { font-style: normal; font-family: Arial; font-size: 13px; color: #d9b569; background: none; border: 0; cursor: pointer; }
    .btn { display: flex; justify-content: center; align-items: center; gap: 10px; width: 100%; border: 0; border-radius: 10px; padding: 16px 20px; font-family: inherit; font-size: 15px; font-weight: 600; letter-spacing: .01em; text-transform: none; color: #f1d89a; background: linear-gradient(135deg, rgba(201,163,90,.16), rgba(201,163,90,.03)); box-shadow: inset 0 0 0 1px rgba(201,163,90,.6), 0 10px 24px rgba(0,0,0,.4); cursor: pointer; }
    .btn:hover { background: linear-gradient(135deg, rgba(201,163,90,.22), rgba(201,163,90,.06)); box-shadow: inset 0 0 0 1px rgba(201,163,90,.9), 0 10px 24px rgba(0,0,0,.4); }
    .btn:disabled { opacity: .6; cursor: not-allowed; }
    .pie { margin: 24px 0 0; font-size: 13px; color: #d2c6b2; text-align: center; }
    .pie .link { color: #f0cc86; }
    .legal { margin: 22px 0 0; font-size: 11px; color: #a99c88; line-height: 1.7; text-align: center; }
    @media (max-width: 820px) { .marco { padding: 40px 26px 32px; } .marco h2 { font-size: 33px; } }
  `],
})
export class RegisterComponent {
  private fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  authService = inject(AuthService);

  /**
   * H75 · la ruta que la persona pedía al ser interceptada. Se conserva al
   * saltar entre login y registro, porque quien escanea el QR de una sede por
   * primera vez no tiene cuenta todavía.
   */
  readonly returnUrl = this.route.snapshot.queryParamMap.get(PARAM_RETURN_URL);

  get queryParamsDelRetorno(): Record<string, string> {
    return this.returnUrl ? { [PARAM_RETURN_URL]: this.returnUrl } : {};
  }

  showPassword = signal(false);

  registerForm = this.fb.group({
    nombreCompleto: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(150)]],
    correo: ['', [Validators.required, Validators.email, Validators.maxLength(150)]],
    // Mismo contrato que `RegisterDto`: cédula opcional con verificador.
    cedula: ['', [cedulaDominicana()]],
    password: ['', [
      Validators.required, 
      Validators.minLength(8), 
      Validators.maxLength(72),
      Validators.pattern(/^(?=.*[A-Za-z])(?=.*\d).+$/)
    ]],
  });

  togglePassword() {
    this.showPassword.update(v => !v);
  }

  /** Deja solo dígitos y recorta: pegar "+1 (809) 555-0199" queda en 8095550199. */
  private soloDigitos(event: Event, maximo: number): void {
    const input = event.target as HTMLInputElement;
    const limpio = input.value.replace(/\D/g, '').slice(0, maximo);
    if (input.value !== limpio) {
      input.value = limpio;
    }
  }

  onCedulaInput(event: Event): void {
    this.soloDigitos(event, 11);
    this.registerForm.get('cedula')?.setValue((event.target as HTMLInputElement).value, { emitEvent: false });
  }

  onSubmit() {
    if (this.registerForm.invalid) {
      // Sin marcar los campos como tocados, pulsar «Crear cuenta» con datos
      // incompletos no mostraba ningún aviso y la pantalla parecía trabada.
      this.registerForm.markAllAsTouched();
      this.authService.limpiarError();
      return;
    }
    {
      const formVal = this.registerForm.value;
      const data: RegisterDto = {
        nombreCompleto: formVal.nombreCompleto!,
        correo: formVal.correo!,
        password: formVal.password!,
        cedula: formVal.cedula?.trim() ? formVal.cedula.trim() : null,
      };

      this.authService.register(data, this.returnUrl).subscribe({
        next: () => {},
        error: () => {
          // El error se muestra en la interfaz a través de authService.authState().error
        }
      });
    }
  }
}
