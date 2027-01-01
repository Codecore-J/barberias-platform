import { Component, DestroyRef, OnInit, computed, inject, resource, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { firstValueFrom } from 'rxjs';
import { mensajeDeError } from '../../core/utils/error-message';
import { fechaLocalISO } from '../../core/utils/fecha-local.util';
import { CommonModule, CurrencyPipe, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  ESTADOS_TERMINALES,
  type EstadoReserva,
  type FiltroEstado,
  type Turno,
} from '../../core/models/turno.model';
import { FormsModule } from '@angular/forms';
import { ReservasService, type ColaBarbero } from '../../core/services/reservas.service';
import { PersonalService, Personal } from '../../core/services/personal.service';
import { ServiciosService, type Servicio } from '../../core/services/servicios.service';
import {
  CatalogoHibridoService,
  type ServicioDeCatalogo,
} from '../../core/services/catalogo-hibrido.service';
import { TenantService } from '../../core/services/tenant.service';
import { AuthService } from '../../auth/auth.service';
import { VistaAdminService } from '../../core/services/vista-admin.service';
import { AvisosReservaService } from '../../core/services/avisos-reserva.service';
import { FichaClienteDrawerComponent } from '../clientes/components/ficha-cliente-drawer/ficha-cliente-drawer.component';
import { ModalShellComponent } from '../../shared/ui/modal-shell/modal-shell.component';
import { CobroModalComponent } from './components/cobro-modal/cobro-modal.component';
import { WalkInModalComponent } from './components/walk-in-modal/walk-in-modal.component';
import { ConfirmDialogService } from '../../shared/ui/confirm-dialog/confirm-dialog.service';
import { rolEfectivo, esCuentaDualAdminBarbero } from '../../core/utils/rol';
import { puedeAbrirFichaDeCliente } from './agenda-ficha';

@Component({
  selector: 'app-admin-agenda',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    CurrencyPipe,
    DatePipe,
    FichaClienteDrawerComponent,
    ModalShellComponent,
    CobroModalComponent,
    WalkInModalComponent,
    RouterLink,
  ],
  template: `
    <div class="min-h-screen py-2 sm:py-6 max-w-[1400px] mx-auto space-y-6 sm:space-y-8 bg-ambient-mesh transform-style-3d perspective-1200">
      
      <!-- Header y Filtros -->
      <div class="flex flex-col gap-6 mb-8 relative z-20">
        <div class="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-semibold uppercase tracking-wider mb-1">
              <i class="pi pi-calendar text-xs"></i>
              <span>Consola Diaria de Operaciones</span>
            </div>
            <h2 class="text-3xl font-display font-bold text-white">Consola de <span class="text-amber-400">Agenda</span></h2>
            <p class="text-sm text-zinc-400">Vista multi-columna de barberos para {{ tenantService.nombreBarberiaActiva() }}</p>
            @if (esAdminPlataforma()) {
              <p class="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400">
                <i class="pi pi-lock text-[11px]" aria-hidden="true"></i>
                <span>Modo lectura · administrador de plataforma</span>
              </p>
            }
          </div>
          
          <div class="flex flex-wrap items-center gap-3">
            @if (!esSoloBarbero() && puedeGestionarSede()) {
            <button
              type="button"
              (click)="mostrarModalWalkIn.set(true)"
              class="btn-icono rounded-xl px-4 py-2 text-xs font-bold text-zinc-950 gold-gradient-bg shadow-[0_4px_16px_rgba(212,175,55,0.25)] transition-all hover:brightness-110 sm:text-sm"
              aria-label="Registrar Walk-In"
              title="Registrar Walk-In"
            >
              <i class="pi pi-user-plus" aria-hidden="true"></i>
              <span class="btn-icono__texto">Walk-In</span>
            </button>
            }

            <!-- NAVEGACIÓN RÁPIDA DE FECHA -->
            <div class="flex items-center bg-zinc-900/90 border border-zinc-700/70 rounded-xl p-1 shadow-lg">
              <button type="button" (click)="cambiarDia(-1)" class="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-amber-400" title="Día anterior" aria-label="Día anterior">
                <i class="pi pi-chevron-left text-xs" aria-hidden="true"></i>
              </button>
              <button
                type="button"
                (click)="irAHoy()"
                class="btn-icono rounded-md px-2.5 py-1 text-xs font-semibold text-amber-400 transition-colors hover:bg-zinc-800"
                aria-label="Ir a hoy"
                title="Ir a hoy"
              >
                <i class="pi pi-calendar" aria-hidden="true"></i>
                <span class="btn-icono__texto">Hoy</span>
              </button>
              <button type="button" (click)="cambiarDia(1)" class="grid h-8 w-8 place-items-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-amber-400" title="Día siguiente" aria-label="Día siguiente">
                <i class="pi pi-chevron-right text-xs" aria-hidden="true"></i>
              </button>
              
              <div class="h-5 w-[1px] bg-zinc-700 mx-1"></div>
              
              <div class="flex items-center gap-2 px-2">
                <input type="date" [ngModel]="fechaFiltro()" (ngModelChange)="irAFecha($event)"
                       aria-label="Fecha de la agenda"
                       class="bg-transparent text-white font-medium text-xs outline-none border-none cursor-pointer">
              </div>
            </div>
          </div>
        </div>

        @if (!esSoloBarbero()) {
        <!-- BARRA DE MÉTRICAS RÁPIDAS DEL DÍA -->
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div class="card p-3.5 rounded-2xl border border-white/5 flex items-center justify-between">
            <div>
              <p class="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold">Total Turnos</p>
              <p class="text-xl font-bold text-white mt-0.5">{{ totalTurnosDia() }}</p>
            </div>
            <div class="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
              <i class="pi pi-calendar text-sm"></i>
            </div>
          </div>

          <div class="card p-3.5 rounded-2xl border border-white/5 flex items-center justify-between">
            <div>
              <p class="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold">Pendientes</p>
              <p class="text-xl font-bold text-white mt-0.5">{{ pendientesDia() }}</p>
            </div>
            <div class="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
              <i class="pi pi-clock text-sm"></i>
            </div>
          </div>

          <div class="card p-3.5 rounded-2xl border border-white/5 flex items-center justify-between">
            <div>
              <p class="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold">Completadas</p>
              <p class="text-xl font-bold text-white mt-0.5">{{ completadasDia() }}</p>
            </div>
            <div class="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
              <i class="pi pi-check-circle text-sm"></i>
            </div>
          </div>

          <div class="card p-3.5 rounded-2xl border border-white/5 flex items-center justify-between">
            <div>
              <p class="text-[11px] text-zinc-400 uppercase tracking-wider font-semibold">Estimado Hoy</p>
              <p class="text-xl font-bold text-white mt-0.5 tabular-nums">{{ ingresosEstimadosDia() | currency:'USD':'symbol':'1.0-0' }}</p>
            </div>
            <div class="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
              <i class="pi pi-dollar text-sm"></i>
            </div>
          </div>
        </div>
        }

        @if (!esSoloBarbero()) {
        <!-- FILTROS POR ESTADO -->
        <div class="card rounded-2xl border border-white/5 p-3 flex flex-wrap items-center gap-2 text-xs">
          <span class="text-zinc-400 font-medium mr-1">Filtrar:</span>
          @for (f of FILTROS_ESTADO; track f.valor) {
            <button (click)="filtroEstado.set(f.valor)"
                    class="px-3 py-1 rounded-lg font-medium transition-all whitespace-nowrap"
                    [ngClass]="filtroEstado() === f.valor
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60 border border-transparent'">
              {{ f.etiqueta }}
            </button>
          }
        </div>
        }
      </div>

      @if (mensajeAccion()) {
        <div class="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-sm flex items-center gap-2 relative z-10">
          <i class="pi pi-check-circle"></i> {{ mensajeAccion() }}
        </div>
      }

      <!-- Aviso de error al cargar o al actuar sobre una reserva -->
      @if (errorAccion()) {
        <div class="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm flex items-start gap-2 relative z-10">
          <i class="pi pi-exclamation-triangle mt-0.5"></i>
          <span class="flex-1">{{ errorAccion() }}</span>
          <button type="button" (click)="errorAccion.set(null)" class="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-rose-300 transition-colors hover:bg-rose-500/20 hover:text-white" aria-label="Cerrar aviso" title="Cerrar aviso">
            <i class="pi pi-times" aria-hidden="true"></i>
          </button>
        </div>
      }

      <!-- Fallo de CARGA (el de las acciones lo pinta errorAccion) -->
      @if (errorCarga()) {
        <div class="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm flex items-start gap-2 relative z-10" role="alert">
          <i class="pi pi-exclamation-triangle mt-0.5"></i>
          <span class="flex-1">{{ errorCarga() }}</span>
          <button type="button" (click)="recargar()" class="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-rose-300 transition-colors hover:bg-rose-500/20 hover:text-white" title="Reintentar" aria-label="Reintentar cargar la agenda">
            <i class="pi pi-refresh" aria-hidden="true"></i>
          </button>
        </div>
      }

      <!-- Estado de Carga -->
      @if (cargando()) {
        <div class="card rounded-3xl border border-white/10 p-10 text-center space-y-3 relative z-10" role="status" aria-live="polite">
          <div class="w-14 h-14 mx-auto rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <i class="pi pi-spin pi-spinner text-xl" aria-hidden="true"></i>
          </div>
          <h3 class="text-lg font-bold text-white">Cargando la agenda</h3>
          <p class="text-sm text-zinc-400 max-w-md mx-auto">
            Consultando los turnos de la fecha seleccionada.
          </p>
        </div>
      }

      <!-- T-23 · Sede sin equipo: antes quedaba un hueco en blanco bajo los
           filtros, sin decir por qué. -->
      @if (!cargando() && barberos().length === 0 && turnosSinAsignar().length === 0) {
        <!--
          T-18 · para un BARBERO la agenda es SU columna. Si no aparece, el
          problema es su ficha en la sede y no que «no haya barberos»: decirlo
          así evita que se quede mirando un mensaje que no le corresponde.
        -->
        @if (esSoloBarbero()) {
          <div class="card rounded-3xl border border-white/10 p-10 text-center space-y-3 relative z-10">
            <div class="w-14 h-14 mx-auto rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <i class="pi pi-user text-xl"></i>
            </div>
            <h3 class="text-white font-bold text-lg">Tu ficha de barbero no aparece en esta sede</h3>
            <p class="text-sm text-zinc-400 max-w-md mx-auto">
              Solo puedes ver tu propia columna de la agenda. Pide al responsable de la sede que
              revise que tu vínculo como BARBERO esté activo.
            </p>
          </div>
        } @else if (esAdminPlataforma()) {
          <div class="card rounded-3xl border border-white/10 p-10 text-center space-y-3 relative z-10">
            <div class="w-14 h-14 mx-auto rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <i class="pi pi-calendar text-xl"></i>
            </div>
            <h3 class="text-white font-bold text-lg">No hay turnos agendados para este día</h3>
            <p class="text-sm text-zinc-400 max-w-md mx-auto">
              Como administrador de plataforma no tienes acceso al listado de personal. Las columnas
              aparecen por cada barbero con citas en la fecha seleccionada; prueba con otro día.
            </p>
          </div>
        } @else {
          <div class="card rounded-3xl border border-white/10 p-10 text-center space-y-3 relative z-10">
            <div class="w-14 h-14 mx-auto rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <i class="pi pi-users text-xl"></i>
            </div>
            <h3 class="text-white font-bold text-lg">Esta sede todavía no tiene barberos</h3>
            <p class="text-sm text-zinc-400 max-w-md mx-auto">
              La agenda se organiza por barbero. Invita o activa al menos un miembro del personal para
              empezar a recibir turnos en esta sede.
            </p>
            @if (authService.authState().user?.roles?.includes('ADMIN_BARBERIA')) {
              <a routerLink="/admin/personal"
                 class="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold text-zinc-950 gold-gradient-bg shadow-lg hover:brightness-110 transition-all">
                <i class="pi pi-user-plus"></i> Gestionar personal
              </a>
            }
          </div>
        }
      }

      <!-- Consola Multi-Columna (Modo Dios) -->
      @if (!cargando() && (barberos().length > 0 || turnosSinAsignar().length > 0)) {
        <div class="flex flex-col sm:flex-row overflow-x-auto gap-6 hide-scrollbar pb-6 relative z-10">
          
          <!-- Columna por cada Barbero -->
          @for (barbero of barberos(); track barbero.id) {
            <div class="w-full min-w-0 sm:min-w-[340px] sm:flex-1 card rounded-3xl border border-white/5 p-4 sm:p-5 flex flex-col max-h-none sm:max-h-[75vh]">
              <!-- Cabecera del Barbero -->
              <div class="text-left pb-4 border-b border-white/5 mb-4 shrink-0 flex items-center gap-3">
                <div class="w-12 h-12 rounded-full bg-gradient-to-br from-amber-400/20 to-amber-600/20 border border-amber-500/30 flex items-center justify-center text-lg font-bold text-amber-400 shadow-lg shrink-0">
                  {{ barbero.nombreCompleto.charAt(0).toUpperCase() }}
                </div>
                <div class="min-w-0">
                  <h3 class="text-white font-bold text-lg leading-tight">{{ barbero.nombreCompleto }}</h3>
                  <span class="text-xs text-amber-500/80 font-medium">
                  {{ turnosPorBarbero(barbero.id).length }}
                  {{ turnosPorBarbero(barbero.id).length === 1 ? 'turno agendado' : 'turnos agendados' }}
                </span>
                </div>
              </div>

              <!-- Plan «reserva en cola y hora exacta»: entrada Cola por barbero -->
              @if (!esAdminPlataforma()) {
                @if (colaDeBarbero(barbero.id); as cola) {
                  <div class="mb-4 rounded-2xl border border-white/10 bg-zinc-900/60 p-3 space-y-2.5">
                    <div class="flex items-center justify-between gap-2">
                      <p class="text-xs font-bold uppercase tracking-wider text-amber-300">Cola</p>
                      <span class="text-[11px] text-zinc-300">
                        {{ cola.pausada ? 'En pausa' : 'Activa' }}@if (cola.retrasoMinutos > 0) { · +{{ cola.retrasoMinutos }} min }
                      </span>
                    </div>
                    @for (item of cola.items; track item.id) {
                      <div class="rounded-xl bg-zinc-950/70 border border-white/5 p-2.5 space-y-2">
                        <div class="flex items-start justify-between gap-2 text-xs">
                          <span class="font-bold text-white">#{{ item.ordenCola }} · {{ item.clienteNombre }}</span>
                          <span class="text-amber-300 font-bold whitespace-nowrap">≈ {{ item.horaInicio }} · {{ item.duracionMinutos }} min</span>
                        </div>
                        <div class="flex flex-wrap gap-2">
                          @if (!item.atencionIniciadaAt && !item.atencionTerminadaAt) {
                            <button
                              type="button"
                              (click)="accionCola(item.id, 'start')"
                              [disabled]="procesandoId() === item.id"
                              class="rounded-lg px-2.5 py-1.5 text-[11px] font-bold text-zinc-950 gold-gradient-bg disabled:opacity-50"
                            >
                              Empezar
                            </button>
                          }
                          @if (item.atencionIniciadaAt && !item.atencionTerminadaAt) {
                            <button
                              type="button"
                              (click)="accionCola(item.id, 'finish')"
                              [disabled]="procesandoId() === item.id"
                              class="rounded-lg px-2.5 py-1.5 text-[11px] font-bold text-zinc-950 gold-gradient-bg disabled:opacity-50"
                            >
                              Terminar
                            </button>
                          }
                          @if (!item.atencionTerminadaAt) {
                            <button
                              type="button"
                              (click)="pasarAExacta(item.id)"
                              [disabled]="procesandoId() === item.id"
                              class="rounded-lg px-2.5 py-1.5 text-[11px] font-bold border border-amber-500/40 bg-amber-500/10 text-amber-200 disabled:opacity-50"
                            >
                              A hora exacta
                            </button>
                          }
                        </div>
                      </div>
                    } @empty {
                      <p class="text-xs text-zinc-400">Sin personas en cola.</p>
                    }
                    <div class="flex flex-wrap gap-2 pt-1 border-t border-white/5">
                      <button
                        type="button"
                        (click)="retrasoCola(barbero.id, 5)"
                        [disabled]="procesandoId() === 'delay-' + barbero.id"
                        class="rounded-lg px-2.5 py-1.5 text-[11px] font-bold border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10 disabled:opacity-50"
                      >
                        Retraso +5 min
                      </button>
                      <button
                        type="button"
                        (click)="retrasoCola(barbero.id, 10)"
                        [disabled]="procesandoId() === 'delay-' + barbero.id"
                        class="rounded-lg px-2.5 py-1.5 text-[11px] font-bold border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10 disabled:opacity-50"
                      >
                        Retraso +10 min
                      </button>
                      <button
                        type="button"
                        (click)="pausarCola(barbero.id, !cola.pausada)"
                        [disabled]="procesandoId() === 'pause-' + barbero.id"
                        class="rounded-lg px-2.5 py-1.5 text-[11px] font-bold border border-white/10 bg-white/5 text-zinc-200 hover:bg-white/10 disabled:opacity-50"
                      >
                        {{ cola.pausada ? 'Reanudar cola' : 'Pausar cola' }}
                      </button>
                    </div>
                  </div>
                }
              }
              
              <!-- Contenedor de Turnos: en móvil la página hace el scroll, sin doble scroll anidado -->
              <div class="space-y-4 flex-1 overflow-visible sm:overflow-y-auto sm:pr-2 custom-scrollbar">
                @for (turno of turnosPorBarbero(barbero.id); track turno.id) {
                  <div class="bg-zinc-900/80 p-4 rounded-2xl border-l-4 transition-all hover:bg-zinc-800/80 cursor-pointer shadow-md flex flex-col gap-2 relative overflow-hidden"
                       [ngClass]="{
                         'border-amber-500': turno.estado === 'PENDIENTE' && turno.cliente.contadorNoPresentado < 3,
                         'border-red-500 bg-red-950/20 shadow-[0_0_15px_rgba(239,68,68,0.2)]': turno.estado === 'PENDIENTE' && turno.cliente.contadorNoPresentado >= 3,
                         'border-emerald-500 opacity-60': turno.estado === 'COMPLETADA',
                         'border-red-500 opacity-50': turno.estado === 'CANCELADA' || turno.estado === 'NO_ASISTIO'
                       }">
                    
                    <div class="flex justify-between items-start">
                      <div class="flex items-center gap-2">
                        <span class="text-lg font-bold text-white tracking-tight">{{ turno.fechaHoraInicio | date:'HH:mm' }}</span>
                        <span class="text-[9px] uppercase tracking-wider font-bold px-2 py-0.5 rounded bg-zinc-800"
                              [ngClass]="claseEstadoTurno(turno.estado)">
                          {{ etiquetaEstado(turno.estado) }}
                        </span>
                        @if (turno.modalidad === 'COLA') {
                          <span class="text-[9px] uppercase tracking-wider font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            En cola
                          </span>
                        }
                      </div>
                      <div class="text-sm font-bold text-white">
                        {{ turno.precioTotalHist | currency:'USD':'symbol':'1.0-0' }}
                      </div>
                    </div>

                    <div>
                      <div class="text-sm text-zinc-300 font-medium flex items-center justify-between relative z-10">
                        <div class="flex items-center gap-2">
                          {{ turno.cliente.nombre }}
                          @if (turno.cliente.contadorNoPresentado >= 3) {
                            <i class="pi pi-exclamation-triangle text-red-500 animate-pulse" 
                               [title]="'Advertencia: Cliente con ' + turno.cliente.contadorNoPresentado + ' inasistencias previas'"></i>
                          }
                          @if (turno.cliente.estaRestringido) {
                            <span class="text-[9px] bg-red-500 text-white px-1.5 py-0.5 rounded uppercase font-bold tracking-wider">Bloqueado</span>
                          }
                        </div>
                        @if (puedeAbrirFicha(turno)) {
                          <button (click)="abrirFicha(turno)" class="text-amber-500 hover:text-amber-400 transition-colors" title="Ficha del Cliente">
                            <i class="pi pi-id-card text-lg"></i>
                          </button>
                        }
                      </div>
                      <div class="text-xs text-zinc-400 mt-1 flex flex-col gap-1">
                        @for (detalle of turno.detalles; track detalle.id) {
                          <span class="flex items-center gap-1">
                            <i class="pi pi-circle-fill text-[6px] text-amber-500/50"></i>
                            {{ detalle.nombreServicioHist }} ({{ detalle.duracionMinutosHist }}m)
                          </span>
                        }
                        <span class="text-[11px] text-zinc-400">
                          Duración {{ turno.duracionMinutos ?? 0 }} min · Margen {{ turno.margenGrupalHistorico ?? 0 }} min
                        </span>
                      </div>
                    </div>

                    <!-- Acciones Rápidas del Turno -->
                    <div class="flex flex-wrap items-center justify-end gap-2 pt-2 mt-2 border-t border-white/5">
                      @if (esPendiente(turno.estado) && puedeGestionarSede()) {
                        <button
                          type="button"
                          (click)="confirmarTurno(turno)"
                          [disabled]="procesandoId() === turno.id"
                          class="btn-icono rounded-lg px-3 py-1.5 text-xs font-bold text-zinc-950 gold-gradient-bg transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                          aria-label="Confirmar turno"
                          title="Confirmar turno"
                        >
                          <i class="pi" [ngClass]="procesandoId() === turno.id ? 'pi-spin pi-spinner' : 'pi-check'" aria-hidden="true"></i>
                          <span class="btn-icono__texto">Confirmar</span>
                        </button>
                      }

                      <!--
                        E3-09 · el cobro es CONFIRMADA → COMPLETADA para el actor
                        STAFF (ReservaStateMachine.assertTransition) y además exige
                        ahora >= hora_inicio. Antes el botón se pintaba en PENDIENTE:
                        el backend respondía 409 ESTADO_INVALIDO y, tras confirmar la
                        cita, la caja se quedaba sin ninguna entrada al cobro. El
                        botón sigue al estado que el backend acepta.
                      -->
                      @if (turno.estado === 'CONFIRMADA' && !esAdminPlataforma()) {
                        <button
                          type="button"
                          (click)="iniciarCobro(turno)"
                          class="btn-icono rounded-lg px-3 py-1.5 text-xs font-bold text-zinc-950 gold-gradient-bg transition-all hover:brightness-110"
                          [attr.aria-label]="'Cobrar turno de ' + turno.cliente.nombre"
                          title="Cobrar turno"
                        >
                          <i class="pi pi-wallet" aria-hidden="true"></i>
                          <span class="btn-icono__texto">Cobrar</span>
                        </button>
                      }

                      <!-- E2-02: el no presentado de §5.2 solo existe desde CONFIRMADA
                           (la sede RECHAZA una PENDIENTE); antes el botón aparecía en
                           PENDIENTE y el backend lo aceptaba desde cualquier estado. -->
                      @if (turno.estado === 'CONFIRMADA' && puedeMarcarInasistencia()) {
                        <button
                          type="button"
                          (click)="marcarInasistencia(turno.id)"
                          class="btn-icono rounded-lg bg-red-500/10 px-3 py-1.5 text-xs font-bold text-red-400 transition-colors hover:bg-red-500/20"
                          [attr.aria-label]="'Marcar como no asistió el turno de ' + turno.cliente.nombre"
                          title="No Asistió"
                        >
                          <i class="pi pi-user-minus" aria-hidden="true"></i>
                          <span class="btn-icono__texto">No Asistió</span>
                        </button>
                      }

                      <!-- V3 · el turno «Sin Asignar» ya se puede resolver sin cancelar y recrear
                           la cita: el modal elige un barbero de la sede y el backend revalida
                           que esté libre en ese rango. -->
                      @if (puedeAsignar(turno) && puedeGestionarSede()) {
                        <button
                          type="button"
                          (click)="abrirAsignacion(turno)"
                          [disabled]="procesandoId() === turno.id"
                          class="btn-icono rounded-lg border border-zinc-700 bg-white/5 px-3 py-1.5 text-xs font-bold text-zinc-200 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
                          [attr.aria-label]="turno.barbero ? 'Reasignar barbero' : 'Asignar barbero'"
                          [title]="turno.barbero ? 'Reasignar barbero' : 'Asignar barbero'"
                        >
                          <i class="pi pi-user-edit" aria-hidden="true"></i>
                          <span class="btn-icono__texto">{{ turno.barbero ? 'Reasignar' : 'Asignar Barbero' }}</span>
                        </button>
                      }

                      @if (puedeCancelar(turno.estado) && puedeGestionarSede()) {
                        <button
                          type="button"
                          (click)="cancelarTurno(turno)"
                          [disabled]="procesandoId() === turno.id"
                          class="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-bold text-zinc-300 transition-colors hover:border-rose-500/40 hover:text-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
                          aria-label="Cancelar turno"
                          title="Cancelar turno"
                        >
                          <i class="pi pi-times" aria-hidden="true"></i>
                          <span>Cancelar</span>
                        </button>
                      }
                    </div>
                  </div>
                } @empty {
                  <div class="text-center py-8 px-4 border border-dashed border-white/10 rounded-2xl space-y-2">
                    <div class="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-400">
                      <i class="pi pi-calendar text-base" aria-hidden="true"></i>
                    </div>
                    <p class="text-sm font-semibold text-zinc-200">Sin citas para este filtro</p>
                    <p class="text-xs text-zinc-400">
                      @if (esAdminPlataforma()) {
                        Prueba con otro estado o elige otra fecha.
                      } @else {
                        Prueba con otro estado o registra una cita presencial (Walk-In).
                      }
                    </p>
                    @if (puedeGestionarSede() && !esSoloBarbero()) {
                      <button
                        type="button"
                        (click)="mostrarModalWalkIn.set(true)"
                        class="btn-icono mt-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/20"
                        aria-label="Registrar Walk-In"
                        title="Registrar Walk-In"
                      >
                        <i class="pi pi-plus" aria-hidden="true"></i>
                        <span class="btn-icono__texto">Registrar Walk-In</span>
                      </button>
                    }
                  </div>
                }
              </div>
            </div>
          }

          <!-- Columna para Turnos Sin Asignar (Opcional, si existen en el backend) -->
          @if (turnosSinAsignar().length > 0) {
            <div class="w-full min-w-0 sm:min-w-[340px] sm:flex-1 card rounded-3xl border border-white/5 p-4 sm:p-5 flex flex-col max-h-none sm:max-h-[75vh] opacity-80">
              <div class="text-center pb-5 border-b border-white/5 mb-5 shrink-0">
                <div class="w-16 h-16 mx-auto rounded-full bg-zinc-800 border border-zinc-700 flex items-center justify-center text-xl font-bold text-zinc-400 shadow-lg mb-3">
                  ?
                </div>
                <h3 class="text-white font-bold text-lg leading-tight">Sin Asignar</h3>
                <span class="text-xs text-zinc-400 font-medium">{{ turnosSinAsignar().length }} turnos</span>
              </div>
              
              <div class="space-y-4 flex-1 overflow-y-auto pr-2 custom-scrollbar">
                @for (turno of turnosSinAsignar(); track turno.id) {
                  <!-- Igual que la columna del barbero, pero sin barbero asignado -->
                  <div class="bg-zinc-900/80 p-4 rounded-2xl border-l-4 border-zinc-500 flex flex-col gap-2">
                    <div class="flex justify-between items-start">
                      <span class="text-lg font-bold text-white tracking-tight">{{ turno.fechaHoraInicio | date:'HH:mm' }}</span>
                      <span class="text-[9px] uppercase tracking-wider font-bold px-2 py-0.5 rounded bg-zinc-800"
                            [ngClass]="claseEstadoTurno(turno.estado)">
                        {{ etiquetaEstado(turno.estado) }}
                      </span>
                    </div>
                    <div class="text-sm text-zinc-300 font-medium flex items-center justify-between gap-2">
                      <span>{{ turno.cliente.nombre }}</span>
                      <span class="text-sm font-bold text-emerald-400">
                        {{ turno.precioTotalHist | currency:'USD':'symbol':'1.0-0' }}
                      </span>
                    </div>
                    <p class="text-[11px] text-zinc-400 flex items-center gap-1.5">
                      <i class="pi pi-info-circle"></i>
                      Sin barbero asignado · confirma o cancela el turno
                    </p>

                    <div class="flex flex-wrap items-center justify-end gap-2 pt-2 mt-1 border-t border-white/5">
                      @if (esPendiente(turno.estado) && puedeGestionarSede()) {
                        <button
                          type="button"
                          (click)="confirmarTurno(turno)"
                          [disabled]="procesandoId() === turno.id"
                          class="btn-icono rounded-lg px-3 py-1.5 text-xs font-bold text-zinc-950 gold-gradient-bg transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                          aria-label="Confirmar turno"
                          title="Confirmar turno"
                        >
                          <i class="pi" [ngClass]="procesandoId() === turno.id ? 'pi-spin pi-spinner' : 'pi-check'" aria-hidden="true"></i>
                          <span class="btn-icono__texto">Confirmar</span>
                        </button>
                      }
                      <!-- V3 · el turno «Sin Asignar» ya se puede resolver sin cancelar y recrear
                           la cita: el modal elige un barbero de la sede y el backend revalida
                           que esté libre en ese rango. -->
                      @if (puedeAsignar(turno) && puedeGestionarSede()) {
                        <button
                          type="button"
                          (click)="abrirAsignacion(turno)"
                          [disabled]="procesandoId() === turno.id"
                          class="btn-icono rounded-lg border border-zinc-700 bg-white/5 px-3 py-1.5 text-xs font-bold text-zinc-200 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
                          [attr.aria-label]="turno.barbero ? 'Reasignar barbero' : 'Asignar barbero'"
                          [title]="turno.barbero ? 'Reasignar barbero' : 'Asignar barbero'"
                        >
                          <i class="pi pi-user-edit" aria-hidden="true"></i>
                          <span class="btn-icono__texto">{{ turno.barbero ? 'Reasignar' : 'Asignar Barbero' }}</span>
                        </button>
                      }

                      @if (puedeCancelar(turno.estado) && puedeGestionarSede()) {
                        <button
                          type="button"
                          (click)="cancelarTurno(turno)"
                          [disabled]="procesandoId() === turno.id"
                          class="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-bold text-zinc-300 transition-colors hover:border-rose-500/40 hover:text-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
                          aria-label="Cancelar turno"
                          title="Cancelar turno"
                        >
                          <i class="pi pi-times" aria-hidden="true"></i>
                          <span>Cancelar</span>
                        </button>
                      }
                    </div>
                  </div>
                }
              </div>
            </div>
          }

        </div>
      }

      <!-- V3 · Modal de asignación de barbero -->
      @if (turnoAAsignar(); as turno) {
        <app-modal-shell
          [visible]="true"
          titulo="Asignar Barbero"
          [subtitulo]="turno.cliente.nombre + ' · ' + (turno.fechaHoraInicio | date: 'HH:mm')"
          icono="pi pi-user-edit"
          [cerrarBloqueado]="asignando()"
          (cerrar)="cerrarAsignacion()">
          @if (errorAsignacion()) {
            <div class="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl p-3 flex items-start gap-2" role="alert">
              <i class="pi pi-exclamation-triangle mt-0.5"></i>
              <span>{{ errorAsignacion() }}</span>
            </div>
          }

          <div class="space-y-2 max-h-64 overflow-y-auto custom-scrollbar pr-1">
            @for (miembro of staffAsignable(); track miembro.id) {
              <button (click)="barberoDestino.set(miembro.id)"
                      class="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border transition-colors text-left"
                      [ngClass]="barberoDestino() === miembro.id ? 'border-amber-500/60 bg-amber-500/10' : 'border-white/5 bg-zinc-900/60 hover:bg-zinc-800/70'">
                <span class="w-8 h-8 rounded-lg bg-gradient-to-br from-amber-400/25 to-amber-600/25 border border-amber-500/30 flex items-center justify-center text-amber-300 text-xs font-bold">
                  {{ miembro.nombreCompleto.charAt(0).toUpperCase() }}
                </span>
                <span class="flex-1 min-w-0">
                  <span class="block text-sm font-semibold text-zinc-100 truncate">{{ miembro.nombreCompleto }}</span>
                  <span class="block text-[10px] text-zinc-400">{{ miembro.roles.join(' · ') }}</span>
                </span>
                @if (miembro.id === turno.barbero?.id) {
                  <span class="text-[9px] uppercase tracking-wider font-bold text-amber-400">Actual</span>
                }
                @if (barberoDestino() === miembro.id) {
                  <i class="pi pi-check-circle text-amber-400"></i>
                }
              </button>
            } @empty {
              <p class="text-xs text-zinc-400 text-center py-6">
                No hay barberos activos en esta sede.
              </p>
            }
          </div>

          <div modal-footer class="flex gap-3 pt-4 border-t border-white/5">
            <button (click)="cerrarAsignacion()" class="flex-1 py-3 rounded-xl font-medium text-sm text-zinc-300 bg-white/5 hover:bg-white/10 transition-colors">
              Cancelar
            </button>
            <button (click)="confirmarAsignacion()" [disabled]="!barberoDestino() || asignando()"
                    class="flex-1 py-3 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2">
              @if (asignando()) {
                <i class="pi pi-spin pi-spinner"></i> Asignando...
              } @else {
                <i class="pi pi-check"></i> Asignar
              }
            </button>
          </div>
        </app-modal-shell>
      }

      <!-- E3-03 · Modal Walk-In: el disparador existía desde el principio, pero
           ningún template consumía la señal, así que el botón no abría nada.
           El alta manual del cliente sin app vive aquí. -->
      @if (mostrarModalWalkIn()) {
        <app-walk-in-modal
          [fecha]="fechaFiltro()"
          [staff]="staffAsignable()"
          [servicios]="serviciosDisponibles()"
          [serviciosDeBarbero]="serviciosDeBarbero()"
          (creado)="onWalkInCreado()"
          (cerrar)="mostrarModalWalkIn.set(false)"
        />
      }

      <!-- V3 fase 6 · Modal de Cobro: método de pago + total de la reserva.
           Al cerrar con éxito la tarjeta se recarga la agenda y el turno pasa a
           COMPLETADA en su columna. -->
      @if (turnoACobrar(); as turno) {
        <app-cobro-modal
          [reserva]="turno"
          (cobrado)="onCobroExitoso()"
          (cerrar)="turnoACobrar.set(null)"
        />
      }

      <!-- Drawer de Ficha de Cliente -->
      @if (clienteSeleccionado()) {
        <app-ficha-cliente-drawer
          [clienteId]="clienteSeleccionado()!.id"
          [clienteNombre]="clienteSeleccionado()!.nombre"
          (close)="clienteSeleccionado.set(null)">
        </app-ficha-cliente-drawer>
      }


    </div>
  `
})
export class AdminAgendaComponent implements OnInit {
  protected readonly reservasService = inject(ReservasService);
  protected readonly personalService = inject(PersonalService);
  protected readonly serviciosService = inject(ServiciosService);
  private readonly catalogoHibrido = inject(CatalogoHibridoService);
  protected readonly tenantService = inject(TenantService);
  protected readonly authService = inject(AuthService);
  protected readonly vistaAdmin = inject(VistaAdminService);
  private readonly avisos = inject(AvisosReservaService);
  private readonly confirmDialog = inject(ConfirmDialogService);

  private readonly destroyRef = inject(DestroyRef);

  /**
   * Fase 4 · la fecha es un SIGNAL: es la única entrada de la agenda y el
   * recurso la observa. Antes cada cambio de día llamaba a un `cargarDatos()`
   * que anidaba dos `.subscribe()`; ahora basta con `set()` y la lectura (y la
   * cancelación de la anterior si el usuario cambia de día rápido) las gestiona
   * el recurso.
   */
  readonly fechaFiltro = signal(fechaLocalISO());

  async ngOnInit(): Promise<void> {
    // Al abrir la agenda se carga el día de la próxima reserva pendiente, si la
    // hay, para que el aviso del sidebar/campana y la agenda coincidan.
    try {
      const info = await firstValueFrom(this.reservasService.contarReservasPendientes());
      if (info?.proximaFecha) {
        this.fechaFiltro.set(info.proximaFecha);
      }
    } catch {
      // Si falla, se queda en hoy.
    }
  }

  /**
   * Lectura de la agenda. `resource` reemplaza al `.subscribe()` de montaje: el
   * valor llega como señal, `isLoading()` y `error()` los da Angular y el
   * `abortSignal` del loader corta la petición anterior si la fecha cambia antes
   * de que responda. Con el subscribe manual las respuestas podían llegar en
   * desorden y dejar pintado un día que ya no era el elegido.
   */
  /** Plan «reserva en cola y hora exacta» · cola del día por barbero. */
  private readonly colaResource = resource({
    params: () => ({
      fecha: this.fechaFiltro(),
      barberiaId: this.tenantService.barberiaActivaId(),
      aviso: this.avisos.avisoTick(),
    }),
    loader: ({ params }) =>
      params.barberiaId && params.fecha && typeof this.reservasService.obtenerCola === 'function'
        ? firstValueFrom(this.reservasService.obtenerCola(params.fecha)).catch(() => [] as ColaBarbero[])
        : Promise.resolve([] as ColaBarbero[]),
  });

  readonly cola = computed<ColaBarbero[]>(() => this.colaResource.value() ?? []);

  colaDeBarbero(barberoId: string): ColaBarbero {
    return (
      this.cola().find((c) => c.barberoId === barberoId) ?? {
        barberoId,
        barberoNombre: '',
        pausada: false,
        retrasoMinutos: 0,
        items: [],
      }
    );
  }

  private readonly agendaResource = resource({
    params: () => ({
      fecha: this.fechaFiltro(),
      barberiaId: this.tenantService.barberiaActivaId(),
      // Al llegar una reserva nueva el sondeo sube el tick y la agenda recarga.
      aviso: this.avisos.avisoTick(),
    }),
    loader: ({ params }) =>
      params.barberiaId && params.fecha
        ? firstValueFrom(this.reservasService.obtenerAgendaDiaria(params.fecha))
        : Promise.resolve([] as Turno[]),
  });

  /**
   * Equipo de la sede: barberos y admins asignables. Independiente de la fecha.
   *
   * T-11 · `GET /shops/:shopId/staff` ya no admite al BARBERO (solo al
   * ADMIN_BARBERIA de la sede), así que su agenda no pide la lista: pedirla
   * sería un 403 seguro y el error de carga taparía la agenda. Su columna sale
   * de la propia sesión (ver `barberos`).
   */
  private readonly equipoResource = resource({
    params: () => ({
      barberiaId: this.tenantService.barberiaActivaId(),
      // `GET /shops/:shopId/staff` exige `personal.gestionar`: solo el
      // ADMIN_BARBERIA (o una cuenta dual con ese rol) puede pedirlo. Antes se
      // pedía también al ADMINISTRADOR global y devolvía 403; el BARBERO ya
      // estaba excluido.
      cargarEquipo: (this.authService.authState().user?.roles ?? []).includes('ADMIN_BARBERIA'),
    }),
    loader: ({ params }) =>
      params.barberiaId && params.cargarEquipo
        ? firstValueFrom(this.personalService.obtenerPersonal(params.barberiaId))
        : Promise.resolve([] as Personal[]),
  });

  /**
   * Catálogo activo de la sede para el walk-in. Es una lectura aparte del
   * equipo: el modal necesita nombre, duración y precio de cada servicio, y el
   * precio NO se teclea a mano.
   */
  private readonly catalogoResource = resource({
    params: () => ({ barberiaId: this.tenantService.barberiaActivaId(), esAdminPlataforma: this.esAdminPlataforma() }),
    loader: ({ params }) =>
      params.barberiaId && !params.esAdminPlataforma
        ? firstValueFrom(this.serviciosService.cargarServicios())
        : Promise.resolve([] as Servicio[]),
  });

  /**
   * F3-04 · servicios que cada barbero publica en el catálogo híbrido. La
   * vitrina ya los devuelve agrupados por categoría y solo los ACTIVOS; aquí
   * se aplanan y el modal se queda con los del barbero elegido.
   */
  private readonly catalogoHibridoResource = resource({
    params: () => ({ barberiaId: this.tenantService.barberiaActivaId(), esAdminPlataforma: this.esAdminPlataforma() }),
    loader: ({ params }) =>
      params.barberiaId && !params.esAdminPlataforma
        ? firstValueFrom(this.catalogoHibrido.cargarCatalogo()).then((categorias) =>
            categorias.flatMap((categoria) => categoria.servicios),
          )
        : Promise.resolve([] as ServicioDeCatalogo[]),
  });

  readonly serviciosDisponibles = computed<Servicio[]>(() => this.catalogoResource.value() ?? []);
  readonly serviciosDeBarbero = computed<ServicioDeCatalogo[]>(
    () => this.catalogoHibridoResource.value() ?? [],
  );

  readonly turnos = computed<Turno[]>(() => this.agendaResource.value() ?? []);

  /**
   * El backend acepta BARBERO o ADMIN_BARBERIA como destino de una reasignación,
   * pero las cuentas no ACTIVAS se dejan fuera: `asignarBarbero` responde 422
   * `BARBERO_INACTIVO` y ofrecerlas sería pintar un error garantizado.
   */
  readonly staffAsignable = computed<Personal[]>(() =>
    (this.equipoResource.value() ?? []).filter(
      (p) =>
        p.estado === 'ACTIVO' &&
        (p.roles.includes('BARBERO') || p.roles.includes('ADMIN_BARBERIA')),
    ),
  );

  /** T-18 · ¿la sesión es de un barbero raso (no de la sede)?
   * Para una cuenta dual ADMIN_BARBERIA + BARBERO, el selector "Atender clientes"
   * (vista='barbero') la convierte en barbero raso: solo ve su propia columna. */
  protected readonly esSoloBarbero = computed(() => {
    const roles = this.authService.authState().user?.roles;
    if (esCuentaDualAdminBarbero(roles) && this.vistaAdmin.vista() === 'barbero') {
      return true;
    }
    return rolEfectivo(roles) === 'BARBERO';
  });

  /** ADMINISTRADOR global sin rol de sede: no tiene `personal.gestionar`. */
  protected readonly esAdminPlataforma = computed(() => {
    const roles = this.authService.authState().user?.roles ?? [];
    return roles.includes('ADMINISTRADOR') && !roles.includes('ADMIN_BARBERIA');
  });

  /**
   * Columnas de la agenda: los barberos de la sede (o todo el equipo si no hay).
   *
   * T-18 · D16: el BARBERO trabaja SU columna, no la de sus compañeros. El
   * backend ya acota la consulta a sus turnos; aquí se recorta también la
   * cabecera para no enseñar nombres ajenos ni columnas vacías. Un rol de sede
   * (ADMIN_BARBERIA / ADMINISTRADOR) sigue viendo todas.
   */
  readonly barberos = computed<Personal[]>(() => {
    const equipo = this.equipoResource.value() ?? [];
    const soloBarberos = equipo.filter((p) => p.roles.includes('BARBERO'));

    if (this.esSoloBarbero()) {
      // Sin la lista del equipo —la ruta no deja entrar al BARBERO— la columna
      // propia sale de la sesión: es su única columna y no revela a nadie más.
      const user = this.authService.authState().user;
      if (!user) return [];
      return [
        {
          id: user.id,
          nombreCompleto: user.nombreCompleto,
          correo: user.correo,
          telefono: user.telefono ?? null,
          estado: 'ACTIVO',
          estadoSede: 'ACTIVO',
          roles: user.roles,
        },
      ];
    }

    if (this.esAdminPlataforma()) {
      // El ADMINISTRADOR global no puede listar al personal (`/staff` es 403),
      // pero sí ve la agenda del día. Las columnas salen de los barberos que
      // tienen turnos en la fecha seleccionada; los turnos sin barbero van a
      // la columna «Sin Asignar».
      const porBarbero = new Map<string, Personal>();
      for (const turno of this.turnos()) {
        if (!turno.barbero?.id || porBarbero.has(turno.barbero.id)) continue;
        porBarbero.set(turno.barbero.id, {
          id: turno.barbero.id,
          nombreCompleto: turno.barbero.nombre,
          correo: '',
          telefono: null,
          estado: 'ACTIVO',
          estadoSede: 'ACTIVO',
          roles: ['BARBERO'],
        });
      }
      return [...porBarbero.values()];
    }

    return soloBarberos.length > 0 ? soloBarberos : equipo;
  });

  readonly cargando = computed(
    () => this.agendaResource.isLoading() || this.equipoResource.isLoading(),
  );

  /** Fallo de CARGA (las acciones tienen su propio `errorAccion`). */
  readonly errorCarga = computed<string | null>(() => {
    const error = this.agendaResource.error() ?? this.equipoResource.error();
    if (!error) return null;
    return mensajeDeError(error, 'No se pudo cargar la agenda del día.');
  });

  mostrarModalWalkIn = signal(false);
  filtroEstado = signal<FiltroEstado>('TODOS');

  turnoACobrar = signal<Turno | null>(null);

  /** V3 · turno cuyo barbero se está asignando, destino elegido y su estado. */
  readonly turnoAAsignar = signal<Turno | null>(null);
  readonly barberoDestino = signal<string | null>(null);
  readonly asignando = signal(false);
  readonly errorAsignacion = signal<string | null>(null);
  clienteSeleccionado = signal<{ id: string; nombre: string } | null>(null);

  /** Id del turno con una acción en vuelo, para bloquear solo esa tarjeta. */
  procesandoId = signal<string | null>(null);
  errorAccion = signal<string | null>(null);
  mensajeAccion = signal<string | null>(null);

  readonly FILTROS_ESTADO: { valor: FiltroEstado; etiqueta: string }[] = [
    { valor: 'TODOS', etiqueta: 'Todos los turnos' },
    { valor: 'PENDIENTE', etiqueta: 'Pendientes' },
    { valor: 'CONFIRMADA', etiqueta: 'Confirmadas' },
    { valor: 'COMPLETADA', etiqueta: 'Completadas' },
    { valor: 'CANCELADA', etiqueta: 'Canceladas' },
  ];

  /** Aceptar y cancelar son decisiones de la SEDE (D02), no del barbero. */
  puedeGestionarSede = computed(() => {
    const roles = this.authService.authState().user?.roles ?? [];
    // 23 dic 2026 · el ADMINISTRADOR global sin rol de sede supervisa la agenda
    // en solo lectura; confirmar, reasignar, cancelar y Walk-In son de la sede.
    return roles.includes('ADMIN_BARBERIA');
  });

  // E1-05 · D02: el no presentado (`POST /reservas/:id/inasistencia` desde
  // E2-02) es del ADMIN_BARBERIA y del ADMINISTRADOR global, así que el barbero
  // no ve el botón «No Asistió» (la pantalla le deja cobrar y registrar el
  // walk-in, que sí puede).
  puedeMarcarInasistencia = computed(() => {
    const roles = this.authService.authState().user?.roles ?? [];
    if (this.esAdminPlataforma()) return false;
    return !roles.includes('BARBERO') || roles.includes('ADMIN_BARBERIA');
  });

  /**
   * Métricas del día. Se calculan sobre TODA la agenda (`turnos`), que ya
   * incluye los turnos sin barbero: la columna «Sin Asignar» es la misma lista
   * filtrada, no una fuente aparte. Antes el KPI se leía como contradictorio
   * porque la tarjeta de «Sin Asignar» pintaba `PENDIENTE` fijo aunque el turno
   * estuviera en otro estado; ahora la tarjeta muestra el estado real.
   */
  totalTurnosDia = computed(() => this.turnos().length);
  pendientesDia = computed(() => this.turnos().filter(t => this.esPendiente(t.estado)).length);
  completadasDia = computed(() => this.turnos().filter(t => t.estado === 'COMPLETADA').length);
  ingresosEstimadosDia = computed(() => {
    return this.turnos()
      .filter(t => t.estado === 'COMPLETADA' || t.estado === 'PENDIENTE' || t.estado === 'CONFIRMADA')
      .reduce((acc, t) => acc + (Number(t.precioTotalHist) || 0), 0);
  });

  /** Elegir una fecha en el calendario: el recurso recarga por su cuenta. */
  irAFecha(fecha: string): void {
    if (!fecha) return;
    this.fechaFiltro.set(fecha);
  }

  cambiarDia(delta: number) {
    const d = new Date(this.fechaFiltro() + 'T12:00:00');
    d.setDate(d.getDate() + delta);
    this.fechaFiltro.set(fechaLocalISO(d));
  }

  irAHoy() {
    this.fechaFiltro.set(fechaLocalISO());
  }

  /**
   * Fase 4 · refresco EXPLÍCITO tras una acción del usuario (confirmar, cobrar,
   * asignar…). No es una lectura de montaje: el estado ya cambió en el backend y
   * hay que volver a pedirlo. Los dos recursos se recargan a la vez.
   */
  private recargar(): void {
    this.errorAccion.set(null);
    this.agendaResource.reload();
    this.equipoResource.reload();
    this.colaResource.reload();
  }

  accionCola(id: string, accion: 'start' | 'finish' | 'to-exact'): void {
    this.procesandoId.set(id);
    this.errorAccion.set(null);
    this.reservasService
      .accionCola(id, accion)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.procesandoId.set(null);
          this.mensajeAccion.set(
            accion === 'start'
              ? 'Atención iniciada. La cola sigue su curso.'
              : accion === 'finish'
                ? 'Atención terminada. Cola recalculada.'
                : 'Cita pasada a hora exacta.',
          );
          setTimeout(() => this.mensajeAccion.set(null), 4000);
          this.recargar();
        },
        error: (err) => {
          this.procesandoId.set(null);
          this.errorAccion.set(mensajeDeError(err, 'No se pudo actualizar la cola.'));
        },
      });
  }

  retrasoCola(barberoId: string, minutos: number): void {
    this.procesandoId.set('delay-' + barberoId);
    this.errorAccion.set(null);
    this.reservasService
      .retrasoCola(barberoId, minutos, this.fechaFiltro())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.procesandoId.set(null);
          this.mensajeAccion.set(`Retraso de ${minutos} min aplicado. Cola recalculada.`);
          setTimeout(() => this.mensajeAccion.set(null), 4000);
          this.recargar();
        },
        error: (err) => {
          this.procesandoId.set(null);
          this.errorAccion.set(mensajeDeError(err, 'No se pudo aplicar el retraso.'));
        },
      });
  }

  pausarCola(barberoId: string, pausada: boolean): void {
    this.procesandoId.set('pause-' + barberoId);
    this.errorAccion.set(null);
    this.reservasService
      .pausarCola(barberoId, pausada, this.fechaFiltro())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.procesandoId.set(null);
          this.mensajeAccion.set(pausada ? 'Cola pausada.' : 'Cola reanudada.');
          setTimeout(() => this.mensajeAccion.set(null), 4000);
          this.recargar();
        },
        error: (err) => {
          this.procesandoId.set(null);
          this.errorAccion.set(mensajeDeError(err, 'No se pudo cambiar la pausa de la cola.'));
        },
      });
  }

  pasarAExacta(id: string): void {
    this.accionCola(id, 'to-exact');
  }

  /** `PROPUESTA_PENDIENTE` también espera una decisión de la sede. */
  esPendiente(estado: EstadoReserva | undefined): boolean {
    return estado === 'PENDIENTE' || estado === 'PROPUESTA_PENDIENTE';
  }

  /** Estados terminales: ya no se pueden cancelar ni confirmar. */
  puedeCancelar(estado: EstadoReserva | undefined): boolean {
    // PROPUESTA_PENDIENTE espera respuesta del cliente/propuesta, no una
    // cancelación de la sede desde la agenda.
    return !!estado && !ESTADOS_TERMINALES.includes(estado) && estado !== 'PROPUESTA_PENDIENTE';
  }

  etiquetaEstado(estado: EstadoReserva | undefined): string {
    return (estado || 'SIN ESTADO').replace(/_/g, ' ');
  }

  claseEstadoTurno(estado: EstadoReserva | undefined): Record<string, boolean> {
    return {
      'text-amber-400': this.esPendiente(estado),
      'text-sky-400': estado === 'CONFIRMADA',
      'text-emerald-400': estado === 'COMPLETADA',
      'text-red-400':
        estado === 'CANCELADA' ||
        estado === 'RECHAZADA' ||
        estado === 'EXPIRADA' ||
        estado === 'NO_PRESENTADO' ||
        estado === 'NO_ASISTIO',
    };
  }

  async confirmarTurno(turno: Turno): Promise<void> {
    const hora = new Date(turno.fechaHoraInicio).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    const confirmado = await this.confirmDialog.confirm({
      titulo: 'Confirmar turno',
      mensaje: `¿Confirmar el turno de ${turno.cliente?.nombre ?? 'este cliente'} a las ${hora}?`,
      textoConfirmar: 'Sí, confirmar',
      icono: 'pi pi-check-circle',
    });
    if (!confirmado) return;

    this.procesandoId.set(turno.id);
    this.errorAccion.set(null);
    this.reservasService
      .aceptarReserva(turno.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
      next: () => {
        this.procesandoId.set(null);
        this.mensajeAccion.set('Turno confirmado correctamente.');
        setTimeout(() => this.mensajeAccion.set(null), 4000);
        this.recargar();
      },
      error: (err) => {
        this.procesandoId.set(null);
        this.errorAccion.set(mensajeDeError(err, 'No se pudo confirmar el turno.'));
      },
    });
  }

  async cancelarTurno(turno: Turno): Promise<void> {
    // §5.2: la sede no puede pasar una PENDIENTE a CANCELADA; la rechaza
    // (PENDIENTE → RECHAZADA) con motivo del catálogo. Las CONFIRMADAS sí se
    // cancelan por la sede.
    const esPendiente = turno.estado === 'PENDIENTE';
    const confirmado = await this.confirmDialog.confirm({
      titulo: 'Cancelar turno',
      mensaje: esPendiente
        ? `¿Cancelar la solicitud pendiente de ${turno.cliente?.nombre ?? 'este cliente'}? Quedará rechazada y la franja quedará libre para otro cliente.`
        : `¿Cancelar el turno de ${turno.cliente?.nombre ?? 'este cliente'}? La cita dejará de ocupar la agenda y la franja quedará libre para otro cliente.`,
      textoConfirmar: 'Sí, cancelar',
      tono: 'peligro',
      icono: 'pi pi-calendar-minus',
    });
    if (!confirmado) return;

    this.procesandoId.set(turno.id);
    this.errorAccion.set(null);
    const peticion = esPendiente
      ? this.reservasService.rechazarReserva(turno.id, {
          motivoCodigo: 'OTRO',
          motivoDetalle: 'Cancelada por la sede desde la agenda',
        })
      : this.reservasService.cancelarReserva(turno.id);
    peticion.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.procesandoId.set(null);
        this.mensajeAccion.set(
          esPendiente
            ? 'Solicitud rechazada. La franja quedó liberada.'
            : 'Turno cancelado. La franja quedó liberada.',
        );
        setTimeout(() => this.mensajeAccion.set(null), 4000);
        this.recargar();
      },
      error: (err) => {
        this.procesandoId.set(null);
        this.errorAccion.set(mensajeDeError(err, 'No se pudo cancelar el turno.'));
      },
    });
  }

  turnosPorBarbero(barberoId: string) {
    return this.turnos()
      .filter(t => {
        const matchesBarbero = t.barbero?.id === barberoId;
        if (!matchesBarbero) return false;
        if (this.filtroEstado() === 'TODOS') return true;
        return t.estado === this.filtroEstado();
      })
      .sort((a, b) => new Date(a.fechaHoraInicio).getTime() - new Date(b.fechaHoraInicio).getTime());
  }

  turnosSinAsignar() {
    return this.turnos()
      .filter(t => {
        const sinAsignar = !t.barbero || !t.barbero.id;
        if (!sinAsignar) return false;
        if (this.filtroEstado() === 'TODOS') return true;
        return t.estado === this.filtroEstado();
      })
      .sort((a, b) => new Date(a.fechaHoraInicio).getTime() - new Date(b.fechaHoraInicio).getTime());
  }

  /**
   * E2-02: `PATCH /reservas/:id/estado` ya no existe. El no presentado tiene su
   * ruta dedicada y solo se admite desde `CONFIRMADA` (§5.2).
   */
  async marcarInasistencia(id: string): Promise<void> {
    const confirmado = await this.confirmDialog.confirm({
      titulo: 'Marcar inasistencia',
      mensaje:
        '¿Confirmas que el cliente no se presentó a este turno? La cita quedará como no presentada y no podrá volver a confirmarse.',
      textoConfirmar: 'Sí, no se presentó',
      tono: 'peligro',
      icono: 'pi pi-user-minus',
    });
    if (!confirmado) return;

    // Fase 4 · `takeUntilDestroyed` corta la petición si el usuario cambia de
    // pantalla antes de que responda; el error ya no se traga en silencio.
    this.reservasService
      .marcarInasistencia(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.mensajeAccion.set('Turno marcado como no presentado.');
          setTimeout(() => this.mensajeAccion.set(null), 4000);
          this.recargar();
        },
        error: (err) =>
          this.errorAccion.set(
            mensajeDeError(err, 'No se pudo marcar la inasistencia.'),
          ),
      });
  }

  /**
   * V3 · solo se reasigna una reserva viva. Los estados terminales los rechaza
   * el backend con 409 `ESTADO_INVALIDO`; aquí ni siquiera se ofrece el botón.
   */
  puedeAsignar(turno: Turno | null): boolean {
    if (!turno) return false;
    return ['PENDIENTE', 'PROPUESTA_PENDIENTE', 'CONFIRMADA'].includes(turno.estado);
  }

  abrirAsignacion(turno: Turno): void {
    if (!this.puedeGestionarSede()) return;
    this.errorAsignacion.set(null);
    this.barberoDestino.set(null);
    this.turnoAAsignar.set(turno);
  }

  cerrarAsignacion(): void {
    this.turnoAAsignar.set(null);
    this.barberoDestino.set(null);
    this.errorAsignacion.set(null);
  }

  /**
   * Al confirmar se recarga la agenda: la tarjeta se mueve sola a la columna del
   * barbero porque `turnosPorBarbero` filtra por `turno.barbero.id` y el backend
   * ya devuelve el barbero nuevo en la lista del día.
   */
  confirmarAsignacion(): void {
    const turno = this.turnoAAsignar();
    const destino = this.barberoDestino();
    if (!turno || !destino || this.asignando()) return;

    this.asignando.set(true);
    this.errorAsignacion.set(null);

    this.reservasService
      .asignarBarbero(turno.id, destino)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
      next: (resultado) => {
        this.asignando.set(false);
        this.cerrarAsignacion();
        this.mensajeAccion.set(`Turno asignado a ${resultado?.barbero?.nombre ?? 'el barbero'}.`);
        setTimeout(() => this.mensajeAccion.set(null), 4000);
        this.recargar();
      },
      error: (err) => {
        this.asignando.set(false);
        // 403 (otra sede) y 409 (barbero ocupado o bloqueado) llegan con el
        // mensaje D40 del backend; se muestran tal cual en el modal.
        this.errorAsignacion.set(mensajeDeError(err, 'No se pudo asignar el barbero.'));
      },
    });
  }

  iniciarCobro(turno: Turno) {
    this.turnoACobrar.set(turno);
  }

  onCobroExitoso() {
    this.turnoACobrar.set(null);
    this.mensajeAccion.set('Cobro registrado: la cita quedó COMPLETADA.');
    setTimeout(() => this.mensajeAccion.set(null), 4000);
    this.recargar();
  }

  /**
   * F3-05 · en un walk-in el `cliente.id` es el operador, no el atendido. La
   * regla vive en un helper para que la plantilla y el handler no se separen.
   */
  puedeAbrirFicha(turno: Turno | null | undefined): boolean {
    return puedeAbrirFichaDeCliente(turno);
  }

  abrirFicha(turno: Turno | null | undefined) {
    if (!turno || !puedeAbrirFichaDeCliente(turno)) return;
    this.clienteSeleccionado.set(turno.cliente);
  }

  onWalkInCreado() {
    this.mostrarModalWalkIn.set(false);
    this.mensajeAccion.set('Turno walk-in creado. Cóbralo desde su tarjeta para que entre en caja.');
    setTimeout(() => this.mensajeAccion.set(null), 4000);
    this.recargar();
  }
}
