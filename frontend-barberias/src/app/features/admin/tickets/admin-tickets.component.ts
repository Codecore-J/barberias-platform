import { Component, DestroyRef, inject, signal, computed, resource } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { mensajeDeError } from '../../../core/utils/error-message';
import { CommonModule, CurrencyPipe, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { esAdministradorPlataforma } from '../../../core/utils/rol';
import { PagosService, PagoHistorial } from '../../../core/services/pagos.service';
import { CajaService } from '../../../core/services/caja.service';
import { TenantService } from '../../../core/services/tenant.service';
import { AuthService } from '../../../auth/auth.service';

import { ModalShellComponent } from '../../../shared/ui/modal-shell/modal-shell.component';
import { ToastService } from '../../../shared/ui/toast/toast.service';
import { EmptyStateComponent } from '../../../shared/ui/empty-state/empty-state.component';

@Component({
  selector: 'app-admin-tickets',
  standalone: true,
  imports: [CommonModule, CurrencyPipe, DatePipe, FormsModule, ModalShellComponent, EmptyStateComponent],
  template: `
    <div class="w-full max-w-6xl mx-auto space-y-8 bg-ambient-mesh">
      
      <!-- Header -->
      <div class="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <i class="pi pi-receipt text-xs"></i>
            <span>Auditoría Financiera Inmutable</span>
          </div>
          <h2 class="text-3xl font-display font-bold text-white">Historial de <span class="gold-gradient-text">Pagos</span></h2>
          <p class="text-sm text-zinc-400">Transacciones y facturación registradas en {{ tenantService.nombreBarberiaActiva() }}</p>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          @if (soloLectura()) {
            <span
              id="tickets-solo-lectura"
              class="px-3 py-1.5 rounded-full text-[11px] font-bold bg-white/5 border border-zinc-700 text-zinc-300 flex items-center gap-1.5"
            >
              <i class="pi pi-eye"></i> Solo lectura
            </span>
          }
          @if (isAdministradorGlobal() && !soloLectura()) {
            <button
              type="button"
              (click)="abrirModalPurga()"
              class="btn-icono rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-semibold text-rose-400 transition-all hover:bg-rose-500/20"
              aria-label="Purgar auditoría"
              title="Purgar auditoría"
            >
              <i class="pi pi-shield" aria-hidden="true"></i>
              <span class="btn-icono__texto">Purgar Auditoría</span>
            </button>
          }

          <button
            type="button"
            (click)="refrescarTodo()"
            [disabled]="refrescando()"
            class="btn-icono px-5 py-2.5 rounded-xl text-xs font-bold text-zinc-950 gold-gradient-bg shadow-[0_4px_16px_rgba(212,175,55,0.25)] transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
            [attr.aria-label]="refrescando() ? 'Actualizando...' : 'Refrescar'"
            [title]="refrescando() ? 'Actualizando...' : 'Refrescar'"
          >
            <i class="pi pi-refresh" [class.pi-spin]="refrescando()" aria-hidden="true"></i>
            <span class="btn-icono__texto">{{ refrescando() ? 'Actualizando...' : 'Refrescar' }}</span>
          </button>
        </div>
      </div>

      @if (soloLectura()) {
        <div class="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-xs sm:text-sm text-zinc-300 flex items-start gap-3 relative z-10" role="status">
          <i class="pi pi-eye text-amber-400 text-base mt-0.5 shrink-0" aria-hidden="true"></i>
          <p class="leading-relaxed">Solo lectura: estás supervisando esta sede como administrador de plataforma.</p>
        </div>
      }

      <!-- V3 fase 6 · CAJA DEL DÍA -->
      <section
        class="glass-panel rounded-3xl border p-5 sm:p-6 space-y-5 relative z-10"
        [class.border-emerald-500/30]="cajaService.caja()?.estado === 'CERRADO'"
        [class.border-white/10]="cajaService.caja()?.estado !== 'CERRADO'"
      >
        <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
          <div>
            <h3 class="text-lg font-bold text-white flex items-center gap-2">
              <i class="pi pi-lock-open text-amber-400 text-sm"></i>
              Caja del día
            </h3>
            <p class="text-xs text-zinc-400">
              Acumulado de cobros vivos por método
              @if (cajaService.caja()?.fecha) {
                · {{ cajaService.caja()!.fecha }}
                <!-- T-22 · la fecha es local de la SEDE: se dice en qué zona. -->
                @if (cajaService.caja()!.zonaHoraria) {
                  <span class="text-zinc-400">({{ cajaService.caja()!.zonaHoraria }})</span>
                }
              }
            </p>
          </div>

          @if (cajaService.caja(); as caja) {
            <span
              class="text-[10px] font-bold uppercase tracking-wider px-3 py-1 rounded-full border inline-flex items-center gap-1.5"
              [ngClass]="caja.estado === 'CERRADO'
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                : 'bg-amber-500/10 text-amber-300 border-amber-500/30'"
            >
              <i [class]="caja.estado === 'CERRADO' ? 'pi pi-lock' : 'pi pi-clock'"></i>
              {{ caja.estado === 'CERRADO' ? 'Caja cerrada' : 'Caja abierta' }}
            </span>
          }
        </div>

        @if (cajaService.cargando() && !cajaService.caja()) {
          <div class="flex flex-col items-center justify-center py-10 gap-2">
            <i class="pi pi-spin pi-spinner text-3xl text-amber-500/70"></i>
            <p class="text-xs text-zinc-400">Calculando el arqueo del día...</p>
          </div>
        } @else if (cajaService.caja(); as caja) {
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div class="rounded-2xl bg-zinc-950/60 border border-white/5 p-4">
              <p class="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold flex items-center gap-1.5">
                <i class="pi pi-money-bill text-amber-400"></i> Efectivo
              </p>
              <p class="text-2xl font-bold text-white mt-1">
                {{ caja.totales.efectivo | currency: 'USD' : 'symbol' : '1.2-2' }}
              </p>
            </div>
            <div class="rounded-2xl bg-zinc-950/60 border border-white/5 p-4">
              <p class="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold flex items-center gap-1.5">
                <i class="pi pi-credit-card text-amber-400"></i> Tarjeta
              </p>
              <p class="text-2xl font-bold text-white mt-1">
                {{ caja.totales.tarjeta | currency: 'USD' : 'symbol' : '1.2-2' }}
              </p>
            </div>
            <div class="rounded-2xl bg-zinc-950/60 border border-white/5 p-4">
              <p class="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold flex items-center gap-1.5">
                <i class="pi pi-mobile text-amber-400"></i> Transferencia
              </p>
              <p class="text-2xl font-bold text-white mt-1">
                {{ caja.totales.transferencia | currency: 'USD' : 'symbol' : '1.2-2' }}
              </p>
            </div>
            <div class="rounded-2xl bg-amber-500/10 border border-amber-500/25 p-4">
              <p class="text-[11px] uppercase tracking-wider text-amber-300/80 font-semibold flex items-center gap-1.5">
                <i class="pi pi-chart-line"></i> Total del día
              </p>
              <p class="text-2xl font-bold text-amber-300 mt-1">
                {{ caja.totales.general | currency: 'USD' : 'symbol' : '1.2-2' }}
              </p>
              @if (caja.totales.cantidadPagos !== null) {
                <p class="text-[10px] text-amber-200/60 mt-0.5">
                  {{ caja.totales.cantidadPagos }} cobro(s)
                </p>
              }
            </div>
          </div>

          <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pt-2 border-t border-white/5">
            @if (caja.estado === 'CERRADO') {
              <p class="text-xs text-emerald-300/90 flex items-center gap-2">
                <i class="pi pi-check-circle"></i>
                Caja cerrada por hoy{{ caja.cerradoAt ? (' a las ' + (caja.cerradoAt | date: 'HH:mm')) : '' }}.
                Los totales quedaron sellados y no cambian con anulaciones posteriores.
              </p>
              <span class="px-4 py-2 rounded-xl text-xs font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30">
                Arqueo completado
              </span>
            } @else if (soloLectura()) {
              <p class="text-xs text-zinc-400 flex items-start gap-2">
                <i class="pi pi-eye mt-0.5 text-amber-400"></i>
                <span>Solo lectura: el cierre de caja lo realiza el administrador de la sede.</span>
              </p>
            } @else {
              <p class="text-xs text-zinc-400 flex items-start gap-2">
                <i class="pi pi-info-circle mt-0.5 text-amber-400"></i>
                <span>
                  Cerrar la caja sella los totales de hoy y no se puede repetir. Revisa que el efectivo
                  físico coincida con el acumulado.
                </span>
              </p>
              <button
                type="button"
                (click)="abrirModalCierre()"
                [disabled]="cajaService.cerrando()"
                class="btn-icono whitespace-nowrap rounded-xl px-5 py-2.5 text-xs font-bold text-zinc-950 gold-gradient-bg shadow-[0_4px_16px_rgba(212,175,55,0.25)] transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Ejecutar cierre de caja"
                title="Ejecutar cierre de caja"
              >
                <i class="pi pi-lock" aria-hidden="true"></i>
                <span class="btn-icono__texto">Ejecutar Cierre de Caja</span>
              </button>
            }
          </div>
        }

        @if (cajaService.error()) {
          <div class="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300 flex items-start gap-2" role="alert">
            <i class="pi pi-exclamation-triangle mt-0.5"></i>
            <span class="flex-1">{{ cajaService.error() }}</span>
            <button
              type="button"
              (click)="cargarCaja()"
              class="btn-icono rounded-lg px-2.5 py-1 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 hover:text-white"
              aria-label="Reintentar cargar la caja"
              title="Reintentar"
            >
              <i class="pi pi-refresh" aria-hidden="true"></i>
              <span class="btn-icono__texto">Reintentar</span>
            </button>
          </div>
        }
      </section>

      <!-- MÉTRICAS RESUMEN -->
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-4 relative z-10">
        <div class="glass-panel p-4 rounded-2xl border border-white/5 flex items-center justify-between">
          <div>
            <p class="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold">Total Recaudado</p>
            <p class="text-xl sm:text-2xl font-bold text-white mt-1">{{ totalRecaudado() | currency:'USD':'symbol':'1.0-0' }}</p>
          </div>
          <div class="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
            <i class="pi pi-wallet text-lg"></i>
          </div>
        </div>

        <div class="glass-panel p-4 rounded-2xl border border-white/5 flex items-center justify-between">
          <div>
            <p class="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold">Pagos Vivos</p>
            <p class="text-xl sm:text-2xl font-bold text-white mt-1">{{ totalTickets() }}</p>
            @if (anulados() > 0) {
              <p class="text-[10px] text-rose-400 mt-0.5">{{ anulados() }} anulado(s)</p>
            }
          </div>
          <div class="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
            <i class="pi pi-receipt text-lg"></i>
          </div>
        </div>

        <div class="glass-panel p-4 rounded-2xl border border-white/5 flex items-center justify-between">
          <div>
            <p class="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold">Ticket Promedio</p>
            <p class="text-xl sm:text-2xl font-bold text-amber-400 mt-1">{{ ticketPromedio() | currency:'USD':'symbol':'1.0-0' }}</p>
          </div>
          <div class="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
            <i class="pi pi-chart-line text-lg"></i>
          </div>
        </div>

        <div class="glass-panel p-4 rounded-2xl border border-white/5 flex items-center justify-between">
          <div>
            <p class="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold">Efectivo / Tarjeta</p>
            <p class="text-xs font-semibold text-zinc-300 mt-1.5">
              <span class="font-bold text-white">{{ countEfectivo() }}</span> efec · 
              <span class="font-bold text-white">{{ countTarjeta() }}</span> tarj
            </p>
          </div>
          <div class="w-10 h-10 rounded-xl bg-zinc-800 border border-zinc-700 flex items-center justify-center text-zinc-400">
            <i class="pi pi-credit-card text-lg"></i>
          </div>
        </div>
      </div>

      <!-- FILTROS Y BÚSQUEDA -->
      <div class="glass-panel p-4 rounded-2xl border border-white/5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 relative z-10">
        <!-- Filtros por método de pago -->
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span class="text-zinc-400 font-medium mr-1">Método:</span>
          @for (m of ['TODOS', 'EFECTIVO', 'TARJETA', 'TRANSFERENCIA']; track m) {
            <button (click)="filtroMetodo.set(m)"
                    class="px-3 py-1.5 rounded-lg font-medium transition-all"
                    [ngClass]="filtroMetodo() === m 
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm' 
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60 border border-transparent'">
              {{ m === 'TODOS' ? 'Todos' : m }}
            </button>
          }
        </div>

        <!-- Buscador por texto -->
        <div class="relative w-full sm:w-72">
          <i class="pi pi-search absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 text-xs"></i>
          <input type="text" [(ngModel)]="busquedaTexto" placeholder="Buscar por cliente o servicio..."
                 class="w-full bg-zinc-950/80 border border-zinc-700/60 rounded-xl pl-8 pr-4 py-1.5 text-xs text-white placeholder-zinc-400 focus:outline-none focus:border-amber-500 transition-colors">
        </div>
      </div>

      <!-- Estado de Carga -->
      @if (pagosService.isLoading() && pagosService.pagos().length === 0) {
        <div class="glass-panel rounded-3xl border border-white/10 p-10 text-center space-y-3 relative z-10" role="status" aria-live="polite">
          <div class="w-14 h-14 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <i class="pi pi-spin pi-spinner text-xl" aria-hidden="true"></i>
          </div>
          <h3 class="text-lg font-bold text-white">Cargando historial de pagos</h3>
          <p class="text-sm text-zinc-400 max-w-md mx-auto">
            Consultando los cobros y la caja del día.
          </p>
        </div>
      }

      <!-- Pagos: tarjetas en móvil, tabla en escritorio -->
      @if (!pagosService.isLoading() || pagosFiltrados().length > 0) {
        <div class="glass-panel rounded-3xl overflow-hidden border border-white/10 relative z-10 shadow-xl">
          @if (pagosFiltrados().length > 0) {
          <!-- Móvil: una tarjeta por cobro -->
          <div class="sm:hidden divide-y divide-white/5">
            @for (pago of pagosFiltrados(); track pago.id) {
              <article class="p-4 space-y-3" [ngClass]="pago.estadoPago === 'ANULADO' ? 'bg-rose-950/20' : ''">
                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0">
                    <h3 class="text-sm font-bold leading-snug text-white break-words">
                      {{ pago.cliente?.nombreCompleto || 'Desconocido' }}
                    </h3>
                    <p class="mt-0.5 text-[11px] text-zinc-400">
                      {{ pago.registradoAt | date:'dd MMM yyyy' }} · {{ pago.registradoAt | date:'HH:mm' }}
                    </p>
                    @if (pago.cita.fecha) {
                      <p class="text-[10px] text-zinc-400">Cita {{ pago.cita.fecha }} · {{ pago.cita.horaInicio }}</p>
                    }
                  </div>
                  <div class="flex shrink-0 flex-col items-end gap-1">
                    @if (pago.estadoPago === 'ANULADO') {
                      <span class="rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-400">
                        Anulado
                      </span>
                    } @else {
                      <span class="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                        Pagado
                      </span>
                    }
                    <span class="text-lg font-bold" [ngClass]="pago.estadoPago === 'ANULADO' ? 'text-zinc-400 line-through' : 'text-white'">
                      {{ pago.monto | currency:'USD':'symbol':'1.0-0' }}
                    </span>
                  </div>
                </div>

                <div class="flex flex-wrap gap-1.5">
                  @for (srv of pago.servicios; track $index) {
                    <span class="rounded-full border border-zinc-700/50 bg-zinc-800/60 px-2 py-0.5 text-[11px] text-zinc-300">
                      {{ srv.nombre }} ({{ srv.precio | currency:'USD':'symbol':'1.0-0' }})
                    </span>
                  }
                  @if (pago.servicios.length === 0) {
                    <span class="text-[11px] text-zinc-400">Sin detalle de servicios</span>
                  }
                </div>

                <div class="grid grid-cols-2 gap-2 rounded-xl border border-white/5 bg-zinc-950/50 p-3 text-[11px]">
                  <div>
                    <p class="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Método</p>
                    <p class="mt-1 flex items-center gap-1.5 font-semibold text-zinc-200">
                      <i [class]="getIconForMethod(pago.metodoPago)" class="text-amber-400" aria-hidden="true"></i>
                      {{ pago.metodoPago }}
                    </p>
                  </div>
                  <div>
                    <p class="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Cobrado por</p>
                    <p class="mt-1 text-zinc-200 break-words">{{ pago.registradoPor?.nombreCompleto || 'Sistema' }}</p>
                    @if (pago.estadoPago === 'ANULADO' && pago.anuladoPor) {
                      <p class="mt-0.5 text-[10px] text-rose-400/80">Anuló: {{ pago.anuladoPor.nombreCompleto }}</p>
                    }
                  </div>
                </div>

                @if (pago.estadoPago === 'ANULADO' && pago.motivoAnulacion) {
                  <p class="rounded-lg border border-rose-500/20 bg-rose-500/5 p-2.5 text-[11px] italic text-zinc-300">
                    Motivo de anulación: {{ pago.motivoAnulacion }}
                  </p>
                }

                @if (soloLectura()) {
                  <p class="text-[10px] uppercase tracking-wider text-zinc-400">Solo lectura</p>
                } @else if (pago.estadoPago === 'ANULADO') {
                  <p class="text-[10px] uppercase tracking-wider text-zinc-400">Corregido</p>
                } @else {
                  <button
                    type="button"
                    (click)="abrirModalAnular(pago)"
                    class="flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-300 transition-all hover:bg-rose-500/20"
                  >
                    <i class="pi pi-ban" aria-hidden="true"></i> Anular cobro
                  </button>
                }
              </article>
            }
          </div>

          <!-- Escritorio: tabla completa -->
          <div class="hidden sm:block overflow-x-auto">
            <table class="w-full text-left border-collapse text-xs">
              <thead>
                <tr class="border-b border-white/5 bg-zinc-900/60">
                  <th class="p-4 font-bold text-amber-400 uppercase tracking-widest whitespace-nowrap">Fecha / Hora</th>
                  <th class="p-4 font-bold text-amber-400 uppercase tracking-widest whitespace-nowrap">Cliente</th>
                  <th class="p-4 font-bold text-amber-400 uppercase tracking-widest whitespace-nowrap">Servicios</th>
                  <th class="p-4 font-bold text-amber-400 uppercase tracking-widest whitespace-nowrap hidden xl:table-cell">Método</th>
                  <th class="p-4 font-bold text-amber-400 uppercase tracking-widest whitespace-nowrap hidden xl:table-cell">Cobrado Por</th>
                  <th class="p-4 font-bold text-amber-400 uppercase tracking-widest text-right whitespace-nowrap">Total</th>
                  <th class="p-4 font-bold text-amber-400 uppercase tracking-widest text-right whitespace-nowrap">Acción</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-white/5">
                @for (pago of pagosFiltrados(); track pago.id) {
                  <tr class="hover:bg-white/5 transition-colors group"
                      [ngClass]="pago.estadoPago === 'ANULADO' ? 'bg-rose-950/20' : ''">
                    <td class="p-4">
                      <div class="font-bold text-white">{{ pago.registradoAt | date:'dd MMM yyyy' }}</div>
                      <div class="text-[11px] text-zinc-400 font-mono">{{ pago.registradoAt | date:'HH:mm' }}</div>
                      @if (pago.cita.fecha) {
                        <div class="text-[10px] text-zinc-500 mt-0.5">
                          Cita {{ pago.cita.fecha }} · {{ pago.cita.horaInicio }}
                        </div>
                      }
                    </td>
                    <td class="p-4 font-medium text-zinc-200">
                      {{ pago.cliente?.nombreCompleto || 'Desconocido' }}
                      @if (pago.estadoPago === 'ANULADO') {
                        <span class="ml-2 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/30">
                          Anulado
                        </span>
                      }
                    </td>
                    <td class="p-4">
                      <div class="flex flex-col gap-1">
                        @for (srv of pago.servicios; track $index) {
                          <span class="text-[11px] text-zinc-400 bg-zinc-800/60 border border-zinc-700/50 px-2 py-0.5 rounded-full inline-block w-max">
                            {{ srv.nombre }} ({{ srv.precio | currency:'USD':'symbol':'1.0-0' }})
                          </span>
                        }
                        @if (pago.servicios.length === 0) {
                          <span class="text-[11px] text-zinc-500">Sin detalle de servicios</span>
                        }
                      </div>
                    </td>
                    <td class="p-4 hidden xl:table-cell">
                      <span class="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 border"
                            [ngClass]="pago.estadoPago === 'ANULADO'
                              ? 'bg-zinc-800/40 text-zinc-400 border-zinc-700/40'
                              : 'bg-zinc-800/60 text-zinc-200 border-zinc-700'">
                        <i [class]="getIconForMethod(pago.metodoPago)" class="text-amber-400"></i> {{ pago.metodoPago }}
                      </span>
                    </td>
                    <td class="p-4 text-zinc-400 hidden xl:table-cell">
                      {{ pago.registradoPor?.nombreCompleto || 'Sistema' }}
                      @if (pago.estadoPago === 'ANULADO' && pago.anuladoPor) {
                        <div class="text-[10px] text-rose-400/80">Anuló: {{ pago.anuladoPor.nombreCompleto }}</div>
                      }
                    </td>
                    <td class="p-4 text-right">
                      <span class="text-base font-bold"
                            [ngClass]="pago.estadoPago === 'ANULADO' ? 'text-zinc-400 line-through' : 'text-white'">
                        {{ pago.monto | currency:'USD':'symbol':'1.0-0' }}
                      </span>
                      @if (pago.estadoPago === 'ANULADO' && pago.motivoAnulacion) {
                        <div class="text-[10px] text-zinc-400 italic max-w-[180px] ml-auto">{{ pago.motivoAnulacion }}</div>
                      }
                    </td>
                    <td class="p-4 text-right">
                      @if (soloLectura()) {
                        <span class="text-[10px] text-zinc-500 uppercase tracking-wider">Solo lectura</span>
                      } @else if (pago.estadoPago === 'ANULADO') {
                        <span class="text-[10px] text-zinc-500 uppercase tracking-wider">Corregido</span>
                      } @else {
                        <button
                          type="button"
                          (click)="abrirModalAnular(pago)"
                          title="Anular este cobro (queda auditado con su motivo)"
                          aria-label="Anular este cobro"
                          class="btn-icono rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] font-bold text-rose-400 transition-all hover:bg-rose-500/20"
                        >
                          <i class="pi pi-ban" aria-hidden="true"></i>
                          <span class="btn-icono__texto">Anular</span>
                        </button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          } @else {
            @if (filtroMetodo() !== 'TODOS' || busquedaTexto) {
              <app-empty-state
                icono="pi pi-receipt"
                titulo="No hay pagos con estos filtros"
                descripcion="Cambia el método de pago o borra la búsqueda para ver todos los cobros de la sede."
                accionLabel="Limpiar filtros"
                accionIcono="pi pi-filter-slash"
                (accion)="resetFiltros()"
              />
            } @else {
              <app-empty-state
                icono="pi pi-receipt"
                titulo="No hay pagos con estos filtros"
                descripcion="Cambia el método de pago o borra la búsqueda para ver todos los cobros de la sede."
                accionLabel="Actualizar historial"
                accionIcono="pi pi-refresh"
                (accion)="refrescarTodo()"
              />
            }
          }
        </div>
      }

      @if (pagosService.error()) {
        <div class="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm text-center animate-shake">
          {{ pagosService.error() }}
        </div>
      }

      <!-- MODAL ANULAR COBRO (H68 · §7.3) -->
      @if (pagoAAnular(); as pago) {
        <app-modal-shell
          [visible]="modalAnularAbierto()"
          titulo="Anular Cobro"
          subtitulo="Corrección de caja con rastro en la auditoría"
          icono="pi pi-ban"
          tono="peligro"
          [cerrarBloqueado]="anulando()"
          (cerrar)="cerrarModalAnular()">
              <div class="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300 space-y-1">
                <p class="font-semibold flex items-center gap-1.5">
                  <i class="pi pi-exclamation-triangle"></i> Esta acción deshace un ingreso
                </p>
                <p class="text-zinc-400">
                  El cobro de <strong class="text-white">{{ pago.cliente?.nombreCompleto || 'este cliente' }}</strong>
                  por <strong class="text-white">{{ pago.monto | currency:'USD':'symbol':'1.0-2' }}</strong>
                  quedará marcado como ANULADO y dejará de contar en el total recaudado. No se borra nada y la reserva
                  sigue completada: si fue un error, vuelve a registrarlo desde la agenda y quedará un cobro nuevo auditado.
                </p>
              </div>

              <div>
                <label for="pago-motivo-anulacion" class="block text-xs font-semibold text-zinc-400 mb-1.5">Motivo de la anulación (obligatorio)</label>
                <textarea id="pago-motivo-anulacion" [(ngModel)]="motivoAnulacion" rows="3" maxlength="500"
                          placeholder="Ej.: cobré la reserva equivocada / el cliente pagó con otro medio"
                          class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500 transition-colors resize-none"></textarea>
                <p class="text-[10px] text-zinc-400 mt-1">El motivo queda en el registro de auditoría junto con tu usuario y la fecha.</p>
              </div>

              @if (errorAnulacion()) {
                <div class="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
                  {{ errorAnulacion() }}
                </div>
              }

              <div class="flex gap-3 pt-4 border-t border-zinc-800">
                <button (click)="cerrarModalAnular()" class="flex-1 py-2.5 px-4 rounded-xl text-xs font-medium text-zinc-400 bg-white/5 hover:bg-white/10 transition-colors">
                  Cancelar
                </button>
                <button (click)="confirmarAnulacion()"
                        [disabled]="anulando() || motivoAnulacion.trim().length < 5"
                        class="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2 shadow-lg shadow-rose-900/30">
                  <i class="pi" [ngClass]="anulando() ? 'pi-spin pi-spinner' : 'pi-ban'"></i>
                  <span>{{ anulando() ? 'Anulando...' : 'Anular cobro' }}</span>
                </button>
              </div>
        </app-modal-shell>
      }

      <!-- MODAL CIERRE DE CAJA (V3 fase 6) -->
      <app-modal-shell
        [visible]="modalCierreAbierto()"
        titulo="Cerrar la caja del día"
        subtitulo="Esta acción sella el arqueo"
        icono="pi pi-lock"
        tono="primario"
        [cerrarBloqueado]="cajaService.cerrando()"
        (cerrar)="cerrarModalCierre()">
              <div class="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200 space-y-1">
                <p class="font-semibold flex items-center gap-1.5">
                  <i class="pi pi-exclamation-triangle"></i> Los datos financieros del día se sellarán
                </p>
                <p class="text-amber-200/80">
                  Después del cierre no se puede volver a ejecutar para esta fecha y sede. Los totales se
                  congelan: una anulación posterior ya no cambiará este arqueo.
                </p>
              </div>

              @if (cajaService.caja(); as caja) {
                <div class="rounded-xl bg-zinc-950/70 border border-white/5 p-4 text-xs space-y-1.5">
                  <div class="flex justify-between text-zinc-400"><span>Efectivo</span><span class="text-emerald-400 font-semibold">{{ caja.totales.efectivo | currency: 'USD' : 'symbol' : '1.2-2' }}</span></div>
                  <div class="flex justify-between text-zinc-400"><span>Tarjeta</span><span class="text-sky-300 font-semibold">{{ caja.totales.tarjeta | currency: 'USD' : 'symbol' : '1.2-2' }}</span></div>
                  <div class="flex justify-between text-zinc-400"><span>Transferencia</span><span class="text-violet-300 font-semibold">{{ caja.totales.transferencia | currency: 'USD' : 'symbol' : '1.2-2' }}</span></div>
                  <div class="flex justify-between pt-1.5 border-t border-white/5 text-white font-bold"><span>Total</span><span>{{ caja.totales.general | currency: 'USD' : 'symbol' : '1.2-2' }}</span></div>
                </div>
              }

              @if (cajaService.error()) {
                <div class="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                  {{ cajaService.error() }}
                </div>
              }

              <div class="flex gap-3 pt-2 border-t border-zinc-800">
                <button (click)="cerrarModalCierre()" [disabled]="cajaService.cerrando()" class="flex-1 py-2.5 px-4 rounded-xl text-xs font-medium text-zinc-400 bg-white/5 hover:bg-white/10 disabled:opacity-50 transition-colors">
                  Cancelar
                </button>
                <button (click)="confirmarCierre()" [disabled]="cajaService.cerrando()" class="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-zinc-950 gold-gradient-bg hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2">
                  <i class="pi" [ngClass]="cajaService.cerrando() ? 'pi-spin pi-spinner' : 'pi-lock'"></i>
                  <span>{{ cajaService.cerrando() ? 'Sellando...' : 'Sí, cerrar caja' }}</span>
                </button>
              </div>
      </app-modal-shell>

      <!-- MODAL PURGA AUDITORÍA (ADMINISTRADOR) -->
      <app-modal-shell
        [visible]="modalPurgaAbierto()"
        titulo="Purga de Auditoría"
        subtitulo="Mantenimiento de base de datos (ADMINISTRADOR)"
        icono="pi pi-shield"
        tono="peligro"
        [cerrarBloqueado]="purgando()"
        (cerrar)="cerrarModalPurga()">
        <div class="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300 space-y-1">
          <p class="font-semibold flex items-center gap-1.5">
            <i class="pi pi-exclamation-triangle"></i> Operación destructiva irreversible
          </p>
          <p class="text-zinc-400">
            Esta acción elimina los registros de auditoría más antiguos del plazo especificado para optimizar almacenamiento.
          </p>
        </div>

        <div>
          <label for="auditoria-retencion-dias" class="block text-xs font-semibold text-zinc-400 mb-1.5">Conservar registros de los últimos:</label>
          <select id="auditoria-retencion-dias" [(ngModel)]="diasPurga" class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-amber-500 transition-colors">
            <option [ngValue]="180">6 meses (180 días)</option>
            <option [ngValue]="365">1 año (365 días - Recomendado)</option>
            <option [ngValue]="730">2 años (730 días)</option>
          </select>
        </div>

        <div modal-footer class="flex gap-3 pt-4 border-t border-zinc-800">
          <button (click)="cerrarModalPurga()" class="flex-1 py-2.5 px-4 rounded-xl text-xs font-medium text-zinc-400 bg-white/5 hover:bg-white/10 transition-colors">
            Cancelar
          </button>
          <button (click)="confirmarPurga()" [disabled]="purgando()"
                  class="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50 transition-all flex items-center justify-center gap-2 shadow-lg shadow-rose-900/30">
            <i class="pi" [ngClass]="purgando() ? 'pi-spin pi-spinner' : 'pi-trash'"></i>
            <span>{{ purgando() ? 'Purgando...' : 'Ejecutar Purga' }}</span>
          </button>
        </div>
      </app-modal-shell>

    </div>
  `,
  styles: [`
    .animate-shake { animation: shake 0.4s cubic-bezier(.36,.07,.19,.97) both; }
    @keyframes shake {
      10%, 90% { transform: translate3d(-1px, 0, 0); }
      20%, 80% { transform: translate3d(2px, 0, 0); }
      30%, 50%, 70% { transform: translate3d(-3px, 0, 0); }
      40%, 60% { transform: translate3d(3px, 0, 0); }
    }
  `]
})
export class AdminTicketsComponent {
  protected pagosService = inject(PagosService);
  // V3 fase 6 · arqueo del día y cierre.
  protected cajaService = inject(CajaService);
  protected tenantService = inject(TenantService);
  protected authService = inject(AuthService);
  private readonly toast = inject(ToastService);

  private readonly destroyRef = inject(DestroyRef);

  /** Una petición en vuelo de cualquiera de las dos fuentes deja el botón ocupado. */
  refrescando = computed(
    () =>
      this.panelResource.isLoading() ||
      this.pagosService.isLoading() ||
      this.cajaService.cargando(),
  );

  filtroMetodo = signal<string>('TODOS');
  busquedaTexto = '';
  modalPurgaAbierto = signal(false);
  /** Confirmación del cierre de caja: los totales se sellan y no se repiten. */
  modalCierreAbierto = signal(false);
  purgando = signal(false);
  diasPurga = 365;

  // H68 · §7.3: anulación de un cobro.
  modalAnularAbierto = signal(false);
  pagoAAnular = signal<PagoHistorial | null>(null);
  motivoAnulacion = '';
  anulando = signal(false);
  errorAnulacion = signal<string | null>(null);

  isAdministradorGlobal = computed(() => {
    const roles = this.authService.authState().user?.roles || [];
    return roles.includes('ADMINISTRADOR');
  });

  /** 23 dic 2026 · el ADMINISTRADOR global ve pagos y caja en solo lectura. */
  soloLectura = computed(() =>
    esAdministradorPlataforma(this.authService.authState().user?.roles),
  );

  /**
   * H68 · §7.4: un cobro ANULADO no es ingreso. La caja suma SOLO los pagos vivos:
   * si el total incluyera lo anulado, el arqueo mentiría justo cuando alguien
   * corrige un error.
   */
  totalRecaudado = computed(() => {
    return this.pagosService
      .pagos()
      .filter(p => p.estadoPago !== 'ANULADO')
      .reduce((acc, p) => acc + (Number(p.monto) || 0), 0);
  });

  totalTickets = computed(
    () => this.pagosService.pagos().filter(p => p.estadoPago !== 'ANULADO').length,
  );

  anulados = computed(
    () => this.pagosService.pagos().filter(p => p.estadoPago === 'ANULADO').length,
  );

  ticketPromedio = computed(() => {
    const count = this.totalTickets();
    return count > 0 ? this.totalRecaudado() / count : 0;
  });

  countEfectivo = computed(() => {
    return this.pagosService
      .pagos()
      .filter(p => p.estadoPago !== 'ANULADO' && p.metodoPago?.toUpperCase() === 'EFECTIVO').length;
  });

  countTarjeta = computed(() => {
    return this.pagosService
      .pagos()
      .filter(p => p.estadoPago !== 'ANULADO' && p.metodoPago?.toUpperCase() === 'TARJETA').length;
  });

  // Lista filtrada
  pagosFiltrados = computed(() => {
    const todos = this.pagosService.pagos();
    const metodo = this.filtroMetodo();
    const query = this.busquedaTexto.toLowerCase().trim();

    return todos.filter(p => {
      // Filtro método
      if (metodo !== 'TODOS' && p.metodoPago?.toUpperCase() !== metodo) {
        return false;
      }
      // Filtro texto
      if (query) {
        const cliente = p.cliente?.nombreCompleto?.toLowerCase() || '';
        const realizadoPor = p.registradoPor?.nombreCompleto?.toLowerCase() || '';
        const detalles = (p.servicios || []).map((s) => s.nombre?.toLowerCase() || '').join(' ');
        if (!cliente.includes(query) && !realizadoPor.includes(query) && !detalles.includes(query)) {
          return false;
        }
      }
      return true;
    });
  });

  /**
   * Fase 4 · las dos lecturas de la pantalla (historial de cobros y arqueo del
   * día) viven en un solo `resource`. Antes eran dos `.subscribe()` de montaje con
   * el cuerpo vacío: el componente no recibía ningún valor, solo empujaba al
   * servicio a escribir sus señales, y cada refresco repetía la misma pareja.
   *
   * El `resource` arranca al construirse y se vuelve a ejecutar cuando cambia la
   * sede activa o el gatillo `version`; el `abortSignal` del loader ya no hace
   * falta porque `firstValueFrom` convierte cada petición en una promesa que el
   * propio recurso descarta al cancelar.
   */
  private readonly version = signal(0);

  private readonly panelResource = resource({
    params: () => ({
      shopId: this.tenantService.barberiaActivaId(),
      version: this.version(),
    }),
    loader: async ({ params }) => {
      if (!params.shopId) return null;
      await Promise.all([
        firstValueFrom(this.cajaService.cargarHoy()),
        firstValueFrom(this.pagosService.obtenerHistorial()),
      ]);
      return params.version;
    },
  });

  /**
   * Fase 1 · el botón «Refrescar» solo recargaba el historial, así que los
   * totales de la caja del día —que viven en otra fuente y se pintan arriba—
   * se quedaban con el valor anterior hasta reabrir la pantalla. Un cobro hecho
   * en la agenda y la caja mostraban cifras distintas. Ahora refresca las dos
   * fuentes que esta vista pinta a la vez, y el botón espera a ambas.
   */
  refrescarTodo() {
    this.version.update((n) => n + 1);
  }

  /** Reintento de la caja cuando su fuente falló: misma recarga que «Refrescar». */
  cargarCaja() {
    this.refrescarTodo();
  }

  abrirModalCierre() {
    if (this.soloLectura()) return;
    this.cajaService.error.set(null);
    this.modalCierreAbierto.set(true);
  }

  cerrarModalCierre() {
    if (this.cajaService.cerrando()) return;
    this.modalCierreAbierto.set(false);
  }

  confirmarCierre() {
    if (this.soloLectura()) return;
    this.cajaService
      .cerrarCaja()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((caja) => {
        if (!caja) return;
        this.modalCierreAbierto.set(false);
        this.toast.success('Caja cerrada: los totales del día quedaron sellados.', 'Caja');
        // El historial no cambia, pero el estado del cierre sí: se refresca todo
        // para que la pantalla no muestre «caja abierta» después de sellarla.
        this.refrescarTodo();
      });
  }

  resetFiltros() {
    this.filtroMetodo.set('TODOS');
    this.busquedaTexto = '';
  }

  abrirModalPurga() {
    if (this.soloLectura()) return;
    this.modalPurgaAbierto.set(true);
  }

  cerrarModalPurga() {
    this.modalPurgaAbierto.set(false);
  }

  confirmarPurga() {
    if (this.soloLectura()) return;
    this.purgando.set(true);
    this.pagosService
      .purgarAuditoria(this.diasPurga)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.purgando.set(false);
          this.cerrarModalPurga();
          this.toast.success(res?.message || 'Purga de auditoría completada con éxito.', 'Auditoría');
          this.refrescarTodo();
        },
        error: () => {
          this.purgando.set(false);
        },
      });
  }

  // ── H68 · §7.3: anular un cobro ─────────────────────────────────────────────

  abrirModalAnular(pago: PagoHistorial) {
    if (this.soloLectura()) return;
    this.pagoAAnular.set(pago);
    this.motivoAnulacion = '';
    this.errorAnulacion.set(null);
    this.modalAnularAbierto.set(true);
  }

  cerrarModalAnular() {
    this.modalAnularAbierto.set(false);
    this.pagoAAnular.set(null);
    this.errorAnulacion.set(null);
  }

  confirmarAnulacion() {
    if (this.soloLectura()) return;
    const pago = this.pagoAAnular();
    if (!pago) return;

    this.anulando.set(true);
    this.errorAnulacion.set(null);

    this.pagosService
      .anularPago(pago.id, this.motivoAnulacion.trim())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
      next: () => {
        this.anulando.set(false);
        this.cerrarModalAnular();
        this.toast.success('Cobro anulado. El movimiento quedó registrado en la auditoría.', 'Pagos');
        // La fila vuelve a leerse de la fuente: el estado ANULADO no se inventa en
        // el cliente, se confirma contra el backend antes de pintarlo. La caja
        // también se recarga: un cobro anulado deja de sumar en el arqueo.
        this.refrescarTodo();
      },
      error: (err) => {
        this.anulando.set(false);
        this.errorAnulacion.set(
          mensajeDeError(
            err,
            err?.status === 409
              ? 'Este cobro ya fue anulado o no está registrado como pago.'
              : 'No se pudo anular el cobro.',
          ),
        );
      },
    });
  }

  getIconForMethod(metodo: string): string {
    switch (metodo?.toUpperCase()) {
      case 'EFECTIVO': return 'pi pi-wallet';
      case 'TARJETA': return 'pi pi-credit-card';
      case 'TRANSFERENCIA': return 'pi pi-mobile';
      default: return 'pi pi-dollar';
    }
  }
}
