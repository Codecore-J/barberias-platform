import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { DisponibilidadService } from '../../agenda/application/disponibilidad.service.js';
import { NotificacionService } from '../../notificacion/application/notificacion.service.js';
import {
  TiempoService,
  ZONA_POR_DEFECTO,
  fechaCalendarioISO,
  horaRelojHHMM,
} from '../../shared/time/tiempo.service.js';
import { exigirSedeActiva } from '../../shared/domain/sede.js';
import { ESTADOS } from '../../shared/domain/estados.js';
import { errorDeConflicto, errorDePermiso, errorDeSolicitud, reglaDeNegocio } from '../../shared/errors/d40.errors.js';
import { validateTimeRange } from '../../horario/domain/time.utils.js';
import { withSerializableTransaction } from '../../shared/concurrency/serializable-transaction.js';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';
import {
  alcanceCumple,
  ROL_ADMIN_BARBERIA,
  ROL_ADMINISTRADOR,
  ROL_BARBERO,
} from '../../iam/domain/roles.js';
import type { CrearReservaColaDto, PausaColaDto, RetrasoColaDto } from './dto/cola.dto.js';

/** Plan «reserva en cola y hora exacta» · reglas fijas. */
export const MAX_COLA_POR_BARBERO = 3;
export const MINUTOS_AVISO_PROXIMO = 15;
const MAX_RETRASO_MINUTOS = 480;
/** Cada minuto: aviso «tu turno está por empezar» y ajuste de la cola. */
export const CADA_MINUTO = '0 * * * * *';

interface IntervaloMs {
  inicio: number;
  fin: number;
}

interface ContextoCola {
  tz: string;
  fechaEtiqueta: Date;
  fechaIso: string;
  nowMs: number;
  prepMs: number;
  retrasoMinutos: number;
  pausada: boolean;
  exactBusy: IntervaloMs[];
  /** Todo lo que la cola debe saltar: citas exactas, bloqueos y descansos. */
  ocupados: IntervaloMs[];
  /** Fin de jornada menos margen de cierre; `null` sin restricción (pruebas). */
  finCierreMs: number | null;
  /** El barbero no tiene jornada ese día (cerrado, libre o sin horario). */
  sinJornada: boolean;
  cola: any[];
}

/**
 * Plan «reserva en cola y hora exacta» · cola por barbero y día.
 *
 * Decide la hora estimada real de una reserva en cola, recalcula la cola
 * cuando el barbero empieza, termina, se retrasa o alguien cancela, y avisa a
 * los clientes afectados con el sistema de notificaciones que ya existe.
 *
 * Las citas de hora exacta NUNCA se mueven aquí: solo se leen para no pisarlas.
 */
@Injectable()
export class ColaService {
  private readonly logger = new Logger(ColaService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly disponibilidadService?: DisponibilidadService,
    @Optional() private readonly notificacionService?: NotificacionService,
    @Optional() private readonly tiempo: TiempoService = new TiempoService(),
  ) {}

  private async zonaDeSede(barberiaId: string, db: any = this.prisma): Promise<string> {
    const barberia = await db.barberia.findUnique({
      where: { id: barberiaId },
      select: { zonaHoraria: true },
    });
    return barberia?.zonaHoraria || ZONA_POR_DEFECTO;
  }

  private duracionMinutos(horaInicio: Date, horaFin: Date): number {
    return Math.max(5, Math.round((horaFin.getTime() - horaInicio.getTime()) / 60000));
  }

  /** Salta sobre las citas de hora exacta ocupadas: nunca las mueve. */
  private saltarOcupados(ocupados: IntervaloMs[], inicioMs: number, durMs: number): IntervaloMs {
    let inicio = inicioMs;
    for (let vueltas = 0; vueltas < 200; vueltas++) {
      const choque = ocupados.find(
        (ocupado) => inicio < ocupado.fin && inicio + durMs > ocupado.inicio,
      );
      if (!choque) break;
      inicio = choque.fin > inicio ? choque.fin : inicio + 60000;
    }
    return { inicio, fin: inicio + durMs };
  }

  private async contexto(
    db: any,
    barberiaId: string,
    barberoId: string,
    fechaIso: string,
    excluirReservaId?: string,
  ): Promise<ContextoCola> {
    const tz = await this.zonaDeSede(barberiaId, db);
    const fechaEtiqueta = this.tiempo.fechaDeCalendario(fechaIso.slice(0, 10));
    const nowMs = this.tiempo.ahora().getTime();
    const prep = this.disponibilidadService
      ? await this.disponibilidadService.margenPreparacionDe(db, barberiaId, barberoId)
      : 5;

    const estado = await db.colaEstado.findUnique({
      where: {
        barberiaId_barberoId_fecha: {
          barberiaId,
          barberoId,
          fecha: fechaEtiqueta,
        },
      },
    });

    let finCierreMs: number | null = null;
    let sinJornada = false;
    let fijosCola: IntervaloMs[] = [];
    const tieneRestricciones =
      this.disponibilidadService &&
      typeof this.disponibilidadService.restriccionesParaCola === 'function';
    if (tieneRestricciones) {
      const config = await db.configuracionBarberia?.findUnique?.({
        where: { barberiaId },
        select: { margenGrupalMinutos: true },
      });
      const restricciones = await this.disponibilidadService!.restriccionesParaCola(
        db,
        barberiaId,
        fechaIso.slice(0, 10),
        barberoId,
        config?.margenGrupalMinutos ?? 10,
      );
      if (!restricciones) {
        sinJornada = true;
      } else {
        finCierreMs = restricciones.finCierreMs;
        fijosCola = restricciones.fijos.map((f: any) => ({
          inicio: f.inicio.getTime(),
          fin: f.fin.getTime(),
        }));
      }
    }

    const reservas = await db.reserva.findMany({
      where: {
        barberiaId,
        barberoId,
        fechaCita: fechaEtiqueta,
        estado: { in: [ESTADOS.PENDIENTE, ESTADOS.CONFIRMADA] },
        ...(excluirReservaId ? { id: { not: excluirReservaId } } : {}),
      },
      orderBy: [{ creadoAt: 'asc' }, { id: 'asc' }],
    });

    const exactBusy: IntervaloMs[] = reservas
      .filter((r: any) => (r.modalidad ?? 'HORA_EXACTA') !== 'COLA')
      .map((r: any) => {
        const inicio = this.tiempo.aInstante(fechaIso, horaRelojHHMM(r.horaInicio), tz).getTime();
        const finBase = this.tiempo.aInstante(fechaIso, horaRelojHHMM(r.horaFin), tz).getTime();
        return { inicio, fin: finBase + (r.margenGrupalHistorico ?? 0) * 60000 };
      });

    const cola = reservas
      .filter(
        (r: any) =>
          (r.modalidad ?? 'HORA_EXACTA') === 'COLA' && !r.atencionTerminadaAt,
      )
      .sort((a: any, b: any) => {
        const oa = a.ordenCola ?? 999;
        const ob = b.ordenCola ?? 999;
        if (oa !== ob) return oa - ob;
        return (a.creadoAt?.getTime?.() ?? 0) - (b.creadoAt?.getTime?.() ?? 0);
      });

    return {
      tz,
      fechaEtiqueta,
      fechaIso,
      nowMs,
      prepMs: Math.max(0, prep) * 60000,
      retrasoMinutos: estado?.retrasoMinutos ?? 0,
      pausada: Boolean(estado?.pausada),
      exactBusy,
      ocupados: [...exactBusy, ...fijosCola],
      finCierreMs,
      sinJornada,
      cola,
    };
  }

  private async barberoInfo(db: any, barberiaId: string, barberoId: string) {
    const usuario = await db.usuario.findUnique({
      where: { id: barberoId },
      select: { id: true, nombreCompleto: true },
    });
    const rol = await db.usuarioRol.findFirst({
      where: {
        usuarioId: barberoId,
        barberiaId,
        estado: 'ACTIVO',
        rol: { nombre: { in: [ROL_BARBERO, ROL_ADMIN_BARBERIA] } },
      },
      select: { id: true },
    });
    if (!usuario || !rol) {
      throw errorDeSolicitud(
        'BARBERO_FUERA_DE_BARBERIA',
        'El barbero elegido no pertenece a esta sede.',
      );
    }
    return usuario as { id: string; nombreCompleto: string };
  }

  private avisar(usuarioId: string | null | undefined, tipo: string, contenido: string): void {
    if (!usuarioId || !this.notificacionService) return;
    this.notificacionService
      .enviarNotificacion({ usuarioId, tipo, contenido })
      .catch((err: Error) =>
        this.logger.warn(`No se pudo avisar (${tipo}) a ${usuarioId}: ${err.message}`),
      );
  }

  /** Estima la hora de inicio real de la siguiente persona en la cola. */
  async estimarInicio(
    db: any,
    barberiaId: string,
    barberoId: string,
    fechaIso: string,
    duracionMinutos: number,
    excluirReservaId?: string,
  ) {
    const ctx = await this.contexto(db, barberiaId, barberoId, fechaIso, excluirReservaId);
    // Minutos enteros: al redondear hacia arriba la hora estimada nunca queda a
    // mitad de minuto ni en un instante ya pasado.
    const ahoraMinuto = Math.ceil(ctx.nowMs / 60000) * 60000;
    let cursor = Math.max(ahoraMinuto, ahoraMinuto + ctx.retrasoMinutos * 60000);

    for (const item of ctx.cola) {
      const dur = this.duracionMinutos(item.horaInicio, item.horaFin);
      if (item.atencionTerminadaAt) continue;
      if (item.atencionIniciadaAt) {
        const transcurrido = Math.max(
          0,
          Math.floor((ctx.nowMs - item.atencionIniciadaAt.getTime()) / 60000),
        );
        const restante = Math.max(5, dur - transcurrido);
        cursor = Math.max(cursor, ahoraMinuto) + restante * 60000 + ctx.prepMs;
        continue;
      }
      // El hueco de la cola incluye el margen de preparación: su servicio no
      // puede terminar pegado al inicio de una cita exacta o de un descanso.
      const bloque = this.saltarOcupados(
        ctx.ocupados,
        Math.max(cursor, ahoraMinuto),
        dur * 60000 + ctx.prepMs,
      );
      cursor = bloque.fin;
    }

    const durMs = Math.max(5, duracionMinutos) * 60000;
    const bloque = this.saltarOcupados(
      ctx.ocupados,
      Math.max(cursor, ahoraMinuto),
      durMs + ctx.prepMs,
    );
    const finServicio = bloque.inicio + durMs;
    const cabe = ctx.finCierreMs == null ? true : finServicio <= ctx.finCierreMs;
    const inicioLabel = this.tiempo.desdeInstante(new Date(bloque.inicio), ctx.tz).hora;
    return {
      inicio: new Date(bloque.inicio),
      fin: new Date(finServicio),
      horaEstimada: inicioLabel,
      posicion: ctx.cola.length + 1,
      pausada: ctx.pausada,
      retrasoMinutos: ctx.retrasoMinutos,
      sinJornada: ctx.sinJornada,
      cabe,
    };
  }

  /** Consulta de solo lectura para el wizard: ¿se puede entrar en cola hoy? */
  async estimarParaCliente(
    barberiaId: string,
    barberoId: string,
    fechaIso: string,
    duracionMinutos: number,
  ) {
    const tz = await this.zonaDeSede(barberiaId);
    const hoy = this.tiempo.fechaLocal(this.tiempo.ahora(), tz);
    const fecha = (fechaIso || hoy).slice(0, 10);
    if (fecha !== hoy) {
      return {
        disponible: false,
        motivo: 'La cola solo está disponible para citas de hoy.',
        horaEstimada: null,
        posicion: null,
        pausada: false,
      };
    }
    const ctx = await this.contexto(this.prisma, barberiaId, barberoId, fecha);
    if (ctx.pausada) {
      return {
        disponible: false,
        motivo: 'La cola de este barbero está en pausa. Elige una hora exacta.',
        horaEstimada: null,
        posicion: null,
        pausada: true,
      };
    }
    if (ctx.cola.length >= MAX_COLA_POR_BARBERO) {
      return {
        disponible: false,
        motivo: `La cola de este barbero ya tiene ${MAX_COLA_POR_BARBERO} personas. Elige una hora exacta.`,
        horaEstimada: null,
        posicion: null,
        pausada: false,
      };
    }
    const estimacion = await this.estimarInicio(
      this.prisma,
      barberiaId,
      barberoId,
      fecha,
      duracionMinutos || 30,
    );
    if (estimacion.sinJornada) {
      return {
        disponible: false,
        motivo: 'El barbero no tiene horario disponible hoy. Elige una hora exacta en otro día.',
        horaEstimada: null,
        posicion: null,
        pausada: false,
      };
    }
    if (!estimacion.cabe) {
      return {
        disponible: false,
        motivo: 'No queda horario suficiente hoy para la cola. Elige una hora exacta en otro día.',
        horaEstimada: null,
        posicion: null,
        pausada: false,
      };
    }
    return {
      disponible: true,
      motivo: null,
      horaEstimada: estimacion.horaEstimada,
      posicion: estimacion.posicion,
      pausada: false,
    };
  }

  /** Alta de una reserva en cola: mismo día, máximo 3, hora estimada real. */
  async crearEnCola(clienteId: string, barberiaId: string, dto: CrearReservaColaDto) {
    const idsHibridos = dto.serviciosBarberoIds ?? [];
    const esHibrido = idsHibridos.length > 0;

    if (esHibrido && (dto.serviciosIds?.length ?? 0) > 0) {
      throw errorDeSolicitud(
        'CATALOGO_AMBIGUO',
        'Una reserva no puede mezclar servicios del catálogo de la sede con servicios propios de un barbero.',
      );
    }
    if (!esHibrido && (dto.serviciosIds?.length ?? 0) === 0 && !dto.comboId) {
      throw errorDeSolicitud(
        'SERVICIOS_REQUERIDOS',
        'Debe indicar al menos un servicio del catálogo de la sede o del catálogo de un barbero.',
      );
    }

    const resultado = await withSerializableTransaction(this.prisma, async (tx) => {
      await exigirSedeActiva(tx, barberiaId);

      const vinculo = await tx.clienteBarberia.findUnique({
        where: {
          uk_cliente_barberia: { usuarioId: clienteId, barberiaId },
        },
      });
      if (!vinculo) {
        throw errorDePermiso('NO_VINCULADO', 'No estás vinculado a esta barbería.');
      }
      if (vinculo.estaRestringido) {
        throw errorDePermiso(
          'CLIENTE_RESTRINGIDO',
          vinculo.motivoRestriccion ?? 'Superaste el límite de inasistencias en esta barbería.',
        );
      }

      const config = await tx.configuracionBarberia.findUnique({ where: { barberiaId } });
      if (!config) {
        throw new NotFoundException('Configuración de barbería no encontrada');
      }
      const tz = await this.zonaDeSede(barberiaId, tx);

      if (!config.nuevasReservasActivas) {
        throw reglaDeNegocio(
          'RESERVAS_PAUSADAS',
          'La barbería no está aceptando nuevas reservas actualmente.',
        );
      }
      if (!config.aceptaIndividual) {
        throw reglaDeNegocio(
          'RESERVAS_PAUSADAS',
          'La barbería no está aceptando reservas de tipo individual.',
        );
      }

      const fechaIso = dto.fecha.slice(0, 10);
      const hoy = this.tiempo.fechaLocal(this.tiempo.ahora(), tz);
      if (fechaIso !== hoy) {
        throw reglaDeNegocio(
          'COLA_MISMO_DIA',
          'La cola solo está disponible para citas del mismo día. Elige una hora exacta para otra fecha.',
        );
      }
      this.exigirHorizonte(fechaIso, config.horizonteReservaDias, hoy);

      const barbero = await this.barberoInfo(tx, barberiaId, dto.barberoId);

      const ctx = await this.contexto(tx, barberiaId, barbero.id, fechaIso);
      if (ctx.pausada) {
        throw reglaDeNegocio(
          'COLA_PAUSADA',
          'La cola de este barbero está en pausa. Elige una hora exacta.',
        );
      }
      if (ctx.cola.length >= MAX_COLA_POR_BARBERO) {
        throw reglaDeNegocio(
          'COLA_LLENA',
          `La cola de este barbero ya tiene ${MAX_COLA_POR_BARBERO} personas. Elige una hora exacta.`,
        );
      }

      // Servicios y snapshots (misma fuente de verdad que la reserva normal).
      let comboCargado: any = null;
      let idsCombo: string[] = [];
      if (dto.comboId) {
        comboCargado = await tx.combo.findUnique({
          where: { id: dto.comboId },
          include: { comboItemsAsParent: { include: { servicio: true } } },
        });
        if (!comboCargado || comboCargado.barberiaId !== barberiaId || comboCargado.estado !== 'ACTIVO') {
          throw errorDeSolicitud(
            'COMBO_FUERA_DE_BARBERIA',
            'El combo no existe, no pertenece a esta barbería o está inactivo.',
          );
        }
        idsCombo = (comboCargado.comboItemsAsParent ?? [])
          .map((i: any) => i.servicioId)
          .filter((x: any) => !!x);
        if (idsCombo.length === 0) {
          throw errorDeSolicitud('COMBO_SIN_SERVICIOS', 'El combo no tiene servicios incluidos.');
        }
      }

      const idsCatalogo = dto.comboId ? idsCombo : (dto.serviciosIds ?? []);
      const serviciosCatalogo = esHibrido
        ? []
        : await tx.servicio.findMany({
            where: { id: { in: idsCatalogo }, barberiaId, estado: 'ACTIVO' },
          });
      if (!esHibrido && serviciosCatalogo.length !== idsCatalogo.length) {
        throw errorDeSolicitud(
          'SERVICIO_FUERA_DE_BARBERIA',
          'Uno o más servicios seleccionados no existen, no pertenecen a esta barbería o están inactivos.',
        );
      }

      const serviciosHibridos = esHibrido
        ? await tx.servicioBarbero.findMany({
            where: {
              id: { in: idsHibridos },
              barberoId: barbero.id,
              barberiaId,
              activo: true,
              categoria: { activa: true },
            },
          })
        : [];
      if (esHibrido && serviciosHibridos.length !== idsHibridos.length) {
        throw errorDeSolicitud(
          'SERVICIO_FUERA_DE_BARBERIA',
          'Uno o más servicios del barbero no existen, no pertenecen a su catálogo en esta sede o están inactivos.',
        );
      }

      const duracionTotalServicios = esHibrido
        ? serviciosHibridos.reduce((acc, s) => acc + s.duracionMinutos, 0)
        : dto.comboId
          ? Number(comboCargado.duracionPropia)
          : serviciosCatalogo.reduce((acc, s) => acc + s.duracionEstimada, 0);
      const precioTotalCatalogo = esHibrido
        ? serviciosHibridos.reduce((acc, s) => acc + Number(s.precio), 0)
        : dto.comboId
          ? Number(comboCargado.precioEspecial)
          : serviciosCatalogo.reduce((acc, s) => acc + Number(s.precio), 0);

      const estimacion = await this.estimarInicio(
        tx,
        barberiaId,
        barbero.id,
        fechaIso,
        duracionTotalServicios,
      );
      if (estimacion.sinJornada) {
        throw reglaDeNegocio(
          'COLA_SIN_HORARIO',
          'El barbero no tiene horario disponible hoy. Elige una hora exacta en otro día.',
        );
      }
      if (!estimacion.cabe) {
        throw reglaDeNegocio(
          'COLA_SIN_HORARIO',
          'No queda horario suficiente hoy para la cola. Elige una hora exacta en otro día.',
        );
      }
      const inicioHora = this.tiempo.desdeInstante(estimacion.inicio, tz).hora;
      const finHora = this.tiempo.desdeInstante(
        new Date(estimacion.inicio.getTime() + duracionTotalServicios * 60000),
        tz,
      ).hora;
      const { inicio, fin } = validateTimeRange(inicioHora, finHora);

      const margenFinal = config.margenGrupalMinutos ?? 10;
      const modoConfirmacion: string = config.modoReserva;
      const expiraAt =
        modoConfirmacion === 'MANUAL'
          ? new Date(this.tiempo.ahora().getTime() + 10 * 60000)
          : null;
      const estadoInicial =
        modoConfirmacion === 'AUTOMATICA' ? ESTADOS.CONFIRMADA : ESTADOS.PENDIENTE;

      const reserva = await tx.reserva.create({
        data: {
          barberiaId,
          clienteId,
          barberoId: barbero.id,
          tipoReserva: 'INDIVIDUAL',
          estado: estadoInicial,
          modoConfirmacion,
          fechaCita: ctx.fechaEtiqueta,
          horaInicio: inicio,
          horaFin: fin,
          margenGrupalHistorico: margenFinal,
          totalPagar: precioTotalCatalogo,
          expiraAt,
          modalidad: 'COLA',
          ordenCola: ctx.cola.length + 1,
        },
      });

      const participante = await tx.participanteReserva.create({
        data: {
          reservaId: reserva.id,
          esAdultoResponsable: true,
          nombreParticipante: 'Titular',
        },
      });

      const serviciosData = esHibrido
        ? serviciosHibridos.map((s) => ({
            participanteId: participante.id,
            servicioBarberoId: s.id,
            precioHistorico: s.precio,
            duracionHistorica: s.duracionMinutos,
            margenHistorico: 0,
          }))
        : serviciosCatalogo.map((s) => ({
            participanteId: participante.id,
            servicioId: s.id,
            precioHistorico: s.precio,
            duracionHistorica: s.duracionEstimada,
            margenHistorico: s.margenOperativo ?? 0,
          }));
      await tx.participanteServicio.createMany({ data: serviciosData });

      this.avisar(
        clienteId,
        'COLA_ENTRADA',
        `Estás en cola con ${barbero.nombreCompleto}. Tu servicio empieza aproximadamente a las ${inicioHora}.`,
      );

      return {
        id: reserva.id,
        estado: reserva.estado,
        modalidad: 'COLA',
        ordenCola: reserva.ordenCola,
        fecha: fechaIso,
        horaInicio: inicioHora,
        horaFin: finHora,
        horaEstimada: inicioHora,
        posicion: reserva.ordenCola,
        precioTotalHist: Number(reserva.totalPagar),
      };
    });

    // Si el turno recién tomado ya empieza dentro de la ventana de aviso, se
    // avisa ahora mismo; el barrido periódico cubre los que faltan más tarde.
    try {
      await this.avisarProximosSiHaceFalta(barberiaId, dto.barberoId, resultado.fecha);
    } catch (error) {
      this.logger.warn(
        `No se pudo evaluar el aviso próximo de la cola: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return resultado;
  }

  private exigirHorizonte(fechaIso: string, horizonteDias: number | null | undefined, hoy: string) {
    if (horizonteDias == null) return;
    if (fechaIso > this.tiempo.sumarDias(hoy, horizonteDias)) {
      throw reglaDeNegocio(
        'FUERA_DE_HORIZONTE',
        `Solo se puede reservar hasta ${horizonteDias} días de antelación.`,
      );
    }
  }

  /**
   * Recalcula la cola vigente del barbero para el día indicado (hoy por
   * defecto). Las citas de hora exacta solo se leen como ocupación: no se
   * mueven. Devuelve cuántas horas cambiaron.
   */
  async recalcularCola(
    barberiaId: string,
    barberoId: string,
    fechaIso?: string,
    opciones: { notificarCambioHora?: boolean } = {},
  ) {
    if (!barberoId) return { actualizados: 0 };
    const notificarCambioHora = opciones.notificarCambioHora !== false;
    const tz = await this.zonaDeSede(barberiaId);
    const fecha = (fechaIso || this.tiempo.fechaLocal(this.tiempo.ahora(), tz)).slice(0, 10);
    const ctx = await this.contexto(this.prisma, barberiaId, barberoId, fecha);
    if (ctx.cola.length === 0) return { actualizados: 0 };

    // Las posiciones de la cola vigente deben ser consecutivas (#1, #2…), sin
    // huecos cuando alguien pasa a hora exacta, termina o cancela.
    for (let i = 0; i < ctx.cola.length; i++) {
      const item = ctx.cola[i];
      if ((item.ordenCola ?? 0) !== i + 1) {
        await this.prisma.reserva.update({
          where: { id: item.id },
          data: { ordenCola: i + 1 },
        });
        item.ordenCola = i + 1;
      }
    }

    const ahoraMinuto = Math.ceil(ctx.nowMs / 60000) * 60000;
    let cursor = ahoraMinuto + ctx.retrasoMinutos * 60000;
    let actualizados = 0;

    for (const item of ctx.cola) {
      if (item.atencionTerminadaAt) continue;
      const dur = this.duracionMinutos(item.horaInicio, item.horaFin);
      if (item.atencionIniciadaAt) {
        const transcurrido = Math.max(
          0,
          Math.floor((ctx.nowMs - item.atencionIniciadaAt.getTime()) / 60000),
        );
        const restante = Math.max(5, dur - transcurrido);
        cursor = Math.max(cursor, ahoraMinuto) + restante * 60000 + ctx.prepMs;
        continue;
      }

      // La cola reserva también su margen de preparación para no dejar la
      // siguiente cita exacta (ni un descanso) sin tiempo entre servicios.
      const durMs = dur * 60000;
      const bloque = this.saltarOcupados(
        ctx.ocupados,
        Math.max(cursor, ahoraMinuto),
        durMs + ctx.prepMs,
      );
      const finServicio = bloque.inicio + durMs;
      // Si el retraso empujara la cita más allá del cierre, no se promete una
      // hora irreal: se conserva la última hora válida y se sigue con la cola.
      if (ctx.finCierreMs != null && finServicio > ctx.finCierreMs) {
        cursor = bloque.fin;
        continue;
      }
      const inicioLabel = this.tiempo.desdeInstante(new Date(bloque.inicio), ctx.tz).hora;
      const finLabel = this.tiempo.desdeInstante(
        new Date(finServicio),
        ctx.tz,
      ).hora;
      const anterior = horaRelojHHMM(item.horaInicio);
      const cambio = anterior !== inicioLabel;
      const avisoPendiente = Boolean(item.avisoProximoEnviado);

      if (cambio) {
        const { inicio, fin } = validateTimeRange(inicioLabel, finLabel);
        const data: any = { horaInicio: inicio, horaFin: fin };
        if (notificarCambioHora) data.avisoProximoEnviado = false;
        await this.prisma.reserva.update({ where: { id: item.id }, data });
        actualizados++;
        if (notificarCambioHora) {
          this.avisar(
            item.clienteId,
            'COLA_CAMBIO_HORA',
            `Tu hora en cola cambió. Tu servicio empieza aproximadamente a las ${inicioLabel}.`,
          );
        }
      }

      // El ajuste silencioso por reloj (cron) no reenvía COLA_CAMBIO_HORA,
      // pero sí debe enviar una sola vez el aviso de turno próximo.
      const yaAvisoCambio = cambio && notificarCambioHora;
      if (
        !yaAvisoCambio &&
        !avisoPendiente &&
        bloque.inicio - ctx.nowMs <= MINUTOS_AVISO_PROXIMO * 60000
      ) {
        await this.prisma.reserva.update({
          where: { id: item.id },
          data: { avisoProximoEnviado: true },
        });
        this.avisar(
          item.clienteId,
          'COLA_PROXIMO',
          `Tu turno en cola está por empezar: tu servicio empieza aproximadamente a las ${inicioLabel}.`,
        );
      }
      cursor = bloque.fin;
    }

    return { actualizados };
  }

  /** Cola del día agrupada por barbero, para la agenda del admin y del barbero. */
  async listarColaDelDia(barberiaId: string, fechaStr: string | undefined, user: UsuarioAutenticado) {
    const tz = await this.zonaDeSede(barberiaId);
    const fechaIso = (fechaStr || this.tiempo.fechaLocal(this.tiempo.ahora(), tz)).slice(0, 10);
    const fechaEtiqueta = this.tiempo.fechaDeCalendario(fechaIso);
    const nowMs = this.tiempo.ahora().getTime();

    const roles = user.rolesDetallados?.filter((r) => alcanceCumple(r, barberiaId)) ?? [];
    const esGestion = roles.some((r) =>
      [ROL_ADMINISTRADOR, ROL_ADMIN_BARBERIA].includes(r.nombre),
    );
    const esSoloBarbero = !esGestion && roles.some((r) => r.nombre === ROL_BARBERO);
    if (!esGestion && !esSoloBarbero) {
      throw new ForbiddenException('No tienes acceso a la cola de esta barbería.');
    }

    const [reservas, estados] = await Promise.all([
      this.prisma.reserva.findMany({
        where: {
          barberiaId,
          fechaCita: fechaEtiqueta,
          estado: { in: [ESTADOS.PENDIENTE, ESTADOS.CONFIRMADA] },
          modalidad: 'COLA',
          atencionTerminadaAt: null,
          ...(esSoloBarbero ? { barberoId: user.id } : {}),
        },
        include: {
          cliente: { select: { nombreCompleto: true } },
          barbero: { select: { id: true, nombreCompleto: true } },
        },
        orderBy: [{ ordenCola: 'asc' }, { creadoAt: 'asc' }],
      }),
      this.prisma.colaEstado.findMany({
        where: { barberiaId, fecha: fechaEtiqueta, ...(esSoloBarbero ? { barberoId: user.id } : {}) },
      }),
    ]);

    const ids = new Set<string>();
    for (const r of reservas) if (r.barberoId) ids.add(r.barberoId);
    for (const e of estados) ids.add(e.barberoId);

    const nombres = new Map<string, string>();
    if (ids.size > 0) {
      const usuarios = await this.prisma.usuario.findMany({
        where: { id: { in: [...ids] } },
        select: { id: true, nombreCompleto: true },
      });
      for (const u of usuarios) nombres.set(u.id, u.nombreCompleto);
    }
    for (const r of reservas) {
      if (r.barbero) nombres.set(r.barbero.id, r.barbero.nombreCompleto);
    }

    return [...ids].map((barberoId) => {
      const estado = estados.find((e) => e.barberoId === barberoId);
      const items = reservas
        .filter((r) => r.barberoId === barberoId)
        .map((r) => {
          const inicioEtiqueta = horaRelojHHMM(r.horaInicio);
          const finEtiqueta = horaRelojHHMM(r.horaFin);
          const minutos = Math.max(
            5,
            Math.round((r.horaFin.getTime() - r.horaInicio.getTime()) / 60000),
          );
          return {
            id: r.id,
            ordenCola: r.ordenCola ?? 1,
            clienteNombre:
              r.nombreInvitado?.trim() || r.cliente?.nombreCompleto || 'Cliente',
            horaInicio: inicioEtiqueta,
            horaFin: finEtiqueta,
            duracionMinutos: minutos,
            estado: r.estado,
            atencionIniciadaAt: r.atencionIniciadaAt?.toISOString() ?? null,
            atencionTerminadaAt: r.atencionTerminadaAt?.toISOString() ?? null,
            enCurso: Boolean(r.atencionIniciadaAt && !r.atencionTerminadaAt),
          };
        })
        .sort((a, b) => a.ordenCola - b.ordenCola);
      return {
        barberoId,
        barberoNombre: nombres.get(barberoId) ?? 'Barbero',
        pausada: Boolean(estado?.pausada),
        retrasoMinutos: estado?.retrasoMinutos ?? 0,
        items,
      };
    });
  }

  private async permisoSobreBarbero(barberiaId: string, barberoId: string | null, user: UsuarioAutenticado) {
    const roles = user.rolesDetallados?.filter((r) => alcanceCumple(r, barberiaId)) ?? [];
    const esGestion = roles.some((r) => [ROL_ADMINISTRADOR, ROL_ADMIN_BARBERIA].includes(r.nombre));
    if (esGestion) return;
    if (roles.some((r) => r.nombre === ROL_BARBERO) && user.id === barberoId) return;
    throw new ForbiddenException('Solo el barbero asignado o la sede pueden gestionar esta cola.');
  }

  private async reservaDeCola(barberiaId: string, reservaId: string) {
    const reserva = await this.prisma.reserva.findFirst({ where: { id: reservaId, barberiaId } });
    if (!reserva) throw new NotFoundException('Reserva no encontrada');
    if (![ESTADOS.PENDIENTE, ESTADOS.CONFIRMADA, ESTADOS.PROPUESTA_PENDIENTE].includes(reserva.estado as any)) {
      throw errorDeConflicto('ESTADO_INVALIDO', 'La reserva ya no está vigente.');
    }
    return reserva;
  }

  async iniciarAtencion(barberiaId: string, reservaId: string, user: UsuarioAutenticado) {
    const reserva = await this.reservaDeCola(barberiaId, reservaId);
    await this.permisoSobreBarbero(barberiaId, reserva.barberoId, user);
    const ahora = this.tiempo.ahora();
    await this.prisma.reserva.update({
      where: { id: reserva.id },
      data: { atencionIniciadaAt: ahora, atencionTerminadaAt: null },
    });
    return { ok: true, reservaId: reserva.id, atencionIniciadaAt: ahora.toISOString() };
  }

  async terminarAtencion(barberiaId: string, reservaId: string, user: UsuarioAutenticado) {
    const reserva = await this.reservaDeCola(barberiaId, reservaId);
    await this.permisoSobreBarbero(barberiaId, reserva.barberoId, user);
    const ahora = this.tiempo.ahora();
    const tz = await this.zonaDeSede(barberiaId);
    const fechaIso = fechaCalendarioISO(reserva.fechaCita);
    await this.prisma.reserva.update({
      where: { id: reserva.id },
      data: {
        atencionIniciadaAt: reserva.atencionIniciadaAt ?? ahora,
        atencionTerminadaAt: ahora,
      },
    });
    const recalculado = reserva.barberoId
      ? await this.recalcularCola(barberiaId, reserva.barberoId, fechaIso || this.tiempo.fechaLocal(ahora, tz))
      : { actualizados: 0 };
    return { ok: true, reservaId: reserva.id, ...recalculado };
  }

  async registrarRetraso(barberiaId: string, dto: RetrasoColaDto, user: UsuarioAutenticado) {
    await this.permisoSobreBarbero(barberiaId, dto.barberoId, user);
    const tz = await this.zonaDeSede(barberiaId);
    const fechaIso = (dto.fecha || this.tiempo.fechaLocal(this.tiempo.ahora(), tz)).slice(0, 10);
    const fecha = this.tiempo.fechaDeCalendario(fechaIso);
    const actual = await this.prisma.colaEstado.findUnique({
      where: { barberiaId_barberoId_fecha: { barberiaId, barberoId: dto.barberoId, fecha } },
    });
    const retraso = Math.min(MAX_RETRASO_MINUTOS, (actual?.retrasoMinutos ?? 0) + dto.minutos);
    const estado = await this.prisma.colaEstado.upsert({
      where: { barberiaId_barberoId_fecha: { barberiaId, barberoId: dto.barberoId, fecha } },
      create: { barberiaId, barberoId: dto.barberoId, fecha, retrasoMinutos: retraso },
      update: { retrasoMinutos: retraso },
    });
    const recalculado = await this.recalcularCola(barberiaId, dto.barberoId, fechaIso);
    return { ...estado, ...recalculado };
  }

  async pausarCola(barberiaId: string, dto: PausaColaDto, user: UsuarioAutenticado) {
    await this.permisoSobreBarbero(barberiaId, dto.barberoId, user);
    const tz = await this.zonaDeSede(barberiaId);
    const fechaIso = (dto.fecha || this.tiempo.fechaLocal(this.tiempo.ahora(), tz)).slice(0, 10);
    const fecha = this.tiempo.fechaDeCalendario(fechaIso);
    const estado = await this.prisma.colaEstado.upsert({
      where: { barberiaId_barberoId_fecha: { barberiaId, barberoId: dto.barberoId, fecha } },
      create: { barberiaId, barberoId: dto.barberoId, fecha, pausada: dto.pausada },
      update: { pausada: dto.pausada },
    });
    if (!dto.pausada) {
      await this.recalcularCola(barberiaId, dto.barberoId, fechaIso);
    }
    return estado;
  }

  /** Pasar una cita en cola a hora exacta si hay un hueco real libre. */
  async pasarAExacta(barberiaId: string, reservaId: string, user: UsuarioAutenticado) {
    const reserva = await this.reservaDeCola(barberiaId, reservaId);
    await this.permisoSobreBarbero(barberiaId, reserva.barberoId, user);
    if ((reserva.modalidad ?? 'HORA_EXACTA') !== 'COLA') {
      throw errorDeConflicto('NO_ESTA_EN_COLA', 'La reserva ya es de hora exacta.');
    }
    if (!reserva.barberoId) {
      throw errorDeSolicitud('BARBERO_REQUERIDO', 'La reserva en cola necesita un barbero.');
    }
    const tz = await this.zonaDeSede(barberiaId);
    const fechaIso = fechaCalendarioISO(reserva.fechaCita);
    const duracion = this.duracionMinutos(reserva.horaInicio, reserva.horaFin);
    const config = await this.prisma.configuracionBarberia.findUnique({
      where: { barberiaId },
      select: { margenGrupalMinutos: true },
    });

    const slots = await this.disponibilidadService!.calcularDisponibilidad(
      {
        barberiaId,
        fecha: fechaIso,
        duracionTotal: duracion,
        margenRequerido: config?.margenGrupalMinutos ?? 10,
        barberoId: reserva.barberoId,
        excluirReservaId: reserva.id,
        encadenado: true,
      },
      this.prisma,
    );
    const ahora = this.tiempo.ahora();
    const hueco = slots.find((slot) => slot.inicio.getTime() > ahora.getTime());
    if (!hueco) {
      throw errorDeConflicto(
        'SIN_HUECO',
        'No hay un hueco libre para pasar esta cita a hora exacta.',
      );
    }

    const inicioLabel = this.tiempo.desdeInstante(hueco.inicio, tz).hora;
    const finLabel = this.tiempo.desdeInstante(
      new Date(hueco.inicio.getTime() + duracion * 60000),
      tz,
    ).hora;
    const { inicio, fin } = validateTimeRange(inicioLabel, finLabel);

    await this.prisma.reserva.update({
      where: { id: reserva.id },
      data: {
        modalidad: 'HORA_EXACTA',
        ordenCola: null,
        horaInicio: inicio,
        horaFin: fin,
        avisoProximoEnviado: false,
      },
    });

    this.avisar(
      reserva.clienteId,
      'COLA_CAMBIO_HORA',
      `Tu cita pasó a hora exacta: tu servicio empieza a las ${inicioLabel}.`,
    );

    await this.recalcularCola(barberiaId, reserva.barberoId, fechaIso);
    return {
      ok: true,
      reservaId: reserva.id,
      modalidad: 'HORA_EXACTA',
      horaInicio: inicioLabel,
      horaFin: finLabel,
    };
  }

  /** Aviso de próximo turno para las citas en cola que ya están cerca. */
  async avisarProximosSiHaceFalta(barberiaId: string, barberoId: string, fechaIso: string) {
    // El alta de una cola no debe reenviar cambios de hora a los que ya esperan:
    // solo se evalúa el aviso de turno próximo.
    return this.recalcularCola(barberiaId, barberoId, fechaIso, {
      notificarCambioHora: false,
    });
  }

  /**
   * Barrido de cada minuto: recalcula las colas vivas de hoy para avisar al
   * cliente cuando su turno está a pocos minutos (COLA_PROXIMO) y para mantener
   * las horas estimadas al día aunque no haya pasado nada más.
   *
   * Un error en una sede no cancela el resto del barrido.
   */
  @Cron(CADA_MINUTO)
  async avisarProximosEnCola(): Promise<number> {
    try {
      const ahora = this.tiempo.ahora();
      const hoyUtc = this.tiempo.fechaLocal(ahora, 'UTC');
      const candidatas = await this.prisma.reserva.findMany({
        where: {
          modalidad: 'COLA',
          estado: { in: [ESTADOS.PENDIENTE, ESTADOS.CONFIRMADA] },
          avisoProximoEnviado: false,
          atencionTerminadaAt: null,
          fechaCita: {
            gte: this.tiempo.fechaDeCalendario(this.tiempo.sumarDias(hoyUtc, -1)),
            lte: this.tiempo.fechaDeCalendario(this.tiempo.sumarDias(hoyUtc, 1)),
          },
        },
        select: { barberiaId: true, barberoId: true, fechaCita: true },
      });

      const grupos = new Map<string, { barberiaId: string; barberoId: string; fecha: string }>();
      for (const r of candidatas) {
        if (!r.barberoId) continue;
        const fecha = fechaCalendarioISO(r.fechaCita);
        grupos.set(`${r.barberiaId}|${r.barberoId}|${fecha}`, {
          barberiaId: r.barberiaId,
          barberoId: r.barberoId,
          fecha,
        });
      }

      let enviados = 0;
      for (const grupo of grupos.values()) {
        try {
          await this.recalcularCola(grupo.barberiaId, grupo.barberoId, grupo.fecha, {
            notificarCambioHora: false,
          });
          enviados += 1;
        } catch (error) {
          this.logger.warn(
            `No se pudo recalcular la cola de ${grupo.barberoId} (${grupo.fecha}): ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
      return enviados;
    } catch (error) {
      this.logger.warn(
        `Barrido de cola omitido: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    }
  }
}
