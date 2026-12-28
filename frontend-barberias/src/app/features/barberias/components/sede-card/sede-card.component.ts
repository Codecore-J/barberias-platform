import { Component, Input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import type { BarberiaResumen } from '../../../../core/services/tenant.service';
import type { MiEstado } from '../../../../core/services/mi-estado.service';
import { qrDeInvitacion, urlDeInvitacion } from '../../../../core/utils/invitacion.util';

/**
 * H72 · la tarjeta de una sede, extraída para que la pinten las DOS pantallas
 * que listan sedes: `/barberias` (Tus Barberías, con el vínculo y sus acciones)
 * y el home del CLIENTE (su dashboard, con la lista que sirve
 * `GET /mi-estado/barberias`).
 *
 * Sin servicios inyectados a propósito: recibe la sede y el estado del vínculo
 * por `@Input` y deja las acciones al padre por proyección de contenido
 * (`<ng-content>`), así que la misma tarjeta sirve para el cliente (seleccionar,
 * entrar y desvincularse) y para el staff (elegir sede) sin saber de roles.
 */
@Component({
  selector: 'app-sede-card',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="marco-imperial">
    <div
      class="marco-imperial__inner card-hover relative overflow-hidden p-0"
      [class.border-amber-500/60]="esActiva"
    >
      <!-- Portada de la sede -->
      <div class="relative h-28 sm:h-32">
        <img src="img/barberia-hero.jpg" alt="" class="w-full h-full object-cover" />
        <div class="absolute inset-0 bg-gradient-to-t from-[#101014] via-black/35 to-transparent"></div>
        <div class="absolute left-5 sm:left-6 bottom-0 translate-y-1/2 w-14 h-14 rounded-2xl bg-[#f4efe6] border-2 border-amber-500/60 flex items-center justify-center shadow-lg overflow-hidden">
          @if (barberia.logoUrl) {
            <img [src]="barberia.logoUrl" [alt]="barberia.nombre" class="w-full h-full object-contain p-1.5" />
          } @else {
            <img src="img/brand/logo-512.png" alt="" class="w-full h-full object-contain p-1" />
          }
        </div>
        @if (esActiva) {
          <div class="absolute right-4 top-3 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-500/50 text-amber-200 text-[11px] font-bold flex items-center gap-1.5 backdrop-blur-sm">
            <span class="w-1.5 h-1.5 rounded-full bg-amber-300"></span>
            ACTIVA
          </div>
        }
      </div>

      <div class="p-5 sm:p-6 pt-10 space-y-5 relative z-10">
        <!-- Info -->
        <div class="space-y-2">
          <h3 class="text-xl sm:text-2xl font-display font-bold text-white">
            {{ barberia.nombre }}
          </h3>
          <p class="text-xs text-zinc-300 flex items-start gap-2">
            <i class="pi pi-map-marker text-amber-400 mt-0.5"></i><span>{{ barberia.ubicacion }}</span>
          </p>
          <p class="text-xs text-zinc-300 flex items-center gap-2">
            <i class="pi pi-phone text-amber-400"></i><span>{{ barberia.telefono }}</span>
          </p>
        </div>

        <!--
          El vínculo con esta sede. 'estado' llega cuando el padre lo ha
          consultado (H54) y trae el contador y la restricción; 'estadoVinculacion'
          en la propia sede lo sirve ya GET /mi-estado/barberias (H72), así que
          el dashboard del cliente puede anunciar el estado —ACTIVO o
          PENDIENTE_APROBACION— sin una petición extra por sede.
        -->
        @if (mostrarVinculo) {
          <div
            class="rounded-2xl border p-3.5 space-y-1.5"
            [class.border-rose-500/40]="estaRestringido"
            [class.bg-rose-500/10]="estaRestringido"
            [class.border-amber-500/30]="!estaRestringido && pendiente"
            [class.bg-amber-500/10]="!estaRestringido && pendiente"
            [class.border-zinc-700/60]="!estaRestringido && !pendiente"
            [class.bg-zinc-800/40]="!estaRestringido && !pendiente"
          >
            <div class="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider">
              <span class="text-zinc-400">Tu vínculo</span>
              <span
                [class.text-amber-300]="estadoVinculacion === 'ACTIVO'"
                [class.text-zinc-300]="estadoVinculacion === 'PENDIENTE_APROBACION'"
                [class.text-rose-400]="estadoVinculacion === 'DESVINCULADO'"
              >
                {{ estadoVinculacion }}
              </span>
            </div>

            @if (pendiente) {
              <p class="text-[11px] leading-snug text-amber-300">
                Esperando la aprobación de la plataforma: todavía no puedes reservar en esta sede.
              </p>
            }

            @if (estado) {
              <p class="text-xs text-zinc-300 flex items-center gap-2">
                <i
                  class="pi pi-exclamation-circle"
                  [class.text-rose-400]="estado.estaRestringido"
                  [class.text-amber-400]="!estado.estaRestringido"
                  [class.text-zinc-400]="estado.contadorNoPresentado === 0"
                ></i>
                Inasistencias: {{ estado.contadorNoPresentado }} de {{ estado.limiteInasistencias }}
              </p>
            }

            @if (estado?.mensaje) {
              <p
                class="text-[11px] leading-snug"
                [class.text-rose-300]="estado!.estaRestringido"
                [class.text-amber-300]="!estado!.estaRestringido"
              >
                {{ estado!.mensaje }}
              </p>
            }
          </div>
        }

        <!--
          La invitación es de ESTA sede.

          Vive dentro de la tarjeta, y no en un bloque global sobre la rejilla,
          porque antes el hub pintaba el código de la sede activa —o el de la
          PRIMERA de la lista cuando no había ninguna— encima de todas: parecía
          un QR de plataforma y se compartía el código de otra sede. El código y
          el enlace ya vienen en el propio objeto de la sede (GET /shops los
          entrega a quien administra), así que la tarjeta no pide nada extra.
        -->
        @if (verInvitacion && barberia.codigoAcceso && urlInvitacion) {
          <div class="w-full rounded-2xl border border-amber-500/25 bg-zinc-900/60 p-3.5 space-y-3">
            <span class="block whitespace-nowrap text-[10px] uppercase tracking-widest text-zinc-400 font-semibold">
              Código de acceso
            </span>
            <code
              class="block w-full px-3 py-2 rounded-lg bg-zinc-800 border border-zinc-700 text-amber-400 font-mono text-base tracking-wider text-center"
            >{{ barberia.codigoAcceso }}</code>
            <button
              (click)="copiar(barberia.codigoAcceso, 'codigo')"
              class="w-full px-3 py-2 rounded-lg text-[11px] font-semibold bg-amber-500 text-zinc-950 hover:bg-amber-400 transition-colors flex items-center justify-center gap-1.5"
            >
              <i class="pi pi-copy text-[10px]"></i>
              {{ copiado() === 'codigo' ? 'Copiado' : 'Copiar' }}
            </button>

            <span class="block whitespace-nowrap text-[10px] uppercase tracking-widest text-zinc-400 font-semibold">
              Enlace de invitación
            </span>
            <code
              class="block w-full min-w-0 rounded-lg bg-zinc-800 border border-zinc-700 px-3 py-2 text-[11px] font-mono text-zinc-300"
              style="overflow-wrap: anywhere; word-break: break-all;"
            >{{ urlInvitacion }}</code>
            <div class="flex justify-center">
              <div
                class="w-[72px] h-[72px] rounded-lg bg-[#f4efe6] border-2 border-amber-500/70 ring-1 ring-amber-500/25 p-1 shrink-0 shadow-[0_2px_10px_rgba(0,0,0,0.35)]"
              >
                <img
                  [src]="qrInvitacion ?? ''"
                  alt="Código QR para unirse a {{ barberia.nombre }}"
                  class="block w-full h-full"
                />
              </div>
            </div>
            <button
              (click)="copiar(urlInvitacion, 'enlace')"
              class="w-full px-3 py-2 rounded-lg text-[11px] font-semibold text-zinc-400 border border-zinc-700 bg-zinc-800/60 hover:text-amber-300 hover:border-amber-500/40 transition-colors flex items-center justify-center gap-1.5"
            >
              <i class="pi pi-copy text-[10px]"></i>
              {{ copiado() === 'enlace' ? 'Copiado' : 'Copiar enlace' }}
            </button>
          </div>
        }

        <!-- Acciones: las pone cada pantalla (seleccionar, entrar, desvincularse…) -->
        <div class="pt-1 space-y-3">
          <ng-content></ng-content>
        </div>
      </div>
    </div>
    </div>
  `,
})
export class SedeCardComponent {
  @Input({ required: true }) barberia!: BarberiaResumen;
  /** Estado de mi-estado (H54) si el padre lo consultó; si no, `null`. */
  @Input() estado: MiEstado | null = null;
  @Input() esActiva = false;
  /**
   * Muestra la puerta de entrada de ESTA sede (código + enlace + QR).
   *
   * Lo activa el hub de sedes para el staff que puede verla; el dashboard del
   * cliente la deja en `false`, porque la invitación se comparte, no se consume.
   */
  @Input() verInvitacion = false;

  /** Cuál de los dos botones acaba de copiar (`''` = ninguno). */
  readonly copiado = signal<'' | 'codigo' | 'enlace'>('');

  /** Sin vínculo de cliente que anunciar, el bloque no se pinta (staff). */
  get mostrarVinculo(): boolean {
    return !!this.estado || !!this.barberia.estadoVinculacion;
  }

  get estadoVinculacion(): string {
    return this.estado?.estadoVinculacion ?? this.barberia.estadoVinculacion ?? '';
  }

  get pendiente(): boolean {
    return this.estadoVinculacion === 'PENDIENTE_APROBACION';
  }

  get estaRestringido(): boolean {
    return !!this.estado?.estaRestringido;
  }

  /**
   * El enlace completo se compone con el origen REAL del navegador: el backend
   * no conoce el dominio desde el que se sirve la app, y un QR impreso debe
   * apuntar al host donde la sede opera.
   */
  get urlInvitacion(): string | null {
    const enlace = this.barberia.enlaceUnico;
    return enlace ? urlDeInvitacion(enlace, window.location.origin) : null;
  }

  /** El QR se dibuja en el navegador y viaja como `data:`; no se delega a nadie. */
  get qrInvitacion(): string | null {
    const url = this.urlInvitacion;
    return url ? qrDeInvitacion(url) : null;
  }

  copiar(valor: string | null, cual: 'codigo' | 'enlace'): void {
    if (!valor) return;

    void navigator.clipboard.writeText(valor).then(() => {
      this.copiado.set(cual);
      setTimeout(() => this.copiado.set(''), 2000);
    });
  }
}
