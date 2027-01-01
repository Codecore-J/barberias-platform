import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AdminAgendaComponent } from './admin-agenda.component';
import { ReservasService } from '../../core/services/reservas.service';
import { PersonalService } from '../../core/services/personal.service';
import { ServiciosService } from '../../core/services/servicios.service';
import { CatalogoHibridoService } from '../../core/services/catalogo-hibrido.service';
import { TenantService } from '../../core/services/tenant.service';
import { AuthService } from '../../auth/auth.service';
import { ConfirmDialogService } from '../../shared/ui/confirm-dialog/confirm-dialog.service';
import { AvisosReservaService } from '../../core/services/avisos-reserva.service';

/**
 * QA prod 22-dic-2026 · ADMINISTRADOR global en `/admin/agenda`:
 * `GET /shops/:shopId/staff` es de `personal.gestionar` y le responde 403.
 * La pantalla ya no debe pedirlo y saca las columnas de los turnos del día.
 */
describe('AdminAgendaComponent · equipo según rol (QA prod)', () => {
  const turno = {
    id: 't1',
    fechaHoraInicio: '2026-12-22T10:00:00.000Z',
    estado: 'PENDIENTE',
    cliente: { id: 'c1', nombre: 'Cliente QA', contadorNoPresentado: 0 },
    barbero: { id: 'b1', nombre: 'Barbero Uno' },
    precioTotalHist: 10,
  };

  function montar(roles: string[], turnos: any[] = [], personal: any[] = []) {
    const obtenerPersonal = vi.fn(() => of(personal));

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AdminAgendaComponent],
      providers: [
        {
          provide: ReservasService,
          useValue: {
            obtenerAgendaDiaria: vi.fn(() => of(turnos)),
            obtenerAgenda: vi.fn(() => of([])),
          },
        },
        { provide: PersonalService, useValue: { obtenerPersonal } },
        { provide: ServiciosService, useValue: { cargarServicios: vi.fn(() => of([])) } },
        { provide: CatalogoHibridoService, useValue: { cargarCatalogo: vi.fn(() => of([])) } },
        {
          provide: TenantService,
          useValue: {
            barberiaActivaId: () => 'sede-qa',
            nombreBarberiaActiva: () => 'Sede QA',
          },
        },
        { provide: AuthService, useValue: { authState: signal({ user: { roles } }) } },
        { provide: ConfirmDialogService, useValue: {} },
        {
          provide: AvisosReservaService,
          useValue: { avisoTick: signal(0), pendientes: signal(0) },
        },
      ],
    });
    TestBed.overrideComponent(AdminAgendaComponent, {
      set: { template: '', imports: [] },
    });

    const fixture = TestBed.createComponent(AdminAgendaComponent);
    return { fixture, componente: fixture.componentInstance as any, obtenerPersonal };
  }

  it('ADMINISTRADOR global no pide /staff y arma las columnas con los turnos del día', async () => {
    const { fixture, componente, obtenerPersonal } = montar(['ADMINISTRADOR'], [turno]);
    // Leer las señales dispara los recursos.
    componente.cargando();
    componente.barberos();
    await fixture.whenStable();

    expect(obtenerPersonal).not.toHaveBeenCalled();
    expect(componente.esAdminPlataforma()).toBe(true);
    expect(componente.errorCarga()).toBeNull();
    expect(componente.barberos().map((b: any) => b.nombreCompleto)).toEqual(['Barbero Uno']);
  });

  it('ADMIN_BARBERIA sí pide /staff y usa el equipo de la sede', async () => {
    const { fixture, componente, obtenerPersonal } = montar(
      ['ADMIN_BARBERIA'],
      [],
      [
        {
          id: 'b2',
          nombreCompleto: 'Barbero Dos',
          correo: 'b2@test.com',
          telefono: null,
          estado: 'ACTIVO',
          estadoSede: 'ACTIVO',
          roles: ['BARBERO'],
        },
      ],
    );
    componente.cargando();
    componente.barberos();
    await fixture.whenStable();

    expect(obtenerPersonal).toHaveBeenCalledWith('sede-qa');
    expect(componente.esAdminPlataforma()).toBe(false);
    expect(componente.barberos().map((b: any) => b.nombreCompleto)).toEqual(['Barbero Dos']);
  });

  it('cuenta dual ADMINISTRADOR + ADMIN_BARBERIA conserva la lectura del equipo', () => {
    const { componente } = montar(['ADMINISTRADOR', 'ADMIN_BARBERIA']);
    expect(componente.esAdminPlataforma()).toBe(false);
  });

  it('ADMINISTRADOR global con sede ve la agenda en solo lectura: sin Walk-In ni acciones de turno', () => {
    const { componente } = montar(['ADMINISTRADOR'], [turno]);
    expect(componente.esAdminPlataforma()).toBe(true);
    expect(componente.puedeGestionarSede()).toBe(false);
    expect(componente.puedeMarcarInasistencia()).toBe(false);
  });

  it('ADMIN_BARBERIA conserva las acciones de sede y la inasistencia', () => {
    const { componente } = montar(['ADMIN_BARBERIA'], [turno]);
    expect(componente.puedeGestionarSede()).toBe(true);
    expect(componente.puedeMarcarInasistencia()).toBe(true);
  });

  it('BARBERO no confirma ni cancela turnos ajenos y no marca inasistencia', () => {
    const { componente } = montar(['BARBERO'], [turno]);
    expect(componente.puedeGestionarSede()).toBe(false);
    expect(componente.puedeMarcarInasistencia()).toBe(false);
  });
});
