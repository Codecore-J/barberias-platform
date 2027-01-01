import { describe, expect, it } from 'vitest';
import { DisponibilidadService } from './disponibilidad.service.js';
import { TiempoService, ZONA_POR_DEFECTO } from '../../shared/time/tiempo.service.js';

/**
 * Regla del dueño: la cola ocupa agenda y la hora exacta no puede ofrecer un
 * turno bloqueado por ella. Si a las 8:00 hay dos personas en cola, las 8:00 no
 * están disponibles: la primera hora exacta libre es a partir de las 9:00.
 *
 * Además, una cita en cola ya terminada no puede seguir bloqueando la agenda.
 */
describe('DisponibilidadService · hora exacta frente a la cola', () => {
  const tz = ZONA_POR_DEFECTO;
  const FECHA = '2026-12-30';

  function time(h: number, m: number): Date {
    const d = new Date('1970-01-01T00:00:00.000Z');
    d.setUTCHours(h, m, 0, 0);
    return d;
  }

  const hmLocal = (fecha: Date) =>
    new Date(fecha.getTime() - 4 * 3600 * 1000).toISOString().slice(11, 16);

  function prismaCon(reservas: any[] = [], bloqueos: any[] = []) {
    return {
      barberia: {
        findUnique: async ({ select }: any) =>
          select?.estado ? { estado: 'ACTIVO' } : { zonaHoraria: tz },
      },
      usuarioRol: {
        findFirst: async ({ where }: any) =>
          where.rol?.nombre === 'ADMINISTRADOR' ? null : { id: 'rol-1' },
      },
      clienteBarberia: { findFirst: async () => ({ id: 'vinculo-1' }) },
      configuracionBarberia: {
        findUnique: async () => ({ margenGrupalMinutos: 10, margenPreparacionMinutos: 5 }),
      },
      horario: { findFirst: async () => ({ horaInicio: time(8, 0), horaFin: time(12, 0) }) },
      excepcionHorario: { findFirst: async () => null },
      excepcionHorarioBarbero: { findFirst: async () => null },
      horarioBarbero: { findFirst: async () => null, findMany: async () => [] },
      horarioBaseBarbero: { findUnique: async () => null },
      bloqueosAgenda: { findMany: async () => bloqueos },
      reserva: { findMany: async () => reservas },
    } as any;
  }

  // 07:00 locales del 30 dic 2026 (UTC-4).
  const ahora = new Date('2026-12-30T11:00:00.000Z');

  const solicitud = {
    barberiaId: 'sede',
    fecha: FECHA,
    duracionTotal: 30,
    barberoId: 'barbero-1',
  };

  it('con 2 personas en cola a las 8:00 no ofrece las 8:00 y empieza a las 9:00', async () => {
    const reservas = [
      {
        modalidad: 'COLA',
        horaInicio: time(8, 0),
        horaFin: time(8, 30),
        margenGrupalHistorico: 0,
        atencionTerminadaAt: null,
      },
      {
        modalidad: 'COLA',
        horaInicio: time(8, 30),
        horaFin: time(9, 0),
        margenGrupalHistorico: 0,
        atencionTerminadaAt: null,
      },
    ];
    const service = new DisponibilidadService(
      prismaCon(reservas),
      new TiempoService(() => ahora),
    );

    const resultado = await service.disponibilidadDetalladaDeSolicitante(solicitud, 'cliente-1');

    const horas = resultado.slots.map((s) => hmLocal(s.inicio));
    expect(horas[0]).toBe('09:00');
    expect(horas.some((h) => h < '09:00')).toBe(false);
    expect(resultado.bloqueados).toEqual([
      expect.objectContaining({ motivo: 'COLA' }),
    ]);
    expect(hmLocal(resultado.bloqueados[0].inicio)).toBe('08:00');
    expect(hmLocal(resultado.bloqueados[0].fin)).toBe('09:00');
  });

  it('una cita en cola terminada deja de bloquear la hora exacta', async () => {
    const reservas = [
      {
        modalidad: 'COLA',
        horaInicio: time(8, 30),
        horaFin: time(9, 0),
        margenGrupalHistorico: 0,
        atencionTerminadaAt: new Date('2026-12-30T12:40:00.000Z'),
      },
    ];
    const service = new DisponibilidadService(
      prismaCon(reservas),
      new TiempoService(() => ahora),
    );

    const resultado = await service.disponibilidadDetalladaDeSolicitante(solicitud, 'cliente-1');

    expect(hmLocal(resultado.slots[0].inicio)).toBe('08:00');
    expect(resultado.bloqueados).toHaveLength(0);
  });

  it('el alta de hora exacta rechaza un bloque que cae dentro de la cola', async () => {
    const reservas = [
      {
        modalidad: 'COLA',
        horaInicio: time(8, 0),
        horaFin: time(8, 30),
        margenGrupalHistorico: 10,
        atencionTerminadaAt: null,
      },
      {
        modalidad: 'COLA',
        horaInicio: time(8, 30),
        horaFin: time(9, 0),
        margenGrupalHistorico: 10,
        atencionTerminadaAt: null,
      },
    ];
    const service = new DisponibilidadService(
      prismaCon(reservas),
      new TiempoService(() => ahora),
    );

    // 08:10 locales cae dentro de la cola (que ocupa hasta las 08:40 + margen).
    const dentroDeCola = await service.estaBloqueExactoLibre({
      barberiaId: 'sede',
      fecha: FECHA,
      inicio: new Date('2026-12-30T12:10:00.000Z'),
      fin: new Date('2026-12-30T12:40:00.000Z'),
      barberoId: 'barbero-1',
      margenCierreMinutos: 10,
    });
    expect(dentroDeCola).toBe(false);

    // 09:15 locales ya está libre (la cola ocupa hasta 09:10 por su margen).
    const despuesDeCola = await service.estaBloqueExactoLibre({
      barberiaId: 'sede',
      fecha: FECHA,
      inicio: new Date('2026-12-30T13:15:00.000Z'),
      fin: new Date('2026-12-30T13:45:00.000Z'),
      barberoId: 'barbero-1',
      margenCierreMinutos: 10,
    });
    expect(despuesDeCola).toBe(true);
  });
});
