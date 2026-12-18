import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { of } from 'rxjs';
import { AdminVinculacionesComponent } from './admin-vinculaciones.component';
import { VinculacionesService } from '../../../core/services/vinculaciones.service';
import { ToastService } from '../../../shared/ui/toast/toast.service';

/** F9 · T-96 · estado vacío de la bandeja de vinculaciones. */
describe('AdminVinculacionesComponent · estado vacío (T-96)', () => {
  let fixture: ComponentFixture<AdminVinculacionesComponent>;
  let pendientes: ReturnType<typeof signal<any[]>>;

  beforeEach(() => {
    pendientes = signal<any[]>([]);
    const servicio = {
      pendientes,
      isLoading: signal(false),
      error: signal<string | null>(null),
      total: () => pendientes().length,
      cargarPendientes: vi.fn(() => of([])),
      aprobar: vi.fn(() => of({})),
      rechazar: vi.fn(() => of({})),
    };

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AdminVinculacionesComponent],
      providers: [
        { provide: VinculacionesService, useValue: servicio },
        { provide: ToastService, useValue: { success: vi.fn() } },
      ],
    });

    fixture = TestBed.createComponent(AdminVinculacionesComponent);
    fixture.detectChanges();
  });

  const texto = (): string => (fixture.nativeElement as HTMLElement).textContent || '';

  it('sin vinculaciones muestra el mensaje «Todo al día»', () => {
    expect(texto()).toContain('Todo al día · No hay vinculaciones pendientes');
  });

  it('el mensaje desaparece cuando llegan datos', () => {
    pendientes.set([
      {
        vinculacionId: 'v1',
        nombreCompleto: 'Ana Pérez',
        correo: 'ana@test.com',
        telefono: null,
        barberiaId: 'sede-1',
        barberiaNombre: 'Sede Norte',
        vinculacionesDelCliente: 6,
        solicitadaAt: '2026-12-18T10:00:00.000Z',
      },
    ]);
    fixture.detectChanges();

    expect(texto()).not.toContain('Todo al día · No hay vinculaciones pendientes');
  });
});
