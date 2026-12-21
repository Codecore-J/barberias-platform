import { Transform } from 'class-transformer';
import { PhoneNotRepetitive } from '../../../shared/phone.validator.js';
import {
  CedulaDominicana,
  TelefonoDominicano,
  normalizarTelefonoRD,
} from '../../../shared/identidad.validator.js';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class RegisterDto {
  @IsString()
  @IsNotEmpty({ message: 'El nombre completo es obligatorio.' })
  @MaxLength(150, { message: 'El nombre no puede superar los 150 caracteres.' })
  nombreCompleto: string;

  @IsEmail({}, { message: 'El correo electrónico no tiene un formato válido.' })
  @MaxLength(150, { message: 'El correo no puede superar los 150 caracteres.' })
  correo: string;

  /**
   * 20 dic 2026 · el registro ya no pide teléfono: el código de verificación
   * viaja por correo. Si un cliente antiguo lo sigue enviando, se acepta y se
   * valida con el mismo formato dominicano; si viene vacío, queda NULL.
   */
  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const limpio = value.trim();
    if (limpio === '') return undefined;
    return normalizarTelefonoRD(limpio);
  })
  @PhoneNotRepetitive()
  @TelefonoDominicano()
  telefono?: string;

  /**
   * La cédula es OPCIONAL (esquema: `usuarios.cedula` NULLABLE con índice único
   * parcial `WHERE cedula IS NOT NULL`). Un turista o residente extranjero sin
   * cédula dominicana debe poder registrarse; si la escribe, son exactamente 11
   * dígitos numéricos.
   *
   * El `@Transform` es imprescindible: el formulario manda `""` cuando el campo
   * queda vacío, y sin normalizarlo a `undefined` fallaría `@Matches` y, peor,
   * dos usuarios sin cédula colisionarían en el índice único al guardar `""`.
   */
  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const limpia = value.replace(/\D/g, '');
    return limpia === '' ? undefined : limpia;
  })
  @CedulaDominicana()
  cedula?: string;

  /**
   * La contraseña nunca se guarda en texto plano.
   * El servicio aplica bcrypt antes de persistir.
   * Mínimo 8 caracteres, debe incluir al menos una letra y un número.
   */
  @IsString()
  @MinLength(8, { message: 'La contraseña debe tener al menos 8 caracteres.' })
  @MaxLength(72, { message: 'La contraseña no puede superar los 72 caracteres.' })
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/, {
    message: 'La contraseña debe contener al menos una letra y un número.',
  })
  password: string;
}
