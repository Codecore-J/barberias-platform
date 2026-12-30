import { CommonModule } from '@angular/common';
import {
  AfterViewChecked,
  Component,
  ElementRef,
  HostListener,
  ViewChild,
  computed,
  inject,
  model,
  output,
  signal,
} from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { filter } from 'rxjs';
import { AuthService } from '../../../auth/auth.service';
import { NotificationService } from '../../../core/services/notification.service';
import { AvisosReservaService } from '../../../core/services/avisos-reserva.service';
import { TenantService } from '../../../core/services/tenant.service';
import { ETIQUETA_ROL, RolSesion, rolEfectivo, esCuentaDualAdminBarbero } from '../../../core/utils/rol.js';
import { VistaAdminService } from '../../../core/services/vista-admin.service';
import {
  gruposVisiblesPara,
  type GrupoNav,
} from '../menu-navegacion.js';

/**
 * T-14 · shell del panel de administración: sidebar lateral colapsable.
 *
 * Sustituye al navbar flotante SOLO para el staff (ADMINISTRADOR,
 * ADMIN_BARBERIA y BARBERO). No declara rutas ni guardas: cada entrada apunta a
 * la ruta que ya existe con su `canActivate` intacto, y la lista se compone del
 * rol efectivo de la sesión para que nadie vea un módulo que el guard le va a
 * negar. El cliente conserva su navbar en `app-layout`.
 *
 * Medidas: 240px expandida, 72px colapsada (solo iconos + `title`), drawer con
 * backdrop por debajo de 1024px. El colapso se recuerda en `localStorage`.
 */
@Component({
  selector: 'app-admin-shell',
  standalone: true,
  imports: [CommonModule, RouterLink, RouterLinkActive],
  template: `
    <!-- BARRA SUPERIOR MÓVIL -->
    <header
      class="lg:hidden fixed inset-x-0 top-0 z-[70] flex h-16 items-center justify-between gap-3 border-b border-amber-500/20 bg-[#0b0b0e]/95 px-4 backdrop-blur-xl"
    >
      <button
        type="button"
        (click)="toggleDrawer()"
        class="flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-700/60 bg-zinc-900/80 text-zinc-300 transition-colors hover:text-amber-400 focus:outline-none"
        aria-label="Abrir menú de navegación"
        [attr.aria-expanded]="drawerAbierto()"
      >
        <i class="pi pi-bars text-sm"></i>
      </button>

      <a routerLink="/" class="flex min-w-0 flex-1 items-center gap-2" aria-label="Imperial Barbers, ir al inicio">
        <img
          src="img/brand/logo-256.png"
          alt=""
          width="256"
          height="246"
          class="mt-1 h-9 w-auto shrink-0 drop-shadow-[0_3px_10px_rgba(0,0,0,0.55)]"
        />
                <span
          class="min-w-0 truncate text-[10px] font-medium text-zinc-400 mt-1">{{ nombreSede() }}</span>
      </a>

      @if (esCuentaDual()) {
        <select
          class="shrink-0 rounded-lg border border-amber-500/30 bg-zinc-900/80 px-2 py-1 text-[10px] font-semibold text-amber-300 focus:outline-none"
          [value]="vista()"
          (change)="cambiarVista($any($event.target).value)"
        >
          <option value="admin">Administrar sede</option>
          <option value="barbero">Atender clientes</option>
        </select>
      }

      <span
        class="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-gradient-to-tr from-amber-600 to-amber-300 text-xs font-bold text-zinc-950"
        [title]="nombreUsuario()"
      >
        {{ iniciales() }}
      </span>
    </header>

    <!-- FONDO OSCURECIDO DEL DRAWER -->
    @if (drawerAbierto()) {
      <div
        class="sidebar-backdrop fixed inset-0 z-[55] bg-black/70 backdrop-blur-sm lg:hidden"
        (click)="cerrarDrawer()"
        aria-hidden="true"
      ></div>
    }

    <!-- SIDEBAR -->
    <aside
      class="app-sidebar"
      [class.colapsado]="compacto()"
      [class.abierta-movil]="drawerAbierto()"
      aria-label="Opciones del panel"
    >
      <!-- Encabezado: marca + colapsar -->
      <div class="sidebar-brand relative flex items-center gap-2 border-b border-amber-500/20 px-3 py-4" [class.pr-11]="!compacto()">
        <a routerLink="/" class="flex min-w-0 flex-1 items-center gap-2 overflow-hidden" aria-label="Imperial Barbers, ir al inicio">
          <img
            src="img/brand/logo-256.png"
            alt=""
            width="256"
            height="246"
            class="w-auto shrink-0 drop-shadow-[0_4px_12px_rgba(0,0,0,0.55)]"
            [class.h-9]="compacto()"
            [class.h-11]="!compacto()"
          />
          @if (!compacto()) {
            <span
              class="marca-sidebar-texto block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap truncate text-[8px] font-medium uppercase leading-tight tracking-[0.04em] text-zinc-400"
              [title]="rotuloPanel()"
            >
              {{ rotuloPanel() }}
            </span>
          }
        </a>

        <!--
          El control de colapso va montado en el borde del panel (no en la
          fila de la marca): así el nombre completo de la barbería cabe a 240px
          y sigue siendo accesible con la barra colapsada.
        -->
        <button
          type="button"
          (click)="toggleColapsado()"
          class="sidebar-collapse-btn absolute right-2 top-1/2 z-10 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border-2 border-amber-500/50 bg-[#141418] text-amber-300 shadow-[0_6px_20px_rgba(0,0,0,0.55)] transition-all duration-300 hover:scale-105 hover:border-amber-400 hover:bg-amber-500/15 hover:text-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 lg:flex"
          [attr.aria-label]="compacto() ? 'Expandir el panel de opciones' : 'Ocultar el panel de opciones'"
          [attr.aria-expanded]="!compacto()"
          [title]="compacto() ? 'Expandir opciones' : 'Ocultar opciones'"
        >
          <i class="text-[11px] font-bold" [class]="compacto() ? 'pi pi-angle-double-right' : 'pi pi-angle-double-left'"></i>
        </button>

        <button
          type="button"
          (click)="cerrarDrawer()"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 border-amber-500/35 bg-amber-500/10 text-amber-300 shadow-md transition-all duration-300 hover:border-amber-400 hover:bg-amber-500/20 hover:text-amber-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 lg:hidden"
          aria-label="Cerrar panel de opciones"
          title="Cerrar"
        >
          <i class="pi pi-times text-sm font-bold"></i>
        </button>
      </div>

      <!-- Contexto de sede (tenant) -->
      <div class="border-b border-amber-500/15 px-3 py-2.5">
        @if (compacto()) {
          <a
            routerLink="/barberias"
            class="mx-auto grid h-9 w-9 place-items-center rounded-lg text-amber-400 transition-colors hover:bg-white/5"
            [title]="'Sede activa: ' + nombreSede() + ' · cambiar'"
            aria-label="Cambiar de sede"
          >
            <i class="pi pi-shop text-sm"></i>
          </a>
        } @else {
          <div class="flex items-center gap-2">
            <i class="pi pi-shop text-sm text-amber-400"></i>
            <p class="min-w-0 flex-1 truncate text-xs font-medium text-zinc-200" [title]="nombreSede()">{{ nombreSede() }}</p>
            <a
              routerLink="/barberias"
              (click)="cerrarDrawer()"
              class="text-[10px] font-semibold text-amber-400 transition-colors hover:text-amber-300"
              [title]="haySedeActiva() ? 'Cambiar de sede' : 'Elegir sede'"
            >
              {{ haySedeActiva() ? 'Cambiar' : 'Elegir' }}
            </a>
          </div>
          @if (esCuentaDual()) {
            <div class="mt-2 flex items-center gap-1 rounded-lg bg-zinc-900/60 p-1">
              <button
                type="button"
                (click)="cambiarVista('admin')"
                class="flex-1 rounded-md px-2 py-1 text-[10px] font-semibold transition-colors"
                [class.bg-amber-500/20]="vista() === 'admin'"
                [class.text-amber-300]="vista() === 'admin'"
                [class.text-zinc-400]="vista() !== 'admin'"
                [attr.aria-pressed]="vista() === 'admin'"
                aria-label="Administrar sede"
                title="Administrar sede"
              >
                Administrar
              </button>
              <button
                type="button"
                (click)="cambiarVista('barbero')"
                class="flex-1 rounded-md px-2 py-1 text-[10px] font-semibold transition-colors"
                [class.bg-amber-500/20]="vista() === 'barbero'"
                [class.text-amber-300]="vista() === 'barbero'"
                [class.text-zinc-400]="vista() !== 'barbero'"
                [attr.aria-pressed]="vista() === 'barbero'"
                aria-label="Atender clientes"
                title="Atender clientes"
              >
                Atender
              </button>
            </div>
          }
          @if (esAdministrador() && haySedeActiva()) {
            <button
              type="button"
              (click)="salirDeSede()"
              class="mt-2 w-full text-left text-[10px] font-semibold text-rose-400 transition-colors hover:text-rose-300"
              aria-label="Salir de la sede y volver a la vista global"
              title="Salir de la sede y volver a la vista global"
            >
              Salir de la sede
            </button>
          }
        }
      </div>

      <!-- Navegación principal: cada grupo es una tarjeta con borde visible -->
      <div class="relative flex flex-col">
      <nav #navModulos class="nav-scroll space-y-3 overflow-y-auto px-2.5 py-3" style="padding-bottom: 24px" aria-label="Módulos" (scroll)="alHacerScrollNav()">
        @for (grupo of grupos(); track grupo.titulo) {
          <section class="sidebar-nav-card">
            @if (!compacto()) {
              <p class="px-2 pb-1 pt-3 text-[9px] font-bold uppercase tracking-[0.12em] text-zinc-500">
                {{ grupo.titulo }}
              </p>
            }
            <ul class="space-y-1">
              @for (item of grupo.items; track item.ruta) {
                <li>
                  <a
                    [routerLink]="item.ruta"
                    routerLinkActive="activo"
                    [routerLinkActiveOptions]="{ exact: true }"
                    (click)="cerrarDrawer()"
                    class="nav-item"
                    [class.justify-center]="compacto()"
                    [attr.aria-label]="item.etiqueta"
                    [title]="item.etiqueta"
                  >
                    <i [class]="item.icono"></i>
                    @if (!compacto()) {
                      <span class="min-w-0 flex-1 truncate">{{ item.etiqueta }}</span>
                    }
                  </a>
                </li>
              }
            </ul>
          </section>
        }
      </nav>
      </div>

      <!-- Pie: notificaciones y perfil (los horarios ya viven en el menú) -->
      <div class="sidebar-footer space-y-2 border-t border-amber-500/20 bg-zinc-900/35 px-2.5 py-3">
        @if (avisos.pendientes() > 0) {
          <a
            routerLink="/admin/agenda"
            (click)="cerrarDrawer()"
            class="nav-item nav-pendientes w-full"
            [class.justify-center]="compacto()"
            [attr.aria-label]="'Reservas pendientes: ' + avisos.pendientes()"
            [title]="compacto() ? avisos.pendientes() + ' reservas pendientes' : ''"
          >
            <span class="relative">
              <i class="pi pi-clock"></i>
              <span
                class="absolute -right-1.5 -top-1.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-amber-500 px-0.5 text-[8px] font-extrabold text-zinc-950"
              >
                {{ avisos.pendientes() }}
              </span>
            </span>
            @if (!compacto()) {
              <span class="min-w-0 flex-1 text-left">Reservas pendientes</span>
              <span class="text-[10px] font-bold text-amber-400">{{ avisos.pendientes() }}</span>
            }
          </a>
        }

        <button
          type="button"
          data-notif
          (click)="toggleNotificaciones()"
          class="nav-item w-full"
          [class.justify-center]="compacto()"
          [attr.aria-expanded]="notificacionesAbierto()"
          aria-haspopup="true"
          [attr.aria-label]="'Notificaciones' + (notificacionService.noLeidasCount() > 0 ? ': ' + notificacionService.noLeidasCount() + ' sin leer' : '')"
          [title]="compacto() ? 'Notificaciones' : ''"
        >
          <span class="relative">
            <i class="pi pi-bell"></i>
            @if (notificacionService.noLeidasCount() > 0) {
              <span
                class="absolute -right-1.5 -top-1.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-amber-500 px-0.5 text-[8px] font-extrabold text-zinc-950"
              >
                {{ notificacionService.noLeidasCount() }}
              </span>
            }
          </span>
          @if (!compacto()) {
            <span class="min-w-0 flex-1 text-left">Notificaciones</span>
            @if (notificacionService.noLeidasCount() > 0) {
              <span class="text-[10px] font-bold text-amber-400">{{ notificacionService.noLeidasCount() }}</span>
            }
          }
        </button>

        <!-- Usuario autenticado -->
        <div class="sidebar-user-card px-2 py-2">
          @if (compacto()) {
            <div class="flex flex-col items-center gap-2">
              <span
                class="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-tr from-amber-600 to-amber-300 text-[11px] font-bold text-zinc-950"
                [title]="nombreUsuario() + ' · ' + chipsRol().join(' + ')"
              >
                {{ iniciales() }}
              </span>
              <button
                type="button"
                (click)="salir()"
                class="grid h-7 w-7 place-items-center rounded-lg text-rose-400 transition-colors hover:bg-rose-950/40 hover:text-rose-300 focus:outline-none"
                aria-label="Cerrar sesión"
                title="Cerrar sesión"
              >
                <i class="pi pi-sign-out text-xs"></i>
              </button>
            </div>
          } @else {
            <div class="flex items-center gap-2">
              <span
                class="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gradient-to-tr from-amber-600 to-amber-300 text-[11px] font-bold text-zinc-950"
              >
                {{ iniciales() }}
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-xs font-semibold leading-tight text-zinc-100" [title]="nombreUsuario()">
                  {{ nombreUsuario() }}
                </span>
              </span>
            </div>

            @if (chipsRol().length > 0) {
              <div class="mt-1 flex flex-wrap gap-1">
                @for (chip of chipsRol(); track chip) {
                  <span class="rounded bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-medium text-amber-300">
                    {{ chip }}
                  </span>
                }
              </div>
            }

            <button
              type="button"
              (click)="salir()"
              class="mt-2 w-full rounded px-2 py-1.5 text-left text-[11px] font-medium text-rose-400 transition-colors hover:bg-rose-950/30 hover:text-rose-300 focus:outline-none"
              aria-label="Cerrar sesión"
              title="Cerrar sesión"
            >
              <i class="pi pi-sign-out text-[10px] mr-1.5" aria-hidden="true"></i>Cerrar sesión
            </button>
          }
        </div>
      </div>
    </aside>

    <!-- BARRA DE NAVEGACIÓN INFERIOR MÓVIL -->
    <nav
      class="mobile-bottom-bar app-bottom-nav sm:hidden fixed inset-x-0 bottom-0 z-[60] flex items-center justify-around border-t border-amber-500/20 bg-[#0b0b0e]/95 px-2 py-1.5 backdrop-blur-xl"
      aria-label="Navegación principal"
    >
      @for (item of bottomNavItems(); track item.ruta) {
        <a
          [routerLink]="item.ruta"
          routerLinkActive="text-amber-400 font-bold"
          [routerLinkActiveOptions]="{ exact: true }"
          (click)="cerrarDrawer()"
          class="flex flex-col items-center gap-0.5 px-2 py-1 min-w-[56px] min-h-[44px] justify-center text-zinc-400 transition-colors hover:text-amber-300"
          [attr.aria-label]="item.etiqueta"
        >
          <span class="relative">
            <i [class]="item.icono + ' text-lg'" aria-hidden="true"></i>
            @if (item.ruta === '/admin/agenda' && avisos.pendientes() > 0) {
              <span
                class="absolute -right-2 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-amber-500 px-1 text-[9px] font-extrabold text-zinc-950"
              >
                {{ avisos.pendientes() }}
              </span>
            }
          </span>
          <span class="text-[9px] font-semibold leading-none">{{ item.etiqueta }}</span>
        </a>
      }
      <button
        type="button"
        (click)="toggleDrawer()"
        class="flex flex-col items-center gap-0.5 px-2 py-1 min-w-[56px] min-h-[44px] justify-center text-zinc-400 transition-colors hover:text-amber-300"
        aria-label="Más opciones"
        [attr.aria-expanded]="drawerAbierto()"
      >
        <i class="pi pi-ellipsis-h text-lg" aria-hidden="true"></i>
        <span class="text-[9px] font-semibold leading-none">Más</span>
      </button>
    </nav>

    <!-- PANEL DE NOTIFICACIONES (una sola instancia, anclada al sidebar) -->
    @if (notificacionesAbierto()) {
      <div
        data-notif
        class="panel-solid panel-opciones fixed right-4 top-20 z-[80] w-[min(20rem,calc(100vw-2rem))] rounded-2xl border-2 border-amber-500/40 p-3 shadow-2xl lg:bottom-40 lg:left-3 lg:right-auto lg:top-auto lg:w-72"
      >
        <div class="flex items-center justify-between gap-2 border-b border-zinc-700/70 pb-2">
          <span class="font-display text-xs font-semibold text-zinc-200">Notificaciones</span>
          <div class="flex items-center gap-2">
            <button
              type="button"
              (click)="marcarTodasComoLeidas()"
              class="btn-icono rounded-lg px-1.5 py-1 text-[10px] font-medium text-amber-400 hover:bg-amber-500/10 hover:text-amber-300"
              aria-label="Marcar todas las notificaciones como leídas"
              title="Marcar todo leído"
            >
              <i class="pi pi-check-double" aria-hidden="true"></i>
              <span class="btn-icono__texto">Marcar todo leído</span>
            </button>
            <button
              type="button"
              (click)="notificacionesAbierto.set(false)"
              class="grid h-6 w-6 place-items-center rounded-lg border border-zinc-600/70 text-zinc-400 transition-colors hover:border-amber-500/50 hover:text-amber-300"
              aria-label="Cerrar notificaciones"
              title="Cerrar"
            >
              <i class="pi pi-times text-[10px]"></i>
            </button>
          </div>
        </div>
        @if (avisos.pendientes() > 0) {
          <a
            routerLink="/admin/agenda"
            (click)="notificacionesAbierto.set(false)"
            class="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/15 px-2.5 py-2 text-[11px] font-semibold text-amber-300 transition-colors hover:bg-amber-500/25"
          >
            <span class="flex items-center gap-1.5">
              <i class="pi pi-clock text-[10px]" aria-hidden="true"></i>
              Reservas pendientes
            </span>
            <span class="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-zinc-950">
              {{ avisos.pendientes() }}
            </span>
          </a>
        }
        <button
          type="button"
          (click)="avisos.activarAvisos()"
          class="btn-icono mt-2 rounded-lg border border-zinc-700/60 bg-zinc-900/80 px-2 py-1.5 text-[10px] font-semibold text-zinc-300 transition-colors hover:border-amber-500/40 hover:text-amber-300"
          [attr.aria-label]="avisos.permiso() === 'granted'
            ? 'Avisos y sonido activados'
            : avisos.permiso() === 'denied'
              ? 'Avisos bloqueados en el navegador'
              : 'Activar avisos y sonido'"
          [title]="avisos.permiso() === 'granted'
            ? 'Avisos y sonido activados'
            : avisos.permiso() === 'denied'
              ? 'Avisos bloqueados en el navegador'
              : 'Activar avisos y sonido'"
        >
          <i
            class="pi pi-bell"
            [class.text-emerald-400]="avisos.permiso() === 'granted'"
            aria-hidden="true"
          ></i>
          <span class="btn-icono__texto">
            @if (avisos.permiso() === 'granted') {
              Avisos y sonido activados
            } @else if (avisos.permiso() === 'denied') {
              Avisos bloqueados en el navegador
            } @else {
              Activar avisos y sonido
            }
          </span>
        </button>
        <div class="mt-2 max-h-64 space-y-1.5 overflow-y-auto">
          @if (cargandoNotificaciones()) {
            <div class="py-5 text-center text-[11px] space-y-1.5" role="status" aria-live="polite">
              <i class="pi pi-spin pi-spinner mb-1.5 block text-xl text-amber-400" aria-hidden="true"></i>
              <p class="font-semibold text-zinc-200">Cargando notificaciones</p>
              <p class="text-[10px] text-zinc-400">Buscando avisos de la sede…</p>
            </div>
          } @else if (notificacionService.notificaciones().length === 0) {
            <div class="py-5 text-center text-[11px] space-y-2">
              <div class="mx-auto flex h-10 w-10 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-400">
                <i class="pi pi-bell text-sm" aria-hidden="true"></i>
              </div>
              <p class="font-semibold text-zinc-200">Estás al día</p>
              <p class="text-[10px] text-zinc-400">Aquí verás avisos de citas, cobros y cambios de estado.</p>
              <button
                type="button"
                (click)="recargarNotificaciones()"
                class="btn-icono rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[10px] font-semibold text-amber-300 transition-colors hover:bg-amber-500/20"
                aria-label="Actualizar notificaciones"
                title="Actualizar notificaciones"
              >
                <i class="pi pi-refresh" aria-hidden="true"></i>
                <span class="btn-icono__texto">Actualizar</span>
              </button>
            </div>
          } @else {
            @for (item of notificacionService.notificaciones(); track item.id) {
              <button
                type="button"
                (click)="marcarComoLeida(item)"
                class="w-full rounded-lg border p-2 text-left transition-colors"
                [ngClass]="
                  item.leido
                    ? 'border-zinc-800/60 bg-zinc-900/40 opacity-70'
                    : 'border-amber-500/30 bg-zinc-900/80 hover:bg-zinc-800'
                "
              >
                <span class="block text-[11px] font-semibold" [ngClass]="item.leido ? 'text-zinc-400' : 'text-amber-300'">
                  {{ item.titulo }}
                </span>
                <span class="mt-0.5 block text-[10px]" [ngClass]="item.leido ? 'text-zinc-400' : 'text-zinc-300'">
                  {{ item.mensaje }}
                </span>
              </button>
            }
          }
        </div>
      </div>
    }
  `,
})
export class AdminShellComponent implements AfterViewChecked {
  constructor() {
    // Las rutas /barbero/* son de operación del barbero: una cuenta dual
    // ADMIN_BARBERIA + BARBERO que las abre directamente (sin pulsar
    // "Atender") debe ver el armazón de barbero, no el de administración.
    const activarModoBarbero = (url: string) => {
      if (url.split('?')[0].startsWith('/barbero/')) {
        this.vistaAdmin.set('barbero');
      }
    };
    activarModoBarbero(this.router.url);
    this.router.events
      .pipe(filter((evento): evento is NavigationEnd => evento instanceof NavigationEnd))
      .subscribe((evento) => activarModoBarbero(evento.urlAfterRedirects));
  }

  protected readonly authService = inject(AuthService);
  protected readonly tenantService = inject(TenantService);
  private readonly router = inject(Router);
  protected readonly notificacionService = inject(NotificationService);
  protected readonly avisos = inject(AvisosReservaService);

  /** Colapso compartido con `app-layout`, que ajusta el margen del contenido. */
  readonly colapsado = model(false);
  readonly cerrarSesion = output<void>();
  readonly drawerAbierto = signal(false);
  readonly notificacionesAbierto = signal(false);

  /** `true` cuando el menú no cabe entero y queda más abajo (pista de scroll). */
  readonly hayMasNav = signal(false);

  /** Navegación inferior móvil: 4-5 destinos por rol + botón "Más" que abre el drawer. */
  readonly bottomNavItems = computed<{ ruta: string; etiqueta: string; icono: string }[]>(() => {
    const rol = this.rol();
    if (rol === 'ADMINISTRADOR') {
      return [
        { ruta: '/barberias', etiqueta: 'Barberías', icono: 'pi pi-building' },
        { ruta: '/admin/usuarios', etiqueta: 'Usuarios', icono: 'pi pi-id-card' },
        { ruta: '/admin/tickets', etiqueta: 'Tickets', icono: 'pi pi-receipt' },
        { ruta: '/admin/analiticas', etiqueta: 'Analíticas', icono: 'pi pi-chart-bar' },
      ];
    }
    if (rol === 'ADMIN_BARBERIA') {
      return [
        { ruta: '/admin/agenda', etiqueta: 'Agenda', icono: 'pi pi-calendar' },
        { ruta: '/admin/servicios', etiqueta: 'Servicios', icono: 'pi pi-list' },
        { ruta: '/admin/horarios', etiqueta: 'Horarios', icono: 'pi pi-clock' },
        { ruta: '/admin/tickets', etiqueta: 'Tickets', icono: 'pi pi-receipt' },
      ];
    }
    // BARBERO
    return [
      { ruta: '/admin/agenda', etiqueta: 'Agenda', icono: 'pi pi-calendar' },
      { ruta: '/barbero/servicios', etiqueta: 'Servicios', icono: 'pi pi-briefcase' },
      { ruta: '/barbero/horarios', etiqueta: 'Horario', icono: 'pi pi-clock' },
      { ruta: '/barbero/antecedentes', etiqueta: 'Antecedentes', icono: 'pi pi-shield' },
    ];
  });
  @ViewChild('navModulos') private navModulos?: ElementRef<HTMLElement>;

  /** En móvil el drawer siempre se abre expandido, aunque el escritorio esté colapsado. */
  readonly compacto = computed(() => this.colapsado() && !this.drawerAbierto());

  /** Vista elegida por una cuenta dual ADMIN_BARBERIA + BARBERO. */
  readonly vistaAdmin = inject(VistaAdminService);
  readonly vista = this.vistaAdmin.vista;

  readonly esCuentaDual = computed(() =>
    esCuentaDualAdminBarbero(this.authService.authState().user?.roles),
  );

  readonly rol = computed<RolSesion>(() => {
    const roles = this.authService.authState().user?.roles;
    if (!esCuentaDualAdminBarbero(roles)) return rolEfectivo(roles);
    return this.vista() === 'barbero' ? 'BARBERO' : 'ADMIN_BARBERIA';
  });

  readonly esAdministrador = computed(() => this.rol() === 'ADMINISTRADOR');

  readonly haySedeActiva = computed(() => !!this.tenantService.barberiaActiva());

  readonly nombreSede = computed(
    () => this.tenantService.barberiaActiva()?.nombre ?? 'Sin sede seleccionada',
  );

  readonly nombreUsuario = computed(
    () => this.authService.authState().user?.nombreCompleto ?? 'Usuario',
  );

  readonly correoUsuario = computed(() => this.authService.authState().user?.correo ?? '');

  /**
   * Insignias de rol de la cuenta. Se recorren TODOS los roles del token para
   * que una cuenta dual (ADMIN_BARBERIA + BARBERO) muestre las dos, sin repetir
   * la etiqueta cuando el backend devuelve el mismo rol dos veces.
   */
  readonly chipsRol = computed<string[]>(() => {
    const roles = this.authService.authState().user?.roles ?? [];
    const etiquetas = roles.map((rol) => ETIQUETA_ROL[rol as RolSesion] ?? rol);
    return [...new Set(etiquetas)];
  });

  /**
   * T-91 · menú generado desde `DEFINICIONES_MENU` y filtrado por el rol
   * efectivo. Cada ruta apunta a la que ya existe con su guard intacto; aquí
   * solo se decide qué se pinta.
   */
  readonly grupos = computed<GrupoNav[]>(() => {
    const grupos = gruposVisiblesPara(this.rol());
    if (!this.esCuentaDual()) return grupos;
    // Cuenta dual: una sola experiencia de horarios. Se oculta "Mis horarios"
    // (el componente de admin ya incluye la plantilla del barbero) y se asegura
    // que "Horarios" esté disponible en ambas vistas.
    const filtrados = grupos
      .map((g) => ({
        ...g,
        items: g.items.filter((i) => i.ruta !== '/barbero/horarios'),
      }))
      .filter((g) => g.items.length > 0);
    const tieneHorarios = filtrados.some((g) => g.items.some((i) => i.ruta === '/admin/horarios'));
    if (!tieneHorarios) {
      const grupo = filtrados[0];
      if (grupo) {
        grupo.items.unshift({ ruta: '/admin/horarios', etiqueta: 'Horarios', icono: 'pi pi-clock' });
      }
    }
    return filtrados;
  });

  readonly iniciales = computed(() => {
    const nombre = this.nombreUsuario().trim();
    const partes = nombre.split(/\s+/);
    if (partes.length >= 2) return (partes[0][0] + partes[1][0]).toUpperCase();
    return nombre.slice(0, 2).toUpperCase() || 'U';
  });

  ngAfterViewChecked(): void {
    this.actualizarNavScroll();
  }

  protected alHacerScrollNav(): void {
    this.actualizarNavScroll();
  }

  private actualizarNavScroll(): void {
    const nav = this.navModulos?.nativeElement;
    if (!nav) {
      if (this.hayMasNav()) this.hayMasNav.set(false);
      return;
    }
    const hay = nav.scrollHeight - nav.scrollTop - nav.clientHeight > 8;
    if (hay !== this.hayMasNav()) this.hayMasNav.set(hay);
  }

  @HostListener('window:resize')
  alCambiarTamano(): void {
    this.actualizarNavScroll();
  }

  toggleColapsado(): void {
    this.colapsado.update((valor) => !valor);
    localStorage.setItem('sidebar_admin_colapsado', String(this.colapsado()));
    this.actualizarNavScroll();
  }

  toggleDrawer(): void {
    this.drawerAbierto.update((abierto) => !abierto);
    this.notificacionesAbierto.set(false);
  }

  cerrarDrawer(): void {
    this.drawerAbierto.set(false);
  }

  toggleNotificaciones(): void {
    this.notificacionesAbierto.update((abierto) => !abierto);
    if (this.notificacionesAbierto()) {
      this.notificacionService.asegurarCargadas().subscribe();
    }
  }

  marcarComoLeida(item: { id: string; leido: boolean }): void {
    if (item.leido) return;
    this.notificacionService.marcarComoLeida(item.id).subscribe();
  }

  protected cargandoNotificaciones(): boolean {
    return this.notificacionService.isLoading ? this.notificacionService.isLoading() : false;
  }

  protected recargarNotificaciones(): void {
    this.notificacionService.cargarNotificaciones?.().subscribe();
  }

  marcarTodasComoLeidas(): void {
    this.notificacionService.marcarTodasComoLeidas().subscribe();
  }

  salir(): void {
    this.cerrarSesion.emit();
  }

  cambiarVista(vista: 'admin' | 'barbero'): void {
    this.vistaAdmin.set(vista);
    this.cerrarDrawer();
    this.router.navigate(['/admin/agenda']);
  }

  readonly rotuloPanel = computed(() =>
    this.rol() === 'BARBERO' ? 'Panel de barbero' : 'Panel de administración',
  );

  /**
   * El ADMINISTRADOR global sale del contexto de sede y vuelve a la vista
   * global (sin sede activa). Limpia la sede activa en memoria y en
   * `localStorage`, purga los datos de sede pegados y navega al inicio.
   */
  salirDeSede(): void {
    this.tenantService.setBarberiaActiva(null);
    this.cerrarDrawer();
    this.router.navigate(['/']);
  }

  @HostListener('document:keydown.escape')
  alPresionarEscape(): void {
    this.cerrarDrawer();
    this.notificacionesAbierto.set(false);
  }

  @HostListener('document:click', ['$event'])
  alClicDocumento(evento: MouseEvent): void {
    const objetivo = evento.target as HTMLElement | null;
    if (!objetivo?.closest('[data-notif]')) {
      this.notificacionesAbierto.set(false);
    }
  }
}
