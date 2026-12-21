import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { JwtPayload, UsuarioAutenticado } from '../domain/jwt.interface.js';
import { getJwtSecret } from '../iam.config.js';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly prisma: PrismaService) {
    super({
      // El token se extrae del header: Authorization: Bearer <token>
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: getJwtSecret(),
    });
  }

  /**
   * Se ejecuta en cada request protegido.
   * Verifica que el usuario siga existiendo y esté ACTIVO.
   * Carga en tiempo real los roles asignados con su respectivo scope de barbería.
   */
  async validate(payload: JwtPayload): Promise<UsuarioAutenticado> {
    const usuario = await this.prisma.usuario.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        nombreCompleto: true,
        correo: true,
        telefono: true,
        cedula: true,
        estadoCuenta: true,
        creadoAt: true,
        // D24/E4-03-5: la versión del token se compara en cada petición.
        tokenVersion: true,
        // V2.1: las banderas de verificación OTP se leen aquí, en cada
        // petición, para que `VerificacionGuard` no dependa de lo que el
        // cliente tuviera en el token al entrar sesión.
        telefonoVerificado: true,
        correoVerificado: true,
        usuarioRoles: {
          where: { estado: 'ACTIVO' },
          select: {
            barberiaId: true,
            rol: {
              select: {
                nombre: true,
                ambito: true,
              },
            },
          },
        },
      },
    });

    if (!usuario || usuario.estadoCuenta !== 'ACTIVO') {
      throw new UnauthorizedException(
        'La sesión no es válida o la cuenta está inactiva.',
      );
    }

    // D24 (E4-03/5): un token firmado con una versión anterior a la vigente ya no
    // vale. Es lo que cierra las sesiones de verdad al suspender una cuenta: el
    // rechazo por `estadoCuenta` desaparecería al reactivarla, este no. Un token
    // sin `tv` es de antes de la migración y se lee como versión 0.
    if ((payload.tv ?? 0) !== usuario.tokenVersion) {
      throw new UnauthorizedException(
        'La sesión no es válida o la cuenta está inactiva.',
      );
    }

    const rolesDetallados = usuario.usuarioRoles.map((ur) => ({
      nombre: ur.rol.nombre,
      barberiaId: ur.barberiaId,
      ambito: ur.rol.ambito,
    }));

    const rolesUnicos = Array.from(
      new Set(usuario.usuarioRoles.map((ur) => ur.rol.nombre)),
    );

    // I-01 · los roles salen SIEMPRE de los vínculos ACTIVOS de la base, nunca
    // del claim del token. El `?? payload.roles` que había aquí resucitaba un
    // rol que ya no existe en `usuario_roles`: si el vínculo se desactivaba o se
    // borraba (traspaso de responsable) y el usuario se quedaba sin ninguno
    // activo, `rolesUnicos` venía vacío y volvía a entrar `ADMIN_BARBERIA` desde
    // el token, con `RolesGuard` tomando la rama de roles globales. Un conjunto
    // vacío es la respuesta correcta: sin vínculos activos no hay rol que
    // ejercer, y las rutas con `@Roles` fallan cerradas.
    return {
      id: usuario.id,
      nombreCompleto: usuario.nombreCompleto,
      correo: usuario.correo,
      telefono: usuario.telefono ?? undefined,
      cedula: usuario.cedula,
      estadoCuenta: usuario.estadoCuenta,
      creadoAt: usuario.creadoAt,
      roles: rolesUnicos,
      rolesDetallados,
      telefonoVerificado: usuario.telefonoVerificado,
      correoVerificado: usuario.correoVerificado,
    };
  }
}
