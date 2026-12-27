import { Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Autenticado } from '../../iam/infrastructure/autenticado.decorator.js';
import { CurrentUser } from '../../iam/infrastructure/current-user.decorator.js';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';
import { PushService, type SuscripcionPushDto } from '../application/push.service.js';

/**
 * Push real · rutas del propio usuario autenticado.
 *
 * La clave pública VAPID no es secreta (el navegador la necesita para
 * suscribirse); las claves privadas nunca salen del backend.
 */
@Controller('notificaciones/push')
export class PushController {
  constructor(private readonly pushService: PushService) {}

  @Autenticado()
  @Get('clave-publica')
  clavePublica() {
    return {
      publicKey: this.pushService.clavePublica(),
      configurado: this.pushService.configurado(),
    };
  }

  @Autenticado()
  @Post('suscribir')
  @HttpCode(HttpStatus.CREATED)
  suscribir(@CurrentUser() user: UsuarioAutenticado, @Body() dto: SuscripcionPushDto) {
    return this.pushService.suscribir(user.id, dto);
  }

  @Autenticado()
  @Post('desuscribir')
  @HttpCode(HttpStatus.OK)
  desuscribir(
    @CurrentUser() user: UsuarioAutenticado,
    @Body() body: { endpoint?: string },
  ) {
    return this.pushService.desuscribir(user.id, body?.endpoint ?? '');
  }
}
