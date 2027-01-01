import { describe, expect, it, vi } from 'vitest';
import { proyectarIniciosEncadenados, type Intervalo } from './huecos.js';
import { ColaService, MAX_COLA_POR_BARBERO } from '../../reserva/application/cola.service.js';
import { TiempoService } from '../../shared/time/tiempo.service.js';

const utc = (iso: string) => new Date(iso);
const hm = (fecha: Date) =>
  `${String(fecha.getUTCHours()).padStart(2, '0')}:${String(fecha.getUTCMinutes()).padStart(2, '0')}`;
/** Hora local de Santo Domingo (UTC-4) de un instante. */
const hmLocal = (fecha: Date) => hm(new Date(fecha.getTime() - 4 * 3600 * 1000));

/** Jornada de un día local de Santo Domingo (UTC-4): 09:00–12:00. */
function jornada(horaLocalInicio: string, horaLocalFin: string): Intervalo {
  const [hi, mi] = horaLocalInicio.split(':').map(Number);
  const [hf, mf] = horaLocalFin.split(':').map(Number);
  return {
    inicio: utc(`2026-12-31T${String(hi + 4).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00.000Z`),
    fin: utc(`2026-12-31T${String(hf + 4).padStart(2, '0')}:${String(mf).padStart(2, '0')}:00.000Z`),
  };
}

describe('Plan «reserva en cola y hora exacta» · disponibilidad encadenada', () => {
  it('servicio de 15 min con margen de 5: horas reales encadenadas (9:00, 9:20, 9:40…)', () => {
    const slots = proyectarIniciosEncadenados(
      jornada('09:00', '10:00'),
      [],
      15,
      5,
      utc('2026-12-31T04:00:00.000Z'),
    );
    expect(slots.map((s) => hmLocal(s.inicio))).toEqual(['09:00', '09:20', '09:40']);
    expect(slots.every((s) => (s.fin.getTime() - s.inicio.getTime()) / 60000 === 15)).toBe(true);
  });

  it('servicio de 30 min con margen de 5: 9:00, 9:35, 10:10…', () => {
    const slots = proyectarIniciosEncadenados(
      jornada('09:00', '11:00'),
      [],
      30,
      5,
      utc('2026-12-31T04:00:00.000Z'),
    );
    expect(slots.map((s) => hmLocal(s.inicio))).toEqual(['09:00', '09:35', '10:10']);
  });

  it('día lleno hasta las 8:15: no ofrece las 8:00 y sí las 8:15', () => {
    const slots = proyectarIniciosEncadenados(
      jornada('08:00', '09:30'),
      [{ inicio: jornada('08:00', '08:15').inicio, fin: jornada('08:00', '08:15').fin }],
      15,
      5,
      utc('2026-12-31T03:00:00.000Z'),
    );
    expect(slots.map((s) => hmLocal(s.inicio))).toEqual(['08:15', '08:35', '08:55', '09:15']);
  });

  it('si «ahora» cae a mitad de minuto, el primer inicio es el minuto siguiente más el margen de preparación', () => {
    const slots = proyectarIniciosEncadenados(
      jornada('09:00', '10:00'),
      [],
      15,
      5,
      utc('2026-12-31T13:08:13.878Z'), // 09:08:13 local
    );
    // 09:08:13 → minuto 09:09 + margen 5 = 09:14; luego 09:34 (09:54 ya
    // termina después de las 10:00).
    expect(slots.map((s) => hmLocal(s.inicio))).toEqual(['09:14', '09:34']);
    expect(slots[0].inicio.getUTCSeconds()).toBe(0);
  });

  it('una cita de hora exacta confirmada nunca se mueve: los huecos saltan su bloque', () => {
    const cita = jornada('09:00', '09:30');
    const ocupados = [{ inicio: cita.inicio, fin: jornada('09:00', '09:40').fin }];
    const slots = proyectarIniciosEncadenados(
      jornada('09:00', '11:00'),
      ocupados,
      30,
      5,
      utc('2026-12-31T04:00:00.000Z'),
    );
    expect(slots.map((s) => hmLocal(s.inicio))).toEqual(['09:40', '10:15']);
    // La cita original sigue exactamente en su sitio.
    expect(hmLocal(cita.inicio)).toBe('09:00');
  });
});

describe('Plan «reserva en cola y hora exacta» · cola del barbero', () => {
  const TZ = 'America/Santo_Domingo';
  // 10:00 local del 31 dic 2026 (UTC-4).
  const ahora = new Date('2026-12-31T14:00:00.000Z');
  const fecha = '2026-12-31';

  function dbMock(reservas: any[], estado: any = null) {
    return {
      barberia: { findUnique: vi.fn().mockResolvedValue({ zonaHoraria: TZ }) },
      colaEstado: { findUnique: vi.fn().mockResolvedValue(estado) },
      reserva: {
        findMany: vi.fn().mockResolvedValue(reservas),
        update: vi.fn().mockImplementation(({ data }: any) => Promise.resolve({ data })),
      },
    } as any;
  }

  function reservaBase(overrides: Record<string, any> = {}) {
    return {
      id: 'r-' + Math.random().toString(36).slice(2),
      barberiaId: 'sede-1',
      barberoId: 'barbero-1',
      clienteId: 'cliente-1',
      modalidad: 'COLA',
      estado: 'CONFIRMADA',
      horaInicio: new Date('2026-12-31T10:00:00.000Z'), // 10:00 etiqueta TIME
      horaFin: new Date('2026-12-31T10:30:00.000Z'),
      margenGrupalHistorico: 10,
      ordenCola: 1,
      creadoAt: new Date('2026-12-31T13:50:00.000Z'),
      avisoProximoEnviado: false,
      atencionIniciadaAt: null,
      atencionTerminadaAt: null,
      ...overrides,
    };
  }

  it(`máximo ${MAX_COLA_POR_BARBERO} personas en cola por barbero`, () => {
    expect(MAX_COLA_POR_BARBERO).toBe(3);
  });

  it('estima la hora real de la nueva persona después de la cola vigente', async () => {
    const db = dbMock([reservaBase()]);
    const servicio = new ColaService(db, undefined, undefined, new TiempoService(() => ahora));
    const est = await servicio.estimarInicio(db, 'sede-1', 'barbero-1', fecha, 30);
    // 10:00 + 30 min de servicio + 5 de preparación = 10:35
    expect(est.horaEstimada).toBe('10:35');
    expect(est.posicion).toBe(2);
  });

  it('respeta las citas de hora exacta: la cola ocupa el hueco después y no las mueve', async () => {
    const exacta = reservaBase({
      id: 'exacta-1',
      modalidad: 'HORA_EXACTA',
      ordenCola: null,
      horaInicio: new Date('2026-12-31T10:00:00.000Z'),
      horaFin: new Date('2026-12-31T10:30:00.000Z'),
      margenGrupalHistorico: 10,
    });
    const db = dbMock([exacta]);
    const servicio = new ColaService(db, undefined, undefined, new TiempoService(() => ahora));
    const est = await servicio.estimarInicio(db, 'sede-1', 'barbero-1', fecha, 30);
    // La exacta ocupa 10:00–10:40 (30 + margen de cierre 10) → la cola empieza 10:40.
    expect(est.horaEstimada).toBe('10:40');
    expect(db.reserva.update).not.toHaveBeenCalled();
  });

  it('cuando el barbero se retrasa, recalcula la cola y avisa al cliente sin mover la cita exacta', async () => {
    const exacta = reservaBase({
      id: 'exacta-1',
      modalidad: 'HORA_EXACTA',
      ordenCola: null,
      horaInicio: new Date('2026-12-31T11:00:00.000Z'),
      horaFin: new Date('2026-12-31T11:30:00.000Z'),
    });
    const enCola = reservaBase({ id: 'cola-1', ordenCola: 1, avisoProximoEnviado: true });
    const db = dbMock([exacta, enCola]);
    const notificaciones = {
      enviarNotificacion: vi.fn().mockResolvedValue({}),
    } as any;
    const servicio = new ColaService(
      db,
      undefined,
      notificaciones,
      new TiempoService(() => ahora),
    );

    await servicio.recalcularCola('sede-1', 'barbero-1', fecha);

    // Sin retraso y con la misma hora estimada, la cita en cola no cambia de
    // hora y la cita de hora exacta nunca se toca.
    expect(db.reserva.update).not.toHaveBeenCalled();
    expect(notificaciones.enviarNotificacion).not.toHaveBeenCalled();

    // Con retraso de 20 minutos: la cita en cola pasa a las 10:20 y se avisa.
    const db2 = dbMock([exacta, enCola], { retrasoMinutos: 20, pausada: false });
    const notif2 = { enviarNotificacion: vi.fn().mockResolvedValue({}) } as any;
    const servicio2 = new ColaService(
      db2,
      undefined,
      notif2,
      new TiempoService(() => ahora),
    );
    const resultado = await servicio2.recalcularCola('sede-1', 'barbero-1', fecha);
    expect(resultado.actualizados).toBe(1);
    const datos = db2.reserva.update.mock.calls[0][0].data;
    expect(hm(datos.horaInicio)).toBe('10:20');
    expect(datos.horaFin.getUTCHours()).toBe(10);
    expect(datos.horaFin.getUTCMinutes()).toBe(50);
    expect(notif2.enviarNotificacion).toHaveBeenCalledWith(
      expect.objectContaining({
        usuarioId: 'cliente-1',
        tipo: 'COLA_CAMBIO_HORA',
      }),
    );
    expect(notif2.enviarNotificacion.mock.calls[0][0].contenido).toContain('10:20');
  });

  it('al cancelar una cita exacta que iba delante, la cola se adelanta y se avisa al cliente', async () => {
    // Antes de cancelar: la exacta ocupa 10:00–10:40 y la cola está a las 10:40.
    const exacta = reservaBase({
      id: 'exacta-1',
      modalidad: 'HORA_EXACTA',
      ordenCola: null,
      horaInicio: new Date('2026-12-31T10:00:00.000Z'),
      horaFin: new Date('2026-12-31T10:30:00.000Z'),
      margenGrupalHistorico: 10,
    });
    const enCola = reservaBase({
      id: 'cola-1',
      ordenCola: 1,
      horaInicio: new Date('2026-12-31T10:40:00.000Z'),
      horaFin: new Date('2026-12-31T11:10:00.000Z'),
      avisoProximoEnviado: true,
    });
    const antes = dbMock([exacta, enCola]);
    const servicioAntes = new ColaService(antes, undefined, undefined, new TiempoService(() => ahora));
    await servicioAntes.recalcularCola('sede-1', 'barbero-1', fecha);
    expect(antes.reserva.update).not.toHaveBeenCalled();

    // Después de cancelar la exacta, la cola pasa a empezar ya (10:00) y se avisa.
    const despues = dbMock([enCola]);
    const notif = { enviarNotificacion: vi.fn().mockResolvedValue({}) } as any;
    const servicioDespues = new ColaService(
      despues,
      undefined,
      notif,
      new TiempoService(() => ahora),
    );
    const resultado = await servicioDespues.recalcularCola('sede-1', 'barbero-1', fecha);
    expect(resultado.actualizados).toBe(1);
    expect(despues.reserva.update).toHaveBeenCalledTimes(1);
    const llamada = despues.reserva.update.mock.calls[0][0];
    expect(llamada.where.id).toBe('cola-1');
    expect(hm(llamada.data.horaInicio)).toBe('10:00');
    expect(notif.enviarNotificacion).toHaveBeenCalledWith(
      expect.objectContaining({ usuarioId: 'cliente-1', tipo: 'COLA_CAMBIO_HORA' }),
    );
  });

  it('avisa cuando faltan pocos minutos para el turno en cola', async () => {
    const enCola = reservaBase({ id: 'cola-1', ordenCola: 1, avisoProximoEnviado: false });
    // Reloj 10:00 local; la cita en cola empieza a las 10:00 → dentro de los 15 min.
    const db = dbMock([enCola]);
    const notif = { enviarNotificacion: vi.fn().mockResolvedValue({}) } as any;
    const servicio = new ColaService(db, undefined, notif, new TiempoService(() => ahora));
    await servicio.recalcularCola('sede-1', 'barbero-1', fecha);
    expect(db.reserva.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { avisoProximoEnviado: true } }),
    );
    expect(notif.enviarNotificacion).toHaveBeenCalledWith(
      expect.objectContaining({ tipo: 'COLA_PROXIMO' }),
    );
  });

  it('el barrido por reloj no reenvía COLA_CAMBIO_HORA cada minuto, pero sí avisa una vez que el turno está próximo', async () => {
    const enCola = reservaBase({
      id: 'cola-1',
      ordenCola: 1,
      horaInicio: new Date('2026-12-31T10:00:00.000Z'),
      horaFin: new Date('2026-12-31T10:30:00.000Z'),
      avisoProximoEnviado: false,
    });
    const db = dbMock([enCola]);
    const notif = { enviarNotificacion: vi.fn().mockResolvedValue({}) } as any;
    // A las 10:05 el reloj ya avanzó: la estimación sube a 10:05 sin cambiar
    // de sentido, pero no se manda un COLA_CAMBIO_HORA por el simple paso del tiempo.
    const servicio = new ColaService(
      db,
      undefined,
      notif,
      new TiempoService(() => new Date('2026-12-31T14:05:00.000Z')),
    );
    await servicio.recalcularCola('sede-1', 'barbero-1', fecha, {
      notificarCambioHora: false,
    });
    const tipos = notif.enviarNotificacion.mock.calls.map((c: any[]) => c[0].tipo);
    expect(tipos).toEqual(['COLA_PROXIMO']);
    const cambios = db.reserva.update.mock.calls.map((c: any[]) => c[0]);
    expect(
      cambios.some(
        (c: any) =>
          c.where?.id === 'cola-1' &&
          c.data?.horaInicio instanceof Date &&
          hm(c.data.horaInicio) === '10:05',
      ),
    ).toBe(true);
  });

  it('ignora citas ya terminadas: no cuentan para el máximo ni ocupan puesto en la cola', async () => {
    const terminada = reservaBase({ id: 'terminada', atencionTerminadaAt: ahora });
    const enCola = reservaBase({ id: 'cola-2', ordenCola: 2 });
    const db = dbMock([terminada, enCola]);
    const servicio = new ColaService(db, undefined, undefined, new TiempoService(() => ahora));
    const est = await servicio.estimarInicio(db, 'sede-1', 'barbero-1', fecha, 30);
    expect(est.posicion).toBe(2);
  });

  it('la cola no promete horas si el servicio no cabe antes del cierre', async () => {
    const db = dbMock([]);
    const disp = {
      margenPreparacionDe: vi.fn().mockResolvedValue(5),
      restriccionesParaCola: vi.fn().mockResolvedValue({
        inicioMs: new Date('2026-12-31T14:00:00.000Z').getTime(),
        finCierreMs: new Date('2026-12-31T14:20:00.000Z').getTime(),
        fijos: [],
      }),
    } as any;
    const servicio = new ColaService(db, disp, undefined, new TiempoService(() => ahora));
    const est = await servicio.estimarParaCliente('sede-1', 'barbero-1', fecha, 30);
    expect(est.disponible).toBe(false);
    expect(est.horaEstimada).toBeNull();
    expect(est.motivo).toContain('No queda horario suficiente hoy');
  });

  it('la cola respeta descansos y bloqueos fijos del día', async () => {
    const db = dbMock([]);
    const disp = {
      margenPreparacionDe: vi.fn().mockResolvedValue(5),
      restriccionesParaCola: vi.fn().mockResolvedValue({
        inicioMs: new Date('2026-12-31T14:00:00.000Z').getTime(),
        finCierreMs: new Date('2026-12-31T18:00:00.000Z').getTime(),
        fijos: [{ inicio: new Date('2026-12-31T14:00:00.000Z'), fin: new Date('2026-12-31T15:00:00.000Z') }],
      }),
    } as any;
    const servicio = new ColaService(db, disp, undefined, new TiempoService(() => ahora));
    const est = await servicio.estimarInicio(db, 'sede-1', 'barbero-1', fecha, 30);
    // Descanso de 10:00 a 11:00: el primer inicio real es 11:00.
    expect(est.horaEstimada).toBe('11:00');
  });

  it('la cola deja el margen de preparación antes de una cita exacta', async () => {
    // Exacta de 10:30 a 11:00 (ocupa hasta 11:10 por su margen). La cola de
    // 30 min a las 10:00 terminaría justo a las 10:30, sin los 5 min de
    // preparación: debe saltar a las 11:10.
    const exacta = reservaBase({
      id: 'exacta-1',
      modalidad: 'HORA_EXACTA',
      ordenCola: null,
      horaInicio: new Date('2026-12-31T10:30:00.000Z'),
      horaFin: new Date('2026-12-31T11:00:00.000Z'),
      margenGrupalHistorico: 10,
    });
    const enCola = reservaBase({
      id: 'cola-1',
      ordenCola: 1,
      horaInicio: new Date('2026-12-31T10:00:00.000Z'),
      horaFin: new Date('2026-12-31T10:30:00.000Z'),
      avisoProximoEnviado: true,
    });
    const db = dbMock([exacta, enCola]);
    const servicio = new ColaService(db, undefined, undefined, new TiempoService(() => ahora));
    await servicio.recalcularCola('sede-1', 'barbero-1', fecha);
    const cambio = db.reserva.update.mock.calls.find(
      (c: any[]) => c[0].where?.id === 'cola-1' && c[0].data?.horaInicio,
    );
    expect(cambio).toBeTruthy();
    expect(hm(cambio![0].data.horaInicio)).toBe('11:10');

    // La estimación para una nueva persona también deja ese margen.
    const dbEst = dbMock([exacta]);
    const servicioEst = new ColaService(dbEst, undefined, undefined, new TiempoService(() => ahora));
    const est = await servicioEst.estimarInicio(dbEst, 'sede-1', 'barbero-1', fecha, 30);
    expect(est.horaEstimada).toBe('11:10');
  });
});
