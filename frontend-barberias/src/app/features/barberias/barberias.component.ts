import { Component, OnInit, AfterViewInit, computed, inject, signal, ViewChild, ElementRef } from '@angular/core';
import { UsuariosService } from '../../core/services/usuarios.service';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FormBuilder, ReactiveFormsModule, Validators, type FormGroup } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TenantService } from '../../core/services/tenant.service';
import type {
  ActualizarBarberiaRequest,
  BarberiaResumen,
} from '../../core/services/tenant.service';
import { mensajeDeError } from '../../core/utils/error-message';
import { ConfirmDialogService } from '../../shared/ui/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { AuthService } from '../../auth/auth.service';
import { MiEstadoService } from '../../core/services/mi-estado.service';
import type { MiEstado } from '../../core/services/mi-estado.service';
import { rolEfectivo, type RolSesion } from '../../core/utils/rol';
import { VincularModalComponent } from './components/vincular-modal/vincular-modal.component';
import { SedeCardComponent } from './components/sede-card/sede-card.component';
import { BackgroundRotatorComponent, FondoRotativo } from '../../auth/background-rotator.component';
import { FONDOS_BARBERIA } from '../../core/constants/fondos-barberia';

import { ModalShellComponent } from '../../shared/ui/modal-shell/modal-shell.component';

/**
 * Lo que `UpdateBarberiaDto` acepta, ya normalizado a texto: el teléfono exige
 * `passwordActual` (D27). Se guardan como instantánea para comparar y enviar
 * únicamente lo que cambió.
 */
interface CamposEditables {
  telefono: string;
  ubicacion: string;
  descripcion: string;
  logoUrl: string;
}

@Component({
  selector: 'app-barberias',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    ReactiveFormsModule,
    VincularModalComponent,
    SedeCardComponent,
    BackgroundRotatorComponent,
    ModalShellComponent,
  ],
  template: `
    <div class="relative min-h-screen space-y-8 sm:space-y-10 pb-4">
      <div class="absolute inset-0 z-0 overflow-hidden pointer-events-none" aria-hidden="true">
        <app-background-rotator [fondos]="fondosBarberias" [showIndicators]="true" class="block absolute inset-0"></app-background-rotator>
        <div class="absolute inset-0 bg-gradient-to-r from-[#0d0c0b]/92 via-[#0d0c0b]/55 to-[#0d0c0b]/30"></div>
        <div class="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_0%,rgba(0,0,0,0.55)_100%)]"></div>
      </div>
      <div class="relative z-10 space-y-8 sm:space-y-10">
      
      <!-- Título de la sección -->
      <section class="max-w-6xl mx-auto px-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div class="space-y-2 page-header-velo">
          <!--
            D05 · el ADMINISTRADOR global no está vinculado a ninguna sede: este
            hub no es su «estado vacío», es su consola de supervisión. El
            distintivo lo dice sin que tenga que adivinarlo por el contenido.
          -->
          @if (esSuperadmin()) {
            <span class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px] font-semibold uppercase tracking-wider">
              <i class="pi pi-shield text-[10px]"></i>
              <span>Acceso global · Administrador de plataforma</span>
            </span>
          }

          <h2 class="font-display text-3xl sm:text-4xl text-[#f1d89a] relative text-balance">
            <span class="block w-12 h-px bg-[#c9a35a] mb-3"></span>
            @if (esSuperadmin()) {
              Sedes de la <span class="bg-gradient-to-r from-[#c9a35a] via-[#f1d89a] to-[#c9a35a] bg-clip-text text-transparent">Plataforma</span>
            } @else {
              Tus <span class="bg-gradient-to-r from-[#c9a35a] via-[#f1d89a] to-[#c9a35a] bg-clip-text text-transparent">Barberías</span>
            }
          </h2>

          <p class="text-zinc-400 max-w-2xl text-sm sm:text-base">
            @if (esSuperadmin()) {
              Supervisa y audita cualquier sede del sistema. Elige una para abrir su panel
              administrativo: no necesitas estar vinculado a ella.
            } @else if (userRole() === 'CLIENTE') {
              Elige tu barbería para reservar una cita o vincúlate a una nueva con su código de acceso.
            } @else {
              Gestiona las barberías a las que tienes acceso. Selecciona una para activar tu sesión y acceder al catálogo y agendamiento.
            }
          </p>
        </div>

        <div class="flex items-center gap-3 shrink-0">
          @if (userRole() === 'CLIENTE' && tenantService.barberiasVinculadas().length > 0) {
            <button
              type="button"
              (click)="showVincularModal.set(true)"
              class="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-5 py-2.5 text-sm font-bold text-amber-200 transition-colors hover:bg-amber-500/20"
              aria-label="Vincular con código"
              title="Vincular con código"
            >
              <i class="pi pi-link" aria-hidden="true"></i>
              <span >Vincular con Código</span>
            </button>
          }
          @if (esSuperadmin()) {
            <button
              type="button"
              routerLink="/barberias/nueva"
              class="shrink-0 rounded-xl px-5 py-2.5 text-sm font-bold text-zinc-950 gold-gradient-bg shadow-lg shadow-amber-500/20 transition-all hover:brightness-110"
              aria-label="Crear sede"
              title="Crear sede"
            >
              <i class="pi pi-plus" aria-hidden="true"></i>
              <span>Crear Sede</span>
            </button>
          } @else if (userRole() === 'ADMIN_BARBERIA' && tenantService.barberiasVinculadas().length === 0) {
            <button
              type="button"
              routerLink="/barberias/nueva"
              class="shrink-0 rounded-xl px-5 py-2.5 text-sm font-bold text-zinc-950 gold-gradient-bg shadow-lg shadow-amber-500/20 transition-all hover:brightness-110"
              aria-label="Crear mi barbería"
              title="Crear mi barbería"
            >
              <i class="pi pi-plus" aria-hidden="true"></i>
              <span>Crear mi Barbería</span>
            </button>
          }
        </div>
      </section>

      <!--
        Buscador de sedes (D05). Aparece cuando la lista es larga —el caso del
        superadmin, que ve todas las sedes de la plataforma— y filtra EN LOCAL:
        el universo ya llegó del backend, así que teclear no dispara peticiones.
      -->
      @if (esSuperadmin() || tenantService.barberiasVinculadas().length > 3) {
        <section class="max-w-6xl mx-auto px-4 space-y-3">
          @if (esSuperadmin()) {
            <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar sedes por estado">
              <button type="button" (click)="filtroEstadoSedes.set('activas')"
                      [class]="filtroEstadoSedes() === 'activas'
                        ? 'px-3 py-1.5 rounded-full text-xs font-bold bg-amber-500/20 border border-amber-500/50 text-amber-300'
                        : 'px-3 py-1.5 rounded-full text-xs font-semibold bg-white/5 border border-white/10 text-zinc-400 hover:text-amber-300'">
                Activas
              </button>
              <button type="button" (click)="filtroEstadoSedes.set('suspendidas')"
                      [class]="filtroEstadoSedes() === 'suspendidas'
                        ? 'px-3 py-1.5 rounded-full text-xs font-bold bg-rose-500/20 border border-rose-500/50 text-rose-300'
                        : 'px-3 py-1.5 rounded-full text-xs font-semibold bg-white/5 border border-white/10 text-zinc-400 hover:text-rose-300'">
                Suspendidas
              </button>
              <button type="button" (click)="filtroEstadoSedes.set('todas')"
                      [class]="filtroEstadoSedes() === 'todas'
                        ? 'px-3 py-1.5 rounded-full text-xs font-bold bg-zinc-700/60 border border-zinc-500/50 text-white'
                        : 'px-3 py-1.5 rounded-full text-xs font-semibold bg-white/5 border border-white/10 text-zinc-400 hover:text-white'">
                Todas
              </button>
              @if (filtroEstadoSedes() !== 'activas' || filtro()) {
                <button
                  type="button"
                  (click)="limpiarFiltroSedes()"
                  class="btn-icono rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold text-zinc-400 transition-colors hover:text-amber-400"
                  aria-label="Limpiar filtros de sedes"
                  title="Limpiar filtros"
                >
                  <i class="pi pi-times" aria-hidden="true"></i>
                  <span >Limpiar</span>
                </button>
              }
            </div>
          }
          <div class="relative">
            <i class="pi pi-search absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400 text-sm"></i>
            <input
              #buscarSedes
              type="search"
              [value]="filtro()"
              (input)="alCambiarFiltro($event)"
              (focus)="programarDescarteAutofillFiltro()"
              (click)="programarDescarteAutofillFiltro()"
              (beforeinput)="marcarEscrituraFiltro()"
              (paste)="marcarEscrituraFiltro()"
              (cut)="marcarEscrituraFiltro()"
              (compositionstart)="marcarEscrituraFiltro()"
              id="buscar-sedes-plataforma"
              name="q-buscar-sedes"
              autocomplete="one-time-code"
              inputmode="search"
              autocapitalize="none"
              autocorrect="off"
              spellcheck="false"
              data-lpignore="true"
              placeholder="Buscar sede por nombre, ubicación o código…"
              aria-label="Buscar sede"
              class="w-full bg-zinc-900/60 border border-white/10 rounded-xl pl-11 pr-10 py-3 text-sm text-white placeholder:text-zinc-400 focus:border-amber-500 focus:ring-1 focus:ring-amber-500 transition-colors"
            >
            @if (filtro()) {
              <button
                (click)="filtro.set('')"
                aria-label="Limpiar búsqueda"
                class="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-amber-400 transition-colors">
                <i class="pi pi-times"></i>
              </button>
            }
          </div>
          <p class="mt-2 text-[11px] text-zinc-400" aria-live="polite">
            {{ barberiasVisibles().length }} de {{ sedesBaseFiltro().length }} {{ sedesBaseFiltro().length === 1 ? 'sede' : 'sedes' }}
          </p>
        </section>
      }

      <!-- Aviso tras cerrar un vínculo (E3-12/3) -->
      @if (mensajeExito()) {
        <div class="max-w-6xl mx-auto px-4">
          <div class="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-sm flex items-center gap-2">
            <i class="pi pi-check-circle"></i> {{ mensajeExito() }}
          </div>
        </div>
      }

      <!-- Error de la desvinculación (contrato D40: 422 con reservas en curso, 409 ya cerrado) -->
      @if (miEstado.error()) {
        <div class="max-w-6xl mx-auto px-4">
          <div class="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm flex items-center gap-2">
            <i class="pi pi-exclamation-triangle"></i> {{ miEstado.error() }}
          </div>
        </div>
      }

      <!--
        Error de la selección de sede (hallazgo 2): el backend es quien
        autoriza el cambio —403 de un vínculo pendiente, 404 de una sede sin
        vínculo o caída de red—, así que el fallo deja aquí su mensaje y la
        sede que había sigue siendo la activa.
      -->
      @if (tenantService.error()) {
        <div class="max-w-6xl mx-auto px-4">
          <div class="p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm flex items-center gap-2">
            <i class="pi pi-exclamation-triangle"></i> {{ tenantService.error() }}
          </div>
        </div>
      }

      <!-- Estado de Carga -->
      @if (tenantService.isLoading()) {
        <div class="flex justify-center items-center py-20">
          <i class="pi pi-spin pi-spinner text-4xl text-amber-500"></i>
        </div>
      }

      <!--
        Grid de Barberías (Efecto 3D Tilt).
        H72: la tarjeta vive en SedeCardComponent porque el home del CLIENTE
        pinta la MISMA tarjeta con la lista de GET /mi-estado/barberias.
      -->
      @if (!tenantService.isLoading() && barberiasVisibles().length > 0) {
        <section class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6 max-w-6xl mx-auto px-4">
          @for (barberia of barberiasVisibles(); track barberia.id) {
            <app-sede-card
              [barberia]="barberia"
              [estado]="estadoDe(barberia.id)"
              [esActiva]="barberia.id === tenantService.barberiaActivaId()"
              [verInvitacion]="puedeVerCodigoInvitacion()"
            >
              <!-- Acciones -->
              <div class="flex gap-3">
                @if (esSuperadmin()) {
                  <p class="w-full truncate text-xs text-zinc-400 mb-2">Admin: {{ barberia.responsableNombre || "sin administrador" }}{{ barberia.responsableEstado ? " (" + barberia.responsableEstado + ")" : "" }}</p>
                }
                @if (barberia.id === tenantService.barberiaActivaId()) {
                  <!--
                    T-06 · «Entrar» navegaba por routerLink sin fijar la sede. Para
                    un BARBERO con la sede aún sin activar eso terminaba en el
                    guard de tenant y lo devolvía a este hub: el botón parecía no
                    hacer nada. Ahora la acción fija la sede si hace falta y sólo
                    después abre el panel.
                  -->
                  <button (click)="entrar(barberia.id)"
                          class="flex-1 px-4 py-2.5 rounded-xl text-sm font-bold text-zinc-950 gold-gradient-bg shadow-md shadow-amber-500/20 hover:brightness-110 transition-all flex items-center justify-center gap-2">
                    <i class="pi pi-arrow-right"></i> Entrar
                  </button>
                } @else if (puedeSeleccionar(barberia)) {
                  <!--
                    P3 · el botón queda bloqueado mientras corre el PATCH /select.
                    Antes se podía pulsar dos veces o navegar antes de que el
                    backend fijara la sede: el guard devolvía al hub y parecía que
                    «Seleccionar» no había hecho nada.
                  -->
                  <button (click)="seleccionar(barberia.id)"
                          [disabled]="seleccionandoId() === barberia.id"
                          class="flex-1 px-4 py-2.5 rounded-xl text-sm font-bold text-zinc-950 gold-gradient-bg shadow-md shadow-amber-500/20 hover:scale-105 transition-transform flex items-center justify-center gap-2 disabled:opacity-60 disabled:hover:scale-100 disabled:cursor-wait">
                    <i class="pi" [class]="seleccionandoId() === barberia.id ? 'pi-spin pi-spinner' : 'pi-check-circle'"></i>
                    {{ seleccionandoId() === barberia.id ? 'Seleccionando…' : 'Seleccionar' }}
                  </button>
                } @else {
                  <!--
                    PENDIENTE_APROBACION (D10): la sede no opera todavía para este
                    cliente —/seleccionar responde 403—, así que no se ofrece el
                    botón y se explica por qué.
                  -->
                  <span class="flex-1 px-4 py-2.5 rounded-xl text-xs font-semibold text-amber-300/80 bg-amber-500/10 border border-amber-500/30 flex items-center justify-center gap-2 cursor-default">
                    <i class="pi pi-clock"></i> Esperando aprobación
                  </span>
                }
              </div>

              <!--
                El botón de salida (E3-12/3 · H72). Solo aparece donde el cliente
                TIENE un vínculo consultado —si el backend responde NO_VINCULADO
                no hay nada que cerrar— y nunca sobre una fila ya cerrada (el
                estado se relee tras cada cambio).
              -->
              <!--
                E3-13 · edición directa de la sede. Solo para quien puede
                ejercerla: el ADMINISTRADOR global (cualquier sede) y el
                ADMIN_BARBERIA responsable de ESA sede —el PATCH responde 403
                a cualquier otro, así que el botón no se ofrece en falso—.
              -->
            <div class="flex flex-wrap items-center gap-2 pt-1">
              @if (puedeEditar(barberia)) {
                <button
                  type="button"
                  (click)="abrirEdicion(barberia)"
                  class="btn-icono rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-amber-500/50 hover:text-amber-300"
                  aria-label="Editar datos de la sede"
                  title="Editar datos de la sede"
                >
                  <i class="pi pi-pencil" aria-hidden="true"></i>
                  <span >Editar datos de la sede</span>
                </button>
              }

              <!--
                T-13 · suspender/reactivar la sede. El endpoint
                (PATCH /shops/:shopId/status) ya existía con
                @Roles('ADMINISTRADOR') pero ninguna pantalla lo consumía.
              -->
              @if (esSuperadmin()) {
                <button
                  type="button"
                  (click)="alternarEstadoSede(barberia)"
                  class="rounded-xl px-4 py-2.5 text-xs font-semibold transition-colors"
                  [ngClass]="barberia.estado === 'ACTIVO'
                    ? 'text-rose-300 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20'
                    : 'text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20'"
                  [attr.aria-label]="barberia.estado === 'ACTIVO' ? 'Suspender sede' : 'Reactivar sede'"
                  [title]="barberia.estado === 'ACTIVO' ? 'Suspender sede' : 'Reactivar sede'"
                >
                  <i [class]="barberia.estado === 'ACTIVO' ? 'pi pi-lock' : 'pi pi-lock-open'" aria-hidden="true"></i>
                  <span>{{ barberia.estado === 'ACTIVO' ? 'Suspender sede' : 'Reactivar sede' }}</span>
                </button>
              }

              @if (esSuperadmin()) {
                <button
                  type="button"
                  (click)="abrirTransferencia(barberia)"
                  class="btn-icono rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/20"
                  aria-label="Transferir administración"
                  title="Transferir administración"
                >
                  <i class="pi pi-arrow-right-arrow-left" aria-hidden="true"></i>
                  <span >Transferir administración</span>
                </button>
              }

              @if (esSuperadmin()) {
                <button
                  type="button"
                  (click)="abrirEliminacion(barberia)"
                  class="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-semibold text-rose-400 transition-colors hover:bg-rose-500/20"
                  aria-label="Eliminar definitivamente la sede"
                  title="Eliminar definitivamente"
                >
                  <i class="pi pi-trash" aria-hidden="true"></i>
                  <span>Eliminar definitivamente</span>
                </button>
              }

              @if (puedeDesvincularse(barberia.id)) {
                <button
                  type="button"
                  (click)="abrirDesvinculacion(barberia)"
                  class="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs font-semibold text-rose-400 transition-colors hover:bg-rose-500/20"
                  aria-label="Desvincularme de esta barbería"
                  title="Desvincularme de esta barbería"
                >
                  <i class="pi pi-sign-out" aria-hidden="true"></i>
                  <span>Desvincularme de esta Barbería</span>
                </button>
              }
            </div>
            </app-sede-card>
          }
        </section>
      }

      <!--
        T-13 · sedes suspendidas. Van aparte del hub porque GET /shops solo
        devuelve ACTIVAS: sin esta sección, suspender una sede la hacía
        desaparecer y no había manera de reactivarla desde la interfaz.
      -->
      @if (esSuperadmin() && filtroEstadoSedes() === 'activas' && sedesSuspendidas().length > 0) {
        <section class="max-w-6xl mx-auto px-4 pb-16" aria-label="Sedes suspendidas">
          <div class="rounded-2xl border border-white/10 bg-zinc-900/60 p-5 space-y-4">
            <div class="flex items-start gap-3">
              <i class="pi pi-lock text-rose-300 mt-0.5"></i>
              <div>
                <h3 class="text-sm font-bold text-white">
                  Sedes suspendidas ({{ sedesSuspendidas().length }})
                </h3>
                <p class="text-xs text-zinc-400 mt-1">
                  No operan para clientes ni personal y por eso no aparecen arriba.
                  Reactívalas para devolverlas al listado de sedes activas.
                </p>
              </div>
            </div>

            <ul class="divide-y divide-white/5">
              @for (sede of sedesSuspendidas(); track sede.id) {
                <li class="flex flex-wrap items-center gap-3 py-3">
                  <div class="min-w-0 flex-1">
                    <p class="text-sm font-semibold text-white truncate">{{ sede.nombre }}</p>
                    <p class="text-xs text-zinc-400 truncate">{{ sede.ubicacion }}</p>
                  </div>
                  <span class="px-2.5 py-1 rounded-full bg-rose-500/10 border border-rose-500/30 text-rose-300 text-[10px] font-bold uppercase tracking-wider">
                    Suspendida
                  </span>
                  <button (click)="alternarEstadoSede(sede)"
                          class="px-4 py-2 rounded-xl text-xs font-semibold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 hover:bg-emerald-500/20 transition-colors flex items-center gap-2">
                    <i class="pi pi-lock-open"></i>
                    <span>Reactivar sede</span>
                  </button>
                  <button (click)="abrirEliminacion(sede)"
                          class="px-4 py-2 rounded-xl text-xs font-semibold text-rose-400 bg-rose-500/10 border border-rose-500/30 hover:bg-rose-500/20 transition-colors flex items-center gap-2">
                    <i class="pi pi-trash"></i>
                    <span>Eliminar</span>
                  </button>
                </li>
              }
            </ul>
          </div>
        </section>
      }
      @if (
        !tenantService.isLoading() &&
        tenantService.barberiasVinculadas().length === 0 &&
        filtro().trim().length === 0 &&
        (!esSuperadmin() || filtroEstadoSedes() !== 'suspendidas')
      ) {
        <div class="card max-w-xl mx-auto rounded-3xl border border-amber-500/20 p-8 text-center space-y-5">
          <div class="w-20 h-20 mx-auto rounded-3xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-3xl text-amber-400">
            <i [class]="esSuperadmin() ? 'pi pi-inbox' : 'pi pi-shop'"></i>
          </div>
          @if (esSuperadmin()) {
            <h3 class="text-xl font-bold text-white">No hay sedes activas en la plataforma</h3>
            <p class="text-zinc-400 text-sm">
              No existe ninguna sede en estado activo que supervisar. Cuando una se registre
              aparecerá aquí automáticamente.
            </p>
          } @else {
            <h3 class="text-xl font-bold text-white">No tienes barberías vinculadas</h3>
            <p class="text-zinc-300 text-sm">
              @if (userRole() === 'CLIENTE') {
                Vincula una barbería con su código de acceso para ver su catálogo y agendar tus citas.
              } @else {
                Para comenzar a agendar turnos o gestionar una barbería, necesitas vincularte a una barbería activa con un código de acceso.
              }
            </p>
          }
          <div class="flex justify-center gap-4 pt-4">
            @if (userRole() === 'CLIENTE') {
              <button
                type="button"
                (click)="showVincularModal.set(true)"
                class="rounded-xl px-6 py-3 text-sm font-bold text-zinc-950 gold-gradient-bg shadow-lg transition-all hover:brightness-110"
                aria-label="Vincular con código"
                title="Vincular con código"
              >
                <i class="pi pi-link" aria-hidden="true"></i>
                <span>Vincular con Código</span>
              </button>
            }
            <!-- Nuevo flujo: el admin de barberia crea su sede si no tiene. -->
            @if (userRole() === 'ADMIN_BARBERIA' && tenantService.barberiasVinculadas().length === 0) {
              <button
                type="button"
                routerLink="/barberias/nueva"
                class="rounded-xl px-6 py-3 text-sm font-bold text-zinc-200 card card-hover transition-colors hover:text-amber-400"
                aria-label="Crear mi barbería"
                title="Crear mi barbería"
              >
                <i class="pi pi-plus" aria-hidden="true"></i>
                <span>Crear mi Barbería</span>
              </button>
            }
          </div>
        </div>
      }

      <!-- Búsqueda sin coincidencias: la lista NO está vacía, el filtro sí -->
      @if (
        !tenantService.isLoading() &&
        filtro().trim().length > 0 &&
        barberiasVisibles().length === 0
      ) {
        <div class="max-w-xl mx-auto px-4 text-center space-y-3">
          <i class="pi pi-search text-2xl text-zinc-500"></i>
          <p class="text-sm text-zinc-300">Ninguna sede coincide con «{{ filtro() }}».</p>
          <button
            type="button"
            (click)="filtro.set('')"
            class="btn-icono rounded-lg px-3 py-1.5 text-xs font-semibold text-amber-400 hover:bg-amber-500/10 hover:text-amber-300"
            aria-label="Limpiar búsqueda"
            title="Limpiar búsqueda"
          >
            <i class="pi pi-times" aria-hidden="true"></i>
            <span >Limpiar búsqueda</span>
          </button>
        </div>
      }

      <!-- Sin sedes suspendidas -->
      @if (
        !tenantService.isLoading() &&
        esSuperadmin() &&
        filtroEstadoSedes() === 'suspendidas' &&
        sedesSuspendidas().length === 0
      ) {
        <div class="max-w-xl mx-auto px-4 text-center space-y-3">
          <i class="pi pi-check-circle text-2xl text-emerald-500"></i>
          <p class="text-sm text-zinc-300">No hay sedes suspendidas.</p>
        </div>
      }

      <!-- Modal de eliminación definitiva -->
      @if (barberiaAEliminar(); as objetivo) {
        <app-modal-shell
          [visible]="true"
          titulo="Eliminar sede definitivamente"
          [subtitulo]="objetivo.nombre"
          icono="pi pi-trash"
          tono="peligro"
          [cerrarBloqueado]="eliminandoSede()"
          (cerrar)="cerrarEliminacion()">
          <div class="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300 space-y-2">
            <p>
              Vas a eliminar definitivamente
              <span class="font-semibold">{{ objetivo.nombre }}</span>.
              Esta acción es irreversible: se borran sus servicios, categorías,
              horarios, bloqueos y configuración, y se desvinculan sus usuarios.
            </p>
            @if (objetivo.estado !== 'ACTIVO') {
              <p class="text-rose-200/80">
                Al estar suspendida, también se eliminan sus reservas, pagos y reportes asociados.
              </p>
            }
            <p class="text-rose-200/80">
              Escribe tu contraseña para confirmar.
            </p>
          </div>

          <div class="relative">
            <input
              [type]="mostrarPasswordEliminacionSede() ? 'text' : 'password'"
              [ngModel]="password()"
              (ngModelChange)="onPasswordEliminacionChange($event)"
              placeholder="Tu contraseña"
              autocomplete="current-password"
              class="w-full bg-zinc-900/60 border border-white/10 rounded-xl px-3 py-2 text-sm text-white placeholder:text-zinc-400 focus:border-rose-500 focus:ring-1 focus:ring-rose-500 transition-colors"
            />
            <button type="button" (click)="mostrarPasswordEliminacionSede.set(!mostrarPasswordEliminacionSede())" class="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-300">
              <i class="pi" [ngClass]="mostrarPasswordEliminacionSede() ? 'pi-eye-slash' : 'pi-eye'"></i>
            </button>
          </div>

          @if (errorEliminacion()) {
            <div class="p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-start gap-2">
              <i class="pi pi-exclamation-triangle mt-0.5"></i>
              <span>{{ errorEliminacion() }}</span>
            </div>
          }

          <div modal-footer class="flex gap-3 pt-2 border-t border-zinc-800">
            <button (click)="cerrarEliminacion()"
                    class="flex-1 py-2.5 px-4 rounded-xl text-xs font-medium text-zinc-400 bg-white/5 hover:bg-white/10 transition-colors">
              Cancelar
            </button>
            <button (click)="confirmarEliminacion()"
                    [disabled]="eliminandoSede() || !passwordValida() || verificandoPasswordEliminacion()"
                    class="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-40 transition-all flex items-center justify-center gap-2">
              <i class="pi" [class]="eliminandoSede() ? 'pi-spin pi-spinner' : 'pi-trash'"></i>
              {{ eliminandoSede() ? 'Eliminando…' : 'Eliminar definitivamente' }}
            </button>
          </div>
        </app-modal-shell>
      }

      <!-- Modal de Vinculación -->
      @if (showVincularModal()) {
        <app-vincular-modal (close)="showVincularModal.set(false)"></app-vincular-modal>
      }

      <!--
        Confirmación de la salida (E3-12/3). El cierre es reversible solo
        volviendo a introducir el código de acceso (D21), así que se avisa antes
        de hacerlo y con las consecuencias exactas de D20: el historial y el
        contador de inasistencias NO se borran.
      -->
      @if (barberiaADesvincular(); as objetivo) {
        <app-modal-shell
          [visible]="true"
          titulo="Desvincularme"
          [subtitulo]="objetivo.nombre"
          icono="pi pi-sign-out"
          tono="peligro"
          [cerrarBloqueado]="miEstado.isLoading()"
          (cerrar)="cerrarDesvinculacion()">
          <div class="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300 space-y-2">
            <p>
              Vas a cerrar tu vínculo con
              <span class="font-semibold">{{ objetivo.nombre }}</span>: dejarás de ver su catálogo
              y no podrás reservar en esa sede.
            </p>
            <p class="text-rose-200/80">
              Tu historial y tu contador de inasistencias se conservan (D20/D21). Si vuelves a
              introducir su código de acceso, recuperas la misma vinculación.
            </p>
            @if (estadoDe(objetivo.id)?.estaRestringido) {
              <p class="text-rose-200 font-semibold">
                Esta sede te tiene restringido: desvincularte NO levanta esa restricción.
              </p>
            }
          </div>

          @if (miEstado.error()) {
            <div class="p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-start gap-2">
              <i class="pi pi-exclamation-triangle mt-0.5"></i>
              <span>{{ miEstado.error() }}</span>
            </div>
          }

          <div modal-footer class="flex gap-3 pt-2 border-t border-zinc-800">
            <button (click)="cerrarDesvinculacion()"
                    class="flex-1 py-2.5 px-4 rounded-xl text-xs font-medium text-zinc-400 bg-white/5 hover:bg-white/10 transition-colors">
              Cancelar
            </button>
            <button (click)="confirmarDesvinculacion()" [disabled]="miEstado.isLoading()"
                    class="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-40 transition-all flex items-center justify-center gap-2">
              <i class="pi" [ngClass]="miEstado.isLoading() ? 'pi-spin pi-spinner' : 'pi-user-minus'"></i>
              <span>Sí, desvincularme</span>
            </button>
          </div>
        </app-modal-shell>
      }

      <!--
        Edición de la sede (E3-13 · D26/D27).

        El nombre NO está en el formulario: cambiarlo exige una solicitud
        aprobada por la plataforma y el backend responde 422
        NOMBRE_REQUIERE_SOLICITUD. El teléfono sí, pero pide la contraseña
        actual en cuanto se separa del original: es la regla de D27 y se avisa
        ANTES de enviar, no después del 422.
      -->
      @if (sedeEnEdicion(); as sede) {
        <app-modal-shell
          [visible]="true"
          titulo="Editar sede"
          [subtitulo]="sede.nombre"
          icono="pi pi-pencil"
          [cerrarBloqueado]="guardandoSede()"
          (cerrar)="cerrarEdicion()">
          <form [formGroup]="formEdicion" (ngSubmit)="guardarEdicion()" class="space-y-4" novalidate>
            <div>
              <label for="sede-editar-ubicacion" class="block text-xs font-semibold text-zinc-400 mb-1.5">
                Ubicación
              </label>
              <input
                id="sede-editar-ubicacion"
                formControlName="ubicacion"
                type="text"
                maxlength="500"
                [disabled]="guardandoSede()"
                [attr.aria-invalid]="campoEditInvalido('ubicacion')"
                class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                placeholder="Calle, número, sector"
              >
              @if (campoEditInvalido('ubicacion')) {
                <p role="alert" class="text-[11px] text-red-400 mt-1">
                  La ubicación es obligatoria y admite hasta 500 caracteres.
                </p>
              }
            </div>

            <div>
              <label for="sede-editar-descripcion" class="block text-xs font-semibold text-zinc-400 mb-1.5">
                Descripción
              </label>
              <textarea
                id="sede-editar-descripcion"
                formControlName="descripcion"
                rows="3"
                maxlength="1000"
                [disabled]="guardandoSede()"
                class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors resize-none"
                placeholder="Ambiente, servicios destacados, referencias…"
              ></textarea>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label for="sede-editar-telefono" class="block text-xs font-semibold text-zinc-400 mb-1.5">
                  Teléfono
                </label>
                <input
                  id="sede-editar-telefono"
                  formControlName="telefono"
                  type="tel"
                  inputmode="numeric"
                  autocomplete="tel-national"
                  maxlength="10"
                  (input)="onTelefonoEdicion($event)"
                  [disabled]="guardandoSede()"
                  [attr.aria-invalid]="campoEditInvalido('telefono')"
                  class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                  placeholder="8090000000"
                >
                @if (campoEditInvalido('telefono')) {
                  <p role="alert" class="text-[11px] text-red-400 mt-1">
                    El teléfono debe tener exactamente 10 dígitos.
                  </p>
                }
              </div>

              <div>
                <label for="sede-editar-logo" class="block text-xs font-semibold text-zinc-400 mb-1.5">
                  Logo (URL)
                </label>
                <input
                  id="sede-editar-logo"
                  formControlName="logoUrl"
                  type="url"
                  maxlength="500"
                  [disabled]="guardandoSede()"
                  class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                  placeholder="https://…"
                >
              </div>
            </div>

            @if (cambiaTelefono()) {
              <div class="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 space-y-2">
                <p class="text-[11px] text-amber-200/90 leading-snug">
                  El teléfono es el dato de contacto de la sede: cambiarlo exige tu
                  contraseña actual (D27).
                </p>
                <label for="sede-editar-password" class="block text-xs font-semibold text-zinc-400">
                  Tu contraseña actual
                </label>
                <input
                  id="sede-editar-password"
                  formControlName="passwordActual"
                  type="password"
                  autocomplete="current-password"
                  maxlength="100"
                  [disabled]="guardandoSede()"
                  [attr.aria-invalid]="campoEditInvalido('passwordActual')"
                  class="w-full bg-zinc-950 border border-zinc-700/60 rounded-xl px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-500 disabled:opacity-60 transition-colors"
                  placeholder="••••••••"
                >
                @if (campoEditInvalido('passwordActual')) {
                  <p role="alert" class="text-[11px] text-red-400 mt-1">
                    Escribe tu contraseña actual para cambiar el teléfono.
                  </p>
                }
              </div>
            }

            @if (errorEdicion()) {
              <div class="p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-start gap-2">
                <i class="pi pi-exclamation-triangle mt-0.5"></i>
                <span>{{ errorEdicion() }}</span>
              </div>
            }

            <div class="flex gap-3 pt-2 border-t border-zinc-800">
              <button
                type="button"
                (click)="cerrarEdicion()"
                [disabled]="guardandoSede()"
                class="flex-1 py-2.5 px-4 rounded-xl text-xs font-medium text-zinc-400 bg-white/5 hover:bg-white/10 disabled:opacity-40 transition-colors">
                Cancelar
              </button>
              <button
                type="submit"
                [disabled]="guardandoSede() || !hayCambios()"
                class="flex-1 py-2.5 px-4 rounded-xl text-xs font-bold text-zinc-950 gold-gradient-bg disabled:opacity-40 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2">
                <i class="pi" [ngClass]="guardandoSede() ? 'pi-spin pi-spinner' : 'pi-check'"></i>
                <span>{{ guardandoSede() ? 'Guardando…' : 'Guardar cambios' }}</span>
              </button>
            </div>
          </form>
        </app-modal-shell>
      }

      @if (sedeTransferir()) {
        <app-modal-shell [visible]="true" [title]="'Transferir administración'" (close)="cerrarTransferencia()">
          <div class="space-y-4 text-sm">
            <p class="text-zinc-300">Sede: <span class="font-bold text-white">{{ sedeTransferir()!.nombre }}</span></p>
            <input [(ngModel)]="busquedaAdmin" (ngModelChange)="buscarAdmins($event)" placeholder="Buscar cuenta activa" class="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-white" />
            @if (resultadosAdmin().length) {
              <ul class="space-y-1 max-h-40 overflow-auto">
                @for (u of resultadosAdmin(); track u.id) {
                  <li>
                    <button (click)="adminSeleccionado.set(u)" class="w-full text-left px-3 py-2 rounded-lg hover:bg-zinc-800 text-white">
                      {{ u.nombreCompleto }} — {{ enmascararCorreo(u.correo) }}
                    </button>
                  </li>
                }
              </ul>
            }
            @if (adminSeleccionado()) {
              <div class="p-3 rounded-lg bg-zinc-900 border border-amber-500/30 text-xs">
                <p>Se desactiva el admin actual EN ESTA SEDE (solo pierde el rol en esta sede; su historial se conserva).</p>
                <p>Si la nueva cuenta ya es barbero de la sede, conserva ese rol.</p>
                <p class="font-bold text-white mt-1">Nueva cuenta: {{ adminSeleccionado()!.nombreCompleto }}</p>
              </div>
            }
            <textarea [(ngModel)]="motivoTransfer" placeholder="Motivo (mín. 10 caracteres)" class="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-white"></textarea>
            <input [(ngModel)]="passwordTransfer" type="password" placeholder="Contraseña del admin global" class="w-full px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-white" />
            <div class="flex gap-2">
              <button (click)="cerrarTransferencia()" class="flex-1 px-3 py-2 rounded-lg bg-zinc-800 text-zinc-300">Cancelar</button>
              <button (click)="confirmarTransferencia()" [disabled]="transfiriendo()" class="flex-1 px-3 py-2 rounded-lg bg-amber-500 text-zinc-950 font-bold">
                {{ transfiriendo() ? 'Transfiriendo…' : 'Confirmar' }}
              </button>
            </div>
          </div>
        </app-modal-shell>
      }

    </div>
  `
})
export class BarberiasComponent implements OnInit, AfterViewInit {
  readonly fondosBarberias: FondoRotativo[] = FONDOS_BARBERIA.map((fondo, i) => ({
    ...fondo,
    tint: ['rgba(201,163,90,0.12)', 'rgba(201,163,90,0.10)', 'rgba(201,163,90,0.10)', 'rgba(201,163,90,0.14)'][i] ?? 'rgba(201,163,90,0.10)',
  }));
  protected readonly tenantService = inject(TenantService);
  protected readonly authService = inject(AuthService);
  protected readonly miEstado = inject(MiEstadoService);
  private readonly usuariosService = inject(UsuariosService);
  private readonly router = inject(Router);
  private readonly confirmDialog = inject(ConfirmDialogService);
  private readonly toast = inject(ToastService);

  readonly sedeTransferir = signal<any | null>(null);
  readonly busquedaAdmin = signal('');
  readonly resultadosAdmin = signal<any[]>([]);
  readonly adminSeleccionado = signal<any | null>(null);
  readonly motivoTransfer = signal('');
  readonly passwordTransfer = signal('');
  readonly transfiriendo = signal(false);

  abrirTransferencia(sede: any): void {
    this.sedeTransferir.set(sede);
    this.busquedaAdmin.set('');
    this.resultadosAdmin.set([]);
    this.adminSeleccionado.set(null);
    this.motivoTransfer.set('');
    this.passwordTransfer.set('');
  }
  cerrarTransferencia(): void { this.sedeTransferir.set(null); }
  buscarAdmins(q: string): void {
    this.busquedaAdmin.set(q);
    if (q.trim().length < 2) { this.resultadosAdmin.set([]); return; }
    this.usuariosService.obtenerUsuarios({ busqueda: q, estado: 'ACTIVO' as any, pageSize: 10 }).subscribe({
      next: (r: any) => this.resultadosAdmin.set(r.datos ?? []),
      error: () => this.resultadosAdmin.set([]),
    });
  }
  confirmarTransferencia(): void {
    const sede = this.sedeTransferir();
    const admin = this.adminSeleccionado();
    if (!sede || !admin) return;
    if (this.motivoTransfer().trim().length < 10) { this.toast.error('Motivo mínimo 10 caracteres'); return; }
    this.transfiriendo.set(true);
    this.usuariosService.transferirAdministracion(sede.id, admin.id).subscribe({
      next: () => {
        this.transfiriendo.set(false);
        this.toast.success('Administración transferida');
        this.cerrarTransferencia();
      },
      error: (e: any) => {
        this.transfiriendo.set(false);
        this.toast.error(e?.error?.message || 'Error al transferir');
      },
    });
  }
  enmascararCorreo(correo: string): string {
    if (!correo || !correo.includes('@')) return correo;
    const [u, d] = correo.split('@');
    if (u.length <= 2) return `***@${d}`;
    return `${u.slice(0, 2)}***@${d}`;
  }

  showVincularModal = signal(false);

  /** Buscador de sedes: protección contra autofill del navegador (igual que usuarios). */
  @ViewChild('buscarSedes') private buscarSedesInput?: ElementRef<HTMLInputElement>;
  private intencionEscrituraFiltro = false;
  private intencionEscrituraFiltroTimer?: ReturnType<typeof setTimeout>;
  private temporizadoresAutofillFiltro: ReturnType<typeof setTimeout>[] = [];

  /**
   * P3 · sede cuyo `PATCH /select` está en vuelo. Bloquea el botón para que no
   * se pulse dos veces ni se navegue antes de que el backend fije el contexto.
   */
  readonly seleccionandoId = signal<string | null>(null);

  /** Término del buscador de sedes (D05). Local: no dispara peticiones. */
  readonly filtro = signal('');
  readonly filtroEstadoSedes = signal<'activas' | 'suspendidas' | 'todas'>('activas');

  /** D05 · el rol global se identifica para el distintivo y los textos. */
  readonly esSuperadmin = computed(() => this.userRole() === 'ADMINISTRADOR');

  /**
   * Sedes que pinta el hub: todas, o las que coinciden con la búsqueda.
   *
   * Se compara sin acentos ni mayúsculas sobre nombre, ubicación y código de
   * acceso: son los tres datos con los que el superadmin identifica una sede
   * cuando tiene decenas en el listado.
   */
  readonly sedesBaseFiltro = computed(() => {
    switch (this.filtroEstadoSedes()) {
      case 'suspendidas':
        return this.sedesSuspendidas();
      case 'todas':
        return [...this.tenantService.barberiasVinculadas(), ...this.sedesSuspendidas()];
      default:
        return this.tenantService.barberiasVinculadas();
    }
  });

  readonly barberiasVisibles = computed(() => {
    const termino = this.normalizar(this.filtro());
    const sedes = this.sedesBaseFiltro();

    if (!termino) {
      return sedes;
    }

    return sedes.filter((sede) =>
      [sede.nombre, sede.ubicacion, sede.codigoAcceso]
        .filter(Boolean)
        .some((campo) => this.normalizar(String(campo)).includes(termino)),
    );
  });

  limpiarFiltroSedes(): void {
    this.filtroEstadoSedes.set('activas');
    this.filtro.set('');
  }

  marcarEscrituraFiltro(): void {
    this.intencionEscrituraFiltro = true;
    if (this.intencionEscrituraFiltroTimer) clearTimeout(this.intencionEscrituraFiltroTimer);
    this.intencionEscrituraFiltroTimer = setTimeout(() => {
      this.intencionEscrituraFiltro = false;
      this.intencionEscrituraFiltroTimer = undefined;
    }, 250);
  }

  programarDescarteAutofillFiltro(): void {
    for (const retraso of [50, 300]) {
      this.temporizadoresAutofillFiltro.push(
        setTimeout(() => this.descartarAutofillFiltro(), retraso),
      );
    }
  }

  private descartarAutofillFiltro(): void {
    if (this.intencionEscrituraFiltro) return;
    const input = this.buscarSedesInput?.nativeElement;
    if (input && input.value !== this.filtro()) {
      input.value = this.filtro();
    }
  }

  alCambiarFiltro(event: Event): void {
    const valor = (event.target as HTMLInputElement).value;
    const vieneDelUsuario = this.intencionEscrituraFiltro;
    this.intencionEscrituraFiltro = false;
    if (this.intencionEscrituraFiltroTimer) {
      clearTimeout(this.intencionEscrituraFiltroTimer);
      this.intencionEscrituraFiltroTimer = undefined;
    }
    if (!vieneDelUsuario) {
      this.descartarAutofillFiltro();
      return;
    }
    this.filtro.set(valor);
  }

  private normalizar(texto: string): string {
    return texto
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  /** Sede pendiente de confirmar su salida; `null` cuando no hay modal. */
  readonly barberiaADesvincular = signal<BarberiaResumen | null>(null);
  readonly mensajeExito = signal('');

  /** Sede pendiente de eliminación definitiva. */
  readonly barberiaAEliminar = signal<BarberiaResumen | null>(null);
  readonly password = signal('');
  readonly passwordValida = signal(false);
  readonly verificandoPasswordEliminacion = signal(false);
  private passwordVerifyTimerEliminacion: ReturnType<typeof setTimeout> | null = null;
  private passwordVerifySeqEliminacion = 0;
  private passwordVerifySubEliminacion: { unsubscribe(): void } | null = null;
  readonly nombreConfirmacionEliminacion = this.password;
  readonly mostrarPasswordEliminacionSede = signal(false);
  readonly eliminandoSede = signal(false);
  readonly errorEliminacion = signal<string | null>(null);

  /**
   * T-13 · sedes suspendidas de la plataforma.
   *
   * `GET /shops` excluye las INACTIVAS a propósito (entrar a una sede que no
   * opera acaba en 403/409), pero eso dejaba la suspensión sin vuelta atrás
   * desde la pantalla: la tarjeta desaparecía. Esta lista sale de
   * `GET /shops/all`, el inventario completo, y solo la ve el superadmin.
   */
  readonly sedesSuspendidas = signal<BarberiaResumen[]>([]);

  ngAfterViewInit(): void {
    for (const retraso of [0, 250, 600, 1200]) {
      this.temporizadoresAutofillFiltro.push(
        setTimeout(() => this.descartarAutofillFiltro(), retraso),
      );
    }
  }

  ngOnInit() {
    // El inventario completo no depende del listado de activas: se pide a la
    // vez para no encadenar dos esperas al abrir las sedes.
    this.cargarSedesSuspendidas();
    // D05 · el superadmin no hereda sede: entra al hub a elegir cuál audita.
    this.tenantService
      .cargarBarberias({ autoSeleccionar: !this.esSuperadmin() })
      .subscribe(() => {
        this.cargarEstados();
      });
  }

  /** T-13 · solo el inventario completo distingue una sede suspendida. */
  private cargarSedesSuspendidas(): void {
    if (!this.esSuperadmin()) return;

    this.tenantService.listarSedesPlataforma().subscribe((sedes) => {
      this.sedesSuspendidas.set(sedes.filter((sede) => sede.estado !== 'ACTIVO'));
    });
  }

  /**
   * Mi estado (H54) solo lo sirve el backend al CLIENTE y solo donde hay fila en
   * `cliente_barberias`: una sede sin vínculo responde 403 NO_VINCULADO y el
   * servicio lo traduce a `null`, así que aquí no se pinta nada. Desde H72 la
   * lista del cliente ya trae SOLO sus sedes, así que el contador se pide una vez
   * por sede y todas responden.
   */
  private cargarEstados(): void {
    if (this.userRole() !== 'CLIENTE') {
      return;
    }

    this.miEstado.cargarEstados().subscribe();
  }

  estadoDe(barberiaId: string): MiEstado | null {
    return this.miEstado.estados()[barberiaId] ?? null;
  }

  /** Solo se puede salir de un vínculo que existe y que sigue vivo. */
  puedeDesvincularse(barberiaId: string): boolean {
    const estado = this.estadoDe(barberiaId);
    return (
      this.userRole() === 'CLIENTE' &&
      !!estado &&
      estado.estadoVinculacion !== 'DESVINCULADO'
    );
  }

  abrirDesvinculacion(barberia: BarberiaResumen): void {
    this.miEstado.error.set(null);
    this.barberiaADesvincular.set(barberia);
  }

  cerrarDesvinculacion(): void {
    this.barberiaADesvincular.set(null);
  }

  /**
   * El cierre lo decide el backend: aquí solo se muestra lo que responda. Si la
   * sede tiene reservas en curso responde 422 y el modal se queda abierto con el
   * mensaje del contrato D40, que es lo que el cliente necesita leer.
   *
   * H74 · la purga va en el `next` y ANTES de la recarga: el vínculo ya no existe
   * en el backend, así que mantener la sede en la sesión mientras viaja la
   * petición deja al usuario operando sobre una sede fantasma (cabecera y
   * `x-barberia-id` incluidos). Si la desvinculada era además la ÚLTIMA sede, no
   * hay contexto de barbería que sostener y se vuelve al dashboard raíz.
   */
  confirmarDesvinculacion(): void {
    const objetivo = this.barberiaADesvincular();
    if (!objetivo) {
      return;
    }

    this.miEstado.desvincular(objetivo.id).subscribe({
      next: (resultado) => {
        this.barberiaADesvincular.set(null);
        this.tenantService.purgarBarberia(objetivo.id);
        this.avisar(
          `Te desvinculaste de ${resultado.barberiaNombre}. Te quedan ${resultado.vinculacionesVigentes} barberías vinculadas.`,
        );
        this.tenantService
          .cargarBarberias({ autoSeleccionar: !this.esSuperadmin() })
          .subscribe(() => {
            this.cargarEstados();
            if (this.tenantService.barberiasVinculadas().length === 0) {
              // Purga absoluta: sin sedes no queda nada de un vínculo cerrado en la
              // sesión (ni el estado por sede que alimentaba las tarjetas) y se
              // vuelve al dashboard raíz, fuera del contexto de barbería.
              this.miEstado.limpiar();
              this.router.navigate(['/']);
            }
          });
      },
    });
  }

  private avisar(texto: string): void {
    this.mensajeExito.set(texto);
    setTimeout(() => this.mensajeExito.set(''), 6000);
  }

  // ── E3-13 · edición de la sede ──────────────────────────────────────────

  private readonly fb = inject(FormBuilder);

  /** Sede que se está editando; `null` cuando el modal está cerrado. */
  readonly sedeEnEdicion = signal<BarberiaResumen | null>(null);
  readonly guardandoSede = signal(false);
  readonly errorEdicion = signal<string | null>(null);

  /**
   * Valores de partida. `hayCambios()` y `cambiaTelefono()` comparan contra
   * esto: sin la referencia no se puede saber qué se tocó, y mandar todos los
   * campos haría pasar por cambio de teléfono un simple retoque de descripción
   * —y dispararía la exigencia de contraseña de D27 sin motivo—.
   */
  private readonly originalEdicion = signal<CamposEditables | null>(null);

  readonly formEdicion: FormGroup = this.fb.group({
    // Mismo contrato que `UpdateBarberiaDto`: 10 dígitos exactos, sin formato.
    telefono: ['', [Validators.required, Validators.pattern(/^\d{10}$/)]],
    ubicacion: ['', [Validators.required, Validators.maxLength(500)]],
    descripcion: ['', [Validators.maxLength(1000)]],
    logoUrl: ['', [Validators.maxLength(500)]],
    // Solo se exige cuando el teléfono cambia; el validador se activa al abrir.
    passwordActual: [''],
  });

  /**
   * Solo edita quien puede: el ADMINISTRADOR global sobre cualquier sede —el
   * backend resuelve su alcance— y el ADMIN_BARBERIA que es responsable de ESA
   * sede. Ofrecer el botón al resto sería prometer un 403.
   */
  puedeEditar(barberia: BarberiaResumen): boolean {
    const rol = this.userRole();
    if (rol === 'ADMINISTRADOR') return true;
    if (rol !== 'ADMIN_BARBERIA') return false;
    return barberia.responsableId === this.authService.authState().user?.id;
  }

  abrirEdicion(barberia: BarberiaResumen): void {
    const original: CamposEditables = {
      telefono: barberia.telefono ?? '',
      ubicacion: barberia.ubicacion ?? '',
      descripcion: barberia.descripcion ?? '',
      logoUrl: barberia.logoUrl ?? '',
    };

    this.originalEdicion.set(original);
    this.errorEdicion.set(null);
    this.formEdicion.reset({ ...original, passwordActual: '' });
    this.sedeEnEdicion.set(barberia);
  }

  cerrarEdicion(): void {
    if (this.guardandoSede()) return;
    this.sedeEnEdicion.set(null);
    this.errorEdicion.set(null);
  }

  /** Invalido y ya tocado: mismo criterio que el alta de sede. */
  campoEditInvalido(nombre: string): boolean {
    const control = this.formEdicion.get(nombre);
    return !!control && control.invalid && (control.dirty || control.touched);
  }

  /** Solo dígitos y máximo 10: el backend rechaza cualquier otra cosa con 400. */
  onTelefonoEdicion(event: Event): void {
    const input = event.target as HTMLInputElement;
    const limpio = input.value.replace(/\D/g, '').slice(0, 10);
    if (input.value !== limpio) {
      input.value = limpio;
      this.formEdicion.get('telefono')?.setValue(limpio);
    }
  }

  /** D27 · el teléfono se separó del original: hay que pedir la contraseña. */
  cambiaTelefono(): boolean {
    const original = this.originalEdicion();
    return !!original && this.formEdicion.get('telefono')?.value !== original.telefono;
  }

  /**
   * El botón de guardar solo se habilita si hay algo que mandar. Se comparan los
   * cuatro campos editables; el nombre y el estado ni se envían.
   */
  hayCambios(): boolean {
    const original = this.originalEdicion();
    if (!original) return false;

    const actual = this.formEdicion.getRawValue();
    return (
      (actual.telefono ?? '') !== original.telefono ||
      (actual.ubicacion ?? '').trim() !== original.ubicacion.trim() ||
      (actual.descripcion ?? '').trim() !== original.descripcion.trim() ||
      (actual.logoUrl ?? '').trim() !== original.logoUrl.trim()
    );
  }

  /**
   * `PATCH /shops/:shopId` con SOLO los campos tocados: el `ValidationPipe` usa
   * `forbidNonWhitelisted`, y mandar `nombre`/`estado` —aunque no hayan
   * cambiado— devuelve el 422 de negocio en vez de editar el resto.
   *
   * La contraseña viaja únicamente cuando cambia el teléfono (D27); si falta, el
   * backend responde 422 `PASSWORD_REQUERIDA` y su mensaje se pinta tal cual.
   */
  guardarEdicion(): void {
    const sede = this.sedeEnEdicion();
    const original = this.originalEdicion();
    if (!sede || !original || this.guardandoSede()) return;

    // Si cambia el teléfono, la contraseña pasa a ser obligatoria.
    const password = this.formEdicion.get('passwordActual');
    if (this.cambiaTelefono()) {
      password?.setValidators([Validators.required]);
    } else {
      password?.clearValidators();
    }
    password?.updateValueAndValidity({ emitEvent: false });

    if (this.formEdicion.invalid) {
      this.formEdicion.markAllAsTouched();
      return;
    }

    const valores = this.formEdicion.getRawValue();
    const dto: ActualizarBarberiaRequest = {};

    if ((valores.ubicacion ?? '').trim() !== original.ubicacion.trim()) {
      dto.ubicacion = (valores.ubicacion ?? '').trim();
    }
    if ((valores.descripcion ?? '').trim() !== original.descripcion.trim()) {
      dto.descripcion = (valores.descripcion ?? '').trim();
    }
    if ((valores.logoUrl ?? '').trim() !== original.logoUrl.trim()) {
      dto.logoUrl = (valores.logoUrl ?? '').trim();
    }
    if ((valores.telefono ?? '') !== original.telefono) {
      dto.telefono = valores.telefono;
      dto.passwordActual = valores.passwordActual;
    }

    if (Object.keys(dto).length === 0) {
      this.errorEdicion.set('No has cambiado ningún dato todavía.');
      return;
    }

    this.guardandoSede.set(true);
    this.errorEdicion.set(null);

    this.tenantService.actualizarBarberia(sede.id, dto).subscribe({
      next: (actualizada) => {
        this.guardandoSede.set(false);
        this.sedeEnEdicion.set(null);
        this.originalEdicion.set(null);
        // La tarjeta lee la invitación de su propio objeto de sede, y el
        // `tap` de `actualizarBarberia` ya refresca la lista: no hay caché
        // aparte que invalidar.
        this.avisar(`Sede actualizada: ${actualizada?.nombre ?? sede.nombre}.`);
      },
      error: (err) => {
        // El modal se queda abierto con lo escrito: el mensaje de negocio (422
        // de teléfono o de contraseña) dice qué corregir.
        this.guardandoSede.set(false);
        this.errorEdicion.set(mensajeDeError(err, 'No se pudo actualizar la sede'));
      },
    });
  }

  /**
   * Rol efectivo de la sesión, derivado del helper único (`rolEfectivo`).
   *
   * Antes esta copia local devolvía `CLIENTE` ante una cuenta sin roles, y con
   * eso el hub le ofrecía el modal de vinculación de cliente y disparaba
   * `/mi-estado/membresias` (403) para una cuenta que no tiene ningún rol.
   */
  readonly userRole = computed<RolSesion>(() =>
    rolEfectivo(this.authService.authState().user?.roles),
  );

  puedeVerCodigoInvitacion(): boolean {
    const role = this.userRole();
    return role === 'ADMIN_BARBERIA' || role === 'ADMINISTRADOR';
  }

  /**
   * Solo se puede fijar como activa una sede donde el vínculo OPERA: una
   * `PENDIENTE_APROBACION` responde 403 en `/seleccionar` (D10). El staff no
   * trae `estadoVinculacion` en su listado y sigue viendo «Seleccionar».
   */
  puedeSeleccionar(barberia: BarberiaResumen): boolean {
    return barberia.estadoVinculacion !== 'PENDIENTE_APROBACION';
  }

  rutaEntrar(): string {
    const role = this.userRole();
    if (role === 'ADMINISTRADOR' || role === 'ADMIN_BARBERIA' || role === 'BARBERO') {
      return '/admin/agenda';
    }
    return '/';
  }

  /**
   * T-06 · «Entrar» con la sede ya activa no debe volver a pedir /select (es
   * una escritura), pero sí debe navegar. Si la sede no está activa (BARBERO
   * recién logueado) se fija primero y se navega en el `next` de la selección.
   */
  entrar(id: string): void {
    if (id === this.tenantService.barberiaActivaId()) {
      this.irAlPanel();
      return;
    }
    this.seleccionar(id);
  }

  seleccionar(id: string) {
    // P3 · una sola selección a la vez: el `PATCH /select` es una escritura y
    // navegar antes de que responda deja el contexto sin fijar.
    if (this.seleccionandoId()) return;

    this.seleccionandoId.set(id);
    this.tenantService.seleccionarBarberia(id).subscribe({
      next: () => {
        this.seleccionandoId.set(null);
        this.irAlPanel();
      },
      // Hallazgo 2: si el backend rechaza la selección no se navega y la sede
      // anterior sigue siendo la activa; el mensaje ya queda en
      // `tenantService.error()` y lo muestra el banner de arriba.
      error: () => this.seleccionandoId.set(null),
    });
  }

  /** Destino según rol efectivo: el staff abre la agenda, el cliente el home. */
  private irAlPanel(): void {
    this.router.navigate([this.rutaEntrar()]);
  }

  /**
   * T-13 · suspender o reactivar una sede.
   *
   * Es una operación de plataforma (solo ADMINISTRADOR) y por eso se confirma
   * aparte: suspender deja a la sede sin operar para clientes y personal hasta
   * que se reactive.
   */
  async alternarEstadoSede(barberia: BarberiaResumen): Promise<void> {
    const suspender = barberia.estado === 'ACTIVO';

    const confirmado = await this.confirmDialog.confirm({
      titulo: suspender ? 'Suspender sede' : 'Reactivar sede',
      mensaje: suspender
        ? `«${barberia.nombre}» dejará de operar para sus clientes y su personal. Podrás reactivarla cuando quieras.`
        : `«${barberia.nombre}» volverá a estar disponible para agendar.`,
      textoConfirmar: suspender ? 'Suspender' : 'Reactivar',
      tono: suspender ? 'peligro' : 'primario',
      icono: suspender ? 'pi pi-lock' : 'pi pi-lock-open',
    });
    if (!confirmado) return;

    this.tenantService.cambiarEstadoSede(barberia.id, suspender ? 'INACTIVO' : 'ACTIVO').subscribe({
      next: () => {
        this.toast.success(
          suspender ? 'Sede suspendida.' : 'Sede reactivada.',
          suspender
            ? `${barberia.nombre} pasa a la lista de sedes suspendidas.`
            : barberia.nombre,
        );
        // La sede cambia de lista: se recargan las activas y las suspendidas.
        this.tenantService
          .cargarBarberias({ autoSeleccionar: !this.esSuperadmin(), forzarRecarga: true })
          .subscribe({ error: () => undefined });
        this.cargarSedesSuspendidas();
      },
      error: (err) =>
        this.toast.error(
          mensajeDeError(err, 'No se pudo cambiar el estado de la sede.'),
          'Operación rechazada',
        ),
    });
  }

  abrirEliminacion(barberia: BarberiaResumen): void {
    this.passwordVerifySeqEliminacion += 1;
    this.passwordVerifySubEliminacion?.unsubscribe();
    this.passwordVerifySubEliminacion = null;
    this.errorEliminacion.set(null);
    this.password.set('');
    this.passwordValida.set(false);
    this.verificandoPasswordEliminacion.set(false);
    if (this.passwordVerifyTimerEliminacion) {
      clearTimeout(this.passwordVerifyTimerEliminacion);
      this.passwordVerifyTimerEliminacion = null;
    }
    this.barberiaAEliminar.set(barberia);
  }

  cerrarEliminacion(): void {
    if (this.eliminandoSede()) return;
    this.passwordVerifySeqEliminacion += 1;
    this.passwordVerifySubEliminacion?.unsubscribe();
    this.passwordVerifySubEliminacion = null;
    this.barberiaAEliminar.set(null);
    this.password.set('');
    this.passwordValida.set(false);
    this.verificandoPasswordEliminacion.set(false);
    if (this.passwordVerifyTimerEliminacion) {
      clearTimeout(this.passwordVerifyTimerEliminacion);
      this.passwordVerifyTimerEliminacion = null;
    }
    this.errorEliminacion.set(null);
  }

  onPasswordEliminacionChange(valor: string): void {
    const seq = ++this.passwordVerifySeqEliminacion;
    this.password.set(valor);
    this.passwordValida.set(false);
    this.errorEliminacion.set(null);
    if (this.passwordVerifyTimerEliminacion) {
      clearTimeout(this.passwordVerifyTimerEliminacion);
      this.passwordVerifyTimerEliminacion = null;
    }
    this.passwordVerifySubEliminacion?.unsubscribe();
    this.passwordVerifySubEliminacion = null;
    const recortado = valor.trim();
    if (recortado.length === 0) {
      this.verificandoPasswordEliminacion.set(false);
      return;
    }
    this.verificandoPasswordEliminacion.set(true);
    this.passwordVerifyTimerEliminacion = setTimeout(() => {
      this.passwordVerifySubEliminacion = this.authService.verifyPassword(recortado).subscribe({
        next: () => {
          if (seq !== this.passwordVerifySeqEliminacion) return;
          this.passwordValida.set(true);
          this.verificandoPasswordEliminacion.set(false);
        },
        error: () => {
          if (seq !== this.passwordVerifySeqEliminacion) return;
          this.passwordValida.set(false);
          this.verificandoPasswordEliminacion.set(false);
          this.errorEliminacion.set('Contraseña incorrecta.');
        },
      });
    }, 400);
  }

  confirmarEliminacion(): void {
    const objetivo = this.barberiaAEliminar();
    if (!objetivo) return;
    if (!this.passwordValida()) return;

    this.eliminandoSede.set(true);
    this.errorEliminacion.set(null);
    this.tenantService.eliminarSede(objetivo.id, this.password().trim()).subscribe({
      next: () => {
        this.eliminandoSede.set(false);
        this.barberiaAEliminar.set(null);
        this.password.set('');
        this.tenantService.purgarBarberia(objetivo.id);
        this.filtro.set('');
        this.filtroEstadoSedes.set('activas');
        const inputBusqueda = this.buscarSedesInput?.nativeElement;
        if (inputBusqueda) inputBusqueda.value = '';
        this.avisar(`Sede «${objetivo.nombre}» eliminada definitivamente.`);
        this.tenantService
          .cargarBarberias({ autoSeleccionar: !this.esSuperadmin(), forzarRecarga: true })
          .subscribe(() => {
            this.cargarSedesSuspendidas();
            if (this.tenantService.barberiasVinculadas().length === 0) {
              this.tenantService.setBarberiaActiva(null);
            }
          });
      },
      error: (err) => {
        this.eliminandoSede.set(false);
        this.errorEliminacion.set(mensajeDeError(err, 'No se pudo eliminar la sede.'));
      },
    });
  }
}
