import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { of } from 'rxjs';
import { AdminPropuestasHorarioComponent } from './propuestas-horario.component';
import { PropuestasHorarioService } from '../../../core/services/propuestas-horario.service';
import { AuthService } from '../../../auth/auth.service';
import { TenantService } from '../../../core/services/tenant.service';
import { ConfirmDialogService } from '../../../shared/ui/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../../shared/ui/toast/toast.service';

/** F9 · T-96 · estado vacío de propuestas de horario. */
describe('AdminPropuestasHorarioComponent · estado vacío (T-96)', () => {
  let fixture: ComponentFixture<AdminPropuestasHorarioComponent>;
  let propuestas: ReturnType<typeof signal<any[]>>;

  beforeEach(() => {
    propuestas = signal<any[]>([]);
    const servicio = {
      propuestas,
      isLoading: signal(false),
      error: signal<string | null>(null),
      procesandoId: signal<string | null>(null),
      cargar: vi.fn(() => of([])),
      aprobar: vi.fn(() => of({})),
      rechazar: vi.fn(() => of({})),
    };

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AdminPropuestasHorarioComponent],
      providers: [
        { provide: PropuestasHorarioService, useValue: servicio },
        {
          provide: AuthService,
          useValue: { authState: signal({ user: { roles: ['ADMIN_BARBERIA'] } }) },
        },
        { provide: TenantService, useValue: { barberiaActivaId: () => 'sede-1' } },
        { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() } },
        { provide: ConfirmDialogService, useValue: { confirm: vi.fn(async () => true) } },
      ],
    });

    fixture = TestBed.createComponent(AdminPropuestasHorarioComponent);
    fixture.detectChanges();
  });

  const texto = (): string => (fixture.nativeElement as HTMLElement).textContent || '';

  it('sin propuestas muestra el mensaje «Todo al día»', () => {
    expect(texto()).toContain('Todo al día · No hay propuestas pendientes');
  });

  it('el mensaje desaparece cuando llegan datos', () => {
    propuestas.set([
      {
        id: 'p1',
        reservaId: 'r1',
        fechaPropuesta: '2026-12-20',
        horaInicioPropuesta: '10:00',
        horaFinPropuesta: '10:30',
        motivo: 'Cambio',
        creadoAt: '2026-12-18T10:00:00.000Z',
        expiraAt: null,
        solicitante: { nombre: 'Ana' },
        reserva: {
          barbero: { nombre: 'Luis' },
          cliente: { nombre: 'Ana' },
          fechaActual: '2026-12-19',
          horaInicioActual: '09:00',
          horaFinActual: '09:30',
        },
      },
    ]);
    fixture.detectChanges();

    expect(texto()).not.toContain('Todo al día · No hay propuestas pendientes');
  });
});

describe('AdminPropuestasHorarioComponent · solo lectura del ADMINISTRADOR global (23 dic 2026)', () => {
  const fila = {
    id: 'p1',
    reservaId: 'r1',
    fechaPropuesta: '2026-12-20',
    horaInicioPropuesta: '10:00',
    horaFinPropuesta: '10:30',
    motivo: 'Cambio',
    creadoAt: '2026-12-18T10:00:00.000Z',
    expiraAt: null,
    solicitante: { nombre: 'Ana' },
    reserva: {
      barbero: { nombre: 'Luis' },
      cliente: { nombre: 'Ana' },
      fechaActual: '2026-12-19',
      horaInicioActual: '09:00',
      horaFinActual: '09:30',
    },
  };

  function montar(roles: string[]) {
    const servicio = {
      propuestas: signal<any[]>([fila]),
      isLoading: signal(false),
      error: signal<string | null>(null),
      procesandoId: signal<string | null>(null),
      cargar: vi.fn(() => of([])),
      aprobar: vi.fn(() => of({})),
      rechazar: vi.fn(() => of({})),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AdminPropuestasHorarioComponent],
      providers: [
        { provide: PropuestasHorarioService, useValue: servicio },
        {
          provide: AuthService,
          useValue: { authState: signal({ user: { roles } }) },
        },
        { provide: TenantService, useValue: { barberiaActivaId: () => 'sede-1' } },
        { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn(), info: vi.fn() } },
        { provide: ConfirmDialogService, useValue: { confirm: vi.fn(async () => true) } },
      ],
    });
    return TestBed.createComponent(AdminPropuestasHorarioComponent);
  }

  it('ADMINISTRADOR global: aviso «Solo lectura» y sin botones de aprobar/rechazar', () => {
    const fixture = montar(['ADMINISTRADOR']);
    fixture.detectChanges();
    const html = fixture.nativeElement as HTMLElement;
    const botones = Array.from(html.querySelectorAll('button')).map((b) => b.textContent ?? '');

    expect(html.textContent).toContain('Solo lectura');
    expect(botones.some((t) => t.includes('Aprobar'))).toBe(false);
    expect(botones.some((t) => t.includes('Rechazar'))).toBe(false);
  });

  it('ADMIN_BARBERIA conserva aprobar y rechazar, sin aviso de solo lectura', () => {
    const fixture = montar(['ADMIN_BARBERIA']);
    fixture.detectChanges();
    const html = fixture.nativeElement as HTMLElement;
    const botones = Array.from(html.querySelectorAll('button')).map((b) => b.textContent ?? '');

    expect(html.textContent).not.toContain('Solo lectura');
    expect(botones.some((t) => t.includes('Aprobar'))).toBe(true);
    expect(botones.some((t) => t.includes('Rechazar'))).toBe(true);
  });
});
