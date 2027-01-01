import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  CatalogoHibridoService,
  CategoriaServicio,
} from '../../../core/services/catalogo-hibrido.service.js';
import { TenantService } from '../../../core/services/tenant.service.js';
import { AuthService } from '../../../auth/auth.service.js';
import { ModalShellComponent } from '../../../shared/ui/modal-shell/modal-shell.component.js';
import { EmptyStateComponent } from '../../../shared/ui/empty-state/empty-state.component.js';
import { ConfirmDialogService } from '../../../shared/ui/confirm-dialog/confirm-dialog.service.js';
import { ToastService } from '../../../shared/ui/toast/toast.service.js';

/**
 * V3 · Categorías de servicio GLOBALES (panel del ADMINISTRADOR).
 *
 * T-20 dejó la taxonomía fuera de la sede: el ADMINISTRADOR la define una vez y
 * los barberos publican dentro de ella. Aquí se crean, renombran, describen,
 * desactivan y —T-21— eliminan las categorías; el ADMIN_BARBERIA conserva la
 * misma pantalla. La sede activa sigue haciendo falta para llegar a la ruta.
 *
 * El camino normal sigue siendo desactivar (§9): una categoría inactiva deja de
 * ofrecerse al crear servicios nuevos, pero sus servicios existentes funcionan.
 * Eliminar solo procede si NINGÚN servicio la usa; si el backend responde 409
 * `CATEGORIA_CON_SERVICIOS` la pantalla dice cuántos la bloquean y ofrece
 * desactivarla en su lugar.
 */
@Component({
  selector: 'app-admin-categorias',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, ModalShellComponent, EmptyStateComponent],
  template: `
    <div class="space-y-8 pb-12 max-w-6xl mx-auto">
      <!-- Cabecera -->
      <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div class="space-y-1">
          <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <i class="pi pi-tags text-xs"></i>
            <span>Catálogo global</span>
          </div>
          <h2 class="text-2xl sm:text-3xl font-display font-bold text-white tracking-tight">
            Categorías de <span class="gold-gradient-text">Servicios</span>
          </h2>
          <p class="text-sm text-zinc-400">
            @if (puedeGestionar()) {
              Define las categorías universales del catálogo. Aplican a todas las sedes y los barberos
              publican sus servicios dentro de ellas.
            } @else {
              Catálogo global · modo lectura (lo gestiona el administrador de la plataforma).
            }
          </p>
        </div>

        @if (puedeGestionar()) {
          <button
            type="button"
            (click)="abrirFormulario()"
            class="btn-icono px-5 py-2.5 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-lg transition-all hover:brightness-110"
            aria-label="Nueva categoría"
            title="Nueva categoría"
          >
            <i class="pi pi-plus" aria-hidden="true"></i>
            <span class="btn-icono__texto">Nueva Categoría</span>
          </button>
        } @else {
          <span
            id="categorias-solo-lectura"
            class="px-3 py-1.5 rounded-full text-[11px] font-bold bg-white/5 border border-zinc-700 text-zinc-300 flex items-center gap-1.5"
          >
            <i class="pi pi-eye"></i> Solo lectura
          </span>
        }
      </div>

      <!-- El ADMINISTRADOR global gestiona la taxonomía sin elegir sede. -->
      @if (!tieneSede() && !puedeGestionar()) {
        <div
          id="categorias-sin-sede"
          class="text-sm text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 flex items-start gap-2"
          role="status"
        >
          <i class="pi pi-info-circle mt-0.5"></i>
          <span class="flex-1">Selecciona una sede para ver sus categorías.</span>
        </div>
      } @else if (!tieneSede() && puedeGestionar()) {
        <div
          id="categorias-globales-info"
          class="text-sm text-emerald-200 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 flex items-start gap-2"
          role="status"
        >
          <i class="pi pi-globe mt-0.5"></i>
          <span class="flex-1">
            Gestionando el catálogo global: las categorías que crees aplicarán a todas las sedes.
          </span>
        </div>
      }

      <!-- Error de negocio o de red -->
      @if (catalogoService.errorCategorias()) {
        <div
          class="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-2xl p-4 flex items-start gap-2"
          role="alert"
        >
          <i class="pi pi-exclamation-triangle mt-0.5"></i>
          <span class="flex-1">{{ catalogoService.errorCategorias() }}</span>
          <button
            type="button"
            (click)="recargar()"
            class="btn-icono rounded-lg px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20 hover:text-white"
            aria-label="Reintentar cargar categorías"
            title="Reintentar"
          >
            <i class="pi pi-refresh" aria-hidden="true"></i>
            <span class="btn-icono__texto">Reintentar</span>
          </button>
        </div>
      }

      <!-- Tabla -->
      <div class="card rounded-3xl border border-white/5 overflow-hidden">
        @if (catalogoService.cargandoCategorias()) {
          <div class="flex flex-col items-center justify-center py-20 gap-3">
            <i class="pi pi-spin pi-spinner text-4xl text-amber-500/70"></i>
            <p class="text-xs text-zinc-400">Cargando categorías...</p>
          </div>
        } @else if (catalogoService.categorias().length === 0) {
          <app-empty-state
            icono="pi pi-tags"
            titulo="Todavía no hay categorías"
            descripcion="Crea la primera categoría (por ejemplo «Corte», «Barba» o «Color») para que tu equipo pueda publicar sus servicios."
            [accionLabel]="puedeGestionar() ? 'Crear mi primera categoría' : ''"
            accionIcono="pi pi-plus"
            (accion)="abrirFormulario()"
          ></app-empty-state>
        } @else {
          <!-- Móvil: una tarjeta por categoría, con todas las acciones visibles -->
          <div class="sm:hidden divide-y divide-white/5">
            @for (categoria of catalogoService.categorias(); track categoria.id) {
              <article class="p-4 space-y-3" [class.opacity-60]="!categoria.activa">
                <div class="flex items-start justify-between gap-3">
                  <div class="flex min-w-0 items-start gap-2.5">
                    <div
                      class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
                      [ngClass]="categoria.activa ? 'bg-amber-500/10 border-amber-500/30 text-amber-400' : 'bg-zinc-800 border-zinc-700 text-zinc-400'"
                    >
                      <i class="pi pi-tag text-xs" aria-hidden="true"></i>
                    </div>
                    <div class="min-w-0">
                      <h3 class="text-sm font-bold leading-snug text-white break-words">{{ categoria.nombre }}</h3>
                      <p class="mt-0.5 text-[11px] text-zinc-400 break-words">
                        {{ categoria.descripcion || 'Sin descripción' }}
                      </p>
                    </div>
                  </div>
                  <span
                    class="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider"
                    [ngClass]="categoria.activa ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400' : 'bg-zinc-800 border-zinc-600 text-zinc-400'"
                  >
                    {{ categoria.activa ? 'Activa' : 'Inactiva' }}
                  </span>
                </div>
                <p class="text-[11px] text-zinc-400">
                  Servicios activos:
                  <span class="ml-1 rounded-full bg-zinc-800 px-2 py-0.5 text-[11px] font-bold text-zinc-200">{{ categoria.serviciosActivos }}</span>
                </p>

                @if (bloqueoBorrado()?.id === categoria.id) {
                  <div class="flex flex-col gap-2 rounded-xl border border-rose-500/20 bg-rose-500/5 p-3 text-[11px] text-rose-200">
                    <span>
                      «{{ bloqueoBorrado()!.nombre }}» no se puede eliminar: la usan
                      {{ bloqueoBorrado()!.servicios }} servicio(s).
                    </span>
                    <button
                      type="button"
                      (click)="desactivarEnSuLugar()"
                      [disabled]="procesandoId() === categoria.id"
                      class="flex items-center justify-center gap-1.5 rounded-lg bg-amber-500/10 px-3 py-2 text-[11px] font-bold text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-50"
                    >
                      <i class="pi pi-ban" aria-hidden="true"></i> Desactivar en su lugar
                    </button>
                  </div>
                }

                @if (puedeGestionar()) {
                  <div class="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      (click)="abrirFormulario(categoria)"
                      class="flex items-center justify-center gap-1 rounded-lg bg-zinc-800 px-2 py-2 text-[11px] font-bold text-zinc-200 transition-colors hover:bg-zinc-700"
                    >
                      <i class="pi pi-pencil" aria-hidden="true"></i> Editar
                    </button>
                    <button
                      type="button"
                      (click)="alternarEstado(categoria)"
                      [disabled]="procesandoId() === categoria.id"
                      class="flex items-center justify-center gap-1 rounded-lg px-2 py-2 text-[11px] font-bold transition-colors disabled:opacity-50"
                      [ngClass]="categoria.activa ? 'bg-rose-500/10 text-rose-300 hover:bg-rose-500/20' : 'bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'"
                    >
                      <i class="pi" [ngClass]="procesandoId() === categoria.id ? 'pi-spin pi-spinner' : categoria.activa ? 'pi-ban' : 'pi-refresh'" aria-hidden="true"></i>
                      {{ categoria.activa ? 'Desactivar' : 'Reactivar' }}
                    </button>
                    <button
                      type="button"
                      (click)="eliminar(categoria)"
                      [disabled]="eliminandoId() === categoria.id"
                      class="flex items-center justify-center gap-1 rounded-lg bg-zinc-800 px-2 py-2 text-[11px] font-bold text-zinc-300 transition-colors hover:bg-rose-500/10 hover:text-rose-300 disabled:opacity-50"
                    >
                      <i class="pi" [ngClass]="eliminandoId() === categoria.id ? 'pi-spin pi-spinner' : 'pi-trash'" aria-hidden="true"></i> Eliminar
                    </button>
                  </div>
                }
              </article>
            }
          </div>

          <!-- Escritorio: tabla completa -->
          <div class="hidden sm:block overflow-x-auto">
            <table class="w-full text-sm min-w-[720px]">
              <thead class="bg-zinc-900/60 text-zinc-400 text-[11px] uppercase tracking-wider">
                <tr>
                  <th class="text-left font-semibold px-5 py-3">Categoría</th>
                  <th class="text-left font-semibold px-5 py-3 hidden xl:table-cell">Descripción</th>
                  <th class="text-center font-semibold px-3 py-3">Servicios activos</th>
                  <th class="text-center font-semibold px-3 py-3">Estado</th>
                  @if (puedeGestionar()) {
                    <th class="text-right font-semibold px-5 py-3">Acciones</th>
                  }
                </tr>
              </thead>
              <tbody class="divide-y divide-white/5">
                @for (categoria of catalogoService.categorias(); track categoria.id) {
                  <tr
                    class="hover:bg-white/[0.03] transition-colors"
                    [class.opacity-60]="!categoria.activa"
                  >
                    <td class="px-5 py-4">
                      <div class="flex items-center gap-3">
                        <div
                          class="w-9 h-9 rounded-xl border flex items-center justify-center"
                          [ngClass]="
                            categoria.activa
                              ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                              : 'bg-zinc-800 border-zinc-700 text-zinc-400'
                          "
                        >
                          <i class="pi pi-tag text-xs"></i>
                        </div>
                        <span class="font-semibold text-white">{{ categoria.nombre }}</span>
                      </div>
                    </td>
                    <td class="px-5 py-4 text-zinc-400 max-w-[280px] hidden xl:table-cell">
                      <span class="line-clamp-2">
                        {{ categoria.descripcion || 'Sin descripción' }}
                      </span>
                    </td>
                    <td class="px-3 py-4 text-center">
                      <span
                        class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-zinc-800 text-zinc-300"
                      >
                        {{ categoria.serviciosActivos }}
                      </span>
                    </td>
                    <td class="px-3 py-4 text-center">
                      <span
                        class="px-2.5 py-1 rounded-full text-[10px] font-bold border"
                        [ngClass]="
                          categoria.activa
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                            : 'bg-zinc-800 border-zinc-600 text-zinc-400'
                        "
                      >
                        {{ categoria.activa ? 'ACTIVA' : 'INACTIVA' }}
                      </span>
                    </td>
                    @if (puedeGestionar()) {
                      <td class="px-5 py-4">
                        <div class="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            (click)="abrirFormulario(categoria)"
                            class="btn-icono rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-bold text-zinc-300 transition-colors hover:bg-zinc-700 hover:text-white"
                            [attr.aria-label]="'Editar ' + categoria.nombre"
                            [title]="'Editar ' + categoria.nombre"
                          >
                            <i class="pi pi-pencil" aria-hidden="true"></i>
                            <span class="btn-icono__texto">Editar</span>
                          </button>
                          <button
                            type="button"
                            (click)="alternarEstado(categoria)"
                            [disabled]="procesandoId() === categoria.id"
                            class="btn-icono rounded-lg px-3 py-1.5 text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                            [ngClass]="
                              categoria.activa
                                ? 'bg-rose-500/10 text-rose-400 hover:bg-rose-500/20'
                                : 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'
                            "
                            [attr.aria-label]="(categoria.activa ? 'Desactivar ' : 'Reactivar ') + categoria.nombre"
                            [title]="(categoria.activa ? 'Desactivar ' : 'Reactivar ') + categoria.nombre"
                          >
                            <i
                              class="pi"
                              [ngClass]="
                                procesandoId() === categoria.id
                                  ? 'pi-spin pi-spinner'
                                  : categoria.activa
                                    ? 'pi-ban'
                                    : 'pi-refresh'
                              "
                              aria-hidden="true"
                            ></i>
                            <span class="btn-icono__texto">{{ categoria.activa ? 'Desactivar' : 'Reactivar' }}</span>
                          </button>
                          <button
                            type="button"
                            (click)="eliminar(categoria)"
                            [disabled]="eliminandoId() === categoria.id"
                            class="btn-icono rounded-lg bg-zinc-800 px-3 py-1.5 text-xs font-bold text-zinc-400 transition-colors hover:bg-rose-500/10 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
                            [attr.aria-label]="'Eliminar ' + categoria.nombre"
                            [title]="'Eliminar ' + categoria.nombre"
                          >
                            <i
                              class="pi"
                              [ngClass]="
                                eliminandoId() === categoria.id ? 'pi-spin pi-spinner' : 'pi-trash'
                              "
                              aria-hidden="true"
                            ></i>
                            <span>Eliminar</span>
                          </button>
                        </div>
                      </td>
                    }
                  </tr>

                  <!-- T-21 · el 409 no se pinta como alerta genérica: se ancla a
                       la fila y ofrece el camino normal, desactivar. -->
                  @if (bloqueoBorrado()?.id === categoria.id) {
                    <tr class="bg-rose-500/[0.04]">
                      <td colspan="5" class="px-5 py-3">
                        <div
                          class="flex flex-col sm:flex-row sm:items-center gap-3 text-xs text-rose-200"
                          role="status"
                        >
                          <span class="flex items-center gap-1.5 flex-1">
                            <i class="pi pi-exclamation-triangle"></i>
                            «{{ bloqueoBorrado()!.nombre }}» no se puede eliminar: la usan
                            {{ bloqueoBorrado()!.servicios }} servicio(s).
                          </span>
                          <button
                            type="button"
                            (click)="desactivarEnSuLugar()"
                            [disabled]="procesandoId() === categoria.id"
                            class="btn-icono rounded-lg bg-amber-500/10 px-3 py-1.5 text-xs font-bold text-amber-300 transition-colors hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                            [attr.aria-label]="'Desactivar ' + bloqueoBorrado()!.nombre + ' en su lugar'"
                            [title]="'Desactivar ' + bloqueoBorrado()!.nombre + ' en su lugar'"
                          >
                            <i class="pi pi-ban" aria-hidden="true"></i>
                            <span class="btn-icono__texto">Desactivar en su lugar</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  }
                }
              </tbody>
            </table>
          </div>
        }
      </div>

      <!-- Modal de alta / edición -->
      <app-modal-shell
        [visible]="modalAbierto()"
        [titulo]="editandoId() ? 'Editar categoría' : 'Nueva categoría'"
        subtitulo="Agrupa los servicios que ofrecen los barberos en el catálogo global."
        icono="pi pi-tags"
        ancho="lg"
        [cerrarBloqueado]="catalogoService.guardandoCategoria()"
        (cerrar)="cerrarFormulario()">
              <form [formGroup]="form" (ngSubmit)="guardar()" class="space-y-4">
                <div>
                  <label for="categoria-nombre" class="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                    Nombre
                  </label>
                  <input
                    id="categoria-nombre"
                    type="text"
                    formControlName="nombre"
                    placeholder="Ej. Corte, Barba, Color"
                    class="w-full bg-zinc-900 text-white border border-zinc-700 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-amber-500/60 transition-colors"
                  />
                  @if (form.get('nombre')?.invalid && form.get('nombre')?.touched) {
                    <p class="text-[11px] text-rose-400 mt-1">
                      El nombre debe tener entre 2 y 100 caracteres.
                    </p>
                  }
                </div>

                <div>
                  <label for="categoria-descripcion" class="block text-xs font-semibold text-zinc-400 uppercase mb-1.5">
                    Descripción <span class="text-zinc-500 normal-case">(opcional)</span>
                  </label>
                  <textarea
                    id="categoria-descripcion"
                    formControlName="descripcion"
                    rows="3"
                    placeholder="¿Qué engloba esta categoría?"
                    class="w-full bg-zinc-900 text-white border border-zinc-700 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-amber-500/60 transition-colors resize-none"
                  ></textarea>
                  @if (form.get('descripcion')?.invalid && form.get('descripcion')?.touched) {
                    <p class="text-[11px] text-rose-400 mt-1">La descripción no puede superar 500 caracteres.</p>
                  }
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
                    [disabled]="form.invalid || catalogoService.guardandoCategoria()"
                    class="flex-1 py-3 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    @if (catalogoService.guardandoCategoria()) {
                      <i class="pi pi-spin pi-spinner"></i> Guardando...
                    } @else {
                      <i class="pi pi-save"></i>
                      {{ editandoId() ? 'Guardar Cambios' : 'Crear Categoría' }}
                    }
                  </button>
                </div>
              </form>
      </app-modal-shell>
    </div>
  `,
})
export class AdminCategoriasComponent implements OnInit {
  protected readonly catalogoService = inject(CatalogoHibridoService);
  protected readonly tenantService = inject(TenantService);
  private readonly authService = inject(AuthService);
  private readonly fb = inject(FormBuilder);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);

  readonly modalAbierto = signal(false);
  readonly editandoId = signal<string | null>(null);
  readonly procesandoId = signal<string | null>(null);
  readonly eliminandoId = signal<string | null>(null);

  /** T-21 · categoría cuyo borrado chocó con servicios; ancla el aviso a su fila. */
  readonly bloqueoBorrado = signal<{ id: string; nombre: string; servicios: number } | null>(null);

  /**
   * T-20 · la taxonomía es GLOBAL: quien la escribe es el ADMINISTRADOR de la
   * plataforma (`catalogo.categorias.gestionar`). El ADMIN_BARBERIA conserva la
   * pantalla y sus controles. Cualquier otro rol no llega a la ruta, pero si lo
   * hiciera vería la lista sin botones.
   */
  readonly puedeGestionar = computed(() => {
    const roles = this.authService.authState().user?.roles ?? [];
    return roles.includes('ADMINISTRADOR');
  });

  /** T-17 · sin sede activa la pantalla orienta en vez de listar el vacío. */
  readonly tieneSede = computed(() => this.tenantService.tieneBarberiaActiva());

  readonly form = this.fb.group({
    nombre: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    descripcion: ['', [Validators.maxLength(500)]],
  });

  ngOnInit(): void {
    if (this.tieneSede() || this.puedeGestionar()) this.recargar();
  }

  recargar(): void {
    if (this.tieneSede()) {
      this.catalogoService.cargarCategorias().subscribe();
    } else if (this.puedeGestionar()) {
      this.catalogoService.cargarCategoriasGlobales().subscribe();
    }
  }

  abrirFormulario(categoria?: CategoriaServicio): void {
    if (!this.puedeGestionar()) return;

    if (categoria) {
      this.editandoId.set(categoria.id);
      this.form.setValue({
        nombre: categoria.nombre,
        descripcion: categoria.descripcion ?? '',
      });
    } else {
      this.editandoId.set(null);
      this.form.reset({ nombre: '', descripcion: '' });
    }

    this.modalAbierto.set(true);
  }

  cerrarFormulario(): void {
    this.modalAbierto.set(false);
    this.editandoId.set(null);
    this.form.reset({ nombre: '', descripcion: '' });
  }

  guardar(): void {
    if (this.form.invalid || !this.puedeGestionar()) {
      this.form.markAllAsTouched();
      return;
    }

    const nombre = (this.form.value.nombre ?? '').trim();
    const descripcion = (this.form.value.descripcion ?? '').trim();
    const id = this.editandoId();

    const conSede = this.tieneSede();
    const peticion$ = id
      ? conSede
        ? this.catalogoService.actualizarCategoria(id, { nombre, descripcion })
        : this.catalogoService.actualizarCategoriaGlobal(id, { nombre, descripcion })
      : conSede
        ? this.catalogoService.crearCategoria({ nombre, descripcion: descripcion || undefined })
        : this.catalogoService.crearCategoriaGlobal({ nombre, descripcion: descripcion || undefined });

    peticion$.subscribe({
      next: () => {
        this.mostrarExito(id ? 'Categoría actualizada.' : 'Categoría creada.');
        this.cerrarFormulario();
      },
      // El mensaje ya queda en `errorCategorias` y el modal sigue abierto para
      // corregir el nombre sin volver a escribirlo todo.
      error: () => undefined,
    });
  }

  async alternarEstado(categoria: CategoriaServicio): Promise<void> {
    if (!this.puedeGestionar()) return;

    const confirmado = await this.confirmDialog.confirm({
      titulo: categoria.activa ? 'Desactivar categoría' : 'Reactivar categoría',
      mensaje: categoria.activa
        ? `¿Desactivar «${categoria.nombre}»? Dejará de mostrarse en el catálogo del cliente, pero no se borra ni se pierden los servicios que cuelgan de ella.`
        : `¿Reactivar «${categoria.nombre}»? Volverá a mostrarse en el catálogo junto con sus servicios.`,
      textoConfirmar: categoria.activa ? 'Sí, desactivar' : 'Sí, reactivar',
      tono: categoria.activa ? 'peligro' : 'primario',
      icono: categoria.activa ? 'pi pi-ban' : 'pi pi-replay',
    });
    if (!confirmado) return;

    this.procesandoId.set(categoria.id);
    this.actualizarCategoria(categoria.id, { activa: !categoria.activa }).subscribe({
      next: () => {
        this.procesandoId.set(null);
        this.mostrarExito(
          categoria.activa ? 'Categoría desactivada.' : 'Categoría reactivada.',
        );
      },
      error: () => this.procesandoId.set(null),
    });
  }

  /**
   * T-21 · borrado real, solo para categorías que ningún servicio usa. Si el
   * backend responde 409 `CATEGORIA_CON_SERVICIOS`, en vez de dejar el error
   * genérico se guarda la cuenta y la fila ofrece «Desactivar en su lugar».
   */
  async eliminar(categoria: CategoriaServicio): Promise<void> {
    if (!this.puedeGestionar()) return;

    const confirmado = await this.confirmDialog.confirm({
      titulo: 'Eliminar categoría',
      mensaje: `¿Eliminar «${categoria.nombre}»? Solo es posible si ningún servicio la usa. Si la usan, podrás desactivarla en su lugar.`,
      textoConfirmar: 'Sí, eliminar',
      tono: 'peligro',
      icono: 'pi pi-trash',
    });
    if (!confirmado) return;

    this.bloqueoBorrado.set(null);
    this.eliminandoId.set(categoria.id);

    this.eliminarCategoria(categoria.id).subscribe({
      next: () => {
        this.eliminandoId.set(null);
        this.mostrarExito('Categoría eliminada.');
      },
      error: (error) => {
        this.eliminandoId.set(null);
        const cuerpo = error?.error ?? {};

        if (error?.status === 409 && cuerpo.codigo === 'CATEGORIA_CON_SERVICIOS') {
          // El aviso vive en la fila; el banner de arriba repetiría el mensaje.
          this.catalogoService.errorCategorias.set(null);
          this.bloqueoBorrado.set({
            id: categoria.id,
            nombre: categoria.nombre,
            servicios: Number(cuerpo.servicios ?? categoria.serviciosActivos ?? 0),
          });
        }
      },
    });
  }

  /** El 409 ya explicó por qué no se borra: aquí solo se aplica el camino normal. */
  desactivarEnSuLugar(): void {
    const bloqueo = this.bloqueoBorrado();
    if (!bloqueo || !this.puedeGestionar()) return;

    this.procesandoId.set(bloqueo.id);
    this.actualizarCategoria(bloqueo.id, { activa: false }).subscribe({
      next: () => {
        this.procesandoId.set(null);
        this.bloqueoBorrado.set(null);
        this.mostrarExito('Categoría desactivada.');
      },
      error: () => this.procesandoId.set(null),
    });
  }

  private actualizarCategoria(
    id: string,
    dto: { nombre?: string; descripcion?: string; activa?: boolean },
  ) {
    return this.tieneSede()
      ? this.catalogoService.actualizarCategoria(id, dto)
      : this.catalogoService.actualizarCategoriaGlobal(id, dto);
  }

  private eliminarCategoria(id: string) {
    return this.tieneSede()
      ? this.catalogoService.eliminarCategoria(id)
      : this.catalogoService.eliminarCategoriaGlobal(id);
  }

  private mostrarExito(mensaje: string): void {
    this.toast.success(mensaje, 'Categorías');
  }
}
