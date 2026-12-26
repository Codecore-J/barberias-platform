import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Patch,
  Delete,
  Query,
  UploadedFile,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { BarberiaService } from '../application/barberia.service.js';
import { AnalyticsService } from '../../analytics/application/analytics.service.js';
import { AnalyticsQueryDto } from '../../analytics/dto/analytics-query.dto.js';
import { SolicitudCambioService } from '../application/solicitud-cambio.service.js';
import { CreateBarberiaDto } from '../application/dto/create-barberia.dto.js';
import { CreateSolicitudCambioDto } from '../application/dto/create-solicitud-cambio.dto.js';
import { UpdateBarberiaDto } from '../application/dto/update-barberia.dto.js';
import {
  ActualizarPersonalDto,
  InvitarPersonalDto,
} from '../application/dto/gestionar-personal.dto.js';
import { CambiarEstadoBarberiaDto } from '../application/dto/cambiar-estado-barberia.dto.js';
import { EliminarSedeDto } from '../application/dto/eliminar-sede.dto.js';
import { VincularBarberiaDto } from '../application/dto/vincular-barberia.dto.js';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../iam/infrastructure/current-user.decorator.js';
import { Roles } from '../../iam/infrastructure/roles.decorator.js';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';
import { Autenticado } from '../../iam/infrastructure/autenticado.decorator.js';
import { esAdministradorGlobal } from '../../iam/domain/roles.js';
// F6 / T-64 · logo de la sede por subida de archivo. Mismas piezas que la foto
// de servicio de T-24: memoria, tope de 2 MB y traducción del corte de Multer.
import {
  type ArchivoSubido,
  TAMANO_MAXIMO_IMAGEN,
} from '../../shared/cloudinary/cloudinary.service.js';
import { ImagenDemasiadoGrandeFilter } from '../../shared/cloudinary/imagen-demasiado-grande.filter.js';

@Controller('shops')
export class BarberiaController {
  constructor(
    private readonly barberiaService: BarberiaService,
    private readonly solicitudCambioService: SolicitudCambioService,
    private readonly analyticsService: AnalyticsService,
  ) {}

  /**
   * POST /shops
   * T-11 · la matriz objetivo asigna el alta de sedes a
   * `plataforma.sedes.gestionar`, que solo tiene el ADMINISTRADOR global: la
   * creación de una barbería deja de ser un alta de autoservicio y pasa a ser
   * una operación de plataforma. El resto de roles recibe 403 del guard antes
   * de llegar al servicio.
   *
   * El límite de peticiones de H-04 se conserva: un token de plataforma
   * comprometido tampoco debe poder martillear una transacción SERIALIZABLE, y
   * el tope de 2 sedes ACTIVAS no frena los intentos fallidos.
   *
   * El servicio aplica además el límite de sedes y asigna ADMIN_BARBERIA al
   * creador en la sede nueva (E0-07).
   */
  @Roles('ADMINISTRADOR', 'ADMIN_BARBERIA')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(
    @Body() dto: CreateBarberiaDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.barberiaService.create(user.id, dto);
  }

  /**
   * POST /shops/link
   * Vincula al usuario actual a una barbería mediante código de acceso
   * (decisión 5). Crea un vínculo `cliente_barberias`: lo usa el CLIENTE.
   * Un barbero entra por su rol y un administrador gestiona por panel, así que
   * ninguno necesita un vínculo de cliente.
   */
  @Roles('CLIENTE', 'ADMINISTRADOR')
  @Post('link')
  vincular(
    @Body() dto: VincularBarberiaDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.barberiaService.vincularCliente(user.id, dto);
  }

  /**
   * GET /shops
   * Lista las sedes del usuario: las que RESPONSABILIZA y las que tiene
   * asignadas por fila `usuario_roles` con rol de staff —H-01: el
   * ADMIN_BARBERIA o BARBERO creado desde `/admin/usuarios` debe ver su sede
   * en el hub para poder activarla y pasar el `tenantGuard`. Los cuatro roles
   * necesitan esta pantalla: es el selector de sede del frontend.
   * E1-07: el servicio aplica por sede la misma regla de `codigoAcceso` que la
   * lectura por id, así que aquí no basta con saber quién pregunta.
   */
  @Autenticado()
  @Get()
  findMine(@CurrentUser() user: UsuarioAutenticado) {
    return this.barberiaService.findAllByResponsable(user.id, user);
  }

  /**
   * GET /shops/all
   * Solo el ADMINISTRADOR global puede listar todas las barberías (D05).
   */
  @Get('all')
  @Roles('ADMINISTRADOR')
  findAll() {
    return this.barberiaService.findAll();
  }

  /**
   * GET /shops/overview · E4-04
   *
   * Consolidado multisede del panel. Vive AQUÍ, y no en un controlador aparte
   * con la ruta `shops/overview`, porque Express resuelve por orden de
   * declaración: un controlador distinto se registraba después de
   * `@Get(':shopId')` y `overview` entraba por el comodín, que respondía
   * `400 Validation failed (uuid is expected)` antes de llegar al handler.
   *
   * Dentro de este controlador basta con declararlo ANTES de `findOne`: el orden
   * de los métodos es el orden de las rutas. El mismo criterio que ya usa
   * `GET /shops/all`.
   *
   * El alcance lo decide el servicio: el ADMIN_BARBERIA solo ve las sedes que
   * administra y el ADMINISTRADOR ve el consolidado global.
   */
  @Get('overview')
  @Roles('ADMIN_BARBERIA', 'ADMINISTRADOR')
  obtenerOverview(
    @Query() query: AnalyticsQueryDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.analyticsService.getShopsOverview(
      user,
      query.desde,
      query.hasta,
      esAdministradorGlobal(user),
    );
  }

  /**
   * GET /shops/:shopId/staff
   * Lista el personal (barberos y administradores) de una barbería.
   * El ADMIN_BARBERIA de esa barbería gestiona el personal; el ADMINISTRADOR
   * global entra en modo solo lectura (supervisión). El BARBERO no tiene
   * lectura de personal (`personal.gestionar`). La agenda del barbero no pide
   * esta lista. La pertenencia y el ocultado del contacto se validan en el
   * servicio (E1-03 · H19).
   */
  @Roles('ADMIN_BARBERIA', 'ADMINISTRADOR')
  @Get(':shopId/staff')
  findPersonal(
    @Param('shopId', ParseUUIDPipe) id: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.barberiaService.findPersonal(id, user);
  }

  /**
   * POST /shops/:shopId/staff · invitar (o reutilizar) personal de la sede.
   *
   * Fase 1 — reglas de administrador:
   * - 409 `SEDE_YA_TIENE_ADMIN` si se invita como `ADMIN_BARBERIA` a una sede
   *   que ya tiene uno ACTIVO; el cuerpo trae `adminActual`.
   * - 409 `ADMIN_NO_SE_DEGRADA` si la cuenta ya administra esta sede y se la
   *   invita como `BARBERO` sin `conservarRolAdministrador: true` (antes se
   *   sobrescribía su rol en silencio). Con el flag se AÑADE el vínculo de
   *   barbero y el de administrador se conserva: la cuenta dual del dueño que
   *   corta pelo.
   */
  @Roles('ADMIN_BARBERIA')
  @Post(':shopId/staff')
  @HttpCode(HttpStatus.CREATED)
  invitarPersonal(
    @Param('shopId', ParseUUIDPipe) id: string,
    @Body() dto: InvitarPersonalDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.barberiaService.invitarPersonal(id, dto, user);
  }

  /**
   * PATCH /shops/:shopId/staff/:userId · rol y estado del vínculo.
   *
   * Promover a `ADMIN_BARBERIA` es asignar el rol: responde 409
   * `SEDE_YA_TIENE_ADMIN` (con `adminActual`) si la sede ya tiene otro dueño
   * ACTIVO. La regla es la misma del alta de plataforma y de la invitación.
   */
  @Roles('ADMIN_BARBERIA')
  @Patch(':shopId/staff/:userId')
  @HttpCode(HttpStatus.OK)
  actualizarPersonal(
    @Param('shopId', ParseUUIDPipe) shopId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: ActualizarPersonalDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.barberiaService.actualizarPersonal(shopId, userId, dto, user);
  }



  /**
   * GET /shops/:shopId
   * Cualquier usuario autenticado puede consultar una barbería por ID
   * (decisión 3). La respuesta excluye `codigoAcceso` y `enlaceUnico` salvo
   * para el ADMIN_BARBERIA de esa barbería y el ADMINISTRADOR global.
   */
  @Autenticado()
  @Get(':shopId')
  findOne(
    @Param('shopId', ParseUUIDPipe) id: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.barberiaService.findOne(id, user);
  }

  /**
   * GET /shops/:shopId/change-requests · E3-13 (D26)
   *
   * Bandeja LOCAL de la sede: lo que ella misma propuso y cómo terminó. Es de
   * solo lectura a propósito —la resolución es de la plataforma— y la
   * pertenencia real la exige el servicio (`SOLO_ADMIN_BARBERIA`, 403), igual
   * que en la creación: la ruta usa `:shopId` con un segmento extra, así que el
   * `RolesGuard` no acota la sede del parámetro.
   *
   * 23 dic 2026 · el ADMINISTRADOR global la lee en solo lectura (su supervisión
   * es transversal); crear una solicitud sigue siendo solo de la sede.
   */
  @Roles('ADMIN_BARBERIA', 'ADMINISTRADOR')
  @Get(':shopId/change-requests')
  listarSolicitudesCambio(
    @Param('shopId', ParseUUIDPipe) id: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.solicitudCambioService.listarDeSede(id, user);
  }

  /**
   * POST /shops/:shopId/change-requests · E3-13 (D26)
   *
   * El nombre y el responsable solo cambian con la aprobación de la plataforma:
   * la sede PROPONE y el ADMINISTRADOR resuelve. La ruta usa `:shopId`, así que
   * el `RolesGuard` sí resuelve la sede del parámetro; la pertenencia real la exige
   * el servicio (`SOLO_ADMIN_BARBERIA`, 403), igual que en el resto del módulo.
   */
  @Roles('ADMIN_BARBERIA')
  @Post(':shopId/change-requests')
  @HttpCode(HttpStatus.CREATED)
  crearSolicitudCambio(
    @Param('shopId', ParseUUIDPipe) id: string,
    @Body() dto: CreateSolicitudCambioDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.solicitudCambioService.crearSolicitud(id, user, dto);
  }

  /**
   * GET /shops/:shopId/invitation · E3-12/2 (regla 1.10)
   *
   * La puerta de entrada de la sede, para que quien la administra pueda
   * COMPARTIRLA: el código de acceso y el enlace único del que cuelga el QR. La
   * ruta usa `:shopId`, así que el `RolesGuard` resuelve la
   * sede del parámetro y la pertenencia real la exige el servicio
   * (`obtenerInvitacion`, 403) — igual que E3-13 y la bandeja de restringidos.
   */
  @Roles('ADMIN_BARBERIA', 'ADMINISTRADOR')
  @Get(':shopId/invitation')
  obtenerInvitacion(
    @Param('shopId', ParseUUIDPipe) id: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.barberiaService.obtenerInvitacion(id, user);
  }

  /**
   * PATCH /shops/:shopId/select
   * Selecciona una barbería como la activa para el usuario (apaga las demás).
   * Decisión 2 enmendada: los cuatro roles.
   *
   * E1-06: el servicio ya acepta el vínculo por rol, no solo `cliente_barberias`,
   * así que el barbero y el dueño dejan de recibir 404 en la ruta que existe
   * para ellos. Se le pasa la sesión para no consultar `usuario_roles` dos veces.
   */
  @Roles('CLIENTE', 'BARBERO', 'ADMIN_BARBERIA', 'ADMINISTRADOR')
  @Patch(':shopId/select')
  seleccionarActiva(
    @Param('shopId', ParseUUIDPipe) id: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.barberiaService.seleccionarBarberiaActiva(user.id, id, user);
  }

  /**
   * PATCH /shops/:shopId
   * T-11 · editar la sede es `plataforma.sedes.gestionar`, que solo tiene el
   * ADMINISTRADOR global: el ADMIN_BARBERIA deja de poder cambiarla por esta
   * vía (su camino para el nombre es la solicitud de cambio de E3-13).
   */
  @Roles('ADMINISTRADOR')
  @Patch(':shopId')
  update(
    @Param('shopId', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBarberiaDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.barberiaService.update(
      id,
      user.id,
      dto,
      esAdministradorGlobal(user),
    );
  }

  /**
   * PATCH /shops/:shopId/status · E2-07 (y E1-07)
   *
   * El borrado lógico pasa a ser un CAMBIO DE ESTADO explícito: suspender una
   * sede (`INACTIVO`) y volver a activarla (`ACTIVO`) son la misma operación, y
   * el verbo deja de decir «eliminar» cuando el efecto es «suspender». Antes,
   * volver a activar una sede exigía tocar la base a mano.
   *
   * Suspender una sede sigue siendo una decisión de plataforma (decisión 4):
   * solo el ADMINISTRADOR global.
   */
  /**
   * PATCH /shops/:shopId/logo · F6 / T-64
   *
   * El logo deja de ser una URL escrita a mano: lo sube el ADMIN_BARBERIA de la
   * sede como archivo (jpg, png o webp, máx. 2 MB). El ADMINISTRADOR global no
   * sube logos; crear y suspender sedes sigue siendo suyo (T-11).
   *
   * Responde 201 porque crea un recurso nuevo (el archivo) y deja su URL en la
   * sede. La pertenencia a la sede no la resuelve el guard (`:shopId` con
   * segmento extra), así que la exige el servicio.
   */
  @Roles('ADMIN_BARBERIA')
  @Patch(':shopId/logo')
  @HttpCode(HttpStatus.CREATED)
  @UseFilters(ImagenDemasiadoGrandeFilter)
  @UseInterceptors(
    FileInterceptor('archivo', { limits: { fileSize: TAMANO_MAXIMO_IMAGEN } }),
  )
  actualizarLogo(
    @Param('shopId', ParseUUIDPipe) id: string,
    @CurrentUser() user: UsuarioAutenticado,
    @UploadedFile() archivo: ArchivoSubido,
  ) {
    return this.barberiaService.actualizarLogo(id, user, archivo);
  }

  @Roles('ADMINISTRADOR')
  @Patch(':shopId/status')
  @HttpCode(HttpStatus.OK)
  cambiarEstado(
    @Param('shopId', ParseUUIDPipe) id: string,
    @Body() dto: CambiarEstadoBarberiaDto,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    return this.barberiaService.cambiarEstado(
      id,
      user.id,
      dto.estado,
      esAdministradorGlobal(user),
    );
  }

  /**
   * DELETE /shops/:shopId · eliminación definitiva de una sede.
   *
   * Solo el ADMINISTRADOR global. Borra la sede y, por cascada del esquema,
   * sus vínculos de rol, clientes, servicios, categorías, horarios, bloqueos y
   * configuración. Si la sede tiene reservas, pagos, reportes o antecedentes
   * asociados, la base rechaza el borrado y el servicio responde 409: en ese
   * caso la operación segura es suspender la sede (PATCH status), no borrarla.
   * Las cuentas de usuario (barbero/cliente) NO se borran: pierden su fila de rol
   * en la sede. El ADMIN_BARBERIA conserva su rol como global (sin sede), para
   * que pueda volver a entrar y crear otra sede (primer acceso).
   */
  @Roles('ADMINISTRADOR')
  @Delete(':shopId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async eliminar(
    @Param('shopId', ParseUUIDPipe) id: string,
    @CurrentUser() user: UsuarioAutenticado,
    @Body() dto: EliminarSedeDto,
  ) {
    await this.barberiaService.eliminar(id, user.id, dto?.password, dto?.confirmacion);
  }
}
