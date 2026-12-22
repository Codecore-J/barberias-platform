import { PhoneNotRepetitive } from '../../../shared/phone.validator.js';
import {
  IsString,
  IsOptional,
  MinLength,
  MaxLength,
  IsNotEmpty,
  Matches,
  IsNumber,
  Min,
  Max,
  IsUUID,
  ValidateIf,
} from 'class-validator';

export class CreateBarberiaDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(150)
  nombre: string;

  @IsString()
  @IsOptional()
  @MaxLength(1000)
  descripcion?: string;

  /** Formato local: exactamente 10 dígitos numéricos, sin separadores. */
  @IsString()
  @IsNotEmpty()
  @PhoneNotRepetitive()
  @Matches(/^\d{10}$/, {
    message: 'El teléfono debe tener exactamente 10 dígitos numéricos.',
  })
  telefono: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  ubicacion: string;

  /**
   * F6 / T-62 · coordenadas de la sede. OBLIGATORIAS al crear.
   *
   * Se declaran opcionales en el DTO a propósito: el contrato de la fase pide
   * **422** cuando faltan (regla de negocio), y un `class-validator` obligatorio
   * devolvería 400 desde el `ValidationPipe` antes de que el servicio pueda
   * explicar qué falta. Aquí solo se valida el TIPO y el RANGO; la presencia la
   * exige `BarberiasService.create` con `COORDENADAS_REQUERIDAS`.
   *
   * La provincia y el municipio los deduce el backend con Nominatim a partir de
   * estas coordenadas. El cliente NO los envía: el DTO no los declara, así que
   * `forbidNonWhitelisted` rechaza cualquier intento de imponerlos.
   */
  @IsOptional()
  @IsNumber({}, { message: 'La latitud debe ser un número decimal.' })
  @Min(-90)
  @Max(90)
  latitud?: number;

  @IsOptional()
  @IsNumber({}, { message: 'La longitud debe ser un número decimal.' })
  @Min(-180)
  @Max(180)
  longitud?: number;

  /**
   * Respaldo usado SOLO si la geocodificación no está disponible: la provincia
   * que el formulario ya confirmó (T-66). Cuando Nominatim responde, el
   * backend ignora estos valores y usa los del proveedor.
   */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  divisionNivel1?: string;

  /** Respaldo de municipio cuando la geocodificación no está disponible. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  divisionNivel2?: string;

  /**
   * ADMIN_BARBERIA que administrará la sede nueva. OPCIONAL: la sede puede
   * crearse sin administrador asignado y asignarlo después. Si se envía, debe
   * ser un usuario con rol ADMIN_BARBERIA activo.
   */
  @IsOptional()
  @IsString()
  @ValidateIf((o) => !!o?.adminBarberiaId)
  @IsUUID('4', { message: 'adminBarberiaId debe ser un UUID válido.' })
  adminBarberiaId?: string;
}
