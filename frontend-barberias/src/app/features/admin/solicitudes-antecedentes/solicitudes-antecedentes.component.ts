import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import {
  AntecedentesService,
  SolicitudAntecedente,
} from '../../../core/services/antecedentes.service';
import { ConfirmDialogService } from '../../../shared/ui/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../../shared/ui/toast/toast.service';

/**
 * F5 / T-55 · bandeja de la plataforma.
 *
 * Solo el ADMINISTRADOR global decide. Denegar exige motivo; aprobar crea el
 * antecedente en el backend. La fila resuelta desaparece de PENDIENTES.
 */
@Component({
  selector: 'app-admin-solicitudes-antecedentes',
  standalone: true,
  imports: [CommonModule, DatePipe],
  template: `
    <div class="w-full max-w-5xl mx-auto space-y-8 bg-ambient-mesh">
      <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 relative z-20">
        <div>
          <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <i class="pi pi-shield text-xs"></i>
            <span>Plataforma · seguridad</span>
          </div>
          <h2 class="text-2xl sm:text-3xl font-display font-bold text-white">Solicitudes de <span class="gold-gradient-text">antecedentes</span></h2>
          <p class="text-sm text-zinc-400">Pendientes de todas las sedes. Aprobar publica el antecedente; denegar exige motivo.</p>
        </div>
        <button
          type="button"
          (click)="cargar()"
          class="btn-icono px-5 py-2.5 rounded-xl text-xs font-bold text-zinc-950 gold-gradient-bg shadow-[0_4px_16px_rgba(212,175,55,0.25)] transition-all hover:brightness-110 sm:text-sm"
          aria-label="Actualizar solicitudes de antecedentes"
          title="Actualizar solicitudes"
        >
          <i class="pi pi-refresh" [ngClass]="cargando() ? 'pi-spin' : ''" aria-hidden="true"></i>
          <span class="btn-icono__texto">Actualizar</span>
        </button>
      </div>

      @if (cargando()) {
        <div class="glass-panel rounded-3xl border border-white/10 p-10 text-center space-y-3 relative z-10" role="status" aria-live="polite">
          <div class="w-14 h-14 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <i class="pi pi-spin pi-spinner text-xl" aria-hidden="true"></i>
          </div>
          <h3 class="text-lg font-bold text-white">Cargando solicitudes de antecedentes</h3>
          <p class="text-sm text-zinc-400 max-w-md mx-auto">Revisando las solicitudes pendientes de todas las sedes.</p>
        </div>
      } @else if (solicitudes().length === 0) {
        <div class="glass-panel px-6 py-14 text-center rounded-3xl border border-white/5 relative z-10 space-y-3">
          <div class="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-2xl text-emerald-400">
            <i class="pi pi-check-circle" aria-hidden="true"></i>
          </div>
          <h3 class="text-xl font-bold text-white">Todo al día · No hay antecedentes pendientes</h3>
          <p class="text-zinc-400 text-sm">Ninguna sede ha pedido un antecedente por revisar.</p>
          <button
            type="button"
            (click)="cargar()"
            class="btn-icono rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/20"
            aria-label="Actualizar bandeja de antecedentes"
            title="Actualizar bandeja"
          >
            <i class="pi pi-refresh" aria-hidden="true"></i>
            <span class="btn-icono__texto">Actualizar bandeja</span>
          </button>
        </div>
      } @else {
        <div class="space-y-4 relative z-10">
          <p class="text-xs text-zinc-400">
            Mostrando <span class="text-amber-400 font-bold">{{ solicitudes().length }}</span> solicitud(es) pendiente(s).
          </p>

          @for (solicitud of solicitudes(); track solicitud.id) {
            <div class="glass-panel p-6 rounded-3xl border border-amber-500/30 shadow-xl flex flex-col md:flex-row gap-6 justify-between items-start">
              <div class="space-y-3 flex-1">
                <div class="flex flex-wrap items-center gap-2.5">
                  <span class="px-2.5 py-1 text-[10px] font-bold uppercase rounded-lg border border-amber-500/30 text-amber-400 bg-amber-500/10">
                    PENDIENTE
                  </span>
                  <span class="text-xs text-zinc-400">
                    <i class="pi pi-building mr-1 text-[11px]"></i>{{ solicitud.barberia?.nombre || 'Sede' }}
                  </span>
                  <span class="text-xs text-zinc-400">{{ solicitud.creadoAt | date:'medium' }}</span>
                </div>

                <div>
                  <h4 class="text-lg font-bold text-white">
                    Cliente: <span class="text-amber-400">{{ solicitud.cliente?.nombreCompleto || 'Desconocido' }}</span>
                  </h4>
                  <p class="text-xs text-zinc-400 mt-0.5">
                    Solicitado por <strong class="text-zinc-300">{{ solicitud.solicitante?.nombreCompleto || 'personal de la sede' }}</strong>
                  </p>
                </div>

                <p class="text-sm text-zinc-300 bg-black/40 p-3.5 rounded-2xl border border-white/5 leading-relaxed">
                  "{{ solicitud.motivo }}"
                </p>

                @if (solicitud.evidenciaTexto) {
                  <p class="text-xs text-zinc-400 bg-black/20 p-3 rounded-xl border border-white/5">
                    <strong class="text-zinc-300">Evidencia:</strong> {{ solicitud.evidenciaTexto }}
                  </p>
                }
              </div>

              <div class="flex flex-col gap-2.5 w-full shrink-0 md:w-44 md:items-end">
                <button
                  type="button"
                  (click)="aprobar(solicitud)"
                  [disabled]="procesando() === solicitud.id"
                  class="btn-icono w-full rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-5 py-2.5 text-xs font-bold text-emerald-400 transition-all hover:bg-emerald-500/25 sm:text-sm"
                  aria-label="Aprobar solicitud de antecedente"
                  title="Aprobar solicitud"
                >
                  <i class="pi" [ngClass]="procesando() === solicitud.id ? 'pi-spin pi-spinner' : 'pi-check'" aria-hidden="true"></i>
                  <span class="btn-icono__texto">Aprobar</span>
                </button>
                <button
                  type="button"
                  (click)="denegar(solicitud)"
                  [disabled]="procesando() === solicitud.id"
                  class="btn-icono w-full rounded-xl border border-rose-500/30 bg-rose-500/10 px-5 py-2.5 text-xs font-bold text-rose-400 transition-all hover:bg-rose-500/20 sm:text-sm"
                  aria-label="Denegar solicitud de antecedente"
                  title="Denegar solicitud"
                >
                  <i class="pi pi-times" aria-hidden="true"></i>
                  <span class="btn-icono__texto">Denegar</span>
                </button>
              </div>
            </div>
          }
        </div>
      }
    </div>
  `
})
export class AdminSolicitudesAntecedentesComponent implements OnInit {
  private readonly antecedentes = inject(AntecedentesService);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);

  readonly solicitudes = signal<SolicitudAntecedente[]>([]);
  readonly cargando = signal(true);
  readonly procesando = signal<string | null>(null);

  ngOnInit(): void {
    this.cargar();
  }

  cargar(): void {
    this.cargando.set(true);
    this.antecedentes.listarSolicitudesPendientesGlobal().subscribe({
      next: (data) => {
        this.solicitudes.set(data || []);
        this.cargando.set(false);
      },
      error: () => this.cargando.set(false),
    });
  }

  async aprobar(solicitud: SolicitudAntecedente): Promise<void> {
    const confirmado = await this.confirmDialog.confirm({
      titulo: 'Aprobar antecedente',
      mensaje: `El antecedente de ${solicitud.cliente?.nombreCompleto || 'este cliente'} quedará publicado en su ficha.`,
      textoConfirmar: 'Sí, aprobar',
      icono: 'pi pi-check-circle',
    });
    if (!confirmado) return;

    this.procesando.set(solicitud.id);
    this.antecedentes.resolverSolicitud(solicitud.id, 'APROBAR').subscribe({
      next: () => {
        this.procesando.set(null);
        this.toast.success('Antecedente aprobado y publicado.', 'Aprobado');
        this.cargar();
      },
      error: () => this.procesando.set(null),
    });
  }

  async denegar(solicitud: SolicitudAntecedente): Promise<void> {
    const motivo = await this.confirmDialog.solicitarTexto({
      titulo: 'Denegar solicitud',
      mensaje: `Indica por qué se deniega el antecedente de ${solicitud.cliente?.nombreCompleto || 'este cliente'}.`,
      textoConfirmar: 'Denegar',
      tono: 'peligro',
      icono: 'pi pi-times-circle',
      entrada: {
        etiqueta: 'Motivo de la denegación',
        marcador: 'Ej.: el reporte no describe un hecho verificable',
        multilinea: true,
        obligatorio: true,
        mensajeObligatorio: 'El motivo es obligatorio para denegar.',
      },
    });
    if (motivo === null) return;

    this.procesando.set(solicitud.id);
    this.antecedentes.resolverSolicitud(solicitud.id, 'DENEGAR', motivo).subscribe({
      next: () => {
        this.procesando.set(null);
        this.toast.warning('Solicitud denegada. La sede verá el motivo.', 'Denegada');
        this.cargar();
      },
      error: () => this.procesando.set(null),
    });
  }
}
