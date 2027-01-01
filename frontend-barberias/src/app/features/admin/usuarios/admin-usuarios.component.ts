import {
  AfterViewInit,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { CommonModule, DatePipe } from '@angular/common';
import { RolLabelPipe } from '../../../shared/pipes/rol-label.pipe';
import { mensajeDeError } from '../../../core/utils/error-message';
import {
  adminActualDe,
  codigoDeError,
  type AdminActualSede,
} from '../../../core/utils/errores';
import { FormsModule } from '@angular/forms';
import type { Subscription } from 'rxjs';
import {
  BarberiaOpcion,
  CrearUsuarioRequest,
  EliminacionPreview,
  ROLES_PLATAFORMA,
  RolDeUsuario,
  RolPlataforma,
  SedeAfectada,
  UsuarioAuditoriaEvento,
  UsuarioListResponse,
  UsuariosService,
} from '../../../core/services/usuarios.service';
import { AuthService } from '../../../auth/auth.service';
import { ModalShellComponent } from '../../../shared/ui/modal-shell/modal-shell.component';
import { ToastService } from '../../../shared/ui/toast/toast.service';

/** Tope del backend (`CambiarEstadoCuentaDto`): 500 caracteres. */
const MOTIVO_MAXIMO = 500;

/** Mismo mínimo que `/auth/register` y que `CrearUsuarioPlataformaDto`. */
const PASSWORD_MINIMO = 8;

/**
 * F8 / T-81 · espera del buscador antes de escribir la URL y pedir la página.
 * Sin ella, cada tecla sería una navegación y una consulta a la base.
 */
const DEBOUNCE_BUSQUEDA_MS = 500;

type FiltroEstado = 'TODOS' | 'ACTIVO' | 'SUSPENDIDO' | 'PENDIENTE_VERIFICACION';
type FiltroRol = 'TODOS' | RolPlataforma;

/** Fase 2 · una sede con TODOS los roles que la cuenta tiene en ella. */
interface TarjetaSede {
  barberiaId: string;
  barberiaNombre: string | null;
  vinculos: RolDeUsuario[];
}

/**
 * Gestión de usuarios de la PLATAFORMA.
 *
 * Consume las cuatro rutas que el backend declara `@Roles('ADMINISTRADOR')`:
 * listado, alta, cambio de estado e historial de auditoría. La pantalla es
 * transversal (sin `tenantGuard`), igual que la bandeja de vinculaciones.
 *
 * Los KPIs y los filtros son `computed()` sobre la señal de usuarios: una sola
 * fuente de verdad y cero estado duplicado. Los dos formularios (alta y cambio
 * de estado) viven en señales porque su error pertenece al modal, no a la
 * tabla; el error de una operación nunca ensucia el listado.
 */
@Component({
  selector: 'app-admin-usuarios',
  standalone: true,
  imports: [CommonModule, DatePipe, FormsModule, ModalShellComponent, RolLabelPipe],
  template: `
    <div class="w-full space-y-6 bg-ambient-mesh">
      <!-- Header -->
      <div class="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div
            class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-semibold uppercase tracking-wider mb-1"
          >
            <i class="pi pi-shield text-xs"></i>
            <span>Administración de plataforma</span>
          </div>
          <h2 class="text-3xl font-display font-bold text-white">
            Gestión de <span class="gold-gradient-text">Usuarios</span>
          </h2>
          <p class="text-sm text-zinc-400">
            Todas las cuentas de la plataforma, de la más reciente a la más antigua
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <button
            type="button"
            (click)="abrirCreacion()"
            class="btn-icono rounded-xl px-5 py-2.5 text-xs font-bold text-zinc-950 gold-gradient-bg shadow-[0_4px_16px_rgba(212,175,55,0.25)] transition-all hover:brightness-110 sm:text-sm"
            aria-label="Nuevo usuario"
            title="Nuevo usuario"
          >
            <i class="pi pi-plus" aria-hidden="true"></i>
            <span class="btn-icono__texto">Nuevo Usuario</span>
          </button>
          <button
            type="button"
            (click)="recargar()"
            class="btn-icono rounded-xl border border-zinc-700/60 bg-zinc-900/80 px-4 py-2.5 text-xs font-semibold text-zinc-300 transition-all hover:border-amber-500/40 hover:text-amber-300 sm:text-sm"
            aria-label="Refrescar usuarios"
            title="Refrescar usuarios"
          >
            <i class="pi pi-refresh" [class.pi-spin]="service.isLoading()" aria-hidden="true"></i>
            <span class="btn-icono__texto">Refrescar</span>
          </button>
        </div>
      </div>

      @if (service.error()) {
        <div
          class="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm flex items-center gap-2"
        >
          <i class="pi pi-exclamation-triangle"></i> {{ service.error() }}
        </div>
      }

      <!-- KPIs -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="card p-4 rounded-2xl border border-white/5">
          <div class="flex items-center justify-between">
            <p class="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold">
              Total de usuarios
            </p>
            <div
              class="w-9 h-9 rounded-xl bg-zinc-800 border border-zinc-700 flex items-center justify-center text-zinc-300"
            >
              <i class="pi pi-users text-sm"></i>
            </div>
          </div>
          <p class="text-2xl font-bold text-white mt-2">{{ totalUsuarios() }}</p>
          <p class="text-[11px] text-zinc-400 mt-1">Cuentas registradas</p>
          <div class="mt-2 h-1.5 rounded-full bg-transparent" aria-hidden="true"></div>
        </div>

        <div class="card p-4 rounded-2xl border border-white/5">
          <div class="flex items-center justify-between">
            <p class="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold">
              Cuentas activas
            </p>
            <div
              class="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-400"
            >
              <i class="pi pi-check-circle text-sm"></i>
            </div>
          </div>
          <p class="text-2xl font-bold text-emerald-400 mt-2">{{ totalActivos() }}</p>
          <div class="mt-2 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
            <div class="h-full bg-emerald-500" [style.width.%]="porcentajeActivos()"></div>
          </div>
        </div>

        <div class="card p-4 rounded-2xl border border-white/5">
          <div class="flex items-center justify-between">
            <p class="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold">
              Cuentas suspendidas
            </p>
            <div
              class="w-9 h-9 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-center text-rose-400"
            >
              <i class="pi pi-ban text-sm"></i>
            </div>
          </div>
          <p class="text-2xl font-bold text-rose-400 mt-2">{{ totalSuspendidos() }}</p>
          <div class="mt-2 h-1.5 rounded-full bg-zinc-800 overflow-hidden">
            <div class="h-full bg-rose-500" [style.width.%]="porcentajeSuspendidos()"></div>
          </div>
        </div>

        <div class="card p-4 rounded-2xl border border-white/5">
          <div class="flex items-center justify-between">
            <p class="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold">
              Distribución por roles
            </p>
            <div class="w-9 h-9 rounded-xl bg-zinc-800 border border-zinc-700 flex items-center justify-center text-zinc-300">
              <i class="pi pi-chart-bar text-sm"></i>
            </div>
          </div>
          <p class="text-2xl font-bold text-white mt-2">{{ distribucionRoles().length }}</p>
          <div class="mt-2 space-y-1.5">
            @for (fila of distribucionRoles(); track fila.rol) {
              <div class="flex items-center justify-between text-xs">
                <span class="text-zinc-400 break-words min-w-0">{{ fila.rol | rolLabel }}</span>
                <span class="font-bold text-zinc-100 ml-2">{{ fila.total }}</span>
              </div>
            }
          </div>
          <div class="mt-2 h-1.5 rounded-full bg-transparent" aria-hidden="true"></div>
        </div>
      </div>

      <!-- Filtros -->
      <div
        class="card rounded-2xl border border-white/10 p-4 flex flex-col lg:flex-row lg:items-center gap-3"
      >
        <div class="relative flex-1">
          <i class="pi pi-search absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 text-xs"></i>
          <input
            #buscarUsuarios
            [ngModel]="busqueda()"
            (ngModelChange)="alCambiarBusqueda($event)"
            (focus)="programarDescarteAutofill()"
            (click)="programarDescarteAutofill()"
            (beforeinput)="marcarEscrituraBusqueda()"
            (paste)="marcarEscrituraBusqueda()"
            (cut)="marcarEscrituraBusqueda()"
            (compositionstart)="marcarEscrituraBusqueda()"
            id="buscar-usuarios-plataforma"
            name="q-buscar-usuarios"
            type="search"
            inputmode="search"
            autocomplete="one-time-code"
            aria-label="Buscar usuarios"
            autocapitalize="none"
            autocorrect="off"
            spellcheck="false"
            data-lpignore="true"
            data-1p-ignore="true"
            placeholder="Buscar usuario…"
            class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl pl-9 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 transition-colors [&::-webkit-search-cancel-button]:hidden"
          />
        </div>

        <select
          [ngModel]="filtroEstado()"
          (ngModelChange)="alCambiarEstado($event)"
          name="filtroEstado"
          aria-label="Filtrar por estado"
          class="bg-zinc-950 border border-zinc-700/60 rounded-xl px-3 py-2.5 text-xs text-zinc-200 focus:outline-none focus:border-amber-500 transition-colors"
        >
          <option ngValue="TODOS">Todos los estados</option>
          <option ngValue="ACTIVO">Activos</option>
          <option ngValue="PENDIENTE_VERIFICACION">Pendientes de verificación</option>
          <option ngValue="SUSPENDIDO">Suspendidos</option>
        </select>

        <select
          [ngModel]="filtroRol()"
          (ngModelChange)="alCambiarFiltroRol($event)"
          name="filtroRol"
          aria-label="Filtrar por rol"
          class="bg-zinc-950 border border-zinc-700/60 rounded-xl px-3 py-2.5 text-xs text-zinc-200 focus:outline-none focus:border-amber-500 transition-colors"
        >
          <option ngValue="TODOS">Todos los roles</option>
          @for (rol of ROLES_PLATAFORMA; track rol) {
            <option [ngValue]="rol">{{ rol | rolLabel }}</option>
          }
        </select>

        <button
          type="button"
          (click)="limpiarFiltros()"
          class="btn-icono rounded-xl bg-white/5 px-3 py-2.5 text-xs font-medium text-zinc-400 transition-colors hover:bg-white/10"
          aria-label="Limpiar filtros"
          title="Limpiar filtros"
        >
          <i class="pi pi-filter-slash" aria-hidden="true"></i>
          <span class="btn-icono__texto">Limpiar</span>
        </button>
      </div>

      <!-- Estado de carga -->
      @if (service.isLoading() && service.usuarios().length === 0) {
        <div class="card rounded-3xl border border-white/10 p-10 text-center space-y-3" role="status" aria-live="polite">
          <div class="w-14 h-14 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <i class="pi pi-spin pi-spinner text-xl" aria-hidden="true"></i>
          </div>
          <h3 class="text-lg font-bold text-white">Cargando usuarios de la plataforma</h3>
          <p class="text-sm text-zinc-400 max-w-md mx-auto">
            Consultando las cuentas registradas. Tarda solo un momento.
          </p>
        </div>
      }

      <!-- Tarjeta de cuenta seleccionada -->
      @if (tarjetaCuenta()) {
        <div class="card rounded-3xl p-5 border border-amber-500/30 space-y-3">
          <div class="flex items-center justify-between gap-3">
            <h3 class="text-lg font-bold text-white">Tarjeta de cuenta</h3>
            <button type="button" (click)="cerrarTarjeta()" aria-label="Cerrar tarjeta de cuenta" class="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/5 hover:text-white">
              <i class="pi pi-times" aria-hidden="true"></i>
            </button>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
            <div><span class="text-zinc-400">Nombre:</span> <span class="text-white font-bold">{{ tarjetaCuenta().nombreCompleto }}</span></div>
            <div><span class="text-zinc-400">Correo:</span> <span class="text-white">{{ enmascararCorreo(tarjetaCuenta().correo) }}</span></div>
            <div><span class="text-zinc-400">Estado:</span> <span class="text-white">{{ tarjetaCuenta().estadoCuenta }}</span></div>
            <div><span class="text-zinc-400">Alta:</span> <span class="text-white">{{ tarjetaCuenta().fechaRegistro ? (tarjetaCuenta().fechaRegistro | date:'dd/MM/yyyy') : '—' }}</span></div>
            <div><span class="text-zinc-400">Límite de sedes:</span> <span class="text-white font-bold">{{ tarjetaCuenta().limiteSedes }}</span></div>
            <div><span class="text-zinc-400">Sedes activas:</span> <span class="text-white">{{ tarjetaCuenta().sedesActivasCount }}</span></div>
          </div>
          <div>
            <p class="text-xs text-zinc-400 uppercase tracking-widest mb-1">Sedes donde es admin activo</p>
            @if (tarjetaCuenta().sedesAdminActivas.length === 0) {
              <p class="text-xs text-zinc-400">Ninguna</p>
            } @else {
              <ul class="text-xs text-white space-y-1">
                @for (s of tarjetaCuenta().sedesAdminActivas; track s.id) {
                  <li>{{ s.nombre }} — {{ s.estado }}</li>
                }
              </ul>
            }
          </div>
          <div class="flex gap-2 pt-1">
            @if ((tarjetaCuenta().limiteSedes ?? 1) <= 1) {
              <button
                type="button"
                (click)="abrirOtorgarLimite()"
                class="btn-icono rounded-xl px-3 py-1.5 text-xs font-bold text-zinc-950 gold-gradient-bg transition-all hover:brightness-110"
                aria-label="Otorgar permiso de sedes"
                title="Otorgar permiso de sedes"
              >
                <i class="pi pi-plus-circle" aria-hidden="true"></i>
                <span class="btn-icono__texto">Otorgar permiso de sedes</span>
              </button>
            } @else {
              <button
                type="button"
                (click)="abrirRevocarLimite()"
                class="btn-icono rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white transition-all hover:bg-rose-500"
                aria-label="Revocar permiso de sedes"
                title="Revocar permiso de sedes"
              >
                <i class="pi pi-times-circle" aria-hidden="true"></i>
                <span class="btn-icono__texto">Revocar permiso de sedes</span>
              </button>
            }
          </div>
          <div class="text-xs text-zinc-400">
            @if (tarjetaCuenta().limiteOtorgadoPor) {
              Otorgado por {{ tarjetaCuenta().limiteOtorgadoPor.nombreCompleto }}
              el {{ tarjetaCuenta().limiteOtorgadoAt ? (tarjetaCuenta().limiteOtorgadoAt | date:'dd/MM/yyyy') : '—' }}.
              Motivo: {{ tarjetaCuenta().limiteMotivo }}
            } @else {
              Límite por defecto (1).
            }
          </div>
        </div>
      }

      <!-- Modal: permiso de sedes (límite) -->
      @if (limiteModalAbierto()) {
        <app-modal-shell
          [visible]="true"
          [titulo]="limiteEsRevocacion() ? 'Revocar permiso de sedes' : 'Otorgar permiso de sedes'"
          [subtitulo]="tarjetaCuenta()?.nombreCompleto"
          [icono]="limiteEsRevocacion() ? 'pi pi-times-circle' : 'pi pi-plus-circle'"
          [tono]="limiteEsRevocacion() ? 'peligro' : 'primario'"
          [cerrarBloqueado]="limiteProcesando()"
          (cerrar)="cerrarLimiteModal()">
          <div class="space-y-3">
            <div>
              <label class="block text-xs font-semibold text-zinc-400 mb-1.5">Nuevo límite de sedes</label>
              <input
                type="number"
                min="1"
                [ngModel]="limiteNuevo()"
                (ngModelChange)="limiteNuevo.set($event)"
                class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label class="block text-xs font-semibold text-zinc-400 mb-1.5">Motivo (mín. 10 caracteres)</label>
              <textarea
                [(ngModel)]="limiteMotivoTexto"
                name="limiteMotivo"
                rows="3"
                [maxlength]="MOTIVO_MAXIMO"
                [disabled]="limiteProcesando()"
                class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                placeholder="Explica por qué se otorga o revoca el permiso"
              ></textarea>
              <p class="text-[11px] mt-1.5" [ngClass]="limiteMotivoValido() ? 'text-zinc-400' : 'text-rose-400'">
                Obligatorio · {{ limiteMotivoTexto().trim().length }}/500 caracteres (mín. 10)
              </p>
            </div>
            <div>
              <label class="block text-xs font-semibold text-zinc-400 mb-1.5">Contraseña del administrador</label>
              <input
                type="password"
                [(ngModel)]="limitePasswordTexto"
                name="limitePassword"
                [disabled]="limiteProcesando()"
                class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                placeholder="Tu contraseña"
              />
            </div>
            @if (limiteError()) {
              <div class="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
                <i class="pi pi-exclamation-triangle"></i> {{ limiteError() }}
              </div>
            }
            <div class="flex gap-3 pt-2 border-t border-zinc-800">
              <button
                (click)="cerrarLimiteModal()"
                [disabled]="limiteProcesando()"
                class="flex-1 py-2.5 px-4 rounded-xl text-xs font-medium text-zinc-400 bg-white/5 hover:bg-white/10 disabled:opacity-40 transition-colors"
              >Cancelar</button>
              <button
                (click)="confirmarLimite()"
                [disabled]="!limiteMotivoValido() || limiteProcesando()"
                class="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-white disabled:opacity-40 transition-all flex items-center justify-center gap-2"
                [ngClass]="limiteEsRevocacion() ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'"
              >
                <i class="pi" [ngClass]="limiteProcesando() ? 'pi-spin pi-spinner' : 'pi-check'"></i>
                <span>Confirmar</span>
              </button>
            </div>
          </div>
        </app-modal-shell>
      }

      <!-- Tabla -->
      @if (!service.isLoading() || service.usuarios().length > 0) {
        <div class="card rounded-3xl overflow-hidden border border-white/10 shadow-xl">
          <div class="flex items-center justify-between px-5 py-4 border-b border-white/5">
            <p class="text-xs text-zinc-400">
              Mostrando <span class="font-bold text-white">{{ usuariosPagina().length }}</span> de
              <span class="font-bold text-white">{{ totalFiltrado() }}</span>
              {{ totalFiltrado() === 1 ? 'cuenta' : 'cuentas' }}
              @if (hayFiltros()) {
                <span class="text-zinc-400">· filtradas de {{ totalUsuarios() }}</span>
              }
            </p>
          </div>

          <!-- Móvil: una tarjeta por usuario, con el nombre completo y las 5 acciones visibles -->
          <div class="sm:hidden divide-y divide-white/5">
            @for (usuario of usuariosPagina(); track usuario.id) {
              <article class="p-4 space-y-3">
                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0 flex-1">
                    <h3 class="text-sm font-bold leading-snug text-white break-words">
                      {{ usuario.nombreCompleto }}
                    </h3>
                    <p class="mt-0.5 text-[11px] text-zinc-300 break-all">{{ usuario.correo }}</p>
                    @if (usuario.telefono) {
                      <p class="mt-0.5 font-mono text-[11px] text-zinc-400">{{ usuario.telefono }}</p>
                    }
                  </div>
                  <span
                    class="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] font-bold uppercase tracking-wider"
                    [ngClass]="claseEstado(usuario.estadoCuenta)"
                  >
                    <i class="pi" [ngClass]="iconoEstado(usuario.estadoCuenta)"></i>
                    {{ etiquetaEstado(usuario.estadoCuenta) }}
                  </span>
                </div>

                <div class="flex flex-wrap items-center gap-1.5">
                  @if (usuario.roles.length > 0) {
                    @for (rol of usuario.roles; track rol) {
                      <span
                        class="whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider"
                        [ngClass]="claseRol(rol)"
                      >
                        {{ rol | rolLabel }}
                      </span>
                    }
                  } @else {
                    <span class="text-[11px] text-zinc-400">Sin rol</span>
                  }
                  <span class="ml-auto text-[11px] text-zinc-400">
                    Alta: {{ usuario.fechaRegistro ? (usuario.fechaRegistro | date: 'dd/MM/yyyy') : '—' }}
                  </span>
                </div>

                <div class="grid grid-cols-6 gap-1.5" aria-label="Acciones del usuario">
                  <button
                    type="button"
                    (click)="abrirHistorial(usuario)"
                    [attr.aria-label]="'Historial de ' + usuario.nombreCompleto"
                    class="col-span-2 flex items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2 py-2 text-[11px] font-semibold text-zinc-200 transition-all hover:border-amber-500/40 hover:text-amber-300"
                  >
                    <i class="pi pi-history" aria-hidden="true"></i> Historial
                  </button>
                  <button
                    type="button"
                    (click)="verTarjeta(usuario)"
                    [attr.aria-label]="'Tarjeta de ' + usuario.nombreCompleto"
                    class="col-span-2 flex items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2 py-2 text-[11px] font-semibold text-zinc-200 transition-all hover:border-amber-500/40 hover:text-amber-300"
                  >
                    <i class="pi pi-id-card" aria-hidden="true"></i> Tarjeta
                  </button>
                  <button
                    type="button"
                    (click)="abrirRoles(usuario)"
                    [attr.aria-label]="'Roles de ' + usuario.nombreCompleto"
                    class="col-span-2 flex items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2 py-2 text-[11px] font-semibold text-zinc-200 transition-all hover:border-amber-500/40 hover:text-amber-300"
                  >
                    <i class="pi pi-shield" aria-hidden="true"></i> Roles
                  </button>
                  <button
                    type="button"
                    (click)="abrirModal(usuario)"
                    [attr.aria-label]="'Cambiar estado de ' + usuario.nombreCompleto"
                    class="col-span-3 flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-2 text-[11px] font-semibold text-amber-300 transition-all hover:bg-amber-500/20"
                  >
                    <i class="pi pi-sync" aria-hidden="true"></i> Cambiar estado
                  </button>
                  @if (puedeEliminarUsuario(usuario)) {
                    <button
                      type="button"
                      (click)="abrirEliminacion(usuario)"
                      [attr.aria-label]="'Eliminar a ' + usuario.nombreCompleto"
                      class="col-span-3 flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-2 text-[11px] font-semibold text-rose-300 transition-all hover:bg-rose-500/20"
                    >
                      <i class="pi pi-trash" aria-hidden="true"></i> Eliminar
                    </button>
                  } @else {
                    <button
                      type="button"
                      disabled
                      class="col-span-3 flex items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800/40 px-2 py-2 text-[11px] font-semibold text-zinc-500"
                    >
                      <i class="pi pi-trash" aria-hidden="true"></i> Eliminar
                    </button>
                  }
                </div>
              </article>
            }
          </div>

          <!-- Escritorio: tabla completa (sin cambios) -->
          <div class="hidden sm:block overflow-x-auto pb-2" (scroll)="cerrarMenuAcciones()">
            <!--
              La tabla conserva un ancho mínimo para que las columnas no se
              compriman; si no cabe, el contenedor desplaza horizontalmente
              sin desbordar la página ni cortar el texto.
            -->
            <table class="w-full min-w-[900px] table-fixed text-left border-collapse text-xs">
              <thead>
                <tr class="border-b border-white/5 bg-zinc-900/60">
                  <th class="p-3 font-bold text-amber-400 uppercase tracking-widest whitespace-nowrap">
                    Nombre
                  </th>
                  <th class="p-3 font-bold text-amber-400 uppercase tracking-widest whitespace-nowrap w-[120px]">
                    Estado
                  </th>
                  <th class="p-3 font-bold text-amber-400 uppercase tracking-widest whitespace-nowrap w-[160px] hidden xl:table-cell">
                    Fecha de Registro
                  </th>
                  <th class="p-3 font-bold text-amber-400 uppercase tracking-widest whitespace-nowrap w-[240px]">
                    Roles
                  </th>
                  <th class="p-2 sm:p-3 font-bold text-amber-400 uppercase tracking-widest text-right whitespace-nowrap w-[200px] sticky right-0 z-10">
                    Acciones
                  </th>
                </tr>
              </thead>
              <tbody class="divide-y divide-white/5">
                @for (usuario of usuariosPagina(); track usuario.id) {
                  <tr class="hover:bg-white/5 transition-colors group">
                    <td class="p-3 align-top overflow-hidden">
                      <div class="font-bold text-white truncate" [title]="usuario.nombreCompleto">
                        {{ usuario.nombreCompleto }}
                      </div>
                      <div class="text-[11px] text-zinc-300 truncate" [title]="usuario.correo">
                        {{ usuario.correo }}
                      </div>
                      @if (usuario.telefono) {
                        <div class="text-[11px] text-zinc-400 font-mono truncate hidden xl:block">
                          {{ usuario.telefono }}
                        </div>
                      }
                    </td>
                    <td class="p-3 align-top">
                      <span
                        class="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border inline-flex items-center gap-1.5"
                        [ngClass]="claseEstado(usuario.estadoCuenta)"
                      >
                        <i class="pi" [ngClass]="iconoEstado(usuario.estadoCuenta)"></i>
                        {{ etiquetaEstado(usuario.estadoCuenta) }}
                      </span>
                    </td>
                    <td class="p-3 align-top text-zinc-400 whitespace-nowrap hidden xl:table-cell">
                      {{ usuario.fechaRegistro ? (usuario.fechaRegistro | date: 'dd MMM yyyy') : '—' }}
                    </td>
                    <td class="p-3 align-top min-w-0">
                      @if (usuario.roles.length > 0) {
                        <div class="flex flex-col items-start gap-1">
                          @for (rol of usuario.roles; track rol) {
                            <span
                              class="whitespace-nowrap text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full border inline-block"
                              [ngClass]="claseRol(rol)"
                              [title]="rol | rolLabel"
                            >
                              {{ rol | rolLabel }}
                            </span>
                          }
                        </div>
                      } @else {
                        <span class="text-zinc-400">—</span>
                      }
                    </td>
                    <td class="p-2 sm:p-3 sticky right-0 z-10 align-top">
                      <div class="flex items-center justify-end gap-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          (click)="abrirHistorial(usuario)"
                          [attr.aria-label]="'Historial de ' + usuario.nombreCompleto"
                          title="Historial"
                          class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800/80 text-zinc-300 transition-all hover:border-amber-500/40 hover:text-amber-300"
                        >
                          <i class="pi pi-history text-[11px]" aria-hidden="true"></i>
                        </button>
                        <button
                          type="button"
                          (click)="verTarjeta(usuario)"
                          [attr.aria-label]="'Tarjeta de ' + usuario.nombreCompleto"
                          title="Tarjeta"
                          class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800/80 text-zinc-300 transition-all hover:border-amber-500/40 hover:text-amber-300"
                        >
                          <i class="pi pi-id-card text-[11px]" aria-hidden="true"></i>
                        </button>
                        <!--
                          I-05 · gestión de roles. Abre el detalle por sede: los
                          roles de barbería NO se pueden tocar sin saber en qué
                          sede están, y el rol global de administrador es el
                          único que se concede desde plataforma.
                        -->
                        <button
                          type="button"
                          (click)="abrirRoles(usuario)"
                          [attr.aria-label]="'Roles de ' + usuario.nombreCompleto"
                          title="Roles"
                          class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800/80 text-zinc-300 transition-all hover:border-amber-500/40 hover:text-amber-300"
                        >
                          <i class="pi pi-shield text-[11px]" aria-hidden="true"></i>
                        </button>
                        <button
                          type="button"
                          (click)="abrirMenuAcciones(usuario, $event)"
                          [attr.aria-label]="'Más acciones de ' + usuario.nombreCompleto"
                          [attr.aria-expanded]="menuAccionesAbierto()?.usuario?.id === usuario.id"
                          aria-haspopup="menu"
                          title="Más acciones"
                          class="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-800/80 text-zinc-300 transition-all hover:border-amber-500/40 hover:text-amber-300"
                        >
                          <i class="pi pi-ellipsis-v text-[11px]" aria-hidden="true"></i>
                        </button>
                      </div>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <!--
            F8 / T-81 · paginación de servidor. La URL manda (?page=2):
            Anterior, Siguiente y los números navegan, y la suscripción a los
            query params es la que pide la página al backend. Los KPI no viven
            aquí: miden la plataforma entera, no la página visible.
          -->
          @if (totalPaginas() > 1) {
            <div class="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 sm:px-5 py-4 border-t border-white/5">
              <p class="text-xs text-zinc-400">
                Página <span class="font-bold text-white">{{ paginaActual() }}</span> de
                <span class="font-bold text-white">{{ totalPaginas() }}</span>
              </p>
              <div class="flex max-w-full flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  (click)="irAPagina(paginaActual() - 1)"
                  [disabled]="paginaActual() === 1"
                  aria-label="Página anterior"
                  class="btn-icono rounded-lg bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <i class="pi pi-chevron-left" aria-hidden="true"></i>
                  <span class="btn-icono__texto">Anterior</span>
                </button>

                @for (numero of paginasVisibles(); track numero) {
                  <button
                    type="button"
                    (click)="irAPagina(numero)"
                    [attr.aria-current]="numero === paginaActual() ? 'page' : null"
                    [ngClass]="
                      numero === paginaActual()
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                        : 'bg-white/5 text-zinc-300 border-transparent hover:bg-white/10'
                    "
                    class="min-w-8 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors">
                    {{ numero }}
                  </button>
                }

                <button
                  type="button"
                  (click)="irAPagina(paginaActual() + 1)"
                  [disabled]="paginaActual() === totalPaginas()"
                  aria-label="Página siguiente"
                  class="btn-icono rounded-lg bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span class="btn-icono__texto">Siguiente</span>
                  <i class="pi pi-chevron-right" aria-hidden="true"></i>
                </button>
              </div>
            </div>
          }

          @if (totalFiltrado() === 0 && !hayFiltros()) {
            <div class="text-center py-20">
              <i class="pi pi-inbox text-5xl text-zinc-500 mb-4 block"></i>
              <p class="text-zinc-300 font-medium">No hay usuarios para mostrar.</p>
              <p class="text-xs text-zinc-400 mt-1">
                La bandeja se llena con cada alta de cuenta en la plataforma.
              </p>
            </div>
          } @else if (hayFiltros()) {
            <div class="text-center py-20">
              <i class="pi pi-filter-slash text-5xl text-zinc-500 mb-4 block"></i>
              <p class="text-zinc-300 font-medium">Ningún usuario coincide con los filtros.</p>
              <button
                type="button"
                (click)="limpiarFiltros()"
                class="btn-icono mt-3 rounded-lg px-3 py-1.5 text-xs font-semibold text-amber-400 hover:bg-amber-500/10 hover:text-amber-300"
                aria-label="Limpiar filtros"
                title="Limpiar filtros"
              >
                <i class="pi pi-filter-slash" aria-hidden="true"></i>
                <span class="btn-icono__texto">Limpiar filtros</span>
              </button>
            </div>
          }
        </div>
      }

      <!-- Modal: alta de usuario -->
      @if (creacionAbierta()) {
      <app-modal-shell
        [visible]="true"
        titulo="Nuevo usuario"
        subtitulo="Alta administrativa · la cuenta nace ACTIVA y queda auditada"
        icono="pi pi-user-plus"
        ancho="xl"
        [cerrarBloqueado]="creando()"
        (cerrar)="cerrarCreacion()">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div class="sm:col-span-2">
                  <label for="usuario-nombre" class="block text-xs font-semibold text-zinc-400 mb-1.5">
                    Nombre completo
                  </label>
                  <input
                    id="usuario-nombre"
                    [(ngModel)]="formNombre"
                    name="formNombre"
                    type="text"
                    maxlength="150"
                    [disabled]="creando()"
                    class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                    placeholder="Ana Pérez"
                  />
                </div>

                <div>
                  <label for="usuario-correo" class="block text-xs font-semibold text-zinc-400 mb-1.5">Correo</label>
                  <input
                    id="usuario-correo"
                    [(ngModel)]="formCorreo"
                    name="formCorreo"
                    type="email"
                    autocomplete="off"
                    autocapitalize="none"
                    autocorrect="off"
                    spellcheck="false"
                    maxlength="150"
                    [disabled]="creando()"
                    class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                    placeholder="ana@correo.com"
                  />
                </div>

                <div>
                  <label for="usuario-telefono" class="block text-xs font-semibold text-zinc-400 mb-1.5">Teléfono</label>
                  <input
                    id="usuario-telefono"
                    [ngModel]="formTelefono()"
                    (ngModelChange)="formTelefono.set(normalizarTelefonoEntrada($event))"
                    name="formTelefono"
                    type="tel"
                    inputmode="numeric"
                    autocomplete="tel-national"
                    maxlength="11"
                    [disabled]="creando()"
                    class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                    placeholder="8095550199"
                  />
                  @if (formTelefono().length === 10 && !telefonoValido()) {
                    <p class="text-[11px] text-rose-400 mt-1">
                      El teléfono debe empezar por 809, 829 o 849.
                    </p>
                  } @else {
                    <p class="text-[11px] text-zinc-500 mt-1">
                      Obligatorio · 10 dígitos con prefijo 809, 829 o 849
                    </p>
                  }
                </div>

                <div>
                  <label for="usuario-cedula" class="block text-xs font-semibold text-zinc-400 mb-1.5">
                    Cédula <span class="text-zinc-500 font-normal">(opcional)</span>
                  </label>
                  <input
                    id="usuario-cedula"
                    [ngModel]="formCedula()"
                    (ngModelChange)="formCedula.set(soloDigitos($event, 11))"
                    name="formCedula"
                    type="text"
                    inputmode="numeric"
                    maxlength="11"
                    [disabled]="creando()"
                    class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                    placeholder="00112345678"
                  />
                  @if (formCedula().length === 11 && !cedulaValida()) {
                    <p class="text-[11px] text-rose-400 mt-1">
                      La cédula no es válida: revisa el dígito verificador.
                    </p>
                  } @else {
                    <p class="text-[11px] text-zinc-500 mt-1">
                      Opcional · 11 dígitos con dígito verificador válido
                    </p>
                  }
                </div>

                <div>
                  <label for="usuario-password" class="block text-xs font-semibold text-zinc-400 mb-1.5">Contraseña</label>
                  <input
                    id="usuario-password"
                    [(ngModel)]="formPassword"
                    name="formPassword"
                    type="password"
                    autocomplete="new-password"
                    maxlength="72"
                    [disabled]="creando()"
                    class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                    placeholder="Mínimo 8, con letra y número"
                  />
                </div>

                <div>
                  <label for="usuario-rol" class="block text-xs font-semibold text-zinc-400 mb-1.5">Rol</label>
                  <select
                    id="usuario-rol"
                    [ngModel]="formRol()"
                    (ngModelChange)="alCambiarRol($event)"
                    name="formRol"
                    [disabled]="creando()"
                    class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-zinc-100 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                  >
                    @for (rol of ROLES_PLATAFORMA; track rol) {
                      <option [ngValue]="rol">{{ rol | rolLabel }}</option>
                    }
                  </select>
                </div>

                @if (formRol() === 'ADMIN_BARBERIA') {
                  <div class="sm:col-span-2 flex items-center gap-2">
                    <input
                      id="usuario-tambien-barbero"
                      type="checkbox"
                      [ngModel]="formTambienBarbero()"
                      (ngModelChange)="formTambienBarbero.set($event)"
                      [disabled]="creando()"
                    />
                    <label for="usuario-tambien-barbero" class="text-xs text-zinc-300">
                      También atiende como barbero
                    </label>
                  </div>
                }

                @if (rolPermiteSede()) {
                  <div>
                    <label for="usuario-barberia" class="block text-xs font-semibold text-zinc-400 mb-1.5">
                      Barbería
                      @if (rolRequiereSede()) {
                        <span class="text-rose-400">*</span>
                      } @else {
                        <span class="text-zinc-500 text-[10px] font-normal">(opcional)</span>
                      }
                    </label>
                    <select
                      id="usuario-barberia"
                      [ngModel]="formBarberiaId()"
                      (ngModelChange)="alCambiarSede($event)"
                      name="formBarberiaId"
                      [disabled]="creando() || cargandoBarberias()"
                      class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-zinc-100 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                    >
                      <option value="">
                        {{ cargandoBarberias() ? 'Cargando sedes…' : (rolRequiereSede() ? 'Elige una sede' : 'Sin sede (la creo yo al entrar)') }}
                      </option>
                      @for (barberia of barberias(); track barberia.id) {
                        <option [ngValue]="barberia.id">{{ barberia.nombre }}</option>
                      }
                    </select>
                    @if (!rolRequiereSede() && rolPermiteSede()) {
                      <p class="text-[11px] text-zinc-400 mt-1.5">
                        Si la dejas vacía, ese usuario crea su sede en su primer acceso y el rol de barbero se activa automáticamente al tenerla.
                      </p>
                    }
                    @if (errorBarberias()) {
                      <p class="text-[11px] text-rose-400 mt-1.5">{{ errorBarberias() }}</p>
                    }

                    @if (mensajeConflictoSede(); as mensajeConflicto) {
                      <div
                        id="usuario-sede-conflicto"
                        role="alert"
                        aria-live="polite"
                        data-testid="conflicto-admin-sede"
                        class="mt-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-[11px] flex items-start gap-2"
                      >
                        <i class="pi pi-exclamation-triangle mt-0.5"></i>
                        <span>
                          {{ mensajeConflicto }}
                          <span class="block mt-1 text-amber-300/80">
                            Elige otra sede o confirma el reemplazo del administrador actual.
                          </span>
                        </span>
                        <div class="mt-2 flex gap-2">
                          <button
                            type="button"
                            (click)="cerrarCreacion()"
                            class="px-2 py-1 rounded text-[10px] font-medium text-zinc-300 bg-white/5 hover:bg-white/10"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            (click)="confirmarReemplazoAdmin()"
                            [disabled]="creando()"
                            class="px-2 py-1 rounded text-[10px] font-bold text-zinc-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50"
                          >
                            {{ creando() ? 'Reemplazando…' : 'Confirmar reemplazo' }}
                          </button>
                        </div>
                      </div>
                    }
                  </div>
                }
              </div>

              <div class="p-3 rounded-xl bg-zinc-950/60 border border-zinc-800 text-[11px] text-zinc-400">
                <i class="pi pi-info-circle text-amber-400/80 mr-1"></i>
                {{ rolRequiereSede() ? 'Los roles de sede exigen barbería.' : 'Los roles globales (y el administrador de barbería) no se asignan a una sede al alta.' }}
                El correo, el teléfono y la cédula son únicos; la contraseña se guarda con bcrypt.
              </div>

              @if (errorCreacion()) {
                <div
                  class="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2"
                >
                  <i class="pi pi-exclamation-triangle"></i> {{ errorCreacion() }}
                </div>
              }

            <div modal-footer class="p-4 border-t border-zinc-800 flex gap-3 shrink-0">
              <button
                (click)="cerrarCreacion()"
                [disabled]="creando()"
                class="flex-1 py-2.5 px-4 rounded-xl text-xs font-medium text-zinc-400 bg-white/5 hover:bg-white/10 disabled:opacity-40 transition-colors"
              >
                Cancelar
              </button>
              <button
                (click)="confirmarCreacion()"
                [disabled]="!formularioValido() || creando() || (!!conflictoAdminSede() && !reemplazandoAdmin())"
                class="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-zinc-950 gold-gradient-bg hover:brightness-110 disabled:opacity-40 transition-all flex items-center justify-center gap-2"
              >
                <i class="pi" [ngClass]="creando() ? 'pi-spin pi-spinner' : 'pi-user-plus'"></i>
                <span>Crear usuario</span>
              </button>
            </div>
      </app-modal-shell>
      }

      <!-- Modal: cambiar el estado de la cuenta (D09/D24) -->
      @if (isModalOpen() && usuarioSeleccionado(); as usuario) {
        <app-modal-shell
          [visible]="true"
          [titulo]="'Cambiar estado de ' + usuario.nombreCompleto"
          [subtitulo]="usuario.correo"
          [icono]="iconoEstado(estadoDestino())"
          [tono]="estadoDestino() === 'SUSPENDIDO' ? 'peligro' : 'primario'"
          [cerrarBloqueado]="procesando()"
          (cerrar)="cerrarModal()">
              <div
                class="p-3.5 rounded-xl border text-xs flex items-start gap-2.5"
                [ngClass]="
                  estadoDestino() === 'SUSPENDIDO'
                    ? 'bg-rose-500/10 border-rose-500/20 text-rose-300'
                    : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
                "
              >
                <i
                  class="pi mt-0.5"
                  [ngClass]="estadoDestino() === 'SUSPENDIDO' ? 'pi-ban' : 'pi-replay'"
                ></i>
                <span>
                  La cuenta pasará de
                  <span class="font-bold">{{ etiquetaEstado(usuario.estadoCuenta) }}</span>
                  a
                  <span class="font-bold">{{ etiquetaEstado(estadoDestino()) }}</span>.
                  @if (estadoDestino() === 'SUSPENDIDO') {
                    Se cerrarán todas sus sesiones (los tokens ya emitidos dejan de valer).
                  } @else {
                    Podrá volver a iniciar sesión, pero las sesiones cerradas no se reabren.
                  }
                </span>
              </div>

              <div>
                <label for="usuario-motivo-cambio" class="block text-xs font-semibold text-zinc-400 mb-1.5">
                  Motivo del cambio
                </label>
                <textarea
                  id="usuario-motivo-cambio"
                  [(ngModel)]="motivoTexto"
                  name="motivo"
                  rows="3"
                  [maxlength]="MOTIVO_MAXIMO"
                  [disabled]="procesando()"
                  class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                  placeholder="Explica por qué se suspende o se reactiva esta cuenta"
                ></textarea>
                <p
                  class="text-[11px] mt-1.5"
                  [ngClass]="motivoValido() ? 'text-zinc-400' : 'text-rose-400'"
                >
                  Obligatorio · {{ motivoTexto().trim().length }}/{{ MOTIVO_MAXIMO }} caracteres
                </p>
              </div>

              @if (errorModal()) {
                <div
                  class="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2"
                >
                  <i class="pi pi-exclamation-triangle"></i> {{ errorModal() }}
                </div>
              }

              <div class="flex gap-3 pt-2 border-t border-zinc-800">
                <button
                  (click)="cerrarModal()"
                  [disabled]="procesando()"
                  class="flex-1 py-2.5 px-4 rounded-xl text-xs font-medium text-zinc-400 bg-white/5 hover:bg-white/10 disabled:opacity-40 transition-colors"
                >
                  Cancelar
                </button>
                <button
                  (click)="confirmarCambioEstado()"
                  [disabled]="!motivoValido() || procesando()"
                  class="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-white disabled:opacity-40 transition-all flex items-center justify-center gap-2"
                  [ngClass]="
                    estadoDestino() === 'SUSPENDIDO'
                      ? 'bg-rose-600 hover:bg-rose-500'
                      : 'bg-emerald-600 hover:bg-emerald-500'
                  "
                >
                  <i class="pi" [ngClass]="procesando() ? 'pi-spin pi-spinner' : 'pi-check'"></i>
                  <span>Confirmar</span>
                </button>
              </div>
        </app-modal-shell>
      }

      <!-- Modal: historial de auditoría de la cuenta -->
      @if (historialAbierto() && usuarioHistorial(); as usuario) {
        <app-modal-shell
          [visible]="true"
          titulo="Historial de la cuenta"
          [subtitulo]="usuario.nombreCompleto + ' · ' + usuario.correo"
          icono="pi pi-history"
          ancho="xl"
          (cerrar)="cerrarHistorial()">
              @if (cargandoHistorial()) {
                <div class="flex justify-center py-16">
                  <i class="pi pi-spin pi-spinner text-3xl text-amber-500"></i>
                </div>
              } @else if (errorHistorial()) {
                <div
                  class="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2"
                >
                  <i class="pi pi-exclamation-triangle"></i> {{ errorHistorial() }}
                </div>
              } @else if (eventos().length === 0) {
                <div class="text-center py-16">
                  <i class="pi pi-inbox text-4xl text-zinc-500 mb-3 block"></i>
                  <p class="text-zinc-300 font-medium text-sm">Sin eventos registrados.</p>
                  <p class="text-xs text-zinc-400 mt-1">
                    El alta, las suspensiones y las reactivaciones aparecen aquí.
                  </p>
                </div>
              } @else {
                <ol class="space-y-4">
                  @for (evento of eventos(); track evento.id) {
                    <li class="flex gap-3">
                      <div
                        class="w-9 h-9 shrink-0 rounded-xl border flex items-center justify-center"
                        [ngClass]="claseAccion(evento.accion)"
                      >
                        <i class="pi text-sm" [ngClass]="iconoAccion(evento.accion)"></i>
                      </div>
                      <div class="flex-1 border-b border-white/5 pb-3 min-w-0">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                          <p class="text-sm font-bold text-white">
                            {{ etiquetaAccion(evento.accion) }}
                          </p>
                          <p class="text-[11px] text-zinc-400">
                            {{ evento.creadoAt ? (evento.creadoAt | date: 'dd MMM yyyy · HH:mm') : '—' }}
                          </p>
                        </div>

                        <div class="flex flex-wrap items-center gap-2 mt-1.5">
                          @if (estadoResultante(evento); as estado) {
                            <span
                              class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border"
                              [ngClass]="claseEstado(estado)"
                            >
                              {{ estado }}
                            </span>
                          }
                          @if (sesionesCerradas(evento)) {
                            <span
                              class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-300 border border-rose-500/25"
                            >
                              Sesiones cerradas
                            </span>
                          }
                          @if (rolDelEvento(evento); as rol) {
                            <span
                              class="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full border inline-block"
                              [ngClass]="claseRol(rol)"
                              [title]="rol | rolLabel"
                            >
                              {{ rol | rolLabel }}
                            </span>
                          }
                        </div>

                        @if (evento.motivo) {
                          <p class="text-xs text-zinc-300 mt-2">
                            <span class="text-zinc-400">Motivo:</span> {{ evento.motivo }}
                          </p>
                        }

                        <p class="text-[11px] text-zinc-400 mt-1">
                          @if (evento.actor) {
                            Por {{ evento.actor.nombreCompleto }} · {{ evento.actor.correo }}
                          } @else {
                            Sistema
                          }
                        </p>
                      </div>
                    </li>
                  }
                </ol>
              }

            <div modal-footer class="p-4 border-t border-zinc-800 flex justify-end shrink-0">
              <button
                (click)="cerrarHistorial()"
                class="px-4 py-2.5 rounded-xl text-xs font-medium text-zinc-400 bg-white/5 hover:bg-white/10 transition-colors"
              >
                Cerrar
              </button>
            </div>
        </app-modal-shell>
      }

      <!--
        I-05 · Roles de la cuenta, por sede.

        Se listan los vínculos reales de usuario_roles con la sede a la que
        pertenecen, porque «ADMIN_BARBERIA» sin saber en qué sede no dice nada y
        no se puede editar. El rol global de administrador se concede o se
        retira aquí; los de sede se cambian en su propia fila.
      -->
      @if (rolesAbierto() && usuarioRoles(); as usuario) {
        <app-modal-shell
          [visible]="true"
          titulo="Roles de la cuenta"
          [subtitulo]="usuario.nombreCompleto + ' · ' + usuario.correo"
          icono="pi pi-shield"
          ancho="xl"
          [cerrarBloqueado]="procesandoRol()"
          (cerrar)="cerrarRoles()">
          @if (errorRoles()) {
            <div class="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-start gap-2">
              <i class="pi pi-exclamation-triangle mt-0.5"></i>
              <span>{{ errorRoles() }}</span>
            </div>
          }

          @if (esUsuarioActual(usuario)) {
            <div class="p-3 rounded-xl bg-zinc-800/60 border border-zinc-700/60 text-[11px] text-zinc-400">
              Esta es tu cuenta: el backend no permite cambiarte tu propio rol de
              plataforma.
            </div>
          }

          <!-- Rol global de plataforma -->
          <div class="rounded-2xl border border-amber-500/25 bg-amber-500/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="min-w-0">
              <p class="text-sm font-bold text-white flex items-center gap-2">
                <i class="pi pi-shield text-amber-400"></i>
                Administrador de plataforma
              </p>
              <p class="text-[11px] text-zinc-400 mt-0.5">
                Rol GLOBAL: no pertenece a ninguna sede y da acceso a toda la
                plataforma. Retirarlo cierra las sesiones abiertas de la cuenta.
              </p>
            </div>
            @if (esAdministradorPlataforma()) {
              <button
                (click)="retirarAdministrador()"
                [disabled]="procesandoRol() || esUsuarioActual(usuario)"
                class="px-4 py-2.5 rounded-xl text-xs font-bold text-rose-300 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap flex items-center gap-2">
                <i class="pi" [ngClass]="procesandoRol() ? 'pi-spin pi-spinner' : 'pi-times-circle'"></i>
                Retirar rol
              </button>
            } @else {
              <button
                (click)="concederAdministrador()"
                [disabled]="procesandoRol()"
                class="px-4 py-2.5 rounded-xl text-xs font-bold text-zinc-950 gold-gradient-bg disabled:opacity-40 transition-all whitespace-nowrap flex items-center gap-2">
                <i class="pi" [ngClass]="procesandoRol() ? 'pi-spin pi-spinner' : 'pi-check-circle'"></i>
                Conceder rol
              </button>
            }
          </div>

          <!-- Roles de sede -->
          <div class="space-y-2">
            <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Roles de sede
            </p>

            @if (rolesDeSede().length === 0) {
              <p class="text-xs text-zinc-400 p-3 rounded-xl bg-zinc-800/40 border border-zinc-700/50">
                Esta cuenta no está vinculada a ninguna sede. Los roles de sede se
                asignan desde Mi Personal, en la sede correspondiente.
              </p>
            } @else {
              <!--
                Fase 2 · UNA tarjeta por sede. Antes se pintaba una por vínculo, así
                que la cuenta dual (ADMIN_BARBERIA + BARBERO en la misma sede)
                mostraba dos tarjetas idénticas «Sede A E401» y parecía que había
                dos sedes. Los roles van como chips y cada vínculo conserva su
                fila de acciones (cambiar rol, revocar/reactivar).
              -->
              @for (tarjeta of tarjetasDeSede(); track tarjeta.barberiaId) {
                <div
                  class="rounded-2xl border border-zinc-700/60 bg-zinc-800/40 p-3 space-y-3"
                  data-testid="tarjeta-sede"
                >
                  <div class="flex items-start justify-between gap-3">
                    <p class="text-sm font-semibold text-white truncate">
                      {{ tarjeta.barberiaNombre ?? 'Sede' }}
                    </p>
                    @if (tarjeta.vinculos.length > 1) {
                      <span
                        class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-200 bg-amber-500/10 border border-amber-500/30"
                        data-testid="cuenta-dual"
                      >
                        Cuenta dual · {{ tarjeta.vinculos.length }} roles
                      </span>
                    }
                  </div>

                  <div class="flex flex-wrap items-center gap-1.5">
                    @for (vinculo of tarjeta.vinculos; track vinculo.id + ':chip') {
                      <span
                        class="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider border"
                        [ngClass]="
                          vinculo.estado === 'ACTIVO'
                            ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30'
                            : 'text-zinc-400 bg-white/5 border-white/10'
                        "
                      >
                        {{ vinculo.rolNombre | rolLabel }}
                      </span>
                    }
                  </div>

                  @for (vinculo of tarjeta.vinculos; track vinculo.id) {
                    <div
                      class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-t border-zinc-700/40 pt-2"
                    >
                      <p class="text-[11px] text-zinc-400">
                        {{ vinculo.rolNombre | rolLabel }}
                        <span
                          class="ml-1 font-semibold"
                          [class.text-emerald-400]="vinculo.estado === 'ACTIVO'"
                          [class.text-rose-400]="vinculo.estado !== 'ACTIVO'"
                        >· {{ vinculo.estado }}</span>
                      </p>

                      <div class="flex items-center gap-2 shrink-0">
                        <select
                          [value]="vinculo.rolNombre"
                          (change)="cambiarRolSede(vinculo, $any($event.target).value)"
                          [disabled]="procesandoRol()"
                          aria-label="Rol en la sede"
                          class="bg-zinc-950 border border-zinc-700/60 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500 disabled:opacity-50"
                        >
                          <option value="BARBERO">{{ 'BARBERO' | rolLabel }}</option>
                          <option value="ADMIN_BARBERIA">{{ 'ADMIN_BARBERIA' | rolLabel }}</option>
                        </select>
                        @if (vinculo.estado === 'ACTIVO') {
                          <button
                            (click)="revocarAccesoSede(vinculo)"
                            [disabled]="procesandoRol()"
                            class="px-3 py-2 rounded-xl text-xs font-semibold text-rose-300 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20 disabled:opacity-40 transition-colors whitespace-nowrap">
                            Revocar
                          </button>
                        } @else {
                          <button
                            (click)="reactivarAccesoSede(vinculo)"
                            [disabled]="procesandoRol()"
                            class="px-3 py-2 rounded-xl text-xs font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20 disabled:opacity-40 transition-colors whitespace-nowrap">
                            Reactivar
                          </button>
                        }
                      </div>
                    </div>
                  }
                </div>
              }
            }
          </div>

          <div modal-footer class="p-4 border-t border-zinc-800 flex justify-end shrink-0">
            <button
              (click)="cerrarRoles()"
              class="px-4 py-2.5 rounded-xl text-xs font-medium text-zinc-400 bg-white/5 hover:bg-white/10 transition-colors">
              Cerrar
            </button>
          </div>
        </app-modal-shell>
      }

      <!-- F7 / T-74 · eliminación real de la cuenta -->
      @if (eliminacionAbierta() && usuarioEliminar(); as usuario) {
        <app-modal-shell
          [visible]="true"
          [titulo]="'Eliminar a ' + usuario.nombreCompleto"
          [subtitulo]="usuario.correo"
          icono="pi pi-trash"
          tono="peligro"
          [cerrarBloqueado]="eliminando()"
          (cerrar)="cerrarEliminacion()">
          <div
            class="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-2"
          >
            <i class="pi pi-exclamation-triangle"></i>
            Esta acción es irreversible: la cuenta se borra de la base.
          </div>

          @if (cargandoPreviewEliminacion()) {
            <div class="flex justify-center py-6">
              <i class="pi pi-spin pi-spinner text-2xl text-amber-500"></i>
            </div>
          } @else if (previewEliminacion(); as preview) {
            <div
              class="rounded-2xl border border-zinc-700/60 bg-zinc-800/40 p-4 space-y-1.5 text-xs text-zinc-300"
            >
              <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Se eliminará
              </p>
              <p>
                <span class="font-bold text-white">{{ preview.reservasFuturas }}</span> reservas
                futuras canceladas
              </p>
              <p>
                <span class="font-bold text-white">{{ preview.pagosDesvinculados }}</span> pagos
                desvinculados (conservan el nombre)
              </p>
              <p>
                <span class="font-bold text-white">{{ preview.cajasDesvinculadas }}</span> arqueos
                desvinculados
              </p>
              @if (preview.sedesAdministradas.length > 0) {
                <p class="text-amber-300">
                  <span class="font-bold">{{ preview.sedesAdministradas.length }}</span> sedes
                  afectadas: {{ nombresDeSedes(preview.sedesAdministradas) }}
                </p>
              }
              @if (preview.bloqueos.length > 0) {
                <p class="text-rose-300 pt-1">
                  No se puede eliminar todavía: {{ textoBloqueos(preview.bloqueos) }}
                </p>
              }
            </div>
          }

          @if (sedesConflictoEliminacion().length > 0) {
            <div
              role="alert"
              class="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-[11px]"
            >
              Transfiere primero la administración de:
              {{ nombresDeSedes(sedesConflictoEliminacion()) }}.
            </div>
          }

          <div>
            <label for="eliminar-confirmacion" class="block text-xs font-semibold text-zinc-400 mb-1.5">
              Contraseña del administrador
            </label>
            <div class="relative">
              <input
                id="eliminar-confirmacion"
                [ngModel]="password()"
                (ngModelChange)="onPasswordEliminacionChange($event)"
                name="eliminarConfirmacion"
                [type]="mostrarPasswordEliminacion() ? 'text' : 'password'"
                autocomplete="current-password"
                [disabled]="eliminando()"
                class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500 disabled:opacity-60 transition-colors"
                placeholder="Tu contraseña"
              />
              <button
                type="button"
                (click)="mostrarPasswordEliminacion.set(!mostrarPasswordEliminacion())"
                class="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-300"
              >
                <i class="pi" [ngClass]="mostrarPasswordEliminacion() ? 'pi-eye-slash' : 'pi-eye'"></i>
              </button>
            </div>
            <p class="text-[11px] text-zinc-400 mt-1.5">Solo se elimina si la contraseña es correcta.</p>
          </div>

          @if (errorEliminacion()) {
            <div
              class="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2"
            >
              <i class="pi pi-exclamation-triangle"></i> {{ errorEliminacion() }}
            </div>
          }

          <div modal-footer class="p-4 border-t border-zinc-800 flex gap-3 shrink-0">
            <button
              (click)="cerrarEliminacion()"
              [disabled]="eliminando()"
              class="flex-1 py-2.5 px-4 rounded-xl text-xs font-medium text-zinc-400 bg-white/5 hover:bg-white/10 disabled:opacity-40 transition-colors"
            >
              Cancelar
            </button>
            <button
              (click)="confirmarEliminacion()"
              [disabled]="!puedeConfirmarEliminacion()"
              class="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-40 transition-all flex items-center justify-center gap-2"
            >
              <i class="pi" [ngClass]="eliminando() ? 'pi-spin pi-spinner' : 'pi-trash'"></i>
              <span>Confirmar eliminación</span>
            </button>
          </div>
        </app-modal-shell>
      }

      <!-- Menú de acciones en una capa superior, fuera de la tabla -->
      @if (menuAccionesAbierto(); as menu) {
        <div
          class="fixed inset-0 z-[990]"
          aria-hidden="true"
          (click)="cerrarMenuAcciones()"
        ></div>
        <div
          role="menu"
          data-testid="menu-acciones-usuario"
          class="fixed z-[991] w-44 rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl overflow-hidden"
          [style.top.px]="menu.top"
          [style.right.px]="menu.right"
        >
          <button
            type="button"
            role="menuitem"
            (click)="abrirModal(menu.usuario); cerrarMenuAcciones()"
            class="w-full px-3 py-2.5 text-left text-[11px] font-semibold text-amber-300 hover:bg-amber-500/10 flex items-center gap-2"
          >
            <i class="pi pi-sync text-[10px]" aria-hidden="true"></i> Cambiar Estado
          </button>
          @if (puedeEliminarUsuario(menu.usuario)) {
            <button
              type="button"
              role="menuitem"
              (click)="abrirEliminacion(menu.usuario); cerrarMenuAcciones()"
              class="w-full px-3 py-2.5 text-left text-[11px] font-semibold text-rose-300 hover:bg-rose-500/10 flex items-center gap-2 border-t border-white/5"
            >
              <i class="pi pi-trash text-[10px]" aria-hidden="true"></i> Eliminar
            </button>
          }
        </div>
      }
    </div>
  `,
})
export class AdminUsuariosComponent implements OnDestroy, AfterViewInit {
  protected readonly service = inject(UsuariosService);
  private readonly authService = inject(AuthService);
  private readonly toast = inject(ToastService);
  protected readonly MOTIVO_MAXIMO = MOTIVO_MAXIMO;
  protected readonly ROLES_PLATAFORMA = ROLES_PLATAFORMA;

  // ── Filtros ────────────────────────────────────────────────────────────────
  readonly busqueda = signal('');
  readonly filtroEstado = signal<FiltroEstado>('TODOS');
  readonly filtroRol = signal<FiltroRol>('TODOS');

  readonly tarjetaCuenta = signal<any | null>(null);
  readonly cargandoTarjeta = signal(false);
  /**
   * Menú de acciones fuera de la tabla: se posiciona en `fixed` desde el botón
   * que lo abre. Así ningún `overflow` ni el apilado de filas puede taparlo.
   */
  readonly menuAccionesAbierto = signal<{
    usuario: UsuarioListResponse;
    top: number;
    right: number;
  } | null>(null);

  abrirMenuAcciones(usuario: UsuarioListResponse, evento: MouseEvent): void {
    const actual = this.menuAccionesAbierto();
    if (actual?.usuario.id === usuario.id) {
      this.menuAccionesAbierto.set(null);
      return;
    }
    const boton = evento.currentTarget as HTMLElement | null;
    if (!boton) return;
    const rect = boton.getBoundingClientRect();
    const ancho = 176;
    const alto = 96;
    const right = Math.max(8, window.innerWidth - rect.right);
    let top = rect.bottom + 4;
    if (top + alto > window.innerHeight - 8) {
      top = Math.max(8, rect.top - alto - 4);
    }
    this.menuAccionesAbierto.set({ usuario, top, right });
  }

  cerrarMenuAcciones(): void {
    this.menuAccionesAbierto.set(null);
  }

  @HostListener('document:keydown.escape')
  alPulsarEscape(): void {
    this.cerrarMenuAcciones();
  }

  @HostListener('window:resize')
  alRedimensionar(): void {
    this.cerrarMenuAcciones();
  }

  @HostListener('window:scroll')
  alDesplazar(): void {
    this.cerrarMenuAcciones();
  }

  // ── Permiso de sedes (límite) ─────────────────────────────────────────────
  readonly limiteModalAbierto = signal(false);
  readonly limiteNuevo = signal(2);
  readonly limiteEsRevocacion = signal(false);
  readonly limiteMotivoTexto = signal('');
  readonly limitePasswordTexto = signal('');
  readonly limiteProcesando = signal(false);
  readonly limiteError = signal<string | null>(null);

  verTarjeta(usuario: any): void {
    this.cargandoTarjeta.set(true);
    this.service.obtenerTarjetaCuenta(usuario.id).subscribe({
      next: (t) => { this.tarjetaCuenta.set(t); this.cargandoTarjeta.set(false); },
      error: () => { this.cargandoTarjeta.set(false); this.toast.error('No se pudo cargar la tarjeta'); },
    });
  }

  cerrarTarjeta(): void { this.tarjetaCuenta.set(null); }

  abrirOtorgarLimite(): void {
    this.limiteNuevo.set(2);
    this.limiteEsRevocacion.set(false);
    this.limiteMotivoTexto.set('');
    this.limitePasswordTexto.set('');
    this.limiteError.set(null);
    this.limiteModalAbierto.set(true);
  }

  abrirRevocarLimite(): void {
    this.limiteNuevo.set(1);
    this.limiteEsRevocacion.set(true);
    this.limiteMotivoTexto.set('');
    this.limitePasswordTexto.set('');
    this.limiteError.set(null);
    this.limiteModalAbierto.set(true);
  }

  cerrarLimiteModal(): void {
    if (this.limiteProcesando()) return;
    this.limiteModalAbierto.set(false);
  }

  readonly limiteMotivoValido = computed(() => this.limiteMotivoTexto().trim().length >= 10);

  confirmarLimite(): void {
    const t = this.tarjetaCuenta();
    if (!t) return;
    if (!this.limiteMotivoValido()) {
      this.limiteError.set('El motivo debe tener al menos 10 caracteres.');
      return;
    }
    if (!this.limitePasswordTexto().trim()) {
      this.limiteError.set('La contraseña del administrador es obligatoria.');
      return;
    }
    this.limiteProcesando.set(true);
    this.limiteError.set(null);
    this.service.actualizarLimiteSedes(t.id, {
      limite: this.limiteNuevo(),
      motivo: this.limiteMotivoTexto().trim(),
      password: this.limitePasswordTexto(),
    }).subscribe({
      next: () => {
        this.limiteProcesando.set(false);
        this.limiteModalAbierto.set(false);
        this.toast.success('Permiso de sedes actualizado');
        // Recargar la tarjeta para reflejar el nuevo límite y otorgante.
        this.service.obtenerTarjetaCuenta(t.id).subscribe({
          next: (nt) => this.tarjetaCuenta.set(nt),
          error: () => undefined,
        });
      },
      error: (err: any) => {
        this.limiteProcesando.set(false);
        this.limiteError.set(err?.error?.message ?? err?.message ?? 'No se pudo actualizar el permiso');
      },
    });
  }

  enmascararCorreo(correo: string): string {
    if (!correo || !correo.includes('@')) return correo;
    const [u, d] = correo.split('@');
    if (u.length <= 2) return `***@${d}`;
    return `${u.slice(0, 2)}***@${d}`;
  }

  // ── KPIs · F8 / T-81 · contados por la BASE sobre toda la plataforma ───────
  /**
   * Con paginación de servidor, contar las filas recibidas mediría la página
   * (25) y no la plataforma. El backend manda estos números en `resumen`.
   */
  readonly totalUsuarios = computed(() => this.service.resumen().total);
  readonly totalActivos = computed(() => this.service.resumen().activos);
  readonly totalSuspendidos = computed(() => this.service.resumen().suspendidos);
  readonly porcentajeActivos = computed(() => {
    const total = this.totalUsuarios();
    return total === 0 ? 0 : Math.round((this.totalActivos() / total) * 100);
  });
  readonly porcentajeSuspendidos = computed(() => {
    const total = this.totalUsuarios();
    return total === 0 ? 0 : Math.round((this.totalSuspendidos() / total) * 100);
  });
  /**
   * Cuentas por rol (una cuenta con el mismo rol en dos sedes suma una vez).
   */
  readonly distribucionRoles = computed(() =>
    ROLES_PLATAFORMA.map((rol) => ({
      rol,
      total: this.service.resumen().porRol[rol] ?? 0,
    })),
  );

  // ── Paginación y filtros · F8 / T-81 ──────────────────────────────────────
  /**
   * El estado de la vista vive en la URL (`?page=2&busqueda=ana&estado=ACTIVO`),
   * no en memoria: el botón Atrás devuelve a la página anterior y una recarga no
   * pierde el sitio. Hay UNA sola fuente de verdad: la suscripción a los query
   * params es la que pide datos, y los controles solo navegan.
   */
  // El tamaño de página NO se repite aquí: lo manda el backend (`porPagina` de
  // la respuesta) y el servicio omite el parámetro mientras sea el defecto.
  readonly pagina = signal(1);
  readonly totalPaginas = computed(() =>
    Math.max(1, Math.ceil(this.service.total() / this.service.porPagina())),
  );
  /** Se recorta al rango vigente: cambiar de filtro no deja una página vacía. */
  readonly paginaActual = computed(() => Math.min(this.pagina(), this.totalPaginas()));
  /** La respuesta YA es la página: no se vuelve a recortar en memoria. */
  readonly usuariosPagina = computed(() => this.service.usuarios());
  /** «Mostrando X de Y»: Y es el conjunto filtrado, no la página. */
  readonly totalFiltrado = computed(() => this.service.total());
  readonly hayFiltros = computed(
    () =>
      this.busqueda().trim().length > 0 ||
      this.filtroEstado() !== 'TODOS' ||
      this.filtroRol() !== 'TODOS',
  );
  /** Ventana de números de página alrededor de la actual (máximo 5). */
  readonly paginasVisibles = computed(() => {
    const total = this.totalPaginas();
    const actual = this.paginaActual();
    if (total <= 5) return Array.from({ length: total }, (_, indice) => indice + 1);

    const desde = Math.min(Math.max(1, actual - 2), total - 4);
    return Array.from({ length: 5 }, (_, indice) => desde + indice);
  });

  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private busquedaProgramada?: ReturnType<typeof setTimeout>;
  /** Petición de la lista en vuelo: se cancela si llega otra búsqueda. */
  private cargaSub?: Subscription;

  /**
   * El navegador (Chrome/Edge) puede rellenar el buscador con el usuario guardado
   * de la sesión al cargar la pantalla. Ese valor no viene del teclado: se limpia
   * y no se filtra. Solo se aplica la búsqueda cuando el usuario escribe.
   */
  @ViewChild('buscarUsuarios') private buscarInput?: ElementRef<HTMLInputElement>;
  /**
   * Intención de escritura del usuario para el próximo evento `input`. Se marca
   * con `beforeinput`/pegar/cortar y se consume en `alCambiarBusqueda`. Un
   * autofill del navegador no pasa por esas señales, así que se descarta aunque
   * el usuario ya haya escrito antes en el buscador.
   */
  private intencionEscrituraBusqueda = false;
  private intencionEscrituraTimer?: ReturnType<typeof setTimeout>;
  private temporizadoresAutofill: ReturnType<typeof setTimeout>[] = [];

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.busquedaProgramada) clearTimeout(this.busquedaProgramada);
      this.cancelarTemporizadoresAutofill();
    });

    // Puerto único de entrada de la vista: cambiar la URL (botones, Atrás o una
    // recarga) reescribe los filtros y pide la página.
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        this.pagina.set(this.leerPagina(params.get('page')));
        this.busqueda.set(params.get('busqueda') ?? '');
        this.filtroEstado.set(this.leerEstado(params.get('estado')));
        this.filtroRol.set(this.leerRol(params.get('rol')));
        this.cargar();
      });
  }

  irAPagina(pagina: number): void {
    this.navegar({ page: Math.min(Math.max(1, pagina), this.totalPaginas()) });
  }

  ngAfterViewInit(): void {
    // Varios intentos tras pintar: el autofill puede llegar un poco después.
    for (const retraso of [0, 250, 600, 1200]) {
      this.temporizadoresAutofill.push(
        setTimeout(() => this.descartarAutofillBusqueda(), retraso),
      );
    }
  }

  /** Marca que el texto del buscador viene del usuario, no del navegador. */
  marcarEscrituraBusqueda(): void {
    this.intencionEscrituraBusqueda = true;
    if (this.intencionEscrituraTimer) clearTimeout(this.intencionEscrituraTimer);
    // Si la tecla no llega a producir un `input`, la intención no queda viva.
    this.intencionEscrituraTimer = setTimeout(() => {
      this.intencionEscrituraBusqueda = false;
      this.intencionEscrituraTimer = undefined;
    }, 250);
  }

  /**
   * Al enfocar o pulsar el campo, el navegador puede volver a aplicar autofill
   * un instante después. Si el usuario escribe, `marcarEscrituraBusqueda` anula
   * este descarte.
   */
  programarDescarteAutofill(): void {
    for (const retraso of [50, 300]) {
      this.temporizadoresAutofill.push(
        setTimeout(() => this.descartarAutofillBusqueda(), retraso),
      );
    }
  }

  /** Si el campo tiene un valor que el usuario no escribió, lo devuelve a su estado real. */
  private descartarAutofillBusqueda(): void {
    if (this.intencionEscrituraBusqueda) return;
    const input = this.buscarInput?.nativeElement;
    if (input && input.value !== this.busqueda()) {
      input.value = this.busqueda();
    }
  }

  private cancelarTemporizadoresAutofill(): void {
    for (const temporizador of this.temporizadoresAutofill) clearTimeout(temporizador);
    this.temporizadoresAutofill = [];
  }

  /** El buscador espera a que se deje de teclear antes de pedir la página. */
  alCambiarBusqueda(valor: string): void {
    const vieneDelUsuario = this.intencionEscrituraBusqueda;
    this.intencionEscrituraBusqueda = false;
    if (this.intencionEscrituraTimer) {
      clearTimeout(this.intencionEscrituraTimer);
      this.intencionEscrituraTimer = undefined;
    }

    if (!vieneDelUsuario) {
      // Cambio sin escritura del usuario: es autofill del navegador. No se filtra.
      this.descartarAutofillBusqueda();
      return;
    }

    this.busqueda.set(valor);
    if (this.busquedaProgramada) clearTimeout(this.busquedaProgramada);

    this.busquedaProgramada = setTimeout(() => {
      this.busquedaProgramada = undefined;
      this.navegar({ busqueda: this.busqueda().trim() }, true);
    }, DEBOUNCE_BUSQUEDA_MS);
  }

  alCambiarEstado(estado: FiltroEstado): void {
    this.filtroEstado.set(estado);
    this.navegar({ estado });
  }

  alCambiarFiltroRol(rol: FiltroRol): void {
    this.filtroRol.set(rol);
    this.navegar({ rol });
  }

  /**
   * Cualquier cambio de filtro vuelve a la página 1: quedarse en la 4 de un
   * conjunto que ahora tiene dos páginas deja la tabla vacía sin explicar nada.
   */
  private navegar(
    cambios: { page?: number; busqueda?: string; estado?: FiltroEstado; rol?: FiltroRol },
    replaceUrl = false,
  ): void {
    const page = cambios.page ?? 1;
    const busqueda = (cambios.busqueda ?? this.busqueda()).trim();
    const estado = cambios.estado ?? this.filtroEstado();
    const rol = cambios.rol ?? this.filtroRol();

    void this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl,
      queryParams: {
        page: page > 1 ? page : null,
        busqueda: busqueda || null,
        estado: estado !== 'TODOS' ? estado : null,
        rol: rol !== 'TODOS' ? rol : null,
      },
    });
  }

  private leerPagina(valor: string | null): number {
    const numero = Number(valor);
    return Number.isInteger(numero) && numero > 1 ? numero : 1;
  }

  private leerEstado(valor: string | null): FiltroEstado {
    return valor === 'ACTIVO' || valor === 'SUSPENDIDO' || valor === 'PENDIENTE_VERIFICACION'
      ? valor
      : 'TODOS';
  }

  private leerRol(valor: string | null): FiltroRol {
    return valor && (ROLES_PLATAFORMA as readonly string[]).includes(valor)
      ? (valor as RolPlataforma)
      : 'TODOS';
  }

  // ── Cambio de estado ───────────────────────────────────────────────────────
  readonly isModalOpen = signal(false);
  readonly usuarioSeleccionado = signal<UsuarioListResponse | null>(null);
  readonly motivoTexto = signal('');
  readonly procesando = signal(false);
  readonly errorModal = signal<string | null>(null);

  readonly estadoDestino = computed<'ACTIVO' | 'SUSPENDIDO'>(() =>
    this.usuarioSeleccionado()?.estadoCuenta === 'SUSPENDIDO' ? 'ACTIVO' : 'SUSPENDIDO',
  );
  readonly motivoValido = computed(() => this.motivoTexto().trim().length > 0);

  // ── F7 / T-74 · eliminación real ───────────────────────────────────────────
  readonly eliminacionAbierta = signal(false);
  readonly usuarioEliminar = signal<UsuarioListResponse | null>(null);
  readonly previewEliminacion = signal<EliminacionPreview | null>(null);
  readonly cargandoPreviewEliminacion = signal(false);
  readonly errorEliminacion = signal<string | null>(null);
  readonly password = signal('');
  readonly passwordValida = signal(false);
  readonly verificandoPasswordEliminacion = signal(false);
  private passwordVerifyTimerEliminacion: ReturnType<typeof setTimeout> | null = null;
  readonly confirmacionCorreo = this.password;
  readonly confirmacionPassword = this.password;
  readonly mostrarPasswordEliminacion = signal(false);
  readonly eliminando = signal(false);
  readonly sedesConflictoEliminacion = signal<SedeAfectada[]>([]);

  /**
   * Id del único ADMINISTRADOR activo de la plataforma, si solo queda uno.
   *
   * F8 / T-81 · antes se contaba sobre la tabla descargada; con una sola página
   * en memoria, ver un administrador no dice cuántos hay. El resumen de la base
   * sí cuenta la plataforma entera, así que la pista solo aparece cuando el
   * catálogo tiene UN administrador y está en la página visible.
   */
  readonly ultimoAdministradorActivo = computed(() => {
    if ((this.service.resumen().porRol['ADMINISTRADOR'] ?? 0) !== 1) return null;

    const unico = this.service
      .usuarios()
      .find((usuario) => usuario.estadoCuenta === 'ACTIVO' && usuario.roles.includes('ADMINISTRADOR'));

    return unico?.id ?? null;
  });

  /**
   * El botón «Eliminar» no se ofrece para la cuenta propia ni para el último
   * administrador activo: el backend los rechaza (409) y no tiene sentido
   * enseñar una acción imposible.
   */
  puedeEliminarUsuario(usuario: UsuarioListResponse): boolean {
    if (this.esUsuarioActual(usuario)) return false;
    return this.ultimoAdministradorActivo() !== usuario.id;
  }

  /** Confirmar exige el correo EXACTO y un resumen sin bloqueos. */
  readonly puedeConfirmarEliminacion = computed(() => {
    const usuario = this.usuarioEliminar();
    const preview = this.previewEliminacion();

    return (
      !!usuario &&
      !!preview &&
      !this.eliminando() &&
      this.passwordValida()
    );
  });

  abrirEliminacion(usuario: UsuarioListResponse): void {
    this.usuarioEliminar.set(usuario);
    this.previewEliminacion.set(null);
    this.password.set('');
    this.passwordValida.set(false);
    this.verificandoPasswordEliminacion.set(false);
    if (this.passwordVerifyTimerEliminacion) {
      clearTimeout(this.passwordVerifyTimerEliminacion);
      this.passwordVerifyTimerEliminacion = null;
    }
    this.errorEliminacion.set(null);
    this.sedesConflictoEliminacion.set([]);
    this.eliminacionAbierta.set(true);
    this.cargandoPreviewEliminacion.set(true);

    this.service.previsualizarEliminacion(usuario.id).subscribe({
      next: (preview) => {
        this.previewEliminacion.set(preview);
        this.cargandoPreviewEliminacion.set(false);
      },
      error: (err) => {
        this.cargandoPreviewEliminacion.set(false);
        this.errorEliminacion.set(
          mensajeDeError(err, 'No se pudo calcular qué se va a eliminar'),
        );
      },
    });
  }

  cerrarEliminacion(): void {
    if (this.eliminando()) return;
    this.eliminacionAbierta.set(false);
    this.usuarioEliminar.set(null);
    this.previewEliminacion.set(null);
    this.password.set('');
    this.passwordValida.set(false);
    this.verificandoPasswordEliminacion.set(false);
    if (this.passwordVerifyTimerEliminacion) {
      clearTimeout(this.passwordVerifyTimerEliminacion);
      this.passwordVerifyTimerEliminacion = null;
    }
    this.errorEliminacion.set(null);
    this.sedesConflictoEliminacion.set([]);
  }

  onPasswordEliminacionChange(valor: string): void {
    this.password.set(valor);
    this.passwordValida.set(false);
    this.errorEliminacion.set(null);
    if (this.passwordVerifyTimerEliminacion) {
      clearTimeout(this.passwordVerifyTimerEliminacion);
      this.passwordVerifyTimerEliminacion = null;
    }
    const recortado = valor.trim();
    if (recortado.length === 0) {
      this.verificandoPasswordEliminacion.set(false);
      return;
    }
    this.verificandoPasswordEliminacion.set(true);
    this.passwordVerifyTimerEliminacion = setTimeout(() => {
      this.authService.verifyPassword(recortado).subscribe({
        next: () => {
          this.passwordValida.set(true);
          this.verificandoPasswordEliminacion.set(false);
        },
        error: () => {
          this.passwordValida.set(false);
          this.verificandoPasswordEliminacion.set(false);
          this.errorEliminacion.set('Contraseña incorrecta.');
        },
      });
    }, 400);
  }

  confirmarEliminacion(): void {
    const usuario = this.usuarioEliminar();

    if (!usuario || !this.puedeConfirmarEliminacion()) return;

    this.eliminando.set(true);
    this.errorEliminacion.set(null);
    this.sedesConflictoEliminacion.set([]);

    this.service.eliminarUsuario(usuario.id, this.password().trim()).subscribe({
      next: (resultado) => {
        this.eliminando.set(false);
        this.eliminacionAbierta.set(false);
        this.usuarioEliminar.set(null);
        this.previewEliminacion.set(null);
        this.password.set('');
        this.toast.success(
          `Cuenta eliminada: ${usuario.correo}. ${resultado.reservasCanceladas} reservas canceladas y ${resultado.pagosDesvinculados} pagos desvinculados.`,
          'Usuarios',
        );
        this.refrescarListaCompleta();
      },
      error: (err) => {
        this.eliminando.set(false);
        this.errorEliminacion.set(mensajeDeError(err, 'No se pudo eliminar la cuenta'));

        // 409 de T-72/T-73: se listan las sedes que el dueño debe transferir.
        if (codigoDeError(err) === 'USUARIO_ES_ADMIN_SEDE') {
          const sedes = (err as { error?: { sedes?: SedeAfectada[] } })?.error?.sedes ?? [];
          this.sedesConflictoEliminacion.set(sedes);
        }
      },
    });
  }

  /**
   * Tras eliminar una cuenta, la bandeja vuelve limpia: buscador vacío, filtros
   * por defecto y página 1, sin recargar la página ni dejar el filtro aplicado.
   */
  private refrescarListaCompleta(): void {
    this.busqueda.set('');
    this.filtroEstado.set('TODOS');
    this.filtroRol.set('TODOS');
    this.pagina.set(1);
    this.intencionEscrituraBusqueda = false;
    if (this.intencionEscrituraTimer) {
      clearTimeout(this.intencionEscrituraTimer);
      this.intencionEscrituraTimer = undefined;
    }
    if (this.busquedaProgramada) {
      clearTimeout(this.busquedaProgramada);
      this.busquedaProgramada = undefined;
    }
    const input = this.buscarInput?.nativeElement;
    if (input) input.value = '';
    this.service.invalidarResumen();

    const tieneQuery = Object.keys(this.route.snapshot.queryParams).length > 0;
    if (tieneQuery) {
      // La suscripción a la URL vuelve a pedir la página sin filtros.
      void this.router.navigate([], {
        relativeTo: this.route,
        replaceUrl: true,
        queryParams: {},
      });
    } else {
      this.cargar();
    }
  }

  nombresDeSedes(sedes: SedeAfectada[]): string {
    return sedes.map((sede) => sede.nombre).join(', ');
  }

  textoBloqueos(bloqueos: string[]): string {
    const etiquetas: Record<string, string> = {
      ULTIMO_ADMINISTRADOR: 'es el último administrador activo de la plataforma',
      USUARIO_ES_ADMIN_SEDE: 'administra una sede y hay que transferirla antes',
      USUARIO_ES_RESPONSABLE_SEDE: 'figura como responsable de una sede',
      USUARIO_CON_PROPUESTAS_HORARIO: 'creó propuestas de horario',
      USUARIO_CON_SOLICITUDES_ANTECEDENTES: 'resolvió solicitudes de antecedente',
    };

    return bloqueos.map((codigo) => etiquetas[codigo] ?? codigo).join('; ');
  }

  // ── Alta de usuario ────────────────────────────────────────────────────────
  readonly creacionAbierta = signal(false);
  readonly formNombre = signal('');
  readonly formCorreo = signal('');
  readonly formTelefono = signal('');
  readonly formCedula = signal('');
  readonly formPassword = signal('');
  readonly formRol = signal<RolPlataforma>('CLIENTE');
  readonly formTambienBarbero = signal<boolean>(false);
  readonly formBarberiaId = signal('');
  readonly creando = signal(false);
  readonly errorCreacion = signal<string | null>(null);
  /**
   * Fase 2 · 409 `SEDE_YA_TIENE_ADMIN`.
   *
   * Guarda el administrador que ya ocupa la sede elegida. Con esto la pantalla
   * no solo pinta el mensaje: bloquea el submit y dice QUIÉN es el dueño actual
   * (el backend lo manda en `adminActual`). Se limpia al cambiar de sede o de
   * rol, porque el conflicto pertenece a esa combinación concreta.
   */
  readonly conflictoAdminSede = signal<AdminActualSede | null>(null);
  readonly reemplazandoAdmin = signal(false);
  readonly barberias = signal<BarberiaOpcion[]>([]);
  readonly cargandoBarberias = signal(false);
  readonly errorBarberias = signal<string | null>(null);

  /**
   * Deja solo dígitos y recorta a `maximo`. Pegar "+1 (809) 555-0199" en el
   * teléfono termina en "8095550199" en vez de viajar con formato libre al DTO
   * (donde ya sería un 400 de validación).
   */
  soloDigitos(valor: string, maximo: number): string {
    return (valor ?? '').replace(/\D/g, '').slice(0, maximo);
  }

  // ── F7 / T-75 · formatos dominicanos (espejo del backend) ────────────────

  /** Prefijos válidos de RD. */
  readonly PREFIJOS_TELEFONO_RD = ['809', '829', '849'];

  /**
   * Deja el teléfono en 10 dígitos locales: filtra lo que no sea dígito y, si
   * llegan 11 empezando por 1 (`+1 809…`), descarta el prefijo internacional.
   */
  normalizarTelefonoEntrada(valor: string): string {
    const digitos = (valor ?? '').replace(/\D/g, '').slice(0, 11);
    return digitos.length === 11 && digitos.startsWith('1') ? digitos.slice(1) : digitos;
  }

  /** Mismo contrato que `TelefonoDominicano` del backend. */
  telefonoValido(valor: string = this.formTelefono()): boolean {
    return (
      /^\d{10}$/.test(valor) &&
      !/^(\d)\1{9}$/.test(valor) &&
      this.PREFIJOS_TELEFONO_RD.includes(valor.slice(0, 3))
    );
  }

  /** Cédula: 11 dígitos con dígito verificador (Luhn adaptado a RD). */
  cedulaValida(valor: string = this.formCedula()): boolean {
    if (!/^\d{11}$/.test(valor)) return false;
    if (/^0{11}$/.test(valor)) return false;

    const digitos = valor.split('').map(Number);
    const verificador = digitos.pop() as number;
    const suma = digitos.reduce((total, digito, indice) => {
      const producto = digito * (indice % 2 === 0 ? 1 : 2);
      return total + (producto > 9 ? producto - 9 : producto);
    }, 0);

    return (10 - (suma % 10)) % 10 === verificador;
  }

  /** Mensaje exacto del conflicto, con el correo y el nombre del dueño actual. */
  readonly mensajeConflictoSede = computed(() => {
    const admin = this.conflictoAdminSede();
    if (!admin) return null;
    return `Esta sede ya cuenta con el administrador ${admin.correo} (${admin.nombreCompleto}). No se puede asignar un segundo dueño.`;
  });

  /**
   * 24 dic 2026 · solo BARBERO exige sede al alta. Un ADMIN_BARBERIA crea la
   * suya en su primer acceso, así que no se pide ni se valida sede para él.
   */
  readonly rolPermiteSede = computed(
    () => this.formRol() === 'BARBERO' || (this.formRol() === 'ADMIN_BARBERIA' && this.formTambienBarbero()),
  );

  readonly rolRequiereSede = computed(
    () => this.formRol() === 'BARBERO',
  );

  /** Espejo de la validación del backend, para no enviar un 400 evitable. */
  readonly formularioValido = computed(() => {
    const password = this.formPassword();

    if (!this.formNombre().trim()) return false;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.formCorreo().trim())) return false;
    // Mismo contrato que `CrearUsuarioPlataformaDto`: 10 dígitos exactos.
    // F7 / T-75: 10 dígitos con prefijo 809/829/849 (el backend aplica lo mismo).
    if (!this.telefonoValido()) return false;
    if (password.length < PASSWORD_MINIMO) return false;
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return false;

    // Y la cédula, 11 dígitos con verificador válido si se indica (es opcional:
    // hay clientes extranjeros sin cédula dominicana).
    const cedula = this.formCedula().trim();
    if (cedula && !this.cedulaValida(cedula)) return false;

    if (this.rolRequiereSede() && !this.formBarberiaId()) return false;

    return true;
  });

  // ── Historial de auditoría ─────────────────────────────────────────────────
  readonly historialAbierto = signal(false);
  readonly usuarioHistorial = signal<UsuarioListResponse | null>(null);
  readonly eventos = signal<UsuarioAuditoriaEvento[]>([]);
  readonly cargandoHistorial = signal(false);
  readonly errorHistorial = signal<string | null>(null);

  /**
   * F7 / T-76 · el buscador no recuerda la búsqueda anterior.
   *
   * El término vivía solo en la señal de la instancia, pero cualquier reutilización
   * futura del componente (o un outlet que lo mantenga montado) lo revivía al
   * volver. Al destruirlo se limpian búsqueda, filtros y página para que el
   * siguiente montaje arranque en el estado inicial, nunca en «resultados vacíos»
   * por un correo que ya no se recuerda haber escrito.
   */
  ngOnDestroy(): void {
    // Sin navegar: el componente se va y escribir la URL aquí devolvería al
    // usuario a una pantalla que ya abandonó.
    if (this.busquedaProgramada) clearTimeout(this.busquedaProgramada);
    this.busquedaProgramada = undefined;
    if (this.intencionEscrituraTimer) clearTimeout(this.intencionEscrituraTimer);
    this.intencionEscrituraTimer = undefined;
    this.cargaSub?.unsubscribe();
    this.cargaSub = undefined;
    this.cancelarTemporizadoresAutofill();
    this.busqueda.set('');
    this.filtroEstado.set('TODOS');
    this.filtroRol.set('TODOS');
    this.pagina.set(1);
  }

  /** Único sitio que pide la página: filtros y `page` salen de las señales. */
  cargar(): void {
    // El KPI vive en su propia ruta y el servicio lo cachea por visita: llamar
    // aquí no cuesta un viaje por cada tecla del buscador.
    this.service.cargarResumen();

    // Una sola petición viva: si el usuario cambia de filtro o teclea otra vez,
    // la anterior se cancela en vez de competir por la respuesta.
    this.cargaSub?.unsubscribe();
    this.cargaSub = this.service
      .obtenerUsuarios({
        page: this.pagina(),
        busqueda: this.busqueda(),
        estado: this.filtroEstado(),
        rol: this.filtroRol(),
      })
      .subscribe({
        next: () => {
          // Borrar la última cuenta de la última página deja la vista vacía: se
          // retrocede a la última página real en vez de enseñar una tabla en
          // blanco que parece un fallo de carga.
          if (this.pagina() > this.totalPaginas()) this.irAPagina(this.totalPaginas());
        },
        error: () => undefined,
      });
  }

  limpiarFiltros(): void {
    this.busqueda.set('');
    this.filtroEstado.set('TODOS');
    this.filtroRol.set('TODOS');
    this.navegar({ page: 1, busqueda: '', estado: 'TODOS', rol: 'TODOS' });
  }

  // ── Cambio de estado ───────────────────────────────────────────────────────

  abrirModal(usuario: UsuarioListResponse): void {
    this.usuarioSeleccionado.set(usuario);
    this.motivoTexto.set('');
    this.errorModal.set(null);
    this.isModalOpen.set(true);
  }

  cerrarModal(): void {
    // Un envío en curso no se puede abandonar: el estado ya pudo cambiar.
    if (this.procesando()) {
      return;
    }
    this.isModalOpen.set(false);
    this.usuarioSeleccionado.set(null);
    this.motivoTexto.set('');
    this.errorModal.set(null);
  }

  confirmarCambioEstado(): void {
    const usuario = this.usuarioSeleccionado();
    const motivo = this.motivoTexto().trim();

    if (!usuario || !motivo || this.procesando()) {
      return;
    }

    const destino = this.estadoDestino();
    this.procesando.set(true);
    this.errorModal.set(null);

    this.service.cambiarEstadoUsuario(usuario.id, motivo, destino).subscribe({
      next: () => {
        this.procesando.set(false);
        this.isModalOpen.set(false);
        this.usuarioSeleccionado.set(null);
        this.motivoTexto.set('');
        this.avisar(
          destino === 'SUSPENDIDO'
            ? `Cuenta suspendida: ${usuario.nombreCompleto} perdió sus sesiones.`
            : `Cuenta reactivada: ${usuario.nombreCompleto} puede volver a entrar.`,
        );
        this.cargar();
      },
      error: (err) => {
        this.procesando.set(false);
        this.errorModal.set(mensajeDeError(err, 'No se pudo cambiar el estado de la cuenta'));
      },
    });
  }

  // ── Alta de usuario ────────────────────────────────────────────────────────

  abrirCreacion(): void {
    this.formNombre.set('');
    // El correo de la cuenta nueva empieza vacío: nunca se hereda el de la
    // sesión, ni al abrir, ni al cancelar ni al borrar el campo.
    this.formCorreo.set('');
    this.formTelefono.set('');
    this.formCedula.set('');
    this.formPassword.set('');
    this.formRol.set('CLIENTE');
    this.formBarberiaId.set('');
    this.errorCreacion.set(null);
    this.errorBarberias.set(null);
    this.conflictoAdminSede.set(null);
    this.creacionAbierta.set(true);

    // Las sedes solo se piden al abrir el modal y se reutilizan mientras viva la
    // pantalla; `listarBarberias` es la única ruta que las trae TODAS.
    if (this.barberias().length === 0) {
      this.cargarBarberias();
    }
  }

  cerrarCreacion(): void {
    if (this.creando()) return;
    this.creacionAbierta.set(false);
    this.errorCreacion.set(null);
    this.conflictoAdminSede.set(null);
  }

  /** Elegir otra sede invalida el conflicto que se hubiera pintado. */
  alCambiarSede(barberiaId: string): void {
    this.formBarberiaId.set(barberiaId);
    this.conflictoAdminSede.set(null);
  }

  /** Y cambiar de rol también: el 409 habla de un ADMIN_BARBERIA en una sede. */
  alCambiarRol(rol: RolPlataforma): void {
    this.formRol.set(rol);
    this.conflictoAdminSede.set(null);
    if (rol !== 'ADMIN_BARBERIA') this.formTambienBarbero.set(false);
  }

  confirmarCreacion(): void {
    // Con un dueño ya identificado el envío está bloqueado: repetirlo solo
    // generaría el mismo 409.
    if (
      !this.formularioValido() ||
      this.creando() ||
      (this.conflictoAdminSede() && !this.reemplazandoAdmin())
    ) {
      return;
    }

    // Nunca se manda `""`: el backend lo transforma a `undefined`, pero el
    // contrato del alta es omitir el campo cuando no hay cédula.
    const cedula = this.formCedula().trim();
    const requiereSede = this.rolRequiereSede();

    const dto: CrearUsuarioRequest = {
      nombreCompleto: this.formNombre().trim(),
      correo: this.formCorreo().trim(),
      telefono: this.formTelefono(),
      password: this.formPassword(),
      rolNombre: this.formRol(),
      ...(cedula ? { cedula } : {}),
      ...(requiereSede ? { barberiaId: this.formBarberiaId() } : {}),
      ...(this.reemplazandoAdmin() ? { reemplazarAdminActual: true } : {}),
      ...(this.formRol() === 'ADMIN_BARBERIA'
        ? { tambienBarbero: this.formTambienBarbero() }
        : {}),
    };

    this.creando.set(true);
    this.errorCreacion.set(null);

    this.service.crearUsuario(dto).subscribe({
      next: (usuario) => {
        this.creando.set(false);
        this.conflictoAdminSede.set(null);
        this.reemplazandoAdmin.set(false);
        this.creacionAbierta.set(false);
        this.avisar(
          `Cuenta creada: ${usuario.nombreCompleto} (${usuario.roles.join(', ') || usuario.estadoCuenta}).`,
        );
        this.cargar();
      },
      error: (err) => {
        this.creando.set(false);
        // 409 de duplicado y 422 de ámbito llegan con el `mensaje` de D40.
        this.errorCreacion.set(mensajeDeError(err, 'No se pudo crear la cuenta'));

        // Fase 2 · la sede ya tenía dueño: se identifica y se bloquea el envío.
        if (codigoDeError(err) === 'SEDE_YA_TIENE_ADMIN') {
          this.conflictoAdminSede.set(adminActualDe(err));
          this.reemplazandoAdmin.set(false);
        }
      },
    });
  }

  confirmarReemplazoAdmin(): void {
    if (this.creando()) return;
    this.reemplazandoAdmin.set(true);
    this.confirmarCreacion();
  }

  private cargarBarberias(): void {
    this.cargandoBarberias.set(true);
    this.errorBarberias.set(null);

    this.service.listarBarberias().subscribe({
      next: (barberias) => {
        this.barberias.set(barberias);
        this.cargandoBarberias.set(false);
      },
      error: (err) => {
        this.cargandoBarberias.set(false);
        this.errorBarberias.set(
          mensajeDeError(err, 'No se pudieron cargar las sedes: no se puede asignar un rol de sede.'),
        );
      },
    });
  }

  // ── Historial ──────────────────────────────────────────────────────────────

  abrirHistorial(usuario: UsuarioListResponse): void {
    this.usuarioHistorial.set(usuario);
    this.eventos.set([]);
    this.errorHistorial.set(null);
    this.historialAbierto.set(true);
    this.cargandoHistorial.set(true);

    this.service.obtenerAuditoriaUsuario(usuario.id).subscribe({
      next: (eventos) => {
        this.eventos.set(eventos);
        this.cargandoHistorial.set(false);
      },
      error: (err) => {
        this.cargandoHistorial.set(false);
        this.errorHistorial.set(mensajeDeError(err, 'No se pudo cargar el historial de la cuenta'));
      },
    });
  }

  cerrarHistorial(): void {
    this.historialAbierto.set(false);
    this.usuarioHistorial.set(null);
    this.eventos.set([]);
    this.errorHistorial.set(null);
  }

  // ── I-05 · Roles de la cuenta ─────────────────────────────────────────────

  readonly rolesAbierto = signal(false);
  readonly usuarioRoles = signal<UsuarioListResponse | null>(null);
  readonly roles = signal<RolDeUsuario[]>([]);
  readonly cargandoRoles = signal(false);
  readonly procesandoRol = signal(false);
  readonly errorRoles = signal<string | null>(null);

  /** Los roles de sede son los que se pueden editar aquí; los globales, no. */
  readonly rolesDeSede = computed(() => this.roles().filter((r) => !!r.barberiaId));

  /**
   * Fase 2 · agrupación por SEDE para el modal de roles.
   *
   * `GET /plataforma/usuarios/:id/roles` devuelve un vínculo por fila de
   * `usuario_roles`. Una cuenta dual tiene dos filas en la MISMA sede, y pintar
   * una tarjeta por fila mostraba dos «Sede A E401» idénticas: parecía que la
   * cuenta estaba en dos sedes. Aquí se junta todo lo de la misma sede en una
   * tarjeta con un chip por rol.
   */
  readonly tarjetasDeSede = computed<TarjetaSede[]>(() => {
    const porSede = new Map<string, TarjetaSede>();

    for (const vinculo of this.rolesDeSede()) {
      const clave = vinculo.barberiaId ?? '';
      const tarjeta = porSede.get(clave) ?? {
        barberiaId: clave,
        barberiaNombre: vinculo.barberiaNombre,
        vinculos: [],
      };

      tarjeta.barberiaNombre = tarjeta.barberiaNombre ?? vinculo.barberiaNombre;
      tarjeta.vinculos.push(vinculo);
      porSede.set(clave, tarjeta);
    }

    return [...porSede.values()];
  });

  /** ¿La cuenta tiene el rol GLOBAL de administrador activo? */
  readonly esAdministradorPlataforma = computed(() =>
    this.roles().some((r) => r.rolNombre === 'ADMINISTRADOR' && r.estado === 'ACTIVO'),
  );

  /** El backend rechaza el autobloqueo (422 `ADMIN_PROPIO_ROL`): se desactiva antes. */
  esUsuarioActual(usuario: UsuarioListResponse): boolean {
    return this.authService.authState().user?.id === usuario.id;
  }

  abrirRoles(usuario: UsuarioListResponse): void {
    this.usuarioRoles.set(usuario);
    this.roles.set([]);
    this.errorRoles.set(null);
    this.rolesAbierto.set(true);
    this.cargarRoles(usuario.id);
  }

  cerrarRoles(): void {
    if (this.procesandoRol()) return;
    this.rolesAbierto.set(false);
    this.usuarioRoles.set(null);
    this.roles.set([]);
    this.errorRoles.set(null);
  }

  private cargarRoles(usuarioId: string): void {
    this.cargandoRoles.set(true);
    this.service.obtenerRolesUsuario(usuarioId).subscribe({
      next: (roles) => {
        this.roles.set(roles);
        this.cargandoRoles.set(false);
      },
      error: (err) => {
        this.cargandoRoles.set(false);
        this.errorRoles.set(mensajeDeError(err, 'No se pudieron cargar los roles de la cuenta'));
      },
    });
  }

  concederAdministrador(): void {
    this.cambiarAdministrador(true);
  }

  retirarAdministrador(): void {
    this.cambiarAdministrador(false);
  }

  private cambiarAdministrador(habilitado: boolean): void {
    const usuario = this.usuarioRoles();
    if (!usuario || this.procesandoRol()) return;

    this.procesandoRol.set(true);
    this.errorRoles.set(null);

    this.service.cambiarAdministrador(usuario.id, habilitado).subscribe({
      next: () => {
        this.procesandoRol.set(false);
        this.avisar(
          habilitado
            ? `${usuario.nombreCompleto} es ahora administrador de plataforma.`
            : `Se retiró el rol de administrador a ${usuario.nombreCompleto}.`,
        );
        this.recargar();
      },
      error: (err) => {
        this.procesandoRol.set(false);
        // Los 422 de negocio (último administrador, rol propio) se pintan tal cual.
        this.errorRoles.set(mensajeDeError(err, 'No se pudo cambiar el rol de plataforma'));
      },
    });
  }

  cambiarRolSede(vinculo: RolDeUsuario, rolNombre: string): void {
    if (!vinculo.barberiaId || this.procesandoRol()) return;
    if (rolNombre !== 'BARBERO' && rolNombre !== 'ADMIN_BARBERIA') return;
    if (rolNombre === vinculo.rolNombre) return;
    this.aplicarCambioSede(vinculo, { rolNombre }, `Rol actualizado en ${vinculo.barberiaNombre ?? 'la sede'}.`);
  }

  revocarAccesoSede(vinculo: RolDeUsuario): void {
    this.aplicarCambioSede(
      vinculo,
      { estado: 'INACTIVO' },
      `Acceso revocado en ${vinculo.barberiaNombre ?? 'la sede'}.`,
    );
  }

  reactivarAccesoSede(vinculo: RolDeUsuario): void {
    this.aplicarCambioSede(
      vinculo,
      { estado: 'ACTIVO' },
      `Acceso reactivado en ${vinculo.barberiaNombre ?? 'la sede'}.`,
    );
  }

  /**
   * I-06 · un solo camino para los tres cambios de sede. El backend ya no exige
   * `rolNombre` cuando solo cambia el estado, así que cada acción manda lo suyo
   * y nada más.
   */
  private aplicarCambioSede(
    vinculo: RolDeUsuario,
    dto: { rolNombre?: 'BARBERO' | 'ADMIN_BARBERIA'; estado?: 'ACTIVO' | 'INACTIVO' },
    mensaje: string,
  ): void {
    const usuario = this.usuarioRoles();
    if (!usuario || !vinculo.barberiaId || this.procesandoRol()) return;

    this.procesandoRol.set(true);
    this.errorRoles.set(null);

    this.service.actualizarVinculoSede(vinculo.barberiaId, usuario.id, dto).subscribe({
      next: () => {
        this.procesandoRol.set(false);
        this.avisar(mensaje);
        this.cargarRoles(usuario.id);
        this.recargar();
      },
      error: (err) => {
        this.procesandoRol.set(false);
        this.errorRoles.set(
          mensajeDeError(err, 'No se pudo actualizar el rol en la sede'),
        );
        // El select vuelve al valor real: el cambio no se aplicó.
        this.cargarRoles(usuario.id);
      },
    });
  }

  /**
   * La tabla se alimenta del listado y las tarjetas del KPI: tras escribir en la
   * bandeja (alta, suspensión, borrado o cambio de rol) hay que releer los dos.
   */
  recargar(): void {
    this.service.invalidarResumen();
    this.cargar();
  }

  // ── Etiquetas y colores ────────────────────────────────────────────────────

  claseEstado(estadoCuenta: string): string {
    if (estadoCuenta === 'SUSPENDIDO') {
      return 'bg-rose-500/10 text-rose-400 border-rose-500/25';
    }
    if (estadoCuenta === 'PENDIENTE_VERIFICACION') {
      return 'bg-amber-500/10 text-amber-300 border-amber-500/30';
    }
    return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25';
  }

  iconoEstado(estadoCuenta: string): string {
    if (estadoCuenta === 'SUSPENDIDO') return 'pi-ban';
    if (estadoCuenta === 'PENDIENTE_VERIFICACION') return 'pi-clock';
    return 'pi-check-circle';
  }

  /** Texto legible del estado; el valor interno se mantiene en la URL y el API. */
  etiquetaEstado(estadoCuenta: string): string {
    return estadoCuenta === 'PENDIENTE_VERIFICACION'
      ? 'Pendiente de verificación'
      : estadoCuenta;
  }

  /** El rol global se destaca; los de sede son contexto y van en zinc. */
  claseRol(rol: string): string {
    return rol === 'ADMINISTRADOR'
      ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
      : 'bg-zinc-800/80 text-zinc-300 border-zinc-700';
  }

  etiquetaAccion(accion: string): string {
    const etiquetas: Record<string, string> = {
      USUARIO_CREADO: 'Cuenta creada',
      CUENTA_SUSPENDIDA: 'Cuenta suspendida',
      CUENTA_REACTIVADA: 'Cuenta reactivada',
      RECUPERACION_PASSWORD_EXITOSA: 'Contraseña restablecida',
    };

    return etiquetas[accion] ?? accion.replaceAll('_', ' ').toLowerCase();
  }

  iconoAccion(accion: string): string {
    if (accion === 'CUENTA_SUSPENDIDA') return 'pi-ban';
    if (accion === 'CUENTA_REACTIVADA') return 'pi-replay';
    if (accion === 'USUARIO_CREADO') return 'pi-user-plus';
    return 'pi-info-circle';
  }

  claseAccion(accion: string): string {
    if (accion === 'CUENTA_SUSPENDIDA') {
      return 'bg-rose-500/10 border-rose-500/25 text-rose-400';
    }
    if (accion === 'CUENTA_REACTIVADA') {
      return 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400';
    }
    if (accion === 'USUARIO_CREADO') {
      return 'bg-amber-500/10 border-amber-500/25 text-amber-400';
    }
    return 'bg-zinc-800 border-zinc-700 text-zinc-400';
  }

  /** `contexto.nuevo.estadoCuenta` de una suspensión o reactivación. */
  estadoResultante(evento: UsuarioAuditoriaEvento): string | null {
    const nuevo = evento.contexto?.['nuevo'];

    if (!nuevo || typeof nuevo !== 'object' || Array.isArray(nuevo)) {
      return null;
    }

    const estado = (nuevo as Record<string, unknown>)['estadoCuenta'];
    return typeof estado === 'string' ? estado : null;
  }

  /** `contexto.sesionesCerradas`: solo las suspensiones cierran sesiones. */
  sesionesCerradas(evento: UsuarioAuditoriaEvento): boolean {
    return evento.contexto?.['sesionesCerradas'] === true;
  }

  /** `contexto.rol` del alta: con qué rol nació la cuenta. */
  rolDelEvento(evento: UsuarioAuditoriaEvento): string | null {
    const rol = evento.contexto?.['rol'];
    return typeof rol === 'string' ? rol : null;
  }

  private avisar(texto: string): void {
    this.toast.success(texto, 'Usuarios');
  }
}
