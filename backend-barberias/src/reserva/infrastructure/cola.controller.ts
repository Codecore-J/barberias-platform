import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ColaService } from '../application/cola.service.js';
import { CrearReservaColaDto, PausaColaDto, RetrasoColaDto } from '../application/dto/cola.dto.js';
import { CurrentUser } from '../../iam/infrastructure/current-user.decorator.js';
import { CurrentBarberiaId } from '../../iam/infrastructure/current-barberia.decorator.js';
import { Roles } from '../../iam/infrastructure/roles.decorator.js';
import { RequireVerification } from '../../iam/infrastructure/require-verification.decorator.js';
import { VerificacionGuard } from '../../iam/infrastructure/verificacion.guard.js';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';

/**
 * Plan «reserva en cola y hora exacta» · cola por barbero y día.
 *
 * Se registra ANTES que `ReservaController` para que `GET .../queue` no lo
 * capture `GET .../:id`.
 */
@Controller('shops/:shopId/appointments/queue')
export class ColaController {
  constructor(private readonly colaService: ColaService) {}

  /** Estimación de hora para el wizard del cliente (solo hoy). */
  @Roles('CLIENTE', 'BARBERO', 'ADMIN_BARBERIA', 'ADMINISTRADOR')
  @Get('estimate')
  estimar(
    @CurrentBarberiaId() barberiaId: string,
    @Query('barberoId', new ParseUUIDPipe({ optional: true })) barberoId?: string,
    @Query('fecha') fecha?: string,
    @Query('duracionMinutos') duracionMinutos?: string,
  ) {
    const duracion = duracionMinutos ? parseInt(duracionMinutos, 10) : 30;
    if (!barberoId) {
      return {
        disponible: false,
        motivo: 'Elige un barbero para entrar en cola.',
        horaEstimada: null,
        posicion: null,
        pausada: false,
      };
    }
    return this.colaService.estimarParaCliente(
      barberiaId,
      barberoId,
      fecha ?? '',
      Number.isFinite(duracion) && duracion > 0 ? duracion : 30,
    );
  }

  /** Alta de la reserva en cola (mismo día, máximo 3 por barbero). */
  @Roles('CLIENTE')
  @RequireVerification()
  @UseGuards(VerificacionGuard)
  @Post()
  crear(
    @CurrentBarberiaId() barberiaId: string,
    @Body() dto: CrearReservaColaDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.colaService.crearEnCola(user.id, barberiaId, dto);
  }

  /** Cola del día por barbero (agenda del admin y del barbero). */
  @Roles('BARBERO', 'ADMIN_BARBERIA', 'ADMINISTRADOR')
  @Get()
  listar(
    @CurrentBarberiaId() barberiaId: string,
    @CurrentUser() user: UsuarioAutenticado,
    @Query('fecha') fecha?: string,
  ) {
    return this.colaService.listarColaDelDia(barberiaId, fecha, user);
  }

  @Roles('BARBERO', 'ADMIN_BARBERIA')
  @Post('delay')
  retraso(
    @CurrentBarberiaId() barberiaId: string,
    @Body() dto: RetrasoColaDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.colaService.registrarRetraso(barberiaId, dto, user);
  }

  @Roles('BARBERO', 'ADMIN_BARBERIA')
  @Post('pause')
  pausa(
    @CurrentBarberiaId() barberiaId: string,
    @Body() dto: PausaColaDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.colaService.pausarCola(barberiaId, dto, user);
  }

  @Roles('BARBERO', 'ADMIN_BARBERIA')
  @Post(':id/start')
  empezar(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.colaService.iniciarAtencion(barberiaId, id, user);
  }

  @Roles('BARBERO', 'ADMIN_BARBERIA')
  @Post(':id/finish')
  terminar(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.colaService.terminarAtencion(barberiaId, id, user);
  }

  @Roles('BARBERO', 'ADMIN_BARBERIA')
  @Post(':id/to-exact')
  aHoraExacta(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.colaService.pasarAExacta(barberiaId, id, user);
  }
}
