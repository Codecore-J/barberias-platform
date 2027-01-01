import { describe, it, expect } from 'vitest';
import { DisponibilidadService } from './disponibilidad.service.js';
import { TiempoService } from '../../shared/time/tiempo.service.js';

/**
 * Rejilla de disponibilidad vs. margen de la sede.
 *
 * El alta de la reserva exige que el bloque quepa con el margen configurado de
 * la sede (`margen_grupal_minutos`, 10 por defecto). La consulta de
 * disponibilidad usada por el asistente no recibía margen y ofrecía el último
 * hueco de la jornada (p. ej. 17:30 con cierre 18:00), que al confirmar
 * respondía 409 `CONFLICTO_HORARIO`. Ahora, si no se indica margen, la puerta
 * de solicitante aplica el configurado.
 */
describe('DisponibilidadService · margen configurado en la rejilla', () => {
  // Miércoles 30 de diciembre de 2026, 14:00 en Santo Domingo (UTC-4).
  const relojFijo = new TiempoService(() => new Date('2026-12-30T18:00:00.000Z'));
  const FECHA = '2026-12-30';

  function time(h: number, m: number): Date {
    const d = new Date('1970-01-01T00:00:00Z');
    d.setUTCHours(h, m, 0, 0);
    return d;
  }

  function crearPrisma(margenGrupalMinutos: number | null | undefined) {
    return {
      barberia: {
        findUnique: async ({ select }: any) =>
          select?.estado
            ? { estado: 'ACTIVO' }
            : { zonaHoraria: 'America/Santo_Domingo' },
      },
      usuarioRol: { findFirst: async () => ({ id: 'rol-1' }) },
      clienteBarberia: { findFirst: async () => ({ id: 'vinculo-1' }) },
      configuracionBarberia: {
        findUnique: async () => ({ margenGrupalMinutos }),
      },
      horario: {
        findFirst: async () => ({ horaInicio: time(9, 0), horaFin: time(18, 0) }),
      },
      excepcionHorario: { findFirst: async () => null },
      excepcionHorarioBarbero: { findFirst: async () => null },
      horarioBarbero: { findMany: async () => [] },
      horarioBaseBarbero: { findUnique: async () => null },
      bloqueosAgenda: { findMany: async () => [] },
      reserva: { findMany: async () => [] },
    };
  }

  it('ROJO: sin margen explícito aplica el margen configurado y no ofrece 17:30', async () => {
    const service = new DisponibilidadService(crearPrisma(10) as any, relojFijo);

    const slots = await service.calcularDisponibilidadDeSolicitante(
      { barberiaId: 'sede', fecha: FECHA, duracionTotal: 30 },
      'barbero-1',
    );

    const horas = slots.map((s) => s.inicio.toISOString());
    // 17:30 + 30 min + 10 de margen = 18:10 > 18:00 (cierre).
    expect(horas).not.toContain('2026-12-30T21:30:00.000Z');
    // 17:00 + 30 min + 10 de margen = 17:40 <= 18:00 (último hueco válido).
    expect(horas).toContain('2026-12-30T21:00:00.000Z');
  });

  it('VERDE: un margen mayor acorta la rejilla por el cierre', async () => {
    const service = new DisponibilidadService(crearPrisma(25) as any, relojFijo);

    const slots = await service.calcularDisponibilidadDeSolicitante(
      { barberiaId: 'sede', fecha: FECHA, duracionTotal: 30 },
      'barbero-1',
    );

    const horas = slots.map((s) => s.inicio.toISOString());
    // 17:00 + 30 + 25 = 17:55 cabe; 17:30 + 30 + 25 = 18:25 no cabe.
    expect(horas).toContain('2026-12-30T21:00:00.000Z');
    expect(horas).not.toContain('2026-12-30T21:30:00.000Z');
  });

  it('si la sede no tiene configuración, usa el margen por defecto (10)', async () => {
    const service = new DisponibilidadService(crearPrisma(null) as any, relojFijo);

    const slots = await service.calcularDisponibilidadDeSolicitante(
      { barberiaId: 'sede', fecha: FECHA, duracionTotal: 30 },
      'barbero-1',
    );

    const horas = slots.map((s) => s.inicio.toISOString());
    expect(horas).not.toContain('2026-12-30T21:30:00.000Z');
    expect(horas).toContain('2026-12-30T21:00:00.000Z');
  });

  it('un margen explícito de 0 no consulta la configuración y conserva 17:30', async () => {
    const prisma = crearPrisma(10);
    prisma.configuracionBarberia.findUnique = async () => {
      throw new Error('No debe consultar la configuración con margen explícito');
    };
    const service = new DisponibilidadService(prisma as any, relojFijo);

    const slots = await service.calcularDisponibilidadDeSolicitante(
      { barberiaId: 'sede', fecha: FECHA, duracionTotal: 30, margenRequerido: 0 },
      'barbero-1',
    );

    const horas = slots.map((s) => s.inicio.toISOString());
    expect(horas).toContain('2026-12-30T21:30:00.000Z');
  });
});
