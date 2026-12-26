import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { ESTADOS } from '../../shared/domain/estados.js';
import {
  CloudinaryService,
  TAMANO_MAXIMO_IMAGEN,
  TIPOS_IMAGEN_PERMITIDOS,
  type ArchivoSubido,
} from '../../shared/cloudinary/cloudinary.service.js';
import { ServiceUnavailableException } from '@nestjs/common';
import {
  fechaCalendarioISO,
  horaRelojHHMM,
} from '../../shared/time/tiempo.service.js';
import { reglaDeNegocio, errorDeSolicitud } from '../../shared/errors/d40.errors.js';
import { CreateServicioDto } from './dto/create-servicio.dto.js';
import { UpdateServicioDto } from './dto/update-servicio.dto.js';
import { esAdministradorGlobal } from '../../iam/domain/roles.js';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';

@Injectable()
export class ServiciosService {
  private readonly logger = new Logger(ServiciosService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cloudinary?: CloudinaryService,
  ) {}

  /** Sin sede no hay consulta: un `where` sin `barberiaId` es una fuga. */
  private static exigirSede(barberiaId: string | undefined | null): string {
    if (typeof barberiaId !== 'string' || barberiaId.trim() === '') {
      throw new BadRequestException(
        'No se indicó la barbería: es obligatorio acotar el catálogo a una sede.',
      );
    }
    return barberiaId.trim();
  }

  /**
   * T-22 · la descripción es OPCIONAL: se recorta y el vacío se guarda como NULL,
   * no como cadena vacía. Así el panel distingue «sin descripción» de un texto
   * que el usuario dejó en blanco, y la vitrina puede decidir si pinta el bloque.
   */
  private static normalizarDescripcion(descripcion: string | undefined | null): string | null {
    const limpio = (descripcion ?? '').trim();
    return limpio === '' ? null : limpio;
  }

  /**
   * T-25 · la categoría tiene que existir en el catálogo GLOBAL. Si el id no
   * está o pertenece a una sede (fila heredada), responde 422
   * `CATEGORIA_INVALIDA`.
   */
  private async exigirCategoriaGlobal(categoriaId: string) {
    const categoria = await this.prisma.categoriaServicio.findFirst({
      where: { id: categoriaId, barberiaId: null },
      select: { id: true, nombre: true, activa: true },
    });

    if (!categoria) {
      const heredada = await this.prisma.categoriaServicio.findFirst({
        where: { id: categoriaId, barberiaId: { not: null } },
        select: { id: true },
      });

      throw reglaDeNegocio(
        'CATEGORIA_INVALIDA',
        heredada
          ? 'La categoría indicada pertenece a una sede y no al catálogo global: elige una categoría global para el servicio.'
          : 'La categoría indicada no existe en el catálogo global: elige una categoría válida para el servicio.',
        { categoriaId },
      );
    }

    if (!categoria.activa) {
      throw reglaDeNegocio(
        'CATEGORIA_INACTIVA',
        `La categoría «${categoria.nombre}» está desactivada: pide al administrador global que la reactive antes de usarla.`,
        { categoriaId: categoria.id },
      );
    }

    return categoria;
  }

  async create(barberiaId: string, dto: CreateServicioDto) {
    const duracion = dto.duracionEstimada ?? dto.duracionMinutos ?? 30;
    await this.exigirCategoriaGlobal(dto.categoriaId);
    const servicio = await this.prisma.servicio.create({
      data: {
        barberiaId,
        categoriaId: dto.categoriaId,
        nombre: dto.nombre,
        descripcion: ServiciosService.normalizarDescripcion(dto.descripcion),
        precio: dto.precio,
        duracionEstimada: duracion,
        margenOperativo: dto.margenOperativo ?? 0,
        destacado: dto.destacado ?? false,
        estado: 'ACTIVO',
      },
    });
    this.logger.log(`Servicio creado: ${servicio.id} para barberia: ${barberiaId}`);
    return servicio;
  }

  /**
   * E1-06: la sede es obligatoria y el filtro va SIEMPRE en el `where`.
   *
   * Antes el filtro se caía a propósito cuando no llegaba sede, y Prisma, al
   * ignorar los campos `undefined`, devolvía el catálogo de TODAS las barberías
   * desde una ruta con `@Roles`. Ahora la ausencia es un 400 en el servicio y el
   * `where` lleva siempre `barberiaId`.
   */
  async findAll(barberiaId: string, usuario?: UsuarioAutenticado) {
    const sede = ServiciosService.exigirSede(barberiaId);
    const esAdmin =
      esAdministradorGlobal(usuario) ||
      usuario?.rolesDetallados?.some(
        (rol) =>
          rol.barberiaId === sede &&
          (rol.nombre === 'ADMIN_BARBERIA' || rol.nombre === 'ADMINISTRADOR'),
      );
    return this.prisma.servicio.findMany({
      where: {
        barberiaId: sede,
        ...(esAdmin ? {} : { estado: 'ACTIVO' }),
      },
      orderBy: { nombre: 'asc' },
    });
  }

  async findOne(barberiaId: string, id: string) {
    const sede = ServiciosService.exigirSede(barberiaId);
    const servicio = await this.prisma.servicio.findFirst({
      where: { id, barberiaId: sede },
    });
    if (!servicio) {
      throw new NotFoundException(`Servicio con ID ${id} no encontrado en esta barbería`);
    }
    return servicio;
  }

  async update(barberiaId: string, id: string, dto: UpdateServicioDto) {
    const servicio = await this.findOne(barberiaId, id);

    // T-22 · solo se toca `descripcion` cuando llega en el cuerpo: un PATCH sin
    // ella no debe vaciar el texto que ya tenía el servicio.
    const data: Record<string, unknown> = { ...dto };
    if (dto.descripcion !== undefined) {
      data['descripcion'] = ServiciosService.normalizarDescripcion(dto.descripcion);
    }

    if (dto.categoriaId !== undefined && dto.categoriaId !== (servicio as { categoriaId?: string }).categoriaId) {
      await this.exigirCategoriaGlobal(dto.categoriaId);
      data['categoriaId'] = dto.categoriaId;
    }
    // Evita enviar campos que no son columnas (estado se maneja por endpoints).
    delete data['duracionMinutos'];

    return this.prisma.servicio.update({
      where: { id: servicio.id },
      data,
    });
  }

  /**
   * E2-07 · D29: desactivar es un CAMBIO DE ESTADO, no un borrado. El verbo de
   * la ruta lo dice —`PATCH :id/desactivar`— y las tres reglas del backlog
   * deciden cuándo se puede:
   *
   *  1. Se BLOQUEA (422 `SERVICIO_EN_USO`) si hay reservas `PENDIENTE` o
   *     `PROPUESTA_PENDIENTE` que usan el servicio: todavía pueden confirmarse y
   *     su hueco se calculó con este catálogo.
   *  2. Se BLOQUEA (422 `SERVICIO_EN_COMBO_ACTIVO`) si el servicio está dentro de
   *     un combo ACTIVO; el mensaje trae la lista para que la sede resuelva el
   *     combo primero (lo que se vende es el combo).
   *  3. Se PERMITE si solo hay reservas CONFIRMADAS o terminales: cuentan con un
   *     snapshot inmutable en `participante_servicios` (`precio_historico`,
   *     `duracion_historica`, `margen_historico`), así que su precio y su
   *     duración no dependen del catálogo.
   *
   * Idempotente: sobre un servicio ya INACTIVO no escribe ni falla.
   */
  async desactivar(barberiaId: string, id: string) {
    const servicio = await this.findOne(barberiaId, id);

    if (servicio.estado === 'INACTIVO') {
      return servicio;
    }

    await this.exigirSinReservasAbiertas(barberiaId, id);
    await this.exigirSinCombosActivos(barberiaId, id);

    const desactivado = await this.prisma.servicio.update({
      where: { id: servicio.id },
      data: { estado: 'INACTIVO' },
    });

    this.logger.log(`Servicio desactivado: ${id}`);
    return desactivado;
  }

  /**
   * E2-07: volver a ACTIVO no tiene reglas propias —el servicio solo vuelve a
   * ofrecerse— pero sí exige existir en esa sede y es idempotente.
   */
  async reactivar(barberiaId: string, id: string) {
    const servicio = await this.findOne(barberiaId, id);

    if (servicio.estado === 'ACTIVO') {
      return servicio;
    }

    const reactivado = await this.prisma.servicio.update({
      where: { id: servicio.id },
      data: { estado: 'ACTIVO' },
    });

    this.logger.log(`Servicio reactivado: ${id}`);
    return reactivado;
  }

  /**
   * Regla 1 de E2-07: una reserva `PENDIENTE` o `PROPUESTA_PENDIENTE` todavía
   * puede confirmarse, así que el catálogo no puede cambiar bajo sus pies.
   */
  private async exigirSinReservasAbiertas(barberiaId: string, servicioId: string): Promise<void> {
    const pendientes = await this.prisma.reserva.findMany({
      where: {
        barberiaId,
        // E2-02: los dos estados «abiertos» desde el catálogo, nunca literales.
        estado: { in: [ESTADOS.PENDIENTE, ESTADOS.PROPUESTA_PENDIENTE] },
        fechaCita: { gte: new Date() }, // Futuras o de hoy
        participantes: {
          some: {
            participanteServicios: {
              some: {
                servicioId,
              },
            },
          },
        },
      },
      select: {
        id: true,
        fechaCita: true,
        horaInicio: true,
      },
    });

    if (pendientes.length === 0) {
      return;
    }

    // E2-04: etiquetas DATE/TIME por partes UTC, sin `toISOString()` sobre
    // fechas de cita (prohibido por el backlog).
    const citasDesc = pendientes
      .map((r) => `${fechaCalendarioISO(r.fechaCita)} a las ${horaRelojHHMM(r.horaInicio)}`)
      .join(', ');

    throw reglaDeNegocio(
      'SERVICIO_EN_USO',
      `No se puede desactivar el servicio porque tiene ${pendientes.length} solicitud(es) de reserva por confirmar: ${citasDesc}`,
      { reservas: pendientes.length },
    );
  }

  /**
   * Regla 2 de E2-07: un combo ACTIVO se vende con sus servicios dentro, así que
   * desactivar uno lo dejaría incoherente. El mensaje trae los combos por nombre
   * y id para que la sede los apague o los edite antes.
   */
  private async exigirSinCombosActivos(barberiaId: string, servicioId: string): Promise<void> {
    const combos = await this.prisma.combo.findMany({
      where: {
        barberiaId,
        estado: 'ACTIVO',
        comboItemsAsParent: { some: { servicioId } },
      },
      select: { id: true, nombre: true },
      orderBy: { nombre: 'asc' },
    });

    if (combos.length === 0) {
      return;
    }

    throw reglaDeNegocio(
      'SERVICIO_EN_COMBO_ACTIVO',
      `El servicio pertenece a ${combos.length} combo(s) activo(s): ${combos.map((c) => c.nombre).join(', ')}. Desactiva o edita el combo antes de desactivar el servicio.`,
      { combos: combos.map((c) => ({ id: c.id, nombre: c.nombre })) },
    );
  }

  /**
   * Imagen opcional del servicio (admin de barbería). Mismo mecanismo que la
   * foto del barbero: valida tipo y tamaño, borra la anterior y sube la nueva.
   */
  async actualizarImagen(
    barberiaId: string,
    id: string,
    archivo: ArchivoSubido | undefined,
  ) {
    const sede = ServiciosService.exigirSede(barberiaId);

    if (!archivo?.buffer || archivo.buffer.length === 0) {
      throw errorDeSolicitud(
        'IMAGEN_REQUERIDA',
        'Adjunta la imagen del servicio en el campo «archivo».',
      );
    }

    if (!TIPOS_IMAGEN_PERMITIDOS.includes(archivo.mimetype as (typeof TIPOS_IMAGEN_PERMITIDOS)[number])) {
      throw errorDeSolicitud(
        'IMAGEN_TIPO_INVALIDO',
        'La imagen debe ser JPG, PNG o WEBP.',
      );
    }

    const tamano = archivo.size || archivo.buffer.length;
    if (tamano > TAMANO_MAXIMO_IMAGEN) {
      throw errorDeSolicitud('IMAGEN_DEMASIADO_GRANDE', 'La imagen no puede superar los 2 MB.');
    }

    const actual = await this.prisma.servicio.findFirst({
      where: { id, barberiaId: sede },
      select: { id: true, imagenUrl: true, imagenPublicId: true },
    });

    if (!actual) {
      throw new NotFoundException(`Servicio con ID ${id} no encontrado en esta barbería`);
    }

    if (!this.cloudinary?.configurado()) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        codigo: 'IMAGEN_NO_CONFIGURADA',
        mensaje:
          'La subida de imágenes no está disponible: falta CLOUDINARY_URL en el entorno del servidor.',
      });
    }

    const publicIdAnterior =
      actual.imagenPublicId ?? CloudinaryService.publicIdDe(actual.imagenUrl);
    if (publicIdAnterior) {
      await this.cloudinary.borrar(publicIdAnterior);
    }

    const subida = await this.cloudinary.subir(archivo.buffer, `servicios/${sede}`);

    const actualizado = await this.prisma.servicio.update({
      where: { id: actual.id },
      data: { imagenUrl: subida.url, imagenPublicId: subida.publicId },
      select: { id: true, imagenUrl: true, imagenPublicId: true },
    });

    this.logger.log(`Imagen del servicio actualizada: ${id} (sede: ${sede})`);
    return actualizado;
  }
}