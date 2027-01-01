import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { CategoriasService } from '../application/categorias.service.js';
import { CreateCategoriaServicioDto } from '../application/dto/create-categoria-servicio.dto.js';
import { UpdateCategoriaServicioDto } from '../application/dto/update-categoria-servicio.dto.js';
import { Roles } from '../../iam/infrastructure/roles.decorator.js';
import { CurrentUser } from '../../iam/infrastructure/current-user.decorator.js';
import { AuditoriaService } from '../../auditoria/application/auditoria.service.js';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';

/**
 * Categorías de servicio GLOBALES desde la plataforma.
 *
 * El ADMINISTRADOR global no necesita elegir una sede para gestionar la
 * taxonomía: la categoría nace con `barberiaId = null` y aplica a todas las
 * sedes. Las rutas de sede (`/shops/:shopId/categorias`) se conservan para el
 * resto de roles y para el registro de auditoría de sus lecturas.
 */
@Controller('categorias')
@Roles('ADMINISTRADOR')
export class CategoriasPlataformaController {
  constructor(
    private readonly categoriasService: CategoriasService,
    private readonly auditoria: AuditoriaService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  crear(@Body() dto: CreateCategoriaServicioDto) {
    return this.categoriasService.crear(null, dto);
  }

  @Get()
  async listar(@CurrentUser() user: UsuarioAutenticado) {
    const categorias = await this.categoriasService.listar(null);
    await this.auditarLectura(user, 'listado', categorias.length);
    return categorias;
  }

  @Get(':id')
  async obtener(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: UsuarioAutenticado,
  ) {
    const categoria = await this.categoriasService.obtener(null, id);
    await this.auditarLectura(user, 'detalle', 1);
    return categoria;
  }

  @Patch(':id')
  actualizar(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoriaServicioDto,
  ) {
    return this.categoriasService.actualizar(null, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  eliminar(@Param('id', ParseUUIDPipe) id: string) {
    return this.categoriasService.eliminar(null, id);
  }

  private async auditarLectura(
    user: UsuarioAutenticado,
    alcance: 'listado' | 'detalle',
    filas: number,
  ): Promise<void> {
    await this.auditoria.registrarEvento({
      usuarioId: user.id,
      barberiaId: null,
      accion: 'CATEGORIAS_CONSULTADAS',
      entidad: 'categorias_servicio',
      contexto: { alcance, filas, origen: 'ADMINISTRADOR_PLATAFORMA' },
    });
  }
}
