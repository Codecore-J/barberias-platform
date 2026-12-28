/**
 * Fondos propios de la plataforma para las pantallas de cliente y acceso.
 *
 * Los archivos viven en `public/img` y se sirven desde el mismo origen: no hay
 * enlaces externos que puedan caerse. El orden define la secuencia de rotación.
 * Cada foto es una escena distinta del mismo local, con su propio `alt` y su
 * propio `posicion` (object-position) para que el encuadre no se repita.
 */
export interface FondoBarberia {
  /** Versión de 1392 px de ancho. */
  readonly src: string;
  /** Versión de 768 px de ancho para móvil + la de 1392 px. */
  readonly srcset: string;
  readonly alt: string;
  readonly posicion: string;
}

export const FONDOS_BARBERIA: readonly FondoBarberia[] = [
  {
    src: 'img/fondo-corte.webp',
    srcset: 'img/fondo-corte-768.webp 768w, img/fondo-corte.webp 1392w',
    alt: 'Cliente en la silla del local mientras le cortan el pelo con la máquina',
    posicion: '58% 42%',
  },
  {
    src: 'img/fondo-mostrador.webp',
    srcset: 'img/fondo-mostrador-768.webp 768w, img/fondo-mostrador.webp 1392w',
    alt: 'Herramientas de barbero sobre el mostrador',
    posicion: '38% 60%',
  },
  {
    src: 'img/fondo-estanteria.webp',
    srcset: 'img/fondo-estanteria-768.webp 768w, img/fondo-estanteria.webp 1392w',
    alt: 'Estantería con frascos y toallas dobladas',
    posicion: '66% 50%',
  },
  {
    src: 'img/fondo-fachada.webp',
    srcset: 'img/fondo-fachada-768.webp 768w, img/fondo-fachada.webp 1392w',
    alt: 'Escaparate de la barbería al atardecer',
    posicion: '46% 66%',
  },
];
