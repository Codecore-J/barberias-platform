import { Component, EventEmitter, Input, Output, OnInit, inject, signal } from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ClientesService, FichaCliente } from '../../../../core/services/clientes.service';

import { ModalOverlayDirective } from '../../../../shared/directives/modal-overlay.directive';

@Component({
  selector: 'app-ficha-cliente-drawer',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe, ModalOverlayDirective],
  template: `
    <!-- Overlay/Backdrop -->
    <div appModalOverlay class="drawer-layer fixed inset-0 flex justify-end">
      <div class="absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity" (click)="cerrar()"></div>

      <!-- Drawer Content -->
      <div class="relative flex h-full w-full max-w-md flex-col bg-obsidian border-l border-amber-500/30 shadow-[-10px_0_30px_rgba(0,0,0,0.5)] animate-slide-in-right" role="dialog" aria-modal="true" aria-label="Ficha del cliente">
        
        <!-- Header -->
        <div class="flex items-center justify-between gap-3 p-4 sm:p-6 border-b border-zinc-800 bg-zinc-900/50">
          <div class="flex min-w-0 items-center gap-3 sm:gap-4">
            <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-amber-500/30 bg-amber-500/10 text-xl font-bold text-amber-400">
              {{ clienteNombre.charAt(0) | uppercase }}
            </div>
            <div class="min-w-0">
              <h2 class="truncate text-lg sm:text-xl font-bold text-white" [title]="clienteNombre">{{ clienteNombre }}</h2>
              <p class="text-xs text-zinc-400">Ficha técnica privada</p>
            </div>
          </div>
          <button type="button" (click)="cerrar()" aria-label="Cerrar ficha del cliente" class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-800 text-zinc-300 transition-colors hover:bg-zinc-700 hover:text-white">
            <i class="pi pi-times" aria-hidden="true"></i>
          </button>
        </div>

        @if (clientesService.isLoading()) {
          <div class="flex-grow flex flex-col items-center justify-center gap-3 px-6 text-center" role="status" aria-live="polite">
            <div class="flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
              <i class="pi pi-spin pi-spinner text-lg" aria-hidden="true"></i>
            </div>
            <p class="text-sm font-semibold text-zinc-100">Cargando la ficha</p>
            <p class="text-xs text-zinc-400">Consultando el historial y las notas del cliente.</p>
          </div>
        } @else if (errorCarga()) {
          <div class="flex-grow flex flex-col items-center justify-center gap-4 px-6 text-center" role="alert">
            <div class="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
              <i class="pi pi-info-circle text-xl" aria-hidden="true"></i>
            </div>
            <div class="space-y-2 max-w-xs">
              <p class="text-base font-bold text-white">Ficha no disponible</p>
              <p class="text-sm text-zinc-300">{{ errorCarga() }}</p>
            </div>
            <div class="flex flex-col sm:flex-row gap-3 w-full max-w-xs">
              <button type="button" (click)="cargarFicha()" class="flex-1 px-4 py-2.5 rounded-xl text-sm font-bold text-zinc-200 bg-white/5 border border-white/10 hover:border-amber-500/40 hover:text-amber-300 transition-colors">
                Reintentar
              </button>
              <button type="button" (click)="cerrar()" class="flex-1 px-4 py-2.5 rounded-xl text-sm font-bold text-zinc-950 gold-gradient-bg hover:brightness-110 transition-all">
                Cerrar
              </button>
            </div>
          </div>
        } @else if (ficha()) {
          <!-- Scrollable Content -->
          <div class="flex-grow overflow-y-auto p-5 sm:p-6 space-y-6">

            <!-- Datos de contacto -->
            @if (ficha()!.telefono) {
              <div class="flex items-center gap-3 rounded-2xl border border-white/10 bg-zinc-900/60 px-4 py-3">
                <i class="pi pi-phone text-amber-400" aria-hidden="true"></i>
                <div class="min-w-0">
                  <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400">Teléfono</p>
                  <p class="text-sm font-semibold text-zinc-100 break-words">{{ ficha()!.telefono }}</p>
                </div>
              </div>
            }

            <!-- Estadísticas Rápidas -->
            <div class="grid grid-cols-2 gap-3">
              <div class="rounded-xl border border-white/10 bg-zinc-900/60 p-4 text-center">
                <p class="mb-1 text-[11px] font-bold uppercase tracking-wider text-zinc-400">Citas completadas</p>
                <p class="text-2xl font-bold text-emerald-400">{{ ficha()!.totalCitas }}</p>
              </div>
              <div class="rounded-xl border border-white/10 bg-zinc-900/60 p-4 text-center">
                <p class="mb-1 text-[11px] font-bold uppercase tracking-wider text-zinc-400">Inasistencias</p>
                <p class="text-2xl font-bold" [ngClass]="ficha()!.totalCanceladas > 0 ? 'text-rose-400' : 'text-zinc-300'">
                  {{ ficha()!.totalCanceladas }}
                </p>
              </div>
            </div>

            <!-- Listado de Notas -->
            <div class="space-y-4">
              <h3 class="text-sm font-bold text-amber-400 uppercase tracking-widest flex items-center gap-2">
                <i class="pi pi-book"></i> Anotaciones del Barbero
              </h3>
              
              <div class="space-y-3">
                @for (nota of ficha()!.notas; track nota.id) {
                  <div class="bg-zinc-800/40 p-4 rounded-xl border border-zinc-700/50 text-sm text-zinc-300">
                    <p>{{ nota.contenido }}</p>
                    <p class="text-[10px] text-zinc-500 mt-2 text-right">{{ nota.fechaCreacion | date:'dd MMM yyyy, HH:mm' }}</p>
                  </div>
                }
                
                @if (ficha()!.notas.length === 0) {
                  <div class="rounded-xl border border-dashed border-white/10 px-4 py-8 text-center space-y-2">
                    <i class="pi pi-book text-xl text-zinc-500" aria-hidden="true"></i>
                    <p class="text-sm font-semibold text-zinc-200">Sin anotaciones todavía</p>
                    <p class="text-xs text-zinc-400">Agrega la primera nota con preferencias o alergias del cliente.</p>
                  </div>
                }
              </div>
            </div>
          </div>

          <!-- Input Area (Footer) -->
          <div class="border-t border-zinc-800 bg-zinc-900/50 p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <label for="ficha-nueva-nota" class="mb-2 block text-xs font-bold text-zinc-300">Agregar nueva nota (ej. corte preferido, alergias)</label>
            <div class="relative">
              <textarea id="ficha-nueva-nota" [(ngModel)]="nuevaNota" rows="3"
                        class="w-full resize-none rounded-xl border border-zinc-700 bg-zinc-800 p-3 pr-14 text-sm text-white placeholder-zinc-500 outline-none transition-colors focus:border-amber-500"
                        placeholder="Escribe aquí..."></textarea>
              <button type="button" (click)="guardarNota()" [disabled]="!nuevaNota.trim() || isSubmitting()" aria-label="Guardar nota del cliente"
                      class="absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-lg bg-amber-500 text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-50">
                <i class="pi" [ngClass]="isSubmitting() ? 'pi-spin pi-spinner' : 'pi-send'" aria-hidden="true"></i>
              </button>
            </div>
            @if (mensaje()) {
              <p class="text-[11px] text-amber-400 mt-2">{{ mensaje() }}</p>
            }
          </div>
        }
      </div>
    </div>
  `,
  styles: [`
    .animate-slide-in-right { animation: slideInRight 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
    @keyframes slideInRight {
      0% { transform: translateX(100%); }
      100% { transform: translateX(0); }
    }
  `]
})
export class FichaClienteDrawerComponent implements OnInit {
  @Input() clienteId!: string;
  @Input() clienteNombre!: string;
  @Output() close = new EventEmitter<void>();

  protected clientesService = inject(ClientesService);
  
  ficha = signal<FichaCliente | null>(null);
  errorCarga = signal<string | null>(null);
  nuevaNota: string = '';
  isSubmitting = signal(false);
  mensaje = signal<string | null>(null);

  ngOnInit() {
    this.cargarFicha();
  }

  cargarFicha() {
    this.errorCarga.set(null);
    this.clientesService.obtenerFichaCliente(this.clienteId).subscribe({
      next: (data) => {
        this.ficha.set(data);
      },
      error: () => {
        this.ficha.set(null);
        this.errorCarga.set(
          'No pudimos cargar el historial de este cliente. Inténtalo de nuevo en unos minutos.',
        );
      },
    });
  }

  cerrar() {
    this.close.emit();
  }

  guardarNota() {
    if (!this.nuevaNota.trim()) return;
    
    this.isSubmitting.set(true);
    this.clientesService.guardarNota(this.clienteId, this.nuevaNota.trim()).subscribe({
      next: () => {
        // La nota queda PENDIENTE: no se pinta como aprobada hasta que la
        // plataforma la resuelva.
        this.mensaje.set('Nota enviada para aprobación de la plataforma.');
        this.nuevaNota = '';
        this.isSubmitting.set(false);
      },
      error: () => {
        this.isSubmitting.set(false);
      }
    });
  }
}
