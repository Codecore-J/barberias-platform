import { Component, DestroyRef, OnInit, inject, input, signal } from '@angular/core';
import { FONDOS_BARBERIA } from '../../../core/constants/fondos-barberia';

/**
 * Fondo fotográfico con rotación suave.
 *
 * Apila todas las imágenes y alterna la clase activa cada `intervalo()` ms. El
 * cambio es un fundido cruzado cálido, sin cortes: la capa saliente baja su
 * opacidad mientras la entrante la sube. Respeta `prefers-reduced-motion`
 * (queda la primera imagen) y se detiene cuando la pestaña está oculta.
 */
@Component({
  selector: 'app-fondo-rotativo',
  standalone: true,
  template: `
    <div class="fondo-rotativo" [style.--fondo-opacidad]="opacidad()">
      @for (imagen of imagenes(); track imagen; let i = $index) {
        <img
          [src]="imagen"
          alt=""
          class="fondo-rotativo__capa"
          [class.fondo-rotativo__capa--activa]="i === indice()"
          loading="eager"
          decoding="async"
        />
      }
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
        position: absolute;
        inset: 0;
        overflow: hidden;
        pointer-events: none;
      }

      .fondo-rotativo {
        position: absolute;
        inset: 0;
        overflow: hidden;
        background: #09090b;
      }

      .fondo-rotativo__capa {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center;
        opacity: 0;
        transform: scale(1.07);
        filter: saturate(1.04) contrast(1.02);
        transition:
          opacity 1.8s cubic-bezier(0.45, 0, 0.55, 1),
          transform 8s cubic-bezier(0.22, 0.61, 0.36, 1);
        will-change: opacity, transform;
      }

      .fondo-rotativo__capa--activa {
        opacity: var(--fondo-opacidad, 1);
        transform: scale(1.005);
      }

      @media (max-width: 640px) {
        .fondo-rotativo__capa {
          object-position: 58% center;
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .fondo-rotativo__capa {
          transform: none;
          transition: opacity 0.4s linear;
        }
      }
    `,
  ],
})
export class FondoRotativoComponent implements OnInit {
  readonly imagenes = input<readonly string[]>(FONDOS_BARBERIA);
  readonly intervalo = input<number>(7000);
  readonly opacidad = input<number>(1);

  readonly indice = signal(0);

  private readonly destroyRef = inject(DestroyRef);
  private temporizador?: ReturnType<typeof setInterval>;

  ngOnInit(): void {
    const total = this.imagenes().length;
    if (total <= 1 || typeof window === 'undefined') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    for (const src of this.imagenes()) {
      const precarga = new Image();
      precarga.src = src;
    }

    this.temporizador = setInterval(() => {
      if (document.hidden) return;
      this.indice.update((actual) => (actual + 1) % total);
    }, Math.max(3500, this.intervalo()));

    this.destroyRef.onDestroy(() => {
      if (this.temporizador) clearInterval(this.temporizador);
    });
  }
}
