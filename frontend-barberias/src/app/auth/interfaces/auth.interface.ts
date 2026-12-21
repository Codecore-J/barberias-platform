export interface UsuarioResponseDto {
  id: string;
  correo: string;
  nombreCompleto: string;
  telefono?: string | null;
  cedula?: string | null;
  estadoCuenta: string;
  creadoAt?: string | Date | null;
  roles: string[];
  // V2.1 · verificación OTP. `auth.guard` los usa para redirigir a
  // /auth/verify antes de dejar entrar en el panel.
  telefonoVerificado?: boolean;
  correoVerificado?: boolean;
}

/** V2.1 · canal de un código OTP: por defecto CORREO; TELEFONO sigue disponible. */
export type TipoOtp = 'TELEFONO' | 'CORREO';

export interface SendOtpResponseDto {
  mensaje: string;
  expiraEn: string;
}

export interface VerifyOtpResponseDto {
  verificado: boolean;
  tipo: TipoOtp;
}

/**
 * T-21 · corrección del contacto de una cuenta que aún no verificó ese canal.
 * El correo mal tecleado es el caso real desde que la verificación va por correo.
 */
export interface UpdateContactDto {
  telefono?: string;
  correo?: string;
}

export interface UpdateContactResponseDto {
  mensaje: string;
  telefono: string | null;
  correo: string;
  /** Canales cuyo código anterior quedó anulado: son los que hay que reenviar. */
  canalesInvalidados: TipoOtp[];
}

// E3-contrato: `password` es OBLIGATORIO, igual que en el backend
// (RegisterDto: @IsString @MinLength(8) @Matches letra+número;
// LoginDto: @IsNotEmpty). Marcarlo opcional daba una falsa seguridad de tipos.
export interface RegisterDto {
  correo: string;
  password: string;
  nombreCompleto: string;
  cedula?: string | null;
}

export interface LoginDto {
  correo: string;
  password: string;
}

export interface AuthResponseDto {
  accessToken: string;
  usuario: UsuarioResponseDto;
}

