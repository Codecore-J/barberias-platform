import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AvisosReservaService } from './avisos-reserva.service';
import { AuthService } from '../../auth/auth.service';
import { NotificationService } from './notification.service';
import { ReservasService } from './reservas.service';
import { ToastService } from '../../shared/ui/toast/toast.service';

/**
 * El staff necesita enterarse de una reserva pendiente sin abrir la campana:
 * el sondeo avisa una sola vez por notificación nueva, con el número de
 * pendientes, y no suena en la primera carga.
 */
describe('AvisosReservaService · aviso de reserva pendiente', () => {
  let service: AvisosReservaService;
  let notifs: { lista: any[]; sincronizado: ReturnType<typeof signal<boolean>> };
  let toast: { warning: ReturnType<typeof vi.fn>; success: ReturnType<typeof vi.fn> };
  let pendientes: ReturnType<typeof signal<number>>;

  const montar = (roles: string[] = ['ADMIN_BARBERIA']) => {
    notifs = {
      lista: [],
      sincronizado: signal(false),
    };
    toast = { warning: vi.fn(), success: vi.fn() };
    pendientes = signal(0);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        AvisosReservaService,
        {
          provide: AuthService,
          useValue: {
            authState: signal({
              user: { id: 'admin-1', roles, nombreCompleto: 'Admin QA', correo: 'a@test.com' },
            }),
          },
        },
        {
          provide: NotificationService,
          useValue: {
            cargarNotificaciones: vi.fn(() => {
              notifs.sincronizado.set(true);
              return of([...notifs.lista]);
            }),
            sincronizado: () => notifs.sincronizado(),
          },
        },
        {
          provide: ReservasService,
          useValue: {
            contarReservasPendientes: vi.fn(() => of({ pendientes: pendientes(), proximaFecha: null })),
          },
        },
        { provide: ToastService, useValue: toast },
      ],
    });

    service = TestBed.inject(AvisosReservaService);
    return service;
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    service?.detener();
    vi.useRealTimers();
  });

  it('la primera carga no suena ni avisa; una notificación nueva avisa una sola vez', () => {
    montar();
    notifs.lista = [];
    pendientes.set(0);
    service.actualizar();

    expect(toast.warning).not.toHaveBeenCalled();
    expect(service.avisoTick()).toBe(0);

    notifs.lista = [
      {
        id: 'n1',
        tipo: 'RESERVA_PENDIENTE',
        titulo: 'Nueva reserva pendiente',
        mensaje: 'Nueva reserva pendiente de Ana Pérez.',
        leido: false,
        creadoAt: '2026-12-26T10:00:00Z',
      },
    ];
    pendientes.set(2);
    service.actualizar();

    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(toast.warning.mock.calls[0][0]).toContain('Tienes 2 reservas pendientes');
    expect(service.pendientes()).toBe(2);
    expect(service.avisoTick()).toBe(1);

    // El mismo listado en el siguiente sondeo no vuelve a sonar.
    service.actualizar();
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(service.avisoTick()).toBe(1);
  });

  it('una notificación ya leída no dispara aviso', () => {
    montar();
    notifs.lista = [];
    service.actualizar();

    notifs.lista = [
      {
        id: 'n2',
        tipo: 'RESERVA_PENDIENTE',
        titulo: 'Nueva reserva pendiente',
        mensaje: 'Reserva ya leída.',
        leido: true,
        creadoAt: '2026-12-26T10:00:00Z',
      },
    ];
    service.actualizar();

    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('el CLIENTE no sondea reservas pendientes', () => {
    montar(['CLIENTE']);
    service.actualizar();

    expect(service.pendientes()).toBe(0);
    expect(toast.warning).not.toHaveBeenCalled();
  });
});
