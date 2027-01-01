import { Component, ElementRef, OnDestroy, OnInit, computed, input, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FONDOS_BARBERIA } from '../core/constants/fondos-barberia';

interface EscenaFoto {
  tipo: 'foto';
  imagen: string;
  alt: string;
  posicion: string;
  titulo: string;
  destacado: string;
  frase: string;
}

interface EscenaVideo {
  tipo: 'video';
  titulo: string;
  destacado: string;
  frase: string;
}

type EscenaAuth = EscenaFoto | EscenaVideo;

/** Textos de cada paso; las fotos, su alt y su encuadre viven en FONDOS_BARBERIA. */
const TEXTOS_ESCENAS = [
  { titulo: 'El arte del', destacado: 'buen corte', frase: 'Reserva tu cita en segundos y vuelve a tu silla de siempre.' },
  { titulo: 'Tu lugar', destacado: 'de siempre', frase: 'Donde el oficio se nota en cada detalle y cada visita.' },
  { titulo: 'Precisión y', destacado: 'buen oficio', frase: 'Herramientas afiladas, manos expertas, resultados impecables.' },
  { titulo: 'Reflejo de', destacado: 'tu estilo', frase: 'Sal con una imagen que hable por ti antes que tus palabras.' },
];

const FOTOS: EscenaFoto[] = FONDOS_BARBERIA.map((fondo, i) => ({
  tipo: 'foto',
  imagen: fondo.src,
  alt: fondo.alt,
  posicion: fondo.posicion,
  ...TEXTOS_ESCENAS[i],
}));

/**
 * El comercial entra en la rotación justo después de la primera foto: da tiempo
 * a cargarlo en segundo plano y a que el formulario pinte primero.
 */
const ESCENA_VIDEO: EscenaVideo = {
  tipo: 'video',
  titulo: 'Cada pieza',
  destacado: 'en su lugar',
  frase: 'Precisión, estilo y oficio en cada detalle de Imperial Barbers.',
};

const DURACION_FOTO_MS = 8000;
const RETARDO_CARGA_VIDEO_MS = 1200;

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

      @for (e of fotos; track e.imagen; let i = $index) {
        @if (!reducido() || i === 0) {
          <img
            class="foto"
            [src]="e.imagen"
            [alt]="e.alt"
            [class.is-active]="indiceFotoActiva() === i"
            [style.object-position]="e.posicion"
          />
        }
      }

      @if (conComercial() && cargarVideo() && !videoFallo()) {
        <!-- La fuente se monta después del primer pintado; el ciclo solo lo
             activa cuando canplay confirma que hay imagen lista. -->
        <video
          #videoComercial
          class="video"
          [class.is-active]="mostrandoVideo()"
          src="img/comercial-login.mp4"
          preload="auto"
          muted
          playsinline
          (loadeddata)="alVideoListo()"
          (canplay)="alVideoListo()"
          (ended)="alTerminarVideo()"
          (error)="alErrorVideo()"
        ></video>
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
        <h1>{{ escenaActual().titulo }}<em>{{ escenaActual().destacado }}</em></h1>
        <p class="frase">{{ escenaActual().frase }}</p>
        <div class="hebras"><span></span><i></i></div>
      </div>

      <div class="pie-izq">
        <div class="leyenda">Acceso reservado · Solo personal y clientes</div>
        <div class="dots">
          @for (e of ciclo(); track $index; let i = $index) {
            <i [class.on]="i === indiceNormalizado()"></i>
          }
        </div>
      </div>
    </section>

    @if (mostrandoVideo()) {
      <button
        type="button"
        class="control-sonido"
        (click)="alternarSonido()"
        [attr.aria-label]="sonidoActivo() ? 'Silenciar el comercial' : 'Activar el sonido del comercial'"
        [attr.aria-pressed]="sonidoActivo()"
        [title]="sonidoActivo() ? 'Silenciar el comercial' : 'Activar el sonido del comercial'"
      >
        <i class="pi" [ngClass]="sonidoActivo() ? 'pi-volume-up' : 'pi-volume-off'" aria-hidden="true"></i>
        <span>{{ sonidoActivo() ? 'Silenciar' : 'Sonido' }}</span>
      </button>
    }
  `,
  styles: [`
    :host { display: block; position: relative; }
    .showcase { position: relative; width: 100%; height: 100%; overflow: hidden; padding: 58px 56px; display: flex; flex-direction: column; justify-content: space-between; background: #0d0c0b; }
    .foto { position: absolute; inset: -2%; width: 104%; height: 104%; object-fit: cover; filter: saturate(1.05) contrast(1.04) brightness(.82); opacity: 0; transition: opacity 1.2s ease-in-out; will-change: opacity, transform; }
    .foto.is-active { opacity: 1; animation: zoom 20s ease-in-out infinite alternate; }
    .video { position: absolute; inset: -2%; width: 104%; height: 104%; object-fit: cover; object-position: center; background: #0d0c0b; opacity: 0; transition: opacity 1.2s ease-in-out; pointer-events: none; }
    .video.is-active { opacity: 1; }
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
    .control-sonido { position: absolute; right: 54px; bottom: 86px; z-index: 5; display: inline-flex; align-items: center; gap: 7px; padding: 7px 12px; border-radius: 999px; border: 1px solid rgba(201,163,90,.45); background: rgba(13,12,11,.62); color: #f1d89a; font-family: Georgia, serif; font-size: 11px; letter-spacing: .12em; text-transform: uppercase; cursor: pointer; backdrop-filter: blur(6px); transition: border-color .2s, background .2s; }
    .control-sonido:hover { border-color: rgba(241,216,154,.9); background: rgba(13,12,11,.82); }
    .control-sonido:focus-visible { outline: 2px solid #f1d89a; outline-offset: 2px; }
    .control-sonido i { font-size: 12px; }
    @media (prefers-reduced-motion: reduce) {
      .foto { animation: none; transition: none; }
      .foto.is-active { animation: none; }
      .video { display: none; }
    }
    @media (max-width: 820px) {
      .showcase { display: none; }
      .control-sonido { display: none; }
    }
  `],
})
export class AuthShowcaseComponent implements OnInit, OnDestroy {
  /**
   * Solo el login activa el comercial. Register y verify conservan la rotación
   * de fotos original.
   */
  readonly conComercial = input(false);

  readonly fotos = FOTOS;
  readonly indice = signal(0);
  readonly reducido = signal(false);
  readonly esDesktop = signal(true);
  readonly cargarVideo = signal(false);
  readonly videoListo = signal(false);
  readonly videoFallo = signal(false);
  readonly sonidoActivo = signal(false);

  readonly incluyeVideo = computed(
    () => this.conComercial() && this.esDesktop() && !this.reducido() && !this.videoFallo(),
  );

  /**
   * Ciclo actual: [foto 1, comercial, foto 2, foto 3, foto 4]. Si el comercial
   * no aplica (móvil, movimiento reducido, error o pantallas que no lo piden),
   * el ciclo vuelve a ser solo las cuatro fotos.
   */
  readonly ciclo = computed<EscenaAuth[]>(() => {
    if (!this.incluyeVideo()) return this.fotos;
    return [this.fotos[0], ESCENA_VIDEO, ...this.fotos.slice(1)];
  });

  readonly indiceNormalizado = computed(() => this.indice() % this.ciclo().length);
  readonly escenaActual = computed<EscenaAuth>(() => this.ciclo()[this.indiceNormalizado()]);
  readonly mostrandoVideo = computed(() => this.escenaActual().tipo === 'video');
  readonly indiceFotoActiva = computed(() => {
    const escena = this.escenaActual();
    return escena.tipo === 'foto' ? this.fotos.indexOf(escena) : -1;
  });

  private readonly videoRef = viewChild<ElementRef<HTMLVideoElement>>('videoComercial');

  private temporizador?: ReturnType<typeof setTimeout>;
  private temporizadorCarga?: ReturnType<typeof setTimeout>;
  private mediaDesktop?: MediaQueryList;

  ngOnInit(): void {
    this.reducido.set(this.prefiereMovimientoReducido());
    this.mediaDesktop = this.consultaDesktop();
    this.esDesktop.set(this.mediaDesktop?.matches ?? true);

    if (this.conComercial()) {
      this.mediaDesktop?.addEventListener?.('change', this.alCambiarDesktop);
      if (this.esDesktop() && !this.reducido()) {
        this.programarCargaVideo();
      }
    }

    if (this.reducido()) return;

    document.addEventListener('visibilitychange', this.alCambiarVisibilidad);
    this.programarAvance(DURACION_FOTO_MS);
  }

  ngOnDestroy(): void {
    this.detenerTimer();
    this.pausarVideo();
    if (this.temporizadorCarga) clearTimeout(this.temporizadorCarga);
    this.temporizadorCarga = undefined;
    document.removeEventListener('visibilitychange', this.alCambiarVisibilidad);
    this.mediaDesktop?.removeEventListener?.('change', this.alCambiarDesktop);
  }

  /** Control discreto de sonido mientras se ve el comercial. */
  alternarSonido(): void {
    const video = this.videoRef()?.nativeElement;
    if (!video || !this.mostrandoVideo()) return;

    const activar = !this.sonidoActivo();
    this.sonidoActivo.set(activar);
    video.muted = !activar;

    if (activar) {
      const intento = video.play();
      intento?.catch(() => {
        // El navegador no permitió audio: se queda silenciado y lo indica.
        video.muted = true;
        this.sonidoActivo.set(false);
      });
    }
  }

  alVideoListo(): void {
    if (this.videoFallo()) return;
    this.videoListo.set(true);
  }

  alTerminarVideo(): void {
    if (!this.mostrandoVideo()) return;
    this.saltarSonido();
    this.mostrarIndice((this.indiceNormalizado() + 1) % this.ciclo().length);
  }

  alErrorVideo(): void {
    const eraVideo = this.mostrandoVideo();
    this.videoFallo.set(true);
    this.videoListo.set(false);
    this.sonidoActivo.set(false);

    if (eraVideo) {
      this.detenerTimer();
      this.pausarVideo();
      // Sin el video, el índice 1 del ciclo es la foto siguiente.
      this.mostrarIndice(Math.min(1, this.ciclo().length - 1));
    }
  }

  private readonly alCambiarVisibilidad = () => {
    if (document.visibilityState === 'hidden') {
      this.detenerTimer();
      this.pausarVideo();
    } else if (!this.reducido()) {
      if (this.mostrandoVideo() && this.videoListo()) {
        this.reproducirVideo();
      } else {
        this.programarAvance(DURACION_FOTO_MS);
      }
    }
  };

  private readonly alCambiarDesktop = (evento: MediaQueryListEvent) => {
    const estabaEnVideo = this.mostrandoVideo();
    this.esDesktop.set(evento.matches);

    if (!evento.matches) {
      this.pausarVideo();
      this.saltarSonido();
      if (estabaEnVideo && !this.reducido()) {
        this.mostrarIndice(Math.min(1, this.ciclo().length - 1));
      } else if (!this.reducido()) {
        this.programarAvance(DURACION_FOTO_MS);
      }
      return;
    }

    if (!this.reducido() && !this.cargarVideo()) {
      this.programarCargaVideo();
    }
  };

  private programarCargaVideo(): void {
    if (this.cargarVideo() || this.videoFallo() || this.temporizadorCarga) return;
    // La fuente del video se pide después de que fotos y formulario pinten.
    this.temporizadorCarga = setTimeout(() => {
      this.temporizadorCarga = undefined;
      if (!this.videoFallo()) this.cargarVideo.set(true);
    }, RETARDO_CARGA_VIDEO_MS);
  }

  private avanzar(): void {
    const ciclo = this.ciclo();
    const total = ciclo.length;
    let siguiente = (this.indiceNormalizado() + 1) % total;

    // Si el comercial todavía no está listo, se salta sin congelar la rotación.
    if (ciclo[siguiente]?.tipo === 'video' && !this.videoListo()) {
      siguiente = (siguiente + 1) % total;
    }

    this.mostrarIndice(siguiente);
  }

  private mostrarIndice(indice: number): void {
    this.detenerTimer();
    this.saltarSonido();
    this.indice.set(indice);

    if (this.escenaActual().tipo === 'video') {
      this.reproducirVideo();
    } else {
      this.pausarVideo();
      this.programarAvance(DURACION_FOTO_MS);
    }
  }

  private reproducirVideo(): void {
    const video = this.videoRef()?.nativeElement;
    if (!video || !this.videoListo()) {
      this.saltarVideo();
      return;
    }

    this.detenerTimer();
    video.currentTime = 0;
    video.muted = !this.sonidoActivo();

    const intento = video.play();
    intento?.catch(() => {
      if (this.sonidoActivo()) {
        this.sonidoActivo.set(false);
        video.muted = true;
        const reintento = video.play();
        reintento?.catch(() => this.saltarVideoSiSigueEnVideo());
      } else {
        this.saltarVideoSiSigueEnVideo();
      }
    });
  }

  private saltarVideoSiSigueEnVideo(): void {
    if (!this.mostrandoVideo()) return;
    this.saltarSonido();
    this.mostrarIndice((this.indiceNormalizado() + 1) % this.ciclo().length);
  }

  private saltarVideo(): void {
    this.saltarSonido();
    this.mostrarIndice((this.indiceNormalizado() + 1) % this.ciclo().length);
  }

  private programarAvance(ms: number): void {
    this.detenerTimer();
    if (this.reducido()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (this.ciclo().length <= 1) return;

    this.temporizador = setTimeout(() => this.avanzar(), ms);
  }

  private detenerTimer(): void {
    if (this.temporizador) {
      clearTimeout(this.temporizador);
      this.temporizador = undefined;
    }
  }

  private pausarVideo(): void {
    const video = this.videoRef()?.nativeElement;
    if (video && !video.paused) video.pause();
  }

  private saltarSonido(): void {
    this.sonidoActivo.set(false);
    const video = this.videoRef()?.nativeElement;
    if (video) video.muted = true;
  }

  private prefiereMovimientoReducido(): boolean {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  private consultaDesktop(): MediaQueryList | undefined {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    return window.matchMedia('(min-width: 820px)');
  }
}
