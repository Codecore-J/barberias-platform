import {
  IsArray,
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

/**
 * Propuesta de un horario EXCEPCIONAL: una hora que queda fuera del horario
 * normal de la sede o del barbero, sujeta a aprobación de la sede.
 *
 * - Para una cita ya existente solo viajan fecha y rango (los servicios están
 *   congelados en la reserva).
 * - Para una cita nueva viajan además los servicios/catálogo y el barbero, para
 *   que la sede pueda crear la cita al aprobar. El backend recalcula precio y
 *   duración desde el catálogo; `precioTotalEsperado` es solo informativo.
 */
export class PropuestaHorarioExcepcionalDto {
  @IsDateString()
  fecha: string;

  @IsString()
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/, { message: 'horaInicio debe estar en formato HH:mm' })
  horaInicio: string;

  @IsString()
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/, { message: 'horaFin debe estar en formato HH:mm' })
  horaFin: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  nota?: string;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  serviciosIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  serviciosBarberoIds?: string[];

  @IsOptional()
  @IsUUID('4')
  comboId?: string;

  @IsOptional()
  @IsUUID('4')
  barberoId?: string;

  @IsOptional()
  nombreInvitado?: string;
}