import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule, CurrencyPipe } from '@angular/common';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { Observable } from 'rxjs';
import { ServiciosService, Servicio } from '../../core/services/servicios.service';
import { CatalogoHibridoService } from '../../core/services/catalogo-hibrido.service';
import { TenantService } from '../../core/services/tenant.service';
import { AuthService } from '../../auth/auth.service';
import { esAdminDeSede, rolEfectivo, type RolSesion } from '../../core/utils/rol';
import { ConfirmDialogService } from '../../shared/ui/confirm-dialog/confirm-dialog.service';
import { EmptyStateComponent } from '../../shared/ui/empty-state/empty-state.component';

@Component({
  selector: 'app-admin-servicios',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, CurrencyPipe, EmptyStateComponent],
  template: `
    <div class="w-full max-w-none mx-auto space-y-8 bg-ambient-mesh">

      <!-- Header -->
      <div class="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">

        <div>
          <div class="mb-1 inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-amber-400">
            <i class="pi pi-list text-xs" aria-hidden="true"></i>
            <span>Catálogo de la sede</span>
          </div>
          <h2 class="text-2xl sm:text-3xl font-display font-bold text-white text-balance">Panel de <span class="gold-gradient-text">Servicios</span></h2>
          <p class="text-sm text-zinc-400">
            @if (puedeGestionar()) {
              Gestiona los servicios y combos de {{ tenantService.nombreBarberiaActiva() }}
            } @else {
              Catálogo de {{ tenantService.nombreBarberiaActiva() }} · modo lectura (lo gestiona el personal de la sede)
            }
          </p>
        </div>
        @if (puedeGestionar()) {
          <button
            type="button"
            (click)="openForm()"
            class="btn-icono px-5 py-2.5 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-lg transition-all hover:brightness-110"
            aria-label="Nuevo servicio"
            title="Nuevo servicio"
          >
            <i class="pi pi-plus" aria-hidden="true"></i>
            <span class="btn-icono__texto">Nuevo Servicio</span>
          </button>
        }
      </div>

      <!-- Estado de Carga Global -->
      @if (serviciosService.isLoading() && !showForm()) {
        <div class="card rounded-3xl border border-white/10 p-10 text-center space-y-3" role="status" aria-live="polite">
          <div class="w-14 h-14 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <i class="pi pi-spin pi-spinner text-xl" aria-hidden="true"></i>
          </div>
          <h3 class="text-lg font-bold text-white">Cargando servicios y combos</h3>
          <p class="text-sm text-zinc-400 max-w-md mx-auto">
            Leyendo el catálogo de la sede. Tarda solo un momento.
          </p>
        </div>
      }

      <!-- Filtros y Búsqueda -->
      @if (!showForm()) {
        <div class="card p-4 rounded-2xl border border-white/5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 relative z-10">
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <button (click)="filtroTipo.set('TODOS')"
                    class="px-3.5 py-1.5 rounded-xl font-medium transition-all flex items-center gap-1.5"
                    [ngClass]="filtroTipo() === 'TODOS'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60 border border-transparent'">
              <i class="pi pi-th-large text-[10px]" aria-hidden="true"></i>
              <span>Todos</span>
              <span class="px-1.5 py-0.2 rounded-full text-[10px] bg-zinc-800 text-zinc-300">{{ serviciosService.servicios().length }}</span>
            </button>

            <button (click)="filtroTipo.set('SERVICIOS')"
                    class="px-3.5 py-1.5 rounded-xl font-medium transition-all flex items-center gap-1.5"
                    [ngClass]="filtroTipo() === 'SERVICIOS'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60 border border-transparent'">
              <i class="pi pi-tag text-[10px]"></i>
              <span>Servicios</span>
              <span class="px-1.5 py-0.2 rounded-full text-[10px] bg-zinc-800 text-zinc-300">{{ countServicios() }}</span>
            </button>

            <button (click)="filtroTipo.set('COMBOS')"
                    class="px-3.5 py-1.5 rounded-xl font-medium transition-all flex items-center gap-1.5"
                    [ngClass]="filtroTipo() === 'COMBOS'
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60 border border-transparent'">
              <i class="pi pi-star text-[10px]"></i>
              <span>Combos</span>
              <span class="px-1.5 py-0.2 rounded-full text-[10px] bg-zinc-800 text-zinc-300">{{ countCombos() }}</span>
            </button>
          </div>

          <div class="relative w-full sm:w-72">
            <i class="pi pi-search absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 text-xs"></i>
            <input type="text" [(ngModel)]="busquedaTexto" placeholder="Buscar por nombre o descripción..."
                   class="w-full bg-zinc-950/80 border border-zinc-700/60 rounded-xl pl-8 pr-4 py-1.5 text-xs text-white placeholder-zinc-400 focus:outline-none focus:border-amber-500 transition-colors">
          </div>
        </div>
      }

      <!-- Reglas de negocio del 422: SERVICIO_EN_USO, SERVICIO_EN_COMBO_ACTIVO -->
      @if (!showForm() && serviciosService.error()) {
        <div class="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 flex items-start gap-2 transform translate-z-8" role="alert">
          <i class="pi pi-exclamation-triangle mt-0.5"></i>
          <span>{{ serviciosService.error() }}</span>
        </div>
      }

      <!-- Grid de Servicios -->
      @if (!showForm()) {
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-5 transform-style-3d">
          @for (servicio of serviciosFiltrados(); track servicio.id) {
            <div class="card card-hover rounded-2xl p-4 sm:p-6 relative group transition-colors duration-300 flex flex-col h-full border border-white/5 hover:border-amber-500/30"
                 [ngClass]="servicio.estado === 'INACTIVO' ? 'opacity-60 saturate-50' : ''">

              <div class="flex justify-between items-start mb-3 transform translate-z-12">
                <div class="flex items-center gap-3">
                  <div class="w-10 h-10 rounded-xl flex items-center justify-center border"
                       [ngClass]="servicio.esCombo
                         ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                         : 'bg-zinc-800 border-zinc-700 text-zinc-300'">
                    <i [class]="iconoServicio(servicio) + ' text-base'"></i>
                  </div>
                  <div>
                    <h3 class="font-bold text-white leading-tight">{{ servicio.nombre }}</h3>
                    @if (!servicio.esCombo && nombreCategoria(servicio)) {
                      <span class="text-[10px] uppercase tracking-wider font-bold text-amber-400/90 items-center gap-1 mt-0.5 hidden sm:flex">
                        <i class="pi pi-tag text-[9px]"></i>
                        {{ nombreCategoria(servicio) }}
                      </span>
                    }
                    <div class="items-center gap-2 mt-0.5 hidden sm:flex">
                      <span class="text-xs text-zinc-400"><i class="pi pi-clock text-[10px] mr-1"></i>{{ servicio.duracionMinutos }} min</span>
                      @if (servicio.esCombo) {
                        <span class="px-2 py-0.5 rounded text-[9px] font-extrabold uppercase bg-amber-500/20 text-amber-300 border border-amber-500/40">Combo</span>
                      }
                    </div>
                  </div>
                </div>

                <div class="font-bold text-amber-400 text-lg">
                  {{ servicio.precio | currency:'USD':'symbol':'1.0-0' }}
                </div>
              </div>

              <p class="text-xs text-zinc-400 line-clamp-2 mb-4 flex-grow transform translate-z-8">
                {{ servicio.descripcion || 'Sin descripción detallada.' }}
              </p>

              @if (servicio.esCombo && servicio.serviciosIncluidos && servicio.serviciosIncluidos.length > 0) {
                <div class="mb-4 rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 transform translate-z-8">
                  <p class="text-[10px] font-bold uppercase tracking-widest text-amber-400 mb-2">Incluye</p>
                  <ul class="space-y-1.5">
                    @for (incluido of servicio.serviciosIncluidos; track incluido.id ?? incluido.nombre) {
                      <li class="flex items-start justify-between gap-2 text-xs text-zinc-200">
                        <span class="min-w-0 truncate">{{ incluido.nombre }} <span class="text-zinc-400">· {{ incluido.duracionMinutos }} min</span></span>
                        <span class="shrink-0 text-amber-300/90 font-semibold whitespace-nowrap">{{ incluido.precio | currency:'USD':'symbol':'1.0-0' }}</span>
                      </li>
                    }
                  </ul>
                  <div class="mt-2 pt-2 border-t border-amber-500/20 flex items-center justify-between text-xs">
                    <span class="text-zinc-400 font-semibold uppercase tracking-wider">Total del combo</span>
                    <span class="text-amber-300 font-bold">{{ servicio.precio | currency:'USD':'symbol':'1.0-0' }}</span>
                  </div>
                </div>
              }

              <!-- Estado y Acciones -->
              <div class="flex items-center justify-between mb-3 transform translate-z-8">
                <span class="text-xs px-2 py-0.5 rounded-full border"
                      [ngClass]="servicio.estado === 'INACTIVO' ? 'bg-zinc-800 border-zinc-600 text-zinc-400' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'">
                  {{ servicio.estado === 'INACTIVO' ? 'INACTIVO' : 'ACTIVO' }}
                </span>
              </div>

              @if (puedeGestionar()) {
                <!-- Escritorio: acciones en línea -->
                <div class="hidden sm:flex justify-end gap-2 pt-4 border-t border-zinc-800 transform translate-z-12">
                  <button
                    type="button"
                    (click)="openForm(servicio)"
                    class="btn-icono rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs font-bold text-amber-300 transition-colors hover:bg-amber-500/20"
                    [attr.aria-label]="'Editar ' + servicio.nombre"
                    [title]="'Editar ' + servicio.nombre"
                  >
                    <i class="pi pi-pencil" aria-hidden="true"></i>
                    <span class="btn-icono__texto">Editar</span>
                  </button>
                  <button
                    type="button"
                    (click)="toggleEstado(servicio)"
                    class="btn-icono rounded-lg px-4 py-2 text-xs font-bold transition-colors"
                    [ngClass]="servicio.estado === 'INACTIVO'
                      ? 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-300'
                      : 'bg-red-500/10 text-red-400 hover:bg-red-500/20 hover:text-red-300'"
                    [attr.aria-label]="(servicio.estado === 'INACTIVO' ? 'Reactivar ' : 'Desactivar ') + servicio.nombre"
                    [title]="(servicio.estado === 'INACTIVO' ? 'Reactivar ' : 'Desactivar ') + servicio.nombre"
                  >
                    <i [class]="servicio.estado === 'INACTIVO' ? 'pi pi-refresh' : 'pi pi-ban'" aria-hidden="true"></i>
                    <span class="btn-icono__texto">{{ servicio.estado === 'INACTIVO' ? 'Reactivar' : 'Desactivar' }}</span>
                  </button>
                </div>
                <!-- Móvil: menú de tres puntos -->
                <div class="sm:hidden pt-3 border-t border-zinc-800 transform translate-z-12 relative">
                  <button
                    type="button"
                    (click)="menuServicioAbierto.set(menuServicioAbierto() === servicio.id ? null : servicio.id)"
                    class="w-full py-2 rounded-lg text-xs font-bold text-zinc-300 bg-zinc-800 hover:text-white hover:bg-zinc-700 transition-colors flex justify-center items-center gap-2"
                    aria-label="Acciones del servicio"
                  >
                    <i class="pi pi-ellipsis-v"></i> Acciones
                  </button>
                  @if (menuServicioAbierto() === servicio.id) {
                    <div class="absolute bottom-full left-0 right-0 mb-2 rounded-xl border border-zinc-700 bg-zinc-900 shadow-xl z-20 overflow-hidden">
                      <button
                        type="button"
                        (click)="openForm(servicio); menuServicioAbierto.set(null)"
                        class="w-full px-4 py-3 text-left text-xs font-semibold text-zinc-200 hover:bg-zinc-800 flex items-center gap-2"
                      >
                        <i class="pi pi-pencil text-amber-400"></i> Editar
                      </button>
                      <button
                        type="button"
                        (click)="toggleEstado(servicio); menuServicioAbierto.set(null)"
                        class="w-full px-4 py-3 text-left text-xs font-semibold flex items-center gap-2"
                        [ngClass]="servicio.estado === 'INACTIVO' ? 'text-emerald-400 hover:bg-emerald-500/10' : 'text-red-400 hover:bg-red-500/10'"
                      >
                        <i [class]="servicio.estado === 'INACTIVO' ? 'pi pi-refresh' : 'pi pi-ban'"></i>
                        {{ servicio.estado === 'INACTIVO' ? 'Reactivar' : 'Desactivar' }}
                      </button>
                    </div>
                  }
                </div>
              }
            </div>
          }
        </div>

        @if (serviciosFiltrados().length === 0 && !serviciosService.isLoading()) {
          <div class="col-span-full">
          @if (filtroTipo() !== 'TODOS' || busquedaTexto) {
            <app-empty-state
              icono="pi pi-search"
              titulo="No hay resultados con estos filtros"
              descripcion="Prueba con otro tipo de servicio o borra la búsqueda para ver todo el catálogo."
              accionLabel="Limpiar filtros"
              accionIcono="pi pi-filter-slash"
              (accion)="resetFiltros()"
            />
          } @else {
            <app-empty-state
              [icono]="puedeGestionar() ? 'pi pi-tag' : 'pi pi-inbox'"
              titulo="Este catálogo todavía está vacío"
              [descripcion]="puedeGestionar() ? 'Crea el primer servicio para que los clientes puedan reservarlo.' : 'Aún no hay servicios publicados en esta sede.'"
              [accionLabel]="puedeGestionar() ? 'Crear primer servicio' : 'Actualizar catálogo'"
              [accionIcono]="puedeGestionar() ? 'pi pi-plus' : 'pi pi-refresh'"
              (accion)="puedeGestionar() ? openForm() : serviciosService.cargarServicios(true).subscribe()"
            />
          }
          </div>
        }
      }

      <!-- Formulario (Se muestra como un panel grande) -->
      @if (showForm()) {
        <div class="card rounded-3xl p-8 max-w-3xl mx-auto shadow-2xl relative overflow-hidden transform-style-3d animate-fade-in-up border border-amber-500/30">
          <div class="absolute -top-20 -right-20 w-64 h-64 bg-amber-500/10 rounded-full blur-3xl pointer-events-none"></div>

          <div class="flex justify-between items-center mb-6 relative z-10">
            <h3 class="text-2xl font-bold text-white">
              {{ isEditing() ? 'Editar Servicio' : 'Nuevo Servicio' }}
            </h3>
            <button type="button" (click)="closeForm()" aria-label="Cerrar formulario de servicio" class="text-zinc-400 hover:text-white"><i class="pi pi-times text-xl" aria-hidden="true"></i></button>
          </div>

          <form [formGroup]="form" (ngSubmit)="onSubmit()" class="space-y-6 relative z-10">

                        <div class="grid grid-cols-1 md:grid-cols-2 gap-6">

              <!-- Categoría (solo servicios) -->
              @if (!form.get('esCombo')?.value) {
                <div class="space-y-2 md:col-span-2">
                  <label for="servicio-categoria" class="text-xs font-bold text-zinc-400 uppercase">Categoría</label>
                  <select id="servicio-categoria" formControlName="categoriaId" class="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl py-3 px-4 text-white focus:border-amber-500/50 outline-none">
                    <option value="" disabled>Selecciona una categoría</option>
                    @for (c of categoriasActivas(); track c.id) {
                      <option [value]="c.id">{{ c.nombre }}</option>
                    }
                  </select>
                  @if (form.get('categoriaId')?.invalid && form.get('categoriaId')?.touched) {
                    <p class="text-[11px] text-rose-400 mt-1">Elige una categoría.</p>
                  }
                </div>
              }

              <!-- Nombre -->
              <div class="space-y-2 md:col-span-2">
                <label for="servicio-nombre" class="text-xs font-bold text-zinc-400 uppercase">Nombre del Servicio</label>
                <input id="servicio-nombre" type="text" formControlName="nombre" class="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl py-3 px-4 text-white focus:border-amber-500/50 outline-none">
              </div>

              <!-- Descripción (T-22: opcional, máximo 500) -->
              <div class="space-y-2 md:col-span-2">
                <label for="servicio-descripcion" class="text-xs font-bold text-zinc-400 uppercase">Descripción (Opcional)</label>
                <textarea id="servicio-descripcion" formControlName="descripcion" rows="3" maxlength="500"
                          placeholder="Qué incluye el servicio, materiales, recomendaciones..."
                          class="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl py-3 px-4 text-white focus:border-amber-500/50 outline-none resize-y"></textarea>
                <p class="text-[11px] text-zinc-400">Máximo 500 caracteres.</p>
              </div>

              <!-- Imagen opcional (solo servicios) -->
              @if (!form.get('esCombo')?.value) {
                <div class="space-y-2 md:col-span-2">
                  <label class="text-xs font-bold text-zinc-400 uppercase">Imagen del servicio (opcional)</label>
                  <div class="flex items-center gap-3">
                    @if (previsualizacion() || fotoActual()) {
                      <img [src]="previsualizacion() || fotoActual() || ''" alt="Vista previa" class="w-16 h-16 rounded-xl object-cover border border-white/10" />
                    }
                    <label class="px-4 py-2.5 rounded-xl text-xs font-bold text-zinc-300 bg-zinc-800 hover:bg-zinc-700 cursor-pointer transition-colors flex items-center gap-2">
                      <i class="pi pi-camera"></i>
                      {{ fotoActual() ? 'Cambiar foto' : 'Elegir foto' }}
                      <input type="file" accept="image/jpeg,image/png,image/webp" class="hidden" (change)="elegirArchivo($event)" />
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
              }

              <!-- Precio -->
              <div class="space-y-2">
                <label for="servicio-precio" class="text-xs font-bold text-zinc-400 uppercase">Precio ($)</label>
                <input id="servicio-precio" type="number" formControlName="precio" class="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl py-3 px-4 text-white focus:border-amber-500/50 outline-none">
              </div>

              <!-- Duración -->
              <div class="space-y-2">
                <label for="servicio-duracion" class="text-xs font-bold text-zinc-400 uppercase">Duración (Minutos)</label>
                <input id="servicio-duracion" type="number" formControlName="duracionMinutos" class="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl py-3 px-4 text-white focus:border-amber-500/50 outline-none">
              </div>

              <!-- Es Combo · T-30: solo el ADMIN_BARBERIA lo gestiona -->
              @if (puedeGestionarCombos()) {
              <div class="space-y-2 md:col-span-2 flex items-center gap-3 bg-zinc-900/50 p-4 rounded-xl border border-zinc-800">
                <input type="checkbox" formControlName="esCombo" id="esCombo" class="w-5 h-5 accent-amber-500 rounded cursor-pointer">
                <label for="esCombo" class="text-sm font-bold text-zinc-300 cursor-pointer">Es un Combo (agrupación de servicios)</label>
              </div>
              }

              <!-- Selección de Servicios para Combo -->
              @if (form.get('esCombo')?.value) {
                <div class="space-y-2 md:col-span-2 bg-zinc-900/80 p-4 rounded-xl border border-amber-500/20">
                  <label for="servicio-combo-items" class="text-xs font-bold text-amber-400 uppercase">Selecciona los servicios del combo</label>
                  <p class="text-xs text-zinc-400 mb-3">Mantén presionado Ctrl (o Cmd) para seleccionar múltiples.</p>
                  <select id="servicio-combo-items" multiple formControlName="serviciosComboIds" class="w-full bg-zinc-800 border border-zinc-700 rounded-lg p-3 text-white outline-none focus:border-amber-500 h-32">
                    @for (s of serviciosRegulares(); track s.id) {
                      <!-- Evitamos que un combo se seleccione a sí mismo -->
                      @if (s.id !== editingId()) {
                        <option [value]="s.id" class="py-1 px-2 mb-1 rounded hover:bg-zinc-700">{{ s.nombre }} ({{ s.precio | currency:'USD':'symbol':'1.0-0' }})</option>
                      }
                    }
                  </select>
                </div>
              }
            </div>

            @if (serviciosService.error()) {
              <div class="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg p-3">
                {{ serviciosService.error() }}
              </div>
            }

            <div class="pt-4 flex justify-end gap-4">
              <button type="button" (click)="closeForm()" class="px-6 py-3 rounded-xl font-bold text-sm text-zinc-300 card card-hover hover:bg-zinc-800 transition-colors">
                Cancelar
              </button>
              <button type="submit" [disabled]="form.invalid || serviciosService.isLoading()" class="px-8 py-3 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-lg hover:scale-105 disabled:opacity-50 transition-transform">
                @if (serviciosService.isLoading()) {
                  <i class="pi pi-spin pi-spinner"></i> Guardando...
                } @else {
                  <i class="pi pi-save"></i> Guardar
                }
              </button>
            </div>
          </form>
        </div>
      }

    </div>
  `,
  styles: [`\r\n    .animate-fade-in-up { animation: fadeInUp 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards; }\r\n    @keyframes fadeInUp {\r\n      0% { opacity: 0; transform: translateY(20px) scale(0.95); }\r\n      100% { opacity: 1; transform: translateY(0) scale(1); }\r\n    }\r\n  `]
})
export class AdminServiciosComponent implements OnInit {
  protected readonly serviciosService = inject(ServiciosService);
  protected readonly catalogoService = inject(CatalogoHibridoService);
  protected readonly tenantService = inject(TenantService);
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly confirmDialog = inject(ConfirmDialogService);

  /**
   * Rol efectivo de la sesión, derivado del helper único (`rolEfectivo`).
   *
   * Antes esta copia local devolvía `CLIENTE` ante una cuenta sin roles, y con
   * eso se habilitaba en el catálogo la UI de un rol que no existe.
   */
  readonly userRole = computed<RolSesion>(() =>
    rolEfectivo(this.authService.authState().user?.roles),
  );

  /** 
   * D16 (Especificación §2/§3.1): el catálogo lo opera el personal de la sede,
   * BARBERO o ADMIN_BARBERIA. El ADMINISTRADOR global ahora también puede gestionar
   * servicios desde el panel, no solo supervisar. Se incluye explícitamente para
   * permitir operaciones CRUD completas en la interfaz.
   */
  readonly puedeGestionar = computed(() => {
    const rol = this.userRole();
    return rol === 'BARBERO' || rol === 'ADMIN_BARBERIA';
  });

  /**
   * T-30 · los combos son SOLO del ADMIN_BARBERIA. El backend responde 403 a
   * cualquier otro rol (`@Roles('ADMIN_BARBERIA')` + `OperadorBarberiaGuard`);
   * el panel deja de ofrecer el alta y la edición de combos a quien no puede.
   */
  readonly puedeGestionarCombos = computed(() => esAdminDeSede(this.userRole()));

  showForm = signal(false);
  isEditing = signal(false);
  editingId = signal<string | null>(null);
  menuServicioAbierto = signal<string | null>(null);

  filtroTipo = signal<'TODOS' | 'SERVICIOS' | 'COMBOS'>('TODOS');
  busquedaTexto = '';

  countServicios = computed(() => this.serviciosService.servicios().filter(s => !s.esCombo).length);
  countCombos = computed(() => this.serviciosService.servicios().filter(s => s.esCombo).length);

  readonly categoriasActivas = computed(() =>
    (this.catalogoService.categorias() ?? []).filter((c) => c.activa),
  );

  nombreCategoria(servicio: Servicio): string | null {
    if (servicio.categoria?.nombre) return servicio.categoria.nombre;
    const encontrada = (this.catalogoService.categorias() ?? []).find((c) => c.id === servicio.categoriaId);
    return encontrada?.nombre ?? null;
  }

  iconoServicio(servicio: Servicio): string {
    if (servicio.esCombo) return 'pi pi-star';
    const nombre = (this.nombreCategoria(servicio) ?? '').toLowerCase();
    if (nombre.includes('barba')) return 'pi pi-user';
    if (nombre.includes('color')) return 'pi pi-palette';
    if (nombre.includes('ceja')) return 'pi pi-eye';
    if (nombre.includes('afeit')) return 'pi pi-heart';
    return 'pi pi-tag';
  }

  serviciosFiltrados = computed(() => {
    const list = this.serviciosService.servicios();
    const tipo = this.filtroTipo();
    const query = this.busquedaTexto.toLowerCase().trim();

    return list.filter(s => {
      if (tipo === 'SERVICIOS' && s.esCombo) return false;
      if (tipo === 'COMBOS' && !s.esCombo) return false;
      if (query) {
        const nom = s.nombre?.toLowerCase() || '';
        const desc = s.descripcion?.toLowerCase() || '';
        if (!nom.includes(query) && !desc.includes(query)) return false;
      }
      return true;
    });
  });

  resetFiltros() {
    this.filtroTipo.set('TODOS');
    this.busquedaTexto = '';
  }

  // Computado para obtener solo los servicios regulares (no combos)
  serviciosRegulares = computed(() => this.serviciosService.servicios().filter(s => !s.esCombo));

  // T-22 · la descripción vuelve al formulario porque el contrato del servicio
  // ya la guarda (DEF-03 la había retirado para no descartarla en silencio).
  // Es opcional, con el mismo tope de 500 que la columna y el DTO.
  form: FormGroup = this.fb.group({
    categoriaId: ['', []],
    nombre: ['', [Validators.required]],
    descripcion: ['', [Validators.maxLength(500)]],
    precio: [0, [Validators.required, Validators.min(0)]],
    duracionMinutos: [30, [Validators.required, Validators.min(5)]],
    esCombo: [false],
    serviciosComboIds: [[]] // Array of string IDs
  });

  /** Imagen opcional del servicio. */
  readonly archivoSeleccionado = signal<File | null>(null);
  readonly previsualizacion = signal<string | null>(null);
  readonly fotoActual = signal<string | null>(null);
  readonly errorFoto = signal<string | null>(null);

  ngOnInit() {
    // E2-07: el panel necesita ver combos e inactivos para poder reactivarlos.
    // No se piden categorías/combos/servicios si no hay sede activa (evita 403 sobre sedes borradas).
    if (this.tenantService.tieneBarberiaActiva()) {
      this.serviciosService.cargarServicios(true).subscribe();
      this.catalogoService.cargarCategorias().subscribe();
    }

    // Si se activa/desactiva esCombo, reiniciar serviciosComboIds
    this.form.get('esCombo')?.valueChanges.subscribe(isCombo => {
      if (!isCombo) {
        this.form.get('serviciosComboIds')?.setValue([]);
      }
      const categoria = this.form.get('categoriaId');
      if (isCombo) {
        categoria?.clearValidators();
      } else {
        categoria?.setValidators([Validators.required]);
      }
      categoria?.updateValueAndValidity();
    });
    // estado inicial: servicio (no combo) exige categoría
    this.form.get('categoriaId')?.setValidators([Validators.required]);
    this.form.get('categoriaId')?.updateValueAndValidity();
  }

  openForm(servicio?: Servicio) {
    if (!this.puedeGestionar()) return;
    // T-30 · un combo ajeno al ADMIN_BARBERIA no se abre ni en modo lectura.
    if (servicio?.esCombo && !this.puedeGestionarCombos()) return;
    if (servicio) {
      this.isEditing.set(true);
      this.editingId.set(servicio.id);
      this.fotoActual.set(servicio.imagenUrl ?? null);
      this.form.patchValue({
        categoriaId: servicio.categoriaId ?? '',
        nombre: servicio.nombre,
        descripcion: servicio.descripcion ?? '',
        precio: servicio.precio,
        duracionMinutos: servicio.duracionMinutos,
        esCombo: servicio.esCombo,
        serviciosComboIds: (servicio.comboItems ?? servicio.comboItemsAsParent ?? [])
          .map((item: any) => item?.servicioId ?? item?.servicio?.id ?? item?.subComboId ?? item?.subCombo?.id)
          .filter((id: unknown): id is string => typeof id === 'string' && id.length > 0)
      });
    } else {
      this.isEditing.set(false);
      this.editingId.set(null);
      this.fotoActual.set(null);
      const primera = this.categoriasActivas()[0];
      this.form.reset({
        categoriaId: primera?.id ?? '',
        precio: 0,
        duracionMinutos: 30,
        esCombo: false,
        descripcion: '',
        serviciosComboIds: [],
      });
    }
    this.showForm.set(true);
  }

  closeForm() {
    this.showForm.set(false);
    const previa = this.previsualizacion();
    if (previa) URL.revokeObjectURL(previa);
    this.archivoSeleccionado.set(null);
    this.previsualizacion.set(null);
    this.errorFoto.set(null);
    this.fotoActual.set(null);
    this.form.reset();
  }

  onSubmit() {
    if (this.form.invalid) return;

    // T-30 · la comprobación del backend no se duplica en la pantalla: se evita
    // mandar la escritura que se sabe denegada.
    if (this.form.value.esCombo && !this.puedeGestionarCombos()) {
      this.serviciosService.error.set(
        'Solo el administrador de la barbería gestiona los combos.',
      );
      return;
    }

    const dto = this.form.value;
    const esCombo = !!dto?.esCombo;
    const archivo = this.archivoSeleccionado();

    if (this.isEditing() && this.editingId()) {
      this.serviciosService.actualizarServicio(this.editingId()!, dto).subscribe({
        next: () => {
          if (!esCombo && archivo) {
            this.serviciosService.subirImagenServicio(this.editingId()!, archivo).subscribe({
              next: () => this.closeForm(),
              error: () => undefined,
            });
            return;
          }
          this.closeForm();
        },
        error: () => undefined,
      });
    } else {
      this.serviciosService.crearServicio(dto).subscribe({
        next: (servicio: any) => {
          const id = servicio?.id ?? this.editingId();
          if (!esCombo && archivo && id) {
            this.serviciosService.subirImagenServicio(id, archivo).subscribe({
              next: () => this.closeForm(),
              error: () => this.closeForm(),
            });
            return;
          }
          this.closeForm();
        },
        error: () => undefined,
      });
    }
  }

  /** 
   * E2-07 · P-SD-1/P-SD-2: un único botón que cambia de verbo según el estado.
   *
   * Ahora incluye al ADMINISTRADOR global junto a BARBERO y ADMIN_BARBERIA.
   * El error se consume con `error: () => {}` porque el texto ya queda en
   * `serviciosService.error()` y la lista lo pinta: si se dejara escapar, un 422
   * de regla de negocio —lo normal aquí, no lo excepcional— acabaría además en
   * un error no capturado por consola.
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

  async toggleEstado(servicio: Servicio) {
    if (!this.puedeGestionar()) return;
    const tipo = servicio.esCombo ? 'el combo' : 'el servicio';
    const esReactivacion = servicio.estado === 'INACTIVO';

    const confirmado = await this.confirmDialog.confirm({
      titulo: esReactivacion ? 'Reactivar en el catálogo' : 'Retirar del catálogo',
      mensaje: esReactivacion
        ? `¿Deseas reactivar ${tipo} «${servicio.nombre}»? Volverá a estar disponible para los clientes.`
        : `¿Deseas desactivar ${tipo} «${servicio.nombre}»? Dejará de ofrecerse en el catálogo, pero no se borra: podrás reactivarlo cuando quieras.`,
      textoConfirmar: esReactivacion ? 'Sí, reactivar' : 'Sí, desactivar',
      tono: esReactivacion ? 'primario' : 'peligro',
      icono: esReactivacion ? 'pi pi-replay' : 'pi pi-ban',
    });
    if (!confirmado) return;

    const peticion$: Observable<unknown> = esReactivacion
      ? (servicio.esCombo
          ? this.serviciosService.reactivarCombo(servicio.id)
          : this.serviciosService.reactivarServicio(servicio.id))
      : (servicio.esCombo
          ? this.serviciosService.desactivarCombo(servicio.id)
          : this.serviciosService.desactivarServicio(servicio.id));

    peticion$.subscribe({ error: () => undefined });
  }
}