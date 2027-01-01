import {
  Controller,
  Post,
  Get,
  Patch,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { ReservaService } from '../application/reserva.service.js';
import { CrearWalkInYCobrarService } from '../application/crear-walkin-y-cobrar.service.js';
import { CreateReservaDto } from '../application/dto/create-reserva.dto.js';
import { WalkInCobroDto } from '../application/dto/walk-in-cobro.dto.js';
import { RechazarReservaDto } from '../application/dto/rechazar-reserva.dto.js';
import { ReprogramarReservaDto } from '../application/dto/reprogramar-reserva.dto.js';
import { PropuestaHorarioExcepcionalDto } from '../application/dto/propuesta-horario-excepcional.dto.js';
import { CancelacionEspecialDto } from '../application/dto/cancelacion-especial.dto.js';
import { CurrentUser } from '../../iam/infrastructure/current-user.decorator.js';
import { CurrentBarberiaId } from '../../iam/infrastructure/current-barberia.decorator.js';
import { Roles } from '../../iam/infrastructure/roles.decorator.js';
import { RequireVerification } from '../../iam/infrastructure/require-verification.decorator.js';
import { VerificacionGuard } from '../../iam/infrastructure/verificacion.guard.js';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';
import { PaginacionDto } from '../../shared/paginacion/paginacion.js';

@Controller('shops/:shopId/appointments')
export class ReservaController {
  constructor(
    private readonly reservaService: ReservaService,
    private readonly walkInCobro: CrearWalkInYCobrarService,
  ) {}

  @Get('day')
  @Roles('ADMIN_BARBERIA', 'BARBERO', 'ADMINISTRADOR')
  obtenerAgenda(
    @CurrentBarberiaId() barberiaId: string,
    @Query('fecha') fecha: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    // E2-04: sin `fecha` el día por defecto lo resuelve el servicio con la zona
    // horaria de la SEDE, no el reloj UTC del servidor.
    return this.reservaService.obtenerAgendaDiaria(barberiaId, fecha, user);
  }

  /**
   * GET /shops/:shopId/appointments/mine?page=1&pageSize=25
   * Las reservas del propio cliente: el `clienteId` sale del token.
   *
   * F8.1 · `page`/`pageSize` son OPCIONALES (25 por defecto, tope 100). La
   * respuesta sigue siendo el mismo array: quien no manda los parámetros no ve
   * cambiar el contrato, solo el tamaño máximo.
   */
  /**
   * GET /shops/:shopId/appointments/pending-count
   * Contador de reservas que esperan decisión de la sede. El BARBERO raso
   * solo cuenta las suyas; la sede ve todas.
   */
  @Get('pending-count')
  @Roles('ADMIN_BARBERIA', 'BARBERO', 'ADMINISTRADOR')
  contarPendientes(
    @CurrentBarberiaId() barberiaId: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.contarReservasPendientes(barberiaId, user);
  }

  @Roles('CLIENTE')
  @Get('mine')
  obtenerMisReservas(
    @CurrentUser() user: UsuarioAutenticado,
    @Query() paginacion: PaginacionDto,
  ) {
    return this.reservaService.obtenerMisReservas(user.id, paginacion);
  }

  // E2-02: aquí vivía `PATCH /reservas/:id/estado`, un «pon el estado que
  // quieras» que escribía directo sobre `reservas.estado` sin comprobar el
  // grafo de §5.2 (H45). Se eliminó: los flujos de E3-03 a E3-08 son los caminos
  // válidos y cada uno trae sus condiciones (ventana de 30 min, motivo
  // obligatorio, bandera D17, revalidación del hueco), y el no presentado tiene
  // su propia ruta (`POST :id/inasistencia`). El único punto de escritura de
  // estado es ahora `ReservaService.cambiarEstado`, privado.

  /**
   * POST /reservas
   * Crear reserva desde el wizard del cliente (decisión 10 + E3-03).
   * Hasta E3-03 este alias lo compartía el walk-in de la pantalla de agenda,
   * y por eso declaraba los cuatro roles; con la ruta walk-in separada, el
   * alias vuelve a lo que es: la reserva del propio CLIENTE.
   *
   * V2.1 · `VerificacionGuard`: sin teléfono verificado no hay cupo. La
   * comprobación va en la creación —y no en el resto de la ruta— porque es el
   * único punto donde un usuario sin verificar puede ocupar agenda.
   */
  @Roles('CLIENTE')
  @RequireVerification()
  @UseGuards(VerificacionGuard)
  @Post()
  crearReserva(
    @CurrentBarberiaId() barberiaId: string,
    @Body() dto: CreateReservaDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.crearReserva(user.id, barberiaId, dto);
  }

  /**
   * POST /reservas/walk-in
   * Turno manual para un cliente sin app, creado desde la pantalla de agenda
   * (E3-03). Es el mismo servicio que el wizard, pero la ruta es aparte porque
   * el caminante SIEMPRE lleva barbero asignado (`walk-in-modal.component.ts`
   * lo exige en su formulario) y quien lo crea es el staff de la sede, nunca
   * un cliente. El decorador separa lo que hasta E3-03 eran dos pantallas
   * compartiendo UNA sola ruta con los cuatro roles.
   */
  @Roles('BARBERO', 'ADMIN_BARBERIA')
  @Post('walk-in')
  crearReservaWalkIn(
    @CurrentBarberiaId() barberiaId: string,
    @Body() dto: CreateReservaDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    // T-05 · `user.id` es el OPERADOR del mostrador, no el cliente: la ruta ya
    // está acotada al staff de la sede por `@Roles` y por el guard de vínculo,
    // así que el alta no puede pedirle además el vínculo de cliente.
    return this.reservaService.crearReserva(user.id, barberiaId, dto, {
      operadorDeSede: true,
    });
  }

  /**
   * POST /shops/:shopId/appointments/walk-in-pago
   * Fase 3 · cita directa cobrada en un solo paso.
   *
   * Existe porque el walk-in + cobro eran dos peticiones: si la segunda no
   * llegaba, quedaba una cita sin pagar y el arqueo descuadrado. Aquí ambas
   * escrituras comparten transacción SERIALIZABLE (ver el caso de uso) y el
   * mismo servicio de alta que el wizard, así que las reglas de agenda son una
   * sola.
   *
   * Solo la SEDE opera el mostrador: el barbero cobra lo suyo desde su agenda
   * (`POST /shops/:shopId/payments`), pero abrir una cita al vuelo y cobrarla es
   * una operación de caja.
   */
  @Roles('ADMIN_BARBERIA')
  @Post('walk-in-pago')
  crearWalkInYCobrar(
    @CurrentBarberiaId() barberiaId: string,
    @Body() dto: WalkInCobroDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.walkInCobro.ejecutar(
      user.id,
      barberiaId,
      dto.reserva,
      dto.metodoPago,
    );
  }

  /**
   * POST /reservas/cotizar (D44): cotización sin persistir. Devuelve bloque total, hora de fin, margen, precio total y desglose de servicios. El cálculo es puro (E2-05) y no escribe en la base de datos.
   * Declara los cuatro roles: el CLIENTE consume la cotización como paso previo a su propia reserva; el wizard del cliente y el modal de walk-in comparten este mismo blanco.
   */
  @Roles('CLIENTE', 'BARBERO', 'ADMIN_BARBERIA', 'ADMINISTRADOR')
  @Post('quote')
  async cotizar(@CurrentBarberiaId() barberiaId: string, @Body() dto: CreateReservaDto) {
    return this.reservaService.cotizar(barberiaId, dto);
  }

  /**
   * POST /reservas/:id/aceptar (E3-04)
   * Confirmar una solicitud MANUAL: `PENDIENTE → CONFIRMADA`. Solo el responsable
   * de la sede y el ADMINISTRADOR global (la decisión D02 aplicada a aceptar).
   * El `RolesGuard` acota la ruta al `barberiaId` del parámetro, así que un
   * admin de otra sede recibe 403 antes de llegar al servicio.
   */
  @Post(':id/accept')
  @Roles('BARBERO', 'ADMIN_BARBERIA')
  aceptarReserva(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) reservaId: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.aceptarReserva(barberiaId, reservaId, user);
  }

  /**
   * POST /reservas/:id/rechazar (E3-04)
   * `PENDIENTE → RECHAZADA` con `motivoCodigo` obligatorio del catálogo §5.5.
   * Mismos roles que aceptar.
   */
  @Post(':id/reject')
  @Roles('BARBERO', 'ADMIN_BARBERIA')
  rechazarReserva(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) reservaId: string,
    @Body() dto: RechazarReservaDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.rechazarReserva(barberiaId, reservaId, dto, user);
  }

  /**
   * POST /reservas/:id/cancelar (E3-05)
   * Cancelación manual de una reserva vigente: `→ CANCELADA`. La declaran los
   * tres roles porque el CLIENTE dueño cancela lo suyo y la sede cancela por
   * teléfono o mostrador; la pertenencia de la reserva (que el guard no puede
   * ver) la valida el servicio, que exige que sea suya cuando no hay rol de
   * sede. Cancela el job de expiración y audita `RESERVA_CANCELADA`.
   */
  @Post(':id/cancel')
  @Roles('CLIENTE', 'BARBERO', 'ADMIN_BARBERIA')
  cancelarReserva(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) reservaId: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.cancelarReserva(barberiaId, reservaId, user);
  }

  /**
   * PATCH /reservas/:id/reprogramar (E3-06)
   * Mover una reserva vigente a otro bloque horario: `→` mismo estado, nueva
   * fecha y rango. Es una decisión de la SEDE —igual que aceptar, rechazar o
   * marcar el no presentado— y no del barbero: el `RolesGuard` la acota al
   * `barberiaId` del parámetro, así que un admin de otra sede recibe 403 antes de
   * llegar al servicio. El CLIENTE no reprograma por su cuenta: la vía del cliente
   * es la propuesta de horario con sus 10 minutos de ventana (§5.4 / E3-06 del
   * backlog), que todavía no existe.
   */
  @Patch(':id/reschedule')
  @Roles('BARBERO', 'ADMIN_BARBERIA')
  reprogramarReserva(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) reservaId: string,
    @Body() dto: ReprogramarReservaDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.reprogramarReserva(barberiaId, reservaId, dto, user);
  }

  /**
   * POST /reservas/:id/cancelacion-especial (E3-08/D17)
   * Cancelación fuera de la ventana de los 30 minutos, resuelta por la SEDE con
   * motivo obligatorio del catálogo §5.5. Solo el responsable de la sede y el
   * ADMINISTRADOR global; el `RolesGuard` la acota al `barberiaId` del parámetro.
   */
  @Post(':id/special-cancellation')
  @Roles('BARBERO', 'ADMIN_BARBERIA')
  cancelacionEspecial(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) reservaId: string,
    @Body() dto: CancelacionEspecialDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.cancelacionEspecial(barberiaId, reservaId, dto, user);
  }

  /**
   * POST /reservas/:id/proponer-horario (E3-08/D18)
   * El CLIENTE dueño propone un bloque nuevo para su cita. No ocupa agenda: deja
   * una propuesta PENDIENTE con 10 minutos de ventana que la sede resuelve.
   */
  @Post(':id/propose-time')
  @Roles('CLIENTE')
  proponerHorario(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) reservaId: string,
    @Body() dto: ReprogramarReservaDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.proponerHorario(barberiaId, reservaId, dto, user);
  }

  /**
   * POST /reservas/:id/propuesta-horario/aceptar (E3-08/D18)
   * La sede acepta la propuesta: mueve la cita tras revalidar el hueco bajo el
   * lock de la sede. Mismos roles que la reprogramación directa.
   */
  @Post(':id/proposed-time/accept')
  @Roles('BARBERO', 'ADMIN_BARBERIA')
  aceptarPropuestaHorario(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) reservaId: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.aceptarPropuestaHorario(barberiaId, reservaId, user);
  }

  /**
   * POST /reservas/:id/propuesta-horario/rechazar (E3-08/D18)
   * La sede rechaza la propuesta sin mover la cita.
   */
  @Post(':id/proposed-time/reject')
  @Roles('BARBERO', 'ADMIN_BARBERIA')
  rechazarPropuestaHorario(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) reservaId: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.rechazarPropuestaHorario(barberiaId, reservaId, user);
  }

  /**
   * GET /shops/:shopId/appointments/proposals/pending (H-03)
   * Bandeja dedicada: SOLO las propuestas de horario en estado PENDIENTE de la
   * sede, con la cita actual, el bloque propuesto y la ventana de expiración.
   * Declarada antes de `:id` para que la ruta no la capture el detalle.
   */
  // 23 dic 2026 · el ADMINISTRADOR global lee la bandeja en solo lectura;
  // aceptar o rechazar sigue siendo solo de la sede.
  @Get('proposals/pending')
  @Roles('BARBERO', 'ADMIN_BARBERIA', 'ADMINISTRADOR')
  listarPropuestasHorarioPendientes(
    @CurrentBarberiaId() barberiaId: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.listarPropuestasHorarioPendientes(barberiaId, user);
  }

  /**
   * POST /shops/:shopId/appointments/exceptional-proposals
   * El CLIENTE solicita una cita nueva en un horario excepcional (fuera del
   * horario normal). No crea la cita: deja una propuesta PENDIENTE que la sede
   * aprueba o rechaza.
   */
  @Post('exceptional-proposals')
  @Roles('CLIENTE')
  @RequireVerification()
  @UseGuards(VerificacionGuard)
  proponerHorarioExcepcionalNuevo(
    @CurrentBarberiaId() barberiaId: string,
    @Body() dto: PropuestaHorarioExcepcionalDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.proponerHorarioExcepcionalNuevo(barberiaId, dto, user);
  }

  /**
   * POST /shops/:shopId/appointments/:id/propose-exceptional-time
   * El CLIENTE propone mover su cita a un horario excepcional.
   */
  @Post(':id/propose-exceptional-time')
  @Roles('CLIENTE')
  proponerHorarioExcepcionalExistente(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) reservaId: string,
    @Body() dto: PropuestaHorarioExcepcionalDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.proponerHorarioExcepcionalExistente(
      barberiaId,
      reservaId,
      dto,
      user,
    );
  }

  /**
   * POST /shops/:shopId/appointments/proposals/:proposalId/exceptional/accept
   * La sede aprueba una solicitud de horario excepcional.
   */
  @Post('proposals/:proposalId/exceptional/accept')
  @Roles('BARBERO', 'ADMIN_BARBERIA')
  aceptarPropuestaExcepcional(
    @CurrentBarberiaId() barberiaId: string,
    @Param('proposalId', ParseUUIDPipe) propuestaId: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.aceptarPropuestaExcepcional(barberiaId, propuestaId, user);
  }

  /**
   * POST /shops/:shopId/appointments/proposals/:proposalId/exceptional/reject
   * La sede rechaza una solicitud de horario excepcional.
   */
  @Post('proposals/:proposalId/exceptional/reject')
  @Roles('BARBERO', 'ADMIN_BARBERIA')
  rechazarPropuestaExcepcional(
    @CurrentBarberiaId() barberiaId: string,
    @Param('proposalId', ParseUUIDPipe) propuestaId: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.rechazarPropuestaExcepcional(barberiaId, propuestaId, user);
  }

  /**
   * POST /shops/:shopId/appointments/proposals/:proposalId/withdraw
   * El cliente retira su solicitud de horario excepcional.
   */
  @Post('proposals/:proposalId/withdraw')
  @Roles('CLIENTE')
  retirarPropuestaExcepcional(
    @CurrentBarberiaId() barberiaId: string,
    @Param('proposalId', ParseUUIDPipe) propuestaId: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.retirarPropuestaExcepcional(barberiaId, propuestaId, user);
  }

  @Get(':id')
  @Roles('ADMIN_BARBERIA', 'BARBERO', 'CLIENTE') // SEC-E2: requiere rol en la barbería del parámetro
  obtenerDetalle(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) reservaId: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.obtenerDetalleReserva(barberiaId, reservaId, user);
  }

  /**
   * POST /reservas/:id/inasistencia
   * Marcar una reserva como no presentada (D02): del responsable de la sede y
   * del ADMINISTRADOR global.
   */
  @Post(':id/no-show')
  @Roles('BARBERO', 'ADMIN_BARBERIA')
  marcarInasistencia(
    @CurrentBarberiaId() barberiaId: string,
    @Param('id', ParseUUIDPipe) reservaId: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.reservaService.marcarInasistencia(barberiaId, reservaId, user.id);
  }
}  

