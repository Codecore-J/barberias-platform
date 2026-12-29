import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { mensajeDeError } from '../../../core/utils/error-message';
import { adminActualDe, codigoDeError } from '../../../core/utils/errores';
import {
  ActualizarPersonalRequest,
  InvitarPersonalRequest,
  PersonalService,
  Personal,
} from '../../../core/services/personal.service';
import { HorariosService, ExcepcionHorario } from '../../../core/services/horarios.service';
import { TenantService } from '../../../core/services/tenant.service';
import { PATRON_TELEFONO, sanearTelefono } from '../../../core/utils/telefono.util';

import { ModalShellComponent } from '../../../shared/ui/modal-shell/modal-shell.component';
import { EmptyStateComponent } from '../../../shared/ui/empty-state/empty-state.component';
import { RolLabelPipe } from '../../../shared/pipes/rol-label.pipe';
import { ConfirmDialogService } from '../../../shared/ui/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../../shared/ui/toast/toast.service';
import { AuthService } from '../../../auth/auth.service';

@Component({
  selector: 'app-admin-personal',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, ModalShellComponent, RolLabelPipe, EmptyStateComponent],
  template: `
    <div class="space-y-8 pb-12 animate-fade-in relative z-10">
      <div
        class="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4 relative"
      >
        <div class="space-y-1">
          <div
            class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-semibold uppercase tracking-wider mb-1"
          >
            <i class="pi pi-users text-xs"></i>
            <span>Equipo y personal</span>
          </div>
          <h2
            class="text-2xl sm:text-3xl font-display font-bold text-white tracking-tight text-balance"
          >
            Gestión de <span class="gold-gradient-text">Personal</span>
          </h2>
          <p class="text-zinc-400 text-sm">
            Administra los barberos y staff de tu barbería.
          </p>
        </div>

        @if (puedeMostrarBotonInvitar()) {
          <button
            type="button"
            (click)="invitarMiembro()"
            class="btn-icono px-5 py-2.5 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-[0_5px_20px_rgba(212,175,55,0.2)] transition-all hover:brightness-110"
            aria-label="Invitar miembro"
            title="Invitar miembro"
          >
            <i class="pi pi-user-plus" aria-hidden="true"></i>
            <span class="btn-icono__texto">Invitar Miembro</span>
          </button>
        }
      </div>

      <div
        class="card w-fit max-w-full p-4 sm:p-6 rounded-3xl border border-white/5 space-y-4 relative overflow-hidden"
      >
        <div
          class="absolute -top-24 -right-24 w-48 h-48 bg-amber-500/10 rounded-full blur-3xl"
        ></div>

        @if (cargando()) {
          <div aria-busy="true" class="relative z-10 space-y-4">
            <div class="flex items-center gap-2 text-xs text-zinc-400">
              <i class="pi pi-spin pi-spinner text-amber-400" aria-hidden="true"></i>
              <span>Cargando el personal de la sede…</span>
            </div>
            <div class="flex flex-wrap gap-4">
              @for (tarjeta of [1, 2, 3]; track tarjeta) {
                <div class="w-full sm:w-[320px] bg-white/[0.02] border border-white/5 rounded-2xl p-5 space-y-3">
                  <div class="h-12 w-12 rounded-full bg-white/5"></div>
                  <div class="h-4 w-2/3 rounded bg-white/5"></div>
                  <div class="h-3 w-1/2 rounded bg-white/5"></div>
                </div>
              }
            </div>
          </div>
        } @else {
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 relative z-10">
            @for (miembro of personal(); track miembro.id) {
              <div
                class="w-full bg-zinc-900/50 border border-white/5 hover:border-amber-500/30 transition-all rounded-2xl p-5 flex flex-col gap-3 group"
              >
                <div class="flex justify-between items-start">
                  <div
                    class="w-12 h-12 rounded-full bg-gradient-to-br from-amber-400/20 to-amber-600/20 border border-amber-500/30 flex items-center justify-center text-amber-400 font-bold text-lg"
                  >
                    {{ miembro.nombreCompleto.charAt(0).toUpperCase() }}
                  </div>
                  <div class="flex gap-1">
                    @for (rol of miembro.roles; track rol) {
                      <span
                        class="text-[9px] uppercase tracking-wider font-bold px-2 py-1 rounded-full border border-zinc-700 bg-zinc-800 text-zinc-300"
                      >
                        {{ rol | rolLabel }}
                      </span>
                    }
                  </div>
                </div>

                <div>
                  <div class="flex items-center gap-2 flex-wrap">
                    <h3 class="text-white font-bold text-lg">{{ miembro.nombreCompleto }}</h3>
                    <span
                      class="text-[9px] uppercase tracking-wider font-bold px-2 py-1 rounded-full border"
                      [class.bg-emerald-500/10]="miembro.estadoSede === 'ACTIVO'"
                      [class.text-emerald-300]="miembro.estadoSede === 'ACTIVO'"
                      [class.bg-zinc-700]="miembro.estadoSede === 'INACTIVO'"
                      [class.text-zinc-300]="miembro.estadoSede === 'INACTIVO'"
                    >
                      {{ miembro.estadoSede }}
                    </span>
                  </div>
                  <div class="text-sm text-zinc-400 flex items-center gap-2 mt-1">
                    <i class="pi pi-envelope text-xs"></i> {{ miembro.correo }}
                  </div>
                  <div class="text-sm text-zinc-400 flex items-center gap-2 mt-1">
                    <i class="pi pi-phone text-xs"></i> {{ miembro.telefono || 'Sin teléfono' }}
                  </div>
                </div>

                @if (miembro.roles.includes('ADMIN_BARBERIA') && puedeGestionarPersonal()) {
                  <label class="flex items-center gap-2 text-xs text-zinc-300 mt-2">
                    <input
                      type="checkbox"
                      [checked]="miembro.roles.includes('BARBERO')"
                      (change)="toggleDualAdmin(miembro, $any($event.target).checked)"
                      class="accent-amber-500"
                    />
                    También atiende como barbero
                  </label>
                }

                <div class="mt-auto pt-4 flex justify-end gap-2 border-t border-white/5">
                  @if (puedeGestionarPersonal()) {
                    <button
                      type="button"
                      (click)="editarMiembro(miembro)"
                      [attr.aria-label]="'Editar datos de ' + miembro.nombreCompleto"
                      [title]="'Editar datos de ' + miembro.nombreCompleto"
                      class="btn-icono rounded-lg bg-white/5 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-white/10"
                    >
                      <i class="pi pi-pencil" aria-hidden="true"></i>
                      <span class="btn-icono__texto">Editar</span>
                    </button>
                  }
                  @if (puedeGestionarPersonal()) {
                    <button
                      type="button"
                      (click)="abrirModalExcepcion(miembro)"
                      [attr.aria-label]="'Registrar excepción de horario para ' + miembro.nombreCompleto"
                      [title]="'Registrar excepción de horario para ' + miembro.nombreCompleto"
                      class="btn-icono rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-400 transition-colors hover:bg-amber-500/20"
                    >
                      <i class="pi pi-calendar-times" aria-hidden="true"></i>
                      <span class="btn-icono__texto">Excepción</span>
                    </button>
                  }
                  @if (puedeGestionarPersonal()) {
                    <button
                      type="button"
                      (click)="eliminarMiembro(miembro)"
                      [attr.aria-label]="'Desactivar a ' + miembro.nombreCompleto + ' en esta sede'"
                      [title]="'Desactivar a ' + miembro.nombreCompleto + ' en esta sede'"
                      class="btn-icono rounded-lg bg-white/5 px-3 py-2 text-xs font-medium text-zinc-300 transition-colors hover:bg-red-400/10 hover:text-red-300"
                    >
                      <i class="pi pi-user-minus" aria-hidden="true"></i>
                      <span class="btn-icono__texto">Quitar</span>
                    </button>
                  }
                </div>
              </div>
            } @empty {
              <div class="w-full sm:w-[448px]">
              <app-empty-state
                icono="pi pi-users"
                titulo="No hay personal registrado en esta barbería aún"
                descripcion="Invita a los barberos y staff de la sede para que aparezcan en la agenda."
                [accionLabel]="puedeMostrarBotonInvitar() ? 'Invitar Miembro' : ''"
                accionIcono="pi pi-user-plus"
                (accion)="invitarMiembro()"
              ></app-empty-state>
              </div>
            }
          </div>
        }
      </div>

      <!-- Modal Excepción -->
      <app-modal-shell
        [visible]="modalAbierto()"
        titulo="Nueva Excepción"
        [subtitulo]="'Para ' + (barberoSeleccionado()?.nombreCompleto ?? '')"
        icono="pi pi-calendar-plus"
        (cerrar)="cerrarModal()"
      >
        <div class="space-y-4">
          <div>
            <label
              for="personal-excepcion-fecha"
              class="block text-xs font-medium text-zinc-400 mb-1"
            >
              Fecha
            </label>
            <input
              id="personal-excepcion-fecha"
              type="date"
              [(ngModel)]="excepcionModel.fecha"
              class="w-full bg-zinc-950 border border-white/5 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-amber-500/50 transition-colors"
            />
          </div>

          <div>
            <label
              for="personal-excepcion-tipo"
              class="block text-xs font-medium text-zinc-400 mb-1"
            >
              Tipo de Excepción
            </label>
            <select
              id="personal-excepcion-tipo"
              [(ngModel)]="excepcionModel.tipo"
              class="w-full bg-zinc-950 border border-white/5 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-amber-500/50 transition-colors"
            >
              <option value="CERRADA">Día Libre Completo</option>
              <option value="HORARIO_ESPECIAL">Horario Especial (Parcial)</option>
            </select>
          </div>

          @if (excepcionModel.tipo === 'HORARIO_ESPECIAL') {
            <div class="grid grid-cols-2 gap-4">
              <div>
                <label
                  for="personal-excepcion-inicio"
                  class="block text-xs font-medium text-zinc-400 mb-1"
                  >
                  Hora Inicio
                </label>
                <input
                  id="personal-excepcion-inicio"
                  type="time"
                  [(ngModel)]="excepcionModel.horaInicio"
                  class="w-full bg-zinc-950 border border-white/5 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-amber-500/50 transition-colors"
                />
              </div>
              <div>
                <label
                  for="personal-excepcion-fin"
                  class="block text-xs font-medium text-zinc-400 mb-1"
                  >
                  Hora Fin
                </label>
                <input
                  id="personal-excepcion-fin"
                  type="time"
                  [(ngModel)]="excepcionModel.horaFin"
                  class="w-full bg-zinc-950 border border-white/5 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-amber-500/50 transition-colors"
                />
              </div>
            </div>
          }

          <div>
            <label
              for="personal-excepcion-motivo"
              class="block text-xs font-medium text-zinc-400 mb-1"
            >
              Motivo (Opcional)
            </label>
            <input
              id="personal-excepcion-motivo"
              type="text"
              [(ngModel)]="excepcionModel.motivo"
              placeholder="Ej. Cita médica, Vacaciones..."
              class="w-full bg-zinc-950 border border-white/5 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-amber-500/50 transition-colors"
            />
          </div>
        </div>

        <div modal-footer class="flex gap-3 pt-4 border-t border-white/5">
          <button
            (click)="cerrarModal()"
            class="flex-1 py-3 px-4 rounded-xl font-medium text-zinc-400 bg-white/5 hover:bg-white/10 transition-colors"
          >
            Cancelar
          </button>
          <button
            (click)="guardarExcepcion()"
            class="flex-1 py-3 px-4 rounded-xl font-bold text-zinc-950 bg-gradient-to-r from-amber-400 to-amber-600 hover:brightness-110 transition-all shadow-[0_0_15px_rgba(251,191,36,0.3)]"
          >
            <i class="pi pi-check mr-2"></i>Guardar
          </button>
        </div>
      </app-modal-shell>

      <!-- Alta y edición de personal -->
      <app-modal-shell
        [visible]="formularioPersonalAbierto()"
        [titulo]="
          modoFormulario() === 'invitar'
            ? 'Invitar miembro de personal'
            : 'Editar miembro de personal'
        "
        [subtitulo]="
          modoFormulario() === 'editar'
            ? (miembroSeleccionado()?.nombreCompleto ?? null)
            : 'Asignación para ' + (tenantService.nombreBarberiaActiva() || 'la sede activa')
        "
        icono="pi pi-users"
        ancho="lg"
        [cerrarBloqueado]="guardandoPersonal()"
        (cerrar)="cerrarFormularioPersonal()
        "
      >
        @if (modoFormulario() === 'invitar') {
          <form
            [formGroup]="formularioInvitacion"
            (ngSubmit)="guardarInvitacion()"
            class="space-y-4"
            novalidate
          >
            <div>
              <label
                for="personal-invitar-nombre"
                class="block text-xs font-medium text-zinc-300 mb-1"
                >
                Nombre completo
              </label>
              <input
                id="personal-invitar-nombre"
                type="text"
                formControlName="nombreCompleto"
                autocomplete="name"
                required
                aria-required="true"
                [attr.aria-invalid]="campoInvalido(formularioInvitacion, 'nombreCompleto')"
                [attr.aria-describedby]="
                  campoInvalido(formularioInvitacion, 'nombreCompleto')
                    ? 'personal-invitar-nombre-error'
                    : null
                "
                class="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-amber-500/60"
              />
              @if (campoInvalido(formularioInvitacion, 'nombreCompleto')) {
                <p id="personal-invitar-nombre-error" class="mt-1 text-xs text-rose-300">
                  Escribe el nombre completo.
                </p>
              }
            </div>
            <div>
              <label
                for="personal-invitar-correo"
                class="block text-xs font-medium text-zinc-300 mb-1"
                >
                Correo electrónico
              </label>
              <input
                id="personal-invitar-correo"
                type="email"
                formControlName="correo"
                autocomplete="email"
                required
                aria-required="true"
                (input)="alCambiarCorreoInvitacion()"
                [attr.aria-invalid]="campoInvalido(formularioInvitacion, 'correo')"
                [attr.aria-describedby]="
                  campoInvalido(formularioInvitacion, 'correo')
                    ? 'personal-invitar-correo-error'
                    : null
                "
                class="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-amber-500/60"
              />
              @if (campoInvalido(formularioInvitacion, 'correo')) {
                <p id="personal-invitar-correo-error" class="mt-1 text-xs text-rose-300">
                  Escribe un correo electrónico válido.
                </p>
              }
            </div>
            <div class="grid sm:grid-cols-2 gap-4">
              <div>
                <label
                  for="personal-invitar-telefono"
                  class="block text-xs font-medium text-zinc-300 mb-1"
                >
                Teléfono (10 dígitos)
                </label>
                <input
                  id="personal-invitar-telefono"
                  type="tel"
                  inputmode="numeric"
                  formControlName="telefono"
                  autocomplete="tel"
                  maxlength="10"
                  required
                  aria-required="true"
                  (input)="onTelefonoInput($event, formularioInvitacion)"
                  [attr.aria-invalid]="campoInvalido(formularioInvitacion, 'telefono')"
                  [attr.aria-describedby]="
                    campoInvalido(formularioInvitacion, 'telefono')
                      ? 'personal-invitar-telefono-error'
                      : null
                  "
                  class="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-amber-500/60"
                />
                @if (campoInvalido(formularioInvitacion, 'telefono')) {
                  <p id="personal-invitar-telefono-error" class="mt-1 text-xs text-rose-300">
                    El teléfono debe tener 10 dígitos.
                  </p>
                }
              </div>
              <div>
                <label
                  for="personal-invitar-rol"
                  class="block text-xs font-medium text-zinc-300 mb-1"
                >
                Rol de sede
                </label>
                <select
                  id="personal-invitar-rol"
                  formControlName="rolNombre"
                  required
                  aria-required="true"
                  (change)="alCambiarRolInvitacion()"
                  class="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-amber-500/60"
                >
                  <option value="BARBERO">Barbero</option>
                  <option value="ADMIN_BARBERIA">Administrador de sede</option>
                </select>
              </div>
            </div>

            <!--
              Fase 2 · cuenta dual (dueño que corta pelo). Solo aplica al invitar
              como barbero: con el flag el backend AÑADE el vínculo sin retirar el
              rol de administrador de la sede.
            -->
            @if (invitaComoBarbero) {
              <div class="p-3 rounded-xl bg-amber-500/5 border border-amber-500/20">
                <label
                  for="personal-invitar-conservar-admin"
                  class="flex items-start gap-3 cursor-pointer"
                >
                  <input
                    id="personal-invitar-conservar-admin"
                    type="checkbox"
                    formControlName="conservarRolAdministrador"
                    aria-describedby="personal-invitar-conservar-admin-ayuda"
                    class="mt-0.5 h-4 w-4 shrink-0 rounded border-white/20 bg-zinc-950 accent-amber-500"
                  />
                  <span class="text-xs text-zinc-200">
                    Conservar rol de administrador de la sede
                  </span>
                </label>
                <p
                  id="personal-invitar-conservar-admin-ayuda"
                  class="mt-1.5 ml-7 text-[11px] text-zinc-400"
                >
                  @if (avisoCuentaAdmin(); as aviso) {
                    {{ aviso }} Márcala para añadir el rol de barbero sin quitarle el de dueño.
                  } @else {
                    Márcala si esta persona ya administra la sede: se añadirá el rol de barbero y
                    conservará el de administrador. Sin marcarla, la invitación se rechaza para no
                    retirarle el rol de dueño por accidente.
                  }
                </p>
              </div>
            }
            <div>
              <label
                for="personal-invitar-password"
                class="block text-xs font-medium text-zinc-300 mb-1"
                >
                Contraseña inicial
              </label>
              <input
                id="personal-invitar-password"
                type="password"
                formControlName="password"
                autocomplete="new-password"
                required
                aria-describedby="personal-invitar-password-ayuda"
                [attr.aria-invalid]="campoInvalido(formularioInvitacion, 'password')"
                class="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-amber-500/60"
              />
              <p id="personal-invitar-password-ayuda" class="mt-1 text-xs text-zinc-400">
                Mínimo 8 caracteres, con al menos una letra y un número. Comparte la clave inicial
                de forma segura.
              </p>
            </div>
            @if (adminConflictoSede(); as adminConflicto) {
              <div role="alert" class="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-sm space-y-2">
                <p>
                  Esta sede ya cuenta con el administrador {{ adminConflicto.correo }}
                  ({{ adminConflicto.nombreCompleto }}). ¿Quieres reemplazarlo?
                </p>
                <div class="flex gap-2">
                  <button
                    type="button"
                    (click)="cerrarFormularioPersonal()"
                    class="flex-1 py-2 rounded-lg text-xs font-medium text-zinc-300 bg-white/5 hover:bg-white/10"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    (click)="confirmarReemplazoAdmin()"
                    [disabled]="guardandoPersonal()"
                    class="flex-1 py-2 rounded-lg text-xs font-bold text-zinc-950 bg-amber-500 hover:bg-amber-400 disabled:opacity-50"
                  >
                    {{ guardandoPersonal() ? 'Reemplazando…' : 'Confirmar reemplazo' }}
                  </button>
                </div>
              </div>
            } @else if (errorPersonal()) {
              <p role="alert" class="text-sm text-rose-300">{{ errorPersonal() }}</p>
            }
            <div modal-footer class="flex gap-3 pt-4 border-t border-white/5">
              <button
                type="button"
                (click)="cerrarFormularioPersonal()"
                class="flex-1 py-3 rounded-xl font-medium text-zinc-300 bg-white/5 hover:bg-white/10 disabled:opacity-50"
                [disabled]="guardandoPersonal()"
              >
                Cancelar
              </button>
              <button
                type="submit"
                [disabled]="formularioInvitacion.invalid || guardandoPersonal()"
                class="flex-1 py-3 rounded-xl font-bold text-zinc-950 bg-gradient-to-r from-amber-400 to-amber-600 disabled:opacity-50"
              >
                {{ guardandoPersonal() ? 'Creando cuenta…' : 'Crear miembro' }}
              </button>
            </div>
          </form>
        } @else {
          <form
            [formGroup]="formularioEdicion"
            (ngSubmit)="guardarEdicionPersonal()
            "
            class="space-y-4"
            novalidate
          >
            <div>
              <label
                for="personal-editar-nombre"
                class="block text-xs font-medium text-zinc-300 mb-1"
                >
                Nombre completo
              </label>
              <input
                id="personal-editar-nombre"
                type="text"
                [value]="miembroSeleccionado()?.nombreCompleto ?? ''"
                readonly
                autocomplete="name"
                aria-describedby="personal-editar-nombre-ayuda"
                class="w-full bg-zinc-950/70 border border-white/10 rounded-xl px-4 py-3 text-zinc-400 cursor-not-allowed"
              />
              <p id="personal-editar-nombre-ayuda" class="mt-1 text-xs text-zinc-400">
                Este dato pertenece a la cuenta global y no se modifica desde una sede.
              </p>
            </div>
            <div class="grid sm:grid-cols-3 gap-4">
              <div>
                <label
                  for="personal-editar-telefono"
                  class="block text-xs font-medium text-zinc-300 mb-1"
                >
                Teléfono (10 dígitos)
                </label>
                <input
                  id="personal-editar-telefono"
                  type="tel"
                  inputmode="numeric"
                  [value]="miembroSeleccionado()?.telefono ?? ''"
                  readonly
                  autocomplete="tel"
                  aria-describedby="personal-editar-telefono-ayuda"
                  class="w-full bg-zinc-950/70 border border-white/10 rounded-xl px-4 py-3 text-zinc-400 cursor-not-allowed"
                />
                <p id="personal-editar-telefono-ayuda" class="mt-1 text-xs text-zinc-400">
                  El teléfono pertenece a la cuenta global y no se modifica desde una sede.
                </p>
              </div>
              <div>
                <label
                  for="personal-editar-estado"
                  class="block text-xs font-medium text-zinc-300 mb-1"
                >
                Estado en esta sede
                </label>
                <select
                  id="personal-editar-estado"
                  formControlName="estado"
                  class="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-amber-500/60"
                >
                  <option value="ACTIVO">Activo</option>
                  <option value="INACTIVO">Inactivo</option>
                </select>
              </div>
              <div>
                <label
                  for="personal-editar-rol"
                  class="block text-xs font-medium text-zinc-300 mb-1"
                >
                Rol de sede
                </label>
                <select
                  id="personal-editar-rol"
                  formControlName="rolNombre"
                  class="w-full bg-zinc-950 border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-amber-500/60"
                >
                  <option value="BARBERO">Barbero</option>
                  <option value="ADMIN_BARBERIA">Administrador de sede</option>
                </select>
              </div>
            </div>
            @if (errorPersonal()) {
              <p role="alert" class="text-sm text-rose-300">{{ errorPersonal() }}</p>
            }
            <div modal-footer class="flex gap-3 pt-4 border-t border-white/5">
              <button
                type="button"
                (click)="cerrarFormularioPersonal()"
                class="flex-1 py-3 rounded-xl font-medium text-zinc-300 bg-white/5 hover:bg-white/10 disabled:opacity-50"
                [disabled]="guardandoPersonal()"
              >
                Cancelar
              </button>
              <button
                type="submit"
                [disabled]="formularioEdicion.invalid || guardandoPersonal()"
                class="flex-1 py-3 rounded-xl font-bold text-zinc-950 bg-gradient-to-r from-amber-400 to-amber-600 disabled:opacity-50"
              >
                {{ guardandoPersonal() ? 'Guardando…' : 'Guardar cambios' }}
              </button>
            </div>
          </form>
        }
      </app-modal-shell>
    </div>
  `,
})
export class AdminPersonalComponent implements OnInit {
  private tenantService = inject(TenantService);
  private authService = inject(AuthService);
  private personalService = inject(PersonalService);
  private horariosService = inject(HorariosService);
  private confirmDialog = inject(ConfirmDialogService);
  private toast = inject(ToastService);

  personal = signal<Personal[]>([]);
  cargando = signal(true);

  readonly puedeGestionarPersonal = computed(() => {
    const roles = this.authService.authState().user?.roles ?? [];
    // El ADMINISTRADOR global supervisa en solo lectura aunque tenga también el
    // rol ADMIN_BARBERIA en la sede seleccionada: no invita, edita ni quita.
    return roles.includes('ADMIN_BARBERIA') && !roles.includes('ADMINISTRADOR');
  });

  private readonly fb = inject(FormBuilder);
  readonly formularioInvitacion = this.fb.group({
    nombreCompleto: ['', [Validators.required, Validators.maxLength(150)]],
    correo: ['', [Validators.required, Validators.email, Validators.maxLength(150)]],
    telefono: ['', [Validators.required, Validators.pattern(PATRON_TELEFONO)]],
    password: [
      '',
      [
        Validators.required,
        Validators.minLength(8),
        Validators.maxLength(72),
        Validators.pattern(/^(?=.*[A-Za-z])(?=.*\d).+$/),
      ],
    ],
    rolNombre: ['BARBERO' as 'BARBERO' | 'ADMIN_BARBERIA', Validators.required],
    /**
     * Fase 2 · dueño que corta pelo.
     *
     * Sin marcar, invitar como BARBERO a una cuenta que ya administra la sede
     * devuelve `409 ADMIN_NO_SE_DEGRADA`; marcada, el backend AÑADE el vínculo de
     * barbero y conserva el de administrador.
     */
    conservarRolAdministrador: [false],
  });
  readonly formularioEdicion = this.fb.group({
    estado: ['ACTIVO' as 'ACTIVO' | 'INACTIVO', Validators.required],
    rolNombre: ['BARBERO' as 'BARBERO' | 'ADMIN_BARBERIA', Validators.required],
  });
  formularioPersonalAbierto = signal(false);
  modoFormulario = signal<'invitar' | 'editar'>('invitar');
  guardandoPersonal = signal(false);
  errorPersonal = signal<string | null>(null);
  adminConflictoSede = signal<{ id: string; correo: string; nombreCompleto: string } | null>(null);
  reemplazandoAdmin = signal(false);
  miembroSeleccionado = signal<Personal | null>(null);
  /** Aviso de que el correo escrito ya administra esta sede. */
  avisoCuentaAdmin = signal<string | null>(null);

  /** La casilla de conservación solo tiene sentido al invitar como barbero. */
  get invitaComoBarbero(): boolean {
    return this.formularioInvitacion.get('rolNombre')?.value !== 'ADMIN_BARBERIA';
  }

  /**
   * Si el correo pertenece a alguien que ya administra la sede, la casilla queda
   * marcada por defecto: es el caso del dueño que también corta pelo, y evita que
   * su primer intento termine en `409 ADMIN_NO_SE_DEGRADA`.
   */
  alCambiarCorreoInvitacion(): void {
    const correo = (this.formularioInvitacion.get('correo')?.value ?? '').trim().toLowerCase();
    const admin = correo
      ? this.personal().find(
          (miembro) =>
            miembro.correo.toLowerCase() === correo && miembro.roles.includes('ADMIN_BARBERIA'),
        )
      : undefined;

    this.avisoCuentaAdmin.set(
      admin ? `${admin.nombreCompleto} ya administra esta sede.` : null,
    );
    if (admin) {
      this.formularioInvitacion.get('conservarRolAdministrador')?.setValue(true);
    }
  }

  /** Cambiar a administrador deja la casilla sin sentido: se apaga. */
  alCambiarRolInvitacion(): void {
    if (!this.invitaComoBarbero) {
      this.formularioInvitacion.get('conservarRolAdministrador')?.setValue(false);
    }
  }

  // Estado del Modal
  modalAbierto = signal(false);
  barberoSeleccionado = signal<Personal | null>(null);
  excepcionModel: Partial<ExcepcionHorario> = {
    tipo: 'CERRADA',
    fecha: '',
    horaInicio: '',
    horaFin: '',
    motivo: '',
  };

  // Nueva propiedad para botón de invitar - admin global siempre puede invitar
  readonly puedeMostrarBotonInvitar = computed(() => {
    const roles = this.authService.authState().user?.roles ?? [];
    // Solo el ADMIN_BARBERIA de la sede invita personal; el global supervisa en solo lectura.
    return roles.includes('ADMIN_BARBERIA') && !roles.includes('ADMINISTRADOR');
  });

  ngOnInit() {
    this.cargarPersonal();
  }

  cargarPersonal() {
    const barberia = this.tenantService.barberiaActiva();
    if (!barberia) {
      // Si no hay sede activa y es admin global, intentamos cargar personal
      // mostrando un mensaje o permitiendo la operación transversal
      this.cargando.set(false);
      // Para admin global sin sede, mostramos mensaje informativo
      return;
    }

    this.personalService.obtenerPersonal(barberia.id).subscribe({
      next: (data) => {
        this.personal.set(data);
        this.cargando.set(false);
      },
      error: () => {
        this.cargando.set(false);
      },
    });
  }

  toggleDualAdmin(miembro: Personal, activar: boolean): void {
    const dto = activar
      ? { rolNombre: 'BARBERO' as const, conservarRolAdministrador: true }
      : { quitarRolBarbero: true };
    this.personalService.actualizarMiembro(miembro.id, dto).subscribe({
      next: (actualizado) => {
        this.personal.set(
          this.personal().map((p) => (p.id === miembro.id ? actualizado : p)),
        );
        this.toast.success(
          activar
            ? 'El administrador también atiende como barbero.'
            : 'Se quitó el rol de barbero.',
          'Equipo',
        );
      },
      error: (err) => {
        this.toast.error(
          err?.error?.mensaje ?? 'No se pudo actualizar el rol dual.',
          'Equipo',
        );
      },
    });
  }

  abrirModalExcepcion(barbero: Personal) {
    this.barberoSeleccionado.set(barbero);
    this.excepcionModel = {
      tipo: 'CERRADA',
      fecha: this.hoyLocal(),
      horaInicio: '',
      horaFin: '',
      motivo: '',
    };
    this.modalAbierto.set(true);
  }

  cerrarModal() {
    this.modalAbierto.set(false);
    this.barberoSeleccionado.set(null);
  }

  /** Día de HOY como etiqueta `YYYY-MM-DD` en la zona del navegador. */
  private hoyLocal(): string {
    const ahora = new Date();
    const mes = String(ahora.getMonth() + 1).padStart(2, '0');
    const dia = String(ahora.getDate()).padStart(2, '0');
    return `${ahora.getFullYear()}-${mes}-${dia}`;
  }

  guardarExcepcion() {
    const barberia = this.tenantService.barberiaActiva();
    const barbero = this.barberoSeleccionado();
    if (!barberia || !barbero) return;

    if (!this.excepcionModel.fecha) {
      this.toast.warning('La fecha es obligatoria para registrar la excepción.', 'Falta un dato');
      return;
    }

    if (
      this.excepcionModel.tipo === 'HORARIO_ESPECIAL' &&
      (!this.excepcionModel.horaInicio || !this.excepcionModel.horaFin)
    ) {
      this.toast.warning(
        'Debes definir hora de inicio y fin para un horario especial.',
        'Falta un dato',
      );
      return;
    }

    this.horariosService
      .agregarExcepcionBarbero(barberia.id, barbero.id, this.excepcionModel as ExcepcionHorario)
      .subscribe({
        next: () => {
          this.toast.success(
            'La excepción quedó guardada en el horario del barbero.',
            'Excepción guardada',
          );
          this.cerrarModal();
        },
        error: (err) => {
          console.error('Error al guardar la excepción', err);
        },
      });
  }

  invitarMiembro() {
    if (!this.puedeGestionarPersonal()) return;
    this.modoFormulario.set('invitar');
    this.miembroSeleccionado.set(null);
    this.errorPersonal.set(null);
    this.formularioInvitacion.reset({
      nombreCompleto: '',
      correo: '',
      telefono: '',
      password: '',
      rolNombre: 'BARBERO',
      conservarRolAdministrador: false,
    });
    this.avisoCuentaAdmin.set(null);
    this.formularioPersonalAbierto.set(true);
  }

  editarMiembro(miembro: Personal) {
    if (!this.puedeGestionarPersonal()) return;
    this.modoFormulario.set('editar');
    this.miembroSeleccionado.set(miembro);
    this.errorPersonal.set(null);
    this.formularioEdicion.reset({
      estado: miembro.estadoSede ?? 'ACTIVO',
      rolNombre: miembro.roles.includes('ADMIN_BARBERIA') ? 'ADMIN_BARBERIA' : 'BARBERO',
    });
    this.formularioPersonalAbierto.set(true);
  }

  /** Deja en el control solo los dígitos del teléfono. */
  onTelefonoInput(evento: Event, formulario: FormGroup): void {
    const input = evento.target as HTMLInputElement;
    const limpio = sanearTelefono(input.value);
    if (input.value === limpio) return;

    input.value = limpio;
    formulario.get('telefono')?.setValue(limpio, { emitEvent: false });
  }

  campoInvalido(formulario: FormGroup, nombre: string): boolean {
    const control = formulario.get(nombre);
    return !!control && control.invalid && (control.dirty || control.touched);
  }

  cerrarFormularioPersonal(): void {
    if (this.guardandoPersonal()) return;
    this.formularioPersonalAbierto.set(false);
    this.miembroSeleccionado.set(null);
    this.errorPersonal.set(null);
    this.adminConflictoSede.set(null);
    this.reemplazandoAdmin.set(false);
  }

  guardarInvitacion(): void {
    if (this.formularioInvitacion.invalid || this.guardandoPersonal()) {
      this.formularioInvitacion.markAllAsTouched();
      return;
    }
    const barberia = this.tenantService.barberiaActiva();
    if (!barberia) {
      // Para admin global sin sede, permitimos la invitación pero mostramos aviso
      this.toast.warning('No hay sede activa seleccionada. El personal se asignará globalmente.', 'Sede requerida');
      // Continuamos igual - el servicio manejará el caso global
    }
    const { conservarRolAdministrador, ...resto } =
      this.formularioInvitacion.getRawValue() as InvitarPersonalRequest;
    const dto: InvitarPersonalRequest = {
      ...resto,
      nombreCompleto: resto.nombreCompleto.trim(),
      correo: resto.correo.trim(),
      // Se envía explícito solo para BARBERO: al invitar como administrador el
      // backend no lo mira, y el DTO lo declara opcional.
      ...(resto.rolNombre === 'BARBERO'
        ? { conservarRolAdministrador: conservarRolAdministrador === true }
        : {}),
      ...(this.reemplazandoAdmin()
        ? { reemplazarAdminActual: true }
        : {}),
    };
    this.guardandoPersonal.set(true);
    this.errorPersonal.set(null);
    this.personalService.invitarMiembro(dto).subscribe({
      next: (miembro) => {
        this.guardandoPersonal.set(false);
        this.adminConflictoSede.set(null);
        this.reemplazandoAdmin.set(false);
        this.personal.update((actual) => [...actual, miembro]);
        this.cerrarFormularioPersonal();
        this.toast.success(
          `${miembro.nombreCompleto} ya forma parte del personal de la sede.`,
          'Miembro creado',
        );
      },
      error: (err) => this.manejarErrorInvitacion(err),
    });
  }

  /**
   * Fase 2 · errores propios de la invitación.
   *
   * `ADMIN_NO_SE_DEGRADA` no es un fallo del usuario, es una confirmación que
   * falta: se marca la casilla y se explica qué hacer, en vez de dejar el
   * formulario en un 409 del que no se sale. `SEDE_YA_TIENE_ADMIN` sí bloquea
   * (la sede no admite un segundo dueño) y se nombra al dueño actual.
   */
  private manejarErrorInvitacion(err: unknown): void {
    this.guardandoPersonal.set(false);
    const codigo = codigoDeError(err);

    if (codigo === 'ADMIN_NO_SE_DEGRADA') {
      this.formularioInvitacion.get('conservarRolAdministrador')?.setValue(true);
      const mensaje =
        'Esta cuenta ya administra la sede. Marca «Conservar rol de administrador de la sede» y vuelve a enviar para añadir el rol de barbero sin quitarle el de dueño.';
      this.errorPersonal.set(mensaje);
      this.toast.warning(mensaje, 'Rol de dueño en riesgo');
      return;
    }

    if (codigo === 'SEDE_YA_TIENE_ADMIN') {
      const admin = adminActualDe(err);
      this.adminConflictoSede.set(admin);
      const mensaje = admin
        ? `Esta sede ya cuenta con el administrador ${admin.correo} (${admin.nombreCompleto}). ¿Quieres reemplazarlo?`
        : mensajeDeError(err, 'La sede ya tiene un administrador activo.');
      this.errorPersonal.set(mensaje);
      return;
    }

    this.manejarErrorPersonal(err, 'No se pudo crear el miembro.');
  }

  confirmarReemplazoAdmin(): void {
    if (this.guardandoPersonal()) return;
    this.reemplazandoAdmin.set(true);
    this.guardarInvitacion();
  }

  guardarEdicionPersonal(): void {
    if (this.formularioEdicion.invalid || this.guardandoPersonal()) {
      this.formularioEdicion.markAllAsTouched();
      return;
    }
    const barberia = this.tenantService.barberiaActiva();
    const miembro = this.miembroSeleccionado();
    if (!barberia || !miembro) return;
    const dto = this.formularioEdicion.getRawValue() as ActualizarPersonalRequest;
    this.guardandoPersonal.set(true);
    this.errorPersonal.set(null);
    this.personalService.actualizarMiembro(miembro.id, dto).subscribe({
      next: (actualizado) => {
        this.guardandoPersonal.set(false);
        this.personal.update((actual) =>
          actual.map((item) => (item.id === actualizado.id ? actualizado : item)),
        );
        this.cerrarFormularioPersonal();
        this.toast.success(
          `Se guardaron los cambios de ${actualizado.nombreCompleto}.`,
          'Personal actualizado',
        );
      },
      error: (err) => this.manejarErrorPersonal(err, 'No se pudieron guardar los cambios.'),
    });
  }

  private manejarErrorPersonal(err: any, respaldo: string): void {
    this.guardandoPersonal.set(false);
    const mensaje = mensajeDeError(err, respaldo);
    this.errorPersonal.set(mensaje);
    this.toast.error(mensaje, 'No se pudo guardar');
  }

  async eliminarMiembro(miembro: Personal): Promise<void> {
    const confirmado = await this.confirmDialog.confirm({
      titulo: 'Desactivar en esta sede',
      mensaje: `${miembro.nombreCompleto} dejará de operar y de aparecer en la agenda de esta sede. Su cuenta y sus asignaciones en otras sedes no cambiará.`,
      textoConfirmar: 'Desactivar',
      tono: 'peligro',
      icono: 'pi pi-user-minus',
    });
    if (!confirmado) return;

    const barberia = this.tenantService.barberiaActiva();
    if (!barberia) return;
    const dto: ActualizarPersonalRequest = {
      estado: 'INACTIVO',
      rolNombre: miembro.roles.includes('ADMIN_BARBERIA') ? 'ADMIN_BARBERIA' : 'BARBERO',
    };
    this.personalService.actualizarMiembro(miembro.id, dto).subscribe({
      next: (actualizado) => {
        this.personal.update((actual) =>
          actual.map((item) => (item.id === actualizado.id ? actualizado : item)),
        );
        this.toast.success(
          `${miembro.nombreCompleto} quedó inactivo en esta sede.`,
          'Personal desactivado',
        );
      },
      error: (err) => {
        const mensaje = mensajeDeError(err, 'No se pudo desactivar al miembro.');
        this.toast.error(mensaje, 'No se pudo desactivar');
      },
    });
  }
}