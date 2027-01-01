import { describe, expect, it } from 'vitest';
import { DisponibilidadService } from './disponibilidad.service.js';
import { TiempoService, ZONA_POR_DEFECTO } from '../../shared/time/tiempo.service.js';

/**
 * Control de hora en la disponibilidad: los huecos cuya hora de inicio ya pasó
 * no se ofrecen, y uno en curso o terminado tampoco se puede reservar.
 *
 * El reloj es el del SERVIDOR (TiempoService inyectable), no el del navegador.
 * `2026-12-30` en `America/Santo_Domingo` (UTC-4): 12:00 locales = 16:00 UTC.
 */
describe('DisponibilidadService · horarios ya pasados no se ofrecen', () => {
  const tz = ZONA_POR_DEFECTO;
  const FECHA = '2026-12-30';

  /** `TIME` tal como lo devuelve Prisma: 1970-01-01 en UTC con la hora tecleada. */
  function time(h: number, m: number): Date {
    const d = new Date('1970-01-01T00:00:00.000Z');
    d.setUTCHours(h, m, 0, 0);
    return d;
  }

  function prismaBase() {
    return {
      barberia: { findUnique: async () => ({ zonaHoraria: tz }) },
      horario: { findFirst: async () => ({ horaInicio: time(9, 0), horaFin: time(18, 0) }) },
      excepcionHorario: { findFirst: async () => null },
      bloqueosAgenda: { findMany: async () => [] },
      reserva: { findMany: async () => [] },
    } as any;
  }

  function servicioConAhora(instante: Date): DisponibilidadService {
    return new DisponibilidadService(
      prismaBase(),
      new TiempoService(() => instante),
    );
  }

  function etiquetas(slots: { inicio: Date; fin: Date }[]): string[] {
    const tiempo = new TiempoService();
    return slots.map(
      (s) =>
        `${tiempo.desdeInstante(s.inicio, tz).hora}-${tiempo.desdeInstante(s.fin, tz).hora}`,
    );
  }

  const consulta = {
    barberiaId: 'sede',
    fecha: FECHA,
    duracionTotal: 30,
    margenRequerido: 0,
  };

  it('ROJO: a las 12:00 locales ya no muestra los huecos de la mañana', async () => {
    // 12:00 en Santo Domingo = 16:00 UTC.
    const slots = await servicioConAhora(new Date('2026-12-30T16:00:00.000Z')).calcularDisponibilidad(
      consulta,
    );
    const horas = etiquetas(slots);

    expect(horas[0]).toBe('12:30-13:00');
    expect(horas[horas.length - 1]).toBe('17:30-18:00');
    expect(horas).not.toContain('09:00-09:30');
    expect(horas).not.toContain('11:30-12:00');
    expect(horas).not.toContain('12:00-12:30');
    expect(horas).toHaveLength(11);
  });

  it('ROJO: un hueco en curso (12:00–12:30 a las 12:15) no se ofrece', async () => {
    // 12:15 en Santo Domingo = 16:15 UTC.
    const slots = await servicioConAhora(new Date('2026-12-30T16:15:00.000Z')).calcularDisponibilidad(
      consulta,
    );
    const horas = etiquetas(slots);

    expect(horas).not.toContain('12:00-12:30');
    expect(horas[0]).toBe('12:30-13:00');
  });

  it('ROJO: cuando el día ya terminó en la sede no devuelve huecos de hoy', async () => {
    // 22:00 en Santo Domingo = 02:00 UTC del día siguiente.
    const slots = await servicioConAhora(new Date('2026-12-31T02:00:00.000Z')).calcularDisponibilidad(
      consulta,
    );

    expect(slots).toEqual([]);
  });

  it('ROJO: una fecha anterior a hoy no devuelve huecos', async () => {
    const slots = await servicioConAhora(new Date('2026-12-30T16:00:00.000Z')).calcularDisponibilidad({
      ...consulta,
      fecha: '2026-12-29',
    });

    expect(slots).toEqual([]);
  });
});
