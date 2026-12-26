import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { AnalyticsService } from '../application/analytics.service.js';
import { AnalyticsQueryDto } from '../dto/analytics-query.dto.js';
import { CurrentUser } from '../../iam/infrastructure/current-user.decorator.js';
import { Roles } from '../../iam/infrastructure/roles.decorator.js';
import { RolesGuard } from '../../iam/infrastructure/roles.guard.js';
import { JwtAuthGuard } from '../../iam/infrastructure/jwt-auth.guard.js';
import { VinculoBarberiaGuard } from '../../iam/infrastructure/vinculo-barberia.guard.js';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';
import { ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR, esAdministradorGlobal } from '../../iam/domain/roles.js';
import { nombreArchivoCsv } from '../domain/analytics-csv.js';

@Controller('shops/:shopId/analytics')
@UseGuards(JwtAuthGuard, RolesGuard, VinculoBarberiaGuard)
@Roles(ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR)
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get()
  async getAnalytics(
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Query() query: AnalyticsQueryDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    this.verificarAcceso(user, shopId);
    return this.analyticsService.getShopAnalytics(shopId, query.desde, query.hasta);
  }

  /**
   * Paso 13 · descarga del reporte. El `RolesGuard` ya deja fuera a BARBERO y
   * CLIENTE; esta comprobación evita que el ADMIN_BARBERIA de otra sede
   * descargue el balance ajeno pasando un `shopId` que no es el suyo.
   */
  @Roles(ROL_ADMIN_BARBERIA)
  @Get('export')
  // Rate limiting (SEC-02): 10 descargas por minuto. La exportación NO usa el
  // caché de analíticas (serializa a CSV y abre el flujo de respuesta), así que
  // una ráfaga contra esta ruta es una lectura completa de reservas y pagos por
  // petición: es el DoS más barato que existe y el más difícil de detectar.
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  async exportCsv(
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Query() query: AnalyticsQueryDto,
    @CurrentUser() user: UsuarioAutenticado,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    this.verificarAcceso(user, shopId);
    const { csv, nombreSede, fecha } = await this.analyticsService.getShopAnalyticsCsv(
      shopId,
      query.desde,
      query.hasta,
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${nombreArchivoCsv(nombreSede, fecha)}"`,
    );
    return csv;
  }

  private verificarAcceso(user: UsuarioAutenticado, shopId: string): void {
    // 26 dic 2026 · el ADMINISTRADOR global supervisa en solo lectura: entra
    // por la regla global y no exige vínculo de sede. El ADMIN_BARBERIA de la
    // sede sigue siendo el dueño de la analítica.
    if (esAdministradorGlobal(user)) {
      return;
    }

    // F1 / T-37 · el `barberiaId` nulo NO es comodín. Antes, `|| !rol.barberiaId`
    // hacía que una fila ADMIN_BARBERIA sin sede —el caso corrupto que E1-04
    // describe— abriera las analíticas de CUALQUIER sede. Un rol de ámbito
    // BARBERIA sin sede no concede alcance: la comparación es estricta.
    const esAdminDeEsta =
      user?.rolesDetallados?.some(
        (rol: any) => rol.nombre === ROL_ADMIN_BARBERIA && rol.barberiaId === shopId,
      ) ?? false;

    if (!esAdminDeEsta) {
      throw new ForbiddenException(
        'No tienes permisos para ver las analíticas de esta barbería.',
      );
    }
  }
}
