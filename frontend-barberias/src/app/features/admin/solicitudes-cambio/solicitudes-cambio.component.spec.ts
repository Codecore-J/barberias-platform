import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { of } from 'rxjs';
import { AdminSolicitudesCambioComponent } from './solicitudes-cambio.component';
import { SolicitudesCambioService } from '../../../core/services/solicitudes-cambio.service';
import { AuthService } from '../../../auth/auth.service';
import { TenantService } from '../../../core/services/tenant.service';
import { ConfirmDialogService } from '../../../shared/ui/confirm-dialog/confirm-dialog.service';
import { ToastService } from '../../../shared/ui/toast/toast.service';

/** F9 · T-96 · estado vacío de solicitudes de cambio. */
describe('AdminSolicitudesCambioComponent · estado vacío (T-96)', () => {
  let fixture: ComponentFixture<AdminSolicitudesCambioComponent>;
  let solicitudes: ReturnType<typeof signal<any[]>>;

  beforeEach(() => {
    solicitudes = signal<any[]>([]);
    const servicio = {
      solicitudes,
      isLoading: signal(false),
      error: signal<string | null>(null),
      cargarDePlataforma: vi.fn(() => of([])),
      cargarDeSede: vi.fn(() => of([])),
      resolver: vi.fn(() => of({})),
    };

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AdminSolicitudesCambioComponent],
      providers: [
        { provide: SolicitudesCambioService, useValue: servicio },
        {
          provide: AuthService,
          useValue: { authState: signal({ user: { roles: ['ADMINISTRADOR'] } }) },
        },
        {
          provide: TenantService,
          useValue: {
            barberiaActiva: signal({ id: 'sede-1', nombre: 'Sede Norte' }),
            barberiaActivaId: () => 'sede-1',
          },
        },
        { provide: ConfirmDialogService, useValue: { confirm: vi.fn(async () => true) } },
        { provide: ToastService, useValue: { success: vi.fn(), error: vi.fn() } },
      ],
    });

    fixture = TestBed.createComponent(AdminSolicitudesCambioComponent);
    fixture.detectChanges();
  });

  const texto = (): string => (fixture.nativeElement as HTMLElement).textContent || '';

  it('sin solicitudes muestra el mensaje «Todo al día»', () => {
    expect(texto()).toContain('Todo al día · No hay solicitudes pendientes');
  });

  it('el mensaje desaparece cuando llegan datos', () => {
    solicitudes.set([
      {
        id: 's1',
        barberiaId: 'sede-1',
        tipo: 'NOMBRE',
        valorNuevo: 'Sede Nueva',
        estado: 'PENDIENTE',
        creadoAt: '2026-12-18T10:00:00.000Z',
        solicitadoPor: 'u1',
        resueltoAt: null,
        motivoRechazo: null,
        barberia: { nombre: 'Sede Norte' },
      },
    ]);
    fixture.detectChanges();

    expect(texto()).not.toContain('Todo al día · No hay solicitudes pendientes');
  });

  it('con la sede activa el ADMINISTRADOR global la ve en solo lectura (sin aprobar ni rechazar)', () => {
    solicitudes.set([
      {
        id: 's1',
        barberiaId: 'sede-1',
        tipo: 'NOMBRE',
        valorNuevo: 'Sede Nueva',
        estado: 'PENDIENTE',
        creadoAt: '2026-12-18T10:00:00.000Z',
        solicitadoPor: 'u1',
        resueltoAt: null,
        motivoRechazo: null,
        barberia: { nombre: 'Sede Norte' },
      },
    ]);
    fixture.detectChanges();

    const html = fixture.nativeElement as HTMLElement;
    const botones = Array.from(html.querySelectorAll('button')).map((b) => b.textContent ?? '');

    expect(html.textContent).toContain('Solo lectura');
    expect(botones.some((t) => t.includes('Aprobar'))).toBe(false);
    expect(botones.some((t) => t.includes('Rechazar'))).toBe(false);
  });
});
