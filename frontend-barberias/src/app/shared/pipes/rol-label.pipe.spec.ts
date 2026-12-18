import { describe, expect, it } from 'vitest';
import { RolLabelPipe } from './rol-label.pipe';

/**
 * F9 · T-90 · nombres legibles de rol en toda la UI.
 *
 * El pipe traduce los códigos crudos del backend a etiquetas de negocio y
 * conserva el código tal cual si llega uno desconocido (nuevo o heredado).
 */
describe('RolLabelPipe (T-90)', () => {
  const pipe = new RolLabelPipe();

  it('traduce los cuatro códigos conocidos a su etiqueta en español', () => {
    expect(pipe.transform('ADMINISTRADOR')).toBe('Administrador de plataforma');
    expect(pipe.transform('ADMIN_BARBERIA')).toBe('Administrador de sede');
    expect(pipe.transform('BARBERO')).toBe('Barbero');
    expect(pipe.transform('CLIENTE')).toBe('Cliente');
  });

  it('un código desconocido se devuelve tal cual (fallback)', () => {
    expect(pipe.transform('SUPERVISOR')).toBe('SUPERVISOR');
  });
});
