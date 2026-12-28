import { Component, OnInit, OnDestroy, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FONDOS_BARBERIA } from '../core/constants/fondos-barberia';

interface EscenaAuth {
  imagen: string;
  alt: string;
  posicion: string;
  titulo: string;
  destacado: string;
  frase: string;
}

/** Textos de cada paso; las fotos, su alt y su encuadre viven en FONDOS_BARBERIA. */
const TEXTOS_ESCENAS = [
  { titulo: 'El arte del', destacado: 'buen corte', frase: 'Reserva tu cita en segundos y vuelve a tu silla de siempre.' },
  { titulo: 'Tu lugar', destacado: 'de siempre', frase: 'Donde el oficio se nota en cada detalle y cada visita.' },
  { titulo: 'Precisión y', destacado: 'buen oficio', frase: 'Herramientas afiladas, manos expertas, resultados impecables.' },
  { titulo: 'Reflejo de', destacado: 'tu estilo', frase: 'Sal con una imagen que hable por ti antes que tus palabras.' },
];

const ESCENAS: EscenaAuth[] = FONDOS_BARBERIA.map((fondo, i) => ({
  imagen: fondo.src,
  alt: fondo.alt,
  posicion: fondo.posicion,
  ...TEXTOS_ESCENAS[i],
}));

@Component({
  selector: 'app-auth-showcase',
  standalone: true,
  imports: [CommonModule],
  template: `
    <section class="showcase" aria-hidden="true">
      <svg width="0" height="0" style="position:absolute">
        <defs>
          <g id="orn">
            <path d="M2 72V20L20 2h52" fill="none" stroke="#c9a35a" stroke-width="1.7"/>
            <path d="M10 63V25l13-13h43" fill="none" stroke="#c9a35a" stroke-opacity=".55" stroke-width="1"/>
            <path d="M26 10l6 6-6 6-6-6z" fill="none" stroke="#f1d89a" stroke-width="1.3"/>
            <circle cx="26" cy="16" r="1.6" fill="#f1d89a"/>
            <path d="M2 34h9M2 26h6M2 42h5" stroke="#c9a35a" stroke-opacity=".75"/>
            <path d="M34 2v8" stroke="#c9a35a" stroke-opacity=".6"/>
          </g>
        </defs>
      </svg>

      @for (e of escenas; track e.imagen; let i = $index) {
        @if (!reducido() || i === 0) {
          <img
            class="foto"
            [src]="e.imagen"
            [alt]="e.alt"
            [class.is-active]="i === indice()"
            [style.object-position]="e.posicion"
          />
        }
      }
      <div class="velo"></div>
      <div class="grano"></div>
      <div class="orn o1"><svg viewBox="0 0 86 86"><use href="#orn"/></svg></div>
      <div class="orn o2"><svg viewBox="0 0 86 86"><use href="#orn"/></svg></div>

      <div class="marca-top">
        <div class="medalla"><img src="img/brand/logo-256.png" alt="" /></div>
        <div class="txt"><b>Imperial</b><span>Barbers · Est. 2026</span></div>
      </div>

      <div class="bloque">
        <p class="eyebrow"><i></i>Casa de caballeros</p>
        <h1>{{ escenas[indice()].titulo }}<em>{{ escenas[indice()].destacado }}</em></h1>
        <p class="frase">{{ escenas[indice()].frase }}</p>
        <div class="hebras"><span></span><i></i></div>
      </div>

      <div class="pie-izq">
        <div class="leyenda">Acceso reservado · Solo personal y clientes</div>
        <div class="dots">
          @for (e of escenas; track e.imagen; let i = $index) {
            <i [class.on]="i === indice()"></i>
          }
        </div>
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .showcase { position: relative; width: 100%; height: 100%; overflow: hidden; padding: 58px 56px; display: flex; flex-direction: column; justify-content: space-between; background: #0d0c0b; }
    .foto { position: absolute; inset: -2%; width: 104%; height: 104%; object-fit: cover; filter: saturate(1.05) contrast(1.04) brightness(.82); opacity: 0; transition: opacity 1.2s ease-in-out; will-change: opacity, transform; }
    .foto.is-active { opacity: 1; animation: zoom 20s ease-in-out infinite alternate; }
    @keyframes zoom { from { transform: scale(1); } to { transform: scale(1.07); } }
    .velo { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(13,12,11,.55) 0%, rgba(13,12,11,.18) 30%, rgba(13,12,11,.62) 62%, rgba(13,12,11,.97) 100%), radial-gradient(70% 60% at 60% 30%, transparent 30%, rgba(13,12,11,.72) 100%); }
    .grano { position: absolute; inset: 0; opacity: .08; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23n)'/%3E%3C/svg%3E"); }
    .orn { position: absolute; width: 74px; height: 74px; z-index: 2; opacity: .9; }
    .orn svg { width: 100%; height: 100%; }
    .o1 { top: 20px; left: 20px; }
    .o2 { top: 20px; right: 20px; transform: scaleX(-1); }
    /* La medalla se separa 16 px del borde superior e izquierdo y baja a 88 px
       para dejar libre el ornamento de esquina (.orn.o1), que vive en 20..94. */
    .marca-top { position: relative; z-index: 3; display: flex; align-items: center; gap: 16px; margin: 16px 0 0 16px; }
    .medalla { width: 88px; height: 88px; border-radius: 50%; background: radial-gradient(circle at 32% 28%, #fffdf6 0%, #f3e9d2 55%, #d9c79d 100%); box-shadow: 0 0 0 1px rgba(201,163,90,.9), 0 0 0 5px rgba(13,12,11,.55), 0 0 0 6px rgba(201,163,90,.55), 0 16px 40px rgba(0,0,0,.65); display: grid; place-items: center; padding: 8px; }
    .medalla img { width: 100%; height: 100%; object-fit: contain; mix-blend-mode: multiply; }
    .marca-top .txt { font-family: Georgia, serif; letter-spacing: .02em; text-shadow: 0 2px 12px rgba(0,0,0,.8); }
    .marca-top .txt b { display: block; font-weight: 400; font-size: 15px; letter-spacing: .34em; color: #f3e7cb; text-transform: uppercase; }
    .marca-top .txt span { display: block; font-size: 10px; letter-spacing: .3em; color: #c9a35a; text-transform: uppercase; margin-top: 5px; }
    .bloque { position: relative; z-index: 3; }
    .eyebrow { display: flex; align-items: center; gap: 14px; color: #d9b569; font-size: 10px; letter-spacing: .34em; text-transform: uppercase; margin-bottom: 16px; }
    .eyebrow i { display: block; width: 46px; height: 1px; background: linear-gradient(90deg, transparent, #c9a35a); }
    h1 { font-family: Georgia, serif; font-weight: 400; font-size: 58px; line-height: 1; margin: 0; color: #fcf7ea; text-shadow: 0 6px 34px rgba(0,0,0,.8); }
    h1 em { display: block; font-style: normal; background: linear-gradient(180deg, #fdf1cd 0%, #d8b062 55%, #8f6f33 100%); -webkit-background-clip: text; background-clip: text; color: transparent; }
    .frase { font-family: Georgia, serif; font-style: italic; color: #efe4d1; font-size: 19px; line-height: 1.55; max-width: 400px; margin: 20px 0 0; text-shadow: 0 2px 16px rgba(0,0,0,.9); }
    .hebras { display: flex; align-items: center; gap: 10px; margin-top: 26px; }
    .hebras i { height: 1px; flex: 1; background: linear-gradient(90deg, rgba(201,163,90,.7), transparent); }
    .hebras span { width: 7px; height: 7px; border: 1px solid #c9a35a; transform: rotate(45deg); display: block; }
    .pie-izq { position: relative; z-index: 3; display: flex; justify-content: space-between; align-items: flex-end; }
    .leyenda { font-size: 10px; letter-spacing: .3em; color: #dccfb8; text-transform: uppercase; line-height: 1.9; }
    .dots { display: flex; gap: 9px; align-items: center; }
    .dots i { width: 26px; height: 2px; background: rgba(236,228,212,.3); border-radius: 2px; }
    .dots i.on { background: linear-gradient(90deg, #c9a35a, #f1d89a); width: 46px; box-shadow: 0 0 10px rgba(201,163,90,.6); }
    @media (prefers-reduced-motion: reduce) {
      .foto { animation: none; transition: none; }
      .foto.is-active { animation: none; }
    }
    @media (max-width: 820px) { .showcase { display: none; } }
  `],
})
export class AuthShowcaseComponent implements OnInit, OnDestroy {
  readonly escenas = ESCENAS;
  readonly indice = signal(0);
  readonly reducido = signal(false);

  private temporizador?: ReturnType<typeof setInterval>;

  ngOnInit(): void {
    this.reducido.set(
      typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false,
    );
    if (this.escenas.length <= 1 || this.reducido()) return;
    this.iniciar();
    document.addEventListener('visibilitychange', this.alCambiarVisibilidad);
  }

  ngOnDestroy(): void {
    this.detener();
    document.removeEventListener('visibilitychange', this.alCambiarVisibilidad);
  }

  private readonly alCambiarVisibilidad = () => {
    if (document.visibilityState === 'hidden') this.detener();
    else this.iniciar();
  };

  private iniciar(): void {
    if (this.temporizador) return;
    this.temporizador = setInterval(() => {
      this.indice.set((this.indice() + 1) % this.escenas.length);
    }, 8000);
  }

  private detener(): void {
    if (this.temporizador) {
      clearInterval(this.temporizador);
      this.temporizador = undefined;
    }
  }
}