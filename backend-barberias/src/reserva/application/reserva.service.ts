import { Injectable, BadRequestException, ConflictException, ForbiddenException, HttpException, Logger, NotFoundException, Optional, UnprocessableEntityException } from '@nestjs/common';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { exigirSedeActiva } from '../../shared/domain/sede.js';
import {
  resolverPaginacion,
  type Paginacion,
} from '../../shared/paginacion/paginacion.js';
import { errorDeConflicto, errorDePermiso, errorDeSolicitud, reglaDeNegocio } from '../../shared/errors/d40.errors.js';
import {
  ACTORES,
  ESTADOS,
  ESTADOS_CANCELACION_ESPECIAL,
  ESTADOS_PROPUESTA,
  TIPOS_PROPUESTA,
  type ActorTransicion,
  type EstadoReserva,
} from '../../shared/domain/estados.js';
import {
  ReservaStateMachine,
  type EjecutoresDeEfectos,
} from '../../shared/domain/reserva-state-machine.js';
// `Prisma` entra también como VALOR: `bloquearSedeParaEscritura` compone el SQL
// con `Prisma.raw` para calificar el esquema (H58).
import { Prisma } from '@prisma/client';
import { CreateReservaDto } from './dto/create-reserva.dto.js';
import {
  LONGITUD_MINIMA_DETALLE,
  MOTIVOS_RECHAZO,
  RechazarReservaDto,
  type MotivoRechazo,
} from './dto/rechazar-reserva.dto.js';
import { ReprogramarReservaDto } from './dto/reprogramar-reserva.dto.js';
import { PropuestaHorarioExcepcionalDto } from './dto/propuesta-horario-excepcional.dto.js';
import { AsignarBarberoDto } from './dto/asignar-barbero.dto.js';
import {
  CancelacionEspecialDto,
  MOTIVOS_CANCELACION_ESPECIAL,
  type MotivoCancelacionEspecial,
} from './dto/cancelacion-especial.dto.js';
import { AuditoriaService } from '../../auditoria/application/auditoria.service.js';
// Fase 7 · bus de eventos: la reserva publica HECHOS ya confirmados en la base y
// el módulo de notificaciones decide cómo avisar (correo, WhatsApp, mañana SMS).
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  EVENTOS_RESERVA,
  type EventoReserva,
  type TipoEventoReserva,
} from '../../notificaciones/domain/eventos-reserva.js';
import { BloqueCalculado } from './dto/cotizacion.dto.js';
import {
  calcularBloqueGrupal,
  mensajeDeProblema,
  validarGrupoGrupal,
  type ParticipanteParaValidar,
} from '../domain/reserva-grupal.js';
import {
  LIMITE_INASISTENCIAS_POR_DEFECTO,
  PUNTUALIDAD_MARGEN_MIN,
  TOLERANCIA_MIN,
  VENTANA_NO_PRESENTADO_MIN,
  evaluarInasistencia,
} from '../domain/fidelizacion.js';
import { withSerializableTransaction } from '../../shared/concurrency/serializable-transaction.js';
import { tablaCalificada } from '../../shared/db/esquema.js';
import { validateTimeRange } from '../../horario/domain/time.utils.js';
import type { AlternativaEtiquetada } from '../../agenda/application/disponibilidad.service.js';
import {
  TiempoService,
  ZONA_POR_DEFECTO,
  fechaCalendarioISO,
  horaRelojHHMM,
} from '../../shared/time/tiempo.service.js';
import { DisponibilidadService } from '../../agenda/application/disponibilidad.service.js';
import { ColaService } from './cola.service.js';
import { NotificacionService } from '../../notificacion/application/notificacion.service.js';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';
import {
  alcanceCumple,
  esAdministradorGlobal,
  esAdministradorGlobalPorId,
  ROL_ADMINISTRADOR,
  ROL_ADMIN_BARBERIA,
  ROL_BARBERO,
} from '../../iam/domain/roles.js';

import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import {
  JOBS,
  QUEUES,
  jobIdExpiracionReserva,
  type ExpirarReservaJobPayload,
  type HuecoLiberadoJobPayload,
} from '../../shared/queues/queue.constants.js';
// H62: el encolado del job de expiración no puede tumbar el alta de la reserva.
import { encolarConLimite } from '../../shared/queues/encolado-seguro.js';

/**
 * Estados desde los que el cliente o la sede todavía pueden cancelar (E3-05).
 * Todo lo demás es terminal (`EXPIRADA`, `CANCELADA`, `RECHAZADA`,
 * `NO_PRESENTADO`, `COMPLETADA`) y volver a cancelarlo es un 409
 * `ESTADO_INVALIDO`.
 *
 * E2-02: la lista no decide la transición —eso es de §5.2 y vive en
 * `estados.ts`—, pero sí expresa «reserva viva» para las operaciones que no
 * cambian el estado (reprogramar y proponer un horario).
 */
export const ESTADOS_CANCELABLES = [
  ESTADOS.PENDIENTE,
  ESTADOS.CONFIRMADA,
  ESTADOS.PROPUESTA_PENDIENTE,
] as const;

/**
 * E3-06 · una cita ya agendada solo se mueve desde los mismos estados desde los
 * que se cancela: una terminal (`EXPIRADA`, `CANCELADA`, `RECHAZADA`,
 * `NO_PRESENTADO`, `COMPLETADA`) no tiene agenda que reprogramar.
 */
export const ESTADOS_REPROGRAMABLES = ESTADOS_CANCELABLES;

/**
 * H-03 · texto que la bandeja muestra como «motivo».
 *
 * `propuestas_horario` no guarda un motivo libre: el hecho de que el cliente
 * haya propuesto un bloque nuevo ya es la razón. Se deriva del catálogo
 * `TIPOS_PROPUESTA` para no inventar una columna que el contrato D18 no define.
 */
const MOTIVO_PROPUESTA: Record<string, string> = {
  [TIPOS_PROPUESTA.REPROGRAMACION]: 'Reprogramación de la cita solicitada por el cliente',
  [TIPOS_PROPUESTA.ADELANTO]: 'Adelanto de la cita solicitado por el cliente',
  [TIPOS_PROPUESTA.PROPUESTA_INICIAL]: 'Propuesta inicial de horario del cliente',
};

/**
 * V3 · estados en los que se puede reasignar el barbero de una reserva.
 *
 * Son los mismos en los que la reserva sigue «viva» para la agenda: una cita
 * terminal (`EXPIRADA`, `CANCELADA`, `RECHAZADA`, `NO_PRESENTADO`, `COMPLETADA`)
 * ya no ocupa hueco, así que moverle el barbero no significa nada y se responde
 * 409 `ESTADO_INVALIDO` como en el resto de operaciones de §5.2.
 */
export const ESTADOS_ASIGNABLES: readonly string[] = [...ESTADOS_CANCELABLES];

/**
 * E3-07 §5.7 · ventana del CLIENTE para cancelar por su cuenta una cita ya
 * agendada. Una solicitud todavía en `PENDIENTE` se cancela siempre; una
 * `CONFIRMADA` (o con propuesta viva) solo hasta 30 minutos antes del inicio.
 * Pasado el límite queda la cancelación especial (E3-07 §3, pendiente) o llamar
 * a la sede (E3-08).
 */
export const VENTANA_CANCELACION_CLIENTE_MIN = 30;

/**
 * E3-08/D18 §5.4 · ventana para resolver una propuesta de horario. El CLIENTE
 * dueño propone y la sede tiene 10 minutos para aceptarla; pasado el plazo la
 * propuesta queda vencida y hay que pedir una nueva.
 */
export const VENTANA_PROPUESTA_HORARIO_MIN = 10;

/** Texto del catálogo §5.5 de cancelación, para la notificación al cliente. */
const TEXTO_MOTIVO_CANCELACION_ESPECIAL: Record<string, string> = {
  EMERGENCIA: 'una emergencia en la sede',
  ENFERMEDAD: 'una indisposición del personal',
  CIERRE_IMPREVISTO: 'un cierre imprevisto de la sede',
  FUERZA_MAYOR: 'un caso de fuerza mayor',
  OTRO: 'una causa justificada de la sede',
};

/** Texto del catálogo §5.5 para la notificación, en el idioma del usuario. */
const TEXTO_MOTIVO_RECHAZO: Record<string, string> = {
  HORARIO_NO_DISPONIBLE: 'el horario ya no está disponible',
  SERVICIO_NO_DISPONIBLE: 'el servicio solicitado ya no está disponible',
  RESPONSABLE_AUSENTE: 'el responsable de la sede no está disponible',
  CLIENTE_RESTRINGIDO: 'existe una restricción sobre tu cuenta en esta barbería',
  OTRO: 'no fue posible atender la solicitud',
};

/**
 * Fase 3 · opciones internas del alta de reserva.
 *
 * Existen para que un caso de uso mayor (la cita directa que se cobra al
 * crearse) pueda **compartir su transacción** con el alta y **confirmar en el
 * acto**, sin duplicar las ~450 líneas de validaciones que garantizan que un
 * hueco no se venda dos veces.
 */
export interface CrearReservaOpciones {
  /**
   * Transacción abierta por el llamante. Cuando llega, el alta se ejecuta dentro
   * de ella en lugar de abrir la suya: es la única forma de que reserva y cobro
   * sean atómicos, porque Prisma no anida transacciones.
   */
  tx?: Prisma.TransactionClient;
  /**
   * La cita nace `CONFIRMADA` aunque la sede tenga confirmación MANUAL. El
   * cajero tiene al cliente delante y el pago en la mano: hacerle esperar los 10
   * minutos del temporizador de aceptación no tiene sentido.
   */
  confirmarAlCrear?: boolean;
  /**
   * T-05 · el alta la ejecuta el STAFF de la sede desde el mostrador, no el
   * cliente.
   *
   * En el walk-in el `usuarioId` es el OPERADOR (queda como creador de la cita y
   * como `registradoPor` del cobro), pero no es el cliente. Exigirle una fila en
   * `cliente_barberias` —el vínculo del cliente de verdad— devolvía 403
   * `NO_VINCULADO` a un ADMIN_BARBERIA legítimo y dejaba el mostrador sin poder
   * abrir una cita al vuelo. La autorización del operador no se relaja aquí: la
   * garantizan `RolesGuard` y `VinculoBarberiaGuard` en la ruta.
   */
  operadorDeSede?: boolean;
}

@Injectable()
export class ReservaService {
  private readonly logger = new Logger(ReservaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly disponibilidadService: DisponibilidadService,
    @InjectQueue(QUEUES.RESERVAS) private readonly reservasQueue: Queue,
    private readonly auditoriaService: AuditoriaService,
    // E2-04: reloj y zona centralizados. El fallback permite pruebas unitarias
    // que no montan el módulo compartido; en producción lo inyecta Nest.
    @Optional() private readonly tiempo: TiempoService = new TiempoService(),
    @Optional() private readonly notificacionService?: NotificacionService,
    // E4-02/8 · D22 · Carril B: cola de avisos de hueco liberado. Es opcional
    // para que las pruebas que construyen el servicio sin el módulo sigan
    // funcionando; sin cola, la cancelación no cambia de comportamiento.
    @Optional()
    @InjectQueue(QUEUES.LISTA_ESPERA)
    private readonly listaEsperaQueue?: Queue,
    // Fase 7 · bus de eventos de dominio. Opcional para que las pruebas que
    // construyen el servicio sin el módulo sigan funcionando: sin bus no se
    // publica nada y el flujo de reservas no cambia.
    @Optional() private readonly eventEmitter?: EventEmitter2,
    // Plan «reserva en cola y hora exacta»: recalcular la cola al cancelar.
    @Optional() private readonly colaService?: ColaService,
  ) {}

  /**
   * E2-04: zona horaria de la sede desde `barberias.zona_horaria`. Es la única
   * fuente de la zona; el fallback solo cubre una fila anterior a la migración o
   * un mock de prueba.
   */
  private async zonaDeSede(barberiaId: string, db: any = this.prisma): Promise<string> {
    const barberia = await db.barberia.findUnique({
      where: { id: barberiaId },
      select: { zonaHoraria: true },
    });
    return barberia?.zonaHoraria || ZONA_POR_DEFECTO;
  }

  /**
   * Horizonte de reserva medido en días de la SEDE (E2-04). Antes usaba
   * `new Date()` + `getFullYear/getMonth/getDate` (zona del servidor) y comparaba
   * contra la etiqueta `YYYY-MM-DD` del DTO: con el servidor al oeste de la sede
   * «hoy» podía ser el día anterior.
   */
  private exigirHorizonteDeSede(
    fechaIso: string,
    horizonteDias: number | null | undefined,
    tz: string,
    verbo: 'reservar' | 'agendar',
  ): void {
    if (horizonteDias == null) {
      return;
    }
    const limite = this.tiempo.sumarDias(
      this.tiempo.fechaLocal(this.tiempo.ahora(), tz),
      horizonteDias,
    );

    if (fechaIso.slice(0, 10) > limite) {
      throw reglaDeNegocio(
        'FUERA_DE_HORIZONTE',
        `Solo se puede ${verbo} hasta ${horizonteDias} días de antelación.`,
      );
    }
  }

  /**
   * Cálculo PURO del bloque y su cotización (E2-05/D44). Devuelve el bloque total,
   * la hora de fin, el margen y el desglose de servicios SIN tocar la BD.
   * Lo usa `cotizar` para el flujo INDIVIDUAL; la creación individual comparte la
   * ventana del cliente y el margen de SUS servicios por la vía de
   * `crearReserva`/`bloqueRequeridoParaAlternativas`.
   *
   * D42 (revisada 2026-10-02, §5.4): el margen que se añade al bloque —individual
   * o grupal— sale SIEMPRE de `configuracion_barberia.margen_grupal_minutos`
   * (default 10, rango 0-60). La suma de márgenes individuales (D01, derogada como
   * regla de bloque) solo sobrevive como snapshot por servicio en
   * `participante_servicios.margen_historico`. Por eso:
   *  - `margenTotal` del INDIVIDUAL = `config.margenGrupalMinutos` (NO Σ de
   *    `margenOperativo`).
   *  - `margenOperativo` de cada servicio sigue viajando en el desglose como dato
   *    informativo del snapshot, nunca como parte del bloque.
   */
  private calcularBloque(dto: CreateReservaDto, config: { serviciosCatalogo: any[]; margenGrupalMinutos: number }): BloqueCalculado {
    const duracionTotal = (parseInt(dto.horaFin.slice(0, 2), 10) - parseInt(dto.horaInicio.slice(0, 2), 10)) * 60
      + (parseInt(dto.horaFin.slice(3, 5), 10) - parseInt(dto.horaInicio.slice(3, 5), 10));
    // §5.4 / D42: el margen del bloque es el de configuración de la barbería, no
    // la suma de márgenes operativos de cada servicio (esa suma ya solo es snapshot).
    const margenTotal = config.margenGrupalMinutos;
    const precioTotal = config.serviciosCatalogo.reduce((acc, s) => acc + Number(s.precio), 0);
    return { duracionTotal, margenTotal, precioTotal };
  }

  /**
   * Cotización sin persistir (D44): devuelve bloque total, hora de fin, margen,
   * precio total y desglose de servicios. No graba nada en la BD.
   */
  async cotizar(barberiaId: string, dto: CreateReservaDto) {
    const config = await this.prisma.configuracionBarberia.findUnique({
      where: { barberiaId },
    });
    if (!config) {
      throw new NotFoundException('Configuración de barbería no encontrada');
    }

    // E4-01/6 (D44): la cotización grupal devuelve EXACTAMENTE el mismo bloque y
    // el mismo precio que `crearReserva` para el mismo grupo. Comparten la función
    // pura del dominio y las mismas validaciones de forma y capacidad, en el
    // mismo orden (capacidad antes que disponibilidad).
    if (dto.tipo === 'GRUPAL') {
      if (!config.aceptaGrupal) {
        throw reglaDeNegocio('GRUPAL_NO_DISPONIBLE', 'La barbería no acepta reservas grupales.');
      }

      const participantes = (dto.participantes ?? []).map((p) => ({
        nombre: p.nombre,
        esAdultoResponsable: p.esAdultoResponsable,
        servicios: p.servicios ?? [],
      }));

      const problema = validarGrupoGrupal(participantes, {
        maxPersonasTotal: config.maxPersonasTotal,
        maxNinos: config.maxNinos,
      });

      if (problema) {
        if (problema.tipo === 'CAPACIDAD') {
          throw reglaDeNegocio('CAPACIDAD_EXCEDIDA', mensajeDeProblema(problema), {
            campo: problema.campo,
            limite: problema.limite,
            solicitado: problema.solicitado,
          });
        }
        throw errorDeSolicitud('PARTICIPANTES_INVALIDOS', mensajeDeProblema(problema));
      }

      const idsGrupales = [...new Set(participantes.flatMap((p) => p.servicios))];
      const catalogoGrupal = await this.prisma.servicio.findMany({
        where: { id: { in: idsGrupales }, barberiaId, estado: 'ACTIVO' },
      });

      if (catalogoGrupal.length !== idsGrupales.length) {
        throw errorDeSolicitud(
          'SERVICIO_FUERA_DE_BARBERIA',
          'Uno o más servicios seleccionados no existen, no pertenecen a esta barbería o están inactivos.',
        );
      }

      const catalogoGrupalPorId = new Map(catalogoGrupal.map((s) => [s.id, s]));
      const resueltos = participantes.map((p) => ({
        nombre: p.nombre,
        esAdultoResponsable: p.esAdultoResponsable,
        servicios: p.servicios.map((id) => {
          const servicio = catalogoGrupalPorId.get(id)!;
          return {
            id,
            nombre: servicio.nombre,
            duracionEstimada: servicio.duracionEstimada,
            precio: Number(servicio.precio),
          };
        }),
      }));

      const bloque = calcularBloqueGrupal(resueltos, config.margenGrupalMinutos ?? 10);

      // La hora de fin es la de los SERVICIOS (Σ duraciones): el margen grupal va
      // aparte, como en la reserva persistida y en la disponibilidad.
      const [hInicio, mInicio] = dto.horaInicio.split(':').map(Number);
      const finEnMinutos = hInicio * 60 + mInicio + bloque.duracionServicios;
      const horaFinGrupal = `${String(Math.floor(finEnMinutos / 60) % 24).padStart(2, '0')}:${String(finEnMinutos % 60).padStart(2, '0')}`;

      return {
        barberiaId,
        fecha: dto.fecha,
        horaFin: horaFinGrupal,
        bloqueTotal: {
          duracionTotal: bloque.duracionTotal,
          margenTotal: bloque.margenGrupal,
          precioTotal: bloque.precioTotal,
        },
        desgloseServicios: resueltos.flatMap((participante, participanteIndex) =>
          participante.servicios.map((servicio) => ({
            servicioId: servicio.id,
            nombre: servicio.nombre,
            precio: servicio.precio,
            duracionEstimada: servicio.duracionEstimada,
            margenOperativo: 0,
            participanteIndex,
          })),
        ),
      };
    }

    // V3 fase 4 · cotización del catálogo híbrido: mismo contrato de respuesta
    // que la heredada, pero el bloque, el precio y el desglose salen del catálogo
    // del barbero. El margen de la sede sigue siendo el único margen del bloque
    // (D42), igual que en la reserva que se va a crear.
    const idsHibridos = dto.serviciosBarberoIds ?? [];
    if (idsHibridos.length > 0) {
      if ((dto.serviciosIds?.length ?? 0) > 0) {
        throw errorDeSolicitud(
          'CATALOGO_AMBIGUO',
          'Una reserva no puede mezclar servicios del catálogo de la sede con servicios propios de un barbero.',
        );
      }
      if (!dto.barberoId) {
        throw errorDeSolicitud(
          'BARBERO_REQUERIDO',
          'Los servicios propios pertenecen a un barbero: hay que indicar cuál los realiza.',
        );
      }

      // T-20 · la categoría es GLOBAL (`barberiaId: null`); la sede vive en
      // `servicios_barbero.barberia_id`. Filtrar la categoría por sede dejaba
      // fuera todo el catálogo híbrido actual y rompía la cotización.
      const serviciosHibridos = await this.prisma.servicioBarbero.findMany({
        where: {
          id: { in: idsHibridos },
          barberoId: dto.barberoId,
          barberiaId,
          activo: true,
          categoria: { activa: true },
        },
      });

      if (serviciosHibridos.length !== idsHibridos.length) {
        throw errorDeSolicitud(
          'SERVICIO_FUERA_DE_BARBERIA',
          'Uno o más servicios del barbero no existen, no pertenecen a su catálogo en esta sede o están inactivos.',
        );
      }

      const margenHibrido = config.margenGrupalMinutos ?? 10;
      const duracionHibrida = serviciosHibridos.reduce((acc, s) => acc + s.duracionMinutos, 0);
      const precioHibrido = serviciosHibridos.reduce((acc, s) => acc + Number(s.precio), 0);

      const [hInicioHibrido, mInicioHibrido] = dto.horaInicio.split(':').map(Number);
      const finHibridoEnMinutos = hInicioHibrido * 60 + mInicioHibrido + duracionHibrida;
      const horaFinHibrida = `${String(Math.floor(finHibridoEnMinutos / 60) % 24).padStart(2, '0')}:${String(finHibridoEnMinutos % 60).padStart(2, '0')}`;

      return {
        barberiaId,
        fecha: dto.fecha,
        horaFin: horaFinHibrida,
        bloqueTotal: {
          duracionTotal: duracionHibrida + margenHibrido,
          margenTotal: margenHibrido,
          precioTotal: precioHibrido,
        },
        desgloseServicios: serviciosHibridos.map((s) => ({
          servicioBarberoId: s.id,
          nombre: s.nombrePersonalizado,
          precio: Number(s.precio),
          duracionEstimada: s.duracionMinutos,
          margenOperativo: 0,
        })),
      };
    }

    const serviciosCatalogo = await this.prisma.servicio.findMany({
      where: {
        id: { in: dto.serviciosIds ?? [] },
        barberiaId,
        estado: 'ACTIVO',
      },
    });
    if (serviciosCatalogo.length !== (dto.serviciosIds ?? []).length) {
      throw errorDeSolicitud(
        'SERVICIO_FUERA_DE_BARBERIA',
        'Uno o más servicios seleccionados no existen, no pertenecen a esta barbería o están inactivos.',
      );
    }

    const { duracionTotal, margenTotal, precioTotal } = this.calcularBloque(dto, {
      serviciosCatalogo,
      margenGrupalMinutos: config.margenGrupalMinutos ?? 10,
    });

    // La hora de fin del bloque se devuelve tal cual la pidió el cliente: el DTO
    // ya la validó como HH:mm. Antes se reconstruía con `new Date(...)` y se
    // formateaba con `toISOString()`, lo que descartaba los minutos (`10:30` →
    // `10:00`) y además desplazaba la hora al convertir a UTC fuera de UTC.
    const [hFin, mFin] = dto.horaFin.split(':').map(Number);
    const horaFin = `${String(hFin).padStart(2, '0')}:${String(mFin).padStart(2, '0')}`;

    return {
      barberiaId,
      fecha: dto.fecha,
      horaFin,
      bloqueTotal: { duracionTotal, margenTotal, precioTotal },
      desgloseServicios: serviciosCatalogo.map((s) => ({
        servicioId: s.id,
        nombre: s.nombre,
        precio: Number(s.precio),
        duracionEstimada: s.duracionEstimada,
        margenOperativo: s.margenOperativo ?? 0,
      })),
    };
  }

  /**
   * E4-02 · Carril A (D47/D37): cuando un tramo no cabe, el error de negocio
   * viaja con las alternativas más cercanas de ESE mismo día.
   *
   * Se ejecuta FUERA de la transacción —la promesa ya rechazó y el `FOR UPDATE`
   * de la sede quedó liberado— y SOLO LEE: la sugerencia no retiene nada y se
   * revalida al confirmar, donde un hueco ya ocupado responde 409
   * `CONFLICTO_HORARIO` (§E4-02/4). Si no hay ninguna alternativa real el error
   * viaja tal cual: nunca se promete un hueco que no existe.
   */
  private async agregarAlternativasAlError(
    error: unknown,
    barberiaId: string,
    contexto: {
      fecha: string;
      horaInicio: string;
      horaFin: string;
      /** Tipo de reserva: gobierna `acepta_individual`/`acepta_grupal`. */
      tipo?: string;
      /** Participantes del grupo, para medir el bloque real (D46/D42). */
      participantes?: readonly { servicios: readonly string[] }[];
      /** V3 fase 5 · barbero de la cita: sus alternativas respetan su horario. */
      barberoId?: string;
      /** Reprogramar: la reserva de origen de su margen histórico. */
      reservaId?: string;
    },
  ): Promise<never> {
    // `getResponse()` devuelve `string | object`, así que el `codigo` solo
    // existe cuando la respuesta es el objeto del contrato D40.
    const respuesta = error instanceof HttpException ? error.getResponse() : undefined;
    const codigo =
      typeof respuesta === 'object' && respuesta !== null
        ? (respuesta as { codigo?: string }).codigo
        : undefined;

    // Solo los errores de agenda y de capacidad merecen alternativas.
    if (codigo !== 'CONFLICTO_HORARIO' && codigo !== 'CAPACIDAD_EXCEDIDA') {
      throw error;
    }

    const config = await this.prisma.configuracionBarberia.findUnique({ where: { barberiaId } });

    // §E4-02/3: sin alternativas si la sede está pausada o no acepta esa
    // modalidad: no se sugiere un hueco que no se podría tomar.
    if (!config || !config.nuevasReservasActivas) {
      throw error;
    }
    if (contexto.tipo === 'GRUPAL' && !config.aceptaGrupal) {
      throw error;
    }
    if (contexto.tipo && contexto.tipo !== 'GRUPAL' && !config.aceptaIndividual) {
      throw error;
    }

    // §E4-02/2: las alternativas viven dentro del horizonte de la sede.
    const tz = await this.zonaDeSede(barberiaId);
    try {
      this.exigirHorizonteDeSede(contexto.fecha, config.horizonteReservaDias, tz, 'reservar');
    } catch {
      throw error;
    }

    const bloque = await this.bloqueRequeridoParaAlternativas(barberiaId, contexto, config);

    const alternativas = await this.disponibilidadService.buscarAlternativas({
      barberiaId,
      fecha: contexto.fecha,
      duracionRequeridaMinutos: bloque.duracionServicios + bloque.margen,
      horaObjetivo: contexto.horaInicio,
      barberoId: contexto.barberoId,
    });

    if (alternativas.length === 0) {
      throw error;
    }

    this.lanzarConAlternativas(error, alternativas);
  }

  /**
   * Duración y margen del bloque que no cabió, para medir alternativas reales
   * (§5.4): en grupales manda Σ duraciones de los servicios del grupo; en los
   * demás, la ventana pedida.
   *
   * D42 (revisada 2026-10-02): el margen de la sede (`margen_grupal_minutos`)
   * se aplica al bloque en toda modalidad, individual o grupal, porque es el
   * margen que la reserva va a ocupar en la agenda (`Σ duraciones + margen`).
   * El sprint de estabilización (H57, 2026-10-12) lo había anulado para el
   * individual (margen = 0), que es la contradicción que se corrige aquí: las
   * alternativas se miden para el mismo bloque que la reserva ocuparía.
   */
  private async bloqueRequeridoParaAlternativas(
    barberiaId: string,
    contexto: {
      horaInicio: string;
      horaFin: string;
      tipo?: string;
      participantes?: readonly { servicios: readonly string[] }[];
      reservaId?: string;
    },
    config: { margenGrupalMinutos: number },
  ): Promise<{ duracionServicios: number; margen: number }> {
    // §5.4 / D42: el margen de la sede se aplica al bloque en cualquier modalidad.
    let margen = config.margenGrupalMinutos ?? 10;

    if (contexto.reservaId) {
      // Reprogramar: el bloque pactado sigue siendo el que hay que cubrir.
      const original = await this.prisma.reserva.findUnique({
        where: { id: contexto.reservaId },
        select: { margenGrupalHistorico: true },
      });
      margen = original?.margenGrupalHistorico ?? margen;
    }

    let ventana: number;
    try {
      const { inicio, fin } = validateTimeRange(contexto.horaInicio, contexto.horaFin);
      ventana = (fin.getTime() - inicio.getTime()) / 60000;
    } catch {
      // Una ventana inválida no puede medirse: sin bloque no hay alternativa.
      return { duracionServicios: 0, margen };
    }

    if (contexto.tipo === 'GRUPAL') {
      const ids = [...new Set((contexto.participantes ?? []).flatMap((p) => p.servicios))];
      const servicios = ids.length
        ? await this.prisma.servicio.findMany({
            where: { id: { in: ids }, barberiaId, estado: 'ACTIVO' },
          })
        : [];
      const duracionServicios = servicios.reduce((acc, s) => acc + s.duracionEstimada, 0);
      return { duracionServicios: duracionServicios > 0 ? duracionServicios : ventana, margen };
    }

    return { duracionServicios: ventana, margen };
  }

  /** Re-lanza el error conservando status y código, con el array añadido. */
  private lanzarConAlternativas(error: unknown, alternativas: AlternativaEtiquetada[]): never {
    const cuerpo = error instanceof HttpException ? error.getResponse() : undefined;
    const base = (typeof cuerpo === 'object' && cuerpo !== null ? cuerpo : {}) as Record<string, unknown>;

    if (error instanceof ConflictException) {
      throw new ConflictException({ ...base, alternativas });
    }
    if (error instanceof UnprocessableEntityException) {
      throw new UnprocessableEntityException({ ...base, alternativas });
    }
    throw error;
  }

  async crearReserva(
    clienteId: string,
    barberiaId: string,
    dto: CreateReservaDto,
    opciones: CrearReservaOpciones = {},
  ) {
    const { inicio, fin } = validateTimeRange(dto.horaInicio, dto.horaFin);
    // E2-04: la fecha es una etiqueta `DATE`; se normaliza con el servicio central.
    const fecha = this.tiempo.fechaDeCalendario(dto.fecha);

    const duracionSolicitada = (fin.getTime() - inicio.getTime()) / 60000;

    // V3 fase 4 · el catálogo híbrido es una ALTERNATIVA al catálogo heredado, no
    // un añadido. Estas cuatro comprobaciones son de forma y se resuelven antes
    // de la transacción: un rechazo no necesita serializar la sede entera.
    const idsHibridos = dto.serviciosBarberoIds ?? [];
    const esHibrido = idsHibridos.length > 0;

    if (esHibrido && dto.tipo === 'GRUPAL') {
      throw errorDeSolicitud(
        'CATALOGO_HIBRIDO_GRUPAL',
        'La reserva grupal sigue usando el catálogo de la sede; los servicios propios de un barbero son para reservas individuales.',
      );
    }

    if (esHibrido && (dto.serviciosIds?.length ?? 0) > 0) {
      throw errorDeSolicitud(
        'CATALOGO_AMBIGUO',
        'Una reserva no puede mezclar servicios del catálogo de la sede con servicios propios de un barbero.',
      );
    }

    if (!esHibrido && dto.tipo !== 'GRUPAL' && (dto.serviciosIds?.length ?? 0) === 0 && !dto.comboId) {
      throw errorDeSolicitud(
        'SERVICIOS_REQUERIDOS',
        'Debe indicar al menos un servicio del catálogo de la sede o del catálogo de un barbero.',
      );
    }

    if (esHibrido && !dto.barberoId) {
      throw errorDeSolicitud(
        'BARBERO_REQUERIDO',
        'Los servicios propios pertenecen a un barbero: hay que indicar cuál los realiza.',
      );
    }

    const ejecutar = async (tx: Prisma.TransactionClient) => {
      // 0. Orden de validaciones (principio 9): sesión → rol → DTO → sede
      //    ACTIVA (P-SD-4) → vinculación ACTIVO con esa barbería → no restringido
      //    → configuración (pausa, tipo aceptado, horizonte, max_pendientes) →
      //    bloque → servicios y combos activos de ESA barbería → disponibilidad
      //    bajo SERIALIZABLE y FOR UPDATE → persistir con snapshots y
      //    modo_confirmacion.
      //
      //    Las reglas de negocio se resuelven ANTES del lock FOR UPDATE: un
      //    rechazo por D40 (403/422) no necesita serializar la barbería entera.

      // P-SD-4: una sede suspendida no admite NUEVA demanda de nadie, así que
      // esta regla va ANTES que la del vínculo —es una decisión de la
      // plataforma, no una relación entre el cliente y la sede— y responde 422
      // `SEDE_INACTIVA` (misma familia que `RESERVAS_PAUSADAS`). Las reservas
      // abiertas de la sede siguen siendo operables por su staff.
      await exigirSedeActiva(tx, barberiaId);

      // F3-03 · el walk-in se abre en una columna de la agenda, así que el
      // barbero es obligatorio y tiene que ser un BARBERO activo de ESTA sede.
      // El modal ya lo exige; la regla vive aquí para que una petición directa
      // no pueda saltársela.
      if (opciones.operadorDeSede) {
        await this.exigirBarberoDeSedeParaWalkIn(tx, barberiaId, dto.barberoId);
      }

      // T-05 · el walk-in lo teclea el operador sobre alguien sin cuenta: el
      // vínculo que se comprueba aquí es el del CLIENTE, así que con
      // `operadorDeSede` no aplica (una cuenta de staff no tiene fila en
      // `cliente_barberias`). Tampoco aplica la restricción por inasistencias,
      // que es del cliente y no del operador.
      if (!opciones.operadorDeSede) {
        const vinculo = await tx.clienteBarberia.findUnique({
          where: {
            uk_cliente_barberia: {
              usuarioId: clienteId,
              barberiaId,
            },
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
      }

      const config = await tx.configuracionBarberia.findUnique({
        where: { barberiaId },
      });

      if (!config) {
        throw new NotFoundException('Configuración de barbería no encontrada');
      }

      // E2-04: la zona de la sede se lee una vez y gobierna TODAS las
      // conversiones etiqueta ↔ instante de esta reserva.
      const tz = await this.zonaDeSede(barberiaId, tx);

      if (!config.nuevasReservasActivas) {
        throw reglaDeNegocio(
          'RESERVAS_PAUSADAS',
          'La barbería no está aceptando nuevas reservas actualmente.',
        );
      }

      // E4-01: cada modalidad tiene su propia bandera. Antes `acepta_individual`
      // se aplicaba a cualquier tipo, de modo que una sede con grupales activos e
      // individuales apagados rechazaba también los grupos: ahora cada bandera
      // gobierna solo su modalidad y `acepta_grupal = false` sigue respondiendo
      // 422 `GRUPAL_NO_DISPONIBLE` en lugar de ignorar el tipo en silencio.
      const esGrupal = dto.tipo === 'GRUPAL';

      if (!esGrupal && !config.aceptaIndividual) {
        throw reglaDeNegocio(
          'RESERVAS_PAUSADAS',
          'La barbería no está aceptando reservas de tipo individual.',
        );
      }

      if (esGrupal && !config.aceptaGrupal) {
        throw reglaDeNegocio('GRUPAL_NO_DISPONIBLE', 'La barbería no acepta reservas grupales.');
      }

      // Horizonte de reserva: la fecha de la cita no puede superar "hoy +
      // horizonte_reserva_dias", con "hoy" medido en la zona de la SEDE (E2-04).
      this.exigirHorizonteDeSede(dto.fecha, config.horizonteReservaDias, tz, 'reservar');

      // Límite de reservas pendientes de la SEDE: mientras la barbería acumule
      // max_pendientes sin resolver (PENDIENTE o PROPUESTA_PENDIENTE) no admite
      // más, sea de quien sea la solicitud.
      if (config.maxPendientes != null) {
        const pendientes = await tx.reserva.count({
          where: {
            barberiaId,
            estado: { in: [ESTADOS.PENDIENTE, ESTADOS.PROPUESTA_PENDIENTE] },
          },
        });

        if (pendientes >= config.maxPendientes) {
          throw reglaDeNegocio(
            'LIMITE_PENDIENTES',
            `La barbería ya tiene ${pendientes} reservas pendientes (máximo ${config.maxPendientes}).`,
          );
        }
      }

      // E4-01 §3 (D46): la forma del grupo y su CAPACIDAD se evalúan ANTES del
      // lock. Un rechazo por capacidad no necesita serializar la sede entera y,
      // por precedencia (§E4-01/7), su motivo debe ganarle a CONFLICTO_HORARIO.
      let participantesGrupales: ParticipanteParaValidar[] = [];
      if (esGrupal) {
        participantesGrupales = (dto.participantes ?? []).map((p) => ({
          nombre: p.nombre,
          esAdultoResponsable: p.esAdultoResponsable,
          servicios: p.servicios ?? [],
        }));

        const problema = validarGrupoGrupal(participantesGrupales, {
          maxPersonasTotal: config.maxPersonasTotal,
          maxNinos: config.maxNinos,
        });

        if (problema) {
          if (problema.tipo === 'CAPACIDAD') {
            throw reglaDeNegocio('CAPACIDAD_EXCEDIDA', mensajeDeProblema(problema), {
              campo: problema.campo,
              limite: problema.limite,
              solicitado: problema.solicitado,
            });
          }
          // §E4-01/2: un grupo mal formado (dos adultos, sin niños o un
          // participante sin servicios) es una petición que no aplica, no una
          // capacidad agotada: 400 con el mismo familia de códigos que
          // SERVICIO_FUERA_DE_BARBERIA.
          throw errorDeSolicitud('PARTICIPANTES_INVALIDOS', mensajeDeProblema(problema));
        }
      }

      // Bloqueo pesimista sobre la barbería (row-level lock) para evitar Race Conditions
      await this.bloquearSedeParaEscritura(tx, barberiaId);

      // V3 · el barbero es un recurso COMPARTIDO entre sedes: la fila de la sede
      // solo serializa las altas de ESTA sede, así que un barbero con rol en dos
      // sedes podía recibir dos citas a la misma hora por dos peticiones
      // simultáneas. Su fila es el punto de serialización que ambas comparten.
      // El orden (sede → barbero) es el mismo en todas las transacciones, así
      // que no introduce un ciclo de espera.
      if (dto.barberoId) {
        await this.bloquearBarberoParaEscritura(tx, dto.barberoId);
      }

      // 1. Obtener y validar servicios del catálogo (T6.2 Snapshot Histórico Inmutable).
      //    E4-01: en la reserva grupal el catálogo se resuelve POR PARTICIPANTE y
      //    el bloque sale de Σ duraciones + UN margen (D42/§5.4); el `horaFin` de
      //    la petición es solo la ventana del cliente, nunca el bloque (D44).
      let comboCargado: any = null;
      let idsComboServicios: string[] = [];
      if (dto.comboId) {
        comboCargado = await tx.combo.findUnique({
          where: { id: dto.comboId },
          include: { comboItemsAsParent: { include: { servicio: true } } },
        });
        if (
          !comboCargado ||
          comboCargado.barberiaId !== barberiaId ||
          comboCargado.estado !== 'ACTIVO'
        ) {
          throw errorDeSolicitud(
            'COMBO_FUERA_DE_BARBERIA',
            'El combo no existe, no pertenece a esta barbería o está inactivo.',
          );
        }
        idsComboServicios = (comboCargado.comboItemsAsParent ?? [])
          .map((i: any) => i.servicioId)
          .filter((x: any) => !!x);
        if (idsComboServicios.length === 0) {
          throw errorDeSolicitud('COMBO_SIN_SERVICIOS', 'El combo no tiene servicios incluidos.');
        }
      }

      const idsSolicitados = esGrupal
        ? [...new Set(participantesGrupales.flatMap((p) => p.servicios))]
        : dto.comboId
          ? idsComboServicios
          : (dto.serviciosIds ?? []);

      const serviciosCatalogo = esHibrido
        ? []
        : await tx.servicio.findMany({
            where: {
              id: { in: idsSolicitados },
              barberiaId,
              estado: 'ACTIVO',
            },
          });

      if (!esHibrido && serviciosCatalogo.length !== idsSolicitados.length) {
        throw errorDeSolicitud(
          'SERVICIO_FUERA_DE_BARBERIA',
          'Uno o más servicios seleccionados no existen, no pertenecen a esta barbería o están inactivos.',
        );
      }

      // V3 fase 4 + T-20 · el catálogo del barbero se valida con TRES
      // condiciones que el cliente no puede saltarse: el servicio es de ese
      // barbero, es de ESTA sede (`servicios_barbero.barberia_id`) y está activo,
      // con su categoría global activa. La categoría ya no guarda la sede
      // (`barberiaId: null`); exigirla ahí rechazaba todo el catálogo híbrido.
      const serviciosHibridos = esHibrido
        ? await tx.servicioBarbero.findMany({
            where: {
              id: { in: idsHibridos },
              barberoId: dto.barberoId as string,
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

      const catalogoPorId = new Map(serviciosCatalogo.map((s) => [s.id, s]));

      /** Participantes con sus servicios ya resueltos contra el catálogo de la sede. */
      const participantesResueltos = esGrupal
        ? participantesGrupales.map((p) => ({
            nombre: p.nombre ?? 'Participante',
            esAdultoResponsable: p.esAdultoResponsable,
            servicios: p.servicios.map((id) => {
              const servicio = catalogoPorId.get(id)!;
              return {
                id,
                duracionEstimada: servicio.duracionEstimada,
                precio: Number(servicio.precio),
              };
            }),
          }))
        : [];

      const bloqueGrupal = esGrupal
        ? calcularBloqueGrupal(participantesResueltos, config.margenGrupalMinutos ?? 10)
        : null;

      // V3 fase 4 · en el flujo híbrido la duración y el precio salen del catálogo
      // del BARBERO, nunca de lo que mande el cliente: es el servidor quien
      // decide cuánto se tarda y cuánto se cobra.
      const duracionTotalServicios = bloqueGrupal
        ? bloqueGrupal.duracionServicios
        : esHibrido
          ? serviciosHibridos.reduce((acc, s) => acc + s.duracionMinutos, 0)
          : dto.comboId
            ? Number(comboCargado.duracionPropia)
            : serviciosCatalogo.reduce((acc, s) => acc + s.duracionEstimada, 0);
      const precioTotalCatalogo = bloqueGrupal
        ? bloqueGrupal.precioTotal
        : esHibrido
          ? serviciosHibridos.reduce((acc, s) => acc + Number(s.precio), 0)
          : dto.comboId
            ? Number(comboCargado.precioEspecial)
            : serviciosCatalogo.reduce((acc, s) => acc + Number(s.precio), 0);
      if (duracionSolicitada < duracionTotalServicios) {
        throw new BadRequestException(
          `La duración solicitada (${duracionSolicitada} min) es insuficiente para los servicios seleccionados (mínimo ${duracionTotalServicios} min)`,
        );
      }

      // D42 (revisada 2026-10-02, §5.4): el margen de la sede es un campo propio de
      // la barbería (`configuracion_barberia.margen_grupal_minutos`, default 10,
      // rango 0-60) y se aplica AL BLOQUE —individual o grupal—, snapshotteado en
      // `reservas.margen_grupal_historico` al crear la reserva. Nunca la suma de
      // márgenes operativos de cada servicio (D01 como regla de bloque, derogada) y
      // nunca provisto por el cliente (D44).
      const margenFinal = config.margenGrupalMinutos ?? 10;

      // 2. Verificamos disponibilidad en tiempo real delegando a Agenda/Disponibilidad
      //    E4-01: en grupales se mide contra el bloque CALCULADO (Σ duraciones),
      //    no contra la ventana tecleada; así el único margen del grupo cierra el
      //    bloque igual que en la cotización y en la agenda (D42/§5.4).
      //    V3 fase 4: el híbrido se mide igual —el fin lo fija el catálogo del
      //    barbero, así que la ventana tecleada puede quedarse corta pero nunca
      //    alargar el bloque—.
      const duracionParaDisponibilidad =
        esGrupal || esHibrido ? duracionTotalServicios : duracionSolicitada;

      // V3 fase 5: si la cita lleva barbero, su horario y su descanso cuentan.
      // Sin esto, un cliente podía reservar justo en el almuerzo del barbero que
      // había elegido y la agenda de la sede lo aceptaba como hueco libre.
      const disponibilidades = await this.disponibilidadService.calcularDisponibilidad({
        barberiaId,
        fecha,
        duracionTotal: duracionParaDisponibilidad,
        margenRequerido: margenFinal,
        barberoId: dto.barberoId ?? undefined,
        encadenado: true,
      }, tx);

      // E2-04/H36: el bloque solicitado se compone como INSTANTE en la zona de la
      // sede. Antes `new Date(fecha); setHours(...)` usaba la zona del servidor y
      // comparaba contra slots igual de desplazados: el día equivocado no se
      // notaba, pero el instante real de la cita quedaba 4 h fuera de lugar.
      //
      // E4-01 §5: el fin de los SERVICIOS se deriva de Σ duraciones (el margen va
      // aparte en `margen_grupal_historico`), de modo que la agenda sigue
      // ocupando `Σ + un margen` y nunca un margen por participante.
      const horaFinServicios =
        esGrupal || esHibrido || !!dto.comboId
          ? new Date(inicio.getTime() + duracionTotalServicios * 60000)
          : fin;

      const inicioCita = this.tiempo.aInstante(dto.fecha, dto.horaInicio, tz);
      const finCita = this.tiempo.aInstante(dto.fecha, horaRelojHHMM(horaFinServicios), tz);

      const finConMargen = new Date(finCita.getTime() + margenFinal * 60000);

      // Plan «hora exacta»: los huecos son inicios REALES encadenados y el
      // margen de preparación ya va entre un hueco y el siguiente. El bloque
      // pedido tiene que empezar en ese inicio y caber dentro del servicio.
      let isAvailable = disponibilidades.some(slot =>
        inicioCita.getTime() >= slot.inicio.getTime() &&
        inicioCita.getTime() < slot.fin.getTime() &&
        finCita.getTime() <= slot.fin.getTime()
      );

      // Plan «hora exacta»: la rejilla encadenada se proyecta desde «ahora» y
      // cambia de minuto a minuto, así que la hora elegida puede no estar en la
      // proyección del instante de confirmar aunque el bloque siga libre. Se
      // valida contra la agenda real (sin solapes y antes del cierre).
      if (
        !isAvailable &&
        typeof this.disponibilidadService.estaBloqueExactoLibre === 'function'
      ) {
        isAvailable = await this.disponibilidadService.estaBloqueExactoLibre(
          {
            barberiaId,
            fecha,
            inicio: inicioCita,
            fin: finCita,
            barberoId: dto.barberoId ?? undefined,
            margenCierreMinutos: margenFinal,
          },
          tx,
        );
      }

      // Walk-In: el staff teclea la hora real de llegada (p. ej. 15:15), que no
      // tiene por qué caer en la rejilla de 30 minutos de la disponibilidad.
      // Si el bloque exacto cabe en la jornada y no solapa nada, se acepta.
      // La comprobación es la misma fuente de datos y usa el reloj del servidor.
      if (
        !isAvailable &&
        opciones.operadorDeSede &&
        typeof this.disponibilidadService.estaBloqueLibre === 'function'
      ) {
        isAvailable = await this.disponibilidadService.estaBloqueLibre({
          barberiaId,
          fecha,
          inicio: inicioCita,
          fin: finConMargen,
          barberoId: dto.barberoId ?? undefined,
        }, tx);
      }

      if (!isAvailable) {
        // D40/§6: el conflicto de agenda es un error de negocio y viaja con su
        // código, igual que en aceptar (E3-04) y reprogramar (E3-06). Sin él, el
        // cliente no puede distinguir «el hueco se ocupó» de cualquier otro 409
        // —y el grupo no puede recibir el motivo real (§E4-01/7).
        throw errorDeConflicto(
          'CONFLICTO_HORARIO',
          'El horario seleccionado ya no está disponible o se solapa con un bloqueo/reserva',
        );
      }

      // V3 · el motor de disponibilidad mira las reservas de UNA sede, así que
      // por sí solo no ve que el mismo barbero esté ocupado en otra. Con el lock
      // del barbero ya tomado, esta consulta cierra ese hueco: es bloqueante en
      // el sentido que importa (nadie más puede escribir su agenda mientras la
      // transacción vive) y su índice es `reservas_barbero_id_idx`.
      if (dto.barberoId) {
        await this.exigirBarberoSinSolape(
          tx,
          dto.barberoId,
          fecha,
          inicio,
          horaFinServicios,
          margenFinal,
        );
      }

      // Fase 3 · modo EFECTIVO del alta. La sede puede tener confirmación
      // MANUAL, pero una cita cobrada en mostrador nace ya confirmada: el
      // cajero tiene al cliente delante y el dinero en la mano. Cambiar este
      // valor —y no cada rama por separado— mantiene coherentes el estado
      // inicial, el temporizador, el modo guardado y los avisos.
      const modoConfirmacion: string = opciones.confirmarAlCrear
        ? 'AUTOMATICA'
        : config.modoReserva;

      const expiraAt =
        modoConfirmacion === 'MANUAL'
          ? new Date(this.tiempo.ahora().getTime() + 10 * 60000)
          : null;

      // E2-02 §5.2 (filas 1 y 2): MANUAL nace `PENDIENTE` con temporizador de 10
      // minutos; AUTOMATICA nace `CONFIRMADA` sin temporizador. La creación pasa
      // por la máquina igual que el resto de transiciones; el actor es el CLIENTE
      // porque la reserva es suya aunque la teclee el staff (walk-in).
      const estadoInicial: EstadoReserva =
        modoConfirmacion === 'AUTOMATICA' ? ESTADOS.CONFIRMADA : ESTADOS.PENDIENTE;
      ReservaStateMachine.assertTransition(null, estadoInicial, ACTORES.CLIENTE);

      // F3-01 · el walk-in se teclea sobre alguien sin cuenta: el nombre visible
      // de la cita viaja con la reserva. Un nombre vacío o de solo espacios se
      // guarda NULL, nunca como cadena en blanco.
      const nombreInvitado = opciones.operadorDeSede
        ? dto.nombreInvitado?.trim() || null
        : null;

      // 3. Crear reserva con snapshot financiero inmutable congelado
      const reserva = await tx.reserva.create({
        data: {
          barberiaId,
          clienteId,
          nombreInvitado,
          barberoId: dto.barberoId || null,
          tipoReserva: esGrupal ? 'GRUPAL' : 'INDIVIDUAL',
          fechaCita: fecha,
          horaInicio: inicio,
          horaFin: horaFinServicios,
          margenGrupalHistorico: margenFinal,
          totalPagar: precioTotalCatalogo, // Fijado inmutablemente desde el catálogo
          estado: estadoInicial,
          modoConfirmacion,
          expiraAt,
        },
      });

      // 4. Crear los participantes y vincular el snapshot inmutable de cada
      //    servicio (T6.2). E4-01 §5: en grupales hay UNA fila de participante por
      //    persona y `participante_servicios.margen_historico = 0` SIEMPRE — el
      //    único margen del grupo vive en `reservas.margen_grupal_historico`.
      if (esGrupal) {
        for (const participanteGrupal of participantesResueltos) {
          const filaParticipante = await tx.participanteReserva.create({
            data: {
              reservaId: reserva.id,
              esAdultoResponsable: participanteGrupal.esAdultoResponsable,
              nombreParticipante: participanteGrupal.nombre,
            },
          });

          await tx.participanteServicio.createMany({
            data: participanteGrupal.servicios.map((servicio) => ({
              participanteId: filaParticipante.id,
              servicioId: servicio.id,
              precioHistorico: servicio.precio,
              duracionHistorica: servicio.duracionEstimada,
              margenHistorico: 0,
            })),
          });
        }

        // E4-01/8: auditoría con el CONTEO de participantes. Los nombres de los
        // niños nunca viajan al log de auditoría (principio 2 de privacidad).
        await this.auditoriaService.registrarEvento(
          {
            usuarioId: clienteId,
            accion: 'RESERVA_CREADA',
            entidad: 'Reserva',
            entidadId: reserva.id,
            contexto: {
              barberiaId,
              tipoReserva: 'GRUPAL',
              participantes: participantesResueltos.length,
            },
          },
          tx,
        );
      } else {
        const participante = await tx.participanteReserva.create({
          data: {
            reservaId: reserva.id,
            esAdultoResponsable: true,
            nombreParticipante: dto.nombreInvitado ? dto.nombreInvitado : 'Titular',
          }
        });

        // El snapshot apunta a UNO de los dos catálogos: `servicio_id` en el
        // heredado, `servicio_barbero_id` en el híbrido. El CHECK de la migración
        // impide las dos columnas a la vez y la fila vacía.
        const serviciosData = esHibrido
          ? serviciosHibridos.map((s) => ({
              participanteId: participante.id,
              servicioBarberoId: s.id,
              precioHistorico: s.precio,
              duracionHistorica: s.duracionMinutos,
              // El híbrido no tiene «margen operativo»: ese margen es del
              // catálogo heredado. El de la sede vive en la reserva.
              margenHistorico: 0,
            }))
          : serviciosCatalogo.map((s) => ({
              participanteId: participante.id,
              servicioId: s.id,
              precioHistorico: s.precio,
              duracionHistorica: s.duracionEstimada,
              margenHistorico: s.margenOperativo ?? 0,
            }));

        await tx.participanteServicio.createMany({
          data: serviciosData,
        });
      }

      this.logger.log(`Reserva ${reserva.id} creada para barbería ${barberiaId} con snapshot financiero de $${precioTotalCatalogo}`);

      if (modoConfirmacion === 'MANUAL') {
        // E3-04: el job lleva un `jobId` DETERMINISTA para que aceptar o
        // rechazar puedan cancelarlo. Con un id aleatorio de BullMQ no habría
        // forma de encontrarlo después. Además es idempotente: reencolar la
        // misma reserva no duplica el job.
        //
        // H62 (2026-10-14): el encolado es BEST-EFFORT y con techo de tiempo.
        // Este job es defensa en profundidad —expira lo que nadie confirmó—, no
        // parte del contrato del alta: el cliente tiene que salir con su 201
        // aunque la cola no esté. Antes, el rechazo de `add` se propagaba desde
        // DENTRO de esta transacción, así que se revertía la reserva entera y el
        // alta respondía 500: con la cuota de Upstash agotada eso dejó 61 casos
        // de E2E en rojo con una sola causa. Y con Redis inalcanzable `add` no
        // rechaza, se queda esperando sin fin (ver `encolarConLimite`), por eso
        // hay techo y no solo `try/catch`.
        //
        // Lo que se pierda no queda huérfano: `ExpiracionReservaService`
        // reconcilia al arrancar y reencola las vigentes sin job con este mismo
        // `jobId` determinista.
        const encolado = await encolarConLimite(() =>
          this.reservasQueue.add(
            JOBS.EXPIRAR_RESERVA,
            { reservaId: reserva.id, barberiaId } satisfies ExpirarReservaJobPayload,
            { delay: 10 * 60000, jobId: jobIdExpiracionReserva(reserva.id) },
          ),
        );

        if (encolado.ok) {
          this.logger.log(`Job de expiración programado para reserva ${reserva.id} en 10 minutos`);
        } else {
          this.logger.warn(
            `No se pudo encolar el job de expiración de la reserva ${reserva.id} (${encolado.motivo}): la reserva se crea igual y la reconciliación del próximo arranque la recuperará`,
          );
        }
      }

      // 5. Despacho asíncrono de notificación y programación de recordatorio 1h antes (T8.1)
      if (this.notificacionService) {
        const esAuto = modoConfirmacion === 'AUTOMATICA';
        const tipoNotif = esAuto ? 'RESERVA_CONFIRMADA' : 'RESERVA_CREADA';
        // E4-01/8: la notificación del grupo informa el tamaño, jamás quiénes son.
        const detalleGrupo = esGrupal ? ` para ${participantesResueltos.length} participantes` : '';
        const msg = esAuto
          ? `Tu reserva ha sido confirmada${detalleGrupo} para el ${dto.fecha} a las ${dto.horaInicio}.`
          : `Tu reserva ha sido registrada${detalleGrupo} y está pendiente de confirmación para el ${dto.fecha} a las ${dto.horaInicio}.`;

        this.notificacionService
          .enviarNotificacion({
            usuarioId: clienteId,
            tipo: tipoNotif,
            contenido: msg,
          })
          .catch((err) =>
            this.logger.warn(`No se pudo despachar notificación: ${err.message}`),
          );

        this.notificacionService
          .programarRecordatorio({
            usuarioId: clienteId,
            reservaId: reserva.id,
            fechaCita: fecha,
            horaInicio: inicio,
            nombreBarberia: 'Barbería',
            zonaHoraria: tz,
          })
          .catch((err) =>
            this.logger.warn(`No se pudo programar recordatorio: ${err.message}`),
          );
      }

      return reserva;
    };

    // Fase 3 · dentro de una transacción ajena NO se captura el error: si una
    // sentencia falló, el motor ya marcó la transacción del llamante como
    // abortada, y tragárselo aquí solo cambiaría un error útil por un 25P02
    // («current transaction is aborted») en la siguiente consulta.
    const creada = opciones.tx
      ? await ejecutar(opciones.tx)
      : await withSerializableTransaction(this.prisma, ejecutar).catch((error) =>
          // E4-02 · Carril A (§E4-02/2 y /4): si el tramo pedido no cabe, el error
          // trae alternativas. Se resuelven FUERA de la transacción —que ya abortó
          // y soltó el `FOR UPDATE`— y por solo lectura (D37/H41): una sugerencia
          // nunca retiene el hueco.
          this.agregarAlternativasAlError(error, barberiaId, {
            fecha: dto.fecha,
            horaInicio: dto.horaInicio,
            horaFin: dto.horaFin,
            tipo: dto.tipo,
            participantes: dto.participantes,
            barberoId: dto.barberoId ?? undefined,
          }),
        );

    // Fase 7 · el hecho se publica DESPUÉS del commit: si la transacción abortó
    // no hay evento y, por tanto, ningún aviso de una reserva que no existe.
    //
    // Fase 3 · con una transacción ajena este punto todavía no es un commit: el
    // orquestador publica el evento cuando confirma la suya, para no anunciar
    // una cita cuyo cobro puede abortar el flujo entero.
    if (!opciones.tx) {
      await this.emitirEventoReserva(
        creada.estado === ESTADOS.CONFIRMADA
          ? EVENTOS_RESERVA.CONFIRMADA
          : EVENTOS_RESERVA.CREADA,
        creada.id,
      );
      // Aviso a la sede: una solicitud MANUAL nace PENDIENTE y su responsable
      // (y el barbero asignado) tienen que enterarse sin abrir la campana.
      if (creada.estado === ESTADOS.PENDIENTE && !opciones.operadorDeSede) {
        void this.avisarReservaPendiente(creada, barberiaId, clienteId);
      }
    }

    return creada;
  }

  /**
   * Cuenta las reservas que esperan decisión de la sede. El ADMIN_BARBERIA y
   * el ADMINISTRADOR ven toda la sede; el BARBERO raso solo lo asignado a él,
   * con el mismo criterio de alcance que `obtenerAgendaDiaria` (T-18).
   */
  async contarReservasPendientes(barberiaId: string, user: UsuarioAutenticado) {
    if (!barberiaId) {
      throw new BadRequestException('ID de barbería es requerido');
    }

    const rolesEnBarberia = (user.rolesDetallados?.filter(
      (r) => alcanceCumple(r, barberiaId),
    ) || []).filter((r) =>
      [ROL_ADMINISTRADOR, ROL_ADMIN_BARBERIA, ROL_BARBERO].includes(r.nombre),
    );

    if (rolesEnBarberia.length === 0) {
      throw new ForbiddenException('No tienes acceso a la agenda de esta barbería.');
    }

    const esSoloBarbero =
      rolesEnBarberia.some((rol) => rol.nombre === ROL_BARBERO) &&
      !rolesEnBarberia.some(
        (rol) => rol.nombre === ROL_ADMIN_BARBERIA || rol.nombre === ROL_ADMINISTRADOR,
      );

    const where = {
      barberiaId,
      estado: { in: [ESTADOS.PENDIENTE, ESTADOS.PROPUESTA_PENDIENTE] },
      ...(esSoloBarbero ? { barberoId: user.id } : {}),
    };

    const [pendientes, proxima] = await Promise.all([
      this.prisma.reserva.count({ where }),
      this.prisma.reserva.findFirst({
        where,
        orderBy: { fechaCita: 'asc' },
        select: { fechaCita: true },
      }),
    ]);

    const proximaFecha = proxima?.fechaCita
      ? proxima.fechaCita.toISOString().slice(0, 10)
      : null;

    return { pendientes, proximaFecha };
  }

  /**
   * Avisa a los ADMIN_BARBERIA de la sede y al barbero asignado de que acaba
   * de entrar una solicitud pendiente. Best-effort: si la consulta o el
   * encolado fallan, la reserva ya creada sigue siendo válida.
   */
  private async avisarReservaPendiente(
    reserva: {
      id: string;
      fechaCita: Date;
      horaInicio: Date;
      barberoId: string | null;
    },
    barberiaId: string,
    clienteId: string,
  ): Promise<void> {
    if (!this.notificacionService) return;

    try {
      const [cliente, admins] = await Promise.all([
        this.prisma.usuario.findUnique({
          where: { id: clienteId },
          select: { nombreCompleto: true },
        }),
        this.prisma.usuarioRol.findMany({
          where: {
            barberiaId,
            estado: 'ACTIVO',
            rol: { nombre: ROL_ADMIN_BARBERIA },
          },
          select: { usuarioId: true },
          distinct: ['usuarioId'],
        }),
      ]);

      const destinatarios = new Set<string>(admins.map((a) => a.usuarioId));
      if (reserva.barberoId) destinatarios.add(reserva.barberoId);
      if (destinatarios.size === 0) return;

      const nombreCliente = cliente?.nombreCompleto?.trim() || 'Un cliente';
      const contenido = `Nueva reserva pendiente de ${nombreCliente} para el ${this.fechaISO(
        reserva.fechaCita,
      )} a las ${this.horaHHMM(reserva.horaInicio)}. Revísala en la agenda.`;

      for (const usuarioId of destinatarios) {
        this.notificacionService
          .enviarNotificacion({
            usuarioId,
            tipo: 'RESERVA_PENDIENTE',
            contenido,
          })
          .catch((err: Error) =>
            this.logger.warn(
              `No se pudo avisar de la reserva pendiente ${reserva.id} a ${usuarioId}: ${err.message}`,
            ),
          );
      }
    } catch (error) {
      this.logger.warn(
        `No se pudo preparar el aviso de la reserva pendiente ${reserva.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Avisa a los ADMIN_BARBERIA de la sede y al barbero asignado de que acaba
   * de entrar una propuesta de cita excepcional. Best-effort.
   */
  private async avisarPropuestaExcepcional(
    propuestaId: string,
    barberiaId: string,
    creadorId: string,
  ): Promise<void> {
    if (!this.notificacionService) return;
    try {
      const propuesta = await this.prisma.propuestaHorario.findUnique({
        where: { id: propuestaId },
        include: { reserva: { select: { barberoId: true } } },
      });
      if (!propuesta) return;

      const [cliente, admins] = await Promise.all([
        this.prisma.usuario.findUnique({
          where: { id: creadorId },
          select: { nombreCompleto: true },
        }),
        this.prisma.usuarioRol.findMany({
          where: {
            barberiaId,
            estado: 'ACTIVO',
            rol: { nombre: ROL_ADMIN_BARBERIA },
          },
          select: { usuarioId: true },
          distinct: ['usuarioId'],
        }),
      ]);

      const destinatarios = new Set<string>(admins.map((a) => a.usuarioId));
      const payload = (propuesta.payload as any) ?? {};
      const barberoId = propuesta.reserva?.barberoId ?? payload.barberoId ?? null;
      if (barberoId) destinatarios.add(barberoId);
      if (destinatarios.size === 0) return;

      const nombreCliente = cliente?.nombreCompleto?.trim() || 'Un cliente';
      const contenido = `Nueva propuesta de cita de ${nombreCliente} para el ${this.fechaISO(
        propuesta.fechaCita,
      )} a las ${this.horaHHMM(propuesta.horaInicio)}.`;

      for (const usuarioId of destinatarios) {
        this.notificacionService
          .enviarNotificacion({
            usuarioId,
            tipo: 'PROPUESTA_CITA',
            contenido,
          })
          .catch((err: Error) =>
            this.logger.warn(
              `No se pudo avisar de la propuesta ${propuestaId} a ${usuarioId}: ${err.message}`,
            ),
          );
      }
    } catch (error) {
      this.logger.warn(
        `No se pudo preparar el aviso de la propuesta ${propuestaId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async obtenerDetalleReserva(barberiaId: string, reservaId: string, user: UsuarioAutenticado) {
    const reserva = await this.prisma.reserva.findFirst({
      where: { id: reservaId, barberiaId },
      include: {
        participantes: {
          include: {
            participanteServicios: {
              include: {
                servicio: {
                  select: {
                    id: true,
                    nombre: true,
                  },
                },
                // V3 fase 4 · el snapshot puede apuntar al catálogo híbrido; la
                // pantalla necesita el nombre igual que antes.
                servicioBarbero: {
                  select: {
                    id: true,
                    nombrePersonalizado: true,
                  },
                },
              },
            },
          },
        },
        pago: true,
        cliente: {
          select: {
            id: true,
            nombreCompleto: true,
            correo: true,
            telefono: true,
          },
        },
      },
    });

    if (!reserva) {
      throw new NotFoundException('Reserva no encontrada');
    }

    // SEC-E2 y HALLAZGO-14: Verificar que el usuario autenticado tenga rol en esta barbería,
    // y si SOLO es CLIENTE, verificar que la reserva sea suya.
    const rolesEnBarberia = user.rolesDetallados?.filter(
      (r) => alcanceCumple(r, barberiaId)
    ) || [];

    if (rolesEnBarberia.length === 0) {
      throw new ForbiddenException('No tienes acceso a las reservas de esta barbería.');
    }

    const isAdminOrBarbero = rolesEnBarberia.some((r) =>
      [ROL_ADMINISTRADOR, ROL_ADMIN_BARBERIA, ROL_BARBERO].includes(r.nombre),
    );

    if (!isAdminOrBarbero && reserva.clienteId !== user.id) {
      throw new ForbiddenException('No tienes permisos para ver el detalle de esta reserva.');
    }

    return reserva;
  }

  async marcarInasistencia(barberiaId: string, reservaId: string, solicitanteId?: string) {
    if (solicitanteId) {
      const barberia = await this.prisma.barberia.findUnique({
        where: { id: barberiaId },
        select: { responsableId: true },
      });

      if (!barberia) {
        throw new NotFoundException('Barbería no encontrada');
      }

      const isResponsable = barberia.responsableId === solicitanteId;
      // E1-04 (D05): el rol global es ADMINISTRADOR.
      const esGlobal = await esAdministradorGlobalPorId(this.prisma, solicitanteId);
      const rolesUser = await this.prisma.usuarioRol.findMany({
        where: { usuarioId: solicitanteId, barberiaId },
        include: { rol: true },
      });

      if (!isResponsable && !esGlobal && !rolesUser.some((ur) => ur.rol.nombre === 'ADMIN_BARBERIA' || ur.rol.nombre === 'BARBERO')) {
        throw new ForbiddenException('No tienes permisos para marcar inasistencias en esta barbería');
      }
    }

    const resultado = await withSerializableTransaction(this.prisma, async (tx) => {
      const reserva = await tx.reserva.findUnique({
        where: { id: reservaId, barberiaId },
        // E2-04/H52: la ventana se mide con la zona de la SEDE, no con la del
        // proceso; sin ella, fuera de UTC la cita empezaría a otra hora.
        include: { barberia: { select: { zonaHoraria: true } } },
      });

      if (!reserva) {
        throw new NotFoundException('Reserva no encontrada');
      }

      // E2-02 §5.2 (fila 12): CONFIRMADA → NO_PRESENTADO con el actor STAFF. La
      // máquina cubre el doble marcado (NO_PRESENTADO es terminal → 409
      // ESTADO_INVALIDO) y el intento sobre una reserva ya cerrada. Antes se
      // escribía `NO_ASISTIO`, que NO pertenece a los 8 estados de §5.1 (H45).
      //
      // H52 (2026-10-12): la máquina decide el estado de origen y la VENTANA la
      // decide el reloj, en este orden y antes de escribir nada, para que un
      // 422 por llegar temprano no deje rastro ni en la reserva ni en el
      // contador. `cambiarEstado` vuelve a afirmar la transición: es una
      // comprobación pura y duplicarla no cuesta una consulta.
      ReservaStateMachine.assertTransition(
        reserva.estado as EstadoReserva,
        ESTADOS.NO_PRESENTADO,
        ACTORES.STAFF,
      );
      this.exigirVentanaNoPresentado(reserva, reserva.barberia.zonaHoraria);

      await this.cambiarEstado(tx, reserva, ESTADOS.NO_PRESENTADO, ACTORES.STAFF);

      // F7 / T-72 · si la cuenta del cliente fue eliminada la reserva quedó sin
      // `clienteId`: la cita se marca igual, pero no hay vínculo ni contador de
      // inasistencias que actualizar.
      const clienteId = reserva.clienteId;
      let evaluacion = {
        contadorNoPresentado: 0,
        estaRestringido: false,
        motivoRestriccion: null,
        advertencia: false,
        restringidoAhora: false,
      } as ReturnType<typeof evaluarInasistencia>;

      if (clienteId) {
      // Obtener o crear vínculo cliente-barbería
      let vinculo = await tx.clienteBarberia.findUnique({
        where: {
          uk_cliente_barberia: {
            usuarioId: clienteId,
            barberiaId: reserva.barberiaId,
          }
        }
      });

      if (!vinculo) {
        vinculo = await tx.clienteBarberia.create({
          data: {
            usuarioId: clienteId,
            barberiaId: reserva.barberiaId,
            contadorNoPresentado: 0,
          }
        });
      }

      // E4-03 · la regla es pura y vive en `domain/fidelizacion.ts`: el
      // contador sube SIEMPRE en la fila de ESA sede (nunca global, D48) y al
      // cruzar el límite de la sede nace `esta_restringido` con su motivo. Una
      // restricción vigente conserva su motivo (D20).
      evaluacion = evaluarInasistencia(vinculo.contadorNoPresentado, {
        estaRestringido: vinculo.estaRestringido,
        motivoRestriccion: vinculo.motivoRestriccion,
      });

      if (evaluacion.restringidoAhora) {
        this.logger.warn(
          `El cliente ${clienteId} ha sido restringido automáticamente en la barbería ${barberiaId}`,
        );
      }

      await tx.clienteBarberia.update({
        where: { id: vinculo.id },
        data: {
          contadorNoPresentado: evaluacion.contadorNoPresentado,
          estaRestringido: evaluacion.estaRestringido,
          motivoRestriccion: evaluacion.motivoRestriccion,
        },
      });

      // Punto 5.1A: Eliminar físicamente cualquier nota temporal asociada a la cita cancelada/no-presentada.      // Las notas temporales (compartido: false) se destruyen cuando la reserva llega a NO_PRESENTADO.      // Fase 3 · con `tx`, no `this.prisma`: fuera de la transacción este DELETE
      // se confirmaba solo, así que un rollback posterior devolvía la reserva a
      // CONFIRMADA con las notas temporales ya destruidas.
      await tx.antecedente.deleteMany({
        where: {
          usuarioId: clienteId,
          barberiaOrigenId: reserva.barberiaId,
          compartido: false,
        },
      });

      // D28: la restricción automática es un cambio de estado y se audita. La
      // penalización es local: el evento nombra la sede, nunca la cuenta global.
      if (evaluacion.restringidoAhora) {
        await this.auditoriaService.registrarEvento(
          {
            usuarioId: solicitanteId ?? null,
            accion: 'CLIENTE_RESTRINGIDO',
            entidad: 'cliente_barberias',
            entidadId: vinculo.id,
            contexto: {
              barberiaId,
              clienteId,
              reservaId,
              contadorNoPresentado: evaluacion.contadorNoPresentado,
              limite: LIMITE_INASISTENCIAS_POR_DEFECTO,
            },
          },
          tx,
        );
      }
      }

      return {
        success: true,
        contadorNoPresentado: evaluacion.contadorNoPresentado,
        estaRestringido: evaluacion.estaRestringido,
        motivoRestriccion: evaluacion.motivoRestriccion,
        advertencia: evaluacion.advertencia,
      };
    });

    // E2-02 §5.2: al entrar en NO_PRESENTADO el temporizador de expiración se
    // cierra por el hook, fuera de la transacción (BullMQ no participa).
    await this.aplicarEfectosPostCommit(reservaId, ESTADOS.NO_PRESENTADO);

    // Fase 7: la inasistencia ya está contada y auditada; el aviso al cliente se
    // publica aquí, después del commit, y es best-effort.
    await this.emitirEventoReserva(EVENTOS_RESERVA.INASISTENCIA, reservaId);

    return resultado;
  }

  async obtenerAgendaDiaria(barberiaId: string, fechaStr: string | undefined, user: UsuarioAutenticado) {
    if (!barberiaId) {
      throw new BadRequestException('ID de barbería es requerido');
    }

    const rolesEnBarberia = user.rolesDetallados?.filter(
      (r) => alcanceCumple(r, barberiaId)
    ) || [];

    if (rolesEnBarberia.length === 0) {
      throw new ForbiddenException('No tienes acceso a la agenda de esta barbería.');
    }

    //
    // T-18 · D16: el BARBERO lee SU agenda, no la de la sede. El rol de sede
    // (`ADMIN_BARBERIA`, `ADMINISTRADOR`) sigue viendo todas las columnas; un
    // barbero raso solo sus turnos. El id sale del TOKEN: aceptar un
    // `?barberoId=` de la query permitiría leer la agenda de un compañero con
    // solo cambiar la URL, que es justo lo que la UI no debe poder hacer.
    //
    const esSoloBarbero =
      rolesEnBarberia.some((rol) => rol.nombre === ROL_BARBERO) &&
      !rolesEnBarberia.some(
        (rol) => rol.nombre === ROL_ADMIN_BARBERIA || rol.nombre === ROL_ADMINISTRADOR,
      );

    // E2-04: sin `fecha`, el día por defecto es HOY en la zona de la SEDE; antes
    // lo resolvía el controller con `new Date().toISOString()`, que es el día del
    // servidor (UTC en Render).
    const tz = await this.zonaDeSede(barberiaId);
    const fechaLocal =
      fechaStr?.slice(0, 10) || this.tiempo.fechaLocal(this.tiempo.ahora(), tz);

    const startOfDay = new Date(`${fechaLocal}T00:00:00.000Z`);
    const endOfDay = new Date(`${fechaLocal}T23:59:59.999Z`);

    const reservas = await this.prisma.reserva.findMany({
      where: {
        barberiaId,
        // T-18 · el filtro por barbero no se negocia: lo impone el rol.
        ...(esSoloBarbero ? { barberoId: user.id } : {}),
        fechaCita: {
          gte: startOfDay,
          lte: endOfDay,
        },
      },
      include: {
        cliente: {
          select: {
            id: true,
            nombreCompleto: true,
            correo: true,
            telefono: true,
            clienteBarberias: {
              where: { barberiaId },
              select: {
                contadorNoPresentado: true,
                estaRestringido: true,
              }
            }
          },
        },
        barbero: {
          select: {
            id: true,
            nombreCompleto: true,
          }
        },
        participantes: {
          include: {
            participanteServicios: {
              include: {
                servicio: {
                  select: {
                    id: true,
                    nombre: true,
                  },
                },
                // V3 fase 4 · el snapshot puede apuntar al catálogo híbrido; la
                // pantalla necesita el nombre igual que antes.
                servicioBarbero: {
                  select: {
                    id: true,
                    nombrePersonalizado: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: {
        horaInicio: 'asc',
      },
    });

    return reservas.map((r) => {
      // E2-04: las etiquetas DATE/TIME se leen por partes UTC del almacenamiento,
      // no con `toISOString().split(...)`.
      const fechaPart = r.fechaCita instanceof Date ? fechaCalendarioISO(r.fechaCita) : fechaLocal;
      const horaPart = r.horaInicio instanceof Date ? horaRelojHHMM(r.horaInicio) : '00:00';

      // F3-01 · en un walk-in el nombre tecleado manda sobre la cuenta del
      // operador. `esWalkIn` evita que la UI abra la ficha del staff.
      const nombreInvitado = r.nombreInvitado?.trim() || null;

      return {
        id: r.id,
        estado: r.estado,
        modalidad: r.modalidad ?? 'HORA_EXACTA',
        ordenCola: r.ordenCola ?? null,
        atencionIniciadaAt: r.atencionIniciadaAt?.toISOString?.() ?? null,
        atencionTerminadaAt: r.atencionTerminadaAt?.toISOString?.() ?? null,
        margenGrupalHistorico: r.margenGrupalHistorico ?? 0,
        duracionMinutos:
          r.horaFin instanceof Date && r.horaInicio instanceof Date
            ? Math.max(0, Math.round((r.horaFin.getTime() - r.horaInicio.getTime()) / 60000))
            : 0,
        horaFin: r.horaFin instanceof Date ? horaRelojHHMM(r.horaFin) : null,
        fechaHoraInicio: `${fechaPart}T${horaPart}:00`,
        precioTotalHist: Number(r.totalPagar),
        esWalkIn: Boolean(nombreInvitado),
        cliente: {
          id: r.cliente?.id,
          nombre: nombreInvitado || r.cliente?.nombreCompleto || 'Cliente',
          correo: r.cliente?.correo || '',
          telefono: r.cliente?.telefono || 'Sin teléfono',
          contadorNoPresentado: r.cliente?.clienteBarberias?.[0]?.contadorNoPresentado || 0,
          estaRestringido: r.cliente?.clienteBarberias?.[0]?.estaRestringido || false,
        },
        barbero: r.barbero ? {
          id: r.barbero.id,
          nombre: r.barbero.nombreCompleto,
        } : null,
        detalles: (r.participantes || []).flatMap((p) =>
          (p.participanteServicios || []).map((ps) => ({
            id: ps.id,
            nombreServicioHist:
              ps.servicio?.nombre ?? ps.servicioBarbero?.nombrePersonalizado ?? 'Servicio',
            duracionMinutosHist: ps.duracionHistorica,
            precioHistorico: Number(ps.precioHistorico),
          }))
        ),
      };
    });
  }

  /**
   * Historial del propio cliente.
   *
   * F8.1 · pagina en la base (`skip`/`take`): 25 por defecto, tope 100. Antes
   * se traían TODAS las reservas del cliente con sus participantes y servicios,
   * sin techo. El contrato de respuesta NO cambia —sigue siendo un array—, así
   * que un cliente que no manda `page`/`pageSize` recibe lo mismo que antes,
   * solo que como mucho 25 filas.
   */
  async obtenerMisReservas(clienteId: string, paginacion: Paginacion = {}) {
    const { skip, take } = resolverPaginacion(paginacion);

    const reservas = await this.prisma.reserva.findMany({
      where: {
        clienteId,
      },
      include: {
        barberia: {
          select: {
            id: true,
            nombre: true,
          },
        },
        participantes: {
          include: {
            participanteServicios: {
              include: {
                servicio: {
                  select: {
                    id: true,
                    nombre: true,
                  },
                },
                // V3 fase 4 · el snapshot puede apuntar al catálogo híbrido; la
                // pantalla necesita el nombre igual que antes.
                servicioBarbero: {
                  select: {
                    id: true,
                    nombrePersonalizado: true,
                  },
                },
              },
            },
          },
        },
      },
      // `id` desempata: varias reservas comparten `fechaCita` (mismo día), y sin
      // un segundo criterio la paginación puede repetir u omitir filas.
      orderBy: [{ fechaCita: 'desc' }, { id: 'asc' }],
      skip,
      take,
    });

    // 30 dic 2026 · «Mis citas» necesita saber si la reserva ya tiene una
    // propuesta viva: la reserva sigue PENDIENTE/CONFIRMADA, pero ofrecer otra
    // vez "Proponer cambio" llevaba a un 409 PROPUESTA_PENDIENTE.
    const propuestasVivas =
      reservas.length === 0
        ? []
        : await this.prisma.propuestaHorario.findMany({
            where: {
              reservaId: { in: reservas.map((r) => r.id) },
              estado: ESTADOS_PROPUESTA.PENDIENTE,
              expiraAt: { gt: this.tiempo.ahora() },
            },
            select: { reservaId: true },
          });
    const conPropuesta = new Set(propuestasVivas.map((p) => p.reservaId));

    return reservas.map((r) => {
      const fechaPart = r.fechaCita instanceof Date ? fechaCalendarioISO(r.fechaCita) : '';
      const horaPart = r.horaInicio instanceof Date ? horaRelojHHMM(r.horaInicio) : '00:00';

      return {
        id: r.id,
        estado: r.estado,
        modalidad: r.modalidad ?? 'HORA_EXACTA',
        ordenCola: r.ordenCola ?? null,
        propuestaPendiente: conPropuesta.has(r.id),
        fechaHoraInicio: `${fechaPart}T${horaPart}:00`,
        precioTotalHist: Number(r.totalPagar),
        barberiaNombre: r.barberia?.nombre || 'Barbería',
        detalles: (r.participantes || []).flatMap((p) =>
          (p.participanteServicios || []).map((ps) => ({
            id: ps.id,
            nombreServicioHist:
              ps.servicio?.nombre ?? ps.servicioBarbero?.nombrePersonalizado ?? 'Servicio',
            duracionMinutosHist: ps.duracionHistorica,
            precioHistorico: Number(ps.precioHistorico),
          }))
        ),
      };
    });
  }

  /**
   * E3-04 · Aceptar una solicitud MANUAL: `PENDIENTE → CONFIRMADA`.
   *
   * El orden importa y es el mismo que en la creación: primero el lock de la
   * sede (`FOR UPDATE` bajo SERIALIZABLE) y solo después la revalidación de la
   * disponibilidad. Si se revalidara antes de bloquear, otra petición podría
   * ocupar el hueco entre la comprobación y la escritura.
   *
   * `expira_at` se mira ANTES de revalidar: una solicitud caducada responde 409
   * `SOLICITUD_EXPIRADA` y no un conflicto de horario, que es el error que el
   * admin necesita leer para saber qué pasó.
   */
  async aceptarReserva(barberiaId: string, reservaId: string, user: UsuarioAutenticado) {
    const reserva = await withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, barberiaId);

      const actual = await tx.reserva.findFirst({ where: { id: reservaId, barberiaId } });

      if (!actual) {
        throw new NotFoundException('Reserva no encontrada');
      }

      const tz = await this.zonaDeSede(barberiaId, tx);

      // E2-02 §5.2: solo PENDIENTE → CONFIRMADA y solo con el actor STAFF. Va
      // ANTES de la revalidación de disponibilidad: una reserva terminal no es
      // «conflicto de horario», es una transición inválida (409 ESTADO_INVALIDO).
      ReservaStateMachine.assertTransition(
        actual.estado as EstadoReserva,
        ESTADOS.CONFIRMADA,
        ACTORES.STAFF,
      );

      if (actual.expiraAt && actual.expiraAt.getTime() <= this.tiempo.ahora().getTime()) {
        throw errorDeConflicto(
          'SOLICITUD_EXPIRADA',
          'La solicitud expiró antes de ser aceptada: ya no se puede confirmar.',
        );
      }

      const config = await tx.configuracionBarberia.findUnique({ where: { barberiaId } });
      const margenFinal = config?.margenGrupalMinutos ?? actual.margenGrupalHistorico ?? 10;

      // Las horas se leen con getUTC* porque `parseTime` las escribió con
      // `setUTCHours` (`time.utils.ts`): así se recupera el mismo instante.
      const inicioMin = actual.horaInicio.getUTCHours() * 60 + actual.horaInicio.getUTCMinutes();
      const finMin = actual.horaFin.getUTCHours() * 60 + actual.horaFin.getUTCMinutes();
      const duracionTotal = finMin - inicioMin;

      const disponibilidades = await this.disponibilidadService.calcularDisponibilidad(
        {
          barberiaId,
          fecha: actual.fechaCita,
          duracionTotal,
          margenRequerido: margenFinal,
          // La reserva sigue PENDIENTE mientras se revalida: sin excluirla se
          // bloquearía a sí misma y ningún aceptar legítimo cabría.
          excluirReservaId: actual.id,
          // V3 fase 5: aceptar también respeta el horario y el descanso del
          // barbero asignado.
          barberoId: actual.barberoId ?? undefined,
        },
        tx,
      );

      // E2-04: el bloque almacenado (etiquetas DATE + TIME) se recompone como
      // INSTANTE en la zona de la sede para comparar con los slots, que ya vienen
      // como instantes reales.
      const fechaIso = fechaCalendarioISO(actual.fechaCita);
      const inicioCita = this.tiempo.aInstante(fechaIso, horaRelojHHMM(actual.horaInicio), tz);
      const finCita = this.tiempo.aInstante(fechaIso, horaRelojHHMM(actual.horaFin), tz);
      const finConMargen = new Date(finCita.getTime() + margenFinal * 60000);

      const sigueDisponible = disponibilidades.some(
        (slot) => inicioCita >= slot.inicio && finConMargen <= slot.fin,
      );

      if (!sigueDisponible) {
        throw errorDeConflicto(
          'CONFLICTO_HORARIO',
          'El horario de la solicitud ya no está disponible: otra reserva o un bloqueo ocupa ese hueco.',
        );
      }

      // E2-02 §5.2: PENDIENTE → CONFIRMADA con el actor STAFF. La máquina es la
      // única que decide el grafo; el «no está PENDIENTE» pasa a ser su 409.
      const actualizada = await this.cambiarEstado(tx, actual, ESTADOS.CONFIRMADA, ACTORES.STAFF);

      await this.auditoriaService.registrarEvento(
        {
          usuarioId: user.id,
          accion: 'RESERVA_CONFIRMADA',
          entidad: 'Reserva',
          entidadId: reservaId,
          contexto: {
            barberiaId,
            estadoAnterior: actual.estado,
            estadoNuevo: ESTADOS.CONFIRMADA,
          },
        },
        tx,
      );

      return actualizada;
    });

    // El job de expiración se cancela fuera de la transacción: BullMQ no
    // participa en ella. El processor solo expira reservas en PENDIENTE, así
    // que si la cancelación fallara la reserva ya CONFIRMADA seguiría a salvo.
    await this.aplicarEfectosPostCommit(reservaId, ESTADOS.CONFIRMADA);

    if (this.notificacionService && reserva.clienteId) {
      this.notificacionService
        .enviarNotificacion({
          usuarioId: reserva.clienteId,
          tipo: 'RESERVA_CONFIRMADA',
          contenido: `Tu reserva del ${this.fechaISO(reserva.fechaCita)} a las ${this.horaHHMM(reserva.horaInicio)} fue confirmada.`,
        })
        .catch((err) =>
          this.logger.warn(`No se pudo notificar la confirmación: ${err.message}`),
        );
    }

    // Fase 7: PENDIENTE → CONFIRMADA es el momento en que la solicitud pasa a
    // ser una cita firme; el bus lo publica ya con el commit hecho.
    await this.emitirEventoReserva(EVENTOS_RESERVA.CONFIRMADA, reservaId);

    return reserva;
  }

  /**
   * E3-04 · Rechazar una solicitud MANUAL: `PENDIENTE → RECHAZADA`.
   *
   * El `motivo_codigo` es obligatorio y del catálogo §5.5. Se valida en el
   * servicio ADEMÁS del DTO: así la regla de negocio no depende de que la ruta
   * tenga el `ValidationPipe` global bien configurado, y el 400 sale también
   * cuando el servicio se llama desde otro sitio.
   *
   * `RECHAZADA` no ocupa agenda (§5.3), así que liberar el espacio es
   * consecuencia del propio cambio de estado, no una escritura aparte.
   */
  async rechazarReserva(
    barberiaId: string,
    reservaId: string,
    dto: RechazarReservaDto,
    user: UsuarioAutenticado,
  ) {
    const motivo = this.validarMotivoRechazo(dto);

    // E4-02/8 · D22 · Carril B: rechazar saca la cita de la agenda (`RECHAZADA`
    // no ocupa hueco, §5.3), así que el bloque debe avisarse igual que en una
    // cancelación. Se captura ANTES del cambio de estado.
    let bloqueLiberado: { fechaCita: Date; horaInicio: Date; horaFin: Date } | null = null;

    const reserva = await withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, barberiaId);

      const actual = await tx.reserva.findFirst({ where: { id: reservaId, barberiaId } });

      if (!actual) {
        throw new NotFoundException('Reserva no encontrada');
      }

      bloqueLiberado = {
        fechaCita: actual.fechaCita,
        horaInicio: actual.horaInicio,
        horaFin: actual.horaFin,
      };

      // E2-02 §5.2: PENDIENTE → RECHAZADA con el actor STAFF.
      const actualizada = await this.cambiarEstado(tx, actual, ESTADOS.RECHAZADA, ACTORES.STAFF, {
        motivoCodigo: motivo.codigo,
        motivoDetalle: motivo.detalle,
      });

      await this.auditoriaService.registrarEvento(
        {
          usuarioId: user.id,
          accion: 'RESERVA_RECHAZADA',
          entidad: 'Reserva',
          entidadId: reservaId,
          contexto: {
            barberiaId,
            estadoAnterior: actual.estado,
            estadoNuevo: ESTADOS.RECHAZADA,
            motivoCodigo: motivo.codigo,
            motivoDetalle: motivo.detalle,
          },
        },
        tx,
      );

      return actualizada;
    });

    await this.aplicarEfectosPostCommit(reservaId, ESTADOS.RECHAZADA);

    // E4-02/8 · D22 · Carril B: el rechazo ya está confirmado; el aviso es
    // best-effort y con techo, nunca puede romper la respuesta al staff.
    if (bloqueLiberado) {
      await this.avisarHuecoLiberado(barberiaId, bloqueLiberado, reservaId);
    }

    if (this.notificacionService && reserva.clienteId) {
      const razon = motivo.codigo === 'OTRO' ? motivo.detalle : TEXTO_MOTIVO_RECHAZO[motivo.codigo];
      this.notificacionService
        .enviarNotificacion({
          usuarioId: reserva.clienteId,
          tipo: 'RESERVA_RECHAZADA',
          contenido: `Tu solicitud del ${this.fechaISO(reserva.fechaCita)} a las ${this.horaHHMM(reserva.horaInicio)} fue rechazada: ${razon}.`,
        })
        .catch((err) =>
          this.logger.warn(`No se pudo notificar el rechazo: ${err.message}`),
        );
    }

    return reserva;
  }

  /**
   * Catálogo §5.5 en el dominio: obligatorio, cerrado y con la regla de `OTRO`
   * (detalle de al menos 5 caracteres). Devuelve el valor ya normalizado.
   */
  private validarMotivoRechazo(dto: RechazarReservaDto): {
    codigo: MotivoRechazo;
    detalle: string | null;
  } {
    const codigo = dto?.motivoCodigo;

    if (!codigo || !MOTIVOS_RECHAZO.includes(codigo as MotivoRechazo)) {
      throw errorDeSolicitud(
        'MOTIVO_INVALIDO',
        `motivoCodigo es obligatorio y debe pertenecer al catálogo de rechazo: ${MOTIVOS_RECHAZO.join(', ')}.`,
      );
    }

    const detalle = typeof dto.motivoDetalle === 'string' ? dto.motivoDetalle.trim() : '';

    if (codigo === 'OTRO' && detalle.length < LONGITUD_MINIMA_DETALLE) {
      throw errorDeSolicitud(
        'MOTIVO_INVALIDO',
        `Cuando el motivo es OTRO, motivoDetalle debe tener al menos ${LONGITUD_MINIMA_DETALLE} caracteres.`,
      );
    }

    return { codigo: codigo as MotivoRechazo, detalle: detalle || null };
  }

  /**
   * Cancela el job de expiración de una reserva (E3-04 §4).
   *
   * Es best-effort a propósito: BullMQ es un sistema aparte y no puede tumbar
   * una transición de estado ya confirmada. El processor vuelve a comprobar
   * `estado === ESTADOS.PENDIENTE` antes de expirar, así que un job que sobreviva no
   * puede mover una reserva que ya dejó de estar pendiente.
   */
  private async cancelarJobExpiracion(reservaId: string): Promise<void> {
    const jobId = jobIdExpiracionReserva(reservaId);

    try {
      const job = await this.reservasQueue.getJob(jobId);
      if (!job) {
        this.logger.log(`No había job de expiración que cancelar para la reserva ${reservaId}.`);
        return;
      }

      await job.remove();
      this.logger.log(`Job de expiración ${jobId} cancelado para la reserva ${reservaId}.`);
    } catch (err: any) {
      this.logger.warn(
        `No se pudo cancelar el job de expiración ${jobId}: ${err?.message ?? err}`,
      );
    }
  }


  /**
   * E3-08 §5.4 · validación del BLOQUE NUEVO de una propuesta de horario.
   *
   * Es la misma batería que aplica la reprogramación directa del staff, en el
   * orden del principio 9: configuración de la sede (pausa → horizonte) →
   * duración frente a los servicios CONGELADOS → disponibilidad excluyendo la
   * propia reserva. NO escribe nada: quien la llama decide si persiste el
   * bloque, porque proponer no ocupa agenda y aceptar sí.
   */
  private async validarBloqueNuevo(
    tx: any,
    barberiaId: string,
    actual: { id: string; margenGrupalHistorico: number | null },
    dto: ReprogramarReservaDto,
  ): Promise<{ fecha: Date; inicio: Date; fin: Date }> {
    const { inicio, fin } = validateTimeRange(dto.horaInicio, dto.horaFin);
    // E2-04: la fecha es una etiqueta `DATE`; se normaliza con el servicio central.
    const fecha = this.tiempo.fechaDeCalendario(dto.fecha);
    const duracionSolicitada = (fin.getTime() - inicio.getTime()) / 60000;

    const config = await tx.configuracionBarberia.findUnique({ where: { barberiaId } });

    if (!config) {
      throw new NotFoundException('Configuración de barbería no encontrada');
    }

    const tz = await this.zonaDeSede(barberiaId, tx);

    if (!config.nuevasReservasActivas) {
      throw reglaDeNegocio(
        'RESERVAS_PAUSADAS',
        'La barbería no está aceptando cambios de horario actualmente.',
      );
    }

    // Mismo horizonte que crearReserva, con "hoy" en la zona de la SEDE (E2-04).
    this.exigirHorizonteDeSede(dto.fecha, config.horizonteReservaDias, tz, 'agendar');

    // Los servicios están congelados en el snapshot: el bloque nuevo tiene que
    // seguir cubriendo lo que se pactó.
    const serviciosCongelados = await tx.participanteServicio.findMany({
      where: { participante: { reservaId: actual.id } },
      select: { duracionHistorica: true },
    });

    const duracionMinima = serviciosCongelados.reduce(
      (acc: number, s: { duracionHistorica: number }) => acc + s.duracionHistorica,
      0,
    );

    if (duracionSolicitada < duracionMinima) {
      throw new BadRequestException(
        `La duración solicitada (${duracionSolicitada} min) es insuficiente para los servicios de la reserva (mínimo ${duracionMinima} min)`,
      );
    }

    const margenFinal = actual.margenGrupalHistorico ?? config.margenGrupalMinutos ?? 10;

    const disponibilidades = await this.disponibilidadService.calcularDisponibilidad(
      {
        barberiaId,
        fecha,
        duracionTotal: duracionSolicitada,
        margenRequerido: margenFinal,
        excluirReservaId: actual.id,
      },
      tx,
    );

    // E2-04: el bloque nuevo se compone como instante en la zona de la sede.
    const inicioCita = this.tiempo.aInstante(dto.fecha, dto.horaInicio, tz);
    const finCita = this.tiempo.aInstante(dto.fecha, dto.horaFin, tz);
    const finConMargen = new Date(finCita.getTime() + margenFinal * 60000);

    const libre = disponibilidades.some(
      (slot: { inicio: Date; fin: Date }) => inicioCita >= slot.inicio && finConMargen <= slot.fin,
    );

    if (!libre) {
      throw errorDeConflicto(
        'CONFLICTO_HORARIO',
        'El horario nuevo ya no está disponible: otra reserva o un bloqueo ocupa ese hueco.',
      );
    }

    return { fecha, inicio, fin };
  }

  /**
   * Catálogo §5.5 de cancelación en el dominio: obligatorio, cerrado y con la
   * regla de `OTRO` (detalle de al menos 5 caracteres). Mismo criterio que la
   * validación del rechazo, aplicada a su propio catálogo.
   */
  private validarMotivoCancelacionEspecial(dto: CancelacionEspecialDto): {
    codigo: MotivoCancelacionEspecial;
    detalle: string | null;
  } {
    const codigo = dto?.motivoCodigo;

    if (!codigo || !MOTIVOS_CANCELACION_ESPECIAL.includes(codigo as MotivoCancelacionEspecial)) {
      throw errorDeSolicitud(
        'MOTIVO_INVALIDO',
        `motivoCodigo es obligatorio y debe pertenecer al catálogo de cancelación: ${MOTIVOS_CANCELACION_ESPECIAL.join(', ')}.`,
      );
    }

    const detalle = typeof dto.motivoDetalle === 'string' ? dto.motivoDetalle.trim() : '';

    if (codigo === 'OTRO' && detalle.length < LONGITUD_MINIMA_DETALLE) {
      throw errorDeSolicitud(
        'MOTIVO_INVALIDO',
        `Cuando el motivo es OTRO, motivoDetalle debe tener al menos ${LONGITUD_MINIMA_DETALLE} caracteres.`,
      );
    }

    return { codigo: codigo as MotivoCancelacionEspecial, detalle: detalle || null };
  }

  /**
   * E2-04: la etiqueta `YYYY-MM-DD` de un `DATE` (Prisma la entrega a medianoche
   * UTC) se lee por sus partes UTC. Sustituye a
   * `new Date(fecha).toISOString().slice(0, 10)`, que el backlog prohíbe sobre
   * fechas de cita.
   */
  private fechaISO(fecha: Date): string {
    return fechaCalendarioISO(fecha);
  }

  private horaHHMM(hora: Date): string {
    return horaRelojHHMM(hora);
  }

  /**
   * Instante del inicio de la cita, que es lo que decide la ventana de los 30
   * minutos (§5.7).
   *
   * `fecha_cita` es `DATE` y `hora_inicio` es `TIME`: dos ETIQUETAS de calendario
   * sin zona, no dos instantes. E2-04 las recompone con `TiempoService.aInstante`
   * en la zona de la SEDE (`barberias.zona_horaria`).
   *
   * Antes se leían las partes UTC del día y se montaba la hora con la zona del
   * SERVIDOR. Con Render en UTC el instante quedaba 4 h después del real para una
   * sede en UTC-4, así que la ventana de §5.7 cerraba ~4 h tarde: el CLIENTE podía
   * cancelar hasta 3 h 30 min DESPUÉS del inicio (H36).
   */
  private instanteInicioCita(
    reserva: { fechaCita: Date; horaInicio: Date },
    tz: string,
  ): Date {
    return this.tiempo.aInstante(
      fechaCalendarioISO(reserva.fechaCita),
      horaRelojHHMM(reserva.horaInicio),
      tz,
    );
  }

  /**
   * E3-07 §5.7 · la barrera de los 30 minutos, en un solo sitio.
   *
   * Se permite cancelar cuando faltan 30 minutos O MÁS (`ahora <= inicio − 30`),
   * tal como lo fija el backlog; a 29 minutos ya es 422 `FUERA_DE_VENTANA`.
   */
  private exigirVentanaDeCancelacion(
    reserva: { fechaCita: Date; horaInicio: Date },
    tz: string,
  ): void {
    const minutosRestantes = Math.floor(
      (this.instanteInicioCita(reserva, tz).getTime() - this.tiempo.ahora().getTime()) / 60000,
    );

    if (minutosRestantes >= VENTANA_CANCELACION_CLIENTE_MIN) {
      return;
    }

    const detalle =
      minutosRestantes < 0
        ? 'La cita ya comenzó'
        : `Faltan ${minutosRestantes} minutos para la cita`;

    throw reglaDeNegocio(
      'FUERA_DE_VENTANA',
      `${detalle} y el límite para cancelar por tu cuenta es de ${VENTANA_CANCELACION_CLIENTE_MIN} minutos. Contacta con la barbería para una cancelación especial.`,
    );
  }

  /**
   * E3-10 §5.8 (H52) · la ventana de los 15 minutos del no presentado.
   *
   * `PUNTUALIDAD_MARGEN_MIN` (5) + `TOLERANCIA_MIN` (10): hasta que no pasan, la
   * cita es de la sede y marcarla como no presentada es un error —422
   * `FUERA_DE_VENTANA`, el mismo código y el mismo estado que la barrera de los
   * 30 minutos de la cancelación (E3-07)—. Espejo exacto de
   * `exigirVentanaDeCancelacion`, pero el límite se mira hacia ATRÁS: aquí lo que
   * falta es tiempo transcurrido, no tiempo restante.
   */
  private exigirVentanaNoPresentado(
    reserva: { fechaCita: Date; horaInicio: Date },
    tz: string,
  ): void {
    const minutosTranscurridos = Math.floor(
      (this.tiempo.ahora().getTime() - this.instanteInicioCita(reserva, tz).getTime()) / 60000,
    );

    if (minutosTranscurridos >= VENTANA_NO_PRESENTADO_MIN) {
      return;
    }

    const detalle =
      minutosTranscurridos < 0
        ? 'La cita todavía no ha comenzado'
        : `Solo han pasado ${minutosTranscurridos} minutos desde el inicio`;

    throw reglaDeNegocio(
      'FUERA_DE_VENTANA',
      `${detalle} y el no presentado se marca a partir de los ${VENTANA_NO_PRESENTADO_MIN} minutos (${PUNTUALIDAD_MARGEN_MIN} de puntualidad + ${TOLERANCIA_MIN} de tolerancia).`,
    );
  }

  /**
   * E3-06 · Reprogramación de una reserva vigente.
   *
   * Mueve la cita a otro bloque SIN tocar nada más: el estado, los snapshots de
   * los servicios y el total a pagar se conservan. Lo único que cambia es CUÁNDO.
   *
   * ORDEN (principio 9, el mismo de `crearReserva`): DTO → estado → configuración
   * de la sede (pausa, horizonte) → duración frente a los servicios CONGELADOS →
   * disponibilidad bajo SERIALIZABLE y `FOR UPDATE` → persistir → auditar.
   *
   * "LIBERAR EL HORARIO ACTUAL Y ADQUIRIR EL NUEVO" es UNA sola escritura: la
   * ocupación de la agenda es la propia fila de `reservas` (la disponibilidad se
   * CALCULA, no se almacena, y no hay tabla de huecos intermedios). Con el lock
   * de la sede tomado, el `update` de `fecha_cita`/`hora_inicio`/`hora_fin`
   * suelta el bloque viejo y toma el nuevo en el mismo instante: no existe una
   * ventana en la que la reserva ocupe los dos huecos ni ninguno. Por eso la
   * revalidación EXCLUYE esta reserva (`excluirReservaId`): sin eso se bloquearía
   * a sí misma al solaparse con su propio hueco anterior.
   *
   * El job de expiración NO se reencola: su `delay` sale de `expira_at`, que no
   * cambia al reprogramar, y su `jobId` es determinístico, así que sigue siendo
   * el mismo job.
   */
  async reprogramarReserva(
    barberiaId: string,
    reservaId: string,
    dto: ReprogramarReservaDto,
    user: UsuarioAutenticado,
  ) {
    const { inicio, fin } = validateTimeRange(dto.horaInicio, dto.horaFin);
    // E2-04: la fecha es una etiqueta `DATE`; se normaliza con el servicio central.
    const fecha = this.tiempo.fechaDeCalendario(dto.fecha);
    const duracionSolicitada = (fin.getTime() - inicio.getTime()) / 60000;

    // E4-02/8 · D22 · Carril B: el bloque que la reprogramación deja libre. Se
    // captura DENTRO de la transacción (es el `actual` de antes del `update`) y
    // se avisa después del commit, por el MISMO camino que una cancelación.
    let bloqueAnterior: { fechaCita: Date; horaInicio: Date; horaFin: Date } | null = null;

    const reserva = await withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, barberiaId);

      const actual = await tx.reserva.findFirst({ where: { id: reservaId, barberiaId } });

      if (!actual) {
        throw new NotFoundException('Reserva no encontrada');
      }

      bloqueAnterior = {
        fechaCita: actual.fechaCita,
        horaInicio: actual.horaInicio,
        horaFin: actual.horaFin,
      };

      if (
        !ESTADOS_REPROGRAMABLES.includes(
          actual.estado as (typeof ESTADOS_REPROGRAMABLES)[number],
        )
      ) {
        throw errorDeConflicto(
          'ESTADO_INVALIDO',
          `Solo se puede reprogramar una reserva vigente (estado actual: ${actual.estado}).`,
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
          'La barbería no está aceptando cambios de horario actualmente.',
        );
      }

      // Mismo horizonte que crearReserva, con "hoy" en la zona de la SEDE (E2-04).
      this.exigirHorizonteDeSede(dto.fecha, config.horizonteReservaDias, tz, 'agendar');

      // Los servicios están congelados en el snapshot: el bloque nuevo tiene que
      // seguir cubriendo lo que se pactó. Reprogramar NO cambia servicios.
      const serviciosCongelados = await tx.participanteServicio.findMany({
        where: { participante: { reservaId } },
        select: { duracionHistorica: true },
      });

      const duracionMinima = serviciosCongelados.reduce(
        (acc, s) => acc + s.duracionHistorica,
        0,
      );

      if (duracionSolicitada < duracionMinima) {
        throw new BadRequestException(
          `La duración solicitada (${duracionSolicitada} min) es insuficiente para los servicios de la reserva (mínimo ${duracionMinima} min)`,
        );
      }

      const margenFinal = actual.margenGrupalHistorico ?? config.margenGrupalMinutos ?? 10;

      const disponibilidades = await this.disponibilidadService.calcularDisponibilidad(
        {
          barberiaId,
          fecha,
          duracionTotal: duracionSolicitada,
          margenRequerido: margenFinal,
          excluirReservaId: actual.id,
          // V3 fase 5 · mover una cita también tiene que caber en el horario
          // del barbero que la atiende, no solo en el de la sede.
          barberoId: actual.barberoId ?? undefined,
        },
        tx,
      );

      // E2-04: el bloque nuevo se compone como instante en la zona de la sede.
      const inicioCita = this.tiempo.aInstante(dto.fecha, dto.horaInicio, tz);
      const finCita = this.tiempo.aInstante(dto.fecha, dto.horaFin, tz);
      const finConMargen = new Date(finCita.getTime() + margenFinal * 60000);

      const libre = disponibilidades.some(
        (slot) => inicioCita >= slot.inicio && finConMargen <= slot.fin,
      );

      if (!libre) {
        throw errorDeConflicto(
          'CONFLICTO_HORARIO',
          'El horario nuevo ya no está disponible: otra reserva o un bloqueo ocupa ese hueco.',
        );
      }

      const actualizada = await tx.reserva.update({
        where: { id: reservaId },
        data: { fechaCita: fecha, horaInicio: inicio, horaFin: fin },
      });

      await this.auditoriaService.registrarEvento(
        {
          usuarioId: user.id,
          accion: 'RESERVA_REPROGRAMADA',
          entidad: 'Reserva',
          entidadId: reservaId,
          contexto: {
            barberiaId,
            estadoAnterior: actual.estado,
            estadoNuevo: actual.estado,
            fechaAnterior: this.fechaISO(actual.fechaCita),
            horaAnterior: `${this.horaHHMM(actual.horaInicio)}-${this.horaHHMM(actual.horaFin)}`,
            fechaNueva: this.fechaISO(fecha),
            horaNueva: `${dto.horaInicio}-${dto.horaFin}`,
            origen: 'REPROGRAMACION',
          },
        },
        tx,
      );

      return actualizada;
    }).catch((error) =>
      // E4-02 · Carril A: la reprogramación también ofrece alternativas cuando
      // el bloque nuevo no cabe. Mismo cálculo y misma garantía: fuera de la
      // transacción y por solo lectura (D37/H41).
      this.agregarAlternativasAlError(error, barberiaId, {
        fecha: dto.fecha,
        horaInicio: dto.horaInicio,
        horaFin: dto.horaFin,
        reservaId,
      }),
    );

    // E4-02/8 · D22 · Carril B: el bloque viejo quedó libre con el commit.
    if (bloqueAnterior) {
      await this.avisarHuecoLiberado(barberiaId, bloqueAnterior, reservaId);
    }

    if (this.notificacionService && reserva.clienteId) {
      this.notificacionService
        .enviarNotificacion({
          usuarioId: reserva.clienteId,
          tipo: 'RESERVA_REPROGRAMADA',
          contenido: `Tu cita se movió al ${this.fechaISO(reserva.fechaCita)} a las ${this.horaHHMM(reserva.horaInicio)}.`,
        })
        .catch((err) =>
          this.logger.warn(`No se pudo notificar la reprogramación: ${err.message}`),
        );
    }

    return reserva;
  }

  /**
   * E3-05 · Cancelación manual: `→ CANCELADA`.
   *
   * La ruta la declaran los tres roles (`CLIENTE`, `ADMIN_BARBERIA`,
   * `ADMINISTRADOR`), pero el `RolesGuard` solo mira el ROL y el `barberiaId`
   * del parámetro: un CLIENTE de la sede pasaría el guard con la reserva de
   * OTRO cliente. La pertenencia se resuelve aquí, con el mismo criterio que
   * `obtenerDetalleReserva` usa para el detalle (HALLAZGO-14): si el solicitante
   * no es staff de la sede, la reserva tiene que ser suya.
   *
   * El estado destino es `CANCELADA` —el valor del dominio (§5.7) y el que ya
   * tratan como terminal `pago.service` y `notificacion.processor`—, no un
   * `CANCELADA_CLIENTE` nuevo que esos consumidores no reconocerían.
   *
   * Liberar el horario es consecuencia del propio cambio de estado: `CANCELADA`
   * no ocupa agenda (§5.3) y la disponibilidad se calcula, no se almacena.
   */
  async cancelarReserva(barberiaId: string, reservaId: string, user: UsuarioAutenticado) {
    const rolesEnBarberia =
      user.rolesDetallados?.filter((rol) => alcanceCumple(rol, barberiaId)) ?? [];

    if (rolesEnBarberia.length === 0) {
      throw new ForbiddenException('No tienes acceso a las reservas de esta barbería.');
    }

    const esStaff = rolesEnBarberia.some((rol) =>
      [ROL_ADMINISTRADOR, ROL_ADMIN_BARBERIA].includes(rol.nombre),
    );

    // E4-02/8 · D22 · Carril B: el bloque que se libera se toma de la fila
    // ANTERIOR al cambio de estado, no del resultado del `update`.
    let bloqueLiberado: { fechaCita: Date; horaInicio: Date; horaFin: Date } | null = null;

    const reserva = await withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, barberiaId);

      const actual = await tx.reserva.findFirst({ where: { id: reservaId, barberiaId } });

      if (!actual) {
        throw new NotFoundException('Reserva no encontrada');
      }

      bloqueLiberado = {
        fechaCita: actual.fechaCita,
        horaInicio: actual.horaInicio,
        horaFin: actual.horaFin,
      };

      const tz = await this.zonaDeSede(barberiaId, tx);

      if (!esStaff && actual.clienteId !== user.id) {
        throw errorDePermiso(
          'RESERVA_AJENA',
          'Solo puedes cancelar tus propias reservas.',
        );
      }

      // E2-02 §5.2: quién puede cancelar y desde qué estado lo decide la matriz.
      // La comprobación va ANTES de la ventana de §5.7: una reserva terminal no
      // es «fuera de ventana», es una transición inválida (409 ESTADO_INVALIDO).
      const actor: ActorTransicion = esStaff ? ACTORES.STAFF : ACTORES.CLIENTE;
      ReservaStateMachine.assertTransition(
        actual.estado as EstadoReserva,
        ESTADOS.CANCELADA,
        actor,
      );

      // E3-07 §5.7 · ventana del CLIENTE: una solicitud `PENDIENTE` se cancela
      // siempre; una cita ya agendada, solo hasta 30 minutos antes del inicio.
      // El staff no tiene ventana: la sede cancela por teléfono o mostrador
      // (E3-08 le añadirá el motivo obligatorio). La comprobación va dentro de la
      // transacción, con el lock de la sede tomado, para que el reloj que decide
      // sea el del instante de la escritura y no el de la petición.
      if (!esStaff && actual.estado !== ESTADOS.PENDIENTE) {
        this.exigirVentanaDeCancelacion(actual, tz);
      }

      const actualizada = await this.cambiarEstado(tx, actual, ESTADOS.CANCELADA, actor);

      await this.auditoriaService.registrarEvento(
        {
          usuarioId: user.id,
          accion: 'RESERVA_CANCELADA',
          entidad: 'Reserva',
          entidadId: reservaId,
          contexto: {
            barberiaId,
            estadoAnterior: actual.estado,
            estadoNuevo: ESTADOS.CANCELADA,
            canceladoPor: esStaff ? ACTORES.STAFF : ACTORES.CLIENTE,
          },
        },
        tx,
      );

      return actualizada;
    });

    // BullMQ no participa en la transacción: se cancela el job de expiración
    // después, best-effort. Si sobreviviera, el processor lo ignora porque la
    // reserva ya no está en `ESTADOS_EXPIRABLES`.
    await this.aplicarEfectosPostCommit(reservaId, ESTADOS.CANCELADA);

    // E4-02/8 · D22 · Carril B: el bloque quedó libre de verdad (el commit ya
    // ocurrió). Se avisa después del commit y best-effort, igual que el job de
    // expiración: una cola caída no puede deshacer una cancelación.
    if (bloqueLiberado) {
      await this.avisarHuecoLiberado(barberiaId, bloqueLiberado, reservaId);
    }

    // Plan «reserva en cola y hora exacta»: si se libera una cita (en cola o de
    // hora exacta), la cola del barbero se recalcula y se avisa a los clientes
    // cuya hora estimada cambió. Las citas de hora exacta no se mueven.
    if (reserva.barberoId && this.colaService) {
      try {
        await this.colaService.recalcularCola(
          barberiaId,
          reserva.barberoId,
          fechaCalendarioISO(reserva.fechaCita),
        );
      } catch (error) {
        this.logger.warn(
          `No se pudo recalcular la cola tras cancelar ${reservaId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const destinatario = esStaff ? reserva.clienteId : user.id;
    if (this.notificacionService && destinatario) {
      const contenido = esStaff
        ? `Tu reserva del ${this.fechaISO(reserva.fechaCita)} a las ${this.horaHHMM(reserva.horaInicio)} fue cancelada por la sede.`
        : `Tu reserva del ${this.fechaISO(reserva.fechaCita)} a las ${this.horaHHMM(reserva.horaInicio)} quedó cancelada.`;

      this.notificacionService
        .enviarNotificacion({
          usuarioId: destinatario,
          tipo: 'RESERVA_CANCELADA',
          contenido,
        })
        .catch((err) =>
          this.logger.warn(`No se pudo notificar la cancelación: ${err.message}`),
        );
    }

    // Fase 7: la cancelación libera agenda y hay clientes esperando; el hecho se
    // publica fuera de la transacción, como el aviso de hueco liberado.
    await this.emitirEventoReserva(EVENTOS_RESERVA.CANCELADA, reservaId);

    return reserva;
  }

  /**
   * E3-08/D17 · Cancelación especial: `→ CANCELADA` con motivo del catálogo §5.5.
   *
   * Es la salida de la sede para una cita que ya no cabe en la ventana de los
   * 30 minutos (§5.7). La resuelve directamente el staff de la sede, así que:
   *
   *  - exige que la sede tenga habilitada `permite_cancelacion_especial` (D17,
   *    por defecto FALSE): sin la bandera responde 422 y la reserva no se toca;
   *  - registra QUIÉN la ejecutó (`cancelado_por_id`) y con qué motivo, además
   *    de dejarlo en la auditoría;
   *  - libera el horario como consecuencia del estado `CANCELADA` (§5.3) y
   *    cancela el job de expiración fuera de la transacción, como el resto de
   *    transiciones (BullMQ no participa de la transacción).
   */
  async cancelacionEspecial(
    barberiaId: string,
    reservaId: string,
    dto: CancelacionEspecialDto,
    user: UsuarioAutenticado,
  ) {
    const motivo = this.validarMotivoCancelacionEspecial(dto);

    // E4-02/8 · D22 · Carril B: bloque anterior al cambio de estado.
    let bloqueLiberado: { fechaCita: Date; horaInicio: Date; horaFin: Date } | null = null;

    const reserva = await withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, barberiaId);

      const actual = await tx.reserva.findFirst({ where: { id: reservaId, barberiaId } });

      if (!actual) {
        throw new NotFoundException('Reserva no encontrada');
      }

      bloqueLiberado = {
        fechaCita: actual.fechaCita,
        horaInicio: actual.horaInicio,
        horaFin: actual.horaFin,
      };

      const config = await tx.configuracionBarberia.findUnique({ where: { barberiaId } });

      if (!config?.permiteCancelacionEspecial) {
        throw reglaDeNegocio(
          'CANCELACION_ESPECIAL_NO_HABILITADA',
          'Esta barbería no acepta cancelaciones especiales.',
        );
      }

      // E2-02 §5.2 (fila 15): la cancelación especial es la vía de la sede para
      // pasar una CONFIRMADA a CANCELADA con motivo; desde cualquier otro estado
      // la matriz responde 409 ESTADO_INVALIDO.
      const actualizada = await this.cambiarEstado(
        tx,
        actual,
        ESTADOS.CANCELADA,
        ACTORES.STAFF,
        {
          canceladoPorId: user.id,
          cancelacionEspecialEstado: ESTADOS_CANCELACION_ESPECIAL.APROBADA,
          cancelacionEspecialMotivo: motivo.codigo,
          cancelacionEspecialDetalle: motivo.detalle,
        },
      );

      await this.auditoriaService.registrarEvento(
        {
          usuarioId: user.id,
          accion: 'RESERVA_CANCELACION_ESPECIAL',
          entidad: 'Reserva',
          entidadId: reservaId,
          contexto: {
            barberiaId,
            estadoAnterior: actual.estado,
            estadoNuevo: ESTADOS.CANCELADA,
            canceladoPor: ACTORES.STAFF,
            canceladoPorId: user.id,
            motivoCodigo: motivo.codigo,
            motivoDetalle: motivo.detalle,
          },
        },
        tx,
      );

      return actualizada;
    });

    await this.aplicarEfectosPostCommit(reservaId, ESTADOS.CANCELADA);

    // E4-02/8 · D22 · Carril B: misma liberación de agenda que la cancelación
    // manual, así que el aviso a la lista de espera es el mismo.
    if (bloqueLiberado) {
      await this.avisarHuecoLiberado(barberiaId, bloqueLiberado, reservaId);
    }

    if (this.notificacionService && reserva.clienteId) {
      const razon =
        motivo.codigo === 'OTRO'
          ? motivo.detalle
          : TEXTO_MOTIVO_CANCELACION_ESPECIAL[motivo.codigo];

      this.notificacionService
        .enviarNotificacion({
          usuarioId: reserva.clienteId,
          tipo: 'RESERVA_CANCELADA',
          contenido: `Tu cita del ${this.fechaISO(reserva.fechaCita)} a las ${this.horaHHMM(reserva.horaInicio)} fue cancelada por la sede por ${razon}.`,
        })
        .catch((err) =>
          this.logger.warn(`No se pudo notificar la cancelación especial: ${err.message}`),
        );
    }

    return reserva;
  }

  /**
   * E3-08/D18 §5.4 · el CLIENTE dueño propone un bloque nuevo para su cita.
   *
   * Proponer NO mueve la cita ni ocupa el hueco: deja una propuesta `PENDIENTE`
   * con una ventana de 10 minutos para que el staff la resuelva. La ocupación
   * real ocurre al aceptarla, donde el bloque se revalida bajo el lock de la
   * sede (por eso aquí la validación es informativa y puede caducar).
   *
   * La ruta declara `@Roles('CLIENTE')`, pero el `RolesGuard` deja pasar al
   * ADMINISTRADOR por jerarquía; la pertenencia la resuelve el servicio: sin ser
   * el dueño de la reserva, responde 403 `RESERVA_AJENA`. Solo puede haber UNA
   * propuesta viva por reserva; una vencida ya no bloquea.
   */
  async proponerHorario(
    barberiaId: string,
    reservaId: string,
    dto: ReprogramarReservaDto,
    user: UsuarioAutenticado,
  ) {
    return withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, barberiaId);

      const actual = await tx.reserva.findFirst({ where: { id: reservaId, barberiaId } });

      if (!actual) {
        throw new NotFoundException('Reserva no encontrada');
      }

      if (actual.clienteId !== user.id) {
        throw errorDePermiso(
          'RESERVA_AJENA',
          'Solo puedes proponer un horario para tus propias reservas.',
        );
      }

      if (
        !ESTADOS_REPROGRAMABLES.includes(
          actual.estado as (typeof ESTADOS_REPROGRAMABLES)[number],
        )
      ) {
        throw errorDeConflicto(
          'ESTADO_INVALIDO',
          `Solo se puede proponer un horario para una reserva vigente (estado actual: ${actual.estado}).`,
        );
      }

      const viva = await tx.propuestaHorario.findFirst({
        where: {
          reservaId,
          estado: ESTADOS_PROPUESTA.PENDIENTE,
          expiraAt: { gt: this.tiempo.ahora() },
        },
      });

      if (viva) {
        throw errorDeConflicto(
          'PROPUESTA_PENDIENTE',
          'Ya tienes una propuesta de horario esperando respuesta.',
        );
      }

      const bloque = await this.validarBloqueNuevo(tx, barberiaId, actual, dto);
      const expiraAt = new Date(
        this.tiempo.ahora().getTime() + VENTANA_PROPUESTA_HORARIO_MIN * 60000,
      );

      const creada = await tx.propuestaHorario.create({
        data: {
          reservaId,
          fechaCita: bloque.fecha,
          horaInicio: bloque.inicio,
          horaFin: bloque.fin,
          tipo: TIPOS_PROPUESTA.REPROGRAMACION,
          estado: ESTADOS_PROPUESTA.PENDIENTE,
          expiraAt,
          creadoPor: user.id,
        },
      });

      await this.auditoriaService.registrarEvento(
        {
          usuarioId: user.id,
          accion: 'RESERVA_PROPUESTA_HORARIO',
          entidad: 'Reserva',
          entidadId: reservaId,
          contexto: {
            barberiaId,
            propuestaId: creada.id,
            fechaAnterior: this.fechaISO(actual.fechaCita),
            horaAnterior: `${this.horaHHMM(actual.horaInicio)}-${this.horaHHMM(actual.horaFin)}`,
            fechaPropuesta: this.fechaISO(bloque.fecha),
            horaPropuesta: `${dto.horaInicio}-${dto.horaFin}`,
            expiraAt: expiraAt.toISOString(),
          },
        },
        tx,
      );

      return creada;
    });
  }

  async proponerHorarioExcepcionalExistente(
    barberiaId: string,
    reservaId: string,
    dto: PropuestaHorarioExcepcionalDto,
    user: UsuarioAutenticado,
  ) {
    // import type at runtime not needed; DTO imported
    const creada = await withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, barberiaId);

      const actual = await tx.reserva.findFirst({ where: { id: reservaId, barberiaId } });
      if (!actual) throw new NotFoundException('Reserva no encontrada');
      if (actual.clienteId !== user.id) {
        throw errorDePermiso('RESERVA_AJENA', 'Solo puedes proponer un horario para tus propias reservas.');
      }
      if (!ESTADOS_REPROGRAMABLES.includes(actual.estado as any)) {
        throw errorDeConflicto('ESTADO_INVALIDO', `Solo se puede proponer un horario para una reserva vigente (estado actual: ${actual.estado}).`);
      }

      const viva = await tx.propuestaHorario.findFirst({
        where: { reservaId, estado: ESTADOS_PROPUESTA.PENDIENTE, expiraAt: { gt: this.tiempo.ahora() } },
      });
      if (viva) {
        throw errorDeConflicto('PROPUESTA_PENDIENTE', 'Ya tienes una propuesta de horario esperando respuesta.');
      }

      const { inicio, fin } = validateTimeRange(dto.horaInicio, dto.horaFin);
      const fecha = this.tiempo.fechaDeCalendario(dto.fecha);
      const duracionSolicitada = (fin.getTime() - inicio.getTime()) / 60000;

      const serviciosCongelados = await tx.participanteServicio.findMany({
        where: { participante: { reservaId: actual.id } },
        select: { duracionHistorica: true },
      });
      const duracionMinima = serviciosCongelados.reduce((acc: number, s: any) => acc + s.duracionHistorica, 0);
      if (duracionSolicitada < duracionMinima) {
        throw new BadRequestException(`La duración solicitada (${duracionSolicitada} min) es insuficiente para los servicios de la reserva (mínimo ${duracionMinima} min)`);
      }

      const tz = await this.zonaDeSede(barberiaId, tx);
      const inicioCita = this.tiempo.aInstante(dto.fecha, dto.horaInicio, tz);
      if (inicioCita.getTime() < this.tiempo.ahora().getTime()) {
        throw reglaDeNegocio('HORARIO_PASADO', 'No se puede proponer un horario que ya pasó.');
      }

      this.exigirHorizonteDeSede(dto.fecha, (await tx.configuracionBarberia.findUnique({ where: { barberiaId } }))?.horizonteReservaDias, tz, 'agendar');

      const expiraAt = new Date(this.tiempo.ahora().getTime() + VENTANA_PROPUESTA_HORARIO_MIN * 60000);
      const creada = await tx.propuestaHorario.create({
        data: {
          barberiaId,
          reservaId,
          fechaCita: this.tiempo.fechaDeCalendario(dto.fecha),
          horaInicio: inicio,
          horaFin: fin,
          tipo: TIPOS_PROPUESTA.EXCEPCIONAL,
          estado: ESTADOS_PROPUESTA.PENDIENTE,
          expiraAt,
          creadoPor: user.id,
          nota: dto.nota?.trim() || null,
        },
      });

      await this.auditoriaService.registrarEvento(
        { usuarioId: user.id, accion: 'RESERVA_PROPUESTA_HORARIO_EXCEPCIONAL', entidad: 'Reserva', entidadId: reservaId, contexto: { barberiaId, propuestaId: creada.id, excepcional: true } },
        tx,
      );

      return creada;
    });
    if (this.notificacionService) {
      void this.avisarPropuestaExcepcional(creada.id, barberiaId, user.id);
    }
    return creada;
  }

  async proponerHorarioExcepcionalNuevo(
    barberiaId: string,
    dto: PropuestaHorarioExcepcionalDto,
    user: UsuarioAutenticado,
  ) {
    const creada = await withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, barberiaId);

      await exigirSedeActiva(tx, barberiaId);
      const config = await tx.configuracionBarberia.findUnique({ where: { barberiaId } });
      if (!config) throw new NotFoundException('Configuración de barbería no encontrada');
      if (!config.nuevasReservasActivas) throw reglaDeNegocio('RESERVAS_PAUSADAS', 'La barbería no está aceptando nuevas reservas actualmente.');

      const esGrupal = false;
      const esHibrido = (dto.serviciosBarberoIds?.length ?? 0) > 0;
      if (esHibrido && (dto.serviciosIds?.length ?? 0) > 0) {
        throw errorDeSolicitud('CATALOGO_AMBIGUO', 'Una reserva no puede mezclar servicios del catálogo de la sede con servicios propios de un barbero.');
      }
      if (!esHibrido && !dto.comboId && (dto.serviciosIds?.length ?? 0) === 0) {
        throw errorDeSolicitud('SERVICIOS_REQUERIDOS', 'Debe indicar al menos un servicio del catálogo de la sede o del catálogo de un barbero.');
      }
      if (esHibrido && !dto.barberoId) {
        throw errorDeSolicitud('BARBERO_REQUERIDO', 'Los servicios propios pertenecen a un barbero: hay que indicar cuál los realiza.');
      }

      // vinculo cliente
      const vinculo = await tx.clienteBarberia.findUnique({ where: { uk_cliente_barberia: { usuarioId: user.id, barberiaId } } });
      if (!vinculo) throw errorDePermiso('NO_VINCULADO', 'No estás vinculado a esta barbería.');
      if (vinculo.estaRestringido) throw errorDePermiso('CLIENTE_RESTRINGIDO', vinculo.motivoRestriccion ?? 'Superaste el límite de inasistencias en esta barbería.');

      const tz = await this.zonaDeSede(barberiaId, tx);
      this.exigirHorizonteDeSede(dto.fecha, config.horizonteReservaDias, tz, 'reservar');

      const { inicio, fin } = validateTimeRange(dto.horaInicio, dto.horaFin);
      const duracionSolicitada = (fin.getTime() - inicio.getTime()) / 60000;
      const inicioCita = this.tiempo.aInstante(dto.fecha, dto.horaInicio, tz);
      if (inicioCita.getTime() < this.tiempo.ahora().getTime()) {
        throw reglaDeNegocio('HORARIO_PASADO', 'No se puede proponer un horario que ya pasó.');
      }

      // validate services exist (basic)
      if (dto.comboId) {
        const combo = await tx.combo.findUnique({ where: { id: dto.comboId }, include: { comboItemsAsParent: true } });
        if (!combo || combo.barberiaId !== barberiaId || combo.estado !== 'ACTIVO') {
          throw errorDeSolicitud('COMBO_FUERA_DE_BARBERIA', 'El combo no existe, no pertenece a esta barbería o está inactivo.');
        }
      }
      if (!esHibrido && !dto.comboId && (dto.serviciosIds?.length ?? 0) > 0) {
        const count = await tx.servicio.count({ where: { id: { in: dto.serviciosIds }, barberiaId, estado: 'ACTIVO' } });
        if (count !== dto.serviciosIds!.length) {
          throw errorDeSolicitud('SERVICIO_FUERA_DE_BARBERIA', 'Uno o más servicios seleccionados no existen, no pertenecen a esta barbería o están inactivos.');
        }
      }
      if (esHibrido && (dto.serviciosBarberoIds?.length ?? 0) > 0) {
        const count = await tx.servicioBarbero.count({ where: { id: { in: dto.serviciosBarberoIds }, barberoId: dto.barberoId as string, barberiaId, activo: true } });
        if (count !== dto.serviciosBarberoIds!.length) {
          throw errorDeSolicitud('SERVICIO_FUERA_DE_BARBERIA', 'Uno o más servicios del barbero no existen, no pertenecen a su catálogo en esta sede o están inactivos.');
        }
      }

      // no pending exceptional proposal by same client
      const viva = await tx.propuestaHorario.findFirst({
        where: { barberiaId, creadoPor: user.id, tipo: TIPOS_PROPUESTA.EXCEPCIONAL, reservaId: null, estado: ESTADOS_PROPUESTA.PENDIENTE, expiraAt: { gt: this.tiempo.ahora() } },
      });
      if (viva) {
        throw errorDeConflicto('PROPUESTA_PENDIENTE', 'Ya tienes una propuesta de horario esperando respuesta.');
      }

      const expiraAt = new Date(this.tiempo.ahora().getTime() + VENTANA_PROPUESTA_HORARIO_MIN * 60000);
      const creada = await tx.propuestaHorario.create({
        data: {
          barberiaId,
          reservaId: null,
          fechaCita: this.tiempo.fechaDeCalendario(dto.fecha),
          horaInicio: inicio,
          horaFin: fin,
          tipo: TIPOS_PROPUESTA.EXCEPCIONAL,
          estado: ESTADOS_PROPUESTA.PENDIENTE,
          expiraAt,
          creadoPor: user.id,
          nota: dto.nota?.trim() || null,
          payload: {
            serviciosIds: dto.serviciosIds ?? [],
            serviciosBarberoIds: dto.serviciosBarberoIds ?? [],
            comboId: dto.comboId ?? null,
            barberoId: dto.barberoId ?? null,
            nombreInvitado: dto.nombreInvitado ?? null,
            duracionSolicitada,
          },
        },
      });

      await this.auditoriaService.registrarEvento(
        { usuarioId: user.id, accion: 'RESERVA_PROPUESTA_HORARIO_EXCEPCIONAL_NUEVA', entidad: 'PropuestaHorario', entidadId: creada.id, contexto: { barberiaId, excepcional: true, nueva: true } },
        tx,
      );

      return creada;
    });
    if (this.notificacionService) {
      void this.avisarPropuestaExcepcional(creada.id, barberiaId, user.id);
    }
    return creada;
  }

  /**
   * E3-08/D18 · la sede acepta la propuesta de horario: mueve la cita y marca la
   * propuesta `ACEPTADA`, todo bajo el lock de la sede.
   *
   * El bloque se REVALIDA aquí: entre proponer y aceptar pueden pasar hasta 10
   * minutos y el hueco pudo ocuparse. Si ya no está libre, 409 `CONFLICTO_HORARIO`
   * y la cita no se mueve. Si la ventana venció, 409 `PROPUESTA_EXPIRADA`.
   */
  async aceptarPropuestaHorario(
    barberiaId: string,
    reservaId: string,
    user: UsuarioAutenticado,
  ) {
    // E4-02/8 · D22 · Carril B: aceptar la propuesta mueve la cita, así que el
    // bloque anterior también queda libre.
    let bloqueAnterior: { fechaCita: Date; horaInicio: Date; horaFin: Date } | null = null;

    const reserva = await withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, barberiaId);

      const actual = await tx.reserva.findFirst({ where: { id: reservaId, barberiaId } });

      if (!actual) {
        throw new NotFoundException('Reserva no encontrada');
      }

      bloqueAnterior = {
        fechaCita: actual.fechaCita,
        horaInicio: actual.horaInicio,
        horaFin: actual.horaFin,
      };

      if (
        !ESTADOS_REPROGRAMABLES.includes(
          actual.estado as (typeof ESTADOS_REPROGRAMABLES)[number],
        )
      ) {
        throw errorDeConflicto(
          'ESTADO_INVALIDO',
          `Solo se puede aceptar una propuesta de una reserva vigente (estado actual: ${actual.estado}).`,
        );
      }

      const propuesta = await tx.propuestaHorario.findFirst({
        where: { reservaId, estado: ESTADOS_PROPUESTA.PENDIENTE },
        orderBy: { creadoAt: 'desc' },
      });

      if (!propuesta) {
        throw errorDeConflicto(
          'SIN_PROPUESTA',
          'No hay ninguna propuesta de horario esperando respuesta.',
        );
      }

      if (propuesta.expiraAt && propuesta.expiraAt.getTime() <= this.tiempo.ahora().getTime()) {
        await tx.propuestaHorario.update({
          where: { id: propuesta.id },
          data: { estado: ESTADOS_PROPUESTA.EXPIRADA },
        });

        throw errorDeConflicto(
          'PROPUESTA_EXPIRADA',
          'La propuesta de horario venció: el cliente debe proponer un horario nuevo.',
        );
      }

      const bloque = await this.validarBloqueNuevo(tx, barberiaId, actual, {
        fecha: this.fechaISO(propuesta.fechaCita),
        horaInicio: this.horaHHMM(propuesta.horaInicio),
        horaFin: this.horaHHMM(propuesta.horaFin),
      });

      const actualizada = await tx.reserva.update({
        where: { id: reservaId },
        data: {
          fechaCita: bloque.fecha,
          horaInicio: bloque.inicio,
          horaFin: bloque.fin,
        },
      });

      await tx.propuestaHorario.update({
        where: { id: propuesta.id },
        data: { estado: ESTADOS_PROPUESTA.ACEPTADA },
      });

      await this.auditoriaService.registrarEvento(
        {
          usuarioId: user.id,
          accion: 'RESERVA_REPROGRAMADA',
          entidad: 'Reserva',
          entidadId: reservaId,
          contexto: {
            barberiaId,
            propuestaId: propuesta.id,
            origen: 'PROPUESTA_HORARIO',
            estadoAnterior: actual.estado,
            estadoNuevo: actual.estado,
            fechaAnterior: this.fechaISO(actual.fechaCita),
            horaAnterior: `${this.horaHHMM(actual.horaInicio)}-${this.horaHHMM(actual.horaFin)}`,
            fechaNueva: this.fechaISO(bloque.fecha),
            horaNueva: `${this.horaHHMM(bloque.inicio)}-${this.horaHHMM(bloque.fin)}`,
          },
        },
        tx,
      );

      return actualizada;
    });

    if (bloqueAnterior) {
      await this.avisarHuecoLiberado(barberiaId, bloqueAnterior, reservaId);
    }

    if (this.notificacionService && reserva.clienteId) {
      this.notificacionService
        .enviarNotificacion({
          usuarioId: reserva.clienteId,
          tipo: 'RESERVA_REPROGRAMADA',
          contenido: `Tu propuesta fue aceptada: la cita quedó el ${this.fechaISO(reserva.fechaCita)} a las ${this.horaHHMM(reserva.horaInicio)}.`,
        })
        .catch((err) =>
          this.logger.warn(`No se pudo notificar la propuesta aceptada: ${err.message}`),
        );
    }

    return reserva;
  }

  async aceptarPropuestaExcepcional(
    barberiaId: string,
    propuestaId: string,
    user: UsuarioAutenticado,
  ) {
    const resultado = await withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, barberiaId);

      const propuesta = await tx.propuestaHorario.findFirst({ where: { id: propuestaId } });
      if (!propuesta) throw new NotFoundException('Propuesta no encontrada');

      const esDeEstaSede =
        propuesta.barberiaId === barberiaId ||
        (propuesta.reservaId
          ? (await tx.reserva.findFirst({ where: { id: propuesta.reservaId, barberiaId } })) !== null
          : false);
      if (!esDeEstaSede) throw new NotFoundException('Propuesta no encontrada');

      if (propuesta.estado !== ESTADOS_PROPUESTA.PENDIENTE) {
        throw errorDeConflicto('ESTADO_INVALIDO', 'La propuesta ya fue resuelta.');
      }
      if (propuesta.expiraAt && propuesta.expiraAt.getTime() <= this.tiempo.ahora().getTime()) {
        await tx.propuestaHorario.update({ where: { id: propuesta.id }, data: { estado: ESTADOS_PROPUESTA.EXPIRADA } });
        throw errorDeConflicto('PROPUESTA_EXPIRADA', 'La propuesta de horario venció.');
      }

      const tz = await this.zonaDeSede(barberiaId, tx);
      const config = await tx.configuracionBarberia.findUnique({ where: { barberiaId } });
      if (!config) throw new NotFoundException('Configuración de barbería no encontrada');

      const fechaIso = this.fechaISO(propuesta.fechaCita);
      const inicioCita = this.tiempo.aInstante(fechaIso, this.horaHHMM(propuesta.horaInicio), tz);
      const finCita = this.tiempo.aInstante(fechaIso, this.horaHHMM(propuesta.horaFin), tz);

      let margenFinal = config.margenGrupalMinutos ?? 10;
      let barberoId: string | null = null;
      let reservaActual: any = null;

      if (propuesta.reservaId) {
        reservaActual = await tx.reserva.findFirst({ where: { id: propuesta.reservaId, barberiaId } });
        if (!reservaActual) throw new NotFoundException('Reserva no encontrada');
        margenFinal = reservaActual.margenGrupalHistorico ?? margenFinal;
        barberoId = reservaActual.barberoId;
      } else {
        const payload = (propuesta.payload as any) ?? {};
        barberoId = payload.barberoId ?? null;
      }

      const finConMargen = new Date(finCita.getTime() + margenFinal * 60000);
      const bloqueLibre = await this.disponibilidadService.estaBloqueLibre(
        {
          barberiaId,
          fecha: propuesta.fechaCita,
          inicio: inicioCita,
          fin: finConMargen,
          barberoId: barberoId ?? undefined,
          excluirReservaId: propuesta.reservaId ?? undefined,
        },
        tx,
      );
      if (!bloqueLibre) {
        throw errorDeConflicto(
          'CONFLICTO_HORARIO',
          'El horario propuesto ya no está disponible: otra reserva, un bloqueo o el cierre de la sede ocupan ese hueco.',
        );
      }

      let reservaCreadaOMovida: any = null;

      if (propuesta.reservaId && reservaActual) {
        reservaCreadaOMovida = await tx.reserva.update({
          where: { id: propuesta.reservaId },
          data: {
            fechaCita: propuesta.fechaCita,
            horaInicio: propuesta.horaInicio,
            horaFin: propuesta.horaFin,
          },
        });
      } else {
        // crear cita nueva desde payload
        const payload = (propuesta.payload as any) ?? {};
        const serviciosIds = payload.serviciosIds ?? [];
        const serviciosBarberoIds = payload.serviciosBarberoIds ?? [];
        const comboId = payload.comboId ?? null;
        const esHibrido = serviciosBarberoIds.length > 0;

        let duracionTotalServicios = (finCita.getTime() - inicioCita.getTime()) / 60000;
        let precioTotalCatalogo = 0;
        let idsSolicitados: string[] = [];

        if (comboId) {
          const combo = await tx.combo.findUnique({ where: { id: comboId }, include: { comboItemsAsParent: { include: { servicio: true } } } });
          if (!combo || combo.barberiaId !== barberiaId || combo.estado !== 'ACTIVO') {
            throw errorDeSolicitud('COMBO_FUERA_DE_BARBERIA', 'El combo no existe, no pertenece a esta barbería o está inactivo.');
          }
          idsSolicitados = (combo.comboItemsAsParent ?? []).map((i: any) => i.servicioId).filter(Boolean);
          duracionTotalServicios = Number(combo.duracionPropia);
          precioTotalCatalogo = Number(combo.precioEspecial);
        } else if (esHibrido) {
          const serviciosHibridos = await tx.servicioBarbero.findMany({ where: { id: { in: serviciosBarberoIds }, barberoId: barberoId as string, barberiaId, activo: true } });
          if (serviciosHibridos.length !== serviciosBarberoIds.length) {
            throw errorDeSolicitud('SERVICIO_FUERA_DE_BARBERIA', 'Uno o más servicios del barbero no existen, no pertenecen a su catálogo en esta sede o están inactivos.');
          }
          duracionTotalServicios = serviciosHibridos.reduce((acc: number, s: any) => acc + s.duracionMinutos, 0);
          precioTotalCatalogo = serviciosHibridos.reduce((acc: number, s: any) => acc + Number(s.precio), 0);
        } else {
          const serviciosCatalogo = await tx.servicio.findMany({ where: { id: { in: serviciosIds }, barberiaId, estado: 'ACTIVO' } });
          if (serviciosCatalogo.length !== serviciosIds.length) {
            throw errorDeSolicitud('SERVICIO_FUERA_DE_BARBERIA', 'Uno o más servicios seleccionados no existen, no pertenecen a esta barbería o están inactivos.');
          }
          duracionTotalServicios = serviciosCatalogo.reduce((acc: number, s: any) => acc + s.duracionEstimada, 0);
          precioTotalCatalogo = serviciosCatalogo.reduce((acc: number, s: any) => acc + Number(s.precio), 0);
          idsSolicitados = serviciosIds;
        }

        const reserva = await tx.reserva.create({
          data: {
            barberiaId,
            clienteId: propuesta.creadoPor,
            barberoId,
            tipoReserva: 'INDIVIDUAL',
            fechaCita: propuesta.fechaCita,
            horaInicio: propuesta.horaInicio,
            horaFin: propuesta.horaFin,
            margenGrupalHistorico: margenFinal,
            totalPagar: precioTotalCatalogo,
            estado: ESTADOS.CONFIRMADA,
            modoConfirmacion: 'AUTOMATICA',
            expiraAt: null,
          },
        });

        if (comboId) {
          // participantes desde combo items: need service names; create one participant per? Keep simple: one participant with services
        }

        // create participants for catalog services
        if (!comboId) {
          const ids = esHibrido ? serviciosBarberoIds : serviciosIds;
          // create a single participant for simplicity
          const participante = await tx.participanteReserva.create({ data: { reservaId: reserva.id, esAdultoResponsable: true, nombreParticipante: 'Cliente' } });
          if (esHibrido) {
            const serviciosHibridos = await tx.servicioBarbero.findMany({ where: { id: { in: serviciosBarberoIds }, barberoId: barberoId as string, barberiaId, activo: true } });
            await tx.participanteServicio.createMany({ data: serviciosHibridos.map((s: any) => ({ participanteId: participante.id, servicioBarberoId: s.id, precioHistorico: Number(s.precio), duracionHistorica: s.duracionMinutos, margenHistorico: 0 })) });
          } else {
            const serviciosCatalogo = await tx.servicio.findMany({ where: { id: { in: serviciosIds }, barberiaId, estado: 'ACTIVO' } });
            await tx.participanteServicio.createMany({ data: serviciosCatalogo.map((s: any) => ({ participanteId: participante.id, servicioId: s.id, precioHistorico: Number(s.precio), duracionHistorica: s.duracionEstimada, margenHistorico: 0 })) });
          }
        } else {
          const combo = await tx.combo.findUnique({ where: { id: comboId }, include: { comboItemsAsParent: { include: { servicio: true } } } });
          const participante = await tx.participanteReserva.create({ data: { reservaId: reserva.id, esAdultoResponsable: true, nombreParticipante: 'Cliente' } });
          const items = combo?.comboItemsAsParent ?? [];
          await tx.participanteServicio.createMany({ data: items.map((i: any) => ({ participanteId: participante.id, servicioId: i.servicioId, precioHistorico: Number(i.servicio?.precio ?? 0), duracionHistorica: i.servicio?.duracionEstimada ?? 0, margenHistorico: 0 })) });
        }

        reservaCreadaOMovida = reserva;
      }

      await tx.propuestaHorario.update({ where: { id: propuesta.id }, data: { estado: ESTADOS_PROPUESTA.ACEPTADA } });

      await this.auditoriaService.registrarEvento(
        { usuarioId: user.id, accion: 'RESERVA_PROPUESTA_EXCEPCIONAL_ACEPTADA', entidad: 'Reserva', entidadId: reservaCreadaOMovida?.id ?? propuesta.reservaId ?? propuesta.id, contexto: { barberiaId, propuestaId: propuesta.id, excepcional: true } },
        tx,
      );

      return { ok: true, reservaId: reservaCreadaOMovida?.id ?? propuesta.reservaId, creadorId: propuesta.creadoPor, fechaCita: propuesta.fechaCita, horaInicio: propuesta.horaInicio };
    });

    if (this.notificacionService && resultado.creadorId) {
      this.notificacionService
        .enviarNotificacion({
          usuarioId: resultado.creadorId,
          tipo: 'RESERVA_CONFIRMADA',
          contenido: `Tu propuesta de cita para el ${this.fechaISO(resultado.fechaCita)} a las ${this.horaHHMM(resultado.horaInicio)} fue aceptada y la cita quedó confirmada.`,
        })
        .catch((err) =>
          this.logger.warn(`No se pudo notificar la aceptación de la propuesta: ${err.message}`),
        );
    }

    return { ok: resultado.ok, reservaId: resultado.reservaId };
  }

  async rechazarPropuestaExcepcional(barberiaId: string, propuestaId: string, user: UsuarioAutenticado) {
    const resultado = await withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, barberiaId);
      const propuesta = await tx.propuestaHorario.findFirst({ where: { id: propuestaId } });
      if (!propuesta) throw new NotFoundException('Propuesta no encontrada');
      const esDeEstaSede = propuesta.barberiaId === barberiaId || (propuesta.reservaId ? (await tx.reserva.findFirst({ where: { id: propuesta.reservaId, barberiaId } })) !== null : false);
      if (!esDeEstaSede) throw new NotFoundException('Propuesta no encontrada');
      if (propuesta.estado !== ESTADOS_PROPUESTA.PENDIENTE) {
        throw errorDeConflicto('ESTADO_INVALIDO', 'La propuesta ya fue resuelta.');
      }
      await tx.propuestaHorario.update({ where: { id: propuesta.id }, data: { estado: ESTADOS_PROPUESTA.RECHAZADA } });
      await this.auditoriaService.registrarEvento(
        { usuarioId: user.id, accion: 'RESERVA_PROPUESTA_EXCEPCIONAL_RECHAZADA', entidad: 'PropuestaHorario', entidadId: propuesta.id, contexto: { barberiaId, excepcional: true } },
        tx,
      );
      return { ok: true, creadorId: propuesta.creadoPor, fechaCita: propuesta.fechaCita, horaInicio: propuesta.horaInicio };
    });

    if (this.notificacionService && resultado.creadorId) {
      this.notificacionService
        .enviarNotificacion({
          usuarioId: resultado.creadorId,
          tipo: 'RESERVA_RECHAZADA',
          contenido: `Tu propuesta de cita para el ${this.fechaISO(resultado.fechaCita)} a las ${this.horaHHMM(resultado.horaInicio)} fue rechazada.`,
        })
        .catch((err) =>
          this.logger.warn(`No se pudo notificar el rechazo de la propuesta: ${err.message}`),
        );
    }

    return { ok: resultado.ok };
  }

  async retirarPropuestaExcepcional(barberiaId: string, propuestaId: string, user: UsuarioAutenticado) {
    const propuesta = await this.prisma.propuestaHorario.findFirst({ where: { id: propuestaId } });
    if (!propuesta || propuesta.creadoPor !== user.id) throw new NotFoundException('Propuesta no encontrada');
    if (propuesta.estado !== ESTADOS_PROPUESTA.PENDIENTE) throw errorDeConflicto('ESTADO_INVALIDO', 'La propuesta ya fue resuelta.');
    // barberia check
    if (propuesta.barberiaId && propuesta.barberiaId !== barberiaId) throw new NotFoundException('Propuesta no encontrada');
    if (!propuesta.barberiaId && propuesta.reservaId) {
      const r = await this.prisma.reserva.findFirst({ where: { id: propuesta.reservaId, barberiaId } });
      if (!r) throw new NotFoundException('Propuesta no encontrada');
    }
    await this.prisma.propuestaHorario.update({ where: { id: propuesta.id }, data: { estado: ESTADOS_PROPUESTA.RECHAZADA } });
    return { ok: true };
  }

  private async haySolapeEnAgenda(
    tx: any,
    barberiaId: string,
    fecha: Date,
    inicioNuevo: Date,
    finNuevoConMargen: Date,
    barberoId: string | null,
    excluirReservaId?: string,
  ): Promise<boolean> {
    const terminales = [ESTADOS.RECHAZADA, ESTADOS.EXPIRADA, ESTADOS.NO_PRESENTADO, ESTADOS.CANCELADA, ESTADOS.COMPLETADA];
    const reservas = await tx.reserva.findMany({ where: { barberiaId, fechaCita: fecha, estado: { notIn: terminales } } });
    for (const r of reservas) {
      if (excluirReservaId && r.id === excluirReservaId) continue;
      if (barberoId && r.barberoId && r.barberoId !== barberoId) continue;
      if (barberoId && !r.barberoId) {
        // sede-level reservation occupies sede; still conflict for same barbero? If no barbero assigned, it blocks all? Keep conflict to be safe.
      }
      const rInicio = this.tiempo.aInstante(this.fechaISO(r.fechaCita), this.horaHHMM(r.horaInicio), await this.zonaDeSede(barberiaId, tx));
      const rFinBase = this.tiempo.aInstante(this.fechaISO(r.fechaCita), this.horaHHMM(r.horaFin), await this.zonaDeSede(barberiaId, tx));
      const rFin = new Date(rFinBase.getTime() + (r.margenGrupalHistorico ?? 10) * 60000);
      if (inicioNuevo < rFin && finNuevoConMargen > rInicio) return true;
    }
    // bloqueos
    const bloqueos = await tx.bloqueosAgenda.findMany({ where: { barberiaId, fecha } });
    for (const b of bloqueos) {
      if (barberoId && b.barberoId && b.barberoId !== barberoId) continue;
      const bInicio = this.tiempo.aInstante(this.fechaISO(b.fecha), this.horaHHMM(b.horaInicio), await this.zonaDeSede(barberiaId, tx));
      const bFin = this.tiempo.aInstante(this.fechaISO(b.fecha), this.horaHHMM(b.horaFin), await this.zonaDeSede(barberiaId, tx));
      if (inicioNuevo < bFin && finNuevoConMargen > bInicio) return true;
    }
    return false;
  }

  /**
   * E3-08/D18 · la sede rechaza la propuesta de horario. No mueve la cita ni
   * cambia el estado de la reserva: solo cierra la propuesta.
   */
  async rechazarPropuestaHorario(
    barberiaId: string,
    reservaId: string,
    user: UsuarioAutenticado,
  ) {
    return withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, barberiaId);

      const actual = await tx.reserva.findFirst({ where: { id: reservaId, barberiaId } });

      if (!actual) {
        throw new NotFoundException('Reserva no encontrada');
      }

      const propuesta = await tx.propuestaHorario.findFirst({
        where: { reservaId, estado: ESTADOS_PROPUESTA.PENDIENTE },
        orderBy: { creadoAt: 'desc' },
      });

      if (!propuesta) {
        throw errorDeConflicto(
          'SIN_PROPUESTA',
          'No hay ninguna propuesta de horario esperando respuesta.',
        );
      }

      const rechazada = await tx.propuestaHorario.update({
        where: { id: propuesta.id },
        data: { estado: ESTADOS_PROPUESTA.RECHAZADA },
      });

      await this.auditoriaService.registrarEvento(
        {
          usuarioId: user.id,
          accion: 'RESERVA_PROPUESTA_RECHAZADA',
          entidad: 'Reserva',
          entidadId: reservaId,
          contexto: {
            barberiaId,
            propuestaId: propuesta.id,
            estadoPropuesta: ESTADOS_PROPUESTA.RECHAZADA,
          },
        },
        tx,
      );

      return rechazada;
    });
  }

  /**
   * H-03 · Bandeja de propuestas de horario pendientes de una sede.
   *
   * El listado es SOLO de `propuestas_horario.estado = PENDIENTE`: la agenda
   * diaria sigue mostrando la cita en su hora actual, así que una propuesta no
   * se mezcla con las reservas ni obliga a abrir el día para encontrarla.
   *
   * No incluye propuestas ya vencidas como «accionables»: vienen marcadas con
   * `expirada: true` para que la bandeja las muestre y deshabilite los botones.
   * La resolución (aceptar/rechazar) es la de E3-08/D18 y se reutiliza tal
   * cual: este método solo LEE.
   *
   * El aislamiento por sede es doble: `reserva.barberiaId` filtra el query y
   * el alcance del usuario se comprueba antes, con la misma regla que la agenda.
   */
  async listarPropuestasHorarioPendientes(barberiaId: string, user: UsuarioAutenticado) {
    if (!barberiaId) {
      throw new BadRequestException('ID de barbería es requerido');
    }

    const rolesEnBarberia = user.rolesDetallados?.filter((r) => alcanceCumple(r, barberiaId)) || [];

    if (rolesEnBarberia.length === 0) {
      throw new ForbiddenException('No tienes acceso a las propuestas de esta barbería.');
    }

    const propuestas = await this.prisma.propuestaHorario.findMany({
      where: {
        estado: ESTADOS_PROPUESTA.PENDIENTE,
        OR: [{ reserva: { is: { barberiaId } } }, { barberiaId }],
      },
      include: {
        creador: {
          select: { id: true, nombreCompleto: true, correo: true, telefono: true },
        },
        reserva: {
          select: {
            id: true,
            estado: true,
            fechaCita: true,
            horaInicio: true,
            horaFin: true,
            cliente: {
              select: { id: true, nombreCompleto: true, correo: true, telefono: true },
            },
            barbero: {
              select: { id: true, nombreCompleto: true },
            },
            totalPagar: true,
          },
        },
      },
      orderBy: { creadoAt: 'asc' },
    });

    const ahora = this.tiempo.ahora().getTime();

    const esSoloBarbero =
      rolesEnBarberia.some((r) => r.nombre === ROL_BARBERO) &&
      !rolesEnBarberia.some(
        (r) => r.nombre === ROL_ADMIN_BARBERIA || r.nombre === ROL_ADMINISTRADOR,
      );

    const propuestasVisibles = esSoloBarbero
      ? propuestas.filter((p) => {
          if (p.reserva) return p.reserva.barbero?.id === user.id;
          const payload = (p.payload as any) ?? {};
          return payload.barberoId === user.id;
        })
      : propuestas;

    const filas = await Promise.all(
      propuestasVisibles.map(async (p) => {
        const expirada = !!p.expiraAt && p.expiraAt.getTime() <= ahora;
        const excepcional = p.tipo === TIPOS_PROPUESTA.EXCEPCIONAL;
        const duracionMinutos = Math.round((p.horaFin.getTime() - p.horaInicio.getTime()) / 60000);

        // Servicios para solicitudes excepcionales (nuevas o para una cita existente).
        let servicios: string[] = [];
        let precioEstimado: number | null = null;
        let barberoNuevo: { id: string; nombre: string } | null = null;
        if (excepcional) {
          if (!p.reservaId && p.payload) {
            const payload = p.payload as any;
            if (payload.comboId) {
              const combo = await this.prisma.combo.findUnique({ where: { id: payload.comboId }, select: { nombre: true, precioEspecial: true } });
              if (combo) {
                servicios = [combo.nombre];
                precioEstimado = Number(combo.precioEspecial);
              }
            } else if (Array.isArray(payload.serviciosIds) && payload.serviciosIds.length) {
              const rows = await this.prisma.servicio.findMany({ where: { id: { in: payload.serviciosIds } }, select: { nombre: true, precio: true } });
              servicios = rows.map((r) => r.nombre);
              precioEstimado = rows.reduce((acc, r) => acc + Number(r.precio), 0);
            } else if (Array.isArray(payload.serviciosBarberoIds) && payload.serviciosBarberoIds.length) {
              const rows = await this.prisma.servicioBarbero.findMany({ where: { id: { in: payload.serviciosBarberoIds } }, select: { nombrePersonalizado: true, precio: true } });
              servicios = rows.map((r) => r.nombrePersonalizado);
              precioEstimado = rows.reduce((acc, r) => acc + Number(r.precio), 0);
            }
            if (payload.barberoId) {
              const b = await this.prisma.usuario.findUnique({ where: { id: payload.barberoId }, select: { id: true, nombreCompleto: true } });
              if (b) barberoNuevo = { id: b.id, nombre: b.nombreCompleto };
            }
          } else if (p.reservaId) {
            const participantes = await this.prisma.participanteServicio.findMany({
              where: { participante: { reservaId: p.reservaId } },
              select: { servicio: { select: { nombre: true } }, servicioBarbero: { select: { nombrePersonalizado: true } } },
            });
            servicios = participantes
              .map((ps) => ps.servicio?.nombre ?? ps.servicioBarbero?.nombrePersonalizado)
              .filter((n): n is string => !!n);
            precioEstimado = p.reserva ? Number(p.reserva.totalPagar) : null;
          }
        }

        return {
          id: p.id,
          reservaId: p.reservaId,
          tipo: p.tipo,
          estado: p.estado,
          motivo: excepcional ? (p.nota || 'Solicitud de horario excepcional') : (MOTIVO_PROPUESTA[p.tipo] ?? 'Cambio de horario propuesto por el cliente'),
          fechaPropuesta: fechaCalendarioISO(p.fechaCita),
          horaInicioPropuesta: horaRelojHHMM(p.horaInicio),
          horaFinPropuesta: horaRelojHHMM(p.horaFin),
          expiraAt: p.expiraAt ? p.expiraAt.toISOString() : null,
          expirada,
          creadoAt: p.creadoAt ? p.creadoAt.toISOString() : null,
          excepcional,
          esNueva: !p.reservaId,
          nota: p.nota,
          duracionMinutos,
          servicios,
          precioEstimado,
          solicitante: {
            id: p.creador.id,
            nombre: p.creador.nombreCompleto,
          },
          reserva: p.reserva
            ? {
                id: p.reserva.id,
                estado: p.reserva.estado,
                fechaActual: fechaCalendarioISO(p.reserva.fechaCita),
                horaInicioActual: horaRelojHHMM(p.reserva.horaInicio),
                horaFinActual: horaRelojHHMM(p.reserva.horaFin),
                cliente: p.reserva.cliente
                  ? {
                      id: p.reserva.cliente.id,
                      nombre: p.reserva.cliente.nombreCompleto,
                      correo: p.reserva.cliente.correo,
                      telefono: p.reserva.cliente.telefono,
                    }
                  : null,
                barbero: p.reserva.barbero
                  ? {
                      id: p.reserva.barbero.id,
                      nombre: p.reserva.barbero.nombreCompleto,
                    }
                  : null,
              }
            : {
                id: null,
                estado: 'NUEVA',
                fechaActual: null,
                horaInicioActual: null,
                horaFinActual: null,
                cliente: {
                  id: p.creador.id,
                  nombre: p.creador.nombreCompleto,
                  correo: p.creador.correo,
                  telefono: p.creador.telefono,
                },
                barbero: barberoNuevo,
              },
        };
      }),
    );

    return filas;
  }

  /**
   * E2-02 §5.2 · ÚNICO punto de escritura de `reservas.estado`.
   *
   * Toda transición —la del cliente, la de la sede y la del sistema— pasa por
   * aquí: la máquina comprueba que el grafo la permite para ese actor (409
   * `ESTADO_INVALIDO` si no) y el hook `onEnter` aplica los efectos que §5.2
   * asocia al estado nuevo. El `data` extra va en la MISMA escritura, para que
   * estado y motivo no puedan quedar desacoplados.
   *
   * El endpoint genérico `PATCH :id/estado` se eliminó en E2-02: los flujos de
   * E3-03 a E3-08 son los únicos caminos, cada uno con sus condiciones (ventana
   * de 30 minutos, motivo obligatorio, bandera D17, revalidación del hueco).
   */

  /**
   * V3 · Reasignar el barbero de una reserva viva.
   *
   * Era la limitación funcional de la agenda: una cita «Sin Asignar» solo se
   * podía resolver cancelándola y volviéndola a crear. Moverla de barbero es una
   * escritura de AGENDA, así que va bajo el mismo lock de sede que crear, aceptar
   * o reprogramar.
   *
   * Dentro de la transacción se comprueba que el destino esté libre: dos citas
   * del mismo barbero en el mismo rango no caben en la agenda aunque las horas y
   * los estados sean válidos por separado. Se miran las reservas que OCUPAN
   * agenda (§5.3) y los bloqueos de la sede —propios del barbero o de toda la
   * sede—, porque la sede puede haber cerrado esa franja después de agendar.
   *
   * La ruta no lleva `:shopId` (`PATCH /reservas/:id/asignar-barbero`), así que
   * `RolesGuard` solo filtra el rol: la pertenencia la exige
   * `exigirDecisionDeSede` contra la sede de LA RESERVA, y un ADMIN_BARBERIA de
   * otra sede recibe 403.
   *
   * Es idempotente: si el destino ya es el barbero actual se devuelve la reserva
   * sin escribir ni volver a notificar.
   */
  async asignarBarbero(
    reservaId: string,
    dto: AsignarBarberoDto,
    user: UsuarioAutenticado,
  ) {
    const reserva = await this.prisma.reserva.findUnique({
      where: { id: reservaId },
      select: {
        id: true,
        barberiaId: true,
        barberoId: true,
        estado: true,
        fechaCita: true,
        horaInicio: true,
        horaFin: true,
        barberia: { select: { nombre: true } },
      },
    });

    if (!reserva) {
      throw new NotFoundException('Reserva no encontrada');
    }

    this.exigirDecisionDeSede(user, reserva.barberiaId);

    // El destino tiene que ser BARBERO (o ADMIN_BARBERIA que también atiende) de
    // la MISMA sede. Un `barberoId` de otra sede o de un CLIENTE no existe como
    // destino válido, y la respuesta lo dice sin revelar datos de otras sedes.
    const destino = await this.prisma.usuarioRol.findFirst({
      where: {
        usuarioId: dto.barberoId,
        barberiaId: reserva.barberiaId,
        rol: { nombre: { in: [ROL_BARBERO, ROL_ADMIN_BARBERIA] } },
      },
      select: {
        rol: { select: { nombre: true } },
        usuario: { select: { nombreCompleto: true, estadoCuenta: true } },
      },
    });

    if (!destino) {
      throw reglaDeNegocio(
        'BARBERO_NO_PERTENECE_A_SEDE',
        'El barbero indicado no presta servicio en la sede de esta reserva.',
        { reservaId: reserva.id },
      );
    }

    if (destino.usuario?.estadoCuenta && destino.usuario.estadoCuenta !== 'ACTIVO') {
      throw reglaDeNegocio(
        'BARBERO_INACTIVO',
        `La cuenta de ${destino.usuario.nombreCompleto} no está activa: no se le puede asignar una cita.`,
        { reservaId: reserva.id },
      );
    }

    if (reserva.barberoId === dto.barberoId) {
      return {
        id: reserva.id,
        barberoId: reserva.barberoId,
        estado: reserva.estado,
        barbero: { id: dto.barberoId, nombre: destino.usuario?.nombreCompleto ?? '' },
        reasignada: false,
      };
    }

    const resultado = await withSerializableTransaction(this.prisma, async (tx) => {
      await this.bloquearSedeParaEscritura(tx, reserva.barberiaId);

      const actual = await tx.reserva.findFirst({
        where: { id: reservaId, barberiaId: reserva.barberiaId },
        select: {
          id: true,
          estado: true,
          barberoId: true,
          fechaCita: true,
          horaInicio: true,
          horaFin: true,
        },
      });

      if (!actual) {
        throw new NotFoundException('Reserva no encontrada');
      }

      // Se revalida DENTRO del lock: el estado pudo cambiar entre la lectura de
      // arriba y la transacción.
      if (!ESTADOS_ASIGNABLES.includes(actual.estado)) {
        throw errorDeConflicto(
          'ESTADO_INVALIDO',
          `No se puede reasignar el barbero de una reserva en estado ${actual.estado}.`,
        );
      }

      if (actual.barberoId === dto.barberoId) {
        return {
          id: actual.id,
          barberoId: actual.barberoId,
          estado: actual.estado,
          barbero: { id: dto.barberoId, nombre: destino.usuario?.nombreCompleto ?? '' },
          reasignada: false,
        };
      }

      await this.exigirBarberoLibre(tx, reserva.barberiaId, dto.barberoId, actual);

      const guardada = await tx.reserva.update({
        where: { id: actual.id },
        data: { barberoId: dto.barberoId },
        select: {
          id: true,
          barberoId: true,
          estado: true,
          barbero: { select: { id: true, nombreCompleto: true } },
        },
      });

      await this.auditoriaService.registrarEvento(
        {
          usuarioId: user.id,
          accion: 'RESERVA_BARBERO_ASIGNADO',
          entidad: 'Reserva',
          entidadId: actual.id,
          contexto: {
            barberiaId: reserva.barberiaId,
            barberoAnterior: actual.barberoId,
            barberoNuevo: dto.barberoId,
            estado: actual.estado,
          },
        },
        tx,
      );

      return {
        id: guardada.id,
        barberoId: guardada.barberoId,
        estado: guardada.estado,
        barbero: guardada.barbero
          ? { id: guardada.barbero.id, nombre: guardada.barbero.nombreCompleto }
          : null,
        reasignada: true,
      };
    });

    // El cliente NO recibe aviso: su cita no cambió de hora ni de estado. Quien
    // necesita enterarse es el barbero que acaba de recibir el turno.
    if (resultado.reasignada && this.notificacionService) {
      this.notificacionService
        .enviarNotificacion({
          usuarioId: dto.barberoId,
          tipo: 'RESERVA_ASIGNADA',
          contenido: `Se te asignó una cita el ${this.fechaISO(reserva.fechaCita)} a las ${this.horaHHMM(reserva.horaInicio)} en ${reserva.barberia.nombre}.`,
        })
        .catch((err) =>
          this.logger.warn(`No se pudo notificar al barbero asignado: ${err.message}`),
        );
    }

    return resultado;
  }

  /**
   * V3 · la reasignación la decide la SEDE de la reserva (mismo criterio que
   * aceptar, rechazar o reprogramar). `RolesGuard` no puede verlo porque la ruta
   * no lleva `:shopId`, así que la comprobación vive aquí.
   */
  private exigirDecisionDeSede(user: UsuarioAutenticado, barberiaId: string): void {
    if (esAdministradorGlobal(user)) {
      return;
    }

    const esStaff = user.rolesDetallados?.some(
      (rol) =>
        rol.barberiaId === barberiaId &&
        (rol.nombre === ROL_ADMIN_BARBERIA || rol.nombre === ROL_ADMINISTRADOR),
    );

    if (!esStaff) {
      throw errorDePermiso(
        'RESERVA_AJENA',
        'La asignación de barbero la decide la sede de la reserva: tu cuenta no administra esa barbería.',
      );
    }
  }

  /**
   * V3 · el destino tiene que estar libre en ESE rango. Mira lo que ocupa agenda
   * (§5.3) y los bloqueos no liberados, propios del barbero o de toda la sede.
   */
  private async exigirBarberoLibre(
    tx: Prisma.TransactionClient,
    barberiaId: string,
    barberoId: string,
    bloque: { id: string; fechaCita: Date; horaInicio: Date; horaFin: Date },
  ): Promise<void> {
    const choque = await tx.reserva.findFirst({
      where: {
        barberiaId,
        barberoId,
        id: { not: bloque.id },
        fechaCita: bloque.fechaCita,
        estado: {
          in: [ESTADOS.PENDIENTE, ESTADOS.CONFIRMADA, ESTADOS.PROPUESTA_PENDIENTE],
        },
        horaInicio: { lt: bloque.horaFin },
        horaFin: { gt: bloque.horaInicio },
      },
      select: { id: true, horaInicio: true, horaFin: true },
    });

    if (choque) {
      throw errorDeConflicto(
        'BARBERO_OCUPADO',
        `El barbero ya tiene una cita de ${this.horaHHMM(choque.horaInicio)} a ${this.horaHHMM(choque.horaFin)} ese día.`,
        { reservaEnConflicto: choque.id },
      );
    }

    const bloqueo = await tx.bloqueosAgenda.findFirst({
      where: {
        barberiaId,
        fecha: bloque.fechaCita,
        liberadoAt: null,
        OR: [{ barberoId }, { barberoId: null }],
        horaInicio: { lt: bloque.horaFin },
        horaFin: { gt: bloque.horaInicio },
      },
      select: { id: true, horaInicio: true, horaFin: true },
    });

    if (bloqueo) {
      throw errorDeConflicto(
        'BARBERO_BLOQUEADO',
        `La sede tiene bloqueada la franja de ${this.horaHHMM(bloqueo.horaInicio)} a ${this.horaHHMM(bloqueo.horaFin)} para ese barbero.`,
        { bloqueoId: bloqueo.id },
      );
    }
  }

  /**
   * Fase 7 · publica un hecho de la reserva en el bus con los datos de contacto
   * ya resueltos (nombre, correo y teléfono del cliente; nombre de la sede).
   *
   * Se llama SIEMPRE fuera de la transacción: un evento emitido dentro podría
   * avisar de algo que el rollback deshizo. La lectura es de solo lectura y
   * cualquier fallo se registra y se traga —una notificación no puede hacer
   * fallar una reserva ya guardada—.
   */
  /**
   * Fase 3 · publica el evento de una reserva creada dentro de una transacción
   * ajena, una vez que el orquestador confirma la suya. Las altas normales no lo
   * necesitan: `crearReserva` publica el suyo tras el commit.
   */
  async publicarEventoReserva(
    tipo: TipoEventoReserva,
    reservaId: string,
  ): Promise<void> {
    return this.emitirEventoReserva(tipo, reservaId);
  }

  private async emitirEventoReserva(
    tipo: TipoEventoReserva,
    reservaId: string,
  ): Promise<void> {
    if (!this.eventEmitter) return;

    try {
      const reserva = await this.prisma.reserva.findUnique({
        where: { id: reservaId },
        select: {
          id: true,
          barberiaId: true,
          clienteId: true,
          estado: true,
          fechaCita: true,
          horaInicio: true,
          cliente: {
            select: { nombreCompleto: true, correo: true, telefono: true },
          },
          barberia: { select: { nombre: true, telefono: true } },
        },
      });

      // F7 / T-72 · sin cliente (cuenta eliminada) no hay evento que publicar.
      if (!reserva || !reserva.cliente || !reserva.clienteId) return;

      const evento: EventoReserva = {
        tipo,
        reservaId: reserva.id,
        barberiaId: reserva.barberiaId,
        clienteId: reserva.clienteId,
        nombreCliente: reserva.cliente.nombreCompleto,
        correoCliente: reserva.cliente.correo,
        telefonoCliente: reserva.cliente.telefono ?? '',
        nombreBarberia: reserva.barberia.nombre,
        telefonoBarberia: reserva.barberia.telefono,
        // Etiquetas locales de la sede (E2-04), nunca instantes reinterpretados
        // con la zona del servidor.
        fechaCita: this.fechaISO(reserva.fechaCita),
        horaInicio: this.horaHHMM(reserva.horaInicio),
        estado: reserva.estado,
      };

      // `emit` y no `emitAsync`: el listener captura sus propios errores, así que
      // la petición no espera a un proveedor externo para responder.
      this.eventEmitter.emit(tipo, evento);
    } catch (error) {
      this.logger.warn(
        `No se pudo publicar ${tipo} de la reserva ${reservaId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async cambiarEstado(
    tx: Prisma.TransactionClient,
    reserva: { id: string; estado: string },
    hacia: EstadoReserva,
    actor: ActorTransicion,
    datos: Prisma.ReservaUncheckedUpdateInput = {},
  ) {
    ReservaStateMachine.assertTransition(reserva.estado as EstadoReserva, hacia, actor);

    const actualizada = await tx.reserva.update({
      where: { id: reserva.id },
      data: { ...datos, estado: hacia },
    });

    await ReservaStateMachine.onEnter(hacia, {
      reservaId: reserva.id,
      ejecutores: this.ejecutoresDeEfectos(),
    });

    return actualizada;
  }

  /**
   * Bloqueo pesimista de la SEDE: el `FOR UPDATE` que serializa todo lo que
   * toca su agenda (crear, aceptar, rechazar, cancelar, reprogramar...).
   *
   * H58 (2026-10-12): la tabla va CALIFICADA con su esquema
   * (`"public"."barberias"`). Antes el nombre iba entre comillas pero sin
   * esquema, y eso lo resuelve Postgres contra el `search_path` de la sesión: con
   * el pooler de Neon reutilizando sesiones, una sesión ajena que hubiera movido
   * su `search_path` hacía fallar esta consulta con `42P01` y el endpoint
   * respondía 500. Calificada, la consulta ya no depende de la sesión.
   */
  private async bloquearSedeParaEscritura(
    tx: Prisma.TransactionClient,
    barberiaId: string,
  ): Promise<void> {
    await tx.$queryRaw`SELECT id FROM ${Prisma.raw(
      tablaCalificada('barberias'),
    )} WHERE id = ${barberiaId}::uuid FOR UPDATE`;
  }

  /**
   * V3 · lock de la fila del BARBERO durante el alta.
   *
   * `bloquearSedeParaEscritura` serializa las escrituras de una sede, pero un
   * barbero puede tener rol en varias: dos altas simultáneas en sedes distintas
   * no comparten fila y el aislamiento SERIALIZABLE no lo detecta, porque cada
   * transacción lee su propio conjunto de reservas. La fila de `usuarios` es el
   * único punto que ambas comparten, y tomarla antes de leer las reservas del
   * barbero es lo que convierte la comprobación en una decisión serializada.
   *
   * Se califica el esquema con `tablaCalificada` (H58): el nombre suelto depende
   * del `search_path` de la sesión cuando hay un pooler por delante.
   */
  /**
   * F3-03 · un turno de mostrador siempre cae en la columna de un barbero.
   *
   * Tres condiciones, en este orden: viene el id, la asignación es de ESTA sede
   * y está ACTIVA, y la cuenta no está suspendida. Un usuario con rol BARBERO
   * solo en otra sede, o un ADMIN_BARBERIA sin rol de barbero, no sirven: la
   * agenda lo dejaría en una columna que no le corresponde.
   */
  private async exigirBarberoDeSedeParaWalkIn(
    tx: Prisma.TransactionClient,
    barberiaId: string,
    barberoId?: string,
  ): Promise<void> {
    if (!barberoId) {
      throw reglaDeNegocio(
        'BARBERO_REQUERIDO',
        'Un turno walk-in necesita un barbero asignado.',
      );
    }

    const asignacion = await tx.usuarioRol.findFirst({
      where: {
        usuarioId: barberoId,
        barberiaId,
        estado: 'ACTIVO',
        rol: { nombre: ROL_BARBERO },
      },
      select: { usuario: { select: { estadoCuenta: true } } },
    });

    if (!asignacion) {
      throw reglaDeNegocio(
        'BARBERO_NO_PERTENECE_A_SEDE',
        'El barbero elegido no tiene el rol BARBERO activo en esta sede.',
      );
    }

    if (asignacion.usuario?.estadoCuenta && asignacion.usuario.estadoCuenta !== 'ACTIVO') {
      throw reglaDeNegocio(
        'BARBERO_INACTIVO',
        'La cuenta del barbero elegido no está activa.',
      );
    }
  }

  private async bloquearBarberoParaEscritura(
    tx: Prisma.TransactionClient,
    barberoId: string,
  ): Promise<void> {
    await tx.$queryRaw`SELECT id FROM ${Prisma.raw(
      tablaCalificada('usuarios'),
    )} WHERE id = ${barberoId}::uuid FOR UPDATE`;
  }

  /**
   * V3 · el barbero no puede estar en dos citas a la vez, ni en dos sedes.
   *
   * Ocupa `[horaInicio, horaFin + margen)` por reserva, la misma cuenta que usa
   * el motor de disponibilidad (D42/§5.4): el margen de la sede se aplica al
   * BLOQUE y va después de los servicios. Solo cuentan PENDIENTE y CONFIRMADA,
   * que son los estados desde los que una reserva ocupa agenda (§5.3).
   *
   * La consulta NO filtra por sede a propósito: es justo el caso que la
   * disponibilidad de una sola sede no puede ver. El id de la otra sede no viaja
   * en el mensaje, que es todo lo que el cliente necesita saber.
   */
  private async exigirBarberoSinSolape(
    tx: Prisma.TransactionClient,
    barberoId: string,
    fecha: Date,
    inicio: Date,
    finServicios: Date,
    margenNuevoMin: number,
  ): Promise<void> {
    const reservas = await tx.reserva.findMany({
      where: {
        barberoId,
        fechaCita: fecha,
        estado: { in: [ESTADOS.PENDIENTE, ESTADOS.CONFIRMADA] },
      },
      select: {
        id: true,
        horaInicio: true,
        horaFin: true,
        margenGrupalHistorico: true,
      },
    });

    const nuevoInicio = this.minutosDeReloj(inicio);
    const nuevoFin = this.minutosDeReloj(finServicios) + margenNuevoMin;

    const solapada = reservas.find((reserva) => {
      const inicioExistente = this.minutosDeReloj(reserva.horaInicio);
      const finExistente =
        this.minutosDeReloj(reserva.horaFin) + (reserva.margenGrupalHistorico ?? 0);

      return nuevoInicio < finExistente && inicioExistente < nuevoFin;
    });

    if (solapada) {
      throw errorDeConflicto(
        'CONFLICTO_HORARIO',
        'El barbero ya tiene otra cita que se solapa con ese horario.',
      );
    }
  }

  /**
   * Minutos desde medianoche de una hora de reloj.
   *
   * Las dos fuentes de horas del proyecto son `DATE`/`TIME` sin zona: `TIME`
   * llega de Prisma como `1970-01-01THH:mm:00.000Z` y `parseTime` construye el
   * mismo instante con `setUTCHours`, así que `getUTC*` devuelve la hora escrita
   * en ambos casos (el mismo criterio que usa `aceptarReserva`).
   */
  private minutosDeReloj(hora: Date): number {
    return hora.getUTCHours() * 60 + hora.getUTCMinutes();
  }

  /**
   * E2-02 §5.2 · efectos POSTERIORES a la transacción del hook `onEnter`.
   * Existen aparte porque BullMQ no participa de la transacción de Postgres: si
   * se cancelara el job dentro, un rollback dejaría la reserva sin temporizador.
   */
  private async aplicarEfectosPostCommit(
    reservaId: string,
    hacia: EstadoReserva,
  ): Promise<void> {
    await ReservaStateMachine.despuesDeConfirmar(hacia, {
      reservaId,
      ejecutores: this.ejecutoresDeEfectos(),
    });
  }

  /**
   * E4-02/8 · D22 · Carril B: avisa de que `[horaInicio, horaFin]` de esa fecha
   * quedó libre en la sede, para que el matcher busque en la lista de espera.
   *
   * Se llama SIEMPRE después del commit y nunca dentro de la transacción: si
   * apareciera un job de un hueco que el rollback devolvió a ocupado, el matcher
   * avisaría de una oportunidad que no existe. El encolado es best-effort con
   * techo de tiempo (`encolarConLimite`, H62): una cola caída no puede convertir
   * una cancelación ya confirmada en un 500.
   */
  private async avisarHuecoLiberado(
    barberiaId: string,
    bloque: { fechaCita: Date; horaInicio: Date; horaFin: Date },
    reservaId: string,
  ): Promise<void> {
    if (!this.listaEsperaQueue) return;

    const tz = await this.zonaDeSede(barberiaId);
    const fecha = this.fechaISO(bloque.fechaCita);

    const payload: HuecoLiberadoJobPayload = {
      barberiaId,
      fecha,
      // `fecha_cita` y `hora_*` son etiquetas: el instante real se compone con
      // la zona de la SEDE (E2-04/H36), no con la del servidor.
      inicio: this.tiempo.aInstante(fecha, this.horaHHMM(bloque.horaInicio), tz).toISOString(),
      fin: this.tiempo.aInstante(fecha, this.horaHHMM(bloque.horaFin), tz).toISOString(),
      reservaId,
    };

    const encolado = await encolarConLimite(() =>
      this.listaEsperaQueue!.add(JOBS.HUECO_LIBERADO, payload, {
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
      }),
    );

    if (!encolado.ok) {
      this.logger.warn(
        `No se pudo avisar del hueco liberado de ${fecha} en ${barberiaId}: ${encolado.motivo}`,
      );
      return;
    }

    this.logger.log(
      `Hueco liberado encolado para ${barberiaId} el ${fecha} (${payload.inicio} → ${payload.fin}).`,
    );
  }

  /** Implementación de los efectos declarados por la máquina (E2-02). */
  private ejecutoresDeEfectos(): EjecutoresDeEfectos {
    return {
      limpiarInformacionAdicional: async (reservaId: string) => {
        // H32: la columna `informacion_adicional` no existe todavía — llega con
        // la reserva grupal/información adicional (E4-01/E4-05). El hueco queda
        // cableado para que ese día haya UN solo sitio que lo decida.
        this.logger.log(
          `Efecto de entrada: la reserva ${reservaId} no tiene información adicional que borrar (H32).`,
        );
      },
      cancelarJobs: async (reservaId: string) => {
        await this.cancelarJobExpiracion(reservaId);
      },
    };
  }
}
