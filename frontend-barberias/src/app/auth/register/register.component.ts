import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../auth.service';
import { CommonModule } from '@angular/common';
import { RegisterDto } from '../interfaces/auth.interface';
import { PARAM_RETURN_URL } from '../../core/utils/return-url.util';
import { cedulaDominicana } from '../../shared/validators/identidad.validators';
import { BackgroundRotatorComponent, FondoRotativo } from '../background-rotator.component';

@Component({
  selector: 'app-register',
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
              Únete a una casa con historia y criterio.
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
          <div class="w-full max-w-md space-y-8">

            <div class="space-y-2">
              <p class="uppercase tracking-[0.35em] text-xs text-[#8d8170]">Registro</p>
              <h2 class="font-display text-4xl text-[#f1d89a]">Crear cuenta</h2>
              <p class="font-display italic text-sm text-[#8d8170]">Únete a la plataforma de barberías más exclusiva.</p>
            </div>

            <form [formGroup]="registerForm" (ngSubmit)="onSubmit()" novalidate class="space-y-6">

              <div class="space-y-2 group">
                <label for="nombreCompleto" class="block uppercase tracking-[0.25em] text-[11px] text-[#8d8170] group-focus-within:text-[#c9a35a] transition-colors">Nombre completo</label>
                <input id="nombreCompleto" name="nombreCompleto" type="text" autocomplete="name" formControlName="nombreCompleto" placeholder="Ej. Juan Pérez"
                       class="w-full bg-transparent border-0 border-b border-[#3a3329] px-0 py-2.5 text-[#ece4d4] placeholder:text-[#8d8170]/60 focus:outline-none focus:border-[#c9a35a] transition-colors" />
                @if (registerForm.get('nombreCompleto')?.touched && registerForm.get('nombreCompleto')?.invalid) {
                  <p class="font-display italic text-xs text-[#d08a74]">El nombre debe tener al menos 3 caracteres.</p>
                }
              </div>

              <div class="space-y-2 group">
                <label for="correo" class="block uppercase tracking-[0.25em] text-[11px] text-[#8d8170] group-focus-within:text-[#c9a35a] transition-colors">Correo electrónico</label>
                <input id="correo" name="correo" type="email" autocomplete="email" formControlName="correo" placeholder="tu@correo.com"
                       class="w-full bg-transparent border-0 border-b border-[#3a3329] px-0 py-2.5 text-[#ece4d4] placeholder:text-[#8d8170]/60 focus:outline-none focus:border-[#c9a35a] transition-colors" />
                <p class="text-[10px] text-[#8d8170]">Te enviaremos un código de 6 dígitos a este correo.</p>
                @if (registerForm.get('correo')?.touched && registerForm.get('correo')?.invalid) {
                  <p class="font-display italic text-xs text-[#d08a74]">Ingresa un correo válido.</p>
                }
              </div>

              <div class="space-y-2 group">
                <label for="cedula" class="block uppercase tracking-[0.25em] text-[11px] text-[#8d8170] group-focus-within:text-[#c9a35a] transition-colors">Cédula <span class="text-[#8d8170]/70 normal-case tracking-normal">(opcional · 11 dígitos)</span></label>
                <input id="cedula" name="cedula" type="text" inputmode="numeric" formControlName="cedula" placeholder="Opcional: 11 dígitos"
                       maxlength="11" (input)="onCedulaInput($event)"
                       class="w-full bg-transparent border-0 border-b border-[#3a3329] px-0 py-2.5 text-[#ece4d4] placeholder:text-[#8d8170]/60 focus:outline-none focus:border-[#c9a35a] transition-colors" />
                @if (registerForm.get('cedula')?.touched && registerForm.get('cedula')?.hasError('cedulaDominicana')) {
                  <p class="font-display italic text-xs text-[#d08a74]">La cédula no es válida: revisa los 11 dígitos y el verificador.</p>
                }
              </div>

              <div class="space-y-2 group">
                <label for="password" class="block uppercase tracking-[0.25em] text-[11px] text-[#8d8170] group-focus-within:text-[#c9a35a] transition-colors">Contraseña</label>
                <div class="relative">
                  <input id="password" name="password" [type]="showPassword() ? 'text' : 'password'" autocomplete="new-password" formControlName="password" placeholder="••••••••"
                         class="w-full bg-transparent border-0 border-b border-[#3a3329] px-0 py-2.5 pr-10 text-[#ece4d4] placeholder:text-[#8d8170]/60 focus:outline-none focus:border-[#c9a35a] transition-colors" />
                  <button type="button" (click)="showPassword.set(!showPassword())" aria-label="Mostrar u ocultar contraseña"
                          class="absolute right-0 top-1/2 -translate-y-1/2 text-[#8d8170] hover:text-[#c9a35a] focus:outline-none">
                    <i class="pi" [ngClass]="showPassword() ? 'pi-eye-slash' : 'pi-eye'"></i>
                  </button>
                </div>
                @if (registerForm.get('password')?.touched && registerForm.get('password')?.invalid) {
                  <p class="font-display italic text-xs text-[#d08a74]">Mínimo 8 caracteres, con letra y número.</p>
                }
              </div>

              @if (authService.authState().error) {
                <p class="font-display italic text-sm text-[#d08a74]">{{ authService.authState().error }}</p>
              }

              <button type="submit" [disabled]="authService.authState().isLoading"
                      class="btn btn-primary btn-acceso w-full py-3.5 text-sm uppercase tracking-[0.3em] font-sans">
                @if (authService.authState().isLoading) {
                  <i class="pi pi-spin pi-spinner mr-2"></i> Creando cuenta...
                } @else {
                  Crear cuenta <i class="pi pi-user-plus ml-2"></i>
                }
              </button>

              <div class="text-center space-y-3 pt-2">
                <p class="text-sm text-[#8d8170]">
                  ¿Ya tienes una cuenta?
                  <a routerLink="/auth/login" [queryParams]="queryParamsDelRetorno" class="text-[#c9a35a] hover:text-[#f1d89a] ml-1">Iniciar sesión</a>
                </p>
                <p class="text-[10px] text-[#8d8170]/70 leading-relaxed">
                  Al continuar aceptas los términos de uso y la política de privacidad de Imperial Barbers.
                </p>
              </div>

            </form>

          </div>
        </section>
      </div>
    </div>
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

  readonly fondos: FondoRotativo[] = [
    { src: 'img/fondo-sillon.webp', srcset: 'img/fondo-sillon-768.webp 768w, img/fondo-sillon.webp 1392w' },
    { src: 'img/fondo-estacion.webp', srcset: 'img/fondo-estacion-768.webp 768w, img/fondo-estacion.webp 1392w' },
    { src: 'img/fondo-herramientas.webp', srcset: 'img/fondo-herramientas-768.webp 768w, img/fondo-herramientas.webp 1392w' },
    { src: 'img/fondo-hero.webp', srcset: 'img/fondo-hero-768.webp 768w, img/fondo-hero.webp 1392w' },
  ];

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
    if (this.registerForm.valid) {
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
