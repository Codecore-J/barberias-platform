import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { EnviarNotificacionDto } from './dto/enviar-notificacion.dto.js';
import {
  TiempoService,
  ZONA_POR_DEFECTO,
  fechaCalendarioISO,
  horaRelojHHMM,
} from '../../shared/time/tiempo.service.js';
import {
  resolverPaginacion,
  type Paginacion,
} from '../../shared/paginacion/paginacion.js';
import { PushService } from './push.service.js';

export interface ProgramarRecordatorioPayload {
  usuarioId: string;
  reservaId: string;
  fechaCita: Date;
  horaInicio: Date;
  nombreBarberia: string;
  /** E2-04: zona de la sede para recomponer el instante real de la cita. */
  zonaHoraria?: string;
}

@Injectable()
export class NotificacionService {
  private readonly logger = new Logger(NotificacionService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('notificaciones') private readonly notificacionesQueue: Queue,
    @Optional() private readonly tiempo: TiempoService = new TiempoService(),
    @Optional() private readonly push?: PushService,
  ) {}

  /**
   * Encola una notificación asíncrona inmediata en BullMQ (T8.1).
   */
  async enviarNotificacion(dto: EnviarNotificacionDto) {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: dto.usuarioId },
      select: { id: true, correo: true },
    });

    if (!usuario) {
      throw new NotFoundException(`Usuario destinatario con ID ${dto.usuarioId} no encontrado`);
    }

    const notificacion = await this.prisma.notificacion.create({
      data: {
        usuarioId: dto.usuarioId,
        canal: dto.canal ?? 'EMAIL',
        tipo: dto.tipo,
        contenido: dto.contenido,
        estado: 'PENDIENTE',
      },
    });

    await this.notificacionesQueue.add(
      'enviar-notificacion',
      {
        notificacionId: notificacion.id,
        usuarioId: dto.usuarioId,
        correo: usuario.correo,
        canal: dto.canal ?? 'EMAIL',
        tipo: dto.tipo,
        contenido: dto.contenido,
      },
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
      },
    );

    this.logger.log(`Notificación ${notificacion.id} (${dto.tipo}) encolada para usuario ${dto.usuarioId}`);

    // Push real (Web Push): no bloquea el alta de la reserva ni el encolado
    // del correo. Si el navegador no está suscrito o faltan claves VAPID, no
    // hace nada y el sondeo con la app abierta sigue cubriendo el aviso.
    if (this.push) {
      const titulo = this.push.tituloDe(dto.tipo);
      const url = this.push.urlDe(dto.tipo);
      void this.push
        .enviarAUsuario(dto.usuarioId, {
          titulo,
          cuerpo: dto.contenido,
          tipo: dto.tipo,
          url,
        })
        .catch((error) =>
          this.logger.warn(
            `No se pudo enviar el push de ${dto.tipo}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          ),
        );
    }

    return notificacion;
  }

  /**
   * Programa un recordatorio automático con BullMQ 1 hora antes de la cita (T8.1).
   */
  async programarRecordatorio(payload: ProgramarRecordatorioPayload) {
    // E2-04/H36: el instante real de la cita se compone con la zona de la SEDE.
    // Antes `new Date(fechaCita); setHours(...)` usaba la zona del servidor, y en
    // Render (UTC) el recordatorio habría saltado 4 h antes para una sede en
    // UTC-4 (o la cita se habría registrado como si fuera de otro día).
    const tz = payload.zonaHoraria || ZONA_POR_DEFECTO;
    const citaDateTime = this.tiempo.aInstante(
      fechaCalendarioISO(payload.fechaCita),
      horaRelojHHMM(payload.horaInicio),
      tz,
    );

    // 1 hora antes de la cita
    const recordatorioTime = new Date(citaDateTime.getTime() - 60 * 60 * 1000);
    const delay = Math.max(0, recordatorioTime.getTime() - this.tiempo.ahora().getTime());

    const job = await this.notificacionesQueue.add(
      'recordatorio-cita',
      {
        usuarioId: payload.usuarioId,
        reservaId: payload.reservaId,
        nombreBarberia: payload.nombreBarberia,
        fechaHoraCita: citaDateTime.toISOString(),
      },
      {
        delay,
        attempts: 3,
      },
    );

    this.logger.log(
      `Recordatorio de cita para reserva ${payload.reservaId} programado con delay de ${Math.round(
        delay / 1000,
      )}s (Job: ${job.id})`,
    );

    return job;
  }

  /**
   * Consulta las notificaciones recibidas por un usuario.
   *
   * F8.1 · pagina en la base (`skip`/`take`): 25 por defecto, tope 100. El
   * contrato de respuesta NO cambia —sigue siendo un array—, así que un
   * cliente que no manda `page`/`pageSize` recibe lo mismo que antes, solo que
   * como mucho 25 filas en vez de la lista entera.
   */
  async listarNotificacionesUsuario(
    usuarioId: string,
    paginacion: Paginacion = {},
  ) {
    const { skip, take } = resolverPaginacion(paginacion);

    return this.prisma.notificacion.findMany({
      where: { usuarioId },
      // `id` desempata: sin él, dos avisos con el mismo `enviadoAt` pueden
      // intercambiarse entre páginas y una fila se ve dos veces o desaparece.
      orderBy: [{ enviadoAt: 'desc' }, { id: 'asc' }],
      skip,
      take,
    });
  }

  /**
   * Marca una notificación como leída. Solo el dueño puede hacerlo: si la
   * notificación no existe o pertenece a otro usuario, se responde 404 (no se
   * revela que existe). Si ya estaba en estado `LEIDA`, la operación es
   * idempotente y devuelve la fila sin cambios.
   */
  async marcarComoLeida(id: string, usuarioId: string) {
    const notificacion = await this.prisma.notificacion.findUnique({
      where: { id },
    });

    if (!notificacion || notificacion.usuarioId !== usuarioId) {
      throw new NotFoundException(`Notificación con ID ${id} no encontrada`);
    }

    if (notificacion.estado === 'LEIDA') {
      return notificacion;
    }

    return this.prisma.notificacion.update({
      where: { id },
      data: { estado: 'LEIDA' },
    });
  }

  /**
   * Marca como leídas todas las notificaciones PENDIENTE del usuario. Devuelve
   * cuántas filas se actualizaron.
   */
  async marcarTodasComoLeidas(usuarioId: string) {
    const resultado = await this.prisma.notificacion.updateMany({
      where: { usuarioId, estado: 'PENDIENTE' },
      data: { estado: 'LEIDA' },
    });

    return { actualizadas: resultado.count };
  }
}
