import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';

const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Plan «reserva en cola y hora exacta» · alta de una reserva en cola.
 *
 * La hora no la elige el cliente: el servidor calcula la hora estimada real a
 * partir de la cola del barbero para hoy.
 */
export class CrearReservaColaDto {
  @IsDateString()
  fecha: string;

  @IsUUID('4')
  barberoId: string;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty({ message: 'serviciosIds no puede ir vacío si se envía' })
  @IsUUID('4', { each: true })
  serviciosIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty({ message: 'serviciosBarberoIds no puede ir vacío si se envía' })
  @IsUUID('4', { each: true })
  serviciosBarberoIds?: string[];

  @IsOptional()
  @IsUUID('4')
  comboId?: string;

  @IsNumber()
  @Min(0, { message: 'El precio total esperado no puede ser negativo' })
  precioTotalEsperado: number;
}

/** Sumar minutos de retraso a la cola de un barbero. */
export class RetrasoColaDto {
  @IsUUID('4')
  barberoId: string;

  @IsInt()
  @Min(1, { message: 'minutos debe ser >= 1' })
  @Max(240, { message: 'minutos debe ser <= 240' })
  minutos: number;

  @IsOptional()
  @IsString()
  @Matches(FECHA_ISO, { message: 'fecha debe tener formato YYYY-MM-DD' })
  fecha?: string;
}

/** Pausar o reanudar la cola de un barbero para un día. */
export class PausaColaDto {
  @IsUUID('4')
  barberoId: string;

  @IsBoolean()
  pausada: boolean;

  @IsOptional()
  @IsString()
  @Matches(FECHA_ISO, { message: 'fecha debe tener formato YYYY-MM-DD' })
  fecha?: string;
}
