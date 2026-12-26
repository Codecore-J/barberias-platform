/* eslint-disable @typescript-eslint/unbound-method */
import { Test, TestingModule } from '@nestjs/testing';
import { vi } from 'vitest';
import * as bcrypt from 'bcrypt';
import { BarberiaService } from './barberia.service.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { AuditoriaService } from '../../auditoria/application/auditoria.service.js';
import { NotificacionService } from '../../notificacion/application/notificacion.service.js';
import { NominatimService } from '../../geocodificacion/nominatim.service.js';
import { CloudinaryService } from '../../shared/cloudinary/cloudinary.service.js';
import {
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '../../iam/domain/jwt.interface.js';

const BARBERIA_A = 'barberia-a';
const BARBERIA_B = 'barberia-b';

const CLIENTE: UsuarioAutenticado = {
  id: 'usuario-cliente',
  correo: 'cliente@test.com',
  roles: ['CLIENTE'],
  rolesDetallados: [
    { nombre: 'CLIENTE', barberiaId: BARBERIA_A, ambito: 'BARBERIA' },
  ],
};

const ADMIN_A: UsuarioAutenticado = {
  id: 'usuario-admin-a',
  correo: 'admin.a@test.com',
  roles: ['ADMIN_BARBERIA'],
  rolesDetallados: [
    { nombre: 'ADMIN_BARBERIA', barberiaId: BARBERIA_A, ambito: 'BARBERIA' },
  ],
};

const ADMIN_B: UsuarioAutenticado = {
  id: 'usuario-admin-b',
  correo: 'admin.b@test.com',
  roles: ['ADMIN_BARBERIA'],
  rolesDetallados: [
    { nombre: 'ADMIN_BARBERIA', barberiaId: BARBERIA_B, ambito: 'BARBERIA' },
  ],
};

const ADMINISTRADOR: UsuarioAutenticado = {
  id: 'usuario-global',
  correo: 'global@test.com',
  roles: ['ADMINISTRADOR'],
  rolesDetallados: [
    { nombre: 'ADMINISTRADOR', barberiaId: null, ambito: 'GLOBAL' },
  ],
};

const BARBERO_A: UsuarioAutenticado = {
  id: 'usuario-barbero-a',
  correo: 'barbero.a@test.com',
  roles: ['BARBERO'],
  rolesDetallados: [
    { nombre: 'BARBERO', barberiaId: BARBERIA_A, ambito: 'BARBERIA' },
  ],
};

const BARBERO_B: UsuarioAutenticado = {
  id: 'usuario-barbero-b',
  correo: 'barbero.b@test.com',
  roles: ['BARBERO'],
  rolesDetallados: [
    { nombre: 'BARBERO', barberiaId: BARBERIA_B, ambito: 'BARBERIA' },
  ],
};

/** ADMIN_BARBERIA con barberia_id nulo: la fila corrupta que E1-04 corrige. */
const ADMIN_BARBERIA_SIN_BARBERIA: UsuarioAutenticado = {
  id: 'usuario-admin-sin-barberia',
  correo: 'admin.sin.barberia@test.com',
  roles: ['ADMIN_BARBERIA'],
  rolesDetallados: [
    { nombre: 'ADMIN_BARBERIA', barberiaId: null, ambito: 'BARBERIA' },
  ],
};

/**
 * E3-13 · contrato D40: `{ statusCode, codigo, mensaje }` en el cuerpo de la
 * excepción. Devuelve solo lo que se quiere asertar.
 */
async function capturarError(
  promesa: Promise<unknown>,
): Promise<{ status: number; codigo: string }> {
  try {
    await promesa;
  } catch (error: any) {
    const respuesta =
      typeof error?.getResponse === 'function' ? error.getResponse() : {};
    return {
      status: error?.getStatus?.() ?? respuesta.statusCode,
      codigo: respuesta.codigo,
    };
  }
  throw new Error('Se esperaba una excepción y la promesa se resolvió.');
}

/** Fila de usuario_roles tal y como la devuelve Prisma. */
function filaRol(
  usuarioId: string,
  nombreRol: string,
  barberiaId = BARBERIA_B,
) {
  return {
    barberiaId,
    usuario: {
      id: usuarioId,
      nombreCompleto: 'Persona',
      correo: `${usuarioId}@test.com`,
      telefono: '600000000',
      estadoCuenta: 'ACTIVO',
    },
    rol: { nombre: nombreRol },
  };
}

describe('BarberiaService', () => {
  let service: BarberiaService;
  let prisma: PrismaService;
  let auditoria: AuditoriaService;
  let notificacion: { enviarNotificacion: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    notificacion = {
      enviarNotificacion: vi
        .fn()
        .mockResolvedValue({ id: 'uuid-notificacion' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BarberiaService,
        {
          provide: PrismaService,
          useValue: {
            $transaction: vi.fn().mockImplementation(async (cb) => {
              return await cb(prisma); // Mocking the transaction execution
            }),
            usuario: {
              findUnique: vi.fn(),
              findUniqueOrThrow: vi.fn(),
              findFirst: vi.fn(),
              create: vi.fn(),
              update: vi.fn(),
              // I-01: suspender la sede sube tokenVersion de todo su personal.
              updateMany: vi.fn(),
            },
            barberia: {
              create: vi.fn(),
              count: vi.fn(),
              findMany: vi.fn(),
              findUnique: vi.fn(),
              update: vi.fn(),
              delete: vi.fn(),
            },
            rol: {
              findUnique: vi.fn(),
            },
            usuarioRol: {
              // E0 · el rol de sede se asigna con createMany + skipDuplicates.
              createMany: vi.fn(),
              create: vi.fn(),
              findMany: vi.fn(),
              update: vi.fn(),
              // E1-06: `seleccionarBarberiaActiva` admite el vínculo por rol
              findFirst: vi.fn().mockResolvedValue({ id: 'vinculo-1' }),
              // I-06: revocar el acceso borra el vínculo de la sede.
              deleteMany: vi.fn(),
              delete: vi.fn(),
            },
            configuracionBarberia: {
              create: vi.fn(),
            },
            reserva: {
              count: vi.fn(),
              deleteMany: vi.fn(),
            },
            pago: {
              count: vi.fn(),
              deleteMany: vi.fn(),
            },
            reporte: {
              count: vi.fn(),
              deleteMany: vi.fn(),
            },
            antecedente: {
              count: vi.fn(),
              deleteMany: vi.fn(),
            },
            categoriaServicio: {
              createMany: vi.fn().mockResolvedValue({ count: 7 }),
            },
            clienteBarberia: {
              findMany: vi.fn(),
              findUnique: vi.fn(),
              count: vi.fn(),
              create: vi.fn(),
              updateMany: vi.fn(),
              update: vi.fn(),
            },
          },
        },
        {
          // P-SD-4: suspender/reactivar una sede deja rastro en auditoría,
          // así que el servicio lo exige en el módulo y aquí se mockea.
          provide: AuditoriaService,
          useValue: {
            registrarEvento: vi
              .fn()
              .mockResolvedValue({ id: 'uuid-auditoria' }),
          },
        },
        {
          // H71: reabrir un vínculo cerrado avisa a la plataforma.
          provide: NotificacionService,
          useValue: notificacion,
        },
        {
          // F6 / T-64 · el logo de la sede se sube a Cloudinary. Doble: esta
          // suite no habla con el proveedor.
          provide: CloudinaryService,
          useValue: {
            configurado: vi.fn().mockReturnValue(false),
            subir: vi.fn(),
            borrar: vi.fn(),
          },
        },
        {
          // F6 / T-62 · el alta geocodifica con Nominatim. Doble obligatorio:
          // esta suite no puede salir a la red.
          provide: NominatimService,
          useValue: {
            ubicacionDe: vi.fn().mockResolvedValue({
              paisCodigo: 'DO',
              divisionNivel1: 'Distrito Nacional',
              divisionNivel2: 'Santo Domingo',
              direccionCompleta: 'Calle 1, Santo Domingo, República Dominicana',
            }),
          },
        },
      ],
    }).compile();

    service = module.get<BarberiaService>(BarberiaService);
    prisma = module.get<PrismaService>(PrismaService);
    auditoria = module.get<AuditoriaService>(AuditoriaService);

    // I-01: `cambiarEstado` lee el personal activo de la sede. Sin respuesta por
    // defecto, cualquier test que suspenda una sede vería `undefined.map`.
    (prisma.usuarioRol.findMany as any).mockResolvedValue([]);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('invitarPersonal · reutilización segura de cuentas', () => {
    const dto = {
      nombreCompleto: 'Nombre enviado',
      correo: 'Cuenta.Existente@Example.com',
      telefono: '8095550101',
      password: 'Temporal123',
      rolNombre: 'BARBERO',
    } as any;
    const usuarioExistente = {
      id: 'usuario-existente',
      nombreCompleto: 'Nombre original',
      correo: 'cuenta.existente@example.com',
      telefono: '8095550199',
      estadoCuenta: 'ACTIVO',
    };

    beforeEach(() => {
      vi.mocked(prisma.barberia.findUnique).mockResolvedValue({
        id: BARBERIA_A,
      } as any);
      vi.mocked(prisma.usuario.findFirst).mockResolvedValue(
        usuarioExistente as any,
      );
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-barbero',
        nombre: 'BARBERO',
      } as any);
    });

    it('reutiliza la cuenta existente y crea solo su asignación activa en la sede dentro de la transacción', async () => {
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([] as any);
      vi.mocked(prisma.usuarioRol.create).mockResolvedValue({
        estado: 'ACTIVO',
        rol: { nombre: 'BARBERO' },
      } as any);

      const resultado = await service.invitarPersonal(BARBERIA_A, dto, ADMIN_A);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.usuario.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            correo: {
              equals: 'cuenta.existente@example.com',
              mode: 'insensitive',
            },
          },
        }),
      );
      expect(prisma.usuario.create).not.toHaveBeenCalled();
      expect(prisma.usuario.update).not.toHaveBeenCalled();
      expect(prisma.usuarioRol.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            usuarioId: usuarioExistente.id,
            barberiaId: BARBERIA_A,
            rolId: 'rol-barbero',
            estado: 'ACTIVO',
          },
        }),
      );
      expect(resultado).toMatchObject({
        id: usuarioExistente.id,
        nombreCompleto: usuarioExistente.nombreCompleto,
        correo: usuarioExistente.correo,
        telefono: usuarioExistente.telefono,
        estadoSede: 'ACTIVO',
        roles: ['BARBERO'],
        reutilizado: true,
      });
      expect(auditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          accion: 'PERSONAL_SEDE_VINCULADO',
          entidadId: usuarioExistente.id,
        }),
        prisma,
      );
    });

    it('reactiva y actualiza la relación local existente sin crear otra ni tocar la cuenta', async () => {
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'asignacion-existente' },
      ] as any);
      vi.mocked(prisma.usuarioRol.update).mockResolvedValue({
        estado: 'ACTIVO',
        rol: { nombre: 'BARBERO' },
      } as any);

      const resultado = await service.invitarPersonal(BARBERIA_A, dto, ADMIN_A);

      expect(prisma.usuarioRol.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'asignacion-existente' },
          data: { rolId: 'rol-barbero', estado: 'ACTIVO' },
        }),
      );
      expect(prisma.usuarioRol.create).not.toHaveBeenCalled();
      expect(prisma.usuario.create).not.toHaveBeenCalled();
      expect(resultado.estadoSede).toBe('ACTIVO');
    });

    it('resuelve dos invitaciones simultáneas al mismo correo reutilizando la cuenta ganadora', async () => {
      let ganador: any = null;
      let lecturasDeCorreo = 0;
      let liberarLecturas!: () => void;
      const ambasLecturas = new Promise<void>(
        (resolve) => (liberarLecturas = resolve),
      );
      const asignacion = { id: 'asignacion-ganadora' };

      vi.mocked(prisma.barberia.findUnique).mockResolvedValue({
        id: BARBERIA_A,
      } as any);
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-barbero',
        nombre: 'BARBERO',
      } as any);
      vi.mocked(prisma.usuario.findFirst).mockImplementation((
        async ({ where }: any) => {
          if (where.correo) {
            if (lecturasDeCorreo < 2) {
              lecturasDeCorreo++;
              if (lecturasDeCorreo === 2) liberarLecturas();
              await ambasLecturas;
              return null;
            }
            return ganador;
          }
          return null;
        }) as never,
      );
      vi.mocked(prisma.usuarioRol.findMany).mockImplementation((
        async () => (ganador ? [asignacion] : [])
      ) as never);
      vi.mocked(prisma.usuarioRol.update).mockResolvedValue({
        estado: 'ACTIVO',
        rol: { nombre: 'BARBERO' },
      } as any);
      vi.mocked(prisma.usuario.create).mockImplementation((
        async ({ data }: any) => {
          if (ganador) {
            throw { code: 'P2002', meta: { target: ['correo'] } };
          }
          ganador = {
            id: 'usuario-ganador',
            nombreCompleto: data.nombreCompleto,
            correo: data.correo,
            telefono: data.telefono,
            estadoCuenta: 'ACTIVO',
          };
          return {
            ...ganador,
            usuarioRoles: [{ estado: 'ACTIVO', rol: { nombre: 'BARBERO' } }],
          } as any;
        }) as never,
      );

      const [primera, segunda] = await Promise.all([
        service.invitarPersonal(BARBERIA_A, dto, ADMIN_A),
        service.invitarPersonal(BARBERIA_A, dto, ADMIN_A),
      ]);

      expect(prisma.usuario.create).toHaveBeenCalledTimes(2);
      expect(prisma.$transaction).toHaveBeenCalledTimes(3);
      expect([primera.id, segunda.id]).toEqual([
        'usuario-ganador',
        'usuario-ganador',
      ]);
      expect([primera.reutilizado, segunda.reutilizado].sort((a, b) => Number(a) - Number(b))).toEqual([
        false,
        true,
      ]);
      expect(prisma.usuarioRol.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: asignacion.id } }),
      );
    });

    it('limita a tres intentos las colisiones de correo y devuelve 409 al agotarlos', async () => {
      vi.mocked(prisma.barberia.findUnique).mockResolvedValue({
        id: BARBERIA_A,
      } as any);
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-barbero',
        nombre: 'BARBERO',
      } as any);
      vi.mocked(prisma.usuario.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.usuario.create).mockRejectedValue({
        code: 'P2002',
        meta: { target: ['correo'] },
      } as any);

      let error: unknown;
      try {
        await service.invitarPersonal(BARBERIA_A, dto, ADMIN_A);
      } catch (capturado) {
        error = capturado;
      }

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getStatus()).toBe(409);
      expect(prisma.$transaction).toHaveBeenCalledTimes(3);
      expect(prisma.usuario.create).toHaveBeenCalledTimes(3);
    });

    it('no reintenta una colisión P2002 del teléfono', async () => {
      vi.mocked(prisma.barberia.findUnique).mockResolvedValue({
        id: BARBERIA_A,
      } as any);
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-barbero',
        nombre: 'BARBERO',
      } as any);
      vi.mocked(prisma.usuario.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.usuario.create).mockRejectedValue({
        code: 'P2002',
        meta: { target: ['telefono'] },
      } as any);

      let error: unknown;
      try {
        await service.invitarPersonal(BARBERIA_A, dto, ADMIN_A);
      } catch (capturado) {
        error = capturado;
      }

      expect(error).toBeInstanceOf(ConflictException);
      expect(error).toMatchObject({
        message: 'El teléfono ya está registrado.',
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.usuario.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('actualizarPersonal · aislamiento de propiedades locales', () => {
    it('actualiza solo rol y estado de la asignación, y no toca los datos globales de Usuario', async () => {
      vi.mocked(prisma.usuario.findUnique).mockResolvedValue({
        id: 'miembro-1',
      } as any);
      vi.mocked(prisma.usuario.findUniqueOrThrow).mockResolvedValue({
        id: 'miembro-1',
        nombreCompleto: 'Nombre global',
        correo: 'miembro@example.com',
        telefono: '8095554321',
        estadoCuenta: 'ACTIVO',
      } as any);
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-admin-sede',
        nombre: 'ADMIN_BARBERIA',
      } as any);
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'asignacion-sede-a' },
      ] as any);
      vi.mocked(prisma.usuarioRol.update).mockResolvedValue({} as any);

      const resultado = await service.actualizarPersonal(
        BARBERIA_A,
        'miembro-1',
        { estado: 'INACTIVO', rolNombre: 'ADMIN_BARBERIA' },
        ADMIN_A,
      );

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      // I-01 · D24: la única escritura que se permite sobre `Usuario` es la
      // versión del token, que es lo que corta las sesiones ya abiertas.
      expect(prisma.usuario.update).toHaveBeenCalledTimes(1);
      expect(prisma.usuario.update).toHaveBeenCalledWith({
        where: { id: 'miembro-1' },
        data: { tokenVersion: { increment: 1 } },
      });
      expect(prisma.usuarioRol.update).toHaveBeenCalledWith({
        where: { id: 'asignacion-sede-a' },
        data: { rolId: 'rol-admin-sede', estado: 'INACTIVO' },
      });
      expect(resultado).toMatchObject({
        id: 'miembro-1',
        nombreCompleto: 'Nombre global',
        telefono: '8095554321',
        estadoCuenta: 'ACTIVO',
        estadoSede: 'INACTIVO',
        roles: ['ADMIN_BARBERIA'],
      });
    });

    // I-01: un token ya firmado lleva `tv`; si la versión no sube, el rol
    // desactivado sigue valiendo hasta 24 h. Este es el test que fija el
    // contrato: inactivar incrementa, reactivar no.
    it('inactiva: incrementa tokenVersion para invalidar los tokens vigentes', async () => {
      vi.mocked(prisma.usuario.findUnique).mockResolvedValue({ id: 'miembro-1' } as any);
      vi.mocked(prisma.usuario.findUniqueOrThrow).mockResolvedValue({
        id: 'miembro-1',
        nombreCompleto: 'Barbero Uno',
        correo: 'barbero@example.com',
        telefono: '8095554321',
        estadoCuenta: 'ACTIVO',
      } as any);
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-barbero',
        nombre: 'BARBERO',
      } as any);
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'asignacion-sede-a' },
      ] as any);
      vi.mocked(prisma.usuarioRol.update).mockResolvedValue({} as any);

      await service.actualizarPersonal(
        BARBERIA_A,
        'miembro-1',
        { estado: 'INACTIVO', rolNombre: 'BARBERO' },
        ADMIN_A,
      );

      expect(prisma.usuario.update).toHaveBeenCalledWith({
        where: { id: 'miembro-1' },
        data: { tokenVersion: { increment: 1 } },
      });
    });

    // I-06: «Cambiar Estado» no debe obligar a reenviar el rol actual.
    it('acepta un cambio solo de estado, sin rolNombre', async () => {
      vi.mocked(prisma.usuario.findUnique).mockResolvedValue({ id: 'miembro-1' } as any);
      vi.mocked(prisma.usuario.findUniqueOrThrow).mockResolvedValue({
        id: 'miembro-1',
        nombreCompleto: 'Barbero Uno',
        correo: 'barbero@example.com',
        telefono: '8095554321',
        estadoCuenta: 'ACTIVO',
      } as any);
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'asignacion-sede-a', estado: 'ACTIVO', rol: { nombre: 'BARBERO' } },
      ] as any);
      vi.mocked(prisma.usuarioRol.update).mockResolvedValue({} as any);

      const resultado = await service.actualizarPersonal(
        BARBERIA_A,
        'miembro-1',
        { estado: 'INACTIVO' },
        ADMIN_A,
      );

      // No se resuelve ningún rol ni se escribe `rolId`: el vínculo conserva el suyo.
      expect(prisma.rol.findUnique).not.toHaveBeenCalled();
      expect(prisma.usuarioRol.update).toHaveBeenCalledWith({
        where: { id: 'asignacion-sede-a' },
        data: { estado: 'INACTIVO' },
      });
      expect(resultado.roles).toEqual(['BARBERO']);
      expect(resultado.estadoSede).toBe('INACTIVO');
    });

    it('rechaza una petición sin estado ni rol (422 SIN_CAMBIOS)', async () => {
      const error = await capturarError(
        service.actualizarPersonal(BARBERIA_A, 'miembro-1', {}, ADMIN_A),
      );

      expect(error.status).toBe(422);
      expect(error.codigo).toBe('SIN_CAMBIOS');
      expect(prisma.usuarioRol.update).not.toHaveBeenCalled();
    });

    it('reactiva: no incrementa tokenVersion, porque el vínculo vuelve a estar activo', async () => {
      vi.mocked(prisma.usuario.findUnique).mockResolvedValue({ id: 'miembro-1' } as any);
      vi.mocked(prisma.usuario.findUniqueOrThrow).mockResolvedValue({
        id: 'miembro-1',
        nombreCompleto: 'Barbero Uno',
        correo: 'barbero@example.com',
        telefono: '8095554321',
        estadoCuenta: 'ACTIVO',
      } as any);
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-barbero',
        nombre: 'BARBERO',
      } as any);
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'asignacion-sede-a' },
      ] as any);
      vi.mocked(prisma.usuarioRol.update).mockResolvedValue({} as any);

      await service.actualizarPersonal(
        BARBERIA_A,
        'miembro-1',
        { estado: 'ACTIVO', rolNombre: 'BARBERO' },
        ADMIN_A,
      );

      expect(prisma.usuario.update).not.toHaveBeenCalled();
    });
  });

  describe('dual admin-barbero · toggle Equipo', () => {
    it('quitarRolBarbero borra el vínculo BARBERO y marca la intención false', async () => {
      vi.mocked(prisma.usuario.findUnique).mockResolvedValue({
        id: 'miembro-1',
        nombreCompleto: 'Admin Uno',
        correo: 'admin@example.com',
        telefono: '8095554321',
        estadoCuenta: 'ACTIVO',
      } as any);
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'rel-admin', estado: 'ACTIVO', rol: { nombre: 'ADMIN_BARBERIA' } },
        { id: 'rel-barbero', estado: 'ACTIVO', rol: { nombre: 'BARBERO' } },
      ] as any);
      vi.mocked(prisma.usuarioRol.delete).mockResolvedValue({} as any);
      vi.mocked(prisma.usuario.update).mockResolvedValue({} as any);

      const resultado = await service.actualizarPersonal(
        BARBERIA_A,
        'miembro-1',
        { quitarRolBarbero: true },
        ADMIN_A,
      );

      expect(prisma.usuarioRol.delete).toHaveBeenCalledWith({
        where: { id: 'rel-barbero' },
      });
      expect(prisma.usuario.update).toHaveBeenCalledWith({
        where: { id: 'miembro-1' },
        data: { tambienAtiendeComoBarbero: false, tokenVersion: { increment: 1 } },
      });
      expect(resultado.roles).toEqual(['ADMIN_BARBERIA']);
    });

    it('activar barbero con conservarRolAdministrador crea el vínculo BARBERO y la intención', async () => {
      vi.mocked(prisma.usuario.findUnique).mockResolvedValue({
        id: 'miembro-1',
        nombreCompleto: 'Admin Uno',
        correo: 'admin@example.com',
        telefono: '8095554321',
        estadoCuenta: 'ACTIVO',
      } as any);
      vi.mocked(prisma.barberia.findUnique).mockResolvedValue({
        responsableId: 'otro',
      } as any);
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'rel-admin', estado: 'ACTIVO', rol: { nombre: 'ADMIN_BARBERIA' } },
      ] as any);
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-barbero',
        nombre: 'BARBERO',
      } as any);
      vi.mocked(prisma.usuarioRol.createMany).mockResolvedValue({ count: 1 } as any);
      vi.mocked(prisma.usuario.update).mockResolvedValue({} as any);

      const resultado = await service.actualizarPersonal(
        BARBERIA_A,
        'miembro-1',
        { rolNombre: 'BARBERO', conservarRolAdministrador: true },
        ADMIN_A,
      );

      expect(prisma.usuarioRol.createMany).toHaveBeenCalled();
      expect(prisma.usuario.update).toHaveBeenCalledWith({
        where: { id: 'miembro-1' },
        data: { tambienAtiendeComoBarbero: true },
      });
      expect(resultado.roles).toEqual(['ADMIN_BARBERIA', 'BARBERO']);
    });
  });

  describe('create · E0-07 y E1-07', () => {
    const responsableId = 'responsable-1';
    const dto = {
      nombre: 'Sede Nueva',
      descripcion: 'Una sede de prueba',
      telefono: '8095550000',
      ubicacion: 'Calle 1',
      // F6 / T-62 · el alta exige coordenadas (422 sin ellas).
      latitud: 18.4861,
      longitud: -69.9312,
      adminBarberiaId: responsableId,
    } as any;

    const barberiaCreada = {
      id: 'sede-nueva',
      nombre: dto.nombre,
      descripcion: dto.descripcion,
      telefono: dto.telefono,
      ubicacion: dto.ubicacion,
      logoUrl: null,
      codigoAcceso: 'ABC12345',
      enlaceUnico: 'sede-nueva-abc',
      responsableId,
      estado: 'ACTIVO',
    };

    beforeEach(() => {
      vi.mocked(prisma.usuario.findUnique).mockResolvedValue({
        id: responsableId,
        estadoCuenta: 'ACTIVO',
        limiteSedes: 2,
      } as any);
      vi.mocked(prisma.barberia.count).mockResolvedValue(0);
      vi.mocked(prisma.usuarioRol.findFirst).mockImplementation(async (args: any) => {
        const rolNombre = args?.where?.rol?.nombre;
        if (rolNombre === 'ADMINISTRADOR') return null as any;
        if (rolNombre === 'ADMIN_BARBERIA') return { id: 'vinculo-admin' } as any;
        return null as any;
      });
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-admin-barberia',
        nombre: 'ADMIN_BARBERIA',
        ambito: 'BARBERIA',
      } as any);
      vi.mocked(prisma.barberia.create).mockResolvedValue(
        barberiaCreada as any,
      );
      vi.mocked(prisma.configuracionBarberia.create).mockResolvedValue(
        {} as any,
      );
      vi.mocked(prisma.usuarioRol.createMany).mockResolvedValue({
        count: 1,
      } as any);
    });

    it('crea la sede y asigna ADMIN_BARBERIA al responsable en ESA sede', async () => {
      const resultado = await service.create(responsableId, dto);

      expect(resultado.id).toBe('sede-nueva');
      // E1-07: el cupo cuenta SOLO las sedes ACTIVAS del responsable.
      expect(prisma.barberia.count).toHaveBeenCalledWith({
        where: { responsableId, estado: 'ACTIVO' },
      });
      // E0 · el rol de sede se asigna con INSERT ... ON CONFLICT DO NOTHING: la
      // unicidad la garantiza el índice parcial `uk_usuario_rol_sede`.
      expect(prisma.usuarioRol.createMany).toHaveBeenCalledWith({
        data: [
          {
            usuarioId: responsableId,
            rolId: 'rol-admin-barberia',
            barberiaId: 'sede-nueva',
          },
        ],
        skipDuplicates: true,
      });

      // E1-07: la auditoría guarda la sede en la columna, no solo en el JSON.
      expect(auditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          accion: 'BARBERIA_CREADA',
          entidad: 'barberias',
          entidadId: 'sede-nueva',
          barberiaId: 'sede-nueva',
        }),
        prisma,
      );
    });

    it('I-08 · rechaza un teléfono de secuencia repetitiva sin crear la sede', async () => {
      const error = await capturarError(
        service.create(responsableId, { ...dto, telefono: '1111111111' }),
      );

      expect(error.status).toBe(409);
      expect(prisma.barberia.create).not.toHaveBeenCalled();
    });

    it('permite crear la segunda sede ACTIVA (borde del límite)', async () => {
      vi.mocked(prisma.barberia.count).mockResolvedValue(1);

      await service.create(responsableId, dto);

      expect(prisma.barberia.create).toHaveBeenCalledTimes(1);
    });

    it('rechaza la tercera sede ACTIVA con 422 LIMITE_BARBERIAS', async () => {
      vi.mocked(prisma.barberia.count).mockResolvedValue(2);

      const error = await capturarError(service.create(responsableId, dto));

      expect(error.status).toBe(422);
      expect(error.codigo).toBe('LIMITE_SEDES');
      expect(prisma.barberia.create).not.toHaveBeenCalled();
    });

    it('no crea la sede si falta el rol ADMIN_BARBERIA (E0-07, sin silencio)', async () => {
      vi.mocked(prisma.rol.findUnique).mockResolvedValue(null);

      const error = await capturarError(service.create(responsableId, dto));

      expect(error.status).toBe(500);
      expect(prisma.barberia.create).not.toHaveBeenCalled();
    });

    it('un ADMINISTRADOR global también recibe la fila de ADMIN_BARBERIA en la sede nueva', async () => {
      vi.mocked(prisma.usuarioRol.findFirst).mockResolvedValue({
        id: 'rol-global',
      } as any);

      await service.create(responsableId, dto);

      expect(prisma.usuarioRol.createMany).toHaveBeenCalledWith({
        data: [
          {
            usuarioId: responsableId,
            rolId: 'rol-admin-barberia',
            barberiaId: 'sede-nueva',
          },
        ],
        skipDuplicates: true,
      });
    });

    // I-04 · D04 es un límite de RESPONSABILIDAD, no de plataforma. El
    // ADMINISTRADOR global supervisa sedes que no necesariamente responsabiliza,
    // pero antes quedaba igualmente bloqueado al llegar a dos y no podía dar de
    // alta la tercera. El ADMIN_BARBERIA sigue sujeto al cupo.
    it('I-04 · el ADMINISTRADOR global crea una tercera sede sin toparse con el cupo', async () => {
      vi.mocked(prisma.usuarioRol.findFirst).mockResolvedValue({ id: 'rol-global' } as any);
      // Aunque ya responsabilice varias sedes activas, el cupo no se le aplica.
      vi.mocked(prisma.barberia.count).mockResolvedValue(5);

      await expect(service.create(responsableId, dto)).resolves.toBeDefined();

      expect(prisma.barberia.create).toHaveBeenCalledTimes(1);
    });

    it('I-04 · al ADMIN_BARBERIA sí se le sigue cobrando el cupo de dos sedes', async () => {
      vi.mocked(prisma.usuarioRol.findFirst).mockImplementation(async (args: any) => {
        const rolNombre = args?.where?.rol?.nombre;
        if (rolNombre === 'ADMINISTRADOR') return null as any;
        if (rolNombre === 'ADMIN_BARBERIA') return { id: 'vinculo-admin' } as any;
        return null as any;
      });
      vi.mocked(prisma.barberia.count).mockResolvedValue(2);

      const error = await capturarError(service.create(responsableId, dto));

      expect(error.status).toBe(422);
      expect(error.codigo).toBe('LIMITE_SEDES');
      expect(prisma.barberia.create).not.toHaveBeenCalled();
    });

    it('siembra las 7 categorías oficiales al crear la sede (V3 · ON CONFLICT DO NOTHING)', async () => {
      await service.create(responsableId, dto);

      expect(prisma.categoriaServicio.createMany).toHaveBeenCalledOnce();
      expect(prisma.categoriaServicio.createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skipDuplicates: true,
          data: expect.arrayContaining([
            expect.objectContaining({
              barberiaId: 'sede-nueva',
              nombre: 'Cortes Premium y Degradados',
            }),
            expect.objectContaining({
              barberiaId: 'sede-nueva',
              nombre: 'Cortes Básicos y Tradicionales',
            }),
            expect.objectContaining({
              barberiaId: 'sede-nueva',
              nombre: 'Arreglos Rápidos y Mantenimiento',
            }),
            expect.objectContaining({
              barberiaId: 'sede-nueva',
              nombre: 'Barba y Afeitado',
            }),
            expect.objectContaining({
              barberiaId: 'sede-nueva',
              nombre: 'Combos (Corte + Barba)',
            }),
            expect.objectContaining({
              barberiaId: 'sede-nueva',
              nombre: 'Extras y Cuidado Personal',
            }),
            expect.objectContaining({
              barberiaId: 'sede-nueva',
              nombre: 'Cortes Infantiles',
            }),
          ]),
        }),
      );
    });

    it('las 7 categorías NO se crean si la barbería no llega a persistirse (límite E1-07)', async () => {
      vi.mocked(prisma.barberia.count).mockResolvedValue(2);

      await capturarError(service.create(responsableId, dto));

      expect(prisma.categoriaServicio.createMany).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    const mockBarberia = {
      id: 'uuid-1',
      nombre: 'Barberia 1',
      responsableId: 'res-1',
      codigoAcceso: 'CODIGO1',
      enlaceUnico: 'enlace-1',
    };

    it('debe retornar la barberia si existe, sin codigo de acceso a un CLIENTE', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);

      const result = await service.findOne('uuid-1', {
        id: 'cli-1',
        correo: 'cli@demo.com',
        roles: ['CLIENTE'],
        rolesDetallados: [
          { nombre: 'CLIENTE', barberiaId: null, ambito: 'GLOBAL' },
        ],
      });

      expect(result.id).toBe(mockBarberia.id);
      expect(result.nombre).toBe(mockBarberia.nombre);
      expect((result as any).codigoAcceso).toBeUndefined();
      expect((result as any).enlaceUnico).toBeUndefined();
    });

    it('debe incluir codigoAcceso y enlaceUnico al ADMIN_BARBERIA de esa barberia', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);

      const result = await service.findOne('uuid-1', {
        id: 'adm-1',
        correo: 'adm@demo.com',
        roles: ['ADMIN_BARBERIA'],
        rolesDetallados: [
          {
            nombre: 'ADMIN_BARBERIA',
            barberiaId: 'uuid-1',
            ambito: 'BARBERIA',
          },
        ],
      });

      expect((result as any).codigoAcceso).toBe('CODIGO1');
      expect((result as any).enlaceUnico).toBe('enlace-1');
    });

    it('debe incluir codigoAcceso y enlaceUnico al ADMINISTRADOR global', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);

      const result = await service.findOne('uuid-1', {
        id: 'adm-2',
        correo: 'adm2@demo.com',
        roles: ['ADMINISTRADOR'],
        rolesDetallados: [
          { nombre: 'ADMINISTRADOR', barberiaId: null, ambito: 'GLOBAL' },
        ],
      });

      expect((result as any).codigoAcceso).toBe('CODIGO1');
    });

    it('debe arrojar NotFoundException si no existe', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue(null);
      await expect(
        service.findOne('uuid-invalid', {
          id: 'cli-1',
          correo: 'cli@demo.com',
          roles: ['CLIENTE'],
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  /**
   * Casos negativos de `findOne` (E1-05, seguimiento).
   *
   * La regla es una sola: `codigoAcceso` y `enlaceUnico` —la puerta de
   * entrada— solo salen para el ADMIN_BARBERIA de ESA barbería y el
   * ADMINISTRADOR global. Estos casos fijan por escrito los caminos por los que
   * un usuario NO los recibe, para que nadie los abra por refactor.
   */
  describe('findOne · quién NO recibe el código de acceso', () => {
    const SEDE = BARBERIA_B;
    const mockSede = {
      id: SEDE,
      nombre: 'Barberia B',
      descripcion: null,
      telefono: '8095555555',
      ubicacion: 'Santo Domingo',
      responsableId: 'usuario-admin-b',
      codigoAcceso: 'CODIGOB',
      enlaceUnico: 'enlace-b',
      estado: 'ACTIVO',
    };

    /** CLIENTE vinculado a la sede: el vínculo no le da la puerta de entrada. */
    const CLIENTE_VINCULADO: UsuarioAutenticado = {
      id: 'usuario-cliente-vinculado',
      correo: 'cliente.vinculado@test.com',
      roles: ['CLIENTE'],
      rolesDetallados: [
        { nombre: 'CLIENTE', barberiaId: SEDE, ambito: 'BARBERIA' },
      ],
    };

    beforeEach(() => {
      (prisma.barberia.findUnique as any).mockResolvedValue(mockSede);
    });

    it('no se lo entrega a un ADMIN_BARBERIA de OTRA barbería', async () => {
      const result = await service.findOne(SEDE, ADMIN_A);

      expect((result as any).codigoAcceso).toBeUndefined();
      expect((result as any).enlaceUnico).toBeUndefined();
      expect(result.id).toBe(SEDE);
      expect(JSON.stringify(result)).not.toContain('CODIGOB');
      expect(JSON.stringify(result)).not.toContain('enlace-b');
    });

    it('no se lo entrega a un ADMIN_BARBERIA sin sede (fila corrupta de E1-04)', async () => {
      const result = await service.findOne(SEDE, ADMIN_BARBERIA_SIN_BARBERIA);

      expect((result as any).codigoAcceso).toBeUndefined();
      expect((result as any).enlaceUnico).toBeUndefined();
    });

    it('no se lo entrega a un BARBERO, ni siquiera el de esa misma barbería', async () => {
      const result = await service.findOne(SEDE, BARBERO_B);

      expect((result as any).codigoAcceso).toBeUndefined();
      expect((result as any).enlaceUnico).toBeUndefined();
      expect(result.nombre).toBe('Barberia B');
    });

    it('no se lo entrega a un BARBERO de otra barbería', async () => {
      const result = await service.findOne(SEDE, BARBERO_A);

      expect((result as any).codigoAcceso).toBeUndefined();
      expect((result as any).enlaceUnico).toBeUndefined();
    });

    it('no se lo entrega a un CLIENTE vinculado a esa barbería', async () => {
      const result = await service.findOne(SEDE, CLIENTE_VINCULADO);

      expect((result as any).codigoAcceso).toBeUndefined();
      expect((result as any).enlaceUnico).toBeUndefined();
    });

    it('no truena ni lo entrega cuando el token viene sin roles detallados', async () => {
      const result = await service.findOne(SEDE, {
        id: 'usuario-sin-detalle',
        correo: 'sin.detalle@test.com',
        roles: ['CLIENTE'],
      });

      expect((result as any).codigoAcceso).toBeUndefined();
      expect(result.id).toBe(SEDE);
    });

    it('la lectura sin código expone exactamente los campos públicos acordados', async () => {
      const result = await service.findOne(SEDE, CLIENTE_VINCULADO);

      // `responsableId` se mantiene porque el frontend lo usa para identificar a
      // la sede: si algún día se quita, este test debe romperse a propósito.
      // `logoUrl` se sumó en E3-13 (edición directa del branding de la sede).
      expect(Object.keys(result).sort()).toEqual(
        [
          'descripcion',
          'estado',
          'id',
          'logoUrl',
          'nombre',
          'responsableEstado',
          'responsableId',
          'responsableNombre',
          'telefono',
          'ubicacion',
        ].sort(),
      );
    });
  });

  describe('update', () => {
    it('debe arrojar ForbiddenException si no es super admin ni responsable', async () => {
      const mockBarberia = {
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'res-1',
      };
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);
      (prisma.usuarioRol.findFirst as any).mockResolvedValue(null);

      await expect(
        service.update('uuid-1', 'other-user', {}, false),
      ).rejects.toThrow(ForbiddenException);
    });

    /**
     * E3-13: el nombre de la sede ya no se cambia por la puerta de atrás. El
     * único camino es una solicitud aprobada por el ADMINISTRADOR (D26).
     */
    it('422 NOMBRE_REQUIERE_SOLICITUD al intentar cambiar el nombre y NO toca la base', async () => {
      const mockBarberia = {
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'res-1',
      };
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);

      const error = await capturarError(
        service.update(
          'uuid-1',
          'res-1',
          { nombre: 'Nombre por la puerta de atrás' },
          false,
        ),
      );

      expect(error).toEqual({
        status: 422,
        codigo: 'NOMBRE_REQUIERE_SOLICITUD',
      });
      expect(prisma.barberia.update).not.toHaveBeenCalled();
    });

    it('el responsable puede actualizar descripcion, ubicacion y logo', async () => {
      const mockBarberia = {
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'res-1',
      };
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);
      (prisma.barberia.update as any).mockResolvedValue({
        ...mockBarberia,
        descripcion: 'Nueva descripción',
        ubicacion: 'Nueva ubicación',
        logoUrl: 'https://cdn.test.com/logo.png',
      });

      const result = await service.update(
        'uuid-1',
        'res-1',
        {
          descripcion: 'Nueva descripción',
          ubicacion: 'Nueva ubicación',
          logoUrl: 'https://cdn.test.com/logo.png',
        },
        false,
      );

      expect(prisma.barberia.update).toHaveBeenCalledWith({
        where: { id: 'uuid-1' },
        data: {
          descripcion: 'Nueva descripción',
          ubicacion: 'Nueva ubicación',
          logoUrl: 'https://cdn.test.com/logo.png',
        },
      });
      expect(result.descripcion).toBe('Nueva descripción');
    });

    it('E1-04: el ADMINISTRADOR puede editar una barbería ajena', async () => {
      const mockBarberia = {
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'otro-res',
      };
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);
      (prisma.barberia.update as any).mockResolvedValue({
        ...mockBarberia,
        descripcion: 'Editada por el global',
      });

      const result = await service.update(
        'uuid-1',
        'admin-global',
        { descripcion: 'Editada por el global' },
        true,
      );

      expect(prisma.barberia.update).toHaveBeenCalled();
      expect(result.descripcion).toBe('Editada por el global');
    });

    /** D27: el teléfono es un dato de contacto y exige la contraseña actual. */
    it('422 PASSWORD_REQUERIDA al cambiar el teléfono sin contraseña actual', async () => {
      const mockBarberia = {
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'res-1',
        telefono: '8095555555',
      };
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);

      const error = await capturarError(
        service.update('uuid-1', 'res-1', { telefono: '8096666666' }, false),
      );

      expect(error).toEqual({ status: 422, codigo: 'PASSWORD_REQUERIDA' });
      expect(prisma.barberia.update).not.toHaveBeenCalled();
    });

    it('422 PASSWORD_INCORRECTA cuando la contraseña no coincide', async () => {
      const mockBarberia = {
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'res-1',
        telefono: '8095555555',
      };
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);
      (prisma.usuario.findUnique as any).mockResolvedValue({
        passwordHash: await bcrypt.hash('ClaveCorrecta123', 10),
      });

      const error = await capturarError(
        service.update(
          'uuid-1',
          'res-1',
          { telefono: '8096666666', passwordActual: 'NoEs' },
          false,
        ),
      );

      expect(error).toEqual({ status: 422, codigo: 'PASSWORD_INCORRECTA' });
      expect(prisma.barberia.update).not.toHaveBeenCalled();
    });

    it('cambia el teléfono cuando la contraseña actual es correcta', async () => {
      const mockBarberia = {
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'res-1',
        telefono: '8095555555',
      };
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);
      (prisma.usuario.findUnique as any).mockResolvedValue({
        passwordHash: await bcrypt.hash('ClaveCorrecta123', 10),
      });
      (prisma.barberia.update as any).mockResolvedValue({
        ...mockBarberia,
        telefono: '8096666666',
      });

      const result = await service.update(
        'uuid-1',
        'res-1',
        { telefono: '8096666666', passwordActual: 'ClaveCorrecta123' },
        false,
      );

      expect(result.telefono).toBe('8096666666');
    });
  });

  /**
   * Regla 2.3 · H69. El estado de la sede NO se edita por el `PATCH` general:
   * se fija al crearla y después solo cambia por su endpoint específico
   * (`cambiarEstado`, regla 2.5), que audita el anterior y el nuevo.
   *
   * Antes esta regla se cumplía sin certificado: ningún test nombraba
   * `ESTADO_NO_EDITABLE`, así que una refactorización del `update` podía
   * convertir la edición de la sede en una puerta trasera al estado y el CI no
   * se enteraba.
   */
  describe('update · estado no editable (regla 2.3 · H69)', () => {
    it('422 ESTADO_NO_EDITABLE al intentar suspender por el PATCH general y NO toca la base', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'res-1',
        estado: 'ACTIVO',
      });

      const error = await capturarError(
        service.update('uuid-1', 'res-1', { estado: 'INACTIVO' }, false),
      );

      expect(error).toEqual({ status: 422, codigo: 'ESTADO_NO_EDITABLE' });
      expect(prisma.barberia.update).not.toHaveBeenCalled();
    });

    it('el rechazo gana a la autorización: ni el ADMINISTRADOR global escribe el estado por aquí', async () => {
      const error = await capturarError(
        service.update('uuid-1', 'admin-global', { estado: 'INACTIVO' }, true),
      );

      expect(error).toEqual({ status: 422, codigo: 'ESTADO_NO_EDITABLE' });
      expect(prisma.barberia.findUnique).not.toHaveBeenCalled();
      expect(prisma.barberia.update).not.toHaveBeenCalled();
    });

    it('una edición legítima tampoco puede colar el estado en el UPDATE', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'res-1',
        estado: 'ACTIVO',
      });
      (prisma.barberia.update as any).mockResolvedValue({
        id: 'uuid-1',
        nombre: 'Barberia 1',
        estado: 'ACTIVO',
        descripcion: 'Solo cambia la descripción',
      });

      await service.update(
        'uuid-1',
        'res-1',
        { descripcion: 'Solo cambia la descripción' },
        false,
      );

      const datos = (prisma.barberia.update as any).mock.calls[0][0].data;
      expect(datos).toEqual({ descripcion: 'Solo cambia la descripción' });
      expect(datos).not.toHaveProperty('estado');
    });

    it('el endpoint específico sí cambia el estado y lo audita con anterior y nuevo', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'res-1',
        estado: 'ACTIVO',
      });
      (prisma.barberia.update as any).mockResolvedValue({
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'res-1',
        estado: 'INACTIVO',
      });

      await service.cambiarEstado('uuid-1', 'res-1', 'INACTIVO', false);

      expect(prisma.barberia.update).toHaveBeenCalledWith({
        where: { id: 'uuid-1' },
        data: { estado: 'INACTIVO' },
      });
      expect(auditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          accion: 'BARBERIA_SUSPENDIDA',
          contexto: {
            anterior: { estado: 'ACTIVO' },
            nuevo: { estado: 'INACTIVO' },
          },
        }),
        expect.anything(),
      );
    });
  });

  /**
   * E1-07. `GET /barberias` (findMine) devolvía `toResponse` —con `codigoAcceso`
   * y `enlaceUnico`— filtrando solo por `responsableId`, sin mirar el rol, así
   * que la regla de E1-05 solo estaba escrita en `findOne`. Aquí se exige la
   * misma regla que en la lectura por id, sede a sede.
   */
  /**
   * I-01 · suspender una sede revoca las sesiones de su personal.
   *
   * `usuario_roles` NO cambia al suspender la sede, así que sin subir
   * `tokenVersion` el personal conservaba tokens válidos hasta 24 h y seguía
   * operando sobre una sede apagada: el «Suspendida» solo apagaba la ficha.
   */
  describe('cambiarEstado · suspensión revoca sesiones del personal (I-01)', () => {
    const SEDE_ACTIVA = {
      id: 'uuid-1',
      nombre: 'Barberia 1',
      responsableId: 'res-1',
      estado: 'ACTIVO',
    };

    it('suspender sube tokenVersion de todo el personal ACTIVO de la sede', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue(SEDE_ACTIVA);
      (prisma.barberia.update as any).mockResolvedValue({
        ...SEDE_ACTIVA,
        estado: 'INACTIVO',
      });
      // Dos personas y una de ellas con dos filas: la versión sube UNA vez.
      (prisma.usuarioRol.findMany as any).mockResolvedValue([
        { usuarioId: 'u-1' },
        { usuarioId: 'u-2' },
        { usuarioId: 'u-1' },
      ]);
      (prisma.usuario.updateMany as any).mockResolvedValue({ count: 2 });

      await service.cambiarEstado('uuid-1', 'admin-global', 'INACTIVO', true);

      expect(prisma.usuarioRol.findMany).toHaveBeenCalledWith({
        where: { barberiaId: 'uuid-1', estado: 'ACTIVO' },
        select: { usuarioId: true },
      });
      expect(prisma.usuario.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['u-1', 'u-2'] } },
        data: { tokenVersion: { increment: 1 } },
      });
    });

    it('reactivar NO sube tokenVersion: el acceso vuelve con un login nuevo', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        ...SEDE_ACTIVA,
        estado: 'INACTIVO',
      });
      (prisma.barberia.update as any).mockResolvedValue(SEDE_ACTIVA);

      await service.cambiarEstado('uuid-1', 'admin-global', 'ACTIVO', true);

      expect(prisma.usuario.updateMany).not.toHaveBeenCalled();
    });

    it('una sede sin personal ACTIVO no escribe tokenVersion', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue(SEDE_ACTIVA);
      (prisma.barberia.update as any).mockResolvedValue({
        ...SEDE_ACTIVA,
        estado: 'INACTIVO',
      });
      (prisma.usuarioRol.findMany as any).mockResolvedValue([]);

      await service.cambiarEstado('uuid-1', 'admin-global', 'INACTIVO', true);

      expect(prisma.usuario.updateMany).not.toHaveBeenCalled();
    });

    it('pedir el estado que ya tiene no escribe ni revoca (idempotente)', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        ...SEDE_ACTIVA,
        estado: 'INACTIVO',
      });

      await service.cambiarEstado('uuid-1', 'admin-global', 'INACTIVO', true);

      expect(prisma.barberia.update).not.toHaveBeenCalled();
      expect(prisma.usuario.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('findAllByResponsable · E1-07', () => {
    const SEDE = 'barberia-z';
    const mockSede = {
      id: SEDE,
      nombre: 'Barberia Z',
      descripcion: null,
      telefono: '8095555555',
      ubicacion: 'Santiago',
      responsableId: 'usuario-z',
      codigoAcceso: 'CODIGOZ',
      enlaceUnico: 'enlace-z',
      estado: 'ACTIVO',
    };

    /** Responsable de la sede con su fila de ADMIN_BARBERIA: el caso normal. */
    const RESPONSABLE_ADMIN: UsuarioAutenticado = {
      id: 'usuario-z',
      correo: 'admin.z@test.com',
      roles: ['ADMIN_BARBERIA'],
      rolesDetallados: [
        { nombre: 'ADMIN_BARBERIA', barberiaId: SEDE, ambito: 'BARBERIA' },
      ],
    };

    /**
     * `responsableId` de la sede pero SIN fila `usuario_roles`: la corruption que
     * ya se dio en E1-04. El filtro `where: { responsableId }` lo deja pasar, así
     * que era la única forma de que la lista entregara el código sin ser admin.
     */
    const RESPONSABLE_SIN_ROL: UsuarioAutenticado = {
      id: 'usuario-z',
      correo: 'admin.z@test.com',
      roles: ['CLIENTE'],
      rolesDetallados: [
        { nombre: 'CLIENTE', barberiaId: null, ambito: 'GLOBAL' },
      ],
    };

    beforeEach(() => {
      (prisma.barberia.findMany as any).mockResolvedValue([mockSede]);
    });

    it('filtra por responsableId O por su fila de rol de staff (H-01, OR de Prisma)', async () => {
      await service.findAllByResponsable('usuario-z', RESPONSABLE_ADMIN);

      expect(prisma.barberia.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            // MAPA-3 · el staff ve las sedes ACTIVAS donde participa.
            estado: 'ACTIVO',
            OR: [
              { responsableId: 'usuario-z' },
              {
                usuarioRoles: {
                  some: {
                    usuarioId: 'usuario-z',
                    estado: 'ACTIVO',
                    rol: { nombre: { in: ['ADMIN_BARBERIA', 'BARBERO'] } },
                  },
                },
              },
            ],
          },
        }),
      );
    });

    it('entrega el código al responsable que sí es ADMIN_BARBERIA de esa sede', async () => {
      const result = await service.findAllByResponsable(
        'usuario-z',
        RESPONSABLE_ADMIN,
      );

      expect(result).toHaveLength(1);
      expect((result[0] as any).codigoAcceso).toBe('CODIGOZ');
      expect((result[0] as any).enlaceUnico).toBe('enlace-z');
    });

    it('NO entrega el código al responsable sin fila de ADMIN_BARBERIA', async () => {
      // Para un CLIENTE puro, ahora busca por clienteBarberia
      (prisma.clienteBarberia.findMany as any).mockResolvedValue([
        { barberia: mockSede },
      ]);
      const result = await service.findAllByResponsable(
        'usuario-z',
        RESPONSABLE_SIN_ROL,
      );

      expect(prisma.clienteBarberia.findMany).toHaveBeenCalled();
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe(SEDE);
      expect((result[0] as any).codigoAcceso).toBeUndefined();
      expect((result[0] as any).enlaceUnico).toBeUndefined();
      expect(JSON.stringify(result)).not.toContain('CODIGOZ');
    });

    it('aplica la regla sede a sede dentro de la misma lista', async () => {
      (prisma.barberia.findMany as any).mockResolvedValue([
        mockSede,
        {
          ...mockSede,
          id: 'barberia-w',
          nombre: 'Barberia W',
          responsableId: 'usuario-z',
          codigoAcceso: 'CODIGOW',
          enlaceUnico: 'enlace-w',
        },
      ]);

      // ADMIN_BARBERIA de una sola de las dos sedes: solo esa entrega el código.
      const result = await service.findAllByResponsable('usuario-z', {
        id: 'usuario-z',
        correo: 'admin.z@test.com',
        roles: ['ADMIN_BARBERIA'],
        rolesDetallados: [
          { nombre: 'ADMIN_BARBERIA', barberiaId: SEDE, ambito: 'BARBERIA' },
        ],
      });

      expect(result).toHaveLength(2);
      expect((result[0] as any).codigoAcceso).toBe('CODIGOZ');
      expect((result[1] as any).codigoAcceso).toBeUndefined();
      expect((result[1] as any).enlaceUnico).toBeUndefined();
    });

    it('el ADMINISTRADOR global recibe el código de todas las sedes de la lista', async () => {
      (prisma.barberia.findMany as any).mockResolvedValue([
        mockSede,
        {
          ...mockSede,
          id: 'barberia-w',
          codigoAcceso: 'CODIGOW',
          enlaceUnico: 'enlace-w',
        },
      ]);

      const result = await service.findAllByResponsable(
        'usuario-z',
        ADMINISTRADOR,
      );

      expect(result).toHaveLength(2);
      expect((result[0] as any).codigoAcceso).toBe('CODIGOZ');
      expect((result[1] as any).codigoAcceso).toBe('CODIGOW');
    });

    /**
     * D05 · el rol global no está atado a ninguna sede, así que filtrar por
     * `responsableId`/`usuario_roles` le devolvía `[]` y el hub de sedes quedaba
     * vacío: el `tenantGuard` lo encerraba en un selector sin nada que elegir.
     * Su listado es el de la plataforma.
     */
    it('D05: el ADMINISTRADOR global lista TODAS las sedes activas, sin filtro de pertenencia', async () => {
      await service.findAllByResponsable('usuario-z', ADMINISTRADOR);

      expect(prisma.barberia.findMany).toHaveBeenCalledWith({
        where: { estado: 'ACTIVO' },
        orderBy: { nombre: 'asc' },
        include: {
          responsable: { select: { nombreCompleto: true, estadoCuenta: true } },
          usuarioRoles: {
            where: { estado: 'ACTIVO', rol: { nombre: 'ADMIN_BARBERIA' } },
            select: {
              usuario: { select: { nombreCompleto: true, estadoCuenta: true } },
            },
            orderBy: { id: 'asc' },
            take: 1,
          },
        },
      });
    });

    it('muestra al admin ACTIVO de la sede, no al global que la creó con adminBarberiaId', async () => {
      (prisma.barberia.findMany as any).mockResolvedValue([
        {
          ...mockSede,
          responsableId: 'global-1',
          responsable: { nombreCompleto: 'Global Creador', estadoCuenta: 'ACTIVO' },
          usuarioRoles: [
            { usuario: { nombreCompleto: 'Admin Real', estadoCuenta: 'ACTIVO' } },
          ],
        },
      ]);

      const result = await service.findAllByResponsable('global-1', ADMINISTRADOR);

      expect((result[0] as any).responsableNombre).toBe('Admin Real');
      expect((result[0] as any).responsableEstado).toBe('ACTIVO');
    });

    it('si la sede no tiene ADMIN_BARBERIA activo muestra null (sin administrador)', async () => {
      (prisma.barberia.findMany as any).mockResolvedValue([
        {
          ...mockSede,
          responsableId: 'global-1',
          responsable: { nombreCompleto: 'Global Creador', estadoCuenta: 'ACTIVO' },
          usuarioRoles: [],
        },
      ]);

      const result = await service.findAllByResponsable('global-1', ADMINISTRADOR);

      expect((result[0] as any).responsableNombre).toBeNull();
      expect((result[0] as any).responsableEstado).toBeNull();
    });

    it('en el flujo normal (el admin crea su sede) muestra el mismo admin de siempre', async () => {
      (prisma.barberia.findMany as any).mockResolvedValue([
        {
          ...mockSede,
          responsableId: 'admin-sede',
          responsable: { nombreCompleto: 'Admin Sede', estadoCuenta: 'ACTIVO' },
          usuarioRoles: [
            { usuario: { nombreCompleto: 'Admin Sede', estadoCuenta: 'ACTIVO' } },
          ],
        },
      ]);

      const result = await service.findAllByResponsable('admin-sede', {
        id: 'admin-sede',
        correo: 'admin.sede@test.com',
        roles: ['ADMIN_BARBERIA'],
        rolesDetallados: [
          { nombre: 'ADMIN_BARBERIA', barberiaId: SEDE, ambito: 'BARBERIA' },
        ],
      });

      expect((result[0] as any).responsableNombre).toBe('Admin Sede');
      expect((result[0] as any).responsableEstado).toBe('ACTIVO');
    });

    /**
     * H-01 · staff creado desde `/admin/usuarios`: su sede vive solo en
     * `usuario_roles.barberia_id`, sin ser `responsableId`. Antes recibía `[]`
     * en `GET /barberias`, el hub no le ofrecía la sede y el `tenantGuard` del
     * frontend le bloqueaba `/admin/agenda` y `/admin/personal`.
     */
    const STAFF_POR_ROL_ADMIN: UsuarioAutenticado = {
      id: 'staff-nuevo',
      correo: 'staff.nuevo@test.com',
      roles: ['ADMIN_BARBERIA'],
      rolesDetallados: [
        { nombre: 'ADMIN_BARBERIA', barberiaId: SEDE, ambito: 'BARBERIA' },
      ],
    };

    it('H-01: el ADMIN_BARBERIA asignado por rol recibe su sede aunque no sea responsable', async () => {
      // La sede pertenece a OTRO responsable: solo está en su usuario_roles.
      const sedeAsignada = { ...mockSede, responsableId: 'dueno-original' };
      (prisma.barberia.findMany as any).mockResolvedValue([sedeAsignada]);

      const result = await service.findAllByResponsable(
        'staff-nuevo',
        STAFF_POR_ROL_ADMIN,
      );

      // Una sola consulta `findMany` con OR: sin duplicados y sin el antiguo
      // `where: { responsableId }` suelto.
      expect(prisma.barberia.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.barberia.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            estado: 'ACTIVO',
            OR: [
              { responsableId: 'staff-nuevo' },
              {
                usuarioRoles: {
                  some: {
                    usuarioId: 'staff-nuevo',
                    estado: 'ACTIVO',
                    rol: { nombre: { in: ['ADMIN_BARBERIA', 'BARBERO'] } },
                  },
                },
              },
            ],
          },
        }),
      );
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe(SEDE);
      // Es ADMIN_BARBERIA de ESA sede (E1-05): la puerta de entrada sí se entrega.
      expect((result[0] as any).codigoAcceso).toBe('CODIGOZ');
    });

    /**
     * MAPA-3 (L3) · el hub del staff no puede ofrecer una sede suspendida: el
     * `VinculoBarberiaGuard` responde 403 en todas sus pantallas, así que la
     * tarjeta es un callejón sin salida («mi barbería desapareció / no me deja
     * entrar»). Las otras dos ramas del MISMO método —ADMINISTRADOR y
     * CLIENTE— ya filtran por `estado`: el criterio de visibilidad no puede
     * depender de quién pregunta.
     */
    it('MAPA-3: el staff solo recibe sedes ACTIVAS, igual que el resto de roles', async () => {
      // La consulta real ya viene filtrada por la base: si el `where` no lleva
      // `estado`, Prisma devuelve también la suspendida.
      (prisma.barberia.findMany as any).mockResolvedValue([]);

      const result = await service.findAllByResponsable(
        'staff-nuevo',
        STAFF_POR_ROL_ADMIN,
      );

      expect(prisma.barberia.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ estado: 'ACTIVO' }),
        }),
      );
      expect(result).toHaveLength(0);
    });

    it('H-01: el BARBERO asignado por rol recibe su sede SIN codigoAcceso', async () => {
      const sedeAsignada = { ...mockSede, responsableId: 'dueno-original' };
      (prisma.barberia.findMany as any).mockResolvedValue([sedeAsignada]);

      const result = await service.findAllByResponsable('barbero-nuevo', {
        id: 'barbero-nuevo',
        correo: 'barbero.nuevo@test.com',
        roles: ['BARBERO'],
        rolesDetallados: [
          { nombre: 'BARBERO', barberiaId: SEDE, ambito: 'BARBERIA' },
        ],
      });

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe(SEDE);
      // E1-07: el código no es del barbero, solo lo ve el ADMIN_BARBERIA.
      expect((result[0] as any).codigoAcceso).toBeUndefined();
      expect(JSON.stringify(result)).not.toContain('CODIGOZ');
    });
  });

  /**
   * E2-07: suspender y reactivar son la MISMA operación (`cambiarEstado`), así
   * que comparten ruta y reglas. Antes solo existía el camino hacia INACTIVO.
   */
  describe('cambiarEstado (E2-07 · D29)', () => {
    it('suspende: actualiza el estado a INACTIVO', async () => {
      const mockBarberia = {
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'res-1',
        estado: 'ACTIVO',
      };
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);
      (prisma.barberia.update as any).mockResolvedValue({
        ...mockBarberia,
        estado: 'INACTIVO',
      });

      await service.cambiarEstado('uuid-1', 'res-1', 'INACTIVO', false);
      expect(prisma.barberia.update).toHaveBeenCalledWith({
        where: { id: 'uuid-1' },
        data: { estado: 'INACTIVO' },
      });
    });

    it('reactiva: la vuelta atrás que el DELETE no ofrecía', async () => {
      const mockBarberia = {
        id: 'uuid-1',
        nombre: 'Barberia 1',
        responsableId: 'res-1',
        estado: 'INACTIVO',
      };
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);
      (prisma.barberia.update as any).mockResolvedValue({
        ...mockBarberia,
        estado: 'ACTIVO',
      });

      await service.cambiarEstado('uuid-1', 'res-1', 'ACTIVO', false);

      expect(prisma.barberia.update).toHaveBeenCalledWith({
        where: { id: 'uuid-1' },
        data: { estado: 'ACTIVO' },
      });
    });

    it('es idempotente: pedir el estado que ya tiene no escribe', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        id: 'uuid-1',
        responsableId: 'res-1',
        estado: 'INACTIVO',
      });

      await service.cambiarEstado('uuid-1', 'res-1', 'INACTIVO', false);

      expect(prisma.barberia.update).not.toHaveBeenCalled();
    });

    // P-SD-4: antes el único rastro era un `logger.log` en consola. La
    // suspensión de una sede es una decisión de plataforma y tiene que
    // poderse auditar después, con anterior y nuevo.
    it('suspende: deja BARBERIA_SUSPENDIDA en auditoría con el estado anterior y el nuevo', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        id: 'uuid-1',
        responsableId: 'res-1',
        estado: 'ACTIVO',
      });

      await service.cambiarEstado('uuid-1', 'res-1', 'INACTIVO', false);

      expect(auditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          usuarioId: 'res-1',
          accion: 'BARBERIA_SUSPENDIDA',
          entidad: 'barberias',
          entidadId: 'uuid-1',
          contexto: {
            anterior: { estado: 'ACTIVO' },
            nuevo: { estado: 'INACTIVO' },
          },
        }),
        expect.anything(),
      );
    });

    it('reactiva: el evento es BARBERIA_REACTIVADA', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        id: 'uuid-1',
        responsableId: 'res-1',
        estado: 'INACTIVO',
      });

      await service.cambiarEstado('uuid-1', 'res-1', 'ACTIVO', false);

      expect(auditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          accion: 'BARBERIA_REACTIVADA',
          contexto: {
            anterior: { estado: 'INACTIVO' },
            nuevo: { estado: 'ACTIVO' },
          },
        }),
        expect.anything(),
      );
    });

    it('el evento y la escritura salen juntos, en la MISMA transacción', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        id: 'uuid-1',
        responsableId: 'res-1',
        estado: 'ACTIVO',
      });

      await service.cambiarEstado('uuid-1', 'res-1', 'INACTIVO', false);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      // El segundo argumento es el `tx` de la transacción: si hiciera rollback
      // no puede quedar el evento sin el cambio ni el cambio sin el evento.
      expect((auditoria.registrarEvento as any).mock.calls[0][1]).toBe(prisma);
    });

    it('sin cambio no hay evento: la auditoría no registra nada que no pasó', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        id: 'uuid-1',
        responsableId: 'res-1',
        estado: 'ACTIVO',
      });

      await service.cambiarEstado('uuid-1', 'res-1', 'ACTIVO', false);

      expect(auditoria.registrarEvento).not.toHaveBeenCalled();
    });

    it('un responsable ajeno sigue recibiendo ForbiddenException', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        id: 'uuid-1',
        responsableId: 'otro',
        estado: 'ACTIVO',
      });
      (prisma.usuarioRol.findFirst as any).mockResolvedValue(null);

      await expect(
        service.cambiarEstado('uuid-1', 'res-1', 'INACTIVO', false),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.barberia.update).not.toHaveBeenCalled();
    });
  });

  describe('vincularCliente (T2.2)', () => {
    it('debe vincular al cliente con estado ACTIVO y esBarberiaActiva true si es la primera', async () => {
      const mockBarberia = {
        id: 'barberia-1',
        codigoAcceso: 'ABC12345',
        estado: 'ACTIVO',
      };
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);
      (prisma.clienteBarberia.findUnique as any).mockResolvedValue(null);
      (prisma.clienteBarberia.count as any).mockResolvedValue(0); // 0 previas
      const mockCreated = {
        usuarioId: 'user-1',
        barberiaId: 'barberia-1',
        estadoVinculacion: 'ACTIVO',
        esBarberiaActiva: true,
      };
      (prisma.clienteBarberia.create as any).mockResolvedValue(mockCreated);

      const result = await service.vincularCliente('user-1', {
        codigoAcceso: 'ABC12345',
      });
      expect(result.estadoVinculacion).toBe('ACTIVO');
      expect(result.esBarberiaActiva).toBe(true);
    });

    it('debe vincular al cliente con estado PENDIENTE_APROBACION si ya tiene 5 o más vinculaciones', async () => {
      const mockBarberia = {
        id: 'barberia-1',
        codigoAcceso: 'ABC12345',
        estado: 'ACTIVO',
      };
      (prisma.barberia.findUnique as any).mockResolvedValue(mockBarberia);
      (prisma.clienteBarberia.findUnique as any).mockResolvedValue(null);
      (prisma.clienteBarberia.count as any).mockResolvedValue(5); // 5 previas
      const mockCreated = {
        usuarioId: 'user-1',
        barberiaId: 'barberia-1',
        estadoVinculacion: 'PENDIENTE_APROBACION',
        esBarberiaActiva: false,
      };
      (prisma.clienteBarberia.create as any).mockResolvedValue(mockCreated);

      const result = await service.vincularCliente('user-1', {
        codigoAcceso: 'ABC12345',
      });
      expect(result.estadoVinculacion).toBe('PENDIENTE_APROBACION');
      expect(result.esBarberiaActiva).toBe(false);
    });

    // ── H71 · D21: el vínculo CERRADO se reabre, no se devuelve muerto ──────

    it('H71 · reabre un vínculo DESVINCULADO y lo devuelve a la bandeja si el cliente sigue por encima del límite', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        id: 'barberia-1',
        nombre: 'Barbería Uno',
        codigoAcceso: 'ABC12345',
        estado: 'ACTIVO',
      });
      (prisma.clienteBarberia.findUnique as any).mockResolvedValue({
        id: 'vinculo-1',
        usuarioId: 'user-1',
        barberiaId: 'barberia-1',
        estadoVinculacion: 'DESVINCULADO',
        esBarberiaActiva: false,
      });
      // Cinco vínculos MÁS: el que se reabre no se cuenta a sí mismo.
      (prisma.clienteBarberia.count as any).mockResolvedValue(5);
      (prisma.clienteBarberia.update as any).mockResolvedValue({
        id: 'vinculo-1',
        usuarioId: 'user-1',
        estadoVinculacion: 'PENDIENTE_APROBACION',
      });
      (prisma.usuarioRol.findMany as any).mockResolvedValue([
        { usuarioId: 'admin-global' },
      ]);

      const result = await service.vincularCliente('user-1', {
        codigoAcceso: 'ABC12345',
      });

      expect(prisma.clienteBarberia.create).not.toHaveBeenCalled();
      // E3-12/3: el conteo mira los vínculos VIVOS. La fila que vuelve sigue
      // `DESVINCULADO` en la base mientras se cuenta, así que el filtro por
      // estado ya la deja fuera sin necesidad de excluirla por `id`.
      expect(prisma.clienteBarberia.count).toHaveBeenCalledWith({
        where: {
          usuarioId: 'user-1',
          estadoVinculacion: { not: 'DESVINCULADO' },
        },
      });
      expect(prisma.clienteBarberia.update).toHaveBeenCalledWith({
        where: { id: 'vinculo-1' },
        data: { estadoVinculacion: 'PENDIENTE_APROBACION' },
      });
      expect(result.estadoVinculacion).toBe('PENDIENTE_APROBACION');

      const [evento] = (auditoria.registrarEvento as any).mock.calls[0];
      expect(evento).toMatchObject({
        usuarioId: 'user-1',
        accion: 'VINCULACION_REACTIVADA',
        entidad: 'cliente_barberias',
        entidadId: 'vinculo-1',
        contexto: {
          anterior: { estadoVinculacion: 'DESVINCULADO' },
          nuevo: { estadoVinculacion: 'PENDIENTE_APROBACION' },
        },
      });
      // El rastro sale con la transacción del cambio, como en el resto del módulo.
      expect((auditoria.registrarEvento as any).mock.calls[0][1]).toBe(prisma);

      // El aviso a la plataforma es en segundo plano: se le da un turno.
      await new Promise((resolve) => setImmediate(resolve));
      expect(notificacion.enviarNotificacion).toHaveBeenCalledWith(
        expect.objectContaining({
          usuarioId: 'admin-global',
          tipo: 'VINCULACION_PENDIENTE_APROBACION',
        }),
      );
    });

    it('H71 · con hueco libre la fila vuelve ACTIVA (D21) y no hay nada que avisar a la plataforma', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        id: 'barberia-1',
        nombre: 'Barbería Uno',
        codigoAcceso: 'ABC12345',
        estado: 'ACTIVO',
      });
      (prisma.clienteBarberia.findUnique as any).mockResolvedValue({
        id: 'vinculo-1',
        usuarioId: 'user-1',
        estadoVinculacion: 'DESVINCULADO',
      });
      (prisma.clienteBarberia.count as any).mockResolvedValue(1);
      (prisma.clienteBarberia.update as any).mockResolvedValue({
        id: 'vinculo-1',
        estadoVinculacion: 'ACTIVO',
      });

      const result = await service.vincularCliente('user-1', {
        codigoAcceso: 'ABC12345',
      });

      expect(prisma.clienteBarberia.update).toHaveBeenCalledWith({
        where: { id: 'vinculo-1' },
        data: { estadoVinculacion: 'ACTIVO' },
      });
      expect(result.estadoVinculacion).toBe('ACTIVO');

      await new Promise((resolve) => setImmediate(resolve));
      expect(notificacion.enviarNotificacion).not.toHaveBeenCalled();
      expect(prisma.usuarioRol.findMany).not.toHaveBeenCalled();
    });

    // E3-12/3 · D10: el límite cuenta VÍNCULOS VIVOS, así que cerrar uno
    // devuelve el cupo. Sin esto, desvincularse condenaría al cliente a la
    // bandeja de aprobación para siempre (que es la otra cara de H71).
    it('el cupo es de los vínculos VIVOS: un DESVINCULADO no ocupa plaza', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue({
        id: 'barberia-1',
        nombre: 'Barbería Uno',
        codigoAcceso: 'ABC12345',
        estado: 'ACTIVO',
      });
      (prisma.clienteBarberia.findUnique as any).mockResolvedValue(null);
      // Cuatro vínculos vigentes: el quinto que hubo quedó DESVINCULADO.
      (prisma.clienteBarberia.count as any).mockResolvedValue(4);
      (prisma.clienteBarberia.create as any).mockImplementation(
        async (args: any) => ({
          id: 'vinculo-2',
          ...args.data,
        }),
      );

      const result = await service.vincularCliente('user-1', {
        codigoAcceso: 'ABC12345',
      });

      expect(prisma.clienteBarberia.count).toHaveBeenCalledWith({
        where: {
          usuarioId: 'user-1',
          estadoVinculacion: { not: 'DESVINCULADO' },
        },
      });
      expect(prisma.clienteBarberia.create).toHaveBeenCalledWith({
        data: {
          usuarioId: 'user-1',
          barberiaId: 'barberia-1',
          estadoVinculacion: 'ACTIVO',
          esBarberiaActiva: false,
        },
      });
      expect(result.estadoVinculacion).toBe('ACTIVO');
    });

    it.each(['ACTIVO', 'PENDIENTE_APROBACION'])(
      'un vínculo VIVO (%s) se devuelve tal cual: reintroducir el código no reabre ni reaudita',
      async (estadoVinculacion) => {
        (prisma.barberia.findUnique as any).mockResolvedValue({
          id: 'barberia-1',
          nombre: 'Barbería Uno',
          codigoAcceso: 'ABC12345',
          estado: 'ACTIVO',
        });
        const existente = {
          id: 'vinculo-1',
          usuarioId: 'user-1',
          barberiaId: 'barberia-1',
          estadoVinculacion,
          esBarberiaActiva: false,
        };
        (prisma.clienteBarberia.findUnique as any).mockResolvedValue(existente);

        const result = await service.vincularCliente('user-1', {
          codigoAcceso: 'ABC12345',
        });

        // Idempotencia intacta: ni un UPDATE de más ni una segunda aprobación.
        expect(result).toBe(existente);
        expect(prisma.clienteBarberia.count).not.toHaveBeenCalled();
        expect(prisma.clienteBarberia.update).not.toHaveBeenCalled();
        expect(prisma.clienteBarberia.create).not.toHaveBeenCalled();
        expect(auditoria.registrarEvento).not.toHaveBeenCalled();
      },
    );
  });

  describe('findPersonal (E1-03 · H19)', () => {
    beforeEach(() => {
      (prisma.usuarioRol.findMany as any).mockResolvedValue([]);
    });

    it('debe rechazar a un CLIENTE antes de leer nada', async () => {
      await expect(service.findPersonal(BARBERIA_B, CLIENTE)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.usuarioRol.findMany).not.toHaveBeenCalled();
    });

    it('debe rechazar a un ADMIN de otra barbería antes de leer nada', async () => {
      await expect(service.findPersonal(BARBERIA_B, ADMIN_A)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.usuarioRol.findMany).not.toHaveBeenCalled();
    });

    it('debe listar el personal al ADMIN de esa barbería, con correo y teléfono', async () => {
      (prisma.usuarioRol.findMany as any).mockResolvedValue([
        filaRol('barbero-1', 'BARBERO'),
        filaRol('admin-1', 'ADMIN_BARBERIA'),
      ]);

      const result = await service.findPersonal(BARBERIA_B, ADMIN_B);

      expect(prisma.usuarioRol.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { barberiaId: BARBERIA_B } }),
      );
      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        id: 'barbero-1',
        correo: 'barbero-1@test.com',
        telefono: '600000000',
        roles: ['BARBERO'],
      });
    });

    it('debe dejar pasar al ADMINISTRADOR global (regla global) sin correo ni teléfono (solo lectura)', async () => {
      (prisma.usuarioRol.findMany as any).mockResolvedValue([
        filaRol('admin-1', 'ADMIN_BARBERIA'),
      ]);

      const result = await service.findPersonal(BARBERIA_B, ADMINISTRADOR);

      expect(result).toHaveLength(1);
      expect(result[0]).not.toHaveProperty('correo');
      expect(result[0]).not.toHaveProperty('telefono');
    });

    it('debe devolver el personal al BARBERO de esa barbería, sin correo ni teléfono', async () => {
      (prisma.usuarioRol.findMany as any).mockResolvedValue([
        filaRol('barbero-1', 'BARBERO'),
        filaRol('admin-1', 'ADMIN_BARBERIA'),
      ]);

      const result = await service.findPersonal(BARBERIA_B, BARBERO_B);

      expect(prisma.usuarioRol.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { barberiaId: BARBERIA_B } }),
      );
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({
        id: 'barbero-1',
        nombreCompleto: 'Persona',
        estado: 'ACTIVO',
        roles: ['BARBERO'],
      });
      expect(result[0]).not.toHaveProperty('correo');
      expect(result[0]).not.toHaveProperty('telefono');
      expect(JSON.stringify(result)).not.toContain('@test.com');
      expect(JSON.stringify(result)).not.toContain('600000000');
    });

    it('debe rechazar a un BARBERO de otra barbería antes de leer nada', async () => {
      (prisma.usuarioRol.findMany as any).mockResolvedValue([
        filaRol('barbero-1', 'BARBERO'),
      ]);

      await expect(service.findPersonal(BARBERIA_B, BARBERO_A)).rejects.toThrow(
        ForbiddenException,
      );

      expect(prisma.usuarioRol.findMany).not.toHaveBeenCalled();
    });

    it('E1-04: un ADMIN_BARBERIA con barberiaId nulo ya no es comodín', async () => {
      (prisma.usuarioRol.findMany as any).mockResolvedValue([
        filaRol('admin-1', 'ADMIN_BARBERIA'),
      ]);

      await expect(
        service.findPersonal(BARBERIA_B, ADMIN_BARBERIA_SIN_BARBERIA),
      ).rejects.toThrow(ForbiddenException);

      expect(prisma.usuarioRol.findMany).not.toHaveBeenCalled();
    });
  });

  describe('seleccionarBarberiaActiva (T2.3)', () => {
    it('debe desactivar las demás barberías y activar la seleccionada', async () => {
      const mockVinculacion = {
        usuarioId: 'user-1',
        barberiaId: 'barberia-1',
        estadoVinculacion: 'ACTIVO',
        esBarberiaActiva: false,
      };
      (prisma.clienteBarberia.findUnique as any).mockResolvedValue(
        mockVinculacion,
      );
      (prisma.clienteBarberia.updateMany as any).mockResolvedValue({
        count: 1,
      });
      (prisma.clienteBarberia.update as any).mockResolvedValue({
        ...mockVinculacion,
        esBarberiaActiva: true,
      });

      const result = await service.seleccionarBarberiaActiva(
        'user-1',
        'barberia-1',
      );

      expect(prisma.clienteBarberia.updateMany).toHaveBeenCalledWith({
        where: { usuarioId: 'user-1' },
        data: { esBarberiaActiva: false },
      });
      expect(prisma.clienteBarberia.update).toHaveBeenCalledWith({
        where: {
          uk_cliente_barberia: {
            usuarioId: 'user-1',
            barberiaId: 'barberia-1',
          },
        },
        data: { esBarberiaActiva: true },
      });
      expect(result.esBarberiaActiva).toBe(true);
    });

    it('debe arrojar ForbiddenException si la vinculación está en PENDIENTE_APROBACION', async () => {
      const mockVinculacion = {
        usuarioId: 'user-1',
        barberiaId: 'barberia-1',
        estadoVinculacion: 'PENDIENTE_APROBACION',
        esBarberiaActiva: false,
      };
      (prisma.clienteBarberia.findUnique as any).mockResolvedValue(
        mockVinculacion,
      );

      await expect(
        service.seleccionarBarberiaActiva('user-1', 'barberia-1'),
      ).rejects.toThrow(ForbiddenException);
    });

    /**
     * E1-06 · parte 3. El decorador admite a los cuatro roles pero el servicio
     * exigía `cliente_barberias`, que un barbero y un responsable no tienen:
     * pasaban el guard y recibían 404 en la ruta que existe para ellos.
     */
    describe('E1-06: el vínculo ya no es solo cliente_barberias', () => {
      beforeEach(() => {
        (prisma.clienteBarberia.findUnique as any).mockResolvedValue(null);
        (prisma.barberia.findUnique as any).mockResolvedValue({
          id: 'barberia-1',
          responsableId: 'otro-usuario',
        });
        (prisma.usuarioRol.findFirst as any).mockResolvedValue({ id: 'rol-1' });
      });

      it('un BARBERO con rol en la sede la puede seleccionar (antes: 404)', async () => {
        const result = await service.seleccionarBarberiaActiva(
          'barbero-1',
          'barberia-1',
        );

        expect(result).toEqual({
          usuarioId: 'barbero-1',
          barberiaId: 'barberia-1',
          esBarberiaActiva: true,
          vinculo: 'ROL',
        });
      });

      it('no inventa una fila en cliente_barberias para el barbero', async () => {
        await service.seleccionarBarberiaActiva('barbero-1', 'barberia-1');

        expect(prisma.clienteBarberia.update).not.toHaveBeenCalled();
        expect(prisma.clienteBarberia.updateMany).not.toHaveBeenCalled();
      });

      it('el RESPONSABLE la puede seleccionar sin rol: le basta con ser el dueño', async () => {
        (prisma.usuarioRol.findFirst as any).mockResolvedValue(null);
        (prisma.barberia.findUnique as any).mockResolvedValue({
          id: 'barberia-1',
          responsableId: 'dueno-1',
        });

        const result = await service.seleccionarBarberiaActiva(
          'dueno-1',
          'barberia-1',
        );

        expect((result as { vinculo?: string }).vinculo).toBe('ROL');
      });

      it('un ADMINISTRADOR global la puede seleccionar sin vínculo ni rol', async () => {
        (prisma.usuarioRol.findFirst as any).mockResolvedValue(null);
        (prisma.barberia.findUnique as any).mockResolvedValue({
          id: 'barberia-1',
          responsableId: 'otro-usuario',
        });

        const result = await service.seleccionarBarberiaActiva(
          'global-1',
          'barberia-1',
          ADMINISTRADOR,
        );

        expect((result as { vinculo?: string }).vinculo).toBe('ROL');
      });

      it('sigue dando 404 a quien no tiene rol, no es dueño ni es global', async () => {
        (prisma.usuarioRol.findFirst as any).mockResolvedValue(null);

        await expect(
          service.seleccionarBarberiaActiva('ajeno-1', 'barberia-1'),
        ).rejects.toThrow(NotFoundException);
      });

      it('sigue dando 404 si la sede ni siquiera existe', async () => {
        (prisma.barberia.findUnique as any).mockResolvedValue(null);

        await expect(
          service.seleccionarBarberiaActiva('barbero-1', 'barberia-fantasma'),
        ).rejects.toThrow(NotFoundException);
      });

      it('el ADMINISTRADOR global se resuelve por la sesión si se le pasa', async () => {
        // Con la sesión no se consulta `usuario_roles` por ADMINISTRADOR.
        (prisma.usuarioRol.findFirst as any).mockResolvedValue(null);

        await service.seleccionarBarberiaActiva(
          'global-1',
          'barberia-1',
          ADMINISTRADOR,
        );

        expect(prisma.usuarioRol.findFirst).toHaveBeenCalledWith({
          where: {
            usuarioId: 'global-1',
            barberiaId: 'barberia-1',
            estado: 'ACTIVO',
          },
          select: { id: true },
        });
      });

      it('el camino del cliente con vínculo ACTIVO no cambia: sigue moviendo la marca', async () => {
        const mockVinculacion = {
          usuarioId: 'cliente-1',
          barberiaId: 'barberia-1',
          estadoVinculacion: 'ACTIVO',
          esBarberiaActiva: false,
        };
        (prisma.clienteBarberia.findUnique as any).mockResolvedValue(
          mockVinculacion,
        );
        (prisma.clienteBarberia.updateMany as any).mockResolvedValue({
          count: 1,
        });
        (prisma.clienteBarberia.update as any).mockResolvedValue({
          ...mockVinculacion,
          esBarberiaActiva: true,
        });

        const result = await service.seleccionarBarberiaActiva(
          'cliente-1',
          'barberia-1',
        );

        expect(result.esBarberiaActiva).toBe(true);
        expect(prisma.clienteBarberia.updateMany).toHaveBeenCalled();
      });
    });
  });

  // ── E3-12/2 · la puerta de entrada de la sede (regla 1.10) ────────────────

  describe('obtenerInvitacion (E3-12/2 · regla 1.10)', () => {
    const SEDE = BARBERIA_A;
    const invitacionDeLaSede = {
      id: SEDE,
      nombre: 'Barbería A',
      codigoAcceso: 'ABC12345',
      enlaceUnico: 'enlace-a',
    };

    beforeEach(() => {
      (prisma.barberia.findUnique as any).mockResolvedValue(invitacionDeLaSede);
    });

    it('el ADMIN_BARBERIA de ESA sede recibe su código y su enlace único', async () => {
      const result = await service.obtenerInvitacion(SEDE, ADMIN_A);

      expect(result).toMatchObject({
        barberiaId: SEDE,
        codigoAcceso: 'ABC12345',
        enlaceUnico: 'enlace-a',
      });
    });

    it('el ADMINISTRADOR global la recibe en cualquier sede (E1-04)', async () => {
      const result = await service.obtenerInvitacion(SEDE, ADMINISTRADOR);

      expect(result.codigoAcceso).toBe('ABC12345');
    });

    /**
     * El caso que separa esto de un `findOne`: la ruta usa `:id`, así que el
     * guard NO resuelve la sede del parámetro. Un ADMIN_BARBERIA de otra sede
     * tiene que recibir 403, no un 200 con los datos abiertos de la sede ajena.
     */
    it('el ADMIN_BARBERIA de OTRA sede recibe 403 y no ve ningún dato de la sede ajena', async () => {
      await expect(
        service.obtenerInvitacion(SEDE, ADMIN_B).then(() => 'sin error'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('un BARBERO de esa misma sede recibe 403: no es quien comparte la entrada', async () => {
      await expect(
        service.obtenerInvitacion(SEDE, BARBERO_A).then(() => 'sin error'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('un CLIENTE recibe 403 aunque esté vinculado a esa sede', async () => {
      await expect(
        service.obtenerInvitacion(SEDE, CLIENTE).then(() => 'sin error'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('una sede inexistente responde 404', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue(null);

      await expect(
        service
          .obtenerInvitacion('barberia-fantasma', ADMIN_A)
          .then(() => 'sin error'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('vincularCliente · la sede también se nombra por enlace único (E3-12/2)', () => {
    const sede = { id: 'barberia-1', nombre: 'Barbería Uno', estado: 'ACTIVO' };

    beforeEach(() => {
      (prisma.barberia.findUnique as any).mockResolvedValue(sede);
      (prisma.clienteBarberia.findUnique as any).mockResolvedValue(null);
      (prisma.clienteBarberia.count as any).mockResolvedValue(0);
      (prisma.clienteBarberia.create as any).mockResolvedValue({
        usuarioId: 'user-1',
        barberiaId: 'barberia-1',
        estadoVinculacion: 'ACTIVO',
        esBarberiaActiva: true,
      });
    });

    it('resuelve la sede por `enlaceUnico` y aplica el MISMO camino de D10', async () => {
      const result = await service.vincularCliente('user-1', {
        enlaceUnico: 'ENLACE-UNO',
      });

      // El enlace viaja impreso: se recorta y se baja a minúsculas antes de
      // buscar, que es como lo guarda `create`.
      expect(prisma.barberia.findUnique).toHaveBeenCalledWith({
        where: { enlaceUnico: 'enlace-uno' },
      });
      expect(result.estadoVinculacion).toBe('ACTIVO');
    });

    it('la 6.ª vinculación por enlace nace PENDIENTE_APROBACION (D10)', async () => {
      (prisma.clienteBarberia.count as any).mockResolvedValue(5);
      (prisma.clienteBarberia.create as any).mockResolvedValue({
        usuarioId: 'user-1',
        barberiaId: 'barberia-1',
        estadoVinculacion: 'PENDIENTE_APROBACION',
        esBarberiaActiva: false,
      });

      const result = await service.vincularCliente('user-1', {
        enlaceUnico: ' enlace-uno ',
      });

      expect(result.estadoVinculacion).toBe('PENDIENTE_APROBACION');
    });

    it('el código de acceso solo se recorta: su alfabeto es de mayúsculas', async () => {
      await service.vincularCliente('user-1', { codigoAcceso: ' ABC12345 ' });

      expect(prisma.barberia.findUnique).toHaveBeenCalledWith({
        where: { codigoAcceso: 'ABC12345' },
      });
    });

    it('sin código y sin enlace responden 422 INVITACION_REQUERIDA (contrato D40)', async () => {
      expect(
        await capturarError(service.vincularCliente('user-1', {})),
      ).toEqual({
        status: 422,
        codigo: 'INVITACION_REQUERIDA',
      });
      // Un campo en blanco no es una puerta: es una falta de puerta.
      expect(
        await capturarError(
          service.vincularCliente('user-1', { codigoAcceso: '   ' }),
        ),
      ).toEqual({
        status: 422,
        codigo: 'INVITACION_REQUERIDA',
      });
      // Y no se toca la base: la puerta se valida ANTES de abrir la transacción.
      expect(prisma.barberia.findUnique).not.toHaveBeenCalled();
    });

    it('con las dos puertas a la vez responden 422 INVITACION_AMBIGUA', async () => {
      expect(
        await capturarError(
          service.vincularCliente('user-1', {
            codigoAcceso: 'ABC12345',
            enlaceUnico: 'enlace-uno',
          }),
        ),
      ).toEqual({ status: 422, codigo: 'INVITACION_AMBIGUA' });
      expect(prisma.barberia.findUnique).not.toHaveBeenCalled();
    });

    it('un enlace que no existe responde 404 y no crea vínculo', async () => {
      (prisma.barberia.findUnique as any).mockResolvedValue(null);

      await expect(
        service
          .vincularCliente('user-1', { enlaceUnico: 'enlace-fantasma' })
          .then(() => 'sin error'),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.clienteBarberia.create).not.toHaveBeenCalled();
    });
  });

  /**
   * Fase 1 · el dueño que corta pelo.
   *
   * Invitar como BARBERO a quien ya administra la sede era un `update` del
   * `rolId`: la cuenta seguía existiendo pero dejaba de ser administradora, sin
   * aviso y respondiendo 201. Ahora es un 409 explícito salvo que la petición
   * pida conservar el rol; en ese caso se AÑADE el vínculo de barbero.
   */
  describe('invitarPersonal · administrador único y cuenta dual (Fase 1)', () => {
    const dtoBarbero = {
      nombreCompleto: 'Nombre enviado',
      correo: 'cuenta.existente@example.com',
      telefono: '8095550101',
      password: 'Temporal123',
      rolNombre: 'BARBERO',
    } as any;

    const usuarioExistente = {
      id: 'usuario-existente',
      nombreCompleto: 'Dueño de la sede',
      correo: 'cuenta.existente@example.com',
      telefono: '8095550199',
      estadoCuenta: 'ACTIVO',
    };

    const otroAdmin = {
      id: 'usuario-otro-admin',
      correo: 'dueno.actual@example.com',
      nombreCompleto: 'Dueño Actual',
    };

    beforeEach(() => {
      vi.mocked(prisma.barberia.findUnique).mockResolvedValue({
        id: BARBERIA_A,
      } as any);
      vi.mocked(prisma.usuario.findFirst).mockResolvedValue(
        usuarioExistente as any,
      );
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-barbero',
        nombre: 'BARBERO',
      } as any);
    });

    it('ROJO: invitar como BARBERO a quien administra la sede sin el flag → 409 ADMIN_NO_SE_DEGRADA', async () => {
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'rel-admin', estado: 'ACTIVO', rol: { nombre: 'ADMIN_BARBERIA' } },
      ] as any);

      let capturado: any;
      try {
        await service.invitarPersonal(BARBERIA_A, dtoBarbero, ADMIN_A);
      } catch (error) {
        capturado = error;
      }

      expect(capturado?.getStatus()).toBe(409);
      expect(capturado?.getResponse()).toMatchObject({
        statusCode: 409,
        codigo: 'ADMIN_NO_SE_DEGRADA',
        mensaje: expect.stringContaining('BARBERO'),
      });
      // El rol de administrador se queda intacto: ni update ni create.
      expect(prisma.usuarioRol.update).not.toHaveBeenCalled();
      expect(prisma.usuarioRol.create).not.toHaveBeenCalled();
      expect(auditoria.registrarEvento).not.toHaveBeenCalled();
    });

    /**
     * DEF-02 · el ADMINISTRADOR global que administra una sede creada por él
     * NO tiene fila `ADMIN_BARBERIA`: `create()` se la salta a propósito porque
     * el rol global es transversal (barberia.service.ts:322). La guarda de no
     * degradación solo miraba `usuario_roles` de la sede, así que no veía esa
     * administración y dejaba convertir al dueño en BARBERO con un 201.
     */
    it('DEF-02 ROJO: ADMINISTRADOR global que administra la sede como responsable → 409 ADMIN_NO_SE_DEGRADA', async () => {
      vi.mocked(prisma.barberia.findUnique).mockResolvedValue({
        id: BARBERIA_A,
        responsableId: usuarioExistente.id,
      } as any);
      // El global no tiene fila de rol de sede: administra por responsabilidad.
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([] as any);
      // Si el código deja pasar la invitación (el defecto), completa el 201.
      vi.mocked(prisma.usuarioRol.create).mockResolvedValue({
        estado: 'ACTIVO',
        rol: { nombre: 'BARBERO' },
      } as any);

      let capturado: any;
      try {
        await service.invitarPersonal(BARBERIA_A, dtoBarbero, ADMIN_A);
      } catch (error) {
        capturado = error;
      }

      expect(capturado?.getStatus()).toBe(409);
      expect(capturado?.getResponse()).toMatchObject({
        statusCode: 409,
        codigo: 'ADMIN_NO_SE_DEGRADA',
      });
      expect(prisma.usuarioRol.update).not.toHaveBeenCalled();
      expect(prisma.usuarioRol.create).not.toHaveBeenCalled();
      expect(auditoria.registrarEvento).not.toHaveBeenCalled();
    });

    it('DEF-02: ADMINISTRADOR global sin vínculo con la sede se invita como BARBERO con normalidad (201)', async () => {
      vi.mocked(prisma.barberia.findUnique).mockResolvedValue({
        id: BARBERIA_A,
        responsableId: 'otro-responsable',
      } as any);
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([] as any);
      vi.mocked(prisma.usuarioRol.create).mockResolvedValue({
        estado: 'ACTIVO',
        rol: { nombre: 'BARBERO' },
      } as any);

      const resultado = await service.invitarPersonal(
        BARBERIA_A,
        dtoBarbero,
        ADMIN_A,
      );

      expect(resultado.roles).toEqual(['BARBERO']);
      expect(prisma.usuarioRol.create).toHaveBeenCalledTimes(1);
    });

    it('VERDE: con `conservarRolAdministrador` se AÑADE el vínculo BARBERO y el de administrador sigue vivo', async () => {
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'rel-admin', estado: 'ACTIVO', rol: { nombre: 'ADMIN_BARBERIA' } },
      ] as any);
      vi.mocked(prisma.usuarioRol.create).mockResolvedValue({
        estado: 'ACTIVO',
        rol: { nombre: 'BARBERO' },
      } as any);

      const resultado = await service.invitarPersonal(
        BARBERIA_A,
        { ...dtoBarbero, conservarRolAdministrador: true },
        ADMIN_A,
      );

      expect(prisma.usuarioRol.update).not.toHaveBeenCalled();
      expect(prisma.usuarioRol.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            usuarioId: usuarioExistente.id,
            barberiaId: BARBERIA_A,
            rolId: 'rol-barbero',
            estado: 'ACTIVO',
          },
        }),
      );
      expect([...resultado.roles].sort()).toEqual(['ADMIN_BARBERIA', 'BARBERO']);
      expect(resultado.reutilizado).toBe(true);
    });

    it('ROJO: un segundo ADMIN_BARBERIA en la sede ocupada → 409 SEDE_YA_TIENE_ADMIN con adminActual', async () => {
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([] as any);
      vi.mocked(prisma.usuarioRol.findFirst).mockResolvedValue({
        id: 'rel-otro-admin',
        usuario: otroAdmin,
      } as any);
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-admin-sede',
        nombre: 'ADMIN_BARBERIA',
      } as any);

      let capturado: any;
      try {
        await service.invitarPersonal(
          BARBERIA_A,
          { ...dtoBarbero, rolNombre: 'ADMIN_BARBERIA' },
          ADMIN_A,
        );
      } catch (error) {
        capturado = error;
      }

      expect(capturado?.getStatus()).toBe(409);
      expect(capturado?.getResponse()).toEqual({
        statusCode: 409,
        codigo: 'SEDE_YA_TIENE_ADMIN',
        mensaje: 'La sede ya tiene un administrador activo.',
        adminActual: otroAdmin,
      });
      expect(prisma.usuarioRol.create).not.toHaveBeenCalled();
      expect(prisma.usuarioRol.update).not.toHaveBeenCalled();
    });

    // F6 · cuando el rechazo viene del trigger (P2002) y no de la regla de
    // dominio, el cliente debe recibir EL MISMO contrato: 409 codificado.
    it('F6: un P2002 del trigger se traduce a 409 SEDE_YA_TIENE_ADMIN con adminActual', async () => {
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([] as any);
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-admin-sede',
        nombre: 'ADMIN_BARBERIA',
      } as any);

      // La transacción se rechaza antes de ejecutar su callback, así que la única
      // lectura que corre es la que hace `asegurarSedeSinAdmin` fuera de ella: el
      // ganador de la carrera ya está confirmado y es quien responde el 409.
      vi.mocked(prisma.usuarioRol.findFirst).mockResolvedValue({
        id: 'rel-ganador',
        usuario: otroAdmin,
      } as any);

      const errorTrigger = Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
        meta: { target: 'uk_admin_barberia_unico_por_sede' },
      });
      vi.mocked(prisma.$transaction).mockRejectedValueOnce(errorTrigger);

      let capturado: any;
      try {
        await service.invitarPersonal(
          BARBERIA_A,
          { ...dtoBarbero, rolNombre: 'ADMIN_BARBERIA' },
          ADMIN_A,
        );
      } catch (error) {
        capturado = error;
      }

      expect(capturado?.getStatus()).toBe(409);
      expect(capturado?.getResponse()).toMatchObject({
        codigo: 'SEDE_YA_TIENE_ADMIN',
        adminActual: otroAdmin,
      });
    });

    // F4 · el dueño de la sede solo cuenta si SU CUENTA está activa: suspender a
    // un dueño no puede dejar la sede sin nadie que pueda recibirla.
    it('F4: la comprobación de sede ocupada filtra por cuenta ACTIVA', async () => {
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([] as any);
      vi.mocked(prisma.usuarioRol.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-admin-sede',
        nombre: 'ADMIN_BARBERIA',
      } as any);

      await service
        .invitarPersonal(BARBERIA_A, { ...dtoBarbero, rolNombre: 'ADMIN_BARBERIA' }, ADMIN_A)
        .catch(() => undefined);

      const consulta = vi
        .mocked(prisma.usuarioRol.findFirst)
        .mock.calls.map(([arg]: any[]) => arg)
        .find((arg: any) => arg?.where?.rol?.nombre === 'ADMIN_BARBERIA');

      expect(consulta).toMatchObject({
        where: { estado: 'ACTIVO', usuario: { estadoCuenta: 'ACTIVO' } },
      });
    });

    it('ROJO: invitar una cuenta NUEVA como ADMIN_BARBERIA a una sede ocupada → 409 (hallazgo E2E)', async () => {
      // Regresión de la Fase 3: la comprobación solo corría al reutilizar una
      // cuenta existente, así que un correo desconocido creaba el segundo dueño.
      vi.mocked(prisma.usuario.findFirst).mockResolvedValue(null);
      vi.mocked(prisma.usuarioRol.findFirst).mockResolvedValue({
        id: 'rel-otro-admin',
        usuario: otroAdmin,
      } as any);
      vi.mocked(prisma.rol.findUnique).mockResolvedValue({
        id: 'rol-admin-sede',
        nombre: 'ADMIN_BARBERIA',
      } as any);

      let capturado: any;
      try {
        await service.invitarPersonal(
          BARBERIA_A,
          { ...dtoBarbero, rolNombre: 'ADMIN_BARBERIA' },
          ADMIN_A,
        );
      } catch (error) {
        capturado = error;
      }

      expect(capturado?.getStatus()).toBe(409);
      expect(capturado?.getResponse()).toMatchObject({
        codigo: 'SEDE_YA_TIENE_ADMIN',
        adminActual: otroAdmin,
      });
      expect(prisma.usuario.create).not.toHaveBeenCalled();
      expect(prisma.usuarioRol.create).not.toHaveBeenCalled();
    });

    it('VERDE: re-invitar una cuenta dual (admin + barbero) como BARBERO no choca con «varias asignaciones»', async () => {
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'rel-admin', estado: 'ACTIVO', rol: { nombre: 'ADMIN_BARBERIA' } },
        { id: 'rel-barbero', estado: 'INACTIVO', rol: { nombre: 'BARBERO' } },
      ] as any);
      vi.mocked(prisma.usuarioRol.update).mockResolvedValue({
        estado: 'ACTIVO',
        rol: { nombre: 'BARBERO' },
      } as any);

      const resultado = await service.invitarPersonal(
        BARBERIA_A,
        { ...dtoBarbero, conservarRolAdministrador: true },
        ADMIN_A,
      );

      expect(prisma.usuarioRol.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'rel-barbero' },
          // El rol no cambia: solo se reactiva el vínculo de barbero.
          data: { estado: 'ACTIVO' },
        }),
      );
      expect(prisma.usuarioRol.create).not.toHaveBeenCalled();
      expect([...resultado.roles].sort()).toEqual(['ADMIN_BARBERIA', 'BARBERO']);
    });
  });

  describe('eliminar · conserva admin (rol global previo vs. sin él)', () => {
    const SEDE_ID = 'sede-qa';
    const ADMIN_GLOBAL_ID = 'admin-global';
    const PASSWORD = 'ClaveCorrecta123';
    const HASH = bcrypt.hashSync(PASSWORD, 10);

    beforeEach(() => {
      vi.mocked(prisma.barberia.findUnique).mockResolvedValue({
        id: SEDE_ID,
        nombre: 'Sede QA',
        estado: 'ACTIVO',
      } as any);
      vi.mocked(prisma.usuario.findUnique).mockResolvedValue({
        passwordHash: HASH,
      } as any);
      // Sin reservas/pagos/reportes/antecedentes asociados.
      vi.mocked(prisma.reserva.count).mockResolvedValue(0);
      vi.mocked(prisma.pago.count).mockResolvedValue(0);
      vi.mocked(prisma.reporte.count).mockResolvedValue(0);
      vi.mocked(prisma.antecedente.count).mockResolvedValue(0);
      vi.mocked(prisma.barberia.delete).mockResolvedValue({ id: SEDE_ID } as any);
      vi.mocked(prisma.usuarioRol.delete).mockResolvedValue({ id: 'vinculo-sede' } as any);
      vi.mocked(prisma.usuarioRol.update).mockResolvedValue({ id: 'vinculo-sede' } as any);
    });

    it('sin rol global previo: convierte el vínculo de sede a global', async () => {
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'vinculo-sede', usuarioId: ADMIN_GLOBAL_ID },
      ] as any);
      // No existe rol global previo.
      vi.mocked(prisma.usuarioRol.findFirst).mockResolvedValue(null);

      await service.eliminar(SEDE_ID, ADMIN_GLOBAL_ID, PASSWORD);

      expect(prisma.usuarioRol.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'vinculo-sede' },
          data: { barberiaId: null, estado: 'ACTIVO' },
        }),
      );
      expect(prisma.usuarioRol.delete).not.toHaveBeenCalled();
      expect(prisma.barberia.delete).toHaveBeenCalledWith({
        where: { id: SEDE_ID },
      });
    });

    it('con rol global previo: borra el vínculo de sede y conserva el global', async () => {
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'vinculo-sede', usuarioId: ADMIN_GLOBAL_ID },
      ] as any);
      // Ya existe un rol global ADMIN_BARBERIA para ese usuario.
      vi.mocked(prisma.usuarioRol.findFirst).mockResolvedValue({
        id: 'vinculo-global',
      } as any);

      await service.eliminar(SEDE_ID, ADMIN_GLOBAL_ID, PASSWORD);

      expect(prisma.usuarioRol.delete).toHaveBeenCalledWith({
        where: { id: 'vinculo-sede' },
      });
      expect(prisma.usuarioRol.update).not.toHaveBeenCalled();
      expect(prisma.barberia.delete).toHaveBeenCalledWith({
        where: { id: SEDE_ID },
      });
    });

    it('varios admins: cada uno se resuelve según su propio rol global', async () => {
      vi.mocked(prisma.usuarioRol.findMany).mockResolvedValue([
        { id: 'vinculo-1', usuarioId: 'admin-1' },
        { id: 'vinculo-2', usuarioId: 'admin-2' },
      ] as any);
      // admin-1 ya tiene global; admin-2 no.
      vi.mocked(prisma.usuarioRol.findFirst)
        .mockResolvedValueOnce({ id: 'global-1' } as any)
        .mockResolvedValueOnce(null);

      await service.eliminar(SEDE_ID, ADMIN_GLOBAL_ID, PASSWORD);

      expect(prisma.usuarioRol.delete).toHaveBeenCalledWith({
        where: { id: 'vinculo-1' },
      });
      expect(prisma.usuarioRol.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'vinculo-2' },
          data: { barberiaId: null, estado: 'ACTIVO' },
        }),
      );
    });
  });
});
