import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { withSerializableTransaction } from '../../shared/concurrency/serializable-transaction.js';
import type { CreateBarberiaDto } from './dto/create-barberia.dto.js';
import type { UpdateBarberiaDto } from './dto/update-barberia.dto.js';
import type { BarberiaResponseDto } from './dto/barberia-response.dto.js';
import type { VincularBarberiaDto } from './dto/vincular-barberia.dto.js';
import { plainToInstance } from 'class-transformer';
import * as bcrypt from 'bcrypt';
import {
  errorDeConflicto,
  errorDeSolicitud,
  reglaDeNegocio,
} from '../../shared/errors/d40.errors.js';
import { BarberiaResponseDto as BarberiaResponse } from './dto/barberia-response.dto.js';
import type { BarberiaLecturaDto } from './dto/barberia-lectura.dto.js';
import { BarberiaLecturaDto as BarberiaLectura } from './dto/barberia-lectura.dto.js';
import type { UnirseBarberiaDto } from './dto/unirse-barberia.dto.js';
import type {
  ActualizarPersonalDto,
  InvitarPersonalDto,
} from './dto/gestionar-personal.dto.js';
import type { InvitacionSedeDto } from './dto/invitacion-sede.dto.js';
import { InvitacionSedeDto as InvitacionSede } from './dto/invitacion-sede.dto.js';
import { AuditoriaService } from '../../auditoria/application/auditoria.service.js';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';
import {
  ROL_ADMINISTRADOR,
  ROL_ADMIN_BARBERIA,
  ROL_BARBERO,
  alcanceCumple,
  esAdministradorGlobal,
  esAdministradorGlobalPorId,
  validarAsignacionRol,
} from '../../iam/domain/roles.js';
import {
  CODIGO_ADMIN_NO_SE_DEGRADA,
  asegurarSedeSinAdmin,
  esConflictoAdminUnico,
} from '../../iam/domain/administrador-sede.js';
import { NotificacionService } from '../../notificacion/application/notificacion.service.js';
// F6 / T-62 · el país, la provincia y el municipio los deduce el proveedor a
// partir de las coordenadas; el cliente no los envía.
import {
  NominatimService,
  PaisNoSoportadoException,
  type UbicacionGeocodificada,
} from '../../geocodificacion/nominatim.service.js';
// F6 / T-64 · logo por archivo: mismo servicio de Cloudinary que la foto de
// servicio de T-24.
import {
  type ArchivoSubido,
  CloudinaryService,
  TAMANO_MAXIMO_IMAGEN,
  TIPOS_IMAGEN_PERMITIDOS,
} from '../../shared/cloudinary/cloudinary.service.js';
// E3-12: el estado de la 6.ª vinculación y su límite viven en el dominio de la
// vinculación, compartidos con el flujo que las resuelve (VinculacionService).
import {
  ESTADOS_VINCULACION,
  LIMITE_VINCULACIONES,
} from '../domain/vinculacion.js';

/**
 * Catálogo de las 7 categorías oficiales que toda sede recibe al nacer.
 * `skipDuplicates: true` (≡ ON CONFLICT DO NOTHING) garantiza que una segunda
 * llamada con las mismas filas no las reescriba ni duplique.
 */
const CATEGORIAS_OFICIALES_SEDE = [
  {
    nombre: 'Cortes Premium y Degradados',
    descripcion: 'Fade, Taper, Moicano, Mullet y cortes texturizados.',
  },
  {
    nombre: 'Cortes Básicos y Tradicionales',
    descripcion: 'Solo rebajar, corte clásico a tijera y tradicional.',
  },
  {
    nombre: 'Arreglos Rápidos y Mantenimiento',
    descripcion: 'Rapado (clavos), solo cerquillo, diseños y Bigen.',
  },
  {
    nombre: 'Barba y Afeitado',
    descripcion:
      'Perfilado de barba, afeitado con navaja y ritual con toalla caliente.',
  },
  {
    nombre: 'Combos (Corte + Barba)',
    descripcion: 'Paquetes combinados de corte de cabello y arreglo de barba.',
  },
  {
    nombre: 'Extras y Cuidado Personal',
    descripcion:
      'Cejas, mascarilla negra, limpieza facial, lavado y colorimetría.',
  },
  {
    nombre: 'Cortes Infantiles',
    descripcion: 'Cortes y degradados para niños.',
  },
] as const;

const MAX_INTENTOS_INVITAR_PERSONAL = 3;
const ESPERA_BASE_COLISION_MS = 25;

/**
 * F6 / T-62 · geocodificación del alta: un intento inicial y un reintento con
 * espera creciente (300 ms) antes de usar el respaldo del formulario.
 */
const INTENTOS_GEOCODIFICACION = 2;
const ESPERA_BASE_REINTENTO_GEO_MS = 300;

type CampoUnicoPersonal = 'correo' | 'asignacion' | 'telefono' | 'otro';

/** Prisma puede exponer `meta.target` como campos o como nombre de índice. */
function clasificarColisionPersonal(error: unknown): CampoUnicoPersonal {
  const meta = (error as { meta?: { target?: unknown } } | null)?.meta;
  const target = Array.isArray(meta?.target)
    ? meta.target.join('_')
    : typeof meta?.target === 'string'
      ? meta.target
      : '';
  const normalizado = target.toLowerCase().replace(/[^a-z0-9]/g, '');

  if (normalizado.includes('correo') || normalizado.includes('email'))
    return 'correo';
  if (
    normalizado.includes('usuarioid') &&
    normalizado.includes('rolid') &&
    normalizado.includes('barberiaid')
  ) {
    return 'asignacion';
  }
  if (normalizado.includes('telefono')) return 'telefono';
  return 'otro';
}

/** Genera un slug URL-safe de hasta `maxLen` caracteres */
function generateSlug(text: string, maxLen = 40): string {
  const slug = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // quitar tildes
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, maxLen);
  return slug.length > 0 ? slug : 'barberia';
}

/** Código de acceso alfanumérico de 8 caracteres (mayúsculas + dígitos) */
function generateCodigoAcceso(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 8 }, () =>
    chars.charAt(Math.floor(Math.random() * chars.length)),
  ).join('');
}

/**
 * E1-07 · D04: un responsable puede tener como máximo dos sedes ACTIVAS. Las
 * inactivas no cuentan: suspender una sede devuelve el cupo sin borrar nada.
 */
export const MAX_BARBERIAS_POR_RESPONSABLE = 2;

/**
 * E3-12/2 · la invitación tal y como llega por el cuerpo: las dos puertas son
 * opcionales por separado, pero el cliente tiene que traer EXACTAMENTE una. El
 * tipo es estructural —y no la unión de los dos DTO— para que el acceso a
 * `enlaceUnico` no dependa de qué DTO concreto envió la petición.
 */
type PuertaDeEntradaSolicitada = {
  codigoAcceso?: string;
  enlaceUnico?: string;
};

@Injectable()
export class BarberiaService {
  private readonly logger = new Logger(BarberiaService.name);

  constructor(
    private readonly prisma: PrismaService,
    // P-SD-4: suspender o reactivar una sede deja rastro DURABLE en la tabla
    // de auditoría, no solo un `logger.log`. Dependencia requerida (no
    // `@Optional`): el módulo ya importa `AuditoriaModule` y un cambio de estado
    // sin rastro no puede degradarse en silencio.
    private readonly auditoria: AuditoriaService,
    // F6 / T-62 · geocodificación inversa del alta. Dependencia requerida: una
    // sede sin país ni divisiones no puede existir, y degradar en silencio
    // dejaría sedes a medias.
    private readonly nominatim: NominatimService,
    // F6 / T-64 · subida del logo de la sede a Cloudinary.
    private readonly cloudinary: CloudinaryService,
    // H71: reabrir una vinculación cerrada avisa a la plataforma. `@Optional`
    // a propósito: el aviso es best-effort y su ausencia (una cola caída, un
    // test unitario que no lo necesita) no puede impedir que el cliente vuelva
    // a pedir paso.
    @Optional() private readonly notificacion?: NotificacionService,
  ) {}

  // ── Helpers de mapeo ───────────────────────────────────────────────────────

  /**
   * Muestra como «admin» de la sede al administrador ACTIVO real: el usuario
   * con fila `usuario_roles` (barberia_id de ESA sede) de rol ADMIN_BARBERIA y
   * estado ACTIVO. Si la consulta no trae esos roles (lecturas de una sola sede,
   * altas), se conserva el `responsable` histórico.
   *
   * Así una sede creada por el ADMINISTRADOR global con `adminBarberiaId` no
   * pinta al global como su admin, y una sede sin administrador asignado queda
   * en `null` (la tarjeta muestra «sin administrador»).
   */
  private adminVisibleDeSede(barberia: any): {
    nombre: string | null;
    estado: string | null;
  } {
    if (Array.isArray(barberia.usuarioRoles)) {
      const admin = barberia.usuarioRoles[0]?.usuario;
      return {
        nombre: admin?.nombreCompleto ?? null,
        estado: admin?.estadoCuenta ?? null,
      };
    }
    return {
      nombre: barberia.responsable?.nombreCompleto ?? null,
      estado: barberia.responsable?.estadoCuenta ?? null,
    };
  }

  /** Mismo payload que `toResponse` sin `codigoAcceso` ni `enlaceUnico`. */
  private toLectura(barberia: any): BarberiaLecturaDto {
    const admin = this.adminVisibleDeSede(barberia);
    return plainToInstance(BarberiaLectura, {
      id: barberia.id,
      nombre: barberia.nombre,
      descripcion: barberia.descripcion ?? null,
      telefono: barberia.telefono,
      ubicacion: barberia.ubicacion,
      logoUrl: barberia.logoUrl ?? null,
      responsableId: barberia.responsableId,
      responsableNombre: admin.nombre,
      responsableEstado: admin.estado,
      estado: barberia.estado,
    });
  }

  private toResponse(barberia: any): BarberiaResponseDto {
    const admin = this.adminVisibleDeSede(barberia);
    return plainToInstance(BarberiaResponse, {
      id: barberia.id,
      nombre: barberia.nombre,
      descripcion: barberia.descripcion ?? null,
      telefono: barberia.telefono,
      ubicacion: barberia.ubicacion,
      logoUrl: barberia.logoUrl ?? null,
      codigoAcceso: barberia.codigoAcceso,
      enlaceUnico: barberia.enlaceUnico,
      responsableId: barberia.responsableId,
      responsableNombre: admin.nombre,
      responsableEstado: admin.estado,
      estado: barberia.estado,
    });
  }

  // ── CREAR

  /**
   * Crea una nueva barbería y asigna al usuario responsable el rol ADMIN_BARBERIA
   * dentro de un contexto multi-tenant (transacción SERIALIZABLE).
   *
   * Invariantes:
   *  - El slug y el código de acceso se generan en el servidor.
   *  - Se asigna automáticamente rol ADMIN_BARBERIA en usuario_roles (salvo
   *    para el ADMINISTRADOR global, que ya es transversal).
   *  - Se crea la ConfiguracionBarberia por defecto.
   */
  async create(
    responsableId: string,
    dto: CreateBarberiaDto,
  ): Promise<BarberiaResponseDto> {
    // F6 / T-62 · 1. Coordenadas obligatorias. El 422 lo decide el servicio (no
    // el `ValidationPipe`, que respondería 400) porque el contrato de la fase lo
    // fija así, y con un mensaje que dice qué hacer.
    const latitud = dto.latitud;
    const longitud = dto.longitud;
    const coordenadasValidas =
      typeof latitud === 'number' &&
      typeof longitud === 'number' &&
      Number.isFinite(latitud) &&
      Number.isFinite(longitud) &&
      Math.abs(latitud) <= 90 &&
      Math.abs(longitud) <= 180;

    if (!coordenadasValidas) {
      throw reglaDeNegocio(
        'COORDENADAS_REQUERIDAS',
        'Confirma la ubicación de la sede antes de crearla: faltan las coordenadas.',
      );
    }

    // 2. Geocodificación ANTES de abrir la transacción SERIALIZABLE: no se
    //    retiene ningún bloqueo de fila esperando a un proveedor externo. Si el
    //    país no está soportado (422) se aborta: es una validación real del
    //    punto. Si el proveedor falla se reintenta UNA vez con espera creciente
    //    (300 ms); si vuelve a fallar NO se aborta: se usa el respaldo del
    //    formulario (si lo trae) o null, se guarda la sede con lat/lon y se
    //    marca la ubicación como no verificada (log).
    let ubicacion: UbicacionGeocodificada | null = null;
    let ultimoErrorGeo: unknown = null;
    for (let intento = 1; intento <= INTENTOS_GEOCODIFICACION; intento++) {
      try {
        ubicacion = await this.nominatim.ubicacionDe(latitud, longitud);
        ultimoErrorGeo = null;
        break;
      } catch (error) {
        // PaisNoSoportadoException sigue siendo un 422 real: el punto está en
        // un país que la plataforma no soporta todavía. No se reintenta.
        if (error instanceof PaisNoSoportadoException) {
          throw error;
        }
        ultimoErrorGeo = error;
        if (intento < INTENTOS_GEOCODIFICACION) {
          const esperaMs =
            ESPERA_BASE_REINTENTO_GEO_MS * 2 ** (intento - 1);
          this.logger.warn(
            `Geocodificación falló (intento ${intento}/${INTENTOS_GEOCODIFICACION}): ${
              error instanceof Error ? error.message : String(error)
            }. Reintentando en ${esperaMs} ms.`,
          );
          await new Promise((resolve) => setTimeout(resolve, esperaMs));
        }
      }
    }
    if (!ubicacion) {
      this.logger.warn(
        `Geocodificación no disponible tras ${INTENTOS_GEOCODIFICACION} intentos; se crea la sede sin verificación (fallback con provincia/municipio del formulario o null). Motivo: ${
          ultimoErrorGeo instanceof Error
            ? ultimoErrorGeo.message
            : String(ultimoErrorGeo)
        }`,
      );
    }

    return withSerializableTransaction(this.prisma, async (tx) => {
      // 1. El responsable tiene que existir antes de contar o escribir nada.
      const responsable = await tx.usuario.findUnique({
        where: { id: responsableId },
        select: { id: true, limiteSedes: true, limiteSedesExpiraAt: true },
      });
      if (!responsable) {
        throw new NotFoundException(`Usuario ${responsableId} no encontrado.`);
      }

      // El ADMIN_BARBERIA que administrará la sede nueva es OPCIONAL: la sede
      // puede crearse sin administrador y asignarlo después. Si se envía, debe
      // ser un usuario con rol ADMIN_BARBERIA activo (no suspendido).
      const adminBarberiaId = dto.adminBarberiaId?.trim() || undefined;
      if (adminBarberiaId) {
        const adminBarberia = await tx.usuario.findUnique({
          where: { id: adminBarberiaId },
          select: { id: true, estadoCuenta: true },
        });
        if (!adminBarberia) {
          throw new NotFoundException(`Usuario ${adminBarberiaId} no encontrado.`);
        }
        if (adminBarberia.estadoCuenta !== 'ACTIVO') {
          throw reglaDeNegocio(
            'ADMIN_BARBERIA_INACTIVO',
            'El administrador de barbería elegido no está activo.',
          );
        }
        const vinculoAdmin = await tx.usuarioRol.findFirst({
          where: {
            usuarioId: adminBarberiaId,
            estado: 'ACTIVO',
            rol: { nombre: ROL_ADMIN_BARBERIA },
          },
          select: { id: true },
        });
        if (!vinculoAdmin) {
          throw reglaDeNegocio(
            'USUARIO_NO_ES_ADMIN_BARBERIA',
            'El usuario elegido no tiene el rol ADMIN_BARBERIA.',
          );
        }
      }

      // 2. D05 · el ADMINISTRADOR global es transversal: opera la plataforma
      //    entera, no un cupo personal. Se resuelve ANTES del conteo porque su
      //    respuesta decide si el límite siquiera aplica.
      const esAdministradorDePlataforma = await tx.usuarioRol.findFirst({
        where: {
          usuarioId: responsableId,
          rol: { nombre: ROL_ADMINISTRADOR },
        },
        select: { id: true },
      });

      // 3. E1-07 · D04: límite de DOS sedes ACTIVAS por responsable. El conteo
      //    vive dentro de la transacción SERIALIZABLE: dos altas simultáneas
      //    del mismo usuario no pueden saltarse el cupo. Las sedes INACTIVAS no
      //    cuentan, de modo que suspender una devuelve el cupo (D04) —salvo que
      //    la sede quedara sin responsable al suspenderla—.
      //
      //    I-04 · el límite es de RESPONSABILIDAD, no de plataforma: el
      //    ADMINISTRADOR global queda exento. Antes se le aplicaba igual y
      //    quedaba bloqueado al llegar a dos sedes, sin poder dar de alta la
      //    tercera que la plataforma necesita supervisar. La regla sigue
      //    intacta para el ADMIN_BARBERIA, que es a quien D04 protege.
      if (!esAdministradorDePlataforma) {
        const limiteEfectivo =
          responsable.limiteSedesExpiraAt && responsable.limiteSedesExpiraAt < new Date()
            ? 1
            : responsable.limiteSedes ?? 1;

        const barberiasActivas = await tx.barberia.count({
          where: { responsableId, estado: 'ACTIVO' },
        });

        if (barberiasActivas >= limiteEfectivo) {
          throw reglaDeNegocio(
            'LIMITE_SEDES',
            `Alcanzaste el límite de ${limiteEfectivo} sede(s) activa(s).`,
            { limite: limiteEfectivo, activas: barberiasActivas },
          );
        }
      }

      // 4. E0-07: el rol ADMIN_BARBERIA es requisito de la operación, no un
      //    adorno. Antes se buscaba después de crear la sede y, si faltaba, el
      //    `if (rolAdmin)` la dejaba creada SIN responsable operativo. Ahora se
      //    comprueba antes de escribir y se falla con un error explícito.
      //    El ADMINISTRADOR global está exento: es transversal (D05).

      // El rol ADMIN_BARBERIA se exige en TODA sede, incluso las creadas por el
      // ADMINISTRADOR global: una sede sin administrador operativo queda huérfana.
      // El global sigue siendo transversal (D05), pero la sede también queda
      // con su fila de ADMIN_BARBERIA (el creador) para que tenga operador.
      const rolAdminBarberia = await tx.rol.findUnique({
        where: { nombre: ROL_ADMIN_BARBERIA },
        select: { id: true, nombre: true, ambito: true },
      });

      if (!rolAdminBarberia) {
        throw new InternalServerErrorException(
          'Configuración incompleta: el rol ADMIN_BARBERIA no existe. Ejecuta el seed antes de crear sedes.',
        );
      }

      // I-08 · rechazar secuencias repetitivas al crear sede (0000000000, 1111111111, etc.)
      if (/^(\d)\1{9}$/.test(dto.telefono)) {
        throw new ConflictException(
          'El teléfono no puede ser una secuencia repetitiva (ej. 0000000000).',
        );
      }

      // 4. Identificadores generados en el servidor.
      const baseSlug = generateSlug(dto.nombre);
      const suffix = Date.now().toString(36).slice(-4);
      const enlaceUnico = `${baseSlug}-${suffix}`;
      const codigoAcceso = generateCodigoAcceso();

      const barberia = await tx.barberia.create({
        data: {
          nombre: dto.nombre,
          descripcion: dto.descripcion,
          telefono: dto.telefono,
          ubicacion: dto.ubicacion,
          latitud,
          longitud,
          // F6 / T-66 · las divisiones son SOLO lo que devolvió Nominatim cuando
          // el proveedor respondió. Si no respondió (fallback), se usa el
          // respaldo del formulario (si lo trae) y se marca como no verificado
          // en el log de arriba; si no lo trae, NULL.
          paisCodigo: ubicacion ? ubicacion.paisCodigo : null,
          divisionNivel1: ubicacion
            ? (ubicacion.divisionNivel1 ?? null)
            : (dto.divisionNivel1?.trim() || null),
          divisionNivel2: ubicacion
            ? (ubicacion.divisionNivel2 ?? null)
            : (dto.divisionNivel2?.trim() || null),
          direccionCompleta: ubicacion ? ubicacion.direccionCompleta : null,
          codigoAcceso,
          enlaceUnico,
          responsableId,
          estado: 'ACTIVO',
        },
      });

      // 5. E0-07: si se eligió un administrador para la sede, se le asigna el
      //    rol ADMIN_BARBERIA en ella. Si no se eligió (opcional), la sede queda
      //    sin administrador operativo hasta que se asigne uno después.
      if (rolAdminBarberia && adminBarberiaId) {
        validarAsignacionRol(rolAdminBarberia, barberia.id);
        await tx.usuarioRol.createMany({
          data: [
            {
              usuarioId: adminBarberiaId,
              rolId: rolAdminBarberia.id,
              barberiaId: barberia.id,
            },
          ],
          skipDuplicates: true,
        });

        // Intención admin-barbero: si la cuenta tiene la bandera, crear BARBERO
        // en esta sede automáticamente.
        const adminUsuario = await tx.usuario.findUnique({
          where: { id: adminBarberiaId },
          select: { tambienAtiendeComoBarbero: true },
        });
        if (adminUsuario?.tambienAtiendeComoBarbero) {
          const rolBarbero = await tx.rol.findUnique({
            where: { nombre: ROL_BARBERO },
            select: { id: true },
          });
          if (rolBarbero) {
            await tx.usuarioRol.createMany({
              data: [
                {
                  usuarioId: adminBarberiaId,
                  rolId: rolBarbero.id,
                  barberiaId: barberia.id,
                  estado: 'ACTIVO',
                },
              ],
              skipDuplicates: true,
            });
          }
        }
      }

      // Nuevo flujo: si quien crea la sede es un ADMIN_BARBERIA sin sede propia,
      // se vincula a esta sede como administrador operativo (su rol existente sin
      // barberia_id se actualiza; si no tenia, se crea).
      if (!esAdministradorDePlataforma && rolAdminBarberia) {
        const rolSinSede = await tx.usuarioRol.findFirst({
          where: { usuarioId: responsableId, rolId: rolAdminBarberia.id, barberiaId: null },
          select: { id: true },
        });
        if (rolSinSede) {
          await tx.usuarioRol.update({
            where: { id: rolSinSede.id },
            data: { barberiaId: barberia.id },
          });
        } else if (responsableId !== adminBarberiaId) {
          await tx.usuarioRol.createMany({
            data: [{ usuarioId: responsableId, rolId: rolAdminBarberia.id, barberiaId: barberia.id }],
            skipDuplicates: true,
          });
        }

        const respUsuario = await tx.usuario.findUnique({
          where: { id: responsableId },
          select: { tambienAtiendeComoBarbero: true },
        });
        if (respUsuario?.tambienAtiendeComoBarbero) {
          const rolBarbero = await tx.rol.findUnique({
            where: { nombre: ROL_BARBERO },
            select: { id: true },
          });
          if (rolBarbero) {
            await tx.usuarioRol.createMany({
              data: [
                {
                  usuarioId: responsableId,
                  rolId: rolBarbero.id,
                  barberiaId: barberia.id,
                  estado: 'ACTIVO',
                },
              ],
              skipDuplicates: true,
            });
          }
        }
      }
      // 6. Configuración por defecto.
      await tx.configuracionBarberia.create({
        data: { barberiaId: barberia.id },
      });
      // 7. Siembra las 7 categorías oficiales de la sede (ON CONFLICT DO NOTHING).
      //    skipDuplicates: true es equivalente a INSERT ... ON CONFLICT DO NOTHING:
      //    si la sede ya tiene alguna categoría con ese nombre no se sobrescribe ni se
      //    duplica. Invariante: toda sede nueva nace con su catálogo completo.
      await tx.categoriaServicio.createMany({
        data: CATEGORIAS_OFICIALES_SEDE.map((c) => ({
          barberiaId: barberia.id,
          nombre: c.nombre,
          descripcion: c.descripcion,
        })),
        skipDuplicates: true,
      });

      // 8. E1-07: auditoría en la MISMA transacción. `barberiaId` va en la
      //    columna propia (no solo en el JSON) para que la consulta por sede
      //    use el índice y no dependa de que cada llamador recuerde la clave.
      await this.auditoria.registrarEvento(
        {
          usuarioId: responsableId,
          accion: 'BARBERIA_CREADA',
          entidad: 'barberias',
          entidadId: barberia.id,
          barberiaId: barberia.id,
          contexto: {
            nombre: barberia.nombre,
            estado: barberia.estado,
          },
        },
        tx,
      );

      this.logger.log(
        `Barbería creada: ${barberia.id} por usuario ${responsableId}`,
      );
      // La respuesta lleva lo que se acaba de deducir para que la pantalla
      // muestre provincia y municipio sin pedirlos otra vez.
      return Object.assign(this.toResponse(barberia), {
        latitud,
        longitud,
        paisCodigo: ubicacion ? ubicacion.paisCodigo : null,
        divisionNivel1: ubicacion
          ? (ubicacion.divisionNivel1 ?? null)
          : (dto.divisionNivel1?.trim() || null),
        divisionNivel2: ubicacion
          ? (ubicacion.divisionNivel2 ?? null)
          : (dto.divisionNivel2?.trim() || null),
        direccionCompleta: ubicacion ? ubicacion.direccionCompleta : null,
        ubicacionVerificada: ubicacion !== null,
      });
    });
  }

  // ── LOGO DE LA SEDE ────────────────────────────────────────────────────────

  /**
   * F6 / T-64 · cambia el logo de la sede a partir de un archivo subido.
   *
   * Solo el ADMIN_BARBERIA de ESA sede. El ADMINISTRADOR global queda fuera a
   * propósito: la marca de la sede es de su dueño, y el global ya tiene la
   * creación y la suspensión (T-11). El `RolesGuard` ya filtra la ruta, pero el
   * alcance de la sede no lo puede resolver el guard (`:shopId` con segmento
   * extra), así que se comprueba aquí.
   *
   * Reemplazar el logo BORRA el anterior de Cloudinary, igual que la foto de
   * servicio (T-24): el `public_id` guardado manda y la URL queda de respaldo
   * para las filas anteriores a la columna.
   */
  async actualizarLogo(
    barberiaId: string,
    usuario: UsuarioAutenticado,
    archivo: ArchivoSubido | undefined,
  ): Promise<{ id: string; logoUrl: string | null; logoPublicId: string | null }> {
    if (!this.tieneAlgunRolEnBarberia(barberiaId, usuario, [ROL_ADMIN_BARBERIA])) {
      throw new ForbiddenException(
        'Solo el administrador de esta sede puede cambiar su logo.',
      );
    }

    if (!archivo?.buffer || archivo.buffer.length === 0) {
      throw errorDeSolicitud(
        'IMAGEN_REQUERIDA',
        'Adjunta el logo de la sede en el campo «archivo».',
      );
    }

    if (
      !TIPOS_IMAGEN_PERMITIDOS.includes(
        archivo.mimetype as (typeof TIPOS_IMAGEN_PERMITIDOS)[number],
      )
    ) {
      throw errorDeSolicitud('IMAGEN_TIPO_INVALIDO', 'El logo debe ser JPG, PNG o WEBP.');
    }

    const tamano = archivo.size || archivo.buffer.length;
    if (tamano > TAMANO_MAXIMO_IMAGEN) {
      throw errorDeSolicitud('IMAGEN_DEMASIADO_GRANDE', 'La imagen no puede superar los 2 MB.');
    }

    const sede = await this.prisma.barberia.findUnique({
      where: { id: barberiaId },
      select: { id: true, logoUrl: true, logoPublicId: true },
    });

    if (!sede) {
      throw new NotFoundException(`Barbería ${barberiaId} no encontrada.`);
    }

    if (!this.cloudinary.configurado()) {
      throw new ServiceUnavailableException({
        statusCode: 503,
        codigo: 'IMAGEN_NO_CONFIGURADA',
        mensaje:
          'La subida de imágenes no está disponible: falta CLOUDINARY_URL en el entorno del servidor.',
      });
    }

    const publicIdAnterior =
      sede.logoPublicId ?? CloudinaryService.publicIdDe(sede.logoUrl);
    if (publicIdAnterior) {
      await this.cloudinary.borrar(publicIdAnterior);
    }

    const subida = await this.cloudinary.subir(archivo.buffer, `sedes/${barberiaId}`);

    const actualizada = await this.prisma.barberia.update({
      where: { id: barberiaId },
      data: { logoUrl: subida.url, logoPublicId: subida.publicId },
      select: { id: true, logoUrl: true, logoPublicId: true },
    });

    this.logger.log(`Logo de la sede actualizado: ${barberiaId}`);
    return actualizada;
  }

  // ── LISTAR PERSONAL ────────────────────────────────────────────────────────

  /**
   * ¿El usuario tiene alguno de estos roles en ESA barbería? (E1-03 · H19)
   *
   * La comprobación es la misma que aplica E1-02 en auditoría: el decorador
   * `@Roles(...)` solo mira la lista plana de roles, así que sin esta
   * validación un admin o barbero de la barbería A vería el personal de la B.
   *
   * E1-04: un `barberiaId` nulo solo comodín para roles de ámbito GLOBAL.
   */
  private tieneAlgunRolEnBarberia(
    barberiaId: string,
    usuario: UsuarioAutenticado,
    roles: string[],
  ): boolean {
    return (usuario.rolesDetallados ?? []).some(
      (rol) => roles.includes(rol.nombre) && alcanceCumple(rol, barberiaId),
    );
  }

  private async esAdminActivoDeSede(
    usuarioId: string,
    barberiaId: string,
  ): Promise<boolean> {
    const vinculo = await this.prisma.usuarioRol.findFirst({
      where: {
        usuarioId,
        barberiaId,
        estado: 'ACTIVO',
        rol: { nombre: ROL_ADMIN_BARBERIA },
        usuario: { estadoCuenta: 'ACTIVO' },
      },
      select: { id: true },
    });
    return !!vinculo;
  }

  private assertAdminPersonal(
    barberiaId: string,
    usuario: UsuarioAutenticado,
  ): void {
    if (
      !esAdministradorGlobal(usuario) &&
      !this.tieneAlgunRolEnBarberia(barberiaId, usuario, ['ADMIN_BARBERIA'])
    ) {
      throw new ForbiddenException(
        'Solo el administrador de esta sede puede gestionar su personal.',
      );
    }
  }

  async invitarPersonal(
    barberiaId: string,
    dto: InvitarPersonalDto,
    solicitante: UsuarioAutenticado,
  ): Promise<{
    id: string;
    nombreCompleto: string;
    correo: string;
    telefono: string | null;
    estado: string;
    estadoSede: string;
    roles: string[];
    reutilizado: boolean;
  }> {
    this.assertAdminPersonal(barberiaId, solicitante);
    return this.intentarInvitarPersonal(barberiaId, dto, solicitante, 1);
  }

  private async intentarInvitarPersonal(
    barberiaId: string,
    dto: InvitarPersonalDto,
    solicitante: UsuarioAutenticado,
    intento: number,
  ): Promise<{
    id: string;
    nombreCompleto: string;
    correo: string;
    telefono: string | null;
    estado: string;
    estadoSede: string;
    roles: string[];
    reutilizado: boolean;
  }> {
    const correo = dto.correo.trim().toLowerCase();
    const telefono = dto.telefono.trim();
    try {
      // Fase 1 · SERIALIZABLE: la invitación comprueba primero cuántos dueños
      // tiene la sede y luego escribe. Con el aislamiento por defecto, dos
      // invitaciones simultáneas leen «cero» y crean dos administradores; la
      // transacción serializable aborta a la perdedora y el reintento ve al
      // ganador (409 en vez de duplicado).
      return await withSerializableTransaction(this.prisma, async (tx) => {
        const barberia = await tx.barberia.findUnique({
          where: { id: barberiaId },
          // DEF-02 · `responsableId` participa en la guarda de no degradación:
          // un ADMINISTRADOR global que creó la sede NO recibe fila
          // `ADMIN_BARBERIA` (ver `create`, más arriba), así que la única prueba
          // de que la administra es la responsabilidad.
          select: { id: true, responsableId: true },
        });
        if (!barberia) throw new NotFoundException('Sede no encontrada.');

        const usuarioExistente = await tx.usuario.findFirst({
          where: { correo: { equals: correo, mode: 'insensitive' } },
          select: {
            id: true,
            nombreCompleto: true,
            correo: true,
            telefono: true,
            estadoCuenta: true,
          },
        });
        if (usuarioExistente) {
          // Vincular se mantiene dentro de esta misma transacción. La cuenta y
          // su contraseña global no se actualizan al reutilizarla.
          const rol = await tx.rol.findUnique({
            where: { nombre: dto.rolNombre },
            select: { id: true, nombre: true },
          });
          if (!rol)
            throw new InternalServerErrorException(
              `El rol ${dto.rolNombre} no existe en el catálogo.`,
            );
          if (usuarioExistente.estadoCuenta !== 'ACTIVO') {
            throw new ConflictException(
              'La cuenta asociada a este correo no está activa. Debe reactivarse desde la plataforma antes de asignarla a una sede.',
            );
          }
          const relaciones = await tx.usuarioRol.findMany({
            where: { usuarioId: usuarioExistente.id, barberiaId },
            // Fase 1: el nombre del rol hace falta para distinguir la cuenta
            // dual (ADMIN_BARBERIA + BARBERO en la misma sede) de un vínculo
            // simple y para no degradar al administrador sin pedirlo.
            select: {
              id: true,
              estado: true,
              rol: { select: { nombre: true } },
            },
          });

          const nombresDeRoles = relaciones
            .map((fila) => fila.rol?.nombre)
            .filter((nombre): nombre is string => !!nombre);
          // DEF-02 · «administra la sede» no es solo tener la fila de rol: el
          // ADMINISTRADOR global es transversal y `create()` no le escribe
          // `ADMIN_BARBERIA`, pero sigue siendo el responsable de la sede. Sin
          // esta segunda condición, invitarlo como BARBERO respondía 201 y lo
          // dejaba como único vínculo de sede, degradando su administración sin
          // aviso (la guarda de abajo nunca llegaba a evaluarse).
          const administraLaSede =
            nombresDeRoles.includes(ROL_ADMIN_BARBERIA) ||
            barberia.responsableId === usuarioExistente.id;
          // Un `usuario_roles` con dos filas en la MISMA sede solo es legítimo
          // si son el administrador y el barbero del dueño que corta pelo.
          const esCuentaDual =
            relaciones.length === 2 &&
            administraLaSede &&
            nombresDeRoles.includes(ROL_BARBERO);

          if (relaciones.length > 1 && !esCuentaDual) {
            throw new ConflictException(
              'La cuenta ya tiene varias asignaciones de personal en esta sede; regularízalas antes de volver a invitarla.',
            );
          }

          // Fase 2 · segunda confirmación: con el flag se degrada al admin
          // anterior (vínculo INACTIVO) y se promueve al existente; sin él se
          // mantiene el 409 `SEDE_YA_TIENE_ADMIN` para pedir confirmación.
          if (rol.nombre === ROL_ADMIN_BARBERIA) {
            if (dto.reemplazarAdminActual === true) {
              const adminAnterior = await tx.usuarioRol.findFirst({
                where: {
                  barberiaId,
                  estado: 'ACTIVO',
                  rol: { nombre: ROL_ADMIN_BARBERIA },
                  usuarioId: { not: usuarioExistente.id },
                },
                select: { id: true },
              });
              if (adminAnterior) {
                await tx.usuarioRol.update({
                  where: { id: adminAnterior.id },
                  data: { estado: 'INACTIVO' },
                });
              }
              await tx.barberia.update({
                where: { id: barberiaId },
                data: { responsableId: usuarioExistente.id },
              });
            } else {
              await asegurarSedeSinAdmin(tx, barberiaId, usuarioExistente.id);
            }
          }

          // Fase 1 · 1.2: invitar como BARBERO a quien administra la sede
          // reemplazaba su `rolId` —dejaba de ser dueño respondiendo 201—. Sin
          // el flag explícito es un conflicto; con él se añade el vínculo.
          if (
            rol.nombre === ROL_BARBERO &&
            administraLaSede &&
            dto.conservarRolAdministrador !== true
          ) {
            throw errorDeConflicto(
              CODIGO_ADMIN_NO_SE_DEGRADA,
              'Esta cuenta administra la sede: invitarla como BARBERO le quitaría el rol de administrador. Envía conservarRolAdministrador=true para añadir el rol de barbero sin retirar el de administrador.',
            );
          }

          const vinculoDelRol = relaciones.find(
            (fila) => fila.rol?.nombre === rol.nombre,
          );

          let relacion;
          let rolesResultantes: string[];
          if (vinculoDelRol) {
            // Ya tenía ese rol en la sede: solo se reactiva el vínculo.
            relacion = await tx.usuarioRol.update({
              where: { id: vinculoDelRol.id },
              data: { estado: 'ACTIVO' },
              select: { estado: true, rol: { select: { nombre: true } } },
            });
            rolesResultantes = nombresDeRoles;
          } else if (relaciones.length === 1 && administraLaSede === false) {
            // Comportamiento histórico: un único vínculo y cambia de rol.
            relacion = await tx.usuarioRol.update({
              where: { id: relaciones[0].id },
              data: { rolId: rol.id, estado: 'ACTIVO' },
              select: { estado: true, rol: { select: { nombre: true } } },
            });
            rolesResultantes = [rol.nombre];
          } else {
            // Sin vínculo previo o cuenta dual que gana el rol que le faltaba.
            relacion = await tx.usuarioRol.create({
              data: {
                usuarioId: usuarioExistente.id,
                barberiaId,
                rolId: rol.id,
                estado: 'ACTIVO',
              },
              select: { estado: true, rol: { select: { nombre: true } } },
            });
            rolesResultantes = [...nombresDeRoles, rol.nombre];
          }
          if (rol.nombre === ROL_ADMIN_BARBERIA) {
            const u = await tx.usuario.findUnique({
              where: { id: usuarioExistente.id },
              select: { tambienAtiendeComoBarbero: true },
            });
            if (u?.tambienAtiendeComoBarbero) {
              const rb = await tx.rol.findUnique({
                where: { nombre: ROL_BARBERO },
                select: { id: true },
              });
              if (rb) {
                await tx.usuarioRol.createMany({
                  data: [
                    {
                      usuarioId: usuarioExistente.id,
                      rolId: rb.id,
                      barberiaId,
                      estado: 'ACTIVO',
                    },
                  ],
                  skipDuplicates: true,
                });
              }
            }
          }

          if (
            rol.nombre === ROL_BARBERO &&
            dto.conservarRolAdministrador === true
          ) {
            await tx.usuario.update({
              where: { id: usuarioExistente.id },
              data: { tambienAtiendeComoBarbero: true },
            });
          }

          await this.auditoria.registrarEvento(
            {
              usuarioId: solicitante.id,
              barberiaId,
              accion: 'PERSONAL_SEDE_VINCULADO',
              entidad: 'usuarios',
              entidadId: usuarioExistente.id,
              contexto: {
                correo: usuarioExistente.correo,
                rol: relacion.rol.nombre,
                estadoSede: relacion.estado,
                cuentaReutilizada: true,
              },
            },
            tx,
          );
          return {
            id: usuarioExistente.id,
            nombreCompleto: usuarioExistente.nombreCompleto,
            correo: usuarioExistente.correo,
            telefono: usuarioExistente.telefono,
            estado: usuarioExistente.estadoCuenta,
            estadoSede: relacion.estado,
            // Los roles que la cuenta tiene en ESTA sede: en la cuenta dual son
            // dos y la interfaz necesita verlos para pintar el vínculo real.
            roles: rolesResultantes,
            reutilizado: true,
          };
        }

        const rol = await tx.rol.findUnique({
          where: { nombre: dto.rolNombre },
          select: { id: true, nombre: true },
        });
        if (!rol)
          throw new InternalServerErrorException(
            `El rol ${dto.rolNombre} no existe en el catálogo.`,
          );

        // Fase 3 · la comprobación también cubre la cuenta NUEVA. Con el flag
        // de segunda confirmación se degrada al admin anterior y se crea el
        // nuevo; sin él se mantiene el 409 `SEDE_YA_TIENE_ADMIN`.
        if (rol.nombre === ROL_ADMIN_BARBERIA) {
          if (dto.reemplazarAdminActual === true) {
            const adminAnterior = await tx.usuarioRol.findFirst({
              where: {
                barberiaId,
                estado: 'ACTIVO',
                rol: { nombre: ROL_ADMIN_BARBERIA },
              },
              select: { id: true },
            });
            if (adminAnterior) {
              await tx.usuarioRol.update({
                where: { id: adminAnterior.id },
                data: { estado: 'INACTIVO' },
              });
            }
          } else {
            await asegurarSedeSinAdmin(tx, barberiaId);
          }
        }

        const telefonoExistente = await tx.usuario.findFirst({
          where: { telefono },
          select: { id: true },
        });
        if (telefonoExistente) {
          throw new ConflictException('El teléfono ya está registrado.');
        }

        // I-08 · rechazar secuencias triviales (0000000000, 1111111111, etc.)
        if (/^(\d)\1{9}$/.test(telefono)) {
          throw new ConflictException(
            'El teléfono no puede ser una secuencia repetitiva (ej. 0000000000).',
          );
        }

        const passwordHash = await bcrypt.hash(dto.password, 10);
        const usuario = await tx.usuario.create({
          data: {
            nombreCompleto: dto.nombreCompleto.trim(),
            correo,
            telefono,
            passwordHash,
            usuarioRoles: {
              create: { rolId: rol.id, barberiaId, estado: 'ACTIVO' },
            },
          },
          select: {
            id: true,
            nombreCompleto: true,
            correo: true,
            telefono: true,
            estadoCuenta: true,
            usuarioRoles: {
              where: { barberiaId },
              select: { estado: true, rol: { select: { nombre: true } } },
            },
          },
        });
        if (rol.nombre === ROL_ADMIN_BARBERIA && dto.reemplazarAdminActual === true) {
          await tx.barberia.update({
            where: { id: barberiaId },
            data: { responsableId: usuario.id },
          });
        }

        if (rol.nombre === ROL_ADMIN_BARBERIA) {
          const u = await tx.usuario.findUnique({
            where: { id: usuario.id },
            select: { tambienAtiendeComoBarbero: true },
          });
          if (u?.tambienAtiendeComoBarbero) {
            const rb = await tx.rol.findUnique({
              where: { nombre: ROL_BARBERO },
              select: { id: true },
            });
            if (rb) {
              await tx.usuarioRol.createMany({
                data: [
                  {
                    usuarioId: usuario.id,
                    rolId: rb.id,
                    barberiaId,
                    estado: 'ACTIVO',
                  },
                ],
                skipDuplicates: true,
              });
            }
          }
        }
        await this.auditoria.registrarEvento(
          {
            usuarioId: solicitante.id,
            barberiaId,
            accion: 'PERSONAL_SEDE_CREADO',
            entidad: 'usuarios',
            entidadId: usuario.id,
            contexto: { correo, rol: rol.nombre, cuentaReutilizada: false },
          },
          tx,
        );
        return {
          id: usuario.id,
          nombreCompleto: usuario.nombreCompleto,
          correo: usuario.correo,
          telefono: usuario.telefono,
          estado: usuario.estadoCuenta,
          estadoSede: usuario.usuarioRoles[0]?.estado ?? 'ACTIVO',
          roles: usuario.usuarioRoles.map((item) => item.rol.nombre),
          reutilizado: false,
        };
      });
    } catch (error: any) {
      // F6 · si el rechazo viene del trigger de administrador único, se responde
      // el MISMO contrato que la regla de dominio: 409 `SEDE_YA_TIENE_ADMIN` con
      // `adminActual`. La transacción ya está abortada, así que la consulta se
      // hace con el cliente normal (ve al ganador ya confirmado).
      if (dto.rolNombre === ROL_ADMIN_BARBERIA && esConflictoAdminUnico(error)) {
        await asegurarSedeSinAdmin(this.prisma, barberiaId);
      }

      if (error?.code === 'P2002') {
        const colision = clasificarColisionPersonal(error);
        if (colision === 'telefono') {
          throw new ConflictException('El teléfono ya está registrado.');
        }
        if (colision === 'otro') {
          throw new ConflictException(
            'La invitación entra en conflicto con una restricción de unicidad.',
          );
        }
        if (intento >= MAX_INTENTOS_INVITAR_PERSONAL) {
          throw new ConflictException(
            `No fue posible completar la invitación tras ${MAX_INTENTOS_INVITAR_PERSONAL} intentos concurrentes. Inténtalo de nuevo.`,
          );
        }

        // Solo correo y la asignación usuario/rol/sede son colisiones
        // recuperables: tras esperar, la siguiente transacción vuelve a leer
        // el estado ganador y reutiliza la cuenta o vínculo que ya se creó.
        const esperaMs = ESPERA_BASE_COLISION_MS * 2 ** (intento - 1);
        await new Promise((resolve) => setTimeout(resolve, esperaMs));
        return this.intentarInvitarPersonal(
          barberiaId,
          dto,
          solicitante,
          intento + 1,
        );
      }
      throw error;
    }
  }

  async actualizarPersonal(
    barberiaId: string,
    usuarioId: string,
    dto: ActualizarPersonalDto,
    solicitante: UsuarioAutenticado,
  ) {
    this.assertAdminPersonal(barberiaId, solicitante);
    if (usuarioId === solicitante.id && !esAdministradorGlobal(solicitante)) {
      throw new ForbiddenException(
        'No puedes cambiar tu propio rol o estado en esta sede.',
      );
    }

    // I-06: los campos son independientes, pero una petición vacía no describe
    // ninguna operación. Se rechaza aquí y no con un 400 de validación para que
    // el mensaje diga qué falta en lugar de listar los campos del DTO.
    if (
      dto.estado === undefined &&
      dto.rolNombre === undefined &&
      dto.quitarRolBarbero === undefined
    ) {
      throw reglaDeNegocio(
        'SIN_CAMBIOS',
        'Indica al menos el estado o el rol que quieres cambiar.',
      );
    }

    const [usuario, rol] = await Promise.all([
      this.prisma.usuario.findUnique({
        where: { id: usuarioId },
        select: { id: true, nombreCompleto: true, correo: true, telefono: true, estadoCuenta: true },
      }),
      // Sin `rolNombre` no hay nada que resolver: se conserva el rol actual.
      dto.rolNombre
        ? this.prisma.rol.findUnique({
            where: { nombre: dto.rolNombre },
            select: { id: true, nombre: true },
          })
        : Promise.resolve(null),
    ]);
    if (!usuario) throw new NotFoundException('Miembro no encontrado.');
    if (dto.rolNombre && !rol)
      throw new InternalServerErrorException(
        `El rol ${dto.rolNombre} no existe en el catálogo.`,
      );
    const relaciones = await this.prisma.usuarioRol.findMany({
      where: { usuarioId, barberiaId },
      // I-06: se leen estado y rol actuales para poder devolver cómo queda el
      // vínculo cuando la petición no envió uno de los dos campos.
      select: { id: true, estado: true, rol: { select: { nombre: true } } },
    });
    // Cuenta dual · activar/desactivar el rol BARBERO sin tocar el de admin.
    if (dto.quitarRolBarbero === true) {
      const barberoRel = relaciones.find((r) => r.rol?.nombre === ROL_BARBERO);
      const adminRel = relaciones.find((r) => r.rol?.nombre === ROL_ADMIN_BARBERIA);
      await this.prisma.$transaction(async (tx) => {
        if (barberoRel) {
          await tx.usuarioRol.delete({ where: { id: barberoRel.id } });
        }
        await tx.usuario.update({
          where: { id: usuarioId },
          data: { tambienAtiendeComoBarbero: false, tokenVersion: { increment: 1 } },
        });
        await this.auditoria.registrarEvento(
          {
            usuarioId: solicitante.id,
            barberiaId,
            accion: 'PERSONAL_SEDE_ACTUALIZADO',
            entidad: 'usuarios',
            entidadId: usuarioId,
            contexto: { quitarRolBarbero: true },
          },
          tx,
        );
      });
      return {
        id: usuario.id,
        nombreCompleto: usuario.nombreCompleto,
        correo: usuario.correo,
        telefono: usuario.telefono,
        ['estadoCuenta']: usuario.estadoCuenta,
        estado: usuario.estadoCuenta,
        estadoSede: adminRel?.estado ?? 'ACTIVO',
        roles: [ROL_ADMIN_BARBERIA],
      };
    }

    if (
      dto.conservarRolAdministrador === true &&
      dto.rolNombre === ROL_BARBERO
    ) {
      const administraLaSede =
        relaciones.some((r) => r.rol?.nombre === ROL_ADMIN_BARBERIA) ||
        (await this.prisma.barberia.findUnique({
          where: { id: barberiaId },
          select: { responsableId: true },
        }))?.responsableId === usuarioId;
      if (!administraLaSede) {
        throw new ForbiddenException(
          'Solo el administrador de la sede puede activar el rol de barbero.',
        );
      }
      const rolBarbero = await this.prisma.rol.findUnique({
        where: { nombre: ROL_BARBERO },
        select: { id: true },
      });
      if (!rolBarbero) throw new InternalServerErrorException('Rol BARBERO no existe.');
      await this.prisma.$transaction(async (tx) => {
        await tx.usuarioRol.createMany({
          data: [
            {
              usuarioId,
              rolId: rolBarbero.id,
              barberiaId,
              estado: 'ACTIVO',
            },
          ],
          skipDuplicates: true,
        });
        await tx.usuario.update({
          where: { id: usuarioId },
          data: { tambienAtiendeComoBarbero: true },
        });
        await this.auditoria.registrarEvento(
          {
            usuarioId: solicitante.id,
            barberiaId,
            accion: 'PERSONAL_SEDE_ACTUALIZADO',
            entidad: 'usuarios',
            entidadId: usuarioId,
            contexto: { activarBarbero: true },
          },
          tx,
        );
      });
      return {
        id: usuario.id,
        nombreCompleto: usuario.nombreCompleto,
        correo: usuario.correo,
        telefono: usuario.telefono,
        ['estadoCuenta']: usuario.estadoCuenta,
        estado: usuario.estadoCuenta,
        estadoSede: 'ACTIVO',
        roles: [ROL_ADMIN_BARBERIA, ROL_BARBERO],
      };
    }

    if (relaciones.length === 0)
      throw new NotFoundException(
        'El usuario no pertenece al personal de esta sede.',
      );
    if (relaciones.length > 1)
      throw new ConflictException(
        'El miembro tiene más de un rol en esta sede; regulariza sus asignaciones antes de editarlo.',
      );

    try {
      const actualizado = await this.prisma.$transaction(async (tx) => {
        // Fase 1 · promover a ADMIN_BARBERIA también es «asignar» el rol: la
        // sede no puede quedar con dos dueños por esta tercera puerta.
        if (rol?.nombre === ROL_ADMIN_BARBERIA) {
          await asegurarSedeSinAdmin(tx, barberiaId, usuarioId);
        }

        await tx.usuarioRol.update({
          where: { id: relaciones[0].id },
          // Solo se escribe lo que llegó: `rolId` sin `rolNombre` borraría el
          // rol del miembro, y `estado` sin `estado` es un no-op que la
          // auditoría registraría como cambio.
          data: {
            ...(rol && { rolId: rol.id }),
            ...(dto.estado && { estado: dto.estado }),
          },
        });

        // I-01 · D24: desactivar el vínculo tiene que cortar la sesión YA, no en
        // el siguiente login. Filtrar `usuario_roles` en `login` impide volver a
        // firmar el rol, pero un token ya emitido conserva su claim hasta 24 h
        // (`expiresIn`). Subir `tokenVersion` invalida todos sus tokens en la
        // petición siguiente —401 en `JwtStrategy`— y es la misma palanca que ya
        // usan las suspensiones de cuenta. Al reactivar NO se sube: el vínculo
        // vuelve a estar ACTIVO y el usuario entra de nuevo con sus roles.
        if (dto.estado === 'INACTIVO') {
          await tx.usuario.update({
            where: { id: usuarioId },
            data: { tokenVersion: { increment: 1 } },
          });
        }

        await this.auditoria.registrarEvento(
          {
            usuarioId: solicitante.id,
            barberiaId,
            accion: 'PERSONAL_SEDE_ACTUALIZADO',
            entidad: 'usuarios',
            entidadId: usuarioId,
            contexto: {
              rol: rol?.nombre ?? null,
              estado: dto.estado ?? null,
            },
          },
          tx,
        );
        return tx.usuario.findUniqueOrThrow({
          where: { id: usuarioId },
          select: {
            id: true,
            nombreCompleto: true,
            correo: true,
            telefono: true,
            estadoCuenta: true,
          },
        });
      });
      return {
        ...actualizado,
        estado: actualizado.estadoCuenta,
        // Lo que no vino se queda como estaba: el cliente recibe el estado
        // resultante, no el que (no) envió.
        estadoSede: dto.estado ?? relaciones[0].estado,
        roles: [dto.rolNombre ?? relaciones[0].rol.nombre],
      };
    } catch (error: any) {
      if (error?.code === 'P2002')
        throw new ConflictException(
          'La asignación de rol de este miembro ya existe en la sede.',
        );
      throw error;
    }
  }

  /** El ADMINISTRADOR tiene acceso transversal: no está acotado a una barbería. */
  private esAdministrador(usuario: UsuarioAutenticado): boolean {
    return esAdministradorGlobal(usuario);
  }

  /**
   * E1-05/E1-07: criterio único para `codigoAcceso` y `enlaceUnico`. Lo usan
   * tanto la lectura por id como la lista de sedes, para que no vuelvan a
   * existir dos reglas distintas para el mismo dato.
   */
  private veCodigoDe(barberiaId: string, usuario: UsuarioAutenticado): boolean {
    return (
      this.esAdministrador(usuario) ||
      this.tieneAlgunRolEnBarberia(barberiaId, usuario, ['ADMIN_BARBERIA'])
    );
  }

  /**
   * Lista el personal (barberos y administradores) de una barbería.
   *
   * Puede leerla un ADMIN_BARBERIA o un BARBERO de esa misma barbería, y el
   * ADMINISTRADOR global por la regla global. Cualquier otro recibe 403.
   *
   * El correo y el teléfono son datos de contacto: solo los ve un
   * administrador. Un BARBERO recibe el resto de campos sin esos dos.
   */
  async findPersonal(barberiaId: string, usuario: UsuarioAutenticado) {
    const esAdminDeSede =
      !!usuario &&
      this.tieneAlgunRolEnBarberia(barberiaId, usuario, ['ADMIN_BARBERIA']);
    // 26 dic 2026 · el ADMINISTRADOR global entra en modo solo lectura: puede
    // leer el listado, pero NO ve el contacto (correo/teléfono), igual que un
    // BARBERO. Solo el ADMIN_BARBERIA real de la sede ve esos datos.
    const esAdmin = esAdminDeSede;
    const puedeLeer =
      esAdminDeSede ||
      (!!usuario && this.esAdministrador(usuario)) ||
      (!!usuario &&
        this.tieneAlgunRolEnBarberia(barberiaId, usuario, ['BARBERO']));

    if (!puedeLeer) {
      throw new ForbiddenException(
        'No posees el rol ADMIN_BARBERIA ni BARBERO en esa barbería.',
      );
    }

    const roles = await this.prisma.usuarioRol.findMany({
      where: { barberiaId },
      // H61 (Ola 3): SIN `orderBy` el listado salía en el orden FÍSICO de las
      // filas, así que el mismo endpoint devolvía el personal en distinto orden
      // entre corridas y la prueba que mira `body[0]` fallaba según qué filas
      // hubieran ocupado antes esos huecos de página. Orden estable y con
      // sentido: primero el ADMIN_BARBERIA de la sede (los nombres de rol van en
      // orden alfabético) y, dentro del mismo rol, por correo.
      orderBy: [{ rol: { nombre: 'asc' } }, { usuario: { correo: 'asc' } }],
      include: {
        usuario: {
          select: {
            id: true,
            nombreCompleto: true,
            correo: true,
            telefono: true,
            estadoCuenta: true,
          },
        },
        rol: true,
      },
    });

    // Group by user since a user might have multiple roles in the same barberia
    const userMap = new Map<string, any>();
    for (const r of roles) {
      if (!userMap.has(r.usuario.id)) {
        userMap.set(r.usuario.id, {
          id: r.usuario.id,
          nombreCompleto: r.usuario.nombreCompleto,
          correo: r.usuario.correo,
          telefono: r.usuario.telefono,
          estado: r.usuario.estadoCuenta,
          estadoSede: r.estado,
          roles: [],
        });
      }
      userMap.get(r.usuario.id).roles.push(r.rol.nombre);
    }

    const personal = Array.from(userMap.values());

    if (esAdmin) {
      return personal;
    }

    // BARBERO: se elimina el contacto del payload, no se deja en `undefined`
    // para que no aparezca al serializar.
    return personal.map(({ correo: _correo, telefono: _telefono, ...resto }) => resto);
  }

  // ── LISTAR (del responsable y del staff asignado por rol) ─────────────────

  /**
   * E1-07. Lista las sedes del usuario: las que RESPONSABILIZA y las que le
   * pertenecen por fila `usuario_roles` (H-01).
   *
   * H-01: filtrar solo por `responsableId` dejaba fuera al staff que la
   * plataforma creó desde `/admin/usuarios` con `usuario_roles.barberia_id`
   * (ADMIN_BARBERIA o BARBERO de la sede sin ser su `responsableId`). Ese
   * usuario recibía `[]` en el hub, no podía activar la sede y el
   * `tenantGuard` del frontend le bloqueaba `/admin/agenda` y el resto de las
   * vistas de staff, aunque el backend le reconocía el rol (E1-06 ya aceptaba
   * activar por rol). El `OR` de Prisma devuelve cada sede UNA sola vez —sin
   * duplicados— aunque el usuario sea a la vez responsable y staff de la misma
   * barbería, porque es una única consulta `findMany`.
   *
   * El filtro por `responsableId` ya impide sacar barberías ajenas, pero eso no
   * es lo mismo que la regla del código de acceso: quien figura como responsable
   * puede no tener su fila `usuario_roles` (la corrupción que ya hubo en E1-04),
   * y entonces recibiría `codigoAcceso` y `enlaceUnico` sin ser administrador de
   * nada. Por eso cada sede de la lista pasa por el MISMO criterio que usa
   * `findOne`: la puerta de entrada solo se entrega al ADMIN_BARBERIA de esa sede
   * y al ADMINISTRADOR global.
   */
  async findAllByResponsable(
    responsableId: string,
    usuario: UsuarioAutenticado,
  ): Promise<(BarberiaResponseDto | BarberiaLecturaDto)[]> {
    // D05 · el ADMINISTRADOR global es transversal: no está atado a ninguna
    // sede, así que el filtro por `responsableId` / `usuario_roles` le devolvía
    // `[]`. Sin sedes en el hub, el `tenantGuard` del frontend lo dejaba en un
    // selector vacío: un callejón sin salida para el único rol que debe
    // supervisar toda la plataforma.
    //
    // Su listado es el de la plataforma —todas las sedes ACTIVAS, sin filtro de
    // pertenencia—. Las suspendidas siguen fuera a propósito: entrar a una sede
    // que no opera lleva a 403/409 en cada pantalla. El inventario COMPLETO
    // (activas e inactivas) sigue disponible para la administración de
    // plataforma en `GET /shops/all`.
    if (esAdministradorGlobal(usuario)) {
      const sedes = await this.prisma.barberia.findMany({
        where: { estado: 'ACTIVO' },
        orderBy: { nombre: 'asc' },
        include: {
          responsable: { select: { nombreCompleto: true, estadoCuenta: true } },
          // Admin ACTIVO real de la sede (para no mostrar al global creador).
          usuarioRoles: {
            where: { estado: 'ACTIVO', rol: { nombre: ROL_ADMIN_BARBERIA } },
            select: {
              usuario: { select: { nombreCompleto: true, estadoCuenta: true } },
            },
            orderBy: { id: 'asc' },
            take: 1,
          },
        },
      });

      // `veCodigoDe` también da `true` al global, así que aquí se entrega el
      // formulario completo (con `codigoAcceso` y `enlaceUnico`) de cada sede.
      return sedes.map((sede) => this.toResponse(sede));
    }

    const tieneRol = (nombre: string) =>
      usuario.rolesDetallados?.some((r) => r.nombre === nombre) ||
      usuario.roles?.includes(nombre);

    const esStaff =
      tieneRol('ADMINISTRADOR') ||
      tieneRol('ADMIN_BARBERIA') ||
      tieneRol('BARBERO');

    if (!esStaff && tieneRol('CLIENTE')) {
      const vinculaciones = await this.prisma.clienteBarberia.findMany({
        where: {
          usuarioId: usuario.id,
          estadoVinculacion: 'ACTIVO',
          barberia: { estado: 'ACTIVO' },
        },
        include: {
          barberia: true,
        },
        orderBy: { barberia: { nombre: 'asc' } },
      });
      const results = vinculaciones
        .map((v) => v.barberia)
        .filter((b) => !!b)
        .map((b) =>
          this.veCodigoDe(b.id, usuario)
            ? this.toResponse(b)
            : this.toLectura(b),
        );
      return results;
    }

    // H-01 · OR sin duplicados: una sola consulta trae las sedes donde es
    // responsable Y las que tiene asignadas por rol de staff en usuario_roles.
    //
    // MAPA-3 · misma regla de visibilidad que las dos ramas de arriba: una sede
    // suspendida no se ofrece en el hub porque `VinculoBarberiaGuard` la rechaza
    // con 403 en todas sus pantallas, así que la tarjeta era un callejón sin
    // salida («mi barbería desapareció / no me deja entrar»). El inventario
    // completo sigue disponible para la administración de plataforma en
    // `GET /shops/all`.
    const barberias = await this.prisma.barberia.findMany({
      where: {
        estado: 'ACTIVO',
        OR: [
          { responsableId },
          {
            usuarioRoles: {
              some: {
                usuarioId: usuario.id,
                estado: 'ACTIVO',
                rol: { nombre: { in: ['ADMIN_BARBERIA', 'BARBERO'] } },
              },
            },
          },
        ],
      },
      orderBy: { nombre: 'asc' },
    });
    return barberias.map((b) =>
      this.veCodigoDe(b.id, usuario) ? this.toResponse(b) : this.toLectura(b),
    );
  }

  // ── LISTAR TODAS (solo ADMINISTRADOR) ───────────────────────────────────

  async findAll(): Promise<BarberiaResponseDto[]> {
    const barberias = await this.prisma.barberia.findMany({
      orderBy: { nombre: 'asc' },
      include: {
        responsable: { select: { nombreCompleto: true, estadoCuenta: true } },
        usuarioRoles: {
          where: { estado: 'ACTIVO', rol: { nombre: ROL_ADMIN_BARBERIA } },
          select: {
            usuario: { select: { nombreCompleto: true, estadoCuenta: true } },
          },
          orderBy: { id: 'asc' },
          take: 1,
        },
      },
    });
    return barberias.map((b) => this.toResponse(b));
  }

  // ── OBTENER UNA ────────────────────────────────────────────────────────────

  /**
   * E1-05 (decisión 3): cualquier usuario autenticado puede leer una barbería,
   * pero `codigoAcceso` y `enlaceUnico` —que son la puerta de entrada— solo se
   * entregan al ADMIN_BARBERIA de esa barbería y al ADMINISTRADOR global.
   */
  async findOne(
    id: string,
    usuario: UsuarioAutenticado,
  ): Promise<BarberiaResponseDto | BarberiaLecturaDto> {
    const barberia = await this.prisma.barberia.findUnique({ where: { id } });
    if (!barberia) {
      throw new NotFoundException(`Barbería ${id} no encontrada.`);
    }

    return this.veCodigoDe(id, usuario)
      ? this.toResponse(barberia)
      : this.toLectura(barberia);
  }

  // ── INVITACIÓN DE LA SEDE (E3-12/2 · regla 1.10) ───────────────────────────

  /**
   * Devuelve la puerta de entrada de UNA sede: su código y su enlace único.
   *
   * El decorador de la ruta (`@Roles('ADMIN_BARBERIA', 'ADMINISTRADOR')`) no
   * basta y esa es la razón de que esto sea un método y no un `findOne`: la ruta
   * usa `:id`, así que el `RolesGuard` NO resuelve la sede del parámetro y un
   * ADMIN_BARBERIA de la sede B pasaría el guard preguntando por la A. La
   * pertenencia la exige aquí la MISMA regla que entrega el código en la lectura
   * por id (`veCodigoDe`, E1-05/E1-07): el ADMIN_BARBERIA de ESA sede y el
   * ADMINISTRADOR global.
   *
   * Antes de E3-12/2 esto era un `findOne`, que no fallaba: devolvía la LECTURA
   * abierta de la sede ajena —200 con datos de contacto y sin código—, así que un
   * admin recibía 200 sobre una sede que no es suya. Un 200 es una respuesta
   * legible como «es tuya»; por eso aquí el rechazo es explícito.
   */
  async obtenerInvitacion(
    id: string,
    usuario: UsuarioAutenticado,
  ): Promise<InvitacionSedeDto> {
    const barberia = await this.prisma.barberia.findUnique({
      where: { id },
      select: { id: true, nombre: true, codigoAcceso: true, enlaceUnico: true },
    });

    if (!barberia) {
      throw new NotFoundException(`Barbería ${id} no encontrada.`);
    }

    if (!this.veCodigoDe(id, usuario)) {
      throw new ForbiddenException(
        'Solo el ADMIN_BARBERIA de esa barbería (o el ADMINISTRADOR global) puede ver su invitación.',
      );
    }

    return plainToInstance(InvitacionSede, {
      barberiaId: barberia.id,
      nombre: barberia.nombre,
      codigoAcceso: barberia.codigoAcceso,
      enlaceUnico: barberia.enlaceUnico,
    });
  }

  // ── ACTUALIZAR ─────────────────────────────────────────────────────────────

  /**
   * Solo el responsable o el ADMINISTRADOR global puede actualizar.
   * Comprobación de pertenencia: authUserId === barberia.responsableId
   *
   * E3-13 · D26/D27: la edición directa ya no lo puede todo. Solo
   * `descripcion`, `ubicacion`, `logoUrl` y `telefono`; el nombre y el estado se
   * rechazan con 422 porque tienen su propio camino (solicitud aprobada y
   * soft-delete). Cambiar el teléfono exige la contraseña actual.
   */
  async update(
    id: string,
    authUserId: string,
    dto: UpdateBarberiaDto,
    esGlobal = false,
  ): Promise<BarberiaResponseDto> {
    if (dto.nombre !== undefined) {
      throw reglaDeNegocio(
        'NOMBRE_REQUIERE_SOLICITUD',
        'El nombre de la barbería solo cambia mediante una solicitud aprobada por la administración.',
      );
    }

    if (dto.estado !== undefined) {
      throw reglaDeNegocio(
        'ESTADO_NO_EDITABLE',
        'El estado de la barbería no se edita aquí: usa PATCH /barberias/:id/estado para suspenderla o reactivarla.',
      );
    }

    const barberia = await this.prisma.barberia.findUnique({ where: { id } });
    if (!barberia) {
      throw new NotFoundException(`Barbería ${id} no encontrada.`);
    }

    if (!esGlobal && !(await this.esAdminActivoDeSede(authUserId, id))) {
      throw new ForbiddenException(
        'Solo el administrador activo de esta sede puede modificarla.',
      );
    }

    if (dto.telefono !== undefined && dto.telefono !== barberia.telefono) {
      // I-08 · validar secuencia repetitiva al cambiar teléfono
      if (/^(\d)\1{9}$/.test(dto.telefono)) {
        throw new ConflictException(
          'El teléfono no puede ser una secuencia repetitiva (ej. 0000000000).',
        );
      }
      await this.verificarPasswordActual(authUserId, dto.passwordActual);
    }

    const updated = await this.prisma.barberia.update({
      where: { id },
      data: {
        ...(dto.descripcion !== undefined && { descripcion: dto.descripcion }),
        ...(dto.telefono !== undefined && { telefono: dto.telefono }),
        ...(dto.ubicacion !== undefined && { ubicacion: dto.ubicacion }),
        ...(dto.logoUrl !== undefined && { logoUrl: dto.logoUrl }),
      },
    });

    return this.toResponse(updated);
  }

  /**
   * D27 · el teléfono es un dato de contacto: cambiarlo exige la contraseña
   * actual del solicitante. La comparación es la misma que en el login
   * (`bcrypt.compare`, timing-safe) y nunca se registra el valor.
   */
  private async verificarPasswordActual(
    usuarioId: string,
    passwordActual?: string,
  ): Promise<void> {
    if (!passwordActual) {
      throw reglaDeNegocio(
        'PASSWORD_REQUERIDA',
        'Cambiar el teléfono exige tu contraseña actual (D27).',
      );
    }

    const usuario = await this.prisma.usuario.findUnique({
      where: { id: usuarioId },
      select: { passwordHash: true },
    });

    const valida =
      !!usuario && (await bcrypt.compare(passwordActual, usuario.passwordHash));

    if (!valida) {
      throw reglaDeNegocio(
        'PASSWORD_INCORRECTA',
        'La contraseña actual no es correcta.',
      );
    }
  }

  // ── CAMBIAR ESTADO (E2-07: suspender y reactivar, no «eliminar») ───────────

  /**
   * E2-07 · suspender (`INACTIVO`) y reactivar (`ACTIVO`) son la MISMA operación
   * con dos valores, así que comparten ruta y reglas.
   *
   * Antes `DELETE /barberias/:id` solo sabía desactivar —y con un verbo que dice
   * «eliminar» aunque el efecto sea «suspender»—, así que volver a activar una
   * sede exigía tocar la base a mano. Sigue siendo una decisión de plataforma
   * (decisión 4: el `@Roles` de la ruta solo admite ADMINISTRADOR), y el método
   * conserva su comprobación de responsable para no depender solo del guard.
   *
   * Idempotente: pedir el estado que ya tiene no escribe ni falla.
   */
  async cambiarEstado(
    id: string,
    authUserId: string,
    estado: 'ACTIVO' | 'INACTIVO',
    esGlobal = false,
  ): Promise<void> {
    const barberia = await this.prisma.barberia.findUnique({ where: { id } });
    if (!barberia) {
      throw new NotFoundException(`Barbería ${id} no encontrada.`);
    }

    if (!esGlobal && !(await this.esAdminActivoDeSede(authUserId, id))) {
      throw new ForbiddenException(
        'Solo el administrador activo de esta sede puede cambiar su estado.',
      );
    }

    if (barberia.estado === estado) {
      return;
    }

    // P-SD-4: el cambio y su rastro salen juntos (misma transacción): no puede
    // quedar la sede suspendida sin el evento ni el evento sin la suspensión.
    // El contexto guarda anterior/nuevo, que es lo que la auditoría de una
    // suspensión tiene que poder responder un mes después.
    await this.prisma.$transaction(async (tx) => {
      await tx.barberia.update({
        where: { id },
        data: { estado },
      });

      // I-01 · suspender la sede tiene que cortar las sesiones de TODO su
      // personal, no solo impedir el login futuro: el token ya firmado lleva
      // `ADMIN_BARBERIA`/`BARBERO` con esta sede en su claim hasta 24 h
      // (`expiresIn`). Se sube `tokenVersion` en la MISMA transacción —misma
      // palanca que la suspensión de cuenta (D24) y la baja de un miembro en Mi
      // Personal— así que el personal sale con 401 en su petición siguiente.
      //
      // Al REACTIVAR no se toca: igual que al reactivar un vínculo, el acceso
      // vuelve entrando por `login`, donde ya se firma la sede activa.
      if (estado === 'INACTIVO') {
        const personal = await tx.usuarioRol.findMany({
          where: { barberiaId: id, estado: 'ACTIVO' },
          select: { usuarioId: true },
        });
        // Un usuario puede tener más de una fila aquí; `id: { in }` no admite
        // repetidos y la versión debe subir UNA vez, no una por fila.
        const ids = [...new Set(personal.map((p) => p.usuarioId))];
        if (ids.length > 0) {
          await tx.usuario.updateMany({
            where: { id: { in: ids } },
            data: { tokenVersion: { increment: 1 } },
          });
        }
      }

      await this.auditoria.registrarEvento(
        {
          usuarioId: authUserId,
          accion:
            estado === 'INACTIVO'
              ? 'BARBERIA_SUSPENDIDA'
              : 'BARBERIA_REACTIVADA',
          entidad: 'barberias',
          entidadId: id,
          contexto: {
            anterior: { estado: barberia.estado },
            nuevo: { estado },
          },
        },
        tx,
      );
    });

    this.logger.log(
      `Barbería ${id} pasó a ${estado} por usuario ${authUserId}`,
    );
  }

  // ── VINCULAR CLIENTE A BARBERÍA (T2.2) ─────────────────────────────────────

  /**
   * Vincula a un usuario a una barbería utilizando su código de acceso.
   * Si el usuario ya tiene 5 o más vinculaciones, la nueva queda PENDIENTE.
   * Utiliza SERIALIZABLE para evitar condición de carrera en el conteo.
   *
   * H71 · D21: un vínculo `DESVINCULADO` NO se devuelve muerto. Hasta E3-12 ese
   * estado no lo escribía nadie, así que devolver la fila tal cual era inocuo;
   * desde que el rechazo de la 6.ª vinculación lo escribe, devolverla sin más
   * dejaba al cliente condenado de por vida, porque la única fila posible del
   * par (usuario, sede) ya existía y el `uk_cliente_barberia` impide crear otra.
   * Ahora la fila se REABRE: vuelve a la circulación y, si el cliente sigue por
   * encima del límite de D10, otra vez a la bandeja de la plataforma.
   *
   * E3-12/3: ese MISMO estado es el que libera el cupo. Al cerrar un vínculo el
   * cliente recupera la plaza (el conteo de abajo solo mira los vivos), así que
   * quien se desvincula de una sede no queda condenado a la bandeja de
   * aprobación para la siguiente.
   */
  async vincularCliente(
    usuarioId: string,
    dto: VincularBarberiaDto | UnirseBarberiaDto,
  ) {
    // E3-12/2: la sede se resuelve por la puerta que trajo el cliente —código o
    // enlace único—, pero TODO lo demás (el conteo de D10, la reapertura de H71,
    // la auditoría y el estado resultante) es exactamente el mismo camino que ya
    // estaba blindado. Resolver la puerta es lo único que cambia.
    const puerta = this.resolverPuertaDeEntrada(dto);

    // H71: la transacción devuelve la fila Y, si tocó reabrir, lo que hay que
    // avisar. El aviso se despacha DESPUÉS del commit y fuera de la transacción.
    const { vinculo, reapertura } = await withSerializableTransaction(
      this.prisma,
      async (tx) => {
        const barberia = await tx.barberia.findUnique({
          where: puerta,
        });

        if (!barberia || barberia.estado !== 'ACTIVO') {
          throw new NotFoundException('Barbería no encontrada o inactiva.');
        }

        const existing = await tx.clienteBarberia.findUnique({
          where: {
            uk_cliente_barberia: {
              usuarioId,
              barberiaId: barberia.id,
            },
          },
        });

        // Idempotencia: un vínculo VIVO se devuelve tal cual. Volver a introducir
        // el código no cambia nada ni pide aprobación otra vez. Solo la fila
        // CERRADA se reabre.
        if (
          existing &&
          existing.estadoVinculacion !== ESTADOS_VINCULACION.DESVINCULADO
        ) {
          return { vinculo: existing, reapertura: null };
        }

        // Conteo estricto (T2.2) sobre los vínculos VIVOS. D10 limita las
        // barberías en las que el cliente ESTÁ, no las filas que alguna vez tuvo:
        // un `DESVINCULADO` conserva su historial (D20/D21) pero no ocupa plaza,
        // así que al cerrar un vínculo el cliente recupera el cupo. Ese único
        // filtro cubre también la fila que se está reabriendo —en la base todavía
        // está `DESVINCULADO`, y no se cuenta a sí misma—, y por eso la exclusión
        // explicita por `id` ya no hace falta.
        const count = await tx.clienteBarberia.count({
          where: {
            usuarioId,
            estadoVinculacion: { not: ESTADOS_VINCULACION.DESVINCULADO },
          },
        });

        // D10 · la 6.ª vinculación queda PENDIENTE_APROBACION hasta que el
        // ADMINISTRADOR la apruebe. El estado y el límite NO son literales de
        // aquí: los comparte con el flujo que la resuelve (E3-12), que es el
        // único que puede sacar a un cliente de esta espera.
        const estadoVinculacion =
          count >= LIMITE_VINCULACIONES
            ? ESTADOS_VINCULACION.PENDIENTE_APROBACION
            : ESTADOS_VINCULACION.ACTIVO;

        // H71 · D21: la fila cerrada se REABRE con el estado que le toca hoy
        // —pendiente si el cliente sigue por encima del límite, activa si ya
        // tiene hueco— y deja rastro del antes y el después (D28).
        if (existing) {
          const reactivada = await tx.clienteBarberia.update({
            where: { id: existing.id },
            data: { estadoVinculacion },
          });

          await this.auditoria.registrarEvento(
            {
              usuarioId,
              accion: 'VINCULACION_REACTIVADA',
              entidad: 'cliente_barberias',
              entidadId: existing.id,
              contexto: {
                barberiaId: barberia.id,
                anterior: { estadoVinculacion: existing.estadoVinculacion },
                nuevo: { estadoVinculacion },
              },
            },
            tx,
          );

          this.logger.log(
            `Vinculación ${existing.id} de ${usuarioId} con la barbería ${barberia.id} reabierta como ${estadoVinculacion}`,
          );
          return {
            vinculo: reactivada,
            reapertura: { nombreBarberia: barberia.nombre, estadoVinculacion },
          };
        }

        const esBarberiaActiva = count === 0; // Si es la primera, la marcamos como activa por defecto

        const nuevaVinculacion = await tx.clienteBarberia.create({
          data: {
            usuarioId,
            barberiaId: barberia.id,
            estadoVinculacion,
            esBarberiaActiva,
          },
        });

        this.logger.log(
          `Usuario ${usuarioId} vinculado a Barbería ${barberia.id}. Estado: ${estadoVinculacion}`,
        );
        return { vinculo: nuevaVinculacion, reapertura: null };
      },
    );

    // Solo hay algo que avisar cuando la reapertura devuelve trabajo a la
    // plataforma: si la fila volvió ACTIVA no hay nada que aprobar.
    if (
      reapertura &&
      reapertura.estadoVinculacion === ESTADOS_VINCULACION.PENDIENTE_APROBACION
    ) {
      this.avisarReaperturaPendiente(reapertura.nombreBarberia);
    }

    return vinculo;
  }

  /**
   * E3-12/2 · traduce la invitación que llegó por el cuerpo a la clave con la que
   * se BUSCA la sede, y rechaza las dos formas en que una puerta puede estar mal
   * pedida. Se ejecuta ANTES de abrir la transacción: un cuerpo inválido no tiene
   * por qué llegar a la base (ni ocupar una conexión serializable).
   *
   * El enlace se normaliza (`trim` + minúsculas) porque viaja IMPRESO: quien lo
   * escanea o lo pega suele arrastrar espacios y el diccionario del QR es
   * indiferente a las mayúsculas, mientras que `enlace_unico` se guarda siempre
   * en minúsculas (`create` lo compone con `generateSlug`). El código de acceso,
   * en cambio, solo se recorta: su alfabeto es de mayúsculas y quien lo teclea lo
   * hace en un campo que ya las fuerza (la pantalla del modal), así que reescribir
   * aquí lo que el usuario escribió solo escondería un código mal copiado.
   */
  private resolverPuertaDeEntrada(
    dto: PuertaDeEntradaSolicitada,
  ): { codigoAcceso: string } | { enlaceUnico: string } {
    const codigoAcceso = dto.codigoAcceso?.trim();
    const enlaceUnico = dto.enlaceUnico?.trim().toLowerCase();

    if (codigoAcceso && enlaceUnico) {
      throw reglaDeNegocio(
        'INVITACION_AMBIGUA',
        'Envía SOLO el código de acceso o SOLO el enlace de invitación de la sede, no los dos.',
      );
    }

    if (!codigoAcceso && !enlaceUnico) {
      throw reglaDeNegocio(
        'INVITACION_REQUERIDA',
        'Falta la puerta de entrada: envía el código de acceso o el enlace de invitación de la sede.',
      );
    }

    return codigoAcceso
      ? { codigoAcceso }
      : { enlaceUnico: enlaceUnico as string };
  }

  /**
   * H71 · avisa a la plataforma de que una vinculación cerrada volvió a pedir
   * paso, para que la bandeja de E3-12 no sea la única forma de enterarse.
   *
   * Best-effort y en segundo plano (H62): resolver la búsqueda de administradores
   * o encolar el aviso no puede hacer esperar al cliente que acaba de introducir
   * su código, y una cola caída tampoco puede dejar sin reabrir una vinculación
   * que en la base ya está reabierta. Todos los fallos se registran, ninguno sube.
   */
  private avisarReaperturaPendiente(nombreBarberia: string): void {
    void this.notificarReaperturaPendiente(nombreBarberia).catch(
      () => undefined,
    );
  }

  private async notificarReaperturaPendiente(
    nombreBarberia: string,
  ): Promise<void> {
    if (!this.notificacion) {
      return;
    }

    try {
      const admins = await this.prisma.usuarioRol.findMany({
        where: { rol: { nombre: ROL_ADMINISTRADOR } },
        select: { usuarioId: true },
        distinct: ['usuarioId'],
      });

      for (const admin of admins) {
        this.notificacion
          .enviarNotificacion({
            usuarioId: admin.usuarioId,
            tipo: 'VINCULACION_PENDIENTE_APROBACION',
            contenido: `Una vinculación cerrada volvió a quedar pendiente de aprobación (${nombreBarberia}). Revísala en la bandeja de vinculaciones.`,
          })
          .catch((error: Error) =>
            this.logger.warn(
              `No se pudo despachar el aviso de vinculación reabierta a ${admin.usuarioId}: ${error.message}`,
            ),
          );
      }
    } catch (error) {
      this.logger.warn(
        `No se pudieron resolver los ADMINISTRADOR para avisar de la vinculación reabierta: ${(error as Error).message}`,
      );
    }
  }

  // ── SELECCIONAR BARBERÍA ACTIVA (T2.3) ─────────────────────────────────────

  /**
   * Garantiza que el usuario solo tenga una barbería activa a la vez.
   * Ejecuta en una transacción atómica para desactivar previas y activar la nueva.
   *
   * E1-06 · parte 3: el vínculo ya no es solo `cliente_barberias`.
   *
   * El decorador admite a los cuatro roles y la matriz lo documenta así, pero el
   * servicio exigía una fila en `cliente_barberias` —que un BARBERO o un
   * responsable no tienen, porque entran por `usuario_roles` o por
   * `barberia.responsableId`—. Resultado: el guard le dejaba pasar y el servicio
   * le respondía 404 «No estás vinculado a esta barbería», justo el caso para el
   * que existe la ruta (`tenant.service.ts:137` la encadena tras crear sede).
   *
   * Ahora se acepta cualquiera de los tres vínculos reales: `cliente_barberias`
   * (el cliente que entró por código), `usuario_roles.barberia_id` (barbero y
   * ADMIN_BARBERIA) y `barberia.responsable_id` (el dueño). El ADMINISTRADOR
   * global no necesita vínculo: es transversal, igual que en el resto del backend.
   */
  async seleccionarBarberiaActiva(
    usuarioId: string,
    barberiaId: string,
    usuario?: UsuarioAutenticado,
  ) {
    return withSerializableTransaction(this.prisma, async (tx) => {
      const vinculacion = await tx.clienteBarberia.findUnique({
        where: {
          uk_cliente_barberia: {
            usuarioId,
            barberiaId,
          },
        },
      });

      if (vinculacion && vinculacion.estadoVinculacion !== 'ACTIVO') {
        throw new ForbiddenException(
          'Tu vinculación a esta barbería no está activa.',
        );
      }

      if (!vinculacion) {
        // Sin fila en `cliente_barberias` se admite el rol de la sede y el dueño,
        // pero entonces no hay nada que activar: la marca de sede activa vive en
        // `cliente_barberias`. Se devuelve la sede para que el frontend la cachee.
        const [rolEnSede, sede, esGlobal] = await Promise.all([
          tx.usuarioRol.findFirst({
            where: { usuarioId, barberiaId, estado: 'ACTIVO' },
            select: { id: true },
          }),
          tx.barberia.findUnique({
            where: { id: barberiaId },
            select: { id: true, responsableId: true },
          }),
          usuario
            ? Promise.resolve(esAdministradorGlobal(usuario))
            : esAdministradorGlobalPorId(tx, usuarioId),
        ]);

        if (!sede) {
          throw new NotFoundException('Barbería no encontrada.');
        }

        if (!rolEnSede && !esGlobal && sede.responsableId !== usuarioId) {
          throw new NotFoundException('No estás vinculado a esta barbería.');
        }

        this.logger.log(
          `Usuario ${usuarioId} seleccionó la barbería ${barberiaId} por rol`,
        );
        return {
          usuarioId,
          barberiaId,
          esBarberiaActiva: true,
          vinculo: 'ROL',
        };
      }

      // Desactivar todas las barberías para este usuario
      await tx.clienteBarberia.updateMany({
        where: { usuarioId },
        data: { esBarberiaActiva: false },
      });

      // Activar la seleccionada
      const activa = await tx.clienteBarberia.update({
        where: {
          uk_cliente_barberia: {
            usuarioId,
            barberiaId,
          },
        },
        data: { esBarberiaActiva: true },
      });

      this.logger.log(`Usuario ${usuarioId} activó la barbería ${barberiaId}`);
      return activa;
    });
  }

  async eliminar(
    id: string,
    authUserId: string,
    password?: string,
    confirmacion?: string,
  ): Promise<void> {
    const barberia = await this.prisma.barberia.findUnique({ where: { id } });
    if (!barberia) {
      throw new NotFoundException(`Barbería ${id} no encontrada.`);
    }

    const pass = (password ?? '').trim();
    const conf = (confirmacion ?? '').trim();

    if (!pass && !conf) {
      throw new BadRequestException(
        'La contraseña del administrador es obligatoria para eliminar.',
      );
    }

    if (pass) {
      const sol = await this.prisma.usuario.findUnique({
        where: { id: authUserId },
        select: { passwordHash: true },
      });
      if (!sol) {
        throw new NotFoundException('Administrador no encontrado.');
      }
      const ok = await bcrypt.compare(pass, sol.passwordHash);
      if (!ok) {
        throw new UnauthorizedException('Contraseña incorrecta.');
      }
    } else if (conf !== barberia.nombre) {
      throw new ConflictException(
        'La confirmación no coincide con el nombre exacto de la sede: no se elimina nada.',
      );
    }

    const suspendida = barberia.estado !== 'ACTIVO';

    if (!suspendida) {
      const [reservas, pagos, reportes, antecedentes] = await Promise.all([
        this.prisma.reserva.count({ where: { barberiaId: id } }),
        this.prisma.pago.count({ where: { barberiaId: id } }),
        this.prisma.reporte.count({ where: { barberiaId: id } }),
        this.prisma.antecedente.count({ where: { barberiaOrigenId: id } }),
      ]);
      if (reservas > 0 || pagos > 0 || reportes > 0 || antecedentes > 0) {
        throw new ConflictException(
          'No se puede eliminar definitivamente una sede con reservas, pagos, reportes o antecedentes asociados. Suspéndala en su lugar (PATCH status).',
        );
      }
    }

    try {
      // Antes de borrar la sede, el vínculo ADMIN_BARBERIA del responsable se
      // conserva como rol global (barberia_id = NULL, estado ACTIVO) para que el
      // admin pueda volver a entrar y crear otra sede (primer acceso). El resto
      // de los vínculos de ámbito sede (BARBERO, etc.) siguen la cascada del
      // esquema y se borran con la sede.
      //
      // Si el admin ya tiene un rol ADMIN_BARBERIA global (barberia_id = NULL),
      // no se duplica: se elimina el vínculo de ámbito sede (la cascada lo
      // borraría igual) y se conserva el global. Evita el error de unicidad
      // (usuario_id, rol_id) cuando el admin ya recuperó el permiso global.
      await this.prisma.$transaction(async (tx) => {
        const adminsSede = await tx.usuarioRol.findMany({
          where: { barberiaId: id, rol: { nombre: ROL_ADMIN_BARBERIA } },
          select: { id: true, usuarioId: true },
        });
        for (const admin of adminsSede) {
          const globalExistente = await tx.usuarioRol.findFirst({
            where: {
              usuarioId: admin.usuarioId,
              barberiaId: null,
              rol: { nombre: ROL_ADMIN_BARBERIA },
            },
            select: { id: true },
          });
          if (globalExistente) {
            await tx.usuarioRol.delete({ where: { id: admin.id } });
          } else {
            await tx.usuarioRol.update({
              where: { id: admin.id },
              data: { barberiaId: null, estado: 'ACTIVO' },
            });
          }
        }
        if (suspendida) {
          await tx.pago.deleteMany({ where: { barberiaId: id } });
          await tx.reporte.deleteMany({ where: { barberiaId: id } });
          await tx.antecedente.deleteMany({ where: { barberiaOrigenId: id } });
          await tx.reserva.deleteMany({ where: { barberiaId: id } });
        }
        await tx.barberia.delete({ where: { id } });
      });
    } catch (error: unknown) {
      const code = (error as { code?: string } | null)?.code;
      if (code === 'P2003') {
        throw new ConflictException(
          'No se puede eliminar la sede porque tiene registros asociados. Suspéndala en su lugar.',
        );
      }
      throw error;
    }

    await this.auditoria.registrarEvento({
      usuarioId: authUserId,
      accion: 'BARBERIA_ELIMINADA',
      entidad: 'barberias',
      entidadId: id,
      contexto: { nombre: barberia.nombre },
    });

    this.logger.log(`Barbería ${id} eliminada definitivamente por ${authUserId}`);
  }
}
