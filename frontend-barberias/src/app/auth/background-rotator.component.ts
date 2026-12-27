import { Component, Input, OnDestroy, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';

export interface FondoRotativo {
  src: string;
  srcset?: string;
}

@Component({
  selector: 'app-background-rotator',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="absolute inset-0 overflow-hidden">
      @for (fondo of fondos; track fondo.src; let i = $index) {
        <img
          [src]="fondo.src"
          [attr.srcset]="fondo.srcset"
          sizes="100vw"
          alt=""
          [loading]="i === 0 ? 'eager' : 'lazy'"
          class="absolute inset-0 w-full h-full object-cover transition-opacity duration-[1600ms] ease-in-out"
          [class.opacity-100]="i === indice()"
          [class.opacity-0]="i !== indice()"
          [style.transform]="i === indice() && !reducido() ? 'scale(1.06)' : 'scale(1)'"
          style="transition: opacity 1.6s ease-in-out, transform 10s linear;"
        />
      }
    </div>
  `,
})
export class BackgroundRotatorComponent implements OnInit, OnDestroy {
  @Input() fondos: FondoRotativo[] = [];

  readonly indice = signal(0);
  readonly reducido = signal(false);

  private temporizador?: ReturnType<typeof setInterval>;
  private readonly alCambiarVisibilidad = () => {
    if (document.visibilityState === 'hidden') {
      this.detener();
    } else {
      this.iniciar();
    }
  };

  ngOnInit(): void {
    this.reducido.set(
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
    if (this.fondos.length <= 1) return;
    document.addEventListener('visibilitychange', this.alCambiarVisibilidad);
    this.iniciar();
  }

  ngOnDestroy(): void {
    this.detener();
    document.removeEventListener('visibilitychange', this.alCambiarVisibilidad);
  }

  private iniciar(): void {
    if (this.temporizador) return;
    if (document.visibilityState === 'hidden') return;
    this.temporizador = setInterval(() => {
      this.indice.set((this.indice() + 1) % this.fondos.length);
    }, 8000);
  }

  private detener(): void {
    if (this.temporizador) {
      clearInterval(this.temporizador);
      this.temporizador = undefined;
    }
  }
}
