import { Test, TestingModule } from '@nestjs/testing';
import { NotificacionService } from './notificacion.service.js';
import { NotificacionProcessor } from './notificacion.processor.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { getQueueToken } from '@nestjs/bullmq';
import { NotFoundException } from '@nestjs/common';

describe('NotificacionService & Processor (T8.1)', () => {
  let service: NotificacionService;
  let processor: NotificacionProcessor;

  const mockPrismaService = {
    usuario: { findUnique: vi.fn() },
    notificacion: { create: vi.fn(), update: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
    reserva: { findUnique: vi.fn() },
  };

  const mockQueue = {
    add: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificacionService,
        NotificacionProcessor,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: getQueueToken('notificaciones'), useValue: mockQueue },
      ],
    }).compile();

    service = module.get<NotificacionService>(NotificacionService);
    processor = module.get<NotificacionProcessor>(NotificacionProcessor);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
    expect(processor).toBeDefined();
  });

  describe('NotificacionService', () => {
    const usuarioId = 'uuid-usuario';

    it('debe encolar una notificación inmediata en BullMQ y guardar en BD', async () => {
      mockPrismaService.usuario.findUnique.mockResolvedValue({
        id: usuarioId,
        correo: 'test@notif.com',
      });

      mockPrismaService.notificacion.create.mockResolvedValue({
        id: 'uuid-notif',
        usuarioId,
        tipo: 'RESERVA_CONFIRMADA',
        estado: 'PENDIENTE',
      });

      const res = await service.enviarNotificacion({
        usuarioId,
        tipo: 'RESERVA_CONFIRMADA',
        contenido: 'Tu cita está confirmada',
      });

      expect(res.id).toBe('uuid-notif');
      expect(mockQueue.add).toHaveBeenCalledWith(
        'enviar-notificacion',
        expect.objectContaining({
          notificacionId: 'uuid-notif',
          correo: 'test@notif.com',
          tipo: 'RESERVA_CONFIRMADA',
        }),
        expect.any(Object),
      );
    });

    it('debe lanzar NotFoundException si el destinatario no existe', async () => {
      mockPrismaService.usuario.findUnique.mockResolvedValue(null);

      await expect(
        service.enviarNotificacion({
          usuarioId: 'uuid-inexistente',
          tipo: 'TEST',
          contenido: 'Hola',
        }),
      ).rejects.toThrowError(NotFoundException);
    });

    it('debe programar un recordatorio 1h antes con delay calculado', async () => {
      // Cita dentro de 3 horas
      const fechaCita = new Date(Date.now() + 3 * 3600 * 1000);
      const horaInicio = new Date('1970-01-01T15:00:00Z');

      mockQueue.add.mockResolvedValue({ id: 'job-recordatorio-1' });

      const job = await service.programarRecordatorio({
        usuarioId,
        reservaId: 'uuid-reserva',
        fechaCita,
        horaInicio,
        nombreBarberia: 'Barbería VIP',
      });

      expect(mockQueue.add).toHaveBeenCalledWith(
        'recordatorio-cita',
        expect.objectContaining({
          usuarioId,
          reservaId: 'uuid-reserva',
          nombreBarberia: 'Barbería VIP',
        }),
        expect.objectContaining({
          delay: expect.any(Number),
        }),
      );
      expect(job.id).toBe('job-recordatorio-1');
    });

    /**
     * F8.1 · la bandeja del propio usuario se pagina en la BASE.
     *
     * Antes `findMany` devolvía TODAS las notificaciones de la cuenta: el
     * cuerpo crecía con cada cita y la pantalla pagaba el traslado completo.
     * El contrato de respuesta NO cambia (sigue siendo un array); solo se
     * aceptan `page`/`pageSize` opcionales, con 25 por defecto.
     */
    describe('F8.1 · listado paginado', () => {
      it('sin parámetros aplica el límite por defecto de 25 y no salta ninguna fila', async () => {
        mockPrismaService.notificacion.findMany.mockResolvedValue([]);

        await service.listarNotificacionesUsuario(usuarioId);

        expect(mockPrismaService.notificacion.findMany).toHaveBeenCalledWith({
          where: { usuarioId },
          // `id` desempata el orden: sin él la paginación no es estable.
          orderBy: [{ enviadoAt: 'desc' }, { id: 'asc' }],
          skip: 0,
          take: 25,
        });
      });

      it('page=3&pageSize=10 salta 20 filas y devuelve 10', async () => {
        mockPrismaService.notificacion.findMany.mockResolvedValue([]);

        await service.listarNotificacionesUsuario(usuarioId, { page: 3, pageSize: 10 });

        expect(mockPrismaService.notificacion.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ skip: 20, take: 10 }),
        );
      });

      it('un pageSize por encima del tope se acota a 100', async () => {
        mockPrismaService.notificacion.findMany.mockResolvedValue([]);

        await service.listarNotificacionesUsuario(usuarioId, { pageSize: 5000 });

        expect(mockPrismaService.notificacion.findMany).toHaveBeenCalledWith(
          expect.objectContaining({ skip: 0, take: 100 }),
        );
      });
    });
  });

  describe('marcar como leída', () => {
    const usuarioId = 'uuid-usuario';
    const otroUsuario = 'uuid-otro';

    it('marca como LEIDA una notificación propia en PENDIENTE', async () => {
      mockPrismaService.notificacion.findUnique.mockResolvedValue({
        id: 'uuid-notif',
        usuarioId,
        estado: 'PENDIENTE',
      });
      mockPrismaService.notificacion.update.mockResolvedValue({
        id: 'uuid-notif',
        usuarioId,
        estado: 'LEIDA',
      });

      const res = await service.marcarComoLeida('uuid-notif', usuarioId);

      expect(res.estado).toBe('LEIDA');
      expect(mockPrismaService.notificacion.update).toHaveBeenCalledWith({
        where: { id: 'uuid-notif' },
        data: { estado: 'LEIDA' },
      });
    });

    it('es idempotente si ya estaba LEIDA (no llama update)', async () => {
      mockPrismaService.notificacion.findUnique.mockResolvedValue({
        id: 'uuid-notif',
        usuarioId,
        estado: 'LEIDA',
      });

      const res = await service.marcarComoLeida('uuid-notif', usuarioId);

      expect(res.estado).toBe('LEIDA');
      expect(mockPrismaService.notificacion.update).not.toHaveBeenCalled();
    });

    it('lanza NotFoundException si la notificación no existe', async () => {
      mockPrismaService.notificacion.findUnique.mockResolvedValue(null);

      await expect(service.marcarComoLeida('uuid-inexistente', usuarioId)).rejects.toThrowError(
        NotFoundException,
      );
      expect(mockPrismaService.notificacion.update).not.toHaveBeenCalled();
    });

    it('lanza NotFoundException si la notificación es de otro usuario (no revela existencia)', async () => {
      mockPrismaService.notificacion.findUnique.mockResolvedValue({
        id: 'uuid-notif',
        usuarioId: otroUsuario,
        estado: 'PENDIENTE',
      });

      await expect(service.marcarComoLeida('uuid-notif', usuarioId)).rejects.toThrowError(
        NotFoundException,
      );
      expect(mockPrismaService.notificacion.update).not.toHaveBeenCalled();
    });

    it('marcarTodasComoLeidas devuelve cuántas se actualizaron', async () => {
      mockPrismaService.notificacion.updateMany.mockResolvedValue({ count: 3 });

      const res = await service.marcarTodasComoLeidas(usuarioId);

      expect(res).toEqual({ actualizadas: 3 });
      expect(mockPrismaService.notificacion.updateMany).toHaveBeenCalledWith({
        where: { usuarioId, estado: 'PENDIENTE' },
        data: { estado: 'LEIDA' },
      });
    });
  });

  describe('NotificacionProcessor', () => {
    it('debe procesar enviar-notificacion marcando estado ENVIADO', async () => {
      mockPrismaService.notificacion.update.mockResolvedValue({
        id: 'uuid-notif',
        estado: 'ENVIADO',
      });

      const mockJob: any = {
        id: 'job-1',
        name: 'enviar-notificacion',
        data: {
          notificacionId: 'uuid-notif',
          canal: 'EMAIL',
          correo: 'test@notif.com',
          tipo: 'RESERVA_CONFIRMADA',
        },
      };

      const result = await processor.process(mockJob);
      expect(result.status).toBe('DELIVERED');
      expect(mockPrismaService.notificacion.update).toHaveBeenCalledWith({
        where: { id: 'uuid-notif' },
        data: expect.objectContaining({ estado: 'ENVIADO' }),
      });
    });

    it('debe procesar recordatorio-cita y persistir notificación si la reserva sigue CONFIRMADA', async () => {
      mockPrismaService.reserva.findUnique.mockResolvedValue({
        id: 'uuid-reserva',
        estado: 'CONFIRMADA',
      });

      mockPrismaService.notificacion.create.mockResolvedValue({
        id: 'uuid-notif-rem',
      });

      const mockJob: any = {
        id: 'job-2',
        name: 'recordatorio-cita',
        data: {
          usuarioId: 'uuid-cliente',
          reservaId: 'uuid-reserva',
          nombreBarberia: 'Barbería Élite',
          fechaHoraCita: new Date().toISOString(),
        },
      };

      const result = await processor.process(mockJob);
      expect(result.status).toBe('REMINDER_SENT');
      expect(mockPrismaService.notificacion.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            usuarioId: 'uuid-cliente',
            tipo: 'RECORDATORIO_CITA',
            estado: 'ENVIADO',
          }),
        }),
      );
    });

    it('debe descartar recordatorio si la reserva fue cancelada o expirada', async () => {
      mockPrismaService.reserva.findUnique.mockResolvedValue({
        id: 'uuid-reserva',
        estado: 'CANCELADA',
      });

      const mockJob: any = {
        id: 'job-3',
        name: 'recordatorio-cita',
        data: {
          usuarioId: 'uuid-cliente',
          reservaId: 'uuid-reserva',
          nombreBarberia: 'Barbería Élite',
          fechaHoraCita: new Date().toISOString(),
        },
      };

      const result = await processor.process(mockJob);
      expect(result.status).toBe('SKIPPED');
      expect(result.reason).toBe('RESERVA_INACTIVA');
      expect(mockPrismaService.notificacion.create).not.toHaveBeenCalled();
    });
  });
});
