import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule, CurrencyPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AuthService } from '../../../auth/auth.service.js';
import { ServiciosService } from '../../../core/services/servicios.service.js';
import { esCuentaDualAdminBarbero } from '../../../core/utils/rol.js';
import {
  CatalogoHibridoService,
  CategoriaServicio,
  ServicioBarbero,
} from '../../../core/services/catalogo-hibrido.service.js';
import { TenantService } from '../../../core/services/tenant.service.js';
import { ModalShellComponent } from '../../../shared/ui/modal-shell/modal-shell.component.js';

/**
 * V3 · Mis Servicios (panel del BARBERO).
 *
 * El barbero publica DENTRO de las categorías que definió la sede: su nombre, su
 * precio y su duración son suyos, pero la taxonomía no. El `barberoId` lo pone
 * el JWT en el backend, así que esta pantalla nunca lo envía.
 *
 * `activo: false` retira el servicio del catálogo sin borrarlo (§9); el barbero
 * puede reactivarlo cuando quiera y las citas ya confirmadas no se ven afectadas
 * porque guardan su propio snapshot histórico.
 */
@Component({
  selector: 'app-barbero-servicios',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, CurrencyPipe, ModalShellComponent, RouterLink],
  template: `
    <div class="space-y-8 pb-12 max-w-6xl mx-auto">
      <!-- Cabecera -->
      <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div class="space-y-1">
          <h2 class="text-3xl sm:text-4xl font-display font-bold text-white tracking-tight">
            Mis <span class="gold-gradient-text">Servicios</span>
          </h2>
          @if (esCuentaDual()) {
            <p class="text-sm text-zinc-400">
              Reutilizas los servicios y combos que ya declaraste en Administrar sede para {{ tenantService.nombreBarberiaActiva() }} con su mismo precio y duración.
            </p>
          } @else {
            <p class="text-sm text-zinc-400">
              Pide lo que ofreces en {{ tenantService.nombreBarberiaActiva() }} con tu propio precio y
              duración; la sede lo aprueba y entonces aparece en el catálogo.
            </p>
          }
        </div>

        @if (esCuentaDual()) {
          <a
            routerLink="/admin/servicios"
            class="btn-icono rounded-xl border border-amber-500/40 bg-amber-500/10 px-5 py-2.5 text-sm font-bold text-amber-200 transition-colors hover:bg-amber-500/20"
            aria-label="Gestionar servicios en Administrar sede"
            title="Gestionar en Administrar sede"
          >
            <i class="pi pi-sliders-h" aria-hidden="true"></i>
            <span class="btn-icono__texto">Gestionar en Administrar sede</span>
          </a>
        } @else {
          <button
            type="button"
            (click)="abrirFormulario()"
            [disabled]="categoriasActivas().length === 0"
            class="btn-icono rounded-xl px-5 py-2.5 text-sm font-bold text-zinc-950 gold-gradient-bg shadow-lg transition-transform hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:translate-y-0"
            aria-label="Nuevo servicio"
            title="Nuevo servicio"
          >
            <i class="pi pi-plus" aria-hidden="true"></i>
            <span class="btn-icono__texto">Nuevo Servicio</span>
          </button>
        }
      </div>

      <!-- Sin categorías: el barbero no puede publicar todavía -->
      @if (!esCuentaDual() && !catalogoService.cargandoCategorias() && categoriasActivas().length === 0) {
        <div
          class="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5 flex items-start gap-3"
          role="alert"
        >
          <i class="pi pi-info-circle text-amber-400 mt-0.5"></i>
          <div class="text-sm text-amber-200">
            <p class="font-semibold">La sede todavía no tiene categorías activas.</p>
            <p class="text-amber-200/80 text-xs mt-1">
              Pide al administrador de la sede que cree una categoría (por ejemplo «Corte») para que
              puedas publicar tus servicios dentro de ella.
            </p>
          </div>
        </div>
      }

      <!-- Toast de éxito -->
      @if (mensajeExito()) {
        <div
          class="fixed bottom-6 right-6 z-[60] px-4 py-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-sm shadow-2xl flex items-center gap-2"
          role="status"
        >
          <i class="pi pi-check-circle"></i>
          <span>{{ mensajeExito() }}</span>
        </div>
      }

      <!-- Error de negocio o de red -->
      @if (catalogoService.errorMisServicios()) {
        <div
          class="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-2xl p-4 flex items-start gap-2"
          role="alert"
        >
          <i class="pi pi-exclamation-triangle mt-0.5"></i>
          <span class="flex-1">{{ catalogoService.errorMisServicios() }}</span>
          <button
            type="button"
            (click)="recargar()"
            class="btn-icono rounded-lg px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20 hover:text-white"
            aria-label="Reintentar cargar mis servicios"
            title="Reintentar"
          >
            <i class="pi pi-refresh" aria-hidden="true"></i>
            <span class="btn-icono__texto">Reintentar</span>
          </button>
        </div>
      }

      <!-- Cargando -->
      @if (cargando()) {
        <div class="space-y-4" aria-busy="true">
          <div class="flex items-center gap-2 text-xs text-zinc-400">
            <i class="pi pi-spin pi-spinner text-amber-400" aria-hidden="true"></i>
            <span>Cargando tus servicios…</span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            @for (tarjeta of [1, 2, 3]; track tarjeta) {
              <div class="card card-hover rounded-2xl p-5 border border-white/5 space-y-3">
                <div class="h-3 w-20 rounded bg-white/5"></div>
                <div class="h-5 w-2/3 rounded bg-white/5"></div>
                <div class="h-3 w-1/2 rounded bg-white/5"></div>
              </div>
            }
          </div>
        </div>
      } @else if (esCuentaDual() ? serviciosSede().length === 0 : catalogoService.misServicios().length === 0) {
        <!-- Estado vacío -->
        <div class="card rounded-3xl border border-white/5 py-14 px-6 text-center space-y-4">
          <div
            class="w-16 h-16 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-2xl text-amber-400"
          >
            <i class="pi pi-briefcase"></i>
          </div>
          <div class="space-y-1">
            @if (esCuentaDual()) {
              <h3 class="text-lg font-bold text-white">Aún no hay servicios en Administrar sede</h3>
              <p class="text-sm text-zinc-400 max-w-md mx-auto">
                Decláralos una sola vez en Administrar sede y aparecerán aquí automáticamente con su
                precio y duración, sin volver a crearlos.
              </p>
            } @else {
              <h3 class="text-lg font-bold text-white">Aún no publicaste servicios</h3>
              <p class="text-sm text-zinc-400 max-w-md mx-auto">
                Crea tu primer servicio para que los clientes lo vean en el catálogo de la sede, con tu
                precio y tu duración.
              </p>
            }
          </div>
          @if (esCuentaDual()) {
            <a
              routerLink="/admin/servicios"
              class="btn-icono rounded-xl border border-amber-500/40 bg-amber-500/10 px-6 py-3 text-sm font-bold text-amber-200 transition-colors hover:bg-amber-500/20"
              aria-label="Ir a Administrar sede"
              title="Ir a Administrar sede"
            >
              <i class="pi pi-sliders-h" aria-hidden="true"></i>
              <span class="btn-icono__texto">Ir a Administrar sede</span>
            </a>
          } @else if (categoriasActivas().length > 0) {
            <button
              type="button"
              (click)="abrirFormulario()"
              class="btn-icono rounded-xl px-6 py-3 text-sm font-bold text-zinc-950 gold-gradient-bg shadow-lg transition-all hover:brightness-110"
              aria-label="Pedir mi primer servicio"
              title="Pedir mi primer servicio"
            >
              <i class="pi pi-plus" aria-hidden="true"></i>
              <span class="btn-icono__texto">Pedir mi primer servicio</span>
            </button>
          }
        </div>
      } @else if (esCuentaDual()) {
        <!-- Cuenta dual: mismos servicios y combos declarados en Administrar sede -->
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          @for (servicio of serviciosSede(); track servicio.id) {
            <div
              class="card card-hover rounded-2xl p-5 flex flex-col gap-3 border border-amber-500/20"
              [class.opacity-60]="servicio.estado === 'INACTIVO'"
            >
              <div class="flex items-start gap-3">
                <div class="shrink-0">
                  @if (servicio.imagenUrl) {
                    <img
                      [src]="servicio.imagenUrl"
                      [alt]="'Foto de ' + servicio.nombre"
                      class="w-14 h-14 rounded-xl object-cover border border-white/10"
                      loading="lazy"
                    />
                  } @else {
                    <div class="w-14 h-14 rounded-xl bg-gradient-to-br from-zinc-800 to-zinc-950 border border-amber-500/20 flex items-center justify-center text-amber-400/70 shrink-0">
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="w-6 h-6"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>
                    </div>
                  }
                </div>
                <div class="min-w-0 flex-1">
                  <span
                    class="text-[10px] uppercase tracking-wider font-bold text-amber-400/90 flex items-center gap-1"
                  >
                    <i class="pi pi-tag text-[9px]"></i>
                    {{ servicio.categoria?.nombre || (servicio.esCombo ? 'Combo de la sede' : 'Servicio de la sede') }}
                  </span>
                  <h3 class="text-white font-bold leading-tight mt-1 truncate" [title]="servicio.nombre">
                    {{ servicio.nombre }}
                  </h3>
                </div>
                <div class="text-right shrink-0">
                  <p class="text-lg font-bold text-amber-400 tabular-nums">
                    {{ servicio.precio | currency: 'USD' : 'symbol' : '1.0-2' }}
                  </p>
                  <p class="text-[11px] text-zinc-400">
                    <i class="pi pi-clock text-[9px] mr-1"></i>{{ servicio.duracionMinutos }} min
                  </p>
                </div>
              </div>

              @if (servicio.esCombo) {
                <span class="inline-flex w-fit items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-300">
                  <i class="pi pi-star text-[9px]"></i> Combo
                </span>
              }


              @if (servicio.descripcion) {
                <p class="text-xs text-zinc-400 leading-relaxed line-clamp-2" [title]="servicio.descripcion">
                  {{ servicio.descripcion }}
                </p>
              }

              <div class="flex items-center justify-between pt-3 mt-auto border-t border-white/5">
                <span
                  class="text-xs font-semibold"
                  [ngClass]="servicio.estado === 'INACTIVO' ? 'text-zinc-400' : 'text-emerald-300'"
                >
                  <i class="pi pi-check-circle mr-1 text-[10px]"></i>
                  {{ servicio.estado === 'INACTIVO' ? 'Inactivo' : 'Activo' }}
                </span>
                <a
                  routerLink="/admin/servicios"
                  class="px-3 py-1.5 rounded-lg text-xs font-bold text-amber-200 bg-amber-500/10 border border-amber-500/30 hover:bg-amber-500/20 transition-colors flex items-center gap-1.5"
                >
                  <i class="pi pi-pencil"></i> Editar en sede
                </a>
              </div>
            </div>
          }
        </div>
      } @else {
        <!-- Tarjetas -->
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          @for (servicio of catalogoService.misServicios(); track servicio.id) {
            <div
              class="card card-hover rounded-2xl p-5 flex flex-col gap-3 border border-white/5"
              [class.opacity-60]="!servicio.activo"
            >
              <div class="flex items-start gap-3">
                <div class="shrink-0">
                  @if (servicio.imagenUrl) {
                    <img
                      [src]="servicio.imagenUrl"
                      [alt]="'Foto de ' + servicio.nombrePersonalizado"
                      class="w-14 h-14 rounded-xl object-cover border border-white/10"
                      loading="lazy"
                    />
                  } @else {
                    <div class="w-14 h-14 rounded-xl bg-gradient-to-br from-zinc-800 to-zinc-950 border border-amber-500/20 flex items-center justify-center text-amber-400/70 shrink-0">
                      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="w-6 h-6"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>
                    </div>
                  }
                </div>
                <div class="min-w-0 flex-1">
                  <span
                    class="text-[10px] uppercase tracking-wider font-bold text-amber-400/90 flex items-center gap-1"
                  >
                    <i class="pi pi-tag text-[9px]"></i>
                    {{ servicio.categoria?.nombre || 'Sin categoría' }}
                  </span>
                  <h3 class="text-white font-bold leading-tight mt-1 truncate" [title]="servicio.nombrePersonalizado">
                    {{ servicio.nombrePersonalizado }}
                  </h3>
                </div>
                <div class="text-right shrink-0">
                  <p class="text-lg font-bold text-amber-400 tabular-nums">
                    {{ servicio.precio | currency: 'USD' : 'symbol' : '1.0-2' }}
                  </p>
                  <p class="text-[11px] text-zinc-400">
                    <i class="pi pi-clock text-[9px] mr-1"></i>{{ servicio.duracionMinutos }} min
                  </p>
                </div>
              </div>


              @if (servicio.descripcion) {
                <p class="text-xs text-zinc-400 leading-relaxed line-clamp-2" [title]="servicio.descripcion">
                  {{ servicio.descripcion }}
                </p>
              }

              <div class="flex items-center justify-between pt-3 mt-auto border-t border-white/5">
                <!-- Interruptor de disponibilidad -->
                <button
                  (click)="alternarActivo(servicio)"
                  [disabled]="procesandoId() === servicio.id"
                  class="flex items-center gap-2 text-xs font-semibold transition-colors disabled:opacity-50"
                  [ngClass]="servicio.activo ? 'text-amber-300' : 'text-zinc-400'"
                  [attr.aria-pressed]="servicio.activo"
                  [title]="servicio.activo ? 'Visible en el catálogo' : 'Oculto para los clientes'"
                >
                  <span
                    class="relative inline-flex h-5 w-9 items-center rounded-full transition-colors"
                    [ngClass]="servicio.activo ? 'bg-amber-500' : 'bg-zinc-700'"
                  >
                    <span
                      class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform"
                      [ngClass]="servicio.activo ? 'translate-x-[18px]' : 'translate-x-[2px]'"
                    ></span>
                  </span>
                  @if (procesandoId() === servicio.id) {
                    <i class="pi pi-spin pi-spinner"></i>
                  }
                  {{ servicio.activo ? 'Activo' : 'Inactivo' }}
                </button>

                <button
                  type="button"
                  (click)="abrirFormulario(servicio)"
                  class="btn-icono rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-bold text-zinc-300 transition-colors hover:bg-zinc-700 hover:text-white"
                  [attr.aria-label]="'Editar ' + servicio.nombrePersonalizado"
                  [title]="'Editar ' + servicio.nombrePersonalizado"
                >
                  <i class="pi pi-pencil" aria-hidden="true"></i>
                  <span class="btn-icono__texto">Editar</span>
                </button>
              </div>
            </div>
          }
        </div>
      }

      <!-- Modal -->
      <app-modal-shell
        [visible]="modalAbierto()"
        [titulo]="editandoId() ? 'Editar servicio' : 'Nuevo servicio'"
        subtitulo="Este es tu servicio: tú decides el nombre, el precio y cuánto dura."
        icono="pi pi-sparkles"
        ancho="lg"
        [cerrarBloqueado]="catalogoService.guardandoServicio()"
        (cerrar)="cerrarFormulario()">
              <form [formGroup]="form" (ngSubmit)="guardar()" class="space-y-4">
                <div>
                  <label class="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                    Categoría
                  </label>
                  <select
                    formControlName="categoriaId"
                    class="w-full bg-zinc-900 text-white border border-zinc-700 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-amber-500/60 transition-colors"
                  >
                    <option value="" disabled>Selecciona una categoría</option>
                    @for (categoria of categoriasParaFormulario(); track categoria.id) {
                      <option [value]="categoria.id">
                        {{ categoria.nombre }}{{ categoria.activa ? '' : ' (inactiva)' }}
                      </option>
                    }
                  </select>
                  @if (form.get('categoriaId')?.invalid && form.get('categoriaId')?.touched) {
                    <p class="text-[11px] text-rose-400 mt-1">Elige una categoría.</p>
                  }
                </div>

                <div>
                  <label class="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                    Nombre del servicio
                  </label>
                  <input
                    type="text"
                    formControlName="nombre"
                    placeholder="Ej. Corte degradado"
                    class="w-full bg-zinc-900 text-white border border-zinc-700 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-amber-500/60 transition-colors"
                  />
                  @if (form.get('nombre')?.invalid && form.get('nombre')?.touched) {
                    <p class="text-[11px] text-rose-400 mt-1">
                      El nombre debe tener entre 2 y 100 caracteres.
                    </p>
                  }
                </div>

                <!-- T-25 · descripción: opcional, 500 caracteres como en el backend -->
                <div>
                  <label class="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                    Descripción (opcional)
                  </label>
                  <textarea
                    formControlName="descripcion"
                    rows="3"
                    maxlength="500"
                    placeholder="Qué incluye el servicio"
                    class="w-full bg-zinc-900 text-white border border-zinc-700 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-amber-500/60 transition-colors"
                  ></textarea>
                  <p class="text-[11px] text-zinc-400 mt-1">
                    {{ (form.value.descripcion ?? '').length }}/500
                  </p>
                </div>

                <!-- T-25 · foto: JPG, PNG o WEBP de hasta 2 MB (lo valida el backend) -->
                <div>
                  <label class="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                    Foto del servicio (opcional)
                  </label>
                  <div class="flex items-center gap-3">
                    @if (previsualizacion() || fotoActual()) {
                      <img
                        [src]="previsualizacion() || fotoActual() || ''"
                        alt="Vista previa de la foto"
                        class="w-16 h-16 rounded-xl object-cover border border-white/10"
                      />
                    }
                    <label
                      class="px-4 py-2.5 rounded-xl text-xs font-bold text-zinc-300 bg-zinc-800 hover:bg-zinc-700 cursor-pointer transition-colors flex items-center gap-2"
                    >
                      <i class="pi pi-camera"></i>
                      {{ fotoActual() ? 'Cambiar foto' : 'Elegir foto' }}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        class="hidden"
                        (change)="elegirArchivo($event)"
                      />
                    </label>
                    @if (archivoSeleccionado()) {
                      <button
                        type="button"
                        (click)="quitarArchivo()"
                        class="btn-icono rounded-lg px-2.5 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white"
                        aria-label="Quitar foto seleccionada"
                        title="Quitar foto"
                      >
                        <i class="pi pi-times" aria-hidden="true"></i>
                        <span class="btn-icono__texto">Quitar</span>
                      </button>
                    }
                  </div>
                  @if (errorFoto()) {
                    <p class="text-[11px] text-rose-400 mt-1">{{ errorFoto() }}</p>
                  }
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label class="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                      Precio (USD)
                    </label>
                    <input
                      type="number"
                      formControlName="precio"
                      min="0"
                      step="0.01"
                      placeholder="0.00"
                      class="w-full bg-zinc-900 text-white border border-zinc-700 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-amber-500/60 transition-colors"
                    />
                    @if (form.get('precio')?.invalid && form.get('precio')?.touched) {
                      <p class="text-[11px] text-rose-400 mt-1">Indica un precio válido (0 o más).</p>
                    }
                  </div>

                  <div>
                    <label class="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                      Duración (minutos)
                    </label>
                    <input
                      type="number"
                      formControlName="duracionMinutos"
                      min="5"
                      max="480"
                      step="5"
                      class="w-full bg-zinc-900 text-white border border-zinc-700 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-amber-500/60 transition-colors"
                    />
                    @if (form.get('duracionMinutos')?.invalid && form.get('duracionMinutos')?.touched) {
                      <p class="text-[11px] text-rose-400 mt-1">Entre 5 y 480 minutos.</p>
                    }
                  </div>
                </div>

                <div modal-footer class="flex gap-3 pt-4 border-t border-white/5">
                  <button
                    type="button"
                    (click)="cerrarFormulario()"
                    class="flex-1 py-3 rounded-xl font-medium text-sm text-zinc-300 bg-white/5 hover:bg-white/10 transition-colors"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    [disabled]="form.invalid || catalogoService.guardandoServicio()"
                    class="flex-1 py-3 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    @if (catalogoService.guardandoServicio()) {
                      <i class="pi pi-spin pi-spinner"></i> Guardando...
                    } @else {
                      <i class="pi pi-save"></i>
                      {{ editandoId() ? 'Guardar Cambios' : 'Enviar Solicitud' }}
                    }
                  </button>
                </div>
              </form>
      </app-modal-shell>
    </div>
  `,
})
export class BarberoServiciosComponent implements OnInit {
  protected readonly catalogoService = inject(CatalogoHibridoService);
  protected readonly tenantService = inject(TenantService);
  protected readonly serviciosService = inject(ServiciosService);
  private readonly auth = inject(AuthService);
  private readonly fb = inject(FormBuilder);

  /** ADMIN_BARBERIA + BARBERO: reutiliza el catálogo ya declarado en la sede. */
  readonly esCuentaDual = computed(() =>
    esCuentaDualAdminBarbero(this.auth.authState().user?.roles),
  );
  readonly serviciosSede = computed(() => this.serviciosService.servicios());

  readonly modalAbierto = signal(false);
  readonly editandoId = signal<string | null>(null);
  readonly procesandoId = signal<string | null>(null);
  readonly mensajeExito = signal<string | null>(null);
  /** Categoría actual del servicio en edición, aunque esté inactiva. */
  private readonly categoriaEnEdicion = signal<CategoriaServicio | null>(null);

  readonly cargando = computed(() =>
    this.esCuentaDual()
      ? this.serviciosService.isLoading()
      : this.catalogoService.cargandoMisServicios() || this.catalogoService.cargandoCategorias(),
  );

  readonly categoriasActivas = computed(() =>
    this.catalogoService.categorias().filter((categoria) => categoria.activa),
  );

  /**
   * En el formulario se ofrecen las categorías activas y, si se está editando un
   * servicio cuya categoría fue desactivada después, también esa: quitarla del
   * selector obligaría a mover el servicio de categoría solo para poder guardar
   * un cambio de precio.
   */
  readonly categoriasParaFormulario = computed(() => {
    const activas = this.categoriasActivas();
    const actual = this.categoriaEnEdicion();
    if (!actual || actual.activa) return activas;
    return [actual, ...activas];
  });

  readonly form = this.fb.group({
    categoriaId: ['', [Validators.required]],
    nombre: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    descripcion: ['', [Validators.maxLength(500)]],
    precio: [0, [Validators.required, Validators.min(0)]],
    duracionMinutos: [30, [Validators.required, Validators.min(5), Validators.max(480)]],
  });

  /** T-25 · la foto viaja aparte del JSON: se sube después de guardar el resto. */
  readonly archivoSeleccionado = signal<File | null>(null);
  readonly previsualizacion = signal<string | null>(null);
  /** Foto que ya tenía el servicio, para pintarla mientras se edita. */
  readonly fotoActual = signal<string | null>(null);
  readonly errorFoto = signal<string | null>(null);

  ngOnInit(): void {
    this.recargar();
  }

  recargar(): void {
    if (this.esCuentaDual()) {
      // Servicios + combos de la sede en una sola petición lógica.
      this.serviciosService.cargarServicios(true).subscribe();
      return;
    }
    this.catalogoService.cargarCategorias().subscribe();
    this.catalogoService.cargarMisServicios().subscribe();
  }

  abrirFormulario(servicio?: ServicioBarbero): void {
    if (this.esCuentaDual()) return;
    if (servicio) {
      this.editandoId.set(servicio.id);
      const categoria =
        this.catalogoService
          .categorias()
          .find((c) => c.id === servicio.categoriaId) ?? null;
      this.categoriaEnEdicion.set(categoria);
      this.fotoActual.set(servicio.imagenUrl ?? null);
      this.form.setValue({
        categoriaId: servicio.categoriaId,
        nombre: servicio.nombrePersonalizado,
        descripcion: servicio.descripcion ?? '',
        precio: servicio.precio,
        duracionMinutos: servicio.duracionMinutos,
      });
    } else {
      this.editandoId.set(null);
      this.categoriaEnEdicion.set(null);
      const primera = this.categoriasActivas()[0];
      this.fotoActual.set(null);
      this.form.reset({
        categoriaId: primera?.id ?? '',
        nombre: '',
        descripcion: '',
        precio: 0,
        duracionMinutos: 30,
      });
    }

    this.modalAbierto.set(true);
  }

  cerrarFormulario(): void {
    this.modalAbierto.set(false);
    this.editandoId.set(null);
    this.categoriaEnEdicion.set(null);
    this.quitarArchivo();
    this.fotoActual.set(null);
    this.form.reset({
      categoriaId: '',
      nombre: '',
      descripcion: '',
      precio: 0,
      duracionMinutos: 30,
    });
  }

  guardar(): void {
    if (this.form.invalid || this.catalogoService.guardandoServicio()) {
      this.form.markAllAsTouched();
      return;
    }

    const nombre = (this.form.value.nombre ?? '').trim();
    const categoriaId = this.form.value.categoriaId ?? '';
    const precio = Number(this.form.value.precio ?? 0);
    const duracionMinutos = Number(this.form.value.duracionMinutos ?? 0);
    const id = this.editandoId();

    const descripcion = (this.form.value.descripcion ?? '').trim();

    // El alta ya no publica: crea una solicitud que la sede resuelve. La foto
    // viaja contra la solicitud (T-28), no contra un servicio que aún no existe.
    if (!id) {
      this.catalogoService
        .crearServicio({ nombre, descripcion, precio, duracionMinutos, categoriaId })
        .subscribe({
          next: (solicitud) => {
            const archivo = this.archivoSeleccionado();

            if (!archivo) {
              this.mostrarExito('Solicitud enviada a la sede para su aprobación.');
              this.cerrarFormulario();
              return;
            }

            this.catalogoService.subirImagenSolicitud(solicitud.id, archivo).subscribe({
              next: () => {
                this.mostrarExito('Solicitud enviada con su foto; la sede la revisará.');
                this.cerrarFormulario();
              },
              error: () => {
                // La solicitud ya quedó creada: reintentar el formulario crearía
                // otra (409). El panel muestra el motivo del fallo de la foto.
                this.mostrarExito('Solicitud enviada a la sede para su aprobación.');
                this.cerrarFormulario();
              },
            });
          },
          error: () => undefined,
        });
      return;
    }

    this.catalogoService
      .actualizarServicio(id, {
        nombre,
        descripcion,
        precio,
        duracionMinutos,
        // La categoría solo viaja si cambió: enviar la misma que ya estaba
        // desactivada haría fallar el guardado por una regla que no se tocó.
        categoriaId:
          categoriaId !== this.categoriaEnEdicion()?.id || this.categoriaEnEdicion()?.activa
            ? categoriaId
            : undefined,
      })
      .subscribe({
        next: () => {
          const archivo = this.archivoSeleccionado();

          if (archivo) {
            this.catalogoService.subirImagenServicio(id, archivo).subscribe({
              next: () => {
                this.mostrarExito('Servicio guardado con su foto.');
                this.cerrarFormulario();
              },
              // El servicio ya quedó guardado: se deja el modal abierto para
              // reintentar la foto sin volver a escribir todo.
              error: () => undefined,
            });
            return;
          }

          this.mostrarExito('Servicio actualizado.');
          this.cerrarFormulario();
        },
        error: () => undefined,
      });
  }

  /**
   * T-25 · validación temprana de la foto. El backend vuelve a comprobar tipo y
   * tamaño (400 D40), así que esto solo evita un viaje inútil.
   */
  elegirArchivo(evento: Event): void {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0] ?? null;
    this.errorFoto.set(null);

    if (!archivo) {
      this.quitarArchivo();
      return;
    }

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(archivo.type)) {
      this.errorFoto.set('La foto debe ser JPG, PNG o WEBP.');
      entrada.value = '';
      return;
    }

    if (archivo.size > 2 * 1024 * 1024) {
      this.errorFoto.set('La foto no puede superar los 2 MB.');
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
    this.errorFoto.set(null);
  }

  alternarActivo(servicio: ServicioBarbero): void {
    this.procesandoId.set(servicio.id);
    this.catalogoService.actualizarServicio(servicio.id, { activo: !servicio.activo }).subscribe({
      next: () => {
        this.procesandoId.set(null);
        this.mostrarExito(
          servicio.activo ? 'Servicio oculto del catálogo.' : 'Servicio visible de nuevo.',
        );
      },
      error: () => this.procesandoId.set(null),
    });
  }

  private mostrarExito(mensaje: string): void {
    this.mensajeExito.set(mensaje);
    setTimeout(() => this.mensajeExito.set(null), 4000);
  }
}
