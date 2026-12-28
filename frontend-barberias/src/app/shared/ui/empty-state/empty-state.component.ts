import { Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';

/**
 * EmptyStateComponent — estado vacío reutilizable.
 *
 * Muestra icono + título + descripción + botón de acción (opcional).
 * Mantiene la identidad visual: fondo oscuro, dorado, estilo actual.
 */
@Component({
  selector: 'app-empty-state',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="py-16 px-6 text-center space-y-4">
      <div
        class="w-20 h-20 mx-auto rounded-3xl bg-zinc-800/40 border border-zinc-700/50 flex items-center justify-center text-3xl text-zinc-500"
      >
        <i [class]="icono()"></i>
      </div>
      <div class="space-y-1">
        <h3 class="text-lg font-bold text-white">{{ titulo() }}</h3>
        <p class="text-sm text-[#b7a894] max-w-md mx-auto">{{ descripcion() }}</p>
      </div>
      @if (accionLabel()) {
        <button
          type="button"
          (click)="accion.emit()"
          class="btn-icono rounded-xl px-6 py-3 text-sm font-bold text-zinc-950 gold-gradient-bg shadow-lg transition-transform hover:scale-105"
          [attr.aria-label]="accionLabel()"
          [title]="accionLabel()"
        >
          @if (accionIcono()) {
            <i [class]="accionIcono()" aria-hidden="true"></i>
          }
          <span class="btn-icono__texto">{{ accionLabel() }}</span>
        </button>
      }
    </div>
  `,
})
export class EmptyStateComponent {
  readonly icono = input('pi pi-inbox');
  readonly titulo = input('Sin resultados');
  readonly descripcion = input('');
  readonly accionLabel = input('');
  readonly accionIcono = input('');
  readonly accion = output<void>();
}