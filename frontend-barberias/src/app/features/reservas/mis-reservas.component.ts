import { Component, inject, computed, resource, signal } from '@angular/core';
import { CommonModule, CurrencyPipe, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom, finalize } from 'rxjs';
import { ReservasService, type DisponibilidadSlot, type PropuestaHorarioDto } from '../../core/services/reservas.service';
import { CatalogoHibridoService } from '../../core/services/catalogo-hibrido.service';
import type { ReservaCliente } from '../../core/models/turno.model';
import { ModalShellComponent } from '../../shared/ui/modal-shell/modal-shell.component';
import { EmptyStateComponent } from '../../shared/ui/empty-state/empty-state.component';
import { ConfirmDialogService } from '../../shared/ui/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { etiquetaHoraReserva } from './cola.util';

/** Detalle mínimo que devuelve `GET /shops/:shopId/appointments/:id`. */
interface DetalleReservaApi {
  id: string;
  barberiaId?: string;
  barberoId?: string | null;
  estado?: string;
}

/** Cita de Mis Citas ya enriquecida con el barbero que la atiende. */
interface ReservaVista extends ReservaCliente {
  barberoId: string | null;
  barberoNombre: string | null;
}

@Component({
  selector: 'app-mis-reservas',
  standalone: true,
  imports: [CommonModule, RouterLink, CurrencyPipe, DatePipe, FormsModule, ModalShellComponent, EmptyStateComponent],
  template: `
    <div class="min-h-screen py-8 sm:py-10 px-4 max-w-3xl mx-auto space-y-8 relative">
      <div class="fixed inset-0 z-0 pointer-events-none overflow-hidden">
        <img src="img/barberia-hero.jpg" alt="" class="w-full h-full object-cover opacity-10" />
        <div class="absolute inset-0 bg-gradient-to-b from-obsidian via-obsidian/95 to-obsidian"></div>
      </div>

      <div class="relative z-10 space-y-8">
        <!-- Header -->
        <section class="space-y-3">
          <span class="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px] font-bold uppercase tracking-wider">
            <i class="pi pi-calendar"></i>
            <span>Tu agenda personal</span>
          </span>
          <div class="flex flex-wrap items-end justify-between gap-4">
            <div class="space-y-1 page-header-velo">
              <h2 class="text-3xl sm:text-4xl font-display font-extrabold text-white text-balance">
                Mis <span class="gold-gradient-text">Citas</span>
              </h2>
              <p class="text-sm text-zinc-200">Revisa tus reservas, cancela una cita o propone otro horario.</p>
            </div>
            <a routerLink="/reservas/nueva"
               class="px-5 py-2.5 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-lg inline-flex items-center justify-center gap-2 hover:brightness-110 transition-all">
              <i class="pi pi-calendar-plus"></i>
              <span>Nueva cita</span>
            </a>
          </div>
        </section>

        @if (cargando()) {
          <div class="space-y-4" role="status" aria-live="polite">
            <div class="card rounded-3xl border border-white/10 p-8 text-center space-y-3">
              <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
                <i class="pi pi-spin pi-spinner text-lg" aria-hidden="true"></i>
              </div>
              <p class="text-sm font-semibold text-zinc-100">Cargando tus citas</p>
              <p class="text-xs text-zinc-400">Consultando tus reservas y el barbero asignado.</p>
            </div>
          </div>
        }

        @if (!cargando() && errorLista() && reservas().length === 0) {
          <div class="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-2xl p-4 flex items-start gap-3" role="alert">
            <i class="pi pi-exclamation-triangle mt-0.5"></i>
            <span class="flex-1">{{ errorLista() }}</span>
            <button
              type="button"
              (click)="recargar()"
              class="btn-icono rounded-lg px-2.5 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/20 hover:text-white"
              aria-label="Reintentar cargar mis citas"
              title="Reintentar"
            >
              <i class="pi pi-refresh" aria-hidden="true"></i>
              <span class="btn-icono__texto">Reintentar</span>
            </button>
          </div>
        }

        @if (!cargando() && reservas().length === 0 && !errorLista()) {
          <app-empty-state
            icono="pi pi-calendar-plus"
            titulo="No tienes citas agendadas"
            descripcion="Parece que es hora de un buen corte. ¿Agendamos?"
            accionLabel="Reservar Ahora"
            accionIcono="pi pi-calendar-plus"
            (accion)="router.navigate(['/reservas/nueva'])"
          />
        }

        @if (!cargando() && reservas().length > 0) {
          <div class="space-y-4">
            @for (reserva of reservas(); track reserva.id) {
              <article class="card card-solida card-hover rounded-3xl border border-white/10 bg-zinc-900/90 p-5 sm:p-6 space-y-5"
                       [class.opacity-70]="!esVigente(reserva.estado)">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border"
                          [ngClass]="claseEstado(estadoVisible(reserva))">
                      <i class="pi text-[10px]" [ngClass]="iconoEstado(estadoVisible(reserva))"></i>
                      {{ etiquetaEstado(estadoVisible(reserva)) }}
                    </span>
                    @if (reserva.modalidad === 'COLA') {
                      <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border border-amber-500/40 bg-amber-500/15 text-amber-300">
                        <i class="pi pi-users text-[10px]" aria-hidden="true"></i>
                        En cola
                      </span>
                    }
                  </div>
                  <span class="text-xl font-bold text-amber-300 tabular-nums">
                    {{ reserva.precioTotalHist | currency:'USD':'symbol':'1.0-2' }}
                  </span>
                </div>

                <div class="space-y-3">
                  <div class="flex items-start gap-3">
                    <div class="w-11 h-11 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-300 shrink-0">
                      <i class="pi pi-calendar"></i>
                    </div>
                    <div class="min-w-0">
                      <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400">Fecha y hora</p>
                      <p class="text-base sm:text-lg font-bold text-white leading-snug">{{ fechaLarga(reserva.fechaHoraInicio) }}</p>
                      <p class="text-sm font-bold text-amber-300">
                        <i class="pi pi-clock text-xs mr-1"></i>
                        {{ etiquetaHoraReserva(reserva.modalidad, (reserva.fechaHoraInicio | date:'HH:mm') ?? '') }}
                      </p>
                    </div>
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div class="flex items-start gap-3 rounded-2xl bg-zinc-900/50 border border-white/5 p-3.5">
                      <i class="pi pi-shop text-amber-400 mt-0.5"></i>
                      <div class="min-w-0">
                        <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400">Barbería</p>
                        <p class="text-sm font-semibold text-zinc-100 break-words">{{ reserva.barberiaNombre }}</p>
                      </div>
                    </div>
                    <div class="flex items-start gap-3 rounded-2xl bg-zinc-900/50 border border-white/5 p-3.5">
                      <i class="pi pi-user text-amber-400 mt-0.5"></i>
                      <div class="min-w-0">
                        <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400">Barbero</p>
                        <p class="text-sm font-semibold text-zinc-100">{{ reserva.barberoNombre || 'Sin barbero asignado' }}</p>
                      </div>
                    </div>
                  </div>

                  <div class="rounded-2xl bg-zinc-900/50 border border-white/5 p-3.5 space-y-2">
                    <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400">Servicios</p>
                    <ul class="space-y-1.5">
                      @for (detalle of reserva.detalles; track detalle.id) {
                        <li class="flex items-start justify-between gap-3 text-sm">
                          <span class="text-zinc-100 flex items-start gap-2 min-w-0">
                            <i class="pi pi-check text-amber-400 text-[10px] mt-1"></i>
                            <span class="break-words">
                              {{ detalle.nombreServicioHist }}
                              <span class="text-zinc-400 text-xs">· {{ detalle.duracionMinutosHist }} min</span>
                            </span>
                          </span>
                        </li>
                      }
                    </ul>
                  </div>
                </div>

                @if (esVigente(reserva.estado)) {
                  @if (reserva.propuestaPendiente) {
                    <div class="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 flex items-start gap-2" role="status">
                      <i class="pi pi-clock mt-0.5" aria-hidden="true"></i>
                      <span>
                        <strong class="block">Propuesta de horario pendiente</strong>
                        Ya enviaste una propuesta. Espera la respuesta de la sede o cancela la cita.
                      </span>
                    </div>
                  }
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    @if (!reserva.propuestaPendiente) {
                    <button
                      type="button"
                      (click)="abrirPropuesta(reserva)"
                      [disabled]="procesandoId() === reserva.id"
                      class="btn-icono rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm font-bold text-amber-200 transition-colors hover:bg-amber-500/20 disabled:opacity-50"
                      aria-label="Proponer cambio de horario"
                      title="Proponer cambio"
                    >
                      <i class="pi pi-calendar" aria-hidden="true"></i>
                      <span class="btn-icono__texto">Proponer cambio</span>
                    </button>
                    }
                    <button
                      type="button"
                      (click)="cancelar(reserva)"
                      [disabled]="procesandoId() === reserva.id"
                      class="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm font-bold text-rose-200 transition-colors hover:bg-rose-500/20 disabled:opacity-50"
                      aria-label="Cancelar cita"
                      title="Cancelar cita"
                    >
                      @if (procesandoId() === reserva.id) {
                        <i class="pi pi-spin pi-spinner" aria-hidden="true"></i>
                        <span>Procesando…</span>
                      } @else {
                        <i class="pi pi-times-circle" aria-hidden="true"></i>
                        <span>Cancelar cita</span>
                      }
                    </button>
                  </div>
                }
              </article>
            }
          </div>
        }
      </div>

      <!-- Modal: proponer un nuevo horario -->
      <app-modal-shell
        [visible]="propuestaAbierta()"
        titulo="Proponer otro horario"
        subtitulo="La sede revisa tu propuesta y responde."
        icono="pi pi-calendar"
        [cerrarBloqueado]="enviandoPropuesta()"
        (cerrar)="cerrarPropuesta()">
        @if (reservaPropuesta(); as reserva) {
          <div class="space-y-5">
            <div class="rounded-2xl border border-white/10 bg-zinc-900/60 p-4 space-y-1">
              <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400">Cita actual</p>
              <p class="text-sm font-bold text-white">{{ fechaLarga(reserva.fechaHoraInicio) }} · {{ reserva.fechaHoraInicio | date:'HH:mm' }} h</p>
              <p class="text-xs text-zinc-300">
                {{ reserva.barberiaNombre }}
                @if (reserva.barberoNombre) {
                  · {{ reserva.barberoNombre }}
                }
              </p>
            </div>

            <div class="space-y-2">
              <label for="propuesta-fecha" class="block text-xs font-bold uppercase tracking-wider text-amber-300">Nuevo día</label>
              <input id="propuesta-fecha" type="date" [ngModel]="propuestaFecha()" (ngModelChange)="cambiarFechaPropuesta($event)"
                     class="w-full bg-zinc-950 border border-amber-500/30 rounded-xl px-4 py-3 text-sm font-bold text-white outline-none focus:border-amber-500 transition-colors" />
            </div>

            <div class="space-y-2">
              <p class="text-xs font-bold uppercase tracking-wider text-amber-300">Horarios disponibles</p>
              @if (cargandoSlotsPropuesta()) {
                <div class="rounded-2xl border border-white/5 bg-zinc-900/50 px-4 py-6 text-center space-y-2" role="status" aria-live="polite">
                  <i class="pi pi-spin pi-spinner text-xl text-amber-400" aria-hidden="true"></i>
                  <p class="text-xs text-zinc-300">Buscando huecos disponibles…</p>
                </div>
              } @else if (slotsPropuesta().length === 0) {
                <div class="rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center space-y-1">
                  <i class="pi pi-clock text-lg text-amber-400/80" aria-hidden="true"></i>
                  <p class="text-sm font-semibold text-zinc-100">Sin horarios para ese día</p>
                  <p class="text-xs text-zinc-400">Elige otra fecha.</p>
                </div>
              } @else {
                <div class="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  @for (slot of slotsPropuesta(); track slot.inicio) {
                    <button type="button" (click)="slotPropuesta.set(slot.inicio)"
                            class="py-2.5 rounded-xl text-sm font-bold border transition-colors"
                            [class.border-amber-500]="slotPropuesta() === slot.inicio"
                            [class.bg-amber-500/20]="slotPropuesta() === slot.inicio"
                            [class.text-amber-300]="slotPropuesta() === slot.inicio"
                            [class.border-zinc-700]="slotPropuesta() !== slot.inicio"
                            [class.bg-zinc-800/50]="slotPropuesta() !== slot.inicio"
                            [class.text-zinc-200]="slotPropuesta() !== slot.inicio">
                      {{ slot.inicio | date:'HH:mm' }}
                    </button>
                  }
                </div>
              }
            </div>

            @if (errorPropuesta()) {
              <div class="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3" role="alert">
                {{ errorPropuesta() }}
              </div>
            }

            <div class="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
              <div class="flex items-start gap-2">
                <i class="pi pi-exclamation-circle text-amber-400 mt-0.5"></i>
                <div>
                  <p class="text-sm font-bold text-amber-200">¿Ningún horario disponible te sirve?</p>
                  <p class="text-xs text-zinc-300">Propón una hora fuera del horario normal. La sede debe aprobarla.</p>
                </div>
              </div>
              @if (!modoExcepcionalPropuesta()) {
                <button type="button" (click)="modoExcepcionalPropuesta.set(true)"
                        class="px-4 py-2 rounded-xl text-xs font-bold text-amber-200 border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 transition-colors">
                  Proponer horario excepcional
                </button>
              } @else {
                <div class="space-y-3">
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div class="space-y-1">
                      <label class="text-[11px] font-bold uppercase tracking-wider text-amber-300">Día</label>
                      <input type="date" [(ngModel)]="fechaExcepcionalPropuesta" class="w-full bg-zinc-950 border border-amber-500/30 rounded-xl px-4 py-3 text-sm font-bold text-white outline-none focus:border-amber-500 transition-colors" />
                    </div>
                    <div class="space-y-1">
                      <label class="text-[11px] font-bold uppercase tracking-wider text-amber-300">Hora aproximada</label>
                      <input type="time" [(ngModel)]="horaExcepcionalPropuesta" class="w-full bg-zinc-950 border border-amber-500/30 rounded-xl px-4 py-3 text-sm font-bold text-white outline-none focus:border-amber-500 transition-colors" />
                    </div>
                  </div>
                  <div class="space-y-1">
                    <label class="text-[11px] font-bold uppercase tracking-wider text-amber-300">Motivo o nota (opcional)</label>
                    <textarea [(ngModel)]="notaExcepcionalPropuesta" rows="2" class="w-full bg-zinc-950 border border-amber-500/30 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-amber-500 transition-colors"></textarea>
                  </div>
                  <button type="button" (click)="modoExcepcionalPropuesta.set(false)" class="text-xs text-zinc-400 hover:text-zinc-200">Volver a horarios disponibles</button>
                </div>
              }
            </div>
          </div>
        }
        <div modal-footer class="flex flex-col-reverse sm:flex-row gap-3 pt-4 border-t border-zinc-800">
          <button type="button" (click)="cerrarPropuesta()" [disabled]="enviandoPropuesta()"
                  class="flex-1 py-2.5 px-4 rounded-xl text-sm font-semibold text-zinc-300 bg-white/5 hover:bg-white/10 transition-colors disabled:opacity-50">
            Cancelar
          </button>
          @if (!modoExcepcionalPropuesta()) {
            <button type="button" (click)="enviarPropuesta()" [disabled]="!slotPropuesta() || enviandoPropuesta() || cargandoSlotsPropuesta()"
                    class="flex-1 py-2.5 px-4 rounded-xl text-sm font-bold text-zinc-950 gold-gradient-bg hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2">
              @if (enviandoPropuesta()) {
                <i class="pi pi-spin pi-spinner"></i>
                <span>Enviando…</span>
              } @else {
                <i class="pi pi-send"></i>
                <span>Enviar propuesta</span>
              }
            </button>
          } @else {
            <button type="button" (click)="enviarPropuestaExcepcional()" [disabled]="enviandoPropuesta() || !fechaExcepcionalPropuesta() || !horaExcepcionalPropuesta()"
                    class="flex-1 py-2.5 px-4 rounded-xl text-sm font-bold text-zinc-950 gold-gradient-bg hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2">
              @if (enviandoPropuesta()) {
                <i class="pi pi-spin pi-spinner"></i>
                <span>Enviando…</span>
              } @else {
                <i class="pi pi-send"></i>
                <span>Enviar solicitud excepcional</span>
              }
            </button>
          }
        </div>
      </app-modal-shell>
    </div>
  `,
})
export class MisReservasComponent {
  protected readonly reservasService = inject(ReservasService);
  private readonly catalogoService = inject(CatalogoHibridoService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);
  protected readonly router = inject(Router);

  readonly procesandoId = signal<string | null>(null);

  // Modal de propuesta de horario
  readonly propuestaAbierta = signal(false);
  readonly reservaPropuesta = signal<ReservaVista | null>(null);
  readonly propuestaFecha = signal('');
  readonly slotsPropuesta = signal<DisponibilidadSlot[]>([]);
  readonly slotPropuesta = signal<string | null>(null);
  readonly cargandoSlotsPropuesta = signal(false);
  readonly enviandoPropuesta = signal(false);
  readonly errorPropuesta = signal<string | null>(null);

  // Horario excepcional
  readonly modoExcepcionalPropuesta = signal(false);
  readonly fechaExcepcionalPropuesta = signal(this.hoyLocal());
  readonly horaExcepcionalPropuesta = signal('10:00');
  readonly notaExcepcionalPropuesta = signal('');

  /**
   * `/appointments/mine` no trae barbo ni barbería: se enriquece cada cita con
   * el detalle (barberoId) y el nombre del barbero del catálogo de la sede.
   */
  private readonly reservasResource = resource({
    loader: async (): Promise<ReservaVista[]> => {
      const base = await firstValueFrom(this.reservasService.obtenerMisReservas());
      if (base.length === 0) return [];

      const nombresDeBarbero = new Map<string, string>();
      try {
        const categorias = await firstValueFrom(this.catalogoService.cargarCatalogo());
        for (const categoria of categorias) {
          for (const servicio of categoria.servicios) {
            if (servicio.barbero?.id && servicio.barbero?.nombre) {
              nombresDeBarbero.set(servicio.barbero.id, servicio.barbero.nombre);
            }
          }
        }
      } catch {
        // Sin catálogo la cita se sigue mostrando; solo falta el nombre.
      }

      const detalles = await Promise.all(
        base.map((reserva) =>
          firstValueFrom(this.reservasService.obtenerDetalleReserva(reserva.id)).catch(() => null),
        ),
      );

      return base.map((reserva, indice) => {
        const detalle: DetalleReservaApi | null = detalles[indice];
        const barberoId = detalle?.barberoId ?? null;
        return {
          ...reserva,
          barberoId,
          barberoNombre: barberoId ? (nombresDeBarbero.get(barberoId) ?? 'Barbero de la sede') : null,
        };
      });
    },
  });

  readonly reservas = computed<ReservaVista[]>(() =>
    [...(this.reservasResource.value() ?? [])].sort(
      (a, b) => new Date(b.fechaHoraInicio).getTime() - new Date(a.fechaHoraInicio).getTime(),
    ),
  );

  readonly cargando = computed(() => this.reservasResource.isLoading());
  readonly errorLista = computed(() => this.reservasService.error());

  recargar(): void {
    void this.reservasResource.reload();
  }

  readonly etiquetaHoraReserva = etiquetaHoraReserva;

  fechaLarga(iso: string): string {
    const fecha = new Date(iso);
    if (Number.isNaN(fecha.getTime())) return '';
    const texto = new Intl.DateTimeFormat('es-DO', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(fecha);
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  }

  esVigente(estado: ReservaVista['estado']): boolean {
    return estado === 'PENDIENTE' || estado === 'CONFIRMADA';
  }

  /** La insignia muestra «Propuesta pendiente» mientras la sede no responda. */
  estadoVisible(reserva: ReservaVista): ReservaVista['estado'] {
    return reserva.propuestaPendiente && this.esVigente(reserva.estado)
      ? 'PROPUESTA_PENDIENTE'
      : reserva.estado;
  }

  etiquetaEstado(estado: string): string {
    const etiquetas: Record<string, string> = {
      PENDIENTE: 'Pendiente',
      PROPUESTA_PENDIENTE: 'Propuesta pendiente',
      CONFIRMADA: 'Confirmada',
      COMPLETADA: 'Completada',
      CANCELADA: 'Cancelada',
      RECHAZADA: 'Rechazada',
      EXPIRADA: 'Expirada',
      NO_ASISTIO: 'No asistió',
      NO_PRESENTADO: 'No presentado',
    };
    return etiquetas[estado] ?? estado;
  }

  iconoEstado(estado: string): string {
    if (estado === 'PENDIENTE') return 'pi-clock';
    if (estado === 'PROPUESTA_PENDIENTE') return 'pi-calendar';
    if (estado === 'CONFIRMADA' || estado === 'COMPLETADA') return 'pi-check-circle';
    if (estado === 'CANCELADA' || estado === 'NO_ASISTIO' || estado === 'NO_PRESENTADO' || estado === 'RECHAZADA') return 'pi-times-circle';
    return 'pi-info-circle';
  }

  claseEstado(estado: string): string {
    if (estado === 'PENDIENTE') return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
    if (estado === 'PROPUESTA_PENDIENTE') return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
    if (estado === 'CONFIRMADA' || estado === 'COMPLETADA') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
    if (estado === 'CANCELADA' || estado === 'NO_ASISTIO' || estado === 'NO_PRESENTADO' || estado === 'RECHAZADA') return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
    return 'bg-zinc-700/30 text-zinc-300 border-zinc-600/50';
  }

  async cancelar(reserva: ReservaVista): Promise<void> {
    if (this.procesandoId()) return;

    const confirmado = await this.confirmDialog.confirm({
      titulo: 'Cancelar cita',
      mensaje: `¿Cancelar tu cita del ${this.fechaLarga(reserva.fechaHoraInicio)} a las ${new Date(reserva.fechaHoraInicio).toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit', hour12: false })} en ${reserva.barberiaNombre}?`,
      textoConfirmar: 'Sí, cancelar',
      textoCancelar: 'Volver',
      tono: 'peligro',
      icono: 'pi pi-calendar-times',
    });
    if (!confirmado) return;

    this.procesandoId.set(reserva.id);
    this.reservasService
      .cancelarReserva(reserva.id)
      .pipe(finalize(() => this.procesandoId.set(null)))
      .subscribe({
        next: () => {
          this.toast.success('La cita quedó cancelada.', 'Cita cancelada');
          this.recargar();
        },
        error: () => {
          this.toast.error(this.reservasService.error() ?? 'No se pudo cancelar la cita.', 'No se pudo cancelar');
          this.recargar();
        },
      });
  }

  abrirPropuesta(reserva: ReservaVista): void {
    this.reservaPropuesta.set(reserva);
    this.propuestaFecha.set(this.hoyLocal());
    this.slotsPropuesta.set([]);
    this.slotPropuesta.set(null);
    this.errorPropuesta.set(null);
    this.modoExcepcionalPropuesta.set(false);
    this.fechaExcepcionalPropuesta.set(this.hoyLocal());
    this.horaExcepcionalPropuesta.set('10:00');
    this.notaExcepcionalPropuesta.set('');
    this.propuestaAbierta.set(true);
    this.cargarSlotsPropuesta();
  }

  cerrarPropuesta(): void {
    if (this.enviandoPropuesta()) return;
    this.propuestaAbierta.set(false);
  }

  cambiarFechaPropuesta(fecha: string): void {
    this.propuestaFecha.set(fecha);
    this.cargarSlotsPropuesta();
  }

  private cargarSlotsPropuesta(): void {
    const reserva = this.reservaPropuesta();
    const fecha = this.propuestaFecha();
    if (!reserva || !fecha) return;

    this.slotPropuesta.set(null);
    this.errorPropuesta.set(null);
    this.cargandoSlotsPropuesta.set(true);

    const duracion = reserva.detalles.reduce((total, detalle) => total + (detalle.duracionMinutosHist || 0), 0) || 30;
    this.reservasService
      .obtenerDisponibilidad(fecha, duracion, reserva.barberoId ?? undefined)
      .pipe(finalize(() => this.cargandoSlotsPropuesta.set(false)))
      .subscribe({
        next: (slots) => {
          this.slotsPropuesta.set(slots);
          if (this.reservasService.error()) {
            this.errorPropuesta.set(this.reservasService.error());
          }
        },
      });
  }

  enviarPropuestaExcepcional(): void {
    const reserva = this.reservaPropuesta();
    if (!reserva || this.enviandoPropuesta()) return;
    const fecha = this.fechaExcepcionalPropuesta();
    const hora = this.horaExcepcionalPropuesta();
    if (!fecha || !hora) return;

    const [h, m] = hora.split(':').map(Number);
    const duracion = reserva.detalles.reduce((total, d) => total + (d.duracionMinutosHist || 0), 0) || 30;
    const finMin = h * 60 + m + duracion;
    const horaFin = `${String(Math.floor(finMin / 60) % 24).padStart(2, '0')}:${String(finMin % 60).padStart(2, '0')}`;

    const dto: any = {
      fecha,
      horaInicio: hora,
      horaFin,
      nota: this.notaExcepcionalPropuesta().trim() || undefined,
    };

    this.errorPropuesta.set(null);
    this.enviandoPropuesta.set(true);
    this.reservasService
      .proponerHorarioExcepcionalExistente(reserva.id, dto)
      .pipe(finalize(() => this.enviandoPropuesta.set(false)))
      .subscribe({
        next: () => {
          this.toast.success('La sede tiene 10 minutos para responder.', 'Solicitud enviada');
          this.propuestaAbierta.set(false);
          this.recargar();
        },
        error: () => {
          const mensaje = this.reservasService.error() ?? 'No se pudo enviar la solicitud.';
          this.errorPropuesta.set(mensaje);
          this.toast.error(mensaje, 'No se pudo enviar');
        },
      });
  }

  enviarPropuesta(): void {
    const reserva = this.reservaPropuesta();
    const seleccionado = this.slotPropuesta();
    if (!reserva || !seleccionado || this.enviandoPropuesta()) return;

    const slot = this.slotsPropuesta().find((item) => item.inicio === seleccionado);
    if (!slot) return;

    const inicio = new Date(slot.inicio);
    const fin = new Date(slot.fin);
    const dto: PropuestaHorarioDto = {
      fecha: this.aFechaLocal(inicio),
      horaInicio: this.aHoraLocal(inicio),
      horaFin: this.aHoraLocal(fin),
    };

    this.errorPropuesta.set(null);
    this.enviandoPropuesta.set(true);
    this.reservasService
      .proponerHorario(reserva.id, dto)
      .pipe(finalize(() => this.enviandoPropuesta.set(false)))
      .subscribe({
        next: () => {
          this.toast.success('La sede tiene 10 minutos para responder.', 'Propuesta enviada');
          this.propuestaAbierta.set(false);
          this.recargar();
        },
        error: () => {
          const mensaje = this.reservasService.error() ?? 'No se pudo enviar la propuesta.';
          this.errorPropuesta.set(mensaje);
          this.toast.error(mensaje, 'No se pudo enviar');
        },
      });
  }

  private hoyLocal(): string {
    return this.aFechaLocal(new Date());
  }

  private aFechaLocal(fecha: Date): string {
    const anio = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, '0');
    const dia = String(fecha.getDate()).padStart(2, '0');
    return `${anio}-${mes}-${dia}`;
  }

  private aHoraLocal(fecha: Date): string {
    const horas = String(fecha.getHours()).padStart(2, '0');
    const minutos = String(fecha.getMinutes()).padStart(2, '0');
    return `${horas}:${minutos}`;
  }
}
