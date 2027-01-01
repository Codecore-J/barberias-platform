import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule, CurrencyPipe, DatePipe } from '@angular/common';
import { Router } from '@angular/router';
import { ServiciosService, Servicio } from '../../core/services/servicios.service';
import {
  ReservasService,
  DisponibilidadSlot,
  EstimacionCola,
  BloqueoDisponibilidad,
} from '../../core/services/reservas.service';
import {
  CatalogoHibridoService,
  CategoriaDelCatalogo,
  ServicioDeCatalogo,
} from '../../core/services/catalogo-hibrido.service';
import { TenantService, type BarberiaResumen } from '../../core/services/tenant.service';
import { FormsModule } from '@angular/forms';

/** Servicio elegido, ya sea del catálogo híbrido o del heredado. */
interface ServicioElegido {
  id: string;
  nombre: string;
  precio: number;
  duracionMinutos: number;
}

/** Servicio del barbero con la categoría de la que cuelga, para mostrarla. */
interface ServicioDeBarbero extends ServicioDeCatalogo {
  categoriaNombre?: string;
}

/** Los servicios de la sede agrupados por el barbero que los realiza. */
interface GrupoDeBarbero {
  barberoId: string;
  barberoNombre: string;
  servicios: ServicioDeBarbero[];
}

/** Resumen que se muestra cuando la reserva ya quedó registrada. */
interface CitaConfirmada {
  fecha: string;
  hora: string;
  barberia: string;
  barbero: string | null;
  servicios: ServicioElegido[];
  total: number;
  duracion: number;
  enCola?: boolean;
}

/**
 * Asistente de reservas del CLIENTE.
 *
 * V3 fase 4 · el paso 1 navega en el orden que impone el catálogo híbrido:
 * **categoría → barbero → servicios de ese barbero**. La reserva se envía con
 * `serviciosBarberoIds` y `barberoId`, y el backend calcula el precio y la
 * duración sumando lo que el barbero publicó (el cliente no los decide).
 *
 * Si la sede todavía no publicó servicios propios, el paso 1 cae al catálogo
 * heredado de siempre y la reserva viaja con `serviciosIds`: el asistente no
 * deja de funcionar por una migración a medias.
 */
@Component({
  selector: 'app-reserva-wizard',
  standalone: true,
  imports: [CommonModule, CurrencyPipe, DatePipe, FormsModule],
  template: `
    <div class="w-full max-w-5xl mx-auto space-y-6 bg-ambient-mesh">

      <!-- Stepper Header -->
      @if (!citaConfirmada()) {
      <div class="card rounded-2xl p-4 sm:p-6 border border-amber-500/30">
        <div class="flex items-center justify-between max-w-3xl mx-auto relative">
          <!-- Línea conectora -->
          <div class="absolute top-1/2 left-0 right-0 h-1 bg-zinc-800 -translate-y-1/2 z-0 rounded-full">
            <div class="h-full bg-amber-500 transition-all duration-500 rounded-full shadow-[0_0_10px_rgba(212,175,55,0.5)]"
                 [style.width]="((currentStep() - 1) / 2) * 100 + '%'"></div>
          </div>

          <!-- Steps -->
          @for (step of steps; track step.num) {
            <div class="relative z-10 flex flex-col items-center gap-2 transition-all duration-300"
                 [class.scale-110]="currentStep() === step.num"
                 [class.opacity-50]="currentStep() < step.num">
              <div class="w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm transition-colors duration-300 shadow-lg"
                   [class.bg-amber-500]="currentStep() >= step.num"
                   [class.text-zinc-950]="currentStep() >= step.num"
                   [class.bg-zinc-800]="currentStep() < step.num"
                   [class.text-zinc-400]="currentStep() < step.num"
                   [class.shadow-[0_0_20px_rgba(212,175,55,0.4)]]="currentStep() === step.num">
                @if (currentStep() > step.num) {
                  <i class="pi pi-check"></i>
                } @else {
                  {{ step.num }}
                }
              </div>
              <span class="text-xs font-bold uppercase tracking-wider hidden sm:block"
                    [class.text-amber-400]="currentStep() === step.num"
                    [class.text-zinc-400]="currentStep() !== step.num">
                {{ step.title }}
              </span>
            </div>
          }
        </div>
        <p class="sm:hidden mt-3 text-center text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
          Paso {{ currentStep() }} de {{ steps.length }} · <span class="text-amber-300">{{ steps[currentStep() - 1].title }}</span>
        </p>
      </div>
      }

      @if (citaConfirmada()) {
        <!-- Confirmación: la reserva ya quedó registrada -->
        <div class="card max-w-xl mx-auto rounded-3xl p-6 sm:p-8 border border-amber-500/50 shadow-[0_20px_50px_rgba(212,175,55,0.15)] relative overflow-hidden">
          <div class="absolute -top-20 -right-20 w-48 h-48 bg-amber-500/20 rounded-full blur-3xl"></div>
          @if (citaConfirmada(); as cita) {
            <div class="relative z-10 text-center space-y-5">
              <div class="w-16 h-16 mx-auto rounded-full bg-amber-500/15 border border-amber-500/40 flex items-center justify-center text-amber-300 text-3xl">
                <i class="pi pi-check-circle" aria-hidden="true"></i>
              </div>
              <div class="space-y-1.5">
                <p class="text-[11px] font-bold uppercase tracking-widest text-amber-400">Reserva registrada</p>
                <h3 class="text-2xl sm:text-3xl font-display font-bold text-white">
                  {{ cita.enCola ? '¡Estás en cola!' : '¡Tu cita está agendada!' }}
                </h3>
                <p class="text-sm text-zinc-300">
                  @if (cita.enCola) {
                    Tu puesto quedó apartado en {{ cita.barberia }}. Te avisaremos si cambia tu hora.
                  } @else {
                    Te esperamos en {{ cita.barberia }}. La sede confirmará tu cita.
                  }
                </p>
              </div>

              <div class="text-left rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-4">
                <div class="flex items-start gap-3">
                  <i class="pi pi-calendar text-amber-400 mt-0.5"></i>
                  <div>
                    <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400">Fecha y hora</p>
                    @if (cita.enCola) {
                      <p class="text-sm font-bold text-white">En cola · hora estimada {{ cita.hora }}</p>
                    } @else {
                      <p class="text-sm font-bold text-white">{{ cita.fecha }} · {{ cita.hora }} h</p>
                    }
                  </div>
                </div>
                <div class="flex items-start gap-3">
                  <i class="pi pi-shop text-amber-400 mt-0.5"></i>
                  <div>
                    <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400">Barbería</p>
                    <p class="text-sm font-bold text-white">{{ cita.barberia }}</p>
                  </div>
                </div>
                @if (cita.barbero) {
                  <div class="flex items-start gap-3">
                    <i class="pi pi-user text-amber-400 mt-0.5"></i>
                    <div>
                      <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400">Barbero</p>
                      <p class="text-sm font-bold text-white">{{ cita.barbero }}</p>
                    </div>
                  </div>
                }
                <div class="border-t border-zinc-800 pt-3 space-y-2">
                  <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400">Servicios</p>
                  @for (s of cita.servicios; track s.id) {
                    <div class="flex justify-between items-start gap-3 text-sm">
                      <span class="text-zinc-100">{{ s.nombre }} <span class="text-zinc-400 text-xs">· {{ s.duracionMinutos }} min</span></span>
                      <span class="text-amber-300 font-bold whitespace-nowrap">{{ s.precio | currency:'USD':'symbol':'1.0-2' }}</span>
                    </div>
                  }
                  <div class="flex justify-between items-center border-t border-zinc-800 pt-3">
                    <span class="text-xs font-bold uppercase tracking-widest text-zinc-300">Total</span>
                    <span class="text-xl font-bold text-white">{{ cita.total | currency:'USD':'symbol':'1.0-2' }}</span>
                  </div>
                </div>
              </div>

              <div class="flex flex-col sm:flex-row gap-3 pt-1">
                <button type="button" (click)="irAMisReservas()"
                        class="flex-1 px-5 py-3 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-[0_0_20px_rgba(212,175,55,0.3)] hover:brightness-110 transition-all flex items-center justify-center gap-2">
                  <i class="pi pi-calendar"></i>
                  <span>Ver mis citas</span>
                </button>
                <button type="button" (click)="irAlInicio()"
                        class="flex-1 px-5 py-3 rounded-xl font-bold text-sm text-zinc-200 card card-hover border border-white/10 hover:border-amber-500/40 hover:text-amber-300 transition-colors flex items-center justify-center gap-2">
                  <i class="pi pi-home"></i>
                  <span>Volver al inicio</span>
                </button>
              </div>
            </div>
          }
        </div>
      } @else {

      <!-- Contenedor Principal con Transición -->
      <div class="relative rounded-3xl min-h-[50vh]">

        <!-- PASO 1: Categoría → Barbero → Servicios -->
        <div [hidden]="currentStep() !== 1" class="w-full">

          <div class="card card-solida rounded-3xl p-6 sm:p-8 border border-amber-500/20 space-y-6">
            <div class="page-header-velo">
              <h3 class="text-2xl font-bold text-white mb-1">
                Reserva tu cita
              </h3>
              <p class="text-sm text-zinc-400">
                Sigue este orden: sede o barbería, barbero, servicio o combo.
              </p>
            </div>

            <!-- 1 · Sede o barbería -->
            <div class="space-y-3" data-testid="paso-sede">
              <p class="text-[11px] font-bold uppercase tracking-widest text-amber-400">1 · Sede o barbería</p>
              @if (sedesDisponibles().length > 1) {
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  @for (sede of sedesDisponibles(); track sede.id) {
                    <button type="button" (click)="elegirSede(sede.id)"
                            [disabled]="cambiandoSede()"
                            class="flex items-center gap-3 px-4 py-3 rounded-2xl border text-left transition-all disabled:opacity-60"
                            [class.border-amber-500]="tenantService.barberiaActivaId() === sede.id"
                            [class.bg-amber-500/10]="tenantService.barberiaActivaId() === sede.id"
                            [class.border-zinc-700]="tenantService.barberiaActivaId() !== sede.id"
                            [class.bg-zinc-900/50]="tenantService.barberiaActivaId() !== sede.id">
                      <i class="pi pi-shop text-amber-400" aria-hidden="true"></i>
                      <span class="min-w-0 flex-1 text-sm font-bold text-white truncate">{{ sede.nombre }}</span>
                      @if (tenantService.barberiaActivaId() === sede.id) {
                        <i class="pi pi-check-circle text-amber-400" aria-hidden="true"></i>
                      }
                    </button>
                  }
                </div>
              } @else {
                <div class="rounded-2xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 flex items-center gap-2 text-sm font-bold text-white">
                  <i class="pi pi-shop text-amber-400" aria-hidden="true"></i>
                  <span>{{ tenantService.nombreBarberiaActiva() }}</span>
                </div>
              }
            </div>

            <!-- Cargando catálogo híbrido -->
            @if (catalogoService.cargandoCatalogo() && !modoHibrido()) {
              <div class="card rounded-3xl border border-white/10 p-8 text-center space-y-3" role="status" aria-live="polite">
                <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
                  <i class="pi pi-spin pi-spinner text-lg" aria-hidden="true"></i>
                </div>
                <p class="text-sm font-semibold text-zinc-100">Cargando el catálogo</p>
                <p class="text-xs text-zinc-400">Buscando las categorías y servicios de la sede.</p>
              </div>
            }

            <!-- Error del catálogo (403 de otra sede, 409 D40, red) -->
            @if (catalogoService.errorCatalogo() && !modoHibrido()) {
              <div class="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-2xl p-4 flex items-start gap-2" role="alert">
                <i class="pi pi-exclamation-triangle mt-0.5"></i>
                <span class="flex-1">{{ catalogoService.errorCatalogo() }}</span>
              </div>
            }

            <!-- Selector de tipo: Servicios individuales o Combos.
                 En el catálogo híbrido aparece tras elegir barbero (paso 3). -->
            @if (!modoHibrido() || barberoSeleccionadoId()) {
              <div class="flex items-center gap-2 mb-4" role="tablist" aria-label="Tipo de servicio">
                <button type="button" role="tab" (click)="filtroTipo.set('servicios')"
                        [attr.aria-selected]="filtroTipo() === 'servicios'"
                        class="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all"
                        [ngClass]="filtroTipo() === 'servicios' ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30' : 'text-zinc-400 hover:text-zinc-200 border border-transparent'">
                  Servicios
                </button>
                <button type="button" role="tab" (click)="filtroTipo.set('combos')"
                        [attr.aria-selected]="filtroTipo() === 'combos'"
                        class="px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all"
                        [ngClass]="filtroTipo() === 'combos' ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30' : 'text-zinc-400 hover:text-zinc-200 border border-transparent'">
                  Combos
                </button>
              </div>
            }

            @if (modoHibrido() && filtroTipo() === 'servicios') {
              <!-- 2 · Barbero -->
              <div class="space-y-3" data-testid="paso-barbero">
                <p class="text-[11px] font-bold uppercase tracking-widest text-amber-400">2 · Barbero</p>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  @for (grupo of barberos(); track grupo.barberoId) {
                    <button type="button" (click)="elegirBarbero(grupo.barberoId)"
                            class="flex items-center gap-3 px-4 py-3 rounded-2xl border text-left transition-all"
                            [class.border-amber-500]="barberoSeleccionadoId() === grupo.barberoId"
                            [class.bg-amber-500/10]="barberoSeleccionadoId() === grupo.barberoId"
                            [class.border-zinc-700]="barberoSeleccionadoId() !== grupo.barberoId"
                            [class.bg-zinc-900/50]="barberoSeleccionadoId() !== grupo.barberoId">
                      <span class="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400/25 to-amber-600/25 border border-amber-500/30 flex items-center justify-center text-amber-300 text-xs font-bold shrink-0">
                        {{ inicial(grupo.barberoNombre) }}
                      </span>
                      <span class="min-w-0 flex-1">
                        <span class="block text-sm font-bold text-white truncate">{{ grupo.barberoNombre }}</span>
                        <span class="block text-[11px] text-zinc-400">
                          {{ grupo.servicios.length }} servicio{{ grupo.servicios.length === 1 ? '' : 's' }}
                        </span>
                      </span>
                      @if (barberoSeleccionadoId() === grupo.barberoId) {
                        <i class="pi pi-check-circle text-amber-400" aria-hidden="true"></i>
                      }
                    </button>
                  }
                </div>
                @if (barberos().length === 0) {
                  <p class="rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-zinc-300">
                    Esta barbería todavía no tiene barberos con servicios publicados.
                  </p>
                }
              </div>

              @if (grupoSeleccionado(); as grupo) {
                <!-- 3 · Servicios del barbero (y combos en la pestaña Combos) -->
                <div class="space-y-3" data-testid="paso-servicio">
                  <p class="text-[11px] font-bold uppercase tracking-widest text-amber-400">
                    3 · Servicios de {{ grupo.barberoNombre }}
                  </p>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    @for (servicio of grupo.servicios; track servicio.id) {
                      <div (click)="toggleServicioHibrido(servicio.id)"
                           class="card card-hover p-5 rounded-2xl cursor-pointer border transition-all duration-300 flex items-center gap-4 group hover:scale-[1.02]"
                           [class.border-amber-500]="estaElegidoHibrido(servicio.id)"
                           [class.bg-amber-500/10]="estaElegidoHibrido(servicio.id)"
                           [class.border-zinc-700]="!estaElegidoHibrido(servicio.id)">
                        <div class="w-6 h-6 rounded-full border-2 flex items-center justify-center transition-colors"
                             [class.border-amber-500]="estaElegidoHibrido(servicio.id)"
                             [class.bg-amber-500]="estaElegidoHibrido(servicio.id)"
                             [class.border-zinc-500]="!estaElegidoHibrido(servicio.id)">
                          <i class="pi pi-check text-xs text-zinc-950"
                             [class.opacity-100]="estaElegidoHibrido(servicio.id)"
                             [class.opacity-0]="!estaElegidoHibrido(servicio.id)"></i>
                        </div>
                        @if (servicio.imagenUrl) {
                          <img [src]="servicio.imagenUrl" [alt]="servicio.nombre" class="w-10 h-10 rounded-xl object-cover border border-zinc-700 shrink-0" />
                        } @else {
                          <div class="w-10 h-10 rounded-xl bg-zinc-800 border border-zinc-700 flex items-center justify-center text-amber-400 shrink-0">
                            <i class="pi pi-sparkles"></i>
                          </div>
                        }
                        <div class="flex-grow min-w-0">
                          <h4 class="font-bold text-white group-hover:text-amber-300 transition-colors truncate">{{ servicio.nombre }}</h4>
                          <p class="text-xs text-zinc-400">
                            {{ servicio.duracionMinutos }} min
                            @if (servicio.categoriaNombre) {
                              <span class="text-zinc-500">· {{ servicio.categoriaNombre }}</span>
                            }
                          </p>
                        </div>
                        <div class="font-bold text-amber-400 shrink-0">
                          {{ servicio.precio | currency:'USD':'symbol':'1.0-2' }}
                        </div>
                      </div>
                    }
                  </div>
                </div>
              } @else {
                <p class="rounded-2xl border border-white/10 bg-zinc-900/90 px-4 py-6 text-zinc-100 text-sm italic text-center">
                  Elige un barbero para ver sus servicios y combos.
                </p>
              }
            } @else if (serviciosService.isLoading()) {
              <div class="card rounded-3xl border border-white/10 p-8 text-center space-y-3" role="status" aria-live="polite">
                <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
                  <i class="pi pi-spin pi-spinner text-lg" aria-hidden="true"></i>
                </div>
                <p class="text-sm font-semibold text-zinc-100">Cargando servicios</p>
                <p class="text-xs text-zinc-400">Trayendo el catálogo disponible de la sede.</p>
              </div>
            } @else {
              <!-- Catálogo heredado (servicios individuales) o lista de combos -->
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                @for (servicio of serviciosHeredadosFiltrados(); track servicio.id) {
                  <div (click)="servicio.esCombo ? toggleCombo(servicio) : toggleServicio(servicio)"
                       class="card p-5 rounded-2xl border transition-all duration-300 transform-style-3d flex items-center gap-4 group"
                       [class.cursor-pointer]="true"
                       [class.card-hover]="true"
                       [class.border-amber-500]="isSelected(servicio.id)"
                       [class.bg-amber-500/10]="isSelected(servicio.id)"
                       [class.border-zinc-700]="!isSelected(servicio.id)">

                    <div class="w-6 h-6 rounded-full border-2 flex items-center justify-center transition-colors"
                         [class.border-amber-500]="isSelected(servicio.id)"
                         [class.bg-amber-500]="isSelected(servicio.id)"
                         [class.border-zinc-500]="!isSelected(servicio.id)">
                      <i class="pi pi-check text-xs text-zinc-950" [class.opacity-100]="isSelected(servicio.id)" [class.opacity-0]="!isSelected(servicio.id)"></i>
                    </div>

                    @if (servicio.imagenUrl) {
                      <img [src]="servicio.imagenUrl" [alt]="servicio.nombre" class="w-10 h-10 rounded-xl object-cover border border-zinc-700 shrink-0" />
                    } @else {
                      <div class="w-10 h-10 rounded-xl bg-zinc-800 border border-zinc-700 flex items-center justify-center text-amber-400 shrink-0">
                        <i class="pi pi-sparkles"></i>
                      </div>
                    }
                    <div class="flex-grow min-w-0">
                      <h4 class="font-bold text-white group-hover:text-amber-300 transition-colors">{{ servicio.nombre }}</h4>
                      <p class="text-xs text-zinc-400">{{ servicio.duracionMinutos }} min</p>
                      @if (servicio.esCombo && servicio.serviciosIncluidos && servicio.serviciosIncluidos.length > 0) {
                        <ul class="mt-1.5 space-y-0.5">
                          @for (incluido of servicio.serviciosIncluidos; track incluido.id ?? incluido.nombre) {
                            <li class="text-[11px] text-zinc-300 truncate">
                              <i class="pi pi-check text-[9px] text-amber-400 mr-1"></i>{{ incluido.nombre }} <span class="text-zinc-500">· {{ incluido.duracionMinutos }} min</span>
                            </li>
                          }
                        </ul>
                        <p class="text-[10px] text-amber-300/80 font-semibold mt-1">Total: {{ servicio.precio | currency:'USD':'symbol':'1.0-0' }}</p>
                      }
                    </div>

                    <div class="font-bold text-amber-400">
                      {{ servicio.precio | currency:'USD':'symbol':'1.0-0' }}
                    </div>
                  </div>
                }
              </div>

              @if (serviciosHeredadosFiltrados().length === 0) {
                <div class="rounded-2xl border border-dashed border-white/10 px-4 py-10 text-center space-y-2">
                  <i class="pi pi-briefcase text-2xl text-amber-400/80" aria-hidden="true"></i>
                  @if (filtroTipo() === 'combos') {
                    <p class="text-sm font-semibold text-zinc-100">Esta barbería aún no tiene combos</p>
                    <p class="text-xs text-zinc-400">Cuando la sede publique un combo, aparecerá aquí para reservar.</p>
                  } @else {
                    <p class="text-sm font-semibold text-zinc-100">Esta barbería aún no tiene servicios</p>
                    <p class="text-xs text-zinc-400">Cuando la sede publique su catálogo, aparecerá aquí para reservar.</p>
                  }
                </div>
              }
            }
          </div>
        </div>

        <!-- PASO 2: Fecha y Hora -->
        <div [hidden]="currentStep() !== 2" class="w-full">

          <div class="card card-solida rounded-3xl p-6 sm:p-8 border border-amber-500/20 space-y-6">
            <div class="page-header-velo">
              <h3 class="text-2xl font-bold text-white mb-1">¿Cómo quieres tu cita?</h3>
              <p class="text-sm text-zinc-400">
                Elige entre ponerte en cola con el turno disponible más rápido o reservar una hora específica.
              </p>
            </div>

            <!-- 4 · Pregunta: cola o hora específica -->
            <div class="space-y-3" data-testid="pregunta-modalidad">
              <p class="text-[11px] font-bold uppercase tracking-widest text-amber-400">4 · ¿Cola o hora específica?</p>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3" role="tablist" aria-label="Modalidad de horario">
                <button type="button" role="tab" (click)="elegirModoCola()"
                        [attr.aria-selected]="modalidadElegida() === 'COLA'"
                        class="px-4 py-3 rounded-xl text-sm font-bold border transition-colors flex flex-col items-center justify-center gap-1"
                        [class.border-amber-500]="modalidadElegida() === 'COLA'"
                        [class.bg-amber-500/15]="modalidadElegida() === 'COLA'"
                        [class.text-amber-300]="modalidadElegida() === 'COLA'"
                        [class.border-zinc-700]="modalidadElegida() !== 'COLA'"
                        [class.bg-zinc-900/60]="modalidadElegida() !== 'COLA'"
                        [class.text-zinc-200]="modalidadElegida() !== 'COLA'">
                  <span class="flex items-center gap-2"><i class="pi pi-users" aria-hidden="true"></i> En cola (lo antes posible)</span>
                  <span class="text-[11px] font-normal text-zinc-400">Te asignamos la hora más rápida disponible</span>
                </button>
                <button type="button" role="tab" (click)="elegirHoraExacta()"
                        [attr.aria-selected]="modalidadElegida() === 'HORA'"
                        class="px-4 py-3 rounded-xl text-sm font-bold border transition-colors flex flex-col items-center justify-center gap-1"
                        [class.border-amber-500]="modalidadElegida() === 'HORA'"
                        [class.bg-amber-500/15]="modalidadElegida() === 'HORA'"
                        [class.text-amber-300]="modalidadElegida() === 'HORA'"
                        [class.border-zinc-700]="modalidadElegida() !== 'HORA'"
                        [class.bg-zinc-900/60]="modalidadElegida() !== 'HORA'"
                        [class.text-zinc-200]="modalidadElegida() !== 'HORA'">
                  <span class="flex items-center gap-2"><i class="pi pi-clock" aria-hidden="true"></i> Elegir una hora específica</span>
                  <span class="text-[11px] font-normal text-zinc-400">Tú eliges entre las horas disponibles</span>
                </button>
              </div>
            </div>

            @if (modalidadElegida()) {
            <div class="grid grid-cols-1 md:grid-cols-2 gap-8">
              <!-- Calendario Básico -->
              <div class="space-y-4">
                <label class="text-xs font-bold text-amber-400 uppercase tracking-widest">Día de la cita</label>
                <input type="date" [(ngModel)]="fechaSeleccionada" (change)="buscarDisponibilidad()"
                       [disabled]="modoCola()"
                       aria-label="Día de la cita"
                       class="w-full bg-zinc-900/80 border border-amber-500/30 rounded-xl p-4 text-white font-bold outline-none focus:border-amber-500 focus:shadow-[0_0_15px_rgba(212,175,55,0.3)] transition-all">
                @if (modoHibrido() && grupoSeleccionado(); as grupo) {
                  <p class="text-xs text-zinc-400">
                    Disponibilidad de <span class="text-zinc-200 font-semibold">{{ grupo.barberoNombre }}</span>
                  </p>
                }

                <!-- Resumen de lo elegido mientras se busca el horario -->
                <div class="rounded-2xl border border-white/10 bg-zinc-900/60 p-4 space-y-2.5">
                  <p class="text-[11px] font-bold uppercase tracking-widest text-zinc-400">Tu reserva</p>
                  <p class="text-sm font-bold text-white flex items-center gap-2">
                    <i class="pi pi-shop text-amber-400 text-xs"></i>{{ tenantService.nombreBarberiaActiva() }}
                  </p>
                  @if (modoHibrido() && grupoSeleccionado(); as grupo) {
                    <p class="text-xs text-zinc-300 flex items-center gap-2">
                      <i class="pi pi-user text-amber-400 text-xs"></i>{{ grupo.barberoNombre }}
                    </p>
                  }
                  @for (s of serviciosElegidos(); track s.id) {
                    <p class="text-xs text-zinc-300 flex items-start justify-between gap-3">
                      <span>{{ s.nombre }} <span class="text-zinc-400">· {{ s.duracionMinutos }} min</span></span>
                      <span class="text-amber-300 font-bold whitespace-nowrap">{{ s.precio | currency:'USD':'symbol':'1.0-2' }}</span>
                    </p>
                  }
                  <div class="flex items-center justify-between border-t border-white/10 pt-2.5">
                    <span class="text-xs text-zinc-400">{{ duracionTotal() }} min en total</span>
                    <span class="text-base font-bold text-amber-300">{{ precioTotal() | currency:'USD':'symbol':'1.0-2' }}</span>
                  </div>
                </div>
              </div>

              <!-- Slots -->
              <div class="space-y-4">
                <label class="text-xs font-bold text-amber-400 uppercase tracking-widest">Horarios Disponibles</label>

                @if (modoCola()) {
                  <div class="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2" role="status">
                    <p class="text-sm font-bold text-amber-200">En cola (lo antes posible)</p>
                    <p class="text-xs text-zinc-300">
                      La cola es solo para hoy y con un barbero elegido. Tu puesto queda apartado en la agenda.
                    </p>
                    @if (estimandoCola()) {
                      <p class="text-xs text-zinc-200">Calculando tu hora estimada…</p>
                    } @else if (estimacionCola(); as est) {
                      @if (est.disponible) {
                        <p class="text-lg font-bold text-white">Tu servicio empieza aproximadamente a las {{ est.horaEstimada }}</p>
                        <p class="text-xs text-zinc-400">Puesto {{ est.posicion }} en la cola del barbero.</p>
                      } @else {
                        <p class="text-sm font-semibold text-rose-300">{{ est.motivo }}</p>
                      }
                    }
                  </div>
                } @else {
                @if (reservasService.isLoading()) {
                  <div class="rounded-2xl border border-white/5 bg-zinc-900/50 px-4 py-8 text-center space-y-2" role="status" aria-live="polite">
                    <i class="pi pi-spin pi-spinner text-2xl text-amber-400" aria-hidden="true"></i>
                    <p class="text-sm font-semibold text-zinc-100">Buscando horarios disponibles</p>
                    <p class="text-xs text-zinc-400">Consultando la agenda de la fecha elegida.</p>
                  </div>
                } @else {
                  <div class="grid grid-cols-3 gap-3">
                    @for (slot of slotsDisponibles(); track slot.inicio) {
                      <button (click)="slotSeleccionado.set(slot.inicio)"
                              class="py-3 rounded-xl text-sm font-bold border transition-colors"
                              [class.border-amber-500]="slotSeleccionado() === slot.inicio"
                              [class.bg-amber-500/20]="slotSeleccionado() === slot.inicio"
                              [class.text-amber-400]="slotSeleccionado() === slot.inicio"
                              [class.border-zinc-700]="slotSeleccionado() !== slot.inicio"
                              [class.bg-zinc-800/50]="slotSeleccionado() !== slot.inicio"
                              [class.text-zinc-300]="slotSeleccionado() !== slot.inicio">
                        {{ slot.inicio | date:'HH:mm' }}
                      </button>
                    }
                  </div>
                  @if (slotsDisponibles().length === 0 && fechaSeleccionada) {
                    <div class="rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center space-y-1.5">
                      <i class="pi pi-clock text-xl text-amber-400/80" aria-hidden="true"></i>
                      <p class="text-sm font-semibold text-zinc-100">Sin horarios para este día</p>
                      <p class="text-xs text-zinc-400">Prueba con otra fecha o elige otro barbero.</p>
                    </div>
                  }
                  @if (bloqueosDisponibles().length > 0) {
                    <div
                      class="rounded-2xl border border-white/10 bg-zinc-900/50 p-3 space-y-1.5"
                      data-testid="horas-no-disponibles"
                      role="status"
                    >
                      <p class="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                        Horas no disponibles y por qué
                      </p>
                      @for (bloqueo of bloqueosDisponibles(); track bloqueo.inicio + bloqueo.motivo) {
                        <p class="text-[11px] text-zinc-300 flex items-center justify-between gap-2">
                          <span class="font-semibold">
                            {{ bloqueo.inicio | date:'HH:mm' }}–{{ bloqueo.fin | date:'HH:mm' }}
                          </span>
                          <span class="text-zinc-400">{{ motivoBloqueo(bloqueo.motivo) }}</span>
                        </p>
                      }
                      <p class="text-[10px] text-zinc-500">
                        No se muestran las horas que ocuparía la cola ni las que ya tienen una cita.
                      </p>
                    </div>
                  }
                }
                }

                <!-- Opción de horario excepcional -->
                <div class="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
                  <div class="flex items-start gap-2">
                    <i class="pi pi-exclamation-circle text-amber-400 mt-0.5"></i>
                    <div>
                      <p class="text-sm font-bold text-amber-200">¿Ningún horario te sirve?</p>
                      <p class="text-xs text-zinc-300">Propón una hora fuera del horario normal. La sede debe aprobarla y tu cita queda pendiente hasta que responda.</p>
                    </div>
                  </div>
                  @if (!modoExcepcional()) {
                    <button type="button" (click)="modoExcepcional.set(true)"
                            class="px-4 py-2 rounded-xl text-xs font-bold text-amber-200 border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 transition-colors">
                      Proponer horario excepcional
                    </button>
                  } @else {
                    <div class="space-y-3">
                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div class="space-y-1">
                          <label class="text-[11px] font-bold uppercase tracking-wider text-amber-300">Día</label>
                          <input type="date" [(ngModel)]="fechaExcepcional" class="w-full bg-zinc-900/80 border border-amber-500/30 rounded-xl p-3 text-white text-sm outline-none focus:border-amber-500" />
                        </div>
                        <div class="space-y-1">
                          <label class="text-[11px] font-bold uppercase tracking-wider text-amber-300">Hora aproximada</label>
                          <input type="time" [(ngModel)]="horaExcepcional" class="w-full bg-zinc-900/80 border border-amber-500/30 rounded-xl p-3 text-white text-sm outline-none focus:border-amber-500" />
                        </div>
                      </div>
                      <div class="rounded-xl border border-amber-500/20 bg-zinc-950/40 p-3 text-xs text-zinc-300">
                        <span class="font-bold text-amber-300">Servicio:</span>
                        {{ serviciosElegidos().map((s) => s.nombre).join(', ') || 'Ninguno' }}
                        · {{ duracionTotal() }} min · US$ {{ precioTotal() }}
                      </div>
                      <div class="space-y-1">
                        <label class="text-[11px] font-bold uppercase tracking-wider text-amber-300">Motivo o nota (opcional)</label>
                        <textarea [(ngModel)]="notaExcepcional" rows="2" class="w-full bg-zinc-900/80 border border-amber-500/30 rounded-xl p-3 text-white text-sm outline-none focus:border-amber-500" placeholder="Ej.: solo puedo a esa hora"></textarea>
                      </div>
                      @if (reservasService.error()) {
                        <div class="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3" role="alert">{{ reservasService.error() }}</div>
                      }
                      <div class="flex gap-2">
                        <button type="button" (click)="modoExcepcional.set(false)" class="flex-1 py-2.5 rounded-xl text-sm font-semibold text-zinc-300 bg-white/5 hover:bg-white/10 transition-colors">Volver a horarios</button>
                        <button type="button" (click)="enviarPropuestaExcepcional()" [disabled]="enviandoExcepcional() || !fechaExcepcional() || !horaExcepcional() || serviciosElegidos().length === 0" class="flex-1 py-2.5 rounded-xl text-sm font-bold text-zinc-950 gold-gradient-bg hover:brightness-110 disabled:opacity-50 flex items-center justify-center gap-2">
                          @if (enviandoExcepcional()) { <i class="pi pi-spin pi-spinner"></i><span>Enviando…</span> } @else { <i class="pi pi-send"></i><span>Enviar solicitud</span> }
                        </button>
                      </div>
                    </div>
                  }
                </div>

                @if (solicitudExcepcionalEnviada()) {
                  <div class="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200" role="status">
                    <strong class="block">Solicitud enviada</strong>
                    La sede tiene 10 minutos para responder. Tu cita queda pendiente hasta que la apruebe.
                  </div>
                }
              </div>
            </div>
            }
          </div>
        </div>

        <!-- PASO 3: Confirmación -->
        <div [hidden]="currentStep() !== 3" class="w-full">

          <div class="card max-w-xl mx-auto rounded-3xl p-8 border border-amber-500/50 shadow-[0_20px_50px_rgba(212,175,55,0.15)] relative overflow-hidden">
            <div class="absolute -top-20 -right-20 w-48 h-48 bg-amber-500/20 rounded-full blur-3xl"></div>

            <h3 class="text-3xl font-display font-bold text-white text-center mb-8 relative z-10">Resumen de tu Cita</h3>

            <div class="space-y-6 relative z-10">
              <div class="flex items-center gap-4 bg-zinc-900/50 p-4 rounded-xl border border-zinc-800">
                <div class="w-12 h-12 rounded-full bg-amber-500/10 flex items-center justify-center text-amber-500 text-xl">
                  <i class="pi pi-calendar"></i>
                </div>
                <div>
                  <p class="text-xs text-zinc-400 uppercase font-bold">Fecha y Hora</p>
                  <p class="text-white font-bold">
                    @if (modoCola()) {
                      {{ fechaCita() || fechaHoyLarga() }} · En cola, hora estimada {{ estimacionCola()?.horaEstimada }}
                    } @else {
                      {{ fechaCita() }} a las {{ horaCita() }}
                    }
                  </p>
                </div>
              </div>

              <div class="flex items-center gap-4 bg-zinc-900/50 p-4 rounded-xl border border-zinc-800">
                <div class="w-12 h-12 rounded-full bg-amber-500/10 flex items-center justify-center text-amber-500 text-xl shrink-0">
                  <i class="pi pi-shop"></i>
                </div>
                <div class="min-w-0">
                  <p class="text-xs text-zinc-400 uppercase font-bold">Barbería</p>
                  <p class="text-white font-bold truncate">{{ tenantService.nombreBarberiaActiva() }}</p>
                </div>
              </div>

              @if (modoHibrido() && grupoSeleccionado(); as grupo) {
                <div class="flex items-center gap-4 bg-zinc-900/50 p-4 rounded-xl border border-zinc-800">
                  <div class="w-12 h-12 rounded-full bg-amber-500/10 flex items-center justify-center text-amber-500 text-xl">
                    <i class="pi pi-user"></i>
                  </div>
                  <div>
                    <p class="text-xs text-zinc-400 uppercase font-bold">Barbero</p>
                    <p class="text-white font-bold">{{ grupo.barberoNombre }}</p>
                  </div>
                </div>
              }

              <div class="bg-zinc-900/50 p-4 rounded-xl border border-zinc-800 space-y-3">
                <p class="text-xs text-zinc-400 uppercase font-bold border-b border-zinc-800 pb-2">Servicios Seleccionados</p>
                @for (s of serviciosElegidos(); track s.id) {
                  <div class="flex justify-between items-center text-sm">
                    <span class="text-zinc-200">{{ s.nombre }} <span class="text-zinc-400 text-xs">· {{ s.duracionMinutos }} min</span></span>
                    <span class="text-amber-400 font-bold">{{ s.precio | currency:'USD':'symbol':'1.0-2' }}</span>
                  </div>
                }
                <div class="flex justify-between items-center pt-3 border-t border-zinc-800 mt-3">
                  <span class="text-white font-bold uppercase tracking-widest text-xs">Total a Pagar</span>
                  <span class="text-2xl font-bold text-white drop-shadow-md">{{ precioTotal() | currency:'USD':'symbol':'1.0-2' }}</span>
                </div>
                <p class="text-[11px] text-zinc-400">
                  Duración estimada: {{ duracionTotal() }} min. El total lo confirma el servidor con el catálogo del barbero.
                </p>
              </div>

              @if (reservasService.error()) {
                <div class="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl p-3 text-center" role="alert">
                  {{ reservasService.error() }}
                </div>
              }
            </div>
          </div>
        </div>

      </div>
      }

      <!-- Controles inferiores: fijos para que sigan visibles sin scroll raro -->
      @if (!citaConfirmada()) {
      <div class="fixed inset-x-0 bottom-0 z-40 border-t border-amber-500/20 bg-[#0b0b0e]/95 backdrop-blur-md px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-10px_30px_rgba(0,0,0,0.45)]">
        <div class="max-w-5xl mx-auto flex items-center justify-between gap-3">

          <button (click)="prevStep()" [disabled]="currentStep() === 1"
                  class="px-4 sm:px-6 py-3 rounded-xl font-bold text-sm text-zinc-300 card card-hover hover:bg-zinc-800 disabled:opacity-0 disabled:pointer-events-none transition-all flex items-center gap-2">
            <i class="pi pi-arrow-left"></i> Atrás
          </button>

          @if (currentStep() < 3) {
            <button (click)="nextStep()" [disabled]="!canProceed()"
                    class="px-5 sm:px-8 py-3 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-[0_0_20px_rgba(212,175,55,0.3)] hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400 disabled:shadow-none transition-all flex items-center gap-2">
              Siguiente <i class="pi pi-arrow-right"></i>
            </button>
          } @else {
            <button (click)="confirmarReserva()" [disabled]="reservasService.isLoading()"
                    class="px-5 sm:px-8 py-3 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-[0_0_30px_rgba(212,175,55,0.5)] hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center gap-2">
              @if (reservasService.isLoading()) {
                <i class="pi pi-spin pi-spinner"></i> Procesando...
              } @else {
                <i class="pi pi-check-circle text-lg"></i> Confirmar Reserva
              }
            </button>
          }
        </div>
      </div>
      <div class="h-24" aria-hidden="true"></div>
      }

    </div>
  `
})
export class ReservaWizardComponent implements OnInit {
  protected readonly serviciosService = inject(ServiciosService);
  protected readonly reservasService = inject(ReservasService);
  protected readonly catalogoService = inject(CatalogoHibridoService);
  protected readonly tenantService = inject(TenantService);
  private readonly router = inject(Router);

  steps = [
    { num: 1, title: 'Reserva' },
    { num: 2, title: 'Horario' },
    { num: 3, title: 'Confirmar' }
  ];

  currentStep = signal(1);

  // ── Paso 1 · catálogo híbrido ───────────────────────────────────────────
  readonly categoriaSeleccionadaId = signal<string | null>(null);
  readonly barberoSeleccionadoId = signal<string | null>(null);
  readonly seleccionHibrida = signal<Set<string>>(new Set());
  readonly cambiandoSede = signal(false);

  // ── Paso 1 · catálogo heredado (respaldo) ───────────────────────────────
  selectedServicioIds = signal<Set<string>>(new Set());
  readonly filtroTipo = signal<'servicios' | 'combos'>('servicios');
  readonly comboSeleccionadoId = signal<string | null>(null);

  // ── Paso 2 ──────────────────────────────────────────────────────────────
  fechaSeleccionada: string = this.hoyLocal();
  slotsDisponibles = signal<DisponibilidadSlot[]>([]);
  slotSeleccionado = signal<string | null>(null);

  // ── Plan «reserva en cola y hora exacta» ────────────────────────────────
  /** La pregunta «cola o hora» no tiene opción por defecto: el cliente elige. */
  readonly modalidadElegida = signal<'COLA' | 'HORA' | null>(null);
  readonly modoCola = computed(() => this.modalidadElegida() === 'COLA');
  readonly bloqueosDisponibles = signal<BloqueoDisponibilidad[]>([]);
  readonly estimandoCola = signal(false);
  readonly estimacionCola = signal<EstimacionCola | null>(null);

  // ── Horario excepcional ────────────────────────────────────────────────
  modoExcepcional = signal(false);
  fechaExcepcional = signal(this.hoyLocal());
  horaExcepcional = signal('10:00');
  notaExcepcional = signal('');
  enviandoExcepcional = signal(false);
  solicitudExcepcionalEnviada = signal(false);

  /** Resumen final tras confirmar la reserva. */
  readonly citaConfirmada = signal<CitaConfirmada | null>(null);

  readonly fechaCita = computed(() => {
    const iso = this.slotSeleccionado();
    if (!iso) return '';
    const fecha = new Date(iso);
    const texto = new Intl.DateTimeFormat('es-DO', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(fecha);
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  });

  readonly horaCita = computed(() => {
    const iso = this.slotSeleccionado();
    return iso ? this.aHoraLocal(new Date(iso)) : '';
  });

  readonly categorias = computed(() => this.catalogoService.catalogo());

  /** Con catálogo híbrido el paso 1 es sede → barbero → servicio o combo. */
  readonly modoHibrido = computed(() => this.categorias().length > 0);

  readonly sedesDisponibles = computed<BarberiaResumen[]>(() => {
    const lista = this.tenantService.barberiasVinculadas();
    if (lista.length > 0) return lista;
    const activa = this.tenantService.barberiaActiva();
    return activa ? [activa] : [];
  });

  /** Barberos de TODAS las categorías de la sede (la categoría ya no va primero). */
  readonly barberos = computed<GrupoDeBarbero[]>(() => {
    const porBarbero = new Map<string, GrupoDeBarbero>();
    for (const categoria of this.categorias()) {
      for (const servicio of categoria.servicios) {
        const id = servicio.barbero.id || servicio.barbero.nombre;
        const grupo = porBarbero.get(id) ?? {
          barberoId: id,
          barberoNombre: servicio.barbero.nombre,
          servicios: [],
        };
        grupo.servicios.push({ ...servicio, categoriaNombre: categoria.nombre });
        porBarbero.set(id, grupo);
      }
    }
    return Array.from(porBarbero.values());
  });

  readonly grupoSeleccionado = computed<GrupoDeBarbero | null>(() => {
    const barberoId = this.barberoSeleccionadoId();
    if (!barberoId) return null;
    return this.barberos().find((grupo) => grupo.barberoId === barberoId) ?? null;
  });

  readonly serviciosElegidos = computed<ServicioElegido[]>(() => {
    const comboId = this.comboSeleccionadoId();
    if (comboId) {
      const combo = this.serviciosService.servicios().find((s) => s.id === comboId);
      if (combo) {
        return [
          {
            id: combo.id,
            nombre: combo.nombre,
            precio: combo.precio,
            duracionMinutos: combo.duracionMinutos,
          },
        ];
      }
    }
    if (this.modoHibrido()) {
      const ids = this.seleccionHibrida();
      return this.categorias()
        .flatMap((categoria) => categoria.servicios)
        .filter((servicio) => ids.has(servicio.id))
        .map((servicio) => ({
          id: servicio.id,
          nombre: servicio.nombre,
          precio: servicio.precio,
          duracionMinutos: servicio.duracionMinutos,
        }));
    }

    return this.serviciosService
      .servicios()
      .filter((servicio) => this.selectedServicioIds().has(servicio.id))
      .map((servicio) => ({
        id: servicio.id,
        nombre: servicio.nombre,
        precio: servicio.precio,
        duracionMinutos: servicio.duracionMinutos,
      }));
  });

  readonly serviciosHeredadosFiltrados = computed(() =>
    this.serviciosService
      .servicios()
      .filter((s) => (this.filtroTipo() === 'combos' ? !!s.esCombo : !s.esCombo)),
  );

  readonly duracionTotal = computed(() =>
    this.serviciosElegidos().reduce((acc, servicio) => acc + servicio.duracionMinutos, 0),
  );

  readonly precioTotal = computed(() =>
    this.serviciosElegidos().reduce((acc, servicio) => acc + servicio.precio, 0),
  );

  ngOnInit(): void {
    // El híbrido manda; el heredado se pide igual para poder reservar en las
    // sedes que todavía no migraron su catálogo.
    this.serviciosService.cargarServicios(true).subscribe();
    this.catalogoService.cargarCatalogo().subscribe();
  }

  // ── Paso 1 · navegación por el catálogo híbrido ─────────────────────────

  /** Cambia la sede activa desde el propio asistente y recarga su catálogo. */
  elegirSede(id: string): void {
    if (this.cambiandoSede() || this.tenantService.barberiaActivaId() === id) return;
    this.cambiandoSede.set(true);
    this.tenantService.cambiarSedeActiva(id).subscribe({
      next: () => {
        this.barberoSeleccionadoId.set(null);
        this.seleccionHibrida.set(new Set());
        this.comboSeleccionadoId.set(null);
        this.selectedServicioIds.set(new Set());
        this.filtroTipo.set('servicios');
        this.reiniciarHorario();
        this.catalogoService.cargarCatalogo().subscribe();
        this.serviciosService.cargarServicios(true).subscribe();
        this.cambiandoSede.set(false);
      },
      error: () => this.cambiandoSede.set(false),
    });
  }

  private reiniciarHorario(): void {
    this.modalidadElegida.set(null);
    this.fechaSeleccionada = this.hoyLocal();
    this.slotsDisponibles.set([]);
    this.bloqueosDisponibles.set([]);
    this.slotSeleccionado.set(null);
    this.estimacionCola.set(null);
    this.estimandoCola.set(false);
    this.modoExcepcional.set(false);
    this.solicitudExcepcionalEnviada.set(false);
  }

  elegirBarbero(id: string): void {
    if (this.barberoSeleccionadoId() === id) return;
    this.barberoSeleccionadoId.set(id);
    // Los servicios de otro barbero no se pueden mezclar en una misma cita
    // híbrida: la reserva declara un único `barberoId`.
    this.seleccionHibrida.set(new Set());
    this.comboSeleccionadoId.set(null);
    this.reiniciarHorario();
  }

  toggleServicioHibrido(id: string): void {
    this.comboSeleccionadoId.set(null);
    const seleccion = new Set(this.seleccionHibrida());
    if (seleccion.has(id)) {
      seleccion.delete(id);
    } else {
      seleccion.add(id);
    }
    this.seleccionHibrida.set(seleccion);
  }

  estaElegidoHibrido(id: string): boolean {
    return this.seleccionHibrida().has(id);
  }

  gruposDeBarbero(categoria: CategoriaDelCatalogo): GrupoDeBarbero[] {
    const porBarbero = new Map<string, GrupoDeBarbero>();

    for (const servicio of categoria.servicios) {
      const id = servicio.barbero.id || servicio.barbero.nombre;
      const grupo = porBarbero.get(id) ?? {
        barberoId: id,
        barberoNombre: servicio.barbero.nombre,
        servicios: [],
      };
      grupo.servicios.push(servicio);
      porBarbero.set(id, grupo);
    }

    return Array.from(porBarbero.values());
  }

  inicial(nombre: string): string {
    return (nombre || 'B').charAt(0).toUpperCase();
  }

  // ── Paso 1 · catálogo heredado ──────────────────────────────────────────

  toggleServicio(servicio: Servicio) {
    // Seleccionar un servicio individual deselecciona cualquier combo previo.
    this.comboSeleccionadoId.set(null);
    const current = new Set(this.selectedServicioIds());
    if (current.has(servicio.id)) {
      current.delete(servicio.id);
    } else {
      current.add(servicio.id);
    }
    this.selectedServicioIds.set(current);
  }

  toggleCombo(servicio: Servicio): void {
    if (this.comboSeleccionadoId() === servicio.id) {
      this.comboSeleccionadoId.set(null);
    } else {
      this.comboSeleccionadoId.set(servicio.id);
      this.selectedServicioIds.set(new Set());
      this.seleccionHibrida.set(new Set());
    }
  }

  isSelected(id: string): boolean {
    if (this.comboSeleccionadoId() === id) return true;
    return this.selectedServicioIds().has(id);
  }

  // ── Paso 2 ──────────────────────────────────────────────────────────────

  elegirModoCola() {
    this.modalidadElegida.set('COLA');
    this.slotSeleccionado.set(null);
    this.slotsDisponibles.set([]);
    this.bloqueosDisponibles.set([]);
    this.modoExcepcional.set(false);
    this.fechaSeleccionada = this.hoyLocal();
    this.consultarEstimacionCola();
  }

  elegirHoraExacta() {
    this.modalidadElegida.set('HORA');
    this.estimacionCola.set(null);
    this.slotSeleccionado.set(null);
    this.buscarDisponibilidad();
  }

  consultarEstimacionCola() {
    const barberoId = this.modoHibrido() ? this.barberoSeleccionadoId() : null;
    const duracion = this.duracionTotal();
    if (!barberoId || !this.fechaSeleccionada || duracion === 0) {
      this.estimacionCola.set({
        disponible: false,
        motivo: 'Elige un barbero para entrar en cola.',
        horaEstimada: null,
        posicion: null,
        pausada: false,
      });
      return;
    }
    this.estimandoCola.set(true);
    this.reservasService
      .estimarCola(this.fechaSeleccionada, barberoId, duracion)
      .subscribe({
        next: (estimacion) => {
          this.estimacionCola.set(estimacion);
          this.estimandoCola.set(false);
        },
        error: () => this.estimandoCola.set(false),
      });
  }

  fechaHoyLarga(): string {
    const fecha = new Date(this.fechaSeleccionada + 'T12:00:00');
    const texto = new Intl.DateTimeFormat('es-DO', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(fecha);
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  }

  buscarDisponibilidad() {
    if (!this.fechaSeleccionada || this.duracionTotal() === 0) return;
    if (this.modalidadElegida() === 'COLA') {
      this.consultarEstimacionCola();
      return;
    }
    if (this.modalidadElegida() !== 'HORA') return;

    this.slotSeleccionado.set(null);
    // En el flujo híbrido los huecos son los del barbero elegido: mostrar los de
    // la sede entera llevaría al cliente a un 409 al confirmar.
    const barberoId = this.modoHibrido() ? (this.barberoSeleccionadoId() ?? undefined) : undefined;

    this.reservasService
      .obtenerDisponibilidadDetalle(this.fechaSeleccionada, this.duracionTotal(), barberoId)
      .subscribe((detalle) => {
        this.slotsDisponibles.set(detalle.slots ?? []);
        this.bloqueosDisponibles.set(detalle.bloqueados ?? []);
      });
  }

  motivoBloqueo(motivo: BloqueoDisponibilidad['motivo']): string {
    switch (motivo) {
      case 'COLA':
        return 'Ocupado por la cola';
      case 'RESERVA':
        return 'Cita de hora exacta';
      case 'BLOQUEO':
        return 'Bloqueo de agenda';
      case 'DESCANSO':
        return 'Descanso del barbero';
      default:
        return 'No disponible';
    }
  }

  enviarPropuestaExcepcional(): void {
    if (this.enviandoExcepcional() || !this.fechaExcepcional() || !this.horaExcepcional()) return;

    const [h, m] = this.horaExcepcional().split(':').map(Number);
    const finMin = h * 60 + m + this.duracionTotal();
    const horaFin = `${String(Math.floor(finMin / 60) % 24).padStart(2, '0')}:${String(finMin % 60).padStart(2, '0')}`;

    const base: any = {
      fecha: this.fechaExcepcional(),
      horaInicio: this.horaExcepcional(),
      horaFin,
      nota: this.notaExcepcional().trim() || undefined,
    };

    if (this.comboSeleccionadoId()) {
      base.comboId = this.comboSeleccionadoId();
    } else if (this.modoHibrido()) {
      base.serviciosBarberoIds = Array.from(this.seleccionHibrida());
      base.barberoId = this.barberoSeleccionadoId();
    } else {
      base.serviciosIds = Array.from(this.selectedServicioIds());
    }

    this.enviandoExcepcional.set(true);
    this.reservasService.proponerHorarioExcepcionalNuevo(base).subscribe({
      next: () => {
        this.enviandoExcepcional.set(false);
        this.solicitudExcepcionalEnviada.set(true);
      },
      error: () => {
        this.enviandoExcepcional.set(false);
      },
    });
  }

  // ── Navegación ──────────────────────────────────────────────────────────

  canProceed(): boolean {
    if (this.currentStep() === 1) {
      if (this.modoHibrido()) {
        if (!this.barberoSeleccionadoId()) return false;
        return this.seleccionHibrida().size > 0 || !!this.comboSeleccionadoId();
      }
      if (this.comboSeleccionadoId()) return true;
      return this.selectedServicioIds().size > 0;
    }
    if (this.currentStep() === 2) {
      if (this.modoExcepcional()) return !!this.fechaExcepcional() && !!this.horaExcepcional();
      const modalidad = this.modalidadElegida();
      if (!modalidad) return false;
      if (modalidad === 'COLA') return this.estimacionCola()?.disponible === true;
      return this.slotSeleccionado() !== null;
    }
    return true;
  }

  nextStep() {
    if (this.canProceed() && this.currentStep() < 3) {
      this.currentStep.update(s => s + 1);
    }
  }

  prevStep() {
    if (this.currentStep() > 1) {
      this.currentStep.update(s => s - 1);
    }
  }

  /**
   * El payload declara UN catálogo: `serviciosBarberoIds` + `barberoId` en el
   * híbrido, o `serviciosIds` en el heredado. El backend rechaza la mezcla con
   * 400 `CATALOGO_AMBIGUO` y calcula el precio y la duración por su cuenta.
   */
  confirmarReserva() {
    if (this.modoCola()) {
      const barberoId = this.modoHibrido() ? this.barberoSeleccionadoId() : null;
      const estimacion = this.estimacionCola();
      if (!barberoId || !estimacion?.disponible) return;
      const baseCola: any = {
        fecha: this.fechaSeleccionada,
        barberoId,
        precioTotalEsperado: this.precioTotal(),
      };
      if (this.comboSeleccionadoId()) baseCola.comboId = this.comboSeleccionadoId();
      else if (this.modoHibrido()) baseCola.serviciosBarberoIds = Array.from(this.seleccionHibrida());
      else baseCola.serviciosIds = Array.from(this.selectedServicioIds());

      this.reservasService.crearReservaEnCola(baseCola).subscribe({
        next: (reserva) => {
          this.citaConfirmada.set({
            fecha: this.fechaHoyLarga(),
            hora: reserva?.horaEstimada ?? estimacion.horaEstimada ?? '',
            barberia: this.tenantService.nombreBarberiaActiva() ?? '',
            barbero: this.grupoSeleccionado()?.barberoNombre ?? null,
            servicios: this.serviciosElegidos(),
            total: this.precioTotal(),
            duracion: this.duracionTotal(),
            enCola: true,
          });
          window.scrollTo({ top: 0, behavior: 'smooth' });
        },
        error: () => undefined,
      });
      return;
    }

    if (!this.slotSeleccionado()) return;

    // Find the slot to get the end time
    const slot = this.slotsDisponibles().find(s => s.inicio === this.slotSeleccionado());
    if (!slot) return;

    // La fecha y la hora se leen en hora LOCAL del navegador: el backend las
    // interpreta en la zona de la sede, igual que los huecos que muestra el paso 2.
    const fechaObj = new Date(this.slotSeleccionado()!);
    const fechaStr = this.aFechaLocal(fechaObj);
    const horaInicioStr = this.aHoraLocal(fechaObj);
    const horaFinStr = this.aHoraLocal(new Date(slot.fin));

    const base = {
      fecha: fechaStr,
      horaInicio: horaInicioStr,
      horaFin: horaFinStr,
      precioTotalEsperado: this.precioTotal(),
    };

    const dto = this.comboSeleccionadoId()
      ? {
          ...base,
          comboId: this.comboSeleccionadoId()!,
        }
      : this.modoHibrido()
        ? {
            ...base,
            serviciosBarberoIds: Array.from(this.seleccionHibrida()),
            barberoId: this.barberoSeleccionadoId(),
          }
        : {
            ...base,
            serviciosIds: Array.from(this.selectedServicioIds()),
          };

    this.reservasService.crearReserva(dto).subscribe({
      next: () => {
        this.citaConfirmada.set({
          fecha: this.fechaCita(),
          hora: this.horaCita(),
          barberia: this.tenantService.nombreBarberiaActiva() ?? '',
          barbero: this.modoHibrido() ? (this.grupoSeleccionado()?.barberoNombre ?? null) : null,
          servicios: this.serviciosElegidos(),
          total: this.precioTotal(),
          duracion: this.duracionTotal(),
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      },
      // El error ya queda en `reservasService.error()` y el paso 3 lo pinta:
      // 409 de hueco ocupado, 400 de servicio fuera de catálogo o 403 de sede.
      error: () => undefined,
    });
  }

  irAMisReservas(): void {
    void this.router.navigate(['/reservas/mis-reservas']);
  }

  irAlInicio(): void {
    void this.router.navigate(['/']);
  }

  private hoyLocal(): string {
    return this.aFechaLocal(new Date());
  }

  private aFechaLocal(fecha: Date): string {
    const anio = fecha.getFullYear();
    const mes = String(fecha.getMonth() + 1).padStart(2, '0');
    const dia = String(fecha.getDate()).padStart(2, '0');
    return `${anio}-${mes}-${dia}`;
  }

  private aHoraLocal(fecha: Date): string {
    const horas = String(fecha.getHours()).padStart(2, '0');
    const minutos = String(fecha.getMinutes()).padStart(2, '0');
    return `${horas}:${minutos}`;
  }
}
