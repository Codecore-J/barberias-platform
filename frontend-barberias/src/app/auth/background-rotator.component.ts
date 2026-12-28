import { Component, Input, OnDestroy, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';

export interface FondoRotativo {
  src: string;
  srcset?: string;
  alt?: string;
  /** Encaje de la foto (object-position); distinto en cada paso. */
  posicion?: string;
  tint?: string;
}

@Component({
  selector: 'app-background-rotator',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="absolute inset-0 overflow-hidden" aria-hidden="true">
      @for (fondo of fondos; track fondo.src; let i = $index) {
        @if (!reducido() || i === 0) {
          <img
            [src]="fondo.src"
            [attr.srcset]="fondo.srcset"
            sizes="100vw"
            [alt]="fondo.alt || ''"
            [loading]="i === 0 ? 'eager' : 'lazy'"
            class="scene absolute inset-0 w-full h-full object-cover"
            [class.is-active]="i === indice()"
            [style.object-position]="fondo.posicion || 'center'"
            [style.--tint]="fondo.tint || 'rgba(201,163,90,0.10)'"
          />
        }
      }
      <div class="absolute inset-0 bg-gradient-to-r from-[#0d0c0b]/85 via-[#0d0c0b]/45 to-transparent"></div>
      <div class="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,rgba(0,0,0,0.5)_100%)]"></div>

      @if (showIndicators && fondos.length > 1 && !reducido()) {
        <div class="absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-3">
          @for (fondo of fondos; track fondo.src; let i = $index) {
            <button
              type="button"
              (click)="irA(i)"
              class="indicator group"
              [class.active]="i === indice()"
              aria-label="Cambiar imagen de fondo"
            >
              <span class="bar"></span>
            </button>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    .scene {
      opacity: 0;
      filter: blur(8px) brightness(0.85);
      transform: scale(1.02);
      transition: opacity 1.2s ease-in-out, filter 1.2s ease-in-out;
      will-change: opacity, filter, transform;
    }
    .scene.is-active {
      opacity: 1;
      filter: blur(0) brightness(1);
      animation: kenburns 14s ease-in-out infinite alternate;
    }
    @keyframes kenburns {
      0% { transform: scale(1) translate(0, 0); }
      100% { transform: scale(1.08) translate(-1.5%, -1%); }
    }
    .scene.is-active::after {
      content: '';
      position: absolute;
      inset: 0;
      background: radial-gradient(ellipse at center, var(--tint, rgba(201,163,90,0.10)), transparent 70%);
      mix-blend-mode: screen;
      pointer-events: none;
    }
    .indicator {
      padding: 6px 2px;
      cursor: pointer;
    }
    .indicator .bar {
      display: block;
      width: 28px;
      height: 2px;
      background: rgba(236,228,212,0.25);
      transition: background 0.3s;
    }
    .indicator.active .bar {
      background: #c9a35a;
      animation: progress 8000ms linear;
    }
    @keyframes progress {
      from { width: 0; }
      to { width: 28px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .scene { transition: opacity 0.6s ease; filter: none; transform: none; }
      .scene.is-active { animation: none; filter: none; transform: none; }
      .indicator.active .bar { animation: none; width: 28px; }
    }
  `],
})
export class BackgroundRotatorComponent implements OnInit, OnDestroy {
  @Input() fondos: FondoRotativo[] = [];
  @Input() showIndicators = false;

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
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
        : false,
    );
    if (this.fondos.length <= 1 || this.reducido()) return;
    document.addEventListener('visibilitychange', this.alCambiarVisibilidad);
    this.iniciar();
  }

  ngOnDestroy(): void {
    this.detener();
    document.removeEventListener('visibilitychange', this.alCambiarVisibilidad);
  }

  irA(i: number): void {
    if (i < 0 || i >= this.fondos.length) return;
    this.indice.set(i);
    this.detener();
    this.iniciar();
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
