import { Controller, Get, Query } from '@nestjs/common';
import { Autenticado } from '../iam/infrastructure/autenticado.decorator.js';
import { CurrentUser } from '../iam/infrastructure/current-user.decorator.js';
import type { UsuarioAutenticado } from '../iam/domain/jwt.interface.js';
import { SincronizacionService } from './sincronizacion.service.js';

/**
 * GET /sincronizacion/revision?barberiaId=...
 *
 * Firma barata que el frontend compara para refrescar las pantallas sin
 * recargar la página ni multiplicar peticiones.
 */
@Controller('sincronizacion')
export class SincronizacionController {
  constructor(private readonly sincronizacionService: SincronizacionService) {}

  @Autenticado()
  @Get('revision')
  async revision(
    @CurrentUser() user: UsuarioAutenticado,
    @Query('barberiaId') barberiaId?: string,
  ) {
    return {
      revision: await this.sincronizacionService.revision(user, barberiaId),
    };
  }
}
