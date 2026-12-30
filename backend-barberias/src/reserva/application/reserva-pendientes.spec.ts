import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ReservaService } from './reserva.service.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { DisponibilidadService } from '../../agenda/application/disponibilidad.service.js';
import { AuditoriaService } from '../../auditoria/application/auditoria.service.js';
import { NotificacionService } from '../../notificacion/application/notificacion.service.js';
import { TiempoService, ZONA_POR_DEFECTO } from '../../shared/time/tiempo.service.js';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';

function hora(h: number, m: number): Date {
  const d = new Date('1970-01-01T00:00:00Z');
  d.setUTCHours(h, m, 0, 0);
  return d;
}

const TZ = ZONA_POR_DEFECTO;
const tiempo = new TiempoService();

describe('ReservaService · avisos de reservas pendientes', () => {
  let service: ReservaService;

  const mockPrisma = {
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (cb: any) => cb(mockPrisma)),
    configuracionBarberia: { findUnique: vi.fn() },
    clienteBarberia: { findUnique: vi.fn() },
    reserva: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      count: vi.fn(),
    },
    participanteReserva: { create: vi.fn() },
    participanteServicio: { createMany: vi.fn(), findMany: vi.fn() },
    servicio: { findMany: vi.fn() },
    servicioBarbero: { findMany: vi.fn() },
    barberia: { findUnique: vi.fn() },
    usuario: { findUnique: vi.fn() },
    usuarioRol: { findFirst: vi.fn(), findMany: vi.fn() },
  };

  const mockDisponibilidad = { calcularDisponibilidad: vi.fn(), buscarAlternativas: vi.fn(async () => []) };
  const mockQueue = { add: vi.fn().mockResolvedValue({ id: 'job-1' }), getJob: vi.fn() };
  const mockAuditoria = { registrarEvento: vi.fn().mockResolvedValue({ id: 'aud-1' }) };
  const mockNotificacion = {
    enviarNotificacion: vi.fn().mockResolvedValue({ id: 'notif-1' }),
    programarRecordatorio: vi.fn().mockResolvedValue({ id: 'job-rec' }),
  };
  const mockEventEmitter = { emit: vi.fn() };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockQueue.add.mockResolvedValue({ id: 'job-1' });
    mockNotificacion.enviarNotificacion.mockResolvedValue({ id: 'notif-1' });
    mockNotificacion.programarRecordatorio.mockResolvedValue({ id: 'job-rec' });
    mockPrisma.reserva.findMany.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReservaService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: DisponibilidadService, useValue: mockDisponibilidad },
        { provide: getQueueToken('reservas-pendientes'), useValue: mockQueue },
        { provide: AuditoriaService, useValue: mockAuditoria },
        { provide: NotificacionService, useValue: mockNotificacion },
        { provide: EventEmitter2, useValue: mockEventEmitter },
      ],
    }).compile();

    service = module.get<ReservaService>(ReservaService);
  });

  const adminSede: UsuarioAutenticado = {
    id: 'admin-1',
    correo: 'admin@test.com',
    roles: ['ADMIN_BARBERIA'],
    rolesDetallados: [{ nombre: 'ADMIN_BARBERIA', barberiaId: 'sede-1', ambito: 'BARBERIA' }],
  };

  const barberoRaso: UsuarioAutenticado = {
    id: 'barbero-1',
    correo: 'barbero@test.com',
    roles: ['BARBERO'],
    rolesDetallados: [{ nombre: 'BARBERO', barberiaId: 'sede-1', ambito: 'BARBERIA' }],
  };

  const ajeno: UsuarioAutenticado = {
    id: 'ajeno-1',
    correo: 'ajeno@test.com',
    roles: ['CLIENTE'],
    rolesDetallados: [{ nombre: 'CLIENTE', barberiaId: null, ambito: 'GLOBAL' }],
  };

  describe('contarReservasPendientes', () => {
    it('la sede cuenta todas sus reservas pendientes (PENDIENTE y PROPUESTA_PENDIENTE)', async () => {
      mockPrisma.reserva.count.mockResolvedValue(3);

      const res = await service.contarReservasPendientes('sede-1', adminSede);

      expect(res).toEqual({ pendientes: 3, proximaFecha: null });
      const where = mockPrisma.reserva.count.mock.calls[0][0].where;
      expect(where.barberiaId).toBe('sede-1');
      expect(where.estado).toEqual({ in: ['PENDIENTE', 'PROPUESTA_PENDIENTE'] });
      expect(where.barberoId).toBeUndefined();
    });

    it('el BARBERO raso solo cuenta las asignadas a él', async () => {
      mockPrisma.reserva.count.mockResolvedValue(1);

      const res = await service.contarReservasPendientes('sede-1', barberoRaso);

      expect(res).toEqual({ pendientes: 1, proximaFecha: null });
      expect(mockPrisma.reserva.count.mock.calls[0][0].where.barberoId).toBe('barbero-1');
    });

    it('un usuario sin rol en la sede recibe 403', async () => {
      await expect(service.contarReservasPendientes('sede-1', ajeno)).rejects.toThrow(
        ForbiddenException,
      );
      expect(mockPrisma.reserva.count).not.toHaveBeenCalled();
    });
  });

  it('avisa a los ADMIN_BARBERIA de la sede y al barbero asignado con RESERVA_PENDIENTE', async () => {
    mockPrisma.usuario.findUnique.mockResolvedValue({ nombreCompleto: 'Ana Pérez' });
    mockPrisma.usuarioRol.findMany.mockResolvedValue([
      { usuarioId: 'admin-1' },
      { usuarioId: 'admin-2' },
    ]);

    await (service as any).avisarReservaPendiente(
      {
        id: 'reserva-1',
        fechaCita: new Date('2026-12-26T00:00:00Z'),
        horaInicio: hora(10, 30),
        barberoId: 'barbero-1',
      },
      'sede-1',
      'cliente-1',
    );

    const destinatarios = mockNotificacion.enviarNotificacion.mock.calls.map(
      (c: any[]) => c[0].usuarioId,
    );
    expect(new Set(destinatarios)).toEqual(new Set(['admin-1', 'admin-2', 'barbero-1']));
    expect(mockNotificacion.enviarNotificacion).toHaveBeenCalledWith(
      expect.objectContaining({
        tipo: 'RESERVA_PENDIENTE',
        contenido: expect.stringContaining('Ana Pérez'),
      }),
    );
    expect(mockNotificacion.enviarNotificacion).toHaveBeenCalledWith(
      expect.objectContaining({
        contenido: expect.stringContaining('2026-12-26 a las 10:30'),
      }),
    );
  });

  it('al crear una reserva MANUAL notifica a la sede de la solicitud pendiente', async () => {
    mockPrisma.clienteBarberia.findUnique.mockResolvedValue({ estaRestringido: false });
    mockPrisma.configuracionBarberia.findUnique.mockResolvedValue({
      modoReserva: 'MANUAL',
      nuevasReservasActivas: true,
      aceptaIndividual: true,
      margenGrupalMinutos: 10,
      horizonteReservaDias: 30,
    });
    mockPrisma.servicio.findMany.mockResolvedValue([
      { id: 's1', precio: 15, duracionEstimada: 30, margenOperativo: 0 },
    ]);
    mockDisponibilidad.calcularDisponibilidad.mockResolvedValue([
      {
        inicio: tiempo.aInstante('2026-12-26', '09:00', TZ),
        fin: tiempo.aInstante('2026-12-26', '10:00', TZ),
      },
    ]);
    mockPrisma.reserva.create.mockResolvedValue({
      id: 'reserva-1',
      estado: 'PENDIENTE',
      fechaCita: new Date('2026-12-26T00:00:00Z'),
      horaInicio: hora(9, 0),
      barberoId: null,
    });
    mockPrisma.participanteReserva.create.mockResolvedValue({ id: 'part-1' });
    mockPrisma.usuario.findUnique.mockResolvedValue({ nombreCompleto: 'Ana Pérez' });
    mockPrisma.usuarioRol.findMany.mockResolvedValue([{ usuarioId: 'admin-1' }]);
    mockPrisma.reserva.findUnique.mockResolvedValue(null);

    await service.crearReserva('cliente-1', 'sede-1', {
      tipo: 'INDIVIDUAL',
      fecha: '2026-12-26',
      horaInicio: '09:00',
      horaFin: '09:30',
      serviciosIds: ['s1'],
      precioTotalEsperado: 15,
    });

    await vi.waitFor(() => {
      expect(mockNotificacion.enviarNotificacion).toHaveBeenCalledWith(
        expect.objectContaining({
          usuarioId: 'admin-1',
          tipo: 'RESERVA_PENDIENTE',
          contenido: expect.stringContaining('Ana Pérez'),
        }),
      );
    });
  });
});
