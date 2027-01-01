import { describe, expect, it } from 'vitest';
import { etiquetaHoraReserva } from './cola.util';

describe('Plan «reserva en cola y hora exacta» · Mis reservas', () => {
  it('una cita en cola muestra «En cola, hora estimada …»', () => {
    expect(etiquetaHoraReserva('COLA', '09:20')).toBe('En cola, hora estimada 09:20');
  });

  it('una cita de hora exacta muestra solo la hora', () => {
    expect(etiquetaHoraReserva('HORA_EXACTA', '09:00')).toBe('09:00 h');
    expect(etiquetaHoraReserva(undefined, '10:15')).toBe('10:15 h');
  });
});
