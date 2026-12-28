import { ETIQUETA_ROL, RolSesion, rolEfectivo } from '../../core/utils/rol.js';
import { Component, DestroyRef, inject, OnInit, signal, HostListener } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../../auth/auth.service';
import { TenantService } from '../../core/services/tenant.service';
import { NotificationService } from '../../core/services/notification.service';
import { AvisosReservaService } from '../../core/services/avisos-reserva.service';
import { RefrescoService } from '../../core/services/refresco.service';
import { AdminShellComponent } from './admin-shell/admin-shell.component';
import { FondoRotativoComponent } from '../ui/fondo-rotativo/fondo-rotativo.component';

@Component({
  selector: 'app-layout',
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive, AdminShellComponent, FondoRotativoComponent],
  template: `
    <div class="relative min-h-screen bg-obsidian text-zinc-100 overflow-x-hidden">
      <!-- Fondo real de barbería + overlay oscuro para legibilidad -->
      <div class="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <app-fondo-rotativo [opacidad]="0.24" />
        <div class="absolute inset-0 bg-gradient-to-b from-obsidian/95 via-obsidian/85 to-obsidian/95"></div>
        <!-- Luces ambientales de profundidad -->
        <div class="absolute -top-40 left-1/2 -translate-x-1/2 w-[700px] h-[350px] bg-gradient-to-b from-amber-500/15 via-amber-600/5 to-transparent rounded-full blur-3xl"></div>
        <div class="absolute top-1/3 -left-32 w-80 h-80 bg-amber-500/8 rounded-full blur-3xl"></div>
        <div class="absolute bottom-10 -right-32 w-96 h-96 bg-amber-400/8 rounded-full blur-3xl"></div>
        
        <!-- Malla de cuadrícula tridimensional sutil -->
        <div class="absolute inset-0 opacity-[0.025]"
             style="background-image: linear-gradient(#d4af37 1px, transparent 1px), linear-gradient(90deg, #d4af37 1px, transparent 1px); background-size: 50px 50px;">
        </div>
      </div>

      @if (esStaff()) {
        <!--
          T-14 · el panel de administración usa un sidebar lateral colapsable.
          El staff NO pierde ninguna ruta: las entradas del menú son las mismas
          que declara app.routes.ts, con sus guards intactos.
        -->
        <app-admin-shell [(colapsado)]="sidebarColapsado" (cerrarSesion)="onLogout()" />
      } @else {
      <!-- NAVBAR FLOTANTE GLASSMORPHISM -->
      <header class="app-header fixed top-4 left-0 right-0 px-3 sm:px-6 lg:px-8 max-w-7xl mx-auto transition-all duration-300">
        <nav class="card rounded-2xl px-3 py-2.5 sm:px-6 sm:py-3 flex items-center justify-between gap-2 border border-amber-500/20 shadow-2xl backdrop-blur-xl">
          
          <!-- BRAND / LOGO -->
          <a routerLink="/" class="flex min-w-0 items-center rounded-2xl focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950" aria-label="Imperial Barbers, ir al inicio">
            <img
              src="img/brand/logo-256.png"
              alt=""
              width="256"
              height="246"
              class="h-10 sm:h-11 w-auto shrink-0 drop-shadow-[0_4px_12px_rgba(0,0,0,0.55)] group-hover:scale-105 transition-transform duration-300"
            />
          </a>

          <!-- BADGE DE BARBERÍA ACTIVA (CENTRO) -->
          <div class="hidden md:flex items-center">
            @if (tenantService.barberiaActiva(); as barberia) {
              <div class="flex items-center gap-2 bg-zinc-900/80 border border-amber-500/30 rounded-full px-3.5 py-1.5 shadow-inner">
                <span class="relative flex h-2.5 w-2.5">
                  <span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span class="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
                </span>
                <span class="text-xs font-semibold text-zinc-200 truncate max-w-[160px] lg:max-w-[220px]">
                  {{ barberia.nombre }}
                </span>
                <a
                  routerLink="/barberias"
                  class="ml-1 grid h-7 w-7 place-items-center rounded-lg text-amber-400 transition-colors hover:bg-amber-500/10 hover:text-amber-200"
                  aria-label="Cambiar de sede"
                  title="Cambiar de sede"
                >
                  <i class="pi pi-arrow-right-arrow-left text-xs" aria-hidden="true"></i>
                </a>
              </div>
            } @else {
              <a routerLink="/barberias" class="flex items-center gap-2 bg-amber-950/40 border border-amber-500/40 rounded-full px-3.5 py-1.5 hover:bg-amber-900/50 transition-colors">
                <i class="pi pi-exclamation-circle text-amber-400 text-xs"></i>
                <span class="text-xs font-medium text-amber-200">
                  Seleccionar Barbería
                </span>
              </a>
            }
          </div>

          <!-- ENLACES DE NAVEGACIÓN DESKTOP SEGÚN ROL -->
          <div class="hidden lg:flex items-center gap-1 xl:gap-2">
            @if (userRole() === 'CLIENTE') {
              <a routerLink="/" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30" [routerLinkActiveOptions]="{ exact: true }"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-home mr-1.5 text-xs text-amber-400/80"></i>Volver al inicio
              </a>
              <a routerLink="/catalogo" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-list mr-1.5 text-xs text-amber-400/80"></i>Catálogo
              </a>
              <a routerLink="/reservas/nueva" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3.5 py-1.5 rounded-lg text-xs font-bold text-amber-300 bg-gradient-to-r from-amber-500/20 to-amber-600/20 border border-amber-500/40 hover:from-amber-500/30 hover:to-amber-600/30 hover:shadow-lg hover:shadow-amber-500/20 transition-all">
                <i class="pi pi-calendar-plus mr-1.5 text-xs"></i>Agendar Cita
              </a>
              <a routerLink="/reservas/mis-reservas" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-history mr-1.5 text-xs text-amber-400/80"></i>Mis Citas
              </a>
            }

            @if (userRole() === 'BARBERO') {
              <a routerLink="/admin/agenda" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-calendar mr-1.5 text-xs text-amber-400/80"></i>Mi Agenda
              </a>
              <a routerLink="/barbero/servicios" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-briefcase mr-1.5 text-xs text-amber-400/80"></i>Mis Servicios
              </a>
              <a routerLink="/barbero/horarios" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-clock mr-1.5 text-xs text-amber-400/80"></i>Mi Horario
              </a>
              <a routerLink="/admin/servicios" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-list mr-1.5 text-xs text-amber-400/80"></i>Catálogo de Sede
              </a>
              <a routerLink="/catalogo" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-list mr-1.5 text-xs text-amber-400/80"></i>Catálogo
              </a>
            }

            @if (userRole() === 'ADMIN_BARBERIA') {
              <a routerLink="/admin/agenda" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-calendar mr-1.5 text-xs text-amber-400/80"></i>Agenda
              </a>
              <!-- E3-12: Sedes y Equipo ocultos en V1 (único responsable) -->
              <a routerLink="/admin/personal" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all" *ngIf="userRole() !== 'ADMINISTRADOR'">
                <i class="pi pi-users mr-1.5 text-xs text-amber-400/80"></i>Equipo
              </a>
              <!-- Catálogo: servicios y categorías viven juntos porque son la misma
                   tarea (montar la carta de la sede). Antes Categorías estaba escondida
                   en Configuración y Servicios repetido en tres sitios del menú. -->
              <div class="relative" (mouseenter)="catalogoDropdownOpen.set(true)" (mouseleave)="catalogoDropdownOpen.set(false)">
                <button type="button"
                        (click)="catalogoDropdownOpen.update((v) => !v)"
                        aria-haspopup="true"
                        [attr.aria-expanded]="catalogoDropdownOpen()"
                        class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all flex items-center gap-1">
                  <i class="pi pi-briefcase text-xs text-amber-400/80"></i>Catálogo
                  <i class="pi pi-chevron-down text-[9px] text-zinc-400"></i>
                </button>
                @if (catalogoDropdownOpen()) {
                  <div class="absolute left-0 top-full mt-1 w-72 card rounded-xl p-1.5 border border-amber-500/20 shadow-2xl z-50 animate-in fade-in duration-150">
                    <a routerLink="/admin/servicios" routerLinkActive="bg-zinc-800/60"
                       (click)="catalogoDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-list text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Servicios</span>
                        <span class="text-[10px] text-zinc-400">Catálogo, combos y precios</span>
                      </span>
                    </a>
                    <a routerLink="/admin/categorias" routerLinkActive="bg-zinc-800/60"
                       (click)="catalogoDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-tags text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Categorías</span>
                        <span class="text-[10px] text-zinc-400">Taxonomía donde publican los barberos</span>
                      </span>
                    </a>
                  </div>
                }
              </div>
              <a routerLink="/admin/analiticas" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-chart-bar mr-1.5 text-xs text-amber-400/80"></i>Analíticas
              </a>
              <!-- Dropdown Configuración: solo ajustes de la sede, sin catálogo -->
              <div class="relative" (mouseenter)="configDropdownOpen.set(true)" (mouseleave)="configDropdownOpen.set(false)">
                <button class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all flex items-center gap-1">
                  <i class="pi pi-sliders-h text-xs text-amber-400/80"></i>Configuración
                  <i class="pi pi-chevron-down text-[9px] text-zinc-400"></i>
                </button>
                @if (configDropdownOpen()) {
                  <div class="absolute left-0 top-full mt-1 w-72 card rounded-xl p-1.5 border border-amber-500/20 shadow-2xl z-50 animate-in fade-in duration-150">
                    <a routerLink="/admin/horarios" (click)="configDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-clock text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Horarios</span>
                        <span class="text-[10px] text-zinc-400">Apertura, cierres y bloqueos</span>
                      </span>
                    </a>
                    <a routerLink="/admin/propuestas-horario" (click)="configDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-inbox text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Propuestas de horario</span>
                        <span class="text-[10px] text-zinc-400">Cambios de hora propuestos por los clientes</span>
                      </span>
                    </a>
                    <a routerLink="/admin/tickets" (click)="configDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-receipt text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Pagos</span>
                        <span class="text-[10px] text-zinc-400">Cobros, historial y anulaciones</span>
                      </span>
                    </a>
                    <a routerLink="/admin/solicitudes-cambio" (click)="configDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-send text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Solicitudes de cambio</span>
                        <span class="text-[10px] text-zinc-400">Nombre y responsable: estado de lo propuesto</span>
                      </span>
                    </a>
                    <a routerLink="/admin/clientes-restringidos" (click)="configDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-shield text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Clientes restringidos</span>
                        <span class="text-[10px] text-zinc-400">Bloqueos por inasistencias y su levantamiento</span>
                      </span>
                    </a>
                  </div>
                }
              </div>
            }

            @if (userRole() === 'ADMINISTRADOR') {
              <!-- ADMINISTRADOR Global: solo lectura en catálogo, usuarios, auditoría y aprobaciones -->
              <a routerLink="/admin/usuarios" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-id-card mr-1.5 text-xs text-amber-400/80"></i>Usuarios
              </a>
              <a routerLink="/barberias" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-building mr-1.5 text-xs text-amber-400/80"></i>Barberías
              </a>
              <a routerLink="/admin/vinculaciones" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-user-plus mr-1.5 text-xs text-amber-400/80"></i>Vinculaciones
              </a>
              <a routerLink="/admin/analiticas" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-chart-bar mr-1.5 text-xs text-amber-400/80"></i>Analíticas
              </a>
              <a routerLink="/admin/agenda" routerLinkActive="text-amber-400 bg-amber-500/10 border-amber-500/30"
                 class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all">
                <i class="pi pi-calendar mr-1.5 text-xs text-amber-400/80"></i>Agenda de Sede
              </a>
              <!-- Dropdown Configuración -->
              <div class="relative" (mouseenter)="configDropdownOpen.set(true)" (mouseleave)="configDropdownOpen.set(false)">
                <button class="px-3 py-1.5 rounded-lg text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-white/5 border border-transparent transition-all flex items-center gap-1">
                  <i class="pi pi-sliders-h text-xs text-amber-400/80"></i>Configuración
                  <i class="pi pi-chevron-down text-[9px] text-zinc-400"></i>
                </button>
                @if (configDropdownOpen()) {
                  <div class="absolute left-0 top-full mt-1 w-72 card rounded-xl p-1.5 border border-amber-500/20 shadow-2xl z-50 animate-in fade-in duration-150">
                    <a routerLink="/admin/horarios" (click)="configDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-clock text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Horarios</span>
                        <span class="text-[10px] text-zinc-400">Apertura, excepciones y bloqueos</span>
                      </span>
                    </a>
                    <a routerLink="/admin/propuestas-horario" (click)="configDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-inbox text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Propuestas de horario</span>
                        <span class="text-[10px] text-zinc-400">Bandeja de cambios de hora pendientes</span>
                      </span>
                    </a>
                    <a routerLink="/admin/servicios" (click)="configDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-list text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Servicios</span>
                        <span class="text-[10px] text-zinc-400">Catálogo, combos y precios</span>
                      </span>
                    </a>
                    <a routerLink="/admin/antecedentes" (click)="configDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-shield text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Antecedentes</span>
                        <span class="text-[10px] text-zinc-400">Reportes del equipo pendientes</span>
                      </span>
                    </a>
                    <a routerLink="/admin/tickets" (click)="configDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-receipt text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Pagos</span>
                        <span class="text-[10px] text-zinc-400">Cobros, historial y auditoría</span>
                      </span>
                    </a>
                    <a routerLink="/admin/solicitudes-cambio" (click)="configDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-send text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Solicitudes de cambio</span>
                        <span class="text-[10px] text-zinc-400">Resolver nombre y responsable de las sedes</span>
                      </span>
                    </a>
                    <a routerLink="/admin/clientes-restringidos" (click)="configDropdownOpen.set(false)"
                       class="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-zinc-800/60 transition-colors group">
                      <i class="pi pi-shield text-amber-400/80 mt-0.5"></i>
                      <span class="flex flex-col">
                        <span class="text-xs font-semibold text-zinc-200 group-hover:text-amber-300">Clientes restringidos</span>
                        <span class="text-[10px] text-zinc-400">Lista negra local de la sede activa</span>
                      </span>
                    </a>
                  </div>
                }
              </div>
            }
          </div>

          <!-- ACCIONES DERECHA: NOTIFICACIONES & PERFIL -->
          <div class="flex items-center gap-2 sm:gap-3">
            
            <!-- CAMPANA DE NOTIFICACIONES -->
            <div class="relative">
              <button type="button" (click)="toggleNotifications()" aria-label="Ver notificaciones" [attr.aria-expanded]="notificationsDropdownOpen()" aria-haspopup="true" class="relative w-9 h-9 shrink-0 rounded-xl bg-zinc-900/80 border border-zinc-700/60 hover:border-amber-500/40 flex items-center justify-center text-zinc-300 hover:text-amber-400 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950">
                <i class="pi pi-bell text-sm"></i>
                @if (notificationService.noLeidasCount() > 0) {
                  <span class="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 bg-amber-500 text-[#09090b] text-[10px] font-extrabold rounded-full flex items-center justify-center leading-none shadow-[0_0_0_2px_#0d0d11]">
                    {{ notificationService.noLeidasCount() }}
                  </span>
                }
              </button>

              <!-- Dropdown Notificaciones -->
              @if (notificationsDropdownOpen()) {
                <div data-testid="notificaciones-panel" class="panel-solid fixed right-4 top-20 z-[80] w-[min(20rem,calc(100vw-2rem))] sm:absolute sm:right-0 sm:top-auto sm:mt-3 sm:w-96 rounded-2xl p-4 border border-amber-500/30 shadow-2xl animate-in fade-in slide-in-from-top-2 duration-200">
                  <div class="flex items-center justify-between pb-3 border-b border-zinc-800">
                    <span class="font-display font-semibold text-sm text-zinc-200">Notificaciones</span>
                    <button
                      type="button"
                      (click)="marcarTodasComoLeidas()"
                      class="btn-icono h-7 w-7 rounded-lg text-amber-400 hover:bg-amber-500/10 hover:text-amber-200"
                      aria-label="Marcar todas las notificaciones como leídas"
                      title="Marcar todo leído"
                    >
                      <i class="pi pi-check-double" aria-hidden="true"></i>
                      <span class="btn-icono__texto text-[11px] font-medium">Marcar todo leído</span>
                    </button>
                  </div>
                  <div class="mt-3 max-h-64 overflow-y-auto space-y-2">
                    @if (cargandoNotificaciones()) {
                      <div class="py-6 text-center text-xs text-zinc-400 space-y-1.5" role="status" aria-live="polite">
                        <i class="pi pi-spin pi-spinner text-2xl text-amber-400 block" aria-hidden="true"></i>
                        <p class="font-semibold text-zinc-200">Cargando notificaciones</p>
                        <p class="text-[11px] text-zinc-400">Buscando avisos de tus citas y pagos…</p>
                      </div>
                    } @else if (notificationService.notificaciones().length === 0) {
                      <div class="py-6 text-center text-xs space-y-2">
                        <div class="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-400">
                          <i class="pi pi-bell text-base" aria-hidden="true"></i>
                        </div>
                        <p class="font-semibold text-zinc-200">Estás al día</p>
                        <p class="text-[11px] text-zinc-400">
                          Aquí verás los avisos de tus citas, cobros y cambios de estado.
                        </p>
                        <button
                          type="button"
                          (click)="recargarNotificaciones()"
                          class="btn-icono rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] font-semibold text-amber-300 transition-colors hover:bg-amber-500/20"
                          aria-label="Actualizar notificaciones"
                          title="Actualizar notificaciones"
                        >
                          <i class="pi pi-refresh" aria-hidden="true"></i>
                          <span class="btn-icono__texto">Actualizar</span>
                        </button>
                      </div>
                    } @else {
                      @for (item of notificationService.notificaciones(); track item.id) {
                        <div (click)="marcarComoLeida(item)" 
                             class="p-2.5 rounded-xl border transition-all text-xs cursor-pointer"
                             [ngClass]="item.leido ? 'bg-zinc-900/40 border-zinc-800/50 opacity-70' : 'bg-zinc-900/80 border-amber-500/30 hover:bg-zinc-800'">
                          <p class="font-semibold" [ngClass]="item.leido ? 'text-zinc-400' : 'text-amber-300'">
                            {{ item.titulo }}
                            @if (!item.leido) {
                              <span class="inline-block w-2 h-2 bg-amber-500 rounded-full ml-1"></span>
                            }
                          </p>
                          <p class="text-[11px] mt-0.5" [ngClass]="item.leido ? 'text-zinc-400' : 'text-zinc-300'">{{ item.mensaje }}</p>
                        </div>
                      }
                    }
                  </div>
                </div>
              }
            </div>

            <!-- PERFIL DE USUARIO / CERRAR SESIÓN -->
            <div class="relative">
              <button type="button" (click)="toggleProfileMenu()" aria-label="Abrir menú de perfil" [attr.aria-expanded]="profileDropdownOpen()" aria-haspopup="true" class="flex shrink-0 items-center gap-2 p-1 sm:p-1.5 rounded-xl bg-zinc-900/80 border border-zinc-700/60 hover:border-amber-500/40 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950">
                <div class="w-7 h-7 rounded-lg bg-gradient-to-tr from-amber-600 to-amber-300 flex items-center justify-center text-zinc-950 font-bold text-xs shadow-md">
                  {{ userInitials() }}
                </div>
                <div class="hidden sm:flex flex-col text-left pr-1">
                  <span class="text-xs font-semibold text-zinc-200 truncate max-w-[100px] leading-tight">
                    {{ userName() }}
                  </span>
                  <span class="text-[10px] text-amber-400/90 font-medium">
                    {{ userRoleLabel() }}
                  </span>
                </div>
                <i class="pi pi-chevron-down text-[10px] text-zinc-400 hidden sm:block"></i>
              </button>

              <!-- Dropdown Perfil -->
              @if (profileDropdownOpen()) {
                <div class="absolute right-0 mt-3 w-56 card rounded-2xl p-2 border border-amber-500/30 shadow-2xl z-50">
                  <div class="px-3 py-2 border-b border-zinc-800 text-xs text-zinc-400">
                    Conectado como <strong class="text-zinc-200">{{ userEmail() }}</strong>
                  </div>
                  <div class="p-1 space-y-1">
                    @if (gestionaBarberias()) {
                      <a routerLink="/barberias" (click)="profileDropdownOpen.set(false)" class="flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-zinc-800/60 rounded-xl transition-colors">
                        <i class="pi pi-building text-amber-400 text-xs"></i>Gestionar Barberías
                      </a>
                    } @else if (userRole() === 'CLIENTE' || userRole() === 'SIN_ROL') {
                      <a routerLink="/barberias" (click)="profileDropdownOpen.set(false)" class="flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-zinc-800/60 rounded-xl transition-colors">
                        <i class="pi pi-link text-amber-400 text-xs"></i>Vincularme a una barbería
                      </a>
                    } @else if (userRole() === 'BARBERO') {
                      <a routerLink="/admin/agenda" (click)="profileDropdownOpen.set(false)" class="flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-zinc-800/60 rounded-xl transition-colors">
                        <i class="pi pi-calendar text-amber-400 text-xs"></i>Mi Agenda
                      </a>
                      <a routerLink="/barbero/servicios" (click)="profileDropdownOpen.set(false)" class="flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-zinc-300 hover:text-amber-400 hover:bg-zinc-800/60 rounded-xl transition-colors">
                        <i class="pi pi-briefcase text-amber-400 text-xs"></i>Mis Servicios
                      </a>
                    }
                    <button type="button" (click)="onLogout()" class="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-rose-400 hover:text-rose-300 hover:bg-rose-950/30 rounded-xl transition-colors text-left" aria-label="Cerrar sesión" title="Cerrar sesión">
                      <i class="pi pi-sign-out text-rose-400 text-xs" aria-hidden="true"></i>Cerrar Sesión
                    </button>
                  </div>
                </div>
              }
            </div>

            <!-- BOTÓN HAMBURGUESA MOBILE -->
            <button type="button" (click)="toggleMobileMenu()" aria-label="Abrir menú de navegación" [attr.aria-expanded]="mobileMenuOpen()" class="lg:hidden w-9 h-9 shrink-0 rounded-xl bg-zinc-900/80 border border-zinc-700/60 flex items-center justify-center text-zinc-300 hover:text-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950">
              <i [class]="mobileMenuOpen() ? 'pi pi-times' : 'pi pi-bars'" class="text-sm"></i>
            </button>

          </div>
        </nav>

        <!-- MENÚ DESPLEGABLE MOBILE -->
        @if (mobileMenuOpen()) {
          <div class="lg:hidden mt-2 card rounded-2xl p-4 border border-amber-500/30 shadow-2xl z-50 animate-in fade-in duration-200">
            <!-- Barbería activa en mobile -->
            <div class="pb-3 border-b border-zinc-800 mb-3">
              @if (tenantService.barberiaActiva(); as barberia) {
                <div class="flex items-center justify-between gap-3 text-xs">
                  <span class="text-zinc-400">Barbería activa:</span>
                  <span class="font-bold text-amber-300 text-right break-words">{{ barberia.nombre }}</span>
                </div>
              } @else {
                <a routerLink="/barberias" (click)="mobileMenuOpen.set(false)" class="flex items-center justify-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300">
                  <i class="pi pi-building"></i>Elegir una barbería
                </a>
              }
            </div>
            
            <div class="flex flex-col gap-1.5">
              @if (userRole() === 'CLIENTE') {
                <a routerLink="/" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-home text-amber-400"></i>Volver al inicio
                </a>
                <a routerLink="/catalogo" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-list text-amber-400"></i>Catálogo de Servicios
                </a>
                <a routerLink="/reservas/nueva" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-bold text-amber-300 bg-amber-500/10 border border-amber-500/30 flex items-center gap-2">
                  <i class="pi pi-calendar-plus text-amber-400"></i>Agendar Cita
                </a>
                <a routerLink="/reservas/mis-reservas" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-history text-amber-400"></i>Mis Citas
                </a>
                <a routerLink="/barberias" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-building text-amber-400"></i>Mis Barberías
                </a>
              }

              @if (userRole() === 'BARBERO') {
                <a routerLink="/admin/agenda" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-calendar text-amber-400"></i>Mi Agenda
                </a>
                <a routerLink="/barbero/servicios" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-briefcase text-amber-400"></i>Mis Servicios
                </a>
                <a routerLink="/barbero/horarios" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-clock text-amber-400"></i>Mi Horario
                </a>
                <a routerLink="/admin/servicios" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-list text-amber-400"></i>Catálogo de Sede
                </a>
                <a routerLink="/catalogo" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-list text-amber-400"></i>Catálogo de Servicios
                </a>
              }

              @if (userRole() === 'ADMIN_BARBERIA') {
                <a routerLink="/admin/agenda" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-calendar text-amber-400"></i>Mi Agenda
                </a>
                <a routerLink="/admin/personal" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-users text-amber-400"></i>Mi Personal
                </a>
                <a routerLink="/admin/tickets" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-receipt text-amber-400"></i>Pagos
                </a>
                <a routerLink="/admin/propuestas-horario" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-inbox text-amber-400"></i>Propuestas de horario
                </a>
                <a routerLink="/admin/solicitudes-cambio" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-send text-amber-400"></i>Solicitudes de cambio
                </a>
                <a routerLink="/admin/clientes-restringidos" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-shield text-amber-400"></i>Clientes restringidos
                </a>
                <div class="border-t border-zinc-800 my-1 mx-2"></div>
                <p class="px-3 py-1 text-[10px] font-semibold text-zinc-400 uppercase tracking-wider">Catálogo</p>
                <a routerLink="/admin/servicios" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-list text-amber-400"></i>Servicios
                </a>
                <a routerLink="/admin/categorias" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-tags text-amber-400"></i>Categorías
                </a>
              }

              @if (userRole() === 'ADMINISTRADOR') {
                <a routerLink="/barberias" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-building text-amber-400"></i>Sedes
                </a>
                <a routerLink="/admin/agenda" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-calendar text-amber-400"></i>Agenda
                </a>
                <a routerLink="/admin/servicios" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-list text-amber-400"></i>Catálogo
                </a>
                <a routerLink="/admin/vinculaciones" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-user-plus text-amber-400"></i>Vinculaciones
                </a>
                <a routerLink="/admin/usuarios" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-id-card text-amber-400"></i>Usuarios
                </a>
                <div class="border-t border-zinc-800 my-1 mx-2"></div>
                <p class="px-3 py-1 text-[10px] font-semibold text-zinc-400 uppercase tracking-wider">Configuración</p>
                <a routerLink="/admin/horarios" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-clock text-amber-400"></i>Horarios
                </a>
                <a routerLink="/admin/antecedentes" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-shield text-amber-400"></i>Antecedentes
                </a>
                <a routerLink="/admin/tickets" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-receipt text-amber-400"></i>Pagos
                </a>
                <a routerLink="/admin/propuestas-horario" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-inbox text-amber-400"></i>Propuestas de horario
                </a>
                <a routerLink="/admin/solicitudes-cambio" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-send text-amber-400"></i>Solicitudes de cambio
                </a>
                <a routerLink="/admin/clientes-restringidos" (click)="mobileMenuOpen.set(false)" class="px-3 py-2 rounded-xl text-sm font-medium text-zinc-200 hover:bg-zinc-800 flex items-center gap-2">
                  <i class="pi pi-shield text-amber-400"></i>Clientes restringidos
                </a>
              }
            </div>
          </div>
        }
      </header>

      <!-- Barra inferior móvil (solo <640 px) para clientes -->
      <nav class="mobile-bottom-bar sm:hidden" aria-label="Navegación principal">
        <a routerLink="/" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }"
           class="mobile-bottom-bar__item" aria-label="Inicio">
          <i class="pi pi-home" aria-hidden="true"></i>
          <span>Inicio</span>
        </a>
        <a routerLink="/barberias" routerLinkActive="active"
           class="mobile-bottom-bar__item" aria-label="Barberías">
          <i class="pi pi-building" aria-hidden="true"></i>
          <span>Barberías</span>
        </a>
        <a routerLink="/reservas/nueva" routerLinkActive="active"
           class="mobile-bottom-bar__item" aria-label="Reservar">
          <i class="pi pi-calendar-plus" aria-hidden="true"></i>
          <span>Reservar</span>
        </a>
        <a routerLink="/reservas/mis-reservas" routerLinkActive="active"
           class="mobile-bottom-bar__item" aria-label="Mis reservas">
          <i class="pi pi-history" aria-hidden="true"></i>
          <span>Mis citas</span>
        </a>
        <button type="button" (click)="toggleNotifications()" class="mobile-bottom-bar__item"
                [attr.aria-label]="'Notificaciones' + (notificationService.noLeidasCount() > 0 ? ': ' + notificationService.noLeidasCount() + ' sin leer' : '')"
                [attr.aria-expanded]="notificationsDropdownOpen()">
          <span class="relative">
            <i class="pi pi-bell" aria-hidden="true"></i>
            @if (notificationService.noLeidasCount() > 0) {
              <span class="absolute -right-2 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-amber-500 px-1 text-[9px] font-extrabold text-zinc-950">
                {{ notificationService.noLeidasCount() }}
              </span>
            }
          </span>
          <span>Alertas</span>
        </button>
      </nav>
      }

      <!--
        T-14 · la clase con-sidebar reserva el ancho del sidebar (240px o 72px) para el
        contenido y su pie; en móvil no hay margen porque el panel es un drawer.
      -->
      <div
        class="relative flex min-h-[100dvh] flex-col"
        [class.con-sidebar]="esStaff()"
        [class.colapsado]="esStaff() && sidebarColapsado()"
      >
        <!-- CONTENEDOR PRINCIPAL CON PROFUNDIDAD ESPACIAL 3D -->
        <main class="relative flex-1 pt-24 sm:pt-28 pb-24 sm:pb-20 lg:pb-20 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto w-full">
          <router-outlet></router-outlet>
        </main>

        <!-- PIE DE PÁGINA -->
        <footer class="app-footer relative border-t border-zinc-800/80 bg-zinc-950/80 backdrop-blur-md py-7 px-4 text-center text-xs text-zinc-400">
        <div class="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <span class="w-2 h-2 rounded-full bg-emerald-500 inline-block" aria-hidden="true"></span>
            <span>Imperial Barbers &middot; Gestión y citas para tu barbería</span>
          </div>
          <p>
            &copy; 2026 <span class="gold-gradient-text font-bold">IMPERIAL BARBERS</span>. Todos los derechos reservados.
          </p>
        </div>
        </footer>
      </div>
    </div>
  `,
  styles: [`
    :host {
      display: block;
    }
  `],
})
export class AppLayoutComponent implements OnInit {
  protected readonly authService = inject(AuthService);
  protected readonly tenantService = inject(TenantService);
  protected readonly notificationService = inject(NotificationService);
  private readonly avisosReserva = inject(AvisosReservaService);
  private readonly refresco = inject(RefrescoService);
  private readonly destroyRef = inject(DestroyRef);

  /** T-14 · estado del sidebar del panel (se recuerda entre sesiones). */
  readonly sidebarColapsado = signal<boolean>(
    typeof localStorage !== 'undefined' && localStorage.getItem('sidebar_admin_colapsado') === 'true',
  );

  readonly mobileMenuOpen = signal<boolean>(false);
  readonly profileDropdownOpen = signal<boolean>(false);
  readonly notificationsDropdownOpen = signal<boolean>(false);
  readonly configDropdownOpen = signal<boolean>(false);
  /** Fase UX · el grupo Catálogo (Servicios + Categorías) se abre aparte. */
  readonly catalogoDropdownOpen = signal<boolean>(false);

  ngOnInit() {
    // D05 · al superadmin no se le autoasigna la primera sede: su contexto de
    // auditoría lo elige él en el hub. Para el resto, el auto-pick de siempre.
    this.tenantService
      .cargarBarberias({ autoSeleccionar: this.userRole() !== 'ADMINISTRADOR' })
      .subscribe();
    // Fase 2b · si el listado sigue vigente se reutiliza: el layout se monta al
    // entrar y al volver de una ruta sin layout, y no hace falta pedirlo otra vez.
    this.notificationService.asegurarCargadas().subscribe();
    // Sondeo de avisos de nuevas reservas para el staff (campana, móvil y sonido).
    this.avisosReserva.iniciar();
    // Refresco suave: una sola sonda ligera cada 12 s; solo recarga la ruta
    // actual si la firma de cambios del backend cambió.
    this.refresco.iniciar();
    this.destroyRef.onDestroy(() => {
      this.avisosReserva.detener();
      this.refresco.detener();
    });
  }

  toggleMobileMenu() {
    this.mobileMenuOpen.update((v) => !v);
  }

  toggleProfileMenu() {
    this.profileDropdownOpen.update((v) => !v);
    if (this.profileDropdownOpen()) {
      this.notificationsDropdownOpen.set(false);
    }
  }

  toggleNotifications() {
    this.notificationsDropdownOpen.update((v) => !v);
    if (this.notificationsDropdownOpen()) {
      this.profileDropdownOpen.set(false);
      // Fase 2b · al ABRIR se asegura el dato: si el listado caducó, se refresca
      // aquí; si acaba de cargarse, no hay petición. Cerrar no pide nada.
      this.notificationService.asegurarCargadas().subscribe();
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    if (!target.closest('.relative')) {
      this.profileDropdownOpen.set(false);
      this.notificationsDropdownOpen.set(false);
    }
  }

  userName(): string {
    const user = this.authService.authState().user;
    return user?.nombreCompleto?.split(' ')[0] ?? 'Usuario';
  }

  userEmail(): string {
    return this.authService.authState().user?.correo ?? '';
  }

  /**
   * Rol efectivo de la sesión: `SIN_ROL` cuando la cuenta todavía no tiene
   * ningún rol. Antes se asumía `CLIENTE` y la cabecera prometía permisos
   * que el backend no reconocía.
   */
  userRole(): RolSesion {
    return rolEfectivo(this.authService.authState().user?.roles);
  }

  /** Lo que se pinta en la cabecera: la etiqueta legible, no el código. */
  userRoleLabel(): string {
    return ETIQUETA_ROL[this.userRole()];
  }

  /**
   * T-14 · ¿esta sesión opera el panel de administración?
   *
   * El cliente (y la cuenta sin rol) conserva el navbar flotante; el staff usa
   * el sidebar. Se decide por ROL EFECTIVO, así que una cuenta dual
   * `ADMIN_BARBERIA + BARBERO` entra como administrador de sede, que es la
   * misma precedencia que aplican los guards.
   */
  esStaff(): boolean {
    const rol = this.userRole();
    return rol === 'ADMINISTRADOR' || rol === 'ADMIN_BARBERIA' || rol === 'BARBERO';
  }

  /** Solo el staff con permiso de gestión entra a /barberias desde el perfil. */
  gestionaBarberias(): boolean {
    const rol = this.userRole();
    return rol === 'ADMINISTRADOR' || rol === 'ADMIN_BARBERIA';
  }

  userInitials(): string {
    const name = this.authService.authState().user?.nombreCompleto ?? 'U';
    const parts = name.trim().split(' ');
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  }

  marcarComoLeida(item: any) {
    if (item.leido) return; // Ya está leída
    this.notificationService.marcarComoLeida(item.id).subscribe();
  }

  protected cargandoNotificaciones(): boolean {
    return this.notificationService.isLoading ? this.notificationService.isLoading() : false;
  }

  protected recargarNotificaciones(): void {
    this.notificationService.cargarNotificaciones?.().subscribe();
  }

  marcarTodasComoLeidas() {
    this.notificationService.marcarTodasComoLeidas().subscribe();
  }

  onLogout() {
    this.tenantService.limpiarTenant();
    this.authService.logout();
  }
}
