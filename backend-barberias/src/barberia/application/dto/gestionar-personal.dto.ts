import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export const ROLES_PERSONAL_SEDE = ['BARBERO', 'ADMIN_BARBERIA'] as const;
export type RolPersonalSede = (typeof ROLES_PERSONAL_SEDE)[number];

export class InvitarPersonalDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  nombreCompleto!: string;

  @IsEmail()
  @MaxLength(150)
  correo!: string;

  /**
   * Teléfono local: exactamente 10 dígitos, sin separadores.
   *
   * Se valida como texto (`@IsString`) y no como número a propósito: convertir
   * a `number` es lo que produjo los valores `600NaN2222` que había que limpiar
   * en la base. El mensaje es explícito porque el genérico de `@Matches` no dice
   * al usuario qué formato se espera.
   */
  @IsString({ message: 'El teléfono debe enviarse como texto.' })
  @IsNotEmpty({ message: 'El teléfono es obligatorio.' })
  @Matches(/^\d{10}$/, {
    message: 'El teléfono debe tener exactamente 10 dígitos numéricos, sin separadores.',
  })
  telefono!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/)
  password!: string;

  @IsIn([...ROLES_PERSONAL_SEDE])
  rolNombre!: RolPersonalSede;

  /**
   * Fase 1 · cuenta dual (dueño que corta pelo).
   *
   * Invitar como `BARBERO` a una cuenta que ya administra la sede retiraba su
   * rol de administrador sin avisar (`update` del `rolId`). Sin este flag la
   * operación responde 409 `ADMIN_NO_SE_DEGRADA`; con `true` se AÑADE el vínculo
   * de barbero y el de administrador se conserva —el modelo lo permite porque la
   * unicidad de `usuario_roles` es `(usuario, rol, sede)`, no `(usuario, sede)`—.
   */
  @IsOptional()
  @IsBoolean()
  conservarRolAdministrador?: boolean;

  /**
   * Fase 2 · segunda confirmación: si la sede ya tiene un administrador activo,
   * la primera invitación responde 409 `SEDE_YA_TIENE_ADMIN`. Reenviarla con
   * este flag en `true` degrada al administrador anterior (vínculo INACTIVO,
   * cuenta intacta) y crea/activa el nuevo.
   */
  @IsOptional()
  @IsBoolean()
  reemplazarAdminActual?: boolean;
}

/**
 * I-06 · cambio de rol y de estado del personal de una sede.
 *
 * Los dos campos son OPCIONALES por separado (al menos uno debe llegar, y lo
 * valida el servicio): apagar a un miembro y cambiarle el rol son operaciones
 * distintas, y exigir `rolNombre` para «Cambiar Estado» obligaba al cliente a
 * reenviar un rol que no quería tocar —y a fallar con 400 si lo omitía—.
 *
 * Revocar el acceso NO es asignar `CLIENTE`: los roles de sede viven en
 * `usuario_roles` con su `barberiaId`, y el rol base `CLIENTE` es GLOBAL (sin
 * sede). Revocar es `DELETE /shops/:shopId/staff/:userId`, que borra el vínculo.
 */
export class ActualizarPersonalDto {
  @IsOptional()
  @IsIn(['ACTIVO', 'INACTIVO'])
  estado?: 'ACTIVO' | 'INACTIVO';

  @IsOptional()
  @IsIn([...ROLES_PERSONAL_SEDE])
  rolNombre?: RolPersonalSede;

  @IsOptional()
  @IsBoolean()
  quitarRolBarbero?: boolean;

  @IsOptional()
  @IsBoolean()
  conservarRolAdministrador?: boolean;
}
