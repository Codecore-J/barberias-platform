import { Injectable, ForbiddenException, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { TipoExcepcionHorario } from '../../horario/application/dto/create-excepcion-horario.dto.js';
import { esAdministradorGlobalPorId, perteneceABarberia } from '../../iam/domain/roles.js';
import { ESTADOS } from '../../shared/domain/estados.js';
import { exigirSedeActiva } from '../../shared/domain/sede.js';
import {
  TiempoService,
  ZONA_POR_DEFECTO,
  fechaCalendarioISO,
  horaRelojHHMM,
} from '../../shared/time/tiempo.service.js';
import {
  PASO_DISPONIBILIDAD_MINUTOS,
  elegirAlternativas,
  proyectarIniciosEncadenados,
  proyectarTramosLibres,
  type Intervalo,
} from '../domain/huecos.js';
import { capacidadDeGrupoExcedida } from '../../reserva/domain/reserva-grupal.js';

export type { Intervalo };

export interface SolicitudDisponibilidad {
  barberiaId: string;
  /**
   * E2-04: acepta la etiqueta `YYYY-MM-DD` (preferida) o un `Date` de calendario;
   * si falta, se usa "hoy" en la zona de la sede.
   */
  fecha?: Date | string;
  duracionTotal: number; // en minutos
  /**
   * Minutos reservados al final del bloque (solo al final de todo el bloque).
   * Si no se indica, la puerta de solicitante usa el margen configurado de la
   * sede (`margen_grupal_minutos`, 10 por defecto), que es el mismo que exige
   * el alta de la reserva. Así la rejilla no ofrece un último hueco que el
   * alta rechazaría por cruzarse con el cierre.
   */
  margenRequerido?: number;
  /**
   * V3 fase 5 · barbero cuya agenda se consulta.
   *
   * Con `barberoId`, la jornada del día es la INTERSECCIÓN entre el horario de
   * la sede y el del barbero, y su descanso se resta de los huecos. Si el
   * barbero no tiene ninguna fila en la sede, se hereda el horario de la sede
   * (retrocompatible con los barberos que nunca configuraron el suyo).
   *
   * Sin `barberoId` el cálculo es el de siempre: la sede entera.
   */
  barberoId?: string;
  /**
   * E3-04: reserva que NO debe contar como ocupación.
   *
   * Aceptar una solicitud revalida su propio hueco bajo el lock de la sede, y
   * esa reserva sigue en `PENDIENTE` mientras se revalida: sin excluirla se
   * bloquearía a sí misma y un aceptar legítimo daría siempre 409.
   */
  excluirReservaId?: string;
  /** Plan «hora exacta»: margen de preparación explícito (si no, barbero → sede → 5). */
  margenPreparacion?: number;
  /** Plan «hora exacta»: genera inicios reales encadenados en vez de la rejilla fija. */
  encadenado?: boolean;
}

/** E4-02 · solicitud de alternativas para UN día. */
export interface SolicitudDeAlternativas
  extends Omit<SolicitudDisponibilidad, 'margenRequerido' | 'duracionTotal'> {
  /** Servicios + margen: el bloque completo que tiene que caber. */
  duracionRequeridaMinutos: number;
  /** Hora pedida, para ordenar las alternativas por cercanía. */
  horaObjetivo?: string;
  /** Máximo de alternativas a devolver (5 por defecto). */
  maximo?: number;
}

/** E4-02 · una alternativa ya en etiquetas de la sede (lo que ve el cliente). */
export interface AlternativaEtiquetada {
  fecha: string;
  horaInicio: string;
  horaFin: string;
}

/** Motivo por el que un tramo no se ofrece en la hora exacta. */
export type MotivoBloqueo = 'COLA' | 'RESERVA' | 'BLOQUEO' | 'DESCANSO';

export interface BloqueoDetallado {
  inicio: Date;
  fin: Date;
  motivo: MotivoBloqueo;
}

export interface DisponibilidadDetallada {
  slots: Intervalo[];
  bloqueados: BloqueoDetallado[];
}

@Injectable()
export class DisponibilidadService {
  private readonly logger = new Logger(DisponibilidadService.name);

  constructor(
    private readonly prisma: PrismaService,
    // E2-04: el reloj/zona es inyectable; el fallback permite construir el
    // servicio en pruebas unitarias que no montan el módulo compartido.
    @Optional() private readonly tiempo: TiempoService = new TiempoService(),
  ) {}

  /**
   * E2-04: la zona horaria de la sede sale de `barberias.zona_horaria`. El
   * `DEFAULT` de la columna ya trae la del catálogo; el fallback aquí cubre una
   * fila creada antes de la migración o un mock de prueba.
   */
  private async zonaDeSede(db: any, barberiaId: string): Promise<string> {
    const barberia = await db.barberia.findUnique({
      where: { id: barberiaId },
      select: { zonaHoraria: true },
    });
    return barberia?.zonaHoraria || ZONA_POR_DEFECTO;
  }

  /** Respuesta de un día en el que el barbero no trabaja: sin jornada ni huecos. */
  private diaSinJornada(tz: string, fechaIso: string, fechaEtiqueta: Date) {
    return {
      tz,
      fechaIso,
      fechaEtiqueta,
      jornada: null as Intervalo | null,
      ocupados: [] as Intervalo[],
      fijos: [] as Intervalo[],
      ocupadosDetallados: [] as BloqueoDetallado[],
    };
  }

  /**
   * Compone el instante real de una etiqueta de calendario (`fecha`) más una
   * etiqueta horaria (`TIME`) en la zona de la sede. Es la sustitución directa
   * del viejo `mergeDateAndTime`, que usaba `setHours` del servidor.
   */
  private instanteDeEtiqueta(fechaIso: string, hora: Date, tz: string): Date {
    return this.tiempo.aInstante(fechaIso, horaRelojHHMM(hora), tz);
  }

  /**
   * E1-06 · parte 3: la disponibilidad es lectura de agenda de UNA sede.
   *
   * El guard y el decorador comprueban el ROL, pero el `CLIENTE` es GLOBAL con
   * `barberia_id` nulo, así que `alcanceCumple` lo admitía contra cualquier sede:
   * con solo la cabecera `x-barberia-id` un cliente autenticado leía los horarios
   * de una barbería ajena. Aquí se exige la PERTENENCIA real.
   *
   * El ADMINISTRADOR global se acepta aparte: es transversal por diseño (D05).
   */
  async calcularDisponibilidadDeSolicitante(
    solicitud: SolicitudDisponibilidad,
    solicitanteId: string,
    txClient?: any,
  ): Promise<Intervalo[]> {
    const db = txClient ?? this.prisma;

    await this.exigirPertenencia(db, solicitud.barberiaId, solicitanteId);
    // P-SD-4: la sede suspendida no expone agenda. La comprobación va DESPUÉS
    // de la pertenencia a propósito: un cliente de otra sede sigue recibiendo
    // 403 y no puede usar el 422 para sondear el estado de una sede ajena.
    await exigirSedeActiva(db, solicitud.barberiaId);

    let margen = solicitud.margenRequerido;
    if (margen === undefined) {
      const config = await db.configuracionBarberia?.findUnique({
        where: { barberiaId: solicitud.barberiaId },
        select: { margenGrupalMinutos: true },
      });
      margen = config?.margenGrupalMinutos ?? 10;
    }

    return this.calcularDisponibilidad({ ...solicitud, margenRequerido: margen }, txClient);
  }

  /**
   * Plan «hora exacta» · mismas reglas que `calcularDisponibilidadDeSolicitante`
   * más los tramos ocupados con su motivo, para que el cliente entienda por qué
   * una hora no aparece (cola, cita, bloqueo o descanso).
   *
   * La cola ya ocupa agenda: sus reservas `COLA` entran en `ocupados` con su
   * hora estimada y su margen, así que la proyección no ofrece ninguna hora que
   * choque con ellas. Una cita en cola terminada ya no bloquea.
   */
  async disponibilidadDetalladaDeSolicitante(
    solicitud: SolicitudDisponibilidad,
    solicitanteId: string,
  ): Promise<DisponibilidadDetallada> {
    await this.exigirPertenencia(this.prisma, solicitud.barberiaId, solicitanteId);
    await exigirSedeActiva(this.prisma, solicitud.barberiaId);

    let margen = solicitud.margenRequerido;
    if (margen === undefined) {
      const config = await this.prisma.configuracionBarberia?.findUnique({
        where: { barberiaId: solicitud.barberiaId },
        select: { margenGrupalMinutos: true },
      });
      margen = config?.margenGrupalMinutos ?? 10;
    }

    const datos = await this.datosDelDia(
      this.prisma,
      solicitud.barberiaId,
      solicitud.fecha,
      solicitud.excluirReservaId,
      solicitud.barberoId,
    );
    if (!datos.jornada) {
      return { slots: [], bloqueados: [] };
    }

    const inicioJornada = datos.jornada.inicio;
    const finJornada = datos.jornada.fin;
    const finEfectivo = new Date(finJornada.getTime() - margen * 60000);
    let slots: Intervalo[] = [];
    if (inicioJornada.getTime() < finEfectivo.getTime()) {
      const margenPreparacion = await this.margenPreparacionDe(
        this.prisma,
        solicitud.barberiaId,
        solicitud.barberoId,
        solicitud.margenPreparacion,
      );
      slots = proyectarIniciosEncadenados(
        { inicio: inicioJornada, fin: finEfectivo },
        datos.ocupados,
        solicitud.duracionTotal,
        margenPreparacion,
        this.tiempo.ahora(),
      );
    }

    const bloqueados = this.agruparBloqueos(
      (datos.ocupadosDetallados ?? []).filter(
        (bloqueo) =>
          bloqueo.fin.getTime() > inicioJornada.getTime() &&
          bloqueo.inicio.getTime() < finJornada.getTime(),
      ),
      inicioJornada,
      finJornada,
    );

    return { slots, bloqueados };
  }

  /** Une tramos contiguos del mismo motivo para no repetir la misma explicación. */
  private agruparBloqueos(
    bloqueados: BloqueoDetallado[],
    inicioJornada: Date,
    finJornada: Date,
  ): BloqueoDetallado[] {
    const ordenados = [...bloqueados].sort(
      (a, b) => a.inicio.getTime() - b.inicio.getTime(),
    );
    const agrupados: BloqueoDetallado[] = [];
    for (const item of ordenados) {
      const inicio = new Date(Math.max(item.inicio.getTime(), inicioJornada.getTime()));
      const fin = new Date(Math.min(item.fin.getTime(), finJornada.getTime()));
      if (fin.getTime() <= inicio.getTime()) continue;
      const ultimo = agrupados[agrupados.length - 1];
      if (
        ultimo &&
        ultimo.motivo === item.motivo &&
        inicio.getTime() <= ultimo.fin.getTime()
      ) {
        if (fin.getTime() > ultimo.fin.getTime()) ultimo.fin = fin;
        continue;
      }
      agrupados.push({ inicio, fin, motivo: item.motivo });
    }
    return agrupados;
  }

  /** E4-02: misma pertenencia que `calcularDisponibilidadDeSolicitante`. */
  async buscarAlternativasDeSolicitante(
    solicitud: SolicitudDeAlternativas,
    solicitanteId: string,
  ): Promise<AlternativaEtiquetada[]> {
    await this.exigirPertenencia(this.prisma, solicitud.barberiaId, solicitanteId);
    await exigirSedeActiva(this.prisma, solicitud.barberiaId);
    return this.buscarAlternativas(solicitud);
  }

  private async exigirPertenencia(db: any, barberiaId: string, solicitanteId: string): Promise<void> {
    if (!(await esAdministradorGlobalPorId(db, solicitanteId))) {
      const pertenece = await perteneceABarberia(db, solicitanteId, barberiaId);
      if (!pertenece) {
        throw new ForbiddenException(
          'No perteneces a esta barbería: no puedes consultar su disponibilidad.',
        );
      }
    }
  }

  /**
   * E3-02 · datos del día que comparten la disponibilidad y las alternativas:
   * la jornada efectiva (horario base, sobrescrito por una excepción) y las
   * ocupaciones según §5.3 (D37): bloqueos y reservas `PENDIENTE`/`CONFIRMADA`.
   */
  private async datosDelDia(
    db: any,
    barberiaId: string,
    fecha?: Date | string,
    excluirReservaId?: string,
    barberoId?: string,
  ) {
    const tz = await this.zonaDeSede(db, barberiaId);

    // E2-04: la fecha es una ETIQUETA de calendario. Si llega como cadena se usa
    // tal cual; si llega como `Date` se toman sus partes UTC (como la guarda un
    // `DATE`); si no llega, se resuelve "hoy" en la zona de la SEDE.
    let fechaIso: string;
    if (typeof fecha === 'string' && fecha.length >= 10) {
      fechaIso = fecha.slice(0, 10);
    } else if (fecha instanceof Date) {
      fechaIso = fechaCalendarioISO(fecha);
    } else {
      fechaIso = this.tiempo.fechaLocal(this.tiempo.ahora(), tz);
    }
    const fechaEtiqueta = this.tiempo.fechaDeCalendario(fechaIso);

    // 1. Obtener horario base para el día de la semana
    const diaSemana = this.tiempo.diaSemana(fechaIso, tz);

    const horarioBase = await db.horario.findFirst({
      where: { barberiaId, diaSemana },
    });

    // 2. Obtener excepciones para ese día
    const excepcion = await db.excepcionHorario.findFirst({
      where: { barberiaId, fecha: fechaEtiqueta },
    });

    if (excepcion && excepcion.tipo === TipoExcepcionHorario.CERRADA) {
      return this.diaSinJornada(tz, fechaIso, fechaEtiqueta);
    }

    let inicioJornada = horarioBase ? this.instanteDeEtiqueta(fechaIso, horarioBase.horaInicio, tz) : null;
    let finJornada = horarioBase ? this.instanteDeEtiqueta(fechaIso, horarioBase.horaFin, tz) : null;

    if (excepcion && excepcion.tipo === TipoExcepcionHorario.HORARIO_ESPECIAL) {
      if (excepcion.horaInicio && excepcion.horaFin) {
        inicioJornada = this.instanteDeEtiqueta(fechaIso, excepcion.horaInicio, tz);
        finJornada = this.instanteDeEtiqueta(fechaIso, excepcion.horaFin, tz);
      }
    }

    if (!inicioJornada || !finJornada) {
      return this.diaSinJornada(tz, fechaIso, fechaEtiqueta);
    }

    // V3 fase 5 · el horario PROPIO del barbero manda dentro del de la sede.
    //
    // Precedencia (V3 · plantilla base), de más concreta a más general:
    //   1. la EXCEPCIÓN de ese barbero para esa fecha exacta —cerrado o jornada
    //      especial—: es la decisión más puntual y gana a todo lo demás;
    //   2. la semana declarada en `horarios_barbero` para ESA sede;
    //   3. la plantilla base semanal (`horarios_base_barbero`), que acompaña al
    //      barbero entre sedes cuando en esta no declaró nada.
    //
    // En las tres fuentes la jornada efectiva es el rango más restrictivo con el
    // de la sede: el barbero no puede abrir una sede cerrada. Un día libre
    // (`es_dia_libre`) borra la jornada entera del barbero, no la de la sede.
    //
    // Señal de compatibilidad: un barbero sin filas propias y SIN plantilla
    // hereda el horario de la sede. Así los barberos que nunca configuraron nada
    // no pierden su agenda, y la plantilla solo cambia el comportamiento de
    // quien la declaró (o la apagó) a propósito.
    let descansoBarbero: Intervalo | null = null;

    if (barberoId) {
      const excepcionBarbero = await db.excepcionHorarioBarbero.findFirst({
        where: { barberiaId, barberoId, fecha: fechaEtiqueta },
      });

      if (excepcionBarbero?.tipo === TipoExcepcionHorario.CERRADA) {
        return this.diaSinJornada(tz, fechaIso, fechaEtiqueta);
      }

      /** Rango propio del barbero ya resuelto; `null` = hereda el de la sede. */
      let rangoBarbero: Intervalo | null = null;

      if (
        excepcionBarbero?.tipo === TipoExcepcionHorario.HORARIO_ESPECIAL &&
        excepcionBarbero.horaInicio &&
        excepcionBarbero.horaFin
      ) {
        rangoBarbero = {
          inicio: this.instanteDeEtiqueta(fechaIso, excepcionBarbero.horaInicio, tz),
          fin: this.instanteDeEtiqueta(fechaIso, excepcionBarbero.horaFin, tz),
        };
      } else {
        const filasBarbero = await db.horarioBarbero.findMany({
          where: { barberiaId, barberoId },
        });

        if (filasBarbero.length > 0) {
          const dia = filasBarbero.find((fila: any) => fila.diaSemana === diaSemana);

          if (!dia || dia.esDiaLibre || !dia.horaInicio || !dia.horaFin) {
            return this.diaSinJornada(tz, fechaIso, fechaEtiqueta);
          }

          rangoBarbero = {
            inicio: this.instanteDeEtiqueta(fechaIso, dia.horaInicio, tz),
            fin: this.instanteDeEtiqueta(fechaIso, dia.horaFin, tz),
          };

          if (dia.horaInicioDescanso && dia.horaFinDescanso) {
            descansoBarbero = {
              inicio: this.instanteDeEtiqueta(fechaIso, dia.horaInicioDescanso, tz),
              fin: this.instanteDeEtiqueta(fechaIso, dia.horaFinDescanso, tz),
            };
          }
        } else {
          // La plantilla base usa horas de texto `"HH:mm"`, no `TIME`, así que se
          // compone con `aInstante` y no con `instanteDeEtiqueta`.
          //
          // `diaSemana` ya es ISO 1–7 (el de `TiempoService.diaSemana`), el mismo
          // que guarda la plantilla: no hay conversión que pueda desplazar el día.
          const plantilla = await db.horarioBaseBarbero.findUnique({
            where: { barberoId_diaSemana: { barberoId, diaSemana } },
          });

          // Un día APAGADO en la plantilla es una decisión explícita: el barbero
          // no trabaja ese día. La AUSENCIA de plantilla no lo es —la tabla está
          // vacía para casi todos— y por eso cae a la herencia de la sede.
          if (plantilla && !plantilla.activo) {
            return this.diaSinJornada(tz, fechaIso, fechaEtiqueta);
          }

          if (plantilla) {
            rangoBarbero = {
              inicio: this.tiempo.aInstante(fechaIso, plantilla.horaInicio, tz),
              fin: this.tiempo.aInstante(fechaIso, plantilla.horaFin, tz),
            };
          }
        }
      }

      if (rangoBarbero) {
        const inicioIntersectado = new Date(
          Math.max(inicioJornada.getTime(), rangoBarbero.inicio.getTime()),
        );
        const finIntersectado = new Date(
          Math.min(finJornada.getTime(), rangoBarbero.fin.getTime()),
        );

        if (inicioIntersectado.getTime() >= finIntersectado.getTime()) {
          return this.diaSinJornada(tz, fechaIso, fechaEtiqueta);
        }

        inicioJornada = inicioIntersectado;
        finJornada = finIntersectado;
      }
    }

    // 3. Obtener bloqueos de agenda
    // E2-07 · D29: un bloqueo LIBERADO ya no ocupa agenda. La fila se conserva
    // (para la auditoría), así que el filtro tiene que ser explícito.
    // Con `barberoId`, la agenda es la de ESE barbero: un bloqueo de otro
    // barbero no le ocupa, y uno de sede (barberoId nulo) los ocupa a todos.
    const bloqueos = await db.bloqueosAgenda.findMany({
      where: {
        barberiaId,
        fecha: fechaEtiqueta,
        liberadoAt: null,
        ...(barberoId ? { OR: [{ barberoId: null }, { barberoId }] } : {}),
      },
    });

    // 4. Obtener reservas confirmadas/pendientes
    // Considerar que ocupan desde horaInicio hasta horaFin + margenGrupalHistorico
    const reservas = await db.reserva.findMany({
      where: {
        barberiaId,
        fechaCita: fechaEtiqueta,
        // E2-02: los dos estados desde los que una reserva ocupa agenda hoy
        // (§5.3). El conjunto NO cambia aquí: sumar PROPUESTA_PENDIENTE es la
        // decisión de D37/E3-02, documentada como H41.
        estado: { in: [ESTADOS.PENDIENTE, ESTADOS.CONFIRMADA] },
        // La agenda de un barbero concreto no la ocupan las citas de otro:
        // sin este filtro, una cita de Luis bloqueaba los huecos de Rafael.
        ...(barberoId ? { barberoId } : {}),
        // E3-04: la reserva que se está revalidando sigue PENDIENTE mientras se
        // revalida su propio hueco; sin excluirla se bloquearía a sí misma.
        ...(excluirReservaId ? { id: { not: excluirReservaId } } : {}),
      },
    });

    // 5. Construir los rangos ocupados
    const ocupados: Intervalo[] = [];
    const ocupadosDetallados: BloqueoDetallado[] = [];
    // Bloqueos y descansos del barbero: ocupan agenda fija, sin ser reservas.
    // La cola también debe respetarlos para no prometer horas irreales.
    const fijos: Intervalo[] = [];

    for (const b of bloqueos) {
      const intervalo = {
        inicio: this.instanteDeEtiqueta(fechaIso, b.horaInicio, tz),
        fin: this.instanteDeEtiqueta(fechaIso, b.horaFin, tz),
      };
      ocupados.push(intervalo);
      fijos.push(intervalo);
      ocupadosDetallados.push({ ...intervalo, motivo: 'BLOQUEO' });
    }

    // El almuerzo/descanso del barbero ocupa agenda igual que una reserva: el
    // cliente no ve huecos dentro de él.
    if (descansoBarbero) {
      ocupados.push(descansoBarbero);
      fijos.push(descansoBarbero);
      ocupadosDetallados.push({ ...descansoBarbero, motivo: 'DESCANSO' });
    }

    for (const r of reservas) {
      // Una cita en cola ya terminada no ocupa agenda: la cola deja de contarla
      // y la hora exacta tampoco debe quedar bloqueada por ella.
      if ((r.modalidad ?? 'HORA_EXACTA') === 'COLA' && r.atencionTerminadaAt) continue;
      const inicioOcupado = this.instanteDeEtiqueta(fechaIso, r.horaInicio, tz);
      const finBase = this.instanteDeEtiqueta(fechaIso, r.horaFin, tz);
      const finOcupado = new Date(finBase.getTime() + (r.margenGrupalHistorico ?? 0) * 60000);
      ocupados.push({ inicio: inicioOcupado, fin: finOcupado });
      ocupadosDetallados.push({
        inicio: inicioOcupado,
        fin: finOcupado,
        motivo: (r.modalidad ?? 'HORA_EXACTA') === 'COLA' ? 'COLA' : 'RESERVA',
      });
    }

    return {
      tz,
      fechaIso,
      fechaEtiqueta,
      jornada: { inicio: inicioJornada, fin: finJornada } as Intervalo,
      ocupados,
      fijos,
      ocupadosDetallados,
    };
  }

  /**
   * Plan «cola y hora exacta» · límites reales del día para la cola: jornada
   * efectiva del barbero (ya intersectada con la sede), margen de cierre y
   * bloqueos/descansos fijos que la cola debe saltar. Devuelve `null` si el
   * barbero no trabaja ese día.
   */
  async restriccionesParaCola(
    db: any,
    barberiaId: string,
    fechaIso: string,
    barberoId: string,
    margenCierreMinutos = 10,
  ): Promise<{ inicioMs: number; finCierreMs: number; fijos: Intervalo[] } | null> {
    const datos = await this.datosDelDia(db, barberiaId, fechaIso, undefined, barberoId);
    if (!datos.jornada) return null;
    const cierre = Math.max(0, margenCierreMinutos) * 60000;
    return {
      inicioMs: datos.jornada.inicio.getTime(),
      finCierreMs: datos.jornada.fin.getTime() - cierre,
      fijos: (datos as any).fijos ?? [],
    };
  }

  /**
   * Calcula los Time Slots (intervalos) disponibles en una fecha para una duración dada.
   *
   * E2-04/H36: el día de la semana y la jornada se leen en la zona de la SEDE.
   * `fecha.getDay()` usaba la zona del servidor y con Render en UTC-4 (o el
   * proceso en `America/Santo_Domingo`) devolvía el día anterior; los slots se
   * componían con `setHours` del servidor, no como instantes reales.
   */
  /**
   * Comprueba si un bloque EXACTO (inicio/fin ya en instantes reales) cabe en
   * la jornada efectiva del día y no se solapa con bloqueos, descansos ni
   * reservas. Es la misma fuente de datos que `calcularDisponibilidad`, pero
   * sin rejilla de 30 minutos: sirve para el Walk-In, donde el staff teclea la
   * hora real de llegada (p. ej. 15:15) y no un hueco de la rejilla.
   *
   * También rechaza bloques que ya empezaron: la hora es la del servidor.
   */
  async estaBloqueLibre(
    solicitud: {
      barberiaId: string;
      fecha?: Date | string;
      inicio: Date;
      fin: Date;
      barberoId?: string;
      excluirReservaId?: string;
    },
    txClient?: any,
  ): Promise<boolean> {
    const db = txClient ?? this.prisma;
    if (solicitud.inicio.getTime() <= this.tiempo.ahora().getTime()) {
      return false;
    }

    const datos = await this.datosDelDia(
      db,
      solicitud.barberiaId,
      solicitud.fecha,
      solicitud.excluirReservaId,
      solicitud.barberoId,
    );
    if (!datos.jornada) return false;

    if (solicitud.inicio.getTime() < datos.jornada.inicio.getTime()) return false;
    if (solicitud.fin.getTime() > datos.jornada.fin.getTime()) return false;

    return !datos.ocupados.some(
      (ocupado) =>
        solicitud.inicio.getTime() < ocupado.fin.getTime() &&
        solicitud.fin.getTime() > ocupado.inicio.getTime(),
    );
  }

  /**
   * Plan «hora exacta» · comprueba un bloque exacto en la agenda del día:
   * empieza después de «ahora», cabe antes del cierre (con el margen de cierre
   * de la sede) y no se solapa con reservas, bloqueos ni descansos.
   *
   * Sirve para confirmar una hora que el cliente vio en la rejilla encadenada:
   * la rejilla se recalcula con el reloj actual, así que la comprobación no
   * puede depender de que el inicio siga en la proyección de este minuto.
   */
  async estaBloqueExactoLibre(
    solicitud: {
      barberiaId: string;
      fecha?: Date | string;
      inicio: Date;
      fin: Date;
      barberoId?: string;
      excluirReservaId?: string;
      margenCierreMinutos?: number;
    },
    txClient?: any,
  ): Promise<boolean> {
    const db = txClient ?? this.prisma;
    if (!(solicitud.fin.getTime() > solicitud.inicio.getTime())) return false;
    if (solicitud.inicio.getTime() <= this.tiempo.ahora().getTime()) return false;

    const datos = await this.datosDelDia(
      db,
      solicitud.barberiaId,
      solicitud.fecha,
      solicitud.excluirReservaId,
      solicitud.barberoId,
    );
    if (!datos.jornada) return false;

    const cierre = Math.max(0, solicitud.margenCierreMinutos ?? 10) * 60000;
    if (solicitud.inicio.getTime() < datos.jornada.inicio.getTime()) return false;
    if (solicitud.fin.getTime() > datos.jornada.fin.getTime() - cierre) return false;

    return !datos.ocupados.some(
      (ocupado) =>
        solicitud.inicio.getTime() < ocupado.fin.getTime() &&
        solicitud.fin.getTime() > ocupado.inicio.getTime(),
    );
  }

  /** Margen de preparación: barbero (su horario en la sede) → sede → 5 min. */
  async margenPreparacionDe(
    db: any,
    barberiaId: string,
    barberoId?: string,
    override?: number,
  ): Promise<number> {
    if (override !== undefined && override !== null) return Math.max(0, override);
    if (barberoId && db.horarioBarbero && typeof db.horarioBarbero.findFirst === 'function') {
      const fila = await db.horarioBarbero.findFirst({
        where: { barberiaId, barberoId, margenPreparacionMinutos: { not: null } },
        select: { margenPreparacionMinutos: true },
      });
      if (fila && fila.margenPreparacionMinutos != null) {
        return Math.max(0, fila.margenPreparacionMinutos);
      }
    }
    const config =
      db.configuracionBarberia && typeof db.configuracionBarberia.findUnique === 'function'
        ? await db.configuracionBarberia.findUnique({
            where: { barberiaId },
            select: { margenPreparacionMinutos: true },
          })
        : null;
    return Math.max(0, config?.margenPreparacionMinutos ?? 5);
  }

  async calcularDisponibilidad(solicitud: SolicitudDisponibilidad, txClient?: any): Promise<Intervalo[]> {
    const db = txClient ?? this.prisma;
    const { barberiaId, fecha, duracionTotal, excluirReservaId } = solicitud;
    const margenRequerido = solicitud.margenRequerido ?? 0;

    const datos = await this.datosDelDia(
      db,
      barberiaId,
      fecha,
      excluirReservaId,
      solicitud.barberoId,
    );
    if (!datos.jornada) {
      return [];
    }

    // Plan «reserva en cola y hora exacta»: inicios REALES encadenados con la
    // duración del servicio y el margen de preparación (barbero → sede → 5).
    // El margen de cierre (`margen_grupal_minutos`) se resta del final de la
    // jornada para que el último hueco no se cruce con el cierre.
    if (solicitud.encadenado) {
      const jornadaEfectiva: Intervalo = {
        inicio: datos.jornada.inicio,
        fin: new Date(datos.jornada.fin.getTime() - margenRequerido * 60000),
      };
      if (jornadaEfectiva.inicio.getTime() >= jornadaEfectiva.fin.getTime()) {
        return [];
      }
      const margenPreparacion = await this.margenPreparacionDe(
        db,
        barberiaId,
        solicitud.barberoId,
        solicitud.margenPreparacion,
      );
      const ahora = this.tiempo.ahora();
      return proyectarIniciosEncadenados(
        jornadaEfectiva,
        datos.ocupados,
        duracionTotal,
        margenPreparacion,
        ahora,
      );
    }

    // Rejilla histórica (pruebas/retrocompatibilidad): paso fijo de 30 min.
    const duracionConMargen = duracionTotal + margenRequerido;
    const ahora = this.tiempo.ahora().getTime();
    return proyectarTramosLibres(
      datos.jornada,
      datos.ocupados,
      duracionConMargen,
      PASO_DISPONIBILIDAD_MINUTOS,
    ).filter((slot) => slot.inicio.getTime() > ahora);
  }

  /**
   * E4-02 · Carril B (§E4-02/8, D22): huecos de espacio que la sede expone a
   * sus clientes.
   *
   * Es el MISMO cálculo que las alternativas del error (`buscarAlternativas`),
   * que a su vez es la proyección pura de E3-02 (D47). Un único algoritmo de
   * huecos alimenta ambos carriles.
   *
   * Reglas que gobiernan la exposición:
   *  - la bandera `oportunidades_espacio_activas` puede apagarlas (200 + []);
   *  - no se ofrece nada de un tipo que la sede no acepta (§E4-02/3);
   *  - el grupo tiene que caber (D46): si no cabe NUNCA en esa sede, no hay
   *    alternativa que ofrecer.
   *
   * SOLO LECTURA: no acepta cliente transaccional y no toma locks (D37/H41).
   */
  async huecosDeLaSede(
    barberiaId: string,
    solicitanteId: string,
    consulta: { fecha?: string; duracionTotal: number; participantes: number },
  ): Promise<AlternativaEtiquetada[]> {
    await this.exigirPertenencia(this.prisma, barberiaId, solicitanteId);
    // P-SD-4: una sede suspendida no vende huecos, tampoco por este carril.
    await exigirSedeActiva(this.prisma, barberiaId);

    const config = await this.prisma.configuracionBarberia.findUnique({
      where: { barberiaId },
    });

    // §E4-02/8 (D22): la sede puede apagarlas. Con la bandera en falso el
    // endpoint responde 200 y lista vacía, nunca 403: el contrato del endpoint
    // no depende de la configuración de cada tenant.
    if (!config || !config.oportunidadesEspacioActivas) {
      return [];
    }

    // §E4-02/3: no se ofrece ninguna alternativa si la sede no acepta ese tipo
    // de reserva, ni siquiera cuando el horario estuviera libre.
    const esGrupo = consulta.participantes > 1;
    if (esGrupo && !config.aceptaGrupal) return [];
    if (!esGrupo && !config.aceptaIndividual) return [];

    // §E4-02/3: el tamaño real del grupo (D46). Un grupo que no cabe en esa
    // sede no tiene alternativa posible.
    const excedida = capacidadDeGrupoExcedida(consulta.participantes, {
      maxPersonasTotal: config.maxPersonasTotal,
      maxNinos: config.maxNinos,
    });
    if (excedida) return [];

    return this.buscarAlternativas({
      barberiaId,
      fecha: consulta.fecha,
      duracionRequeridaMinutos: consulta.duracionTotal,
    });
  }

  /**
   * E4-02 · alternativas para un bloque que no cabe.
   *
   * **SOLO LECTURA, por diseño:** este método no acepta un cliente transaccional
   * (no hay parámetro `txClient`), así que no puede ejecutarse dentro de la
   * transacción que sostiene el `FOR UPDATE` de la sede, y no toma ningún lock
   * (D37/H41). La sugerencia no retiene nada: se revalida al confirmar.
   *
   * D47: usa el MISMO cálculo que la disponibilidad y la misma proyección pura.
   */
  async buscarAlternativas(solicitud: SolicitudDeAlternativas): Promise<AlternativaEtiquetada[]> {
    const datos = await this.datosDelDia(
      this.prisma,
      solicitud.barberiaId,
      solicitud.fecha,
      undefined,
      solicitud.barberoId,
    );
    if (!datos.jornada) {
      return [];
    }

    const horaObjetivo = solicitud.horaObjetivo
      ? this.tiempo.aInstante(datos.fechaIso, solicitud.horaObjetivo, datos.tz)
      : undefined;

    const alternativas = elegirAlternativas({
      jornada: datos.jornada,
      ocupados: datos.ocupados,
      duracionRequeridaMinutos: solicitud.duracionRequeridaMinutos,
      ahora: this.tiempo.ahora(),
      horaObjetivo,
      maximo: solicitud.maximo,
    });

    return alternativas.map((alternativa) => {
      const inicio = this.tiempo.desdeInstante(alternativa.inicio, datos.tz);
      const fin = this.tiempo.desdeInstante(alternativa.fin, datos.tz);
      return {
        fecha: inicio.fecha,
        horaInicio: inicio.hora,
        horaFin: fin.fecha === inicio.fecha ? fin.hora : `${fin.hora} (+1d)`,
      };
    });
  }
}
