/**
 * Etiqueta de calendario `YYYY-MM-DD` del día de HOY en la zona del navegador.
 *
 * `new Date().toISOString().slice(0, 10)` devuelve el día en UTC: a partir de
 * las 20:00 en Santo Domingo (UTC-4) ya es el día siguiente, así que la agenda
 * y los filtros mostraban mañana y no los turnos de hoy.
 */
export function fechaLocalISO(fecha: Date = new Date()): string {
  const anio = String(fecha.getFullYear()).padStart(4, '0');
  const mes = String(fecha.getMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}
