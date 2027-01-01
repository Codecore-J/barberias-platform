/**
 * Plan «reserva en cola y hora exacta» · texto visible de la hora de una cita.
 *
 * En Mis reservas una cita en cola nunca debe parecer una hora exacta: dice
 * «En cola, hora estimada HH:mm» para que el cliente sepa que puede cambiar.
 */
export function etiquetaHoraReserva(
  modalidad: string | null | undefined,
  hora: string,
): string {
  if (modalidad === 'COLA') return `En cola, hora estimada ${hora}`;
  return `${hora} h`;
}
