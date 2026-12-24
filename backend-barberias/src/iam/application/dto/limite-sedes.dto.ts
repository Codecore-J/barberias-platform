import { IsInt, IsNotEmpty, IsOptional, IsString, Min, ValidateIf } from 'class-validator';

export class ActualizarLimiteSedesDto {
  @IsInt()
  @Min(1)
  limite: number;

  @IsString()
  @IsNotEmpty()
  motivo: string;

  @IsString()
  @IsNotEmpty()
  password: string;

  @IsOptional()
  @ValidateIf((o) => o.expiraAt !== undefined && o.expiraAt !== null)
  @IsString()
  expiraAt?: string | null;
}