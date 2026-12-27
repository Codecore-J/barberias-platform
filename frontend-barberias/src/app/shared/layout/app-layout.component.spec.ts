import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { of } from 'rxjs';
import { AppLayoutComponent } from './app-layout.component';
import { AuthService } from '../../auth/auth.service';
import { TenantService } from '../../core/services/tenant.service';
import { NotificationService } from '../../core/services/notification.service';
import { AvisosReservaService } from '../../core/services/avisos-reserva.service';
import { RefrescoService } from '../../core/services/refresco.service';

/**
 * Revisión visual Fase 9 · la cabecera móvil del cliente no puede dejar
 * controles sin nombre accesible ni desplegables fuera del viewport.
 */
describe('AppLayoutComponent · cabecera móvil accesible', () => {
  function montar() {
    const auth = {
      authState: signal({
        user: { roles: ['CLIENTE'], nombreCompleto: 'Cliente QA', correo: 'cliente@test.com' },
      }),
    };
    const tenant = {
      barberiaActiva: signal(null),
      barberiasVinculadas: signal([]),
      error: signal<string | null>(null),
      cargarBarberias: vi.fn(() => of([])),
    };
    const notificaciones = {
      notificaciones: signal([]),
      noLeidasCount: signal(0),
      asegurarCargadas: vi.fn(() => of([])),
      marcarComoLeida: vi.fn(() => of(null)),
      marcarTodasComoLeidas: vi.fn(() => of(null)),
    };

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AppLayoutComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: auth },
        { provide: TenantService, useValue: tenant },
        { provide: NotificationService, useValue: notificaciones },
        {
          provide: AvisosReservaService,
          useValue: {
            pendientes: signal(0),
            permiso: signal('default'),
            avisoTick: signal(0),
            iniciar: vi.fn(),
            detener: vi.fn(),
          },
        },
        {
          provide: RefrescoService,
          useValue: { iniciar: vi.fn(), detener: vi.fn(), tick: signal(0) },
        },
      ],
    });

    const fixture = TestBed.createComponent(AppLayoutComponent);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('el botón de menú móvil tiene nombre accesible y estado expandido', () => {
    const fixture = montar();
    const boton = fixture.nativeElement.querySelector(
      'button[aria-label="Abrir menú de navegación"]',
    ) as HTMLButtonElement | null;

    expect(boton).not.toBeNull();
    expect(boton?.getAttribute('aria-expanded')).toBe('false');
    expect(boton?.className).toContain('focus-visible:ring');
  });

  it('el panel de notificaciones queda dentro del viewport en móvil', () => {
    const fixture = montar();
    fixture.componentInstance.toggleNotifications();
    fixture.detectChanges();

    const panel = fixture.nativeElement.querySelector(
      '[data-testid="notificaciones-panel"]',
    ) as HTMLElement | null;

    expect(panel).not.toBeNull();
    expect(panel?.className).toContain('fixed');
    expect(panel?.className).toContain('right-4');
    expect(panel?.className).toContain('sm:absolute');
  });
});
