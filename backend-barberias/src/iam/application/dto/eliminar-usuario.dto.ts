import { IsOptional, IsString, MaxLength } from 'class-validator';

export class EliminarUsuarioDto {
  @IsOptional()
  @IsString()
  @MaxLength(150, { message: 'La confirmación no puede superar los 150 caracteres.' })
  password?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150, { message: 'La confirmación no puede superar los 150 caracteres.' })
  confirmacion?: string;
}
