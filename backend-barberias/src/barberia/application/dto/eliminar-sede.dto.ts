import { IsOptional, IsString, MaxLength } from 'class-validator';

export class EliminarSedeDto {
  @IsOptional()
  @IsString()
  @MaxLength(150)
  password?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  confirmacion?: string;
}
