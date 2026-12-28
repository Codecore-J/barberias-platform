import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink, Router } from '@angular/router';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import type {
  MunicipioCatalogo,
  ProvinciaCatalogo,
  UbicacionDeducida,
} from '../../core/services/tenant.service';
import { TenantService } from '../../core/services/tenant.service';
import { UsuariosService } from '../../core/services/usuarios.service';
import type { AdminBarberiaOpcion } from '../../core/services/usuarios.service';
import { AuthService } from '../../auth/auth.service';

/** Estados posibles de la petición de ubicación al navegador. */
type EstadoUbicacion = 'inactiva' | 'obteniendo' | 'lista' | 'denegada';

@Component({
  selector: 'app-crear-barberia',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  template: `
    <div class="min-h-[85vh] flex items-center justify-center p-4 bg-ambient-mesh transform-style-3d">
      <div class="card w-full max-w-3xl rounded-3xl p-6 sm:p-10 shadow-2xl relative overflow-hidden border border-amber-500/30">

        <!-- Glow 3D -->
        <div class="absolute -top-20 -left-20 w-64 h-64 bg-amber-500/10 rounded-full blur-3x pointer-events-none"></div>

        <div class="relative z-10 space-y-8 transform translate-z-12">

          <!-- Header -->
          <div class="text-center space-y-2">
            <h1 class="text-3xl sm:text-4xl font-display font-bold text-white text-balance">Registrar <span class="gold-gradient-text">Barbería</span></h1>
            <p class="text-zinc-400 text-sm sm:text-base">Crea tu espacio de trabajo para gestionar servicios y agendamientos.</p>
            <p class="text-[11px] text-zinc-400">
              La sede quedará a tu nombre como responsable. Para designar a otra persona,
              envía una solicitud de cambio desde la configuración de la sede.
            </p>
          </div>

          <!-- Formulario -->
          <form [formGroup]="form" (ngSubmit)="onSubmit()" class="space-y-6">

            <!-- Sección 1: Datos del negocio -->
            <section class="space-y-4 rounded-2xl border border-white/10 bg-zinc-900/40 p-5">
              <header class="flex items-center gap-2">
                <i class="pi pi-building text-amber-400"></i>
                <h2 class="text-sm font-bold text-white uppercase tracking-wider">Datos del negocio</h2>
              </header>

              <div class="space-y-2">
                <label class="text-xs font-bold text-zinc-400 uppercase tracking-wider pl-1">Nombre del local</label>
                <div class="relative">
                  <i class="pi pi-building absolute left-4 top-1/2 -translate-y-1/2 text-amber-500"></i>
                  <input type="text" formControlName="nombre" placeholder="Ej: The Gentlemen's Barbershop"
                    maxlength="150"
                    class="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl py-3 pl-12 pr-4 text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/50 transition-all shadow-inner">
                </div>
                @if (form.get('nombre')?.touched && form.get('nombre')?.invalid) {
                  <p class="text-[11px] text-red-400 pl-1">El nombre debe tener al menos 3 caracteres.</p>
                }
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div class="space-y-2">
                  <label for="sede-telefono" class="text-xs font-bold text-zinc-400 uppercase tracking-wider pl-1">Teléfono</label>
                  <div class="relative">
                    <i class="pi pi-phone absolute left-4 top-1/2 -translate-y-1/2 text-amber-500"></i>
                    <input type="tel" id="sede-telefono" formControlName="telefono" inputmode="numeric" autocomplete="tel-national"
                      maxlength="10" placeholder="8095550199" (input)="onTelefonoInput($event)"
                      required aria-required="true"
                      [attr.aria-invalid]="campoInvalido('telefono')"
                      [attr.aria-describedby]="campoInvalido('telefono') ? 'sede-telefono-error' : null"
                      class="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl py-3 pl-12 pr-4 text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/50 transition-all shadow-inner">
                  </div>
                  @if (campoInvalido('telefono')) {
                    <p id="sede-telefono-error" role="alert" class="text-[11px] text-red-400 pl-1">El teléfono debe tener exactamente 10 dígitos.</p>
                  }
                </div>

                <div class="space-y-2">
                  <label class="text-xs font-bold text-zinc-400 uppercase tracking-wider pl-1">Descripción (opcional)</label>
                  <div class="relative">
                    <i class="pi pi-info-circle absolute left-4 top-4 text-amber-500"></i>
                    <textarea formControlName="descripcion" rows="2" placeholder="Una breve descripción de tu barbería..."
                      class="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl py-3 pl-12 pr-4 text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/50 transition-all shadow-inner resize-none"></textarea>
                  </div>
                </div>
              </div>
            </section>

            <!-- Sección 2: Ubicación -->
            <section class="space-y-4 rounded-2xl border border-white/10 bg-zinc-900/40 p-5">
              <header class="flex items-center justify-between gap-2 flex-wrap">
                <div class="flex items-center gap-2">
                  <i class="pi pi-map-marker text-amber-400"></i>
                  <h2 class="text-sm font-bold text-white uppercase tracking-wider">Ubicación</h2>
                </div>
                <button
                  type="button"
                  data-testid="usar-ubicacion"
                  (click)="usarMiUbicacion()"
                  [disabled]="estadoUbicacion() === 'obteniendo'"
                  class="btn-icono rounded-xl px-4 py-2 text-xs font-bold text-zinc-950 gold-gradient-bg shadow-[0_10px_30px_rgba(212,175,55,0.25)] transition-all hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-50"
                  [attr.aria-label]="estadoUbicacion() === 'obteniendo' ? 'Obteniendo ubicación' : coordenadas() ? 'Actualizar ubicación' : 'Usar mi ubicación'"
                  [title]="estadoUbicacion() === 'obteniendo' ? 'Obteniendo...' : coordenadas() ? 'Actualizar ubicación' : 'Usar mi ubicación'"
                >
                  @if (estadoUbicacion() === 'obteniendo') {
                    <i class="pi pi-spin pi-spinner" aria-hidden="true"></i>
                    <span class="btn-icono__texto">Obteniendo...</span>
                  } @else if (coordenadas()) {
                    <i class="pi pi-refresh" aria-hidden="true"></i>
                    <span class="btn-icono__texto">Actualizar ubicación</span>
                  } @else {
                    <i class="pi pi-map-marker" aria-hidden="true"></i>
                    <span class="btn-icono__texto">Usar mi ubicación</span>
                  }
                </button>
              </header>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div class="space-y-2">
                  <label class="text-xs font-bold text-zinc-400 uppercase tracking-wider pl-1">País</label>
                  <input type="text" value="República Dominicana" readonly
                    class="w-full bg-zinc-900/60 border border-zinc-700/60 rounded-xl py-3 px-4 text-zinc-300 text-sm cursor-default focus:outline-none">
                </div>

                <div class="space-y-2">
                  <label for="sede-provincia" class="text-xs font-bold text-zinc-400 uppercase tracking-wider pl-1">Provincia</label>
                  <select id="sede-provincia" formControlName="provincia" (change)="onProvinciaChange()"
                    class="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl py-3 px-4 text-white focus:outline-none focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/50 transition-all">
                    <option value="">Sin confirmar</option>
                    @for (provincia of provincias(); track provincia.id) {
                      <option [value]="provincia.nombre">{{ provincia.nombre }}</option>
                    }
                    @for (extra of provinciasExtra(); track extra) {
                      <option [value]="extra">{{ extra }}</option>
                    }
                  </select>
                </div>

                <div class="space-y-2">
                  <label for="sede-municipio" class="text-xs font-bold text-zinc-400 uppercase tracking-wider pl-1">Ciudad / Municipio</label>
                  <select id="sede-municipio" formControlName="municipio"
                    class="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl py-3 px-4 text-white disabled:opacity-50 focus:outline-none focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/50 transition-all">
                    <option value="">Sin confirmar</option>
                    @for (municipio of municipios(); track municipio.nombre) {
                      <option [value]="municipio.nombre">{{ municipio.nombre }}</option>
                    }
                  </select>
                </div>

                <div class="space-y-2 sm:col-span-2">
                  <label class="text-xs font-bold text-zinc-400 uppercase tracking-wider pl-1">Dirección / ubicación</label>
                  <div class="relative">
                    <i class="pi pi-map-marker absolute left-4 top-1/2 -translate-y-1/2 text-amber-500"></i>
                    <input type="text" formControlName="ubicacion" placeholder="Ej: Calle Duarte 12, Santiago"
                      maxlength="500"
                      class="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl py-3 pl-12 pr-4 text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/50 transition-all shadow-inner">
                  </div>
                  @if (form.get('ubicacion')?.touched && form.get('ubicacion')?.invalid) {
                    <p class="text-[11px] text-red-400 pl-1">Indica la ubicación o ciudad de la sede.</p>
                  } @else if (form.get('ubicacion')?.dirty && !form.get('ubicacion')?.value) {
                    <p class="text-[11px] text-red-400 pl-1">Indica la ubicación o ciudad de la sede.</p>
                  }
                </div>
              </div>

              <p class="text-[11px] text-zinc-400 pl-1">
                Provincia y municipio se deducen de tu ubicación exacta. Puedes corregirlos aquí,
                pero la sede se crea con lo que verifica el servidor.
              </p>

              @if (coordenadas(); as coords) {
                <div class="flex gap-3 pt-1">
                  <div class="space-y-1">
                    <label for="sede-latitud" class="text-[10px] font-bold text-zinc-400 uppercase tracking-wider pl-1">Latitud</label>
                    <input id="sede-latitud" type="text" readonly [value]="coords.latitud"
                      class="w-32 bg-zinc-900/60 border border-zinc-700/60 rounded-xl py-2 px-3 text-zinc-300 text-sm cursor-default focus:outline-none">
                  </div>
                  <div class="space-y-1">
                    <label for="sede-longitud" class="text-[10px] font-bold text-zinc-400 uppercase tracking-wider pl-1">Longitud</label>
                    <input id="sede-longitud" type="text" readonly [value]="coords.longitud"
                      class="w-32 bg-zinc-900/60 border border-zinc-700/60 rounded-xl py-2 px-3 text-zinc-300 text-sm cursor-default focus:outline-none">
                  </div>
                </div>
              }

              @if (estadoUbicacion() === 'denegada') {
                <p role="alert" class="text-[11px] text-red-400 pl-1">{{ MENSAJE_PERMISO }}</p>
              } @else if (!coordenadas()) {
                <p class="text-[11px] text-zinc-400 pl-1">
                  Necesitamos las coordenadas para ubicar la sede: la provincia y el municipio se deducen de ellas.
                </p>
              }
            </section>

            <!-- Sección 3: Logo -->
            <section class="space-y-4 rounded-2xl border border-white/10 bg-zinc-900/40 p-5">
              <header class="flex items-center gap-2">
                <i class="pi pi-image text-amber-400"></i>
                <h2 class="text-sm font-bold text-white uppercase tracking-wider">Logo del negocio (opcional)</h2>
              </header>

              <div class="flex items-center gap-4 flex-wrap">
                @if (previsualizacion() || logoActual()) {
                  <img [src]="previsualizacion() || logoActual() || ''" alt="Vista previa del logo"
                    class="w-20 h-20 rounded-2xl object-cover border border-white/10 bg-zinc-900" />
                } @else {
                  <div class="w-20 h-20 rounded-2xl border border-dashed border-zinc-700 bg-zinc-900/60 flex items-center justify-center text-zinc-400">
                    <i class="pi pi-image text-2xl"></i>
                  </div>
                }
                <div class="space-y-2">
                  <label class="px-4 py-2.5 rounded-xl text-xs font-bold text-zinc-300 bg-zinc-800 hover:bg-zinc-700 cursor-pointer transition-colors flex items-center gap-2 inline-flex">
                    <i class="pi pi-camera"></i>
                    {{ archivoSeleccionado() ? 'Cambiar imagen' : 'Elegir imagen' }}
                    <input type="file" accept="image/jpeg,image/png,image/webp" class="hidden" (change)="elegirArchivo($event)" />
                  </label>
                  @if (archivoSeleccionado()) {
                    <button
                      type="button"
                      (click)="quitarArchivo()"
                      class="btn-icono rounded-lg px-2.5 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white"
                      aria-label="Quitar logo seleccionado"
                      title="Quitar logo"
                    >
                      <i class="pi pi-times" aria-hidden="true"></i>
                      <span class="btn-icono__texto">Quitar</span>
                    </button>
                  }
                </div>
              </div>
              @if (errorLogo()) {
                <p class="text-[11px] text-red-400 pl-1">{{ errorLogo() }}</p>
              }
              <p class="text-[11px] text-zinc-400 pl-1">JPG, PNG o WEBP, máximo 2 MB. Se sube después de crear la sede.</p>
            </section>

            <!-- Sección 4: Administrador (solo plataforma) -->
            @if (esAdminPlataforma()) {
              <section class="space-y-4 rounded-2xl border border-white/10 bg-zinc-900/40 p-5">
                <header class="flex items-center gap-2">
                  <i class="pi pi-user-edit text-amber-400"></i>
                  <h2 class="text-sm font-bold text-white uppercase tracking-wider">Administrador de la sede (opcional)</h2>
                </header>
                <select formControlName="adminBarberiaId" (change)="onAdminSelectChange($event)"
                  class="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl py-3 px-4 text-white focus:outline-none focus:border-amber-500/50 focus:ring-1 focus:ring-amber-500/50 transition-all shadow-inner">
                  <option value="">Selecciona un administrador</option>
                  <option value="__vinculados__">Vinculados</option>
                  @for (admin of adminsVisibles(); track admin.id) {
                    <option [value]="admin.id">{{ etiquetaAdmin(admin) }}</option>
                  }
                </select>
                <button
                  type="button"
                  (click)="mostrarTodosAdmins()"
                  class="btn-icono rounded-lg px-2.5 py-1 text-[11px] text-amber-400 hover:bg-amber-500/10 hover:text-amber-300"
                  aria-label="Mostrar administradores vinculados"
                  title="Mostrar vinculados"
                >
                  <i class="pi pi-users" aria-hidden="true"></i>
                  <span class="btn-icono__texto">Mostrar vinculados</span>
                </button>
                @if (form.get('adminBarberiaId')?.touched && form.get('adminBarberiaId')?.invalid) {
                  <p class="text-[11px] text-red-400 pl-1">Elige el administrador de la sede.</p>
                }
              </section>
            }

            @if (tenantService.error()) {
              <div class="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl p-4 flex items-center">
                <i class="pi pi-exclamation-triangle mr-3 text-lg"></i> {{ tenantService.error() }}
              </div>
            }

            <div class="pt-2 flex flex-col-reverse sm:flex-row gap-4 transform translate-z-24">
              <a routerLink="/barberias" class="flex-1 px-6 py-4 rounded-xl font-bold text-sm text-zinc-300 card card-hover text-center hover:text-white hover:bg-zinc-800 transition-colors">
                Cancelar
              </a>
              <button type="submit" [disabled]="form.invalid || isSubmitting() || !coordenadas()"
                class="flex-[2] px-6 py-4 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-[0_10px_30px_rgba(212,175,55,0.3)] hover:shadow-[0_15px_40px_rgba(212,175,55,0.5)] disabled:opacity-50 disabled:cursor-not-allowed hover:-translate-y-1 transition-all flex items-center justify-center gap-2">
                @if (isSubmitting()) {
                  <i class="pi pi-spin pi-spinner text-lg"></i> Guardando...
                } @else if (!coordenadas()) {
                  <i class="pi pi-map-marker text-lg"></i> Confirma tu ubicación primero
                } @else {
                  <i class="pi pi-check text-lg"></i> Crear Barbería
                }
              </button>
            </div>

          </form>

          @if (confirmacionVinculadoVisible()) {
            <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
              <div class="card rounded-2xl p-6 max-w-md w-full mx-4 border border-amber-500/30">
                <h3 class="text-lg font-bold text-white mb-2">Administrador ya vinculado</h3>
                <p class="text-sm text-zinc-300 mb-4">
                  Este administrador ya está vinculado a otra sede. Si continúas, también administrará la nueva sede. ¿Confirmas?
                </p>
                <div class="flex gap-3 justify-end">
                  <button type="button" (click)="cancelarConfirmacion()"
                    class="px-4 py-2 rounded-xl text-sm text-zinc-300 hover:text-white">Cancelar</button>
                  <button type="button" (click)="confirmarVinculado()"
                    class="px-4 py-2 rounded-xl text-sm text-zinc-950 gold-gradient-bg font-bold">Confirmar</button>
                </div>
              </div>
            </div>
          }
        </div>
      </div>
    </div>
  `
})
export class CrearBarberiaComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  protected readonly tenantService = inject(TenantService);
  private readonly usuariosService = inject(UsuariosService);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);

  /** Solo el ADMINISTRADOR global puede elegir otro administrador para la sede. */
  protected readonly esAdminPlataforma = computed(() =>
    (this.authService.authState().user?.roles ?? []).includes('ADMINISTRADOR'),
  );

  isSubmitting = signal(false);

  /** Admins de barbería disponibles para asignar a la sede nueva. */
  readonly adminsBarberia = signal<AdminBarberiaOpcion[]>([]);
  /** Muestra también los admins ya vinculados a otra sede. */
  readonly mostrarVinculados = signal(false);
  /** Modal de confirmación al elegir un admin ya vinculado. */
  readonly confirmacionVinculadoVisible = signal(false);
  private adminPendienteConfirmacion: string | null = null;

  /** Estado de la petición de ubicación; la plantilla cambia con él. */
  readonly estadoUbicacion = signal<EstadoUbicacion>('inactiva');

  /** Coordenadas confirmadas; `null` mientras no haya ubicación. */
  readonly coordenadas = signal<{ latitud: number; longitud: number } | null>(null);

  /** Texto literal que pide la fase cuando el navegador niega el permiso. */
  protected readonly MENSAJE_PERMISO =
    'Necesitamos tu ubicación para registrar la sede. Activa los permisos de ubicación en tu navegador.';

  /** Logo opcional de la sede. */
  readonly archivoSeleccionado = signal<File | null>(null);
  readonly previsualizacion = signal<string | null>(null);
  readonly logoActual = signal<string | null>(null);
  readonly errorLogo = signal<string | null>(null);

  form: FormGroup = this.fb.group({
    nombre: ['', [Validators.required, Validators.minLength(3)]],
    telefono: ['', [Validators.required, Validators.pattern(/^\d{10}$/)]],
    ubicacion: ['', [Validators.required]],
    adminBarberiaId: [''],
    descripcion: [''],
    provincia: [''],
    municipio: [{ value: '', disabled: true }],
  });

  /** Catálogo público (`GET /divisiones/DO`), ordenado por el backend. */
  readonly provincias = signal<ProvinciaCatalogo[]>([]);
  readonly municipios = signal<MunicipioCatalogo[]>([]);

  /** Provincia deducida que el catálogo aún no tiene (se ofrece igual). */
  readonly provinciasExtra = signal<string[]>([]);

  ngOnInit(): void {
    this.tenantService.cargarDivisiones('DO').subscribe((catalogo) => {
      this.provincias.set(catalogo.provincias);
    });
    if (this.esAdminPlataforma()) {
      this.usuariosService.listarAdminsBarberia().subscribe({
        next: (admins) => this.adminsBarberia.set(admins ?? []),
        error: () => this.adminsBarberia.set([]),
      });
    }
  }

  onProvinciaChange(): void {
    const nombre = this.form.get('provincia')?.value as string | undefined;
    const provincia = this.provincias().find((p) => p.nombre === nombre);
    this.municipios.set(provincia?.municipios ?? []);
    this.actualizarEstadoMunicipio();
    this.form.get('municipio')?.setValue('', { emitEvent: false });
  }

  private actualizarEstadoMunicipio(): void {
    const municipio = this.form.get('municipio');
    if (!municipio) return;
    if (this.municipios().length > 0) {
      municipio.enable({ emitEvent: false });
    } else {
      municipio.disable({ emitEvent: false });
    }
  }

  private confirmarUbicacion(latitud: number, longitud: number): void {
    this.tenantService.resolverUbicacion(latitud, longitud).subscribe({
      next: (deducida) => {
        if (deducida) this.aplicarDivisiones(deducida);
      },
      error: () => undefined,
    });
  }

  private aplicarDivisiones(deducida: UbicacionDeducida): void {
    const provincia = deducida.divisionNivel1 ?? '';
    const municipio = deducida.divisionNivel2 ?? '';

    const direccionPrecisa =
      deducida.direccionCompleta?.trim() ||
      [deducida.divisionNivel2, deducida.divisionNivel1, deducida.paisCodigo]
        .filter(Boolean)
        .join(', ');
    if (direccionPrecisa) {
      this.form.get('ubicacion')?.setValue(direccionPrecisa, { emitEvent: false });
    }

    const enCatalogo = this.provincias().find((p) => p.nombre === provincia);
    this.provinciasExtra.set(provincia && !enCatalogo ? [provincia] : []);

    const municipios = [...(enCatalogo?.municipios ?? [])];
    if (municipio && !municipios.some((m) => m.nombre === municipio)) {
      municipios.unshift({ id: `deducido:${municipio}`, nombre: municipio });
    }
    this.municipios.set(municipios);
    this.actualizarEstadoMunicipio();

    this.form.patchValue({ provincia, municipio }, { emitEvent: false });
  }

  campoInvalido(nombre: string): boolean {
    const control = this.form.get(nombre);
    return !!control && control.invalid && (control.dirty || control.touched);
  }

  onTelefonoInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const limpio = input.value.replace(/\D/g, '').slice(0, 10);
    if (input.value !== limpio) {
      input.value = limpio;
      this.form.get('telefono')?.setValue(limpio, { emitEvent: false });
    }
  }

  adminsVisibles(): AdminBarberiaOpcion[] {
    const todos = this.adminsBarberia();
    if (this.mostrarVinculados()) return todos;
    return todos.filter((a) => !a.vinculado);
  }

  etiquetaAdmin(admin: AdminBarberiaOpcion): string {
    if (admin.vinculado && admin.barberias.length) {
      const sedes = admin.barberias.map((b) => b.nombre).join(', ');
      return `${admin.nombreCompleto} (vinculado a ${sedes})`;
    }
    return admin.nombreCompleto;
  }

  mostrarTodosAdmins(): void {
    this.mostrarVinculados.set(true);
  }

  onAdminSelectChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (value === '__vinculados__') {
      this.mostrarVinculados.set(true);
      this.form.get('adminBarberiaId')?.setValue('', { emitEvent: false });
    }
  }

  usarMiUbicacion(): void {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      this.estadoUbicacion.set('denegada');
      return;
    }

    this.estadoUbicacion.set('obteniendo');

    navigator.geolocation.getCurrentPosition(
      (posicion) => {
        const latitud = Number(posicion.coords.latitude.toFixed(7));
        const longitud = Number(posicion.coords.longitude.toFixed(7));
        this.coordenadas.set({ latitud, longitud });
        this.estadoUbicacion.set('lista');
        this.confirmarUbicacion(latitud, longitud);
      },
      () => {
        this.coordenadas.set(null);
        this.estadoUbicacion.set('denegada');
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
    );
  }

  elegirArchivo(evento: Event): void {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0] ?? null;
    this.errorLogo.set(null);

    if (!archivo) {
      this.quitarArchivo();
      return;
    }

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(archivo.type)) {
      this.errorLogo.set('La imagen debe ser JPG, PNG o WEBP.');
      entrada.value = '';
      return;
    }

    if (archivo.size > 2 * 1024 * 1024) {
      this.errorLogo.set('La imagen no puede superar los 2 MB.');
      entrada.value = '';
      return;
    }

    this.archivoSeleccionado.set(archivo);
    this.previsualizacion.set(URL.createObjectURL(archivo));
  }

  quitarArchivo(): void {
    const previa = this.previsualizacion();
    if (previa) URL.revokeObjectURL(previa);
    this.archivoSeleccionado.set(null);
    this.previsualizacion.set(null);
    this.errorLogo.set(null);
  }

  onSubmit(): void {
    const coords = this.coordenadas();
    if (this.form.invalid || !coords) {
      this.form.markAllAsTouched();
      return;
    }

    const adminId = this.form.get('adminBarberiaId')?.value as string;
    const admin = this.adminsBarberia().find((a) => a.id === adminId);
    if (admin && admin.vinculado && !this.confirmacionVinculadoVisible()) {
      this.adminPendienteConfirmacion = adminId;
      this.confirmacionVinculadoVisible.set(true);
      return;
    }

    this.ejecutarCreacion();
  }

  private ejecutarCreacion(): void {
    const coords = this.coordenadas();
    if (this.form.invalid || !coords) {
      this.form.markAllAsTouched();
      return;
    }

    const { nombre, telefono, ubicacion, descripcion, adminBarberiaId } = this.form.value;

    this.isSubmitting.set(true);
    this.tenantService
      .crearBarberia({
        nombre,
        telefono,
        ubicacion,
        descripcion,
        adminBarberiaId: adminBarberiaId || undefined,
        latitud: coords.latitud,
        longitud: coords.longitud,
      })
      .subscribe({
        next: (nuevaBarberia: any) => {
          const id = nuevaBarberia?.id || nuevaBarberia?.data?.id;
          const archivo = this.archivoSeleccionado();
          // Solo se sube el logo si hay archivo y el usuario podrá ser admin de la sede.
          if (archivo && id && !this.esAdminPlataforma()) {
            this.tenantService.subirLogoBarberia(id, archivo).subscribe({
              next: () => {
                this.isSubmitting.set(false);
                this.router.navigate(['/barberias']);
              },
              error: () => {
                this.isSubmitting.set(false);
                this.router.navigate(['/barberias']);
              },
            });
            return;
          }
          this.isSubmitting.set(false);
          this.router.navigate(['/barberias']);
        },
        error: () => {
          this.isSubmitting.set(false);
        },
      });
  }

  confirmarVinculado(): void {
    this.confirmacionVinculadoVisible.set(false);
    this.ejecutarCreacion();
  }

  cancelarConfirmacion(): void {
    this.confirmacionVinculadoVisible.set(false);
    this.adminPendienteConfirmacion = null;
  }
}
