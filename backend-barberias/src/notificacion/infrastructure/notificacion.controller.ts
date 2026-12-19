import { Controller, Get, Query } from '@nestjs/common';
import { NotificacionService } from '../application/notificacion.service.js';
import { CurrentUser } from '../../iam/infrastructure/current-user.decorator.js';
import { Autenticado } from '../../iam/infrastructure/autenticado.decorator.js';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';
import { PaginacionDto } from '../../shared/paginacion/paginacion.js';

/**
 * GET /notificaciones/mis-notificaciones
 * E1-05: `@Autenticado` es aquí la política definitiva. La ruta devuelve las
 * notificaciones del propio solicitante, así que no hay rol que exigir.
 * El ADMINISTRADOR global también tiene acceso a sus notificaciones propias.
 */
@Controller('notificaciones')
export class NotificacionController {
  constructor(private readonly notificacionService: NotificacionService) {}

  /**
   * GET /notificaciones/mis-notificaciones?page=1&pageSize=25
   *
   * F8.1 · `page`/`pageSize` son OPCIONALES (25 por defecto, tope 100). La
   * respuesta sigue siendo el mismo array de siempre: quien no manda los
   * parámetros no ve cambiar el contrato, solo el tamaño máximo.
   */
  @Autenticado()
  @Get('mis-notificaciones')
  obtenerMisNotificaciones(
    @CurrentUser() user: UsuarioAutenticado,
    @Query() paginacion: PaginacionDto,
  ) {
    return this.notificacionService.listarNotificacionesUsuario(user.id, paginacion);
  }
}