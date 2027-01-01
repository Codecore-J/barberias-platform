import { describe, expect, it } from 'vitest';
import { DisponibilidadService } from './disponibilidad.service.js';
import { TiempoService, ZONA_POR_DEFECTO } from '../../shared/time/tiempo.service.js';

/**
 * `estaBloqueLibre`: comprobación del bloque EXACTO para el Walk-In, donde el
 * staff teclea la hora real (p. ej. 15:15) y no tiene por qué caer en la
 * rejilla de 30 minutos de la disponibilidad pública.
 *
 * `2026-12-30` en `America/Santo_Domingo` (UTC-4); 15:15 locales = 19:15 UTC.
 */
describe('DisponibilidadService · estaBloqueLibre (Walk-In)', () => {
  const tz = ZONA_POR_DEFECTO;
  const FECHA = '2026-12-30';

  function time(h: number, m: number): Date {
    const d = new Date('1970-01-01T00:00:00.000Z');
    d.setUTCHours(h, m, 0, 0);
    return d;
  }

  function prismaCon(reservas: any[] = []) {
    return {
      barberia: { findUnique: async () => ({ zonaHoraria: tz }) },
      horario: { findFirst: async () => ({ horaInicio: time(9, 0), horaFin: time(18, 0) }) },
      excepcionHorario: { findFirst: async () => null },
      excepcionHorarioBarbero: { findFirst: async () => null },
      horarioBarbero: { findMany: async () => [] },
      horarioBaseBarbero: { findUnique: async () => null },
      bloqueosAgenda: { findMany: async () => [] },
      reserva: { findMany: async () => reservas },
    } as any;
  }

  function servicio(instante: Date, reservas: any[] = []) {
    return new DisponibilidadService(
      prismaCon(reservas),
      new TiempoService(() => instante),
    );
  }

  const ahora = new Date('2026-12-30T18:00:00.000Z'); // 14:00 locales

  it('acepta un bloque libre a las 15:15 (fuera de la rejilla de 30 min)', async () => {
    // 15:15–15:45 locales + 10 min de margen → 15:55.
    const inicio = new Date('2026-12-30T19:15:00.000Z');
    const fin = new Date('2026-12-30T19:55:00.000Z');

    await expect(
      servicio(ahora).estaBloqueLibre({
        barberiaId: 'sede',
        fecha: FECHA,
        inicio,
        fin,
        barberoId: 'barbero-1',
      }),
    ).resolves.toBe(true);
  });

  it('rechaza el bloque si se solapa con una reserva existente', async () => {
    // Reserva de 15:00 a 15:30 locales (19:00–19:30 UTC).
    const reservas = [
      {
        horaInicio: time(15, 0),
        horaFin: time(15, 30),
        margenGrupalHistorico: 0,
      },
    ];

    await expect(
      servicio(ahora, reservas).estaBloqueLibre({
        barberiaId: 'sede',
        fecha: FECHA,
        inicio: new Date('2026-12-30T19:15:00.000Z'),
        fin: new Date('2026-12-30T19:55:00.000Z'),
      }),
    ).resolves.toBe(false);
  });

  it('rechaza un bloque que empieza en el pasado (reloj del servidor)', async () => {
    await expect(
      servicio(new Date('2026-12-30T19:30:00.000Z')).estaBloqueLibre({
        barberiaId: 'sede',
        fecha: FECHA,
        inicio: new Date('2026-12-30T19:15:00.000Z'),
        fin: new Date('2026-12-30T19:55:00.000Z'),
      }),
    ).resolves.toBe(false);
  });

  it('rechaza un bloque fuera de la jornada', async () => {
    // 19:30–20:10 UTC = 15:30–16:10 locales; jornada termina a las 18:00.
    await expect(
      servicio(ahora).estaBloqueLibre({
        barberiaId: 'sede',
        fecha: FECHA,
        inicio: new Date('2026-12-30T23:30:00.000Z'),
        fin: new Date('2026-12-31T00:10:00.000Z'),
      }),
    ).resolves.toBe(false);
  });

  it('la agenda de un barbero ignora las citas y bloqueos de otro barbero', async () => {
    const reservas = [
      {
        barberoId: 'barbero-2',
        horaInicio: time(15, 0),
        horaFin: time(15, 30),
        margenGrupalHistorico: 10,
      },
    ];
    const bloqueos = [
      {
        barberoId: 'barbero-2',
        horaInicio: time(16, 0),
        horaFin: time(17, 0),
      },
      {
        barberoId: null,
        horaInicio: time(17, 0),
        horaFin: time(17, 30),
      },
    ];
    const prisma = {
      ...prismaCon(),
      bloqueosAgenda: {
        findMany: async ({ where }: any) =>
          bloqueos.filter(
            (b) =>
              !where.OR ||
              where.OR.some(
                (o: any) =>
                  (o.barberoId === null && b.barberoId === null) ||
                  (o.barberoId && b.barberoId === o.barberoId),
              ),
          ),
      },
      reserva: {
        findMany: async ({ where }: any) =>
          reservas.filter((r) => !where.barberoId || r.barberoId === where.barberoId),
      },
    } as any;
    const srv = new DisponibilidadService(prisma, new TiempoService(() => ahora));
    const slots = await srv.calcularDisponibilidad({
      barberiaId: 'sede',
      fecha: FECHA,
      duracionTotal: 30,
      margenRequerido: 10,
      barberoId: 'barbero-1',
      encadenado: true,
      margenPreparacion: 5,
    });
    const horas = slots.map((s) =>
      new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(s.inicio),
    );
    // La cita del barbero-2 a las 15:00 no ocupa al barbero-1 (15:15 sigue
    // libre); su bloqueo de 16:00–17:00 tampoco (16:25 sigue libre); el
    // bloqueo de sede de 17:00–17:30 sí lo ocupa.
    expect(horas).toContain('15:15');
    expect(horas).toContain('16:25');
    expect(horas).not.toContain('17:00');
  });
});
