import { Test, TestingModule } from '@nestjs/testing';
import { UsuariosPlataformaService } from './usuarios-plataforma.service.js';
import { PrismaService } from '../../shared/prisma/prisma.service.js';
import { AuditoriaService } from '../../auditoria/application/auditoria.service.js';
import { TiempoService } from '../../shared/time/tiempo.service.js';
import type { UsuarioAutenticado } from '../domain/jwt.interface.js';
import type { CrearUsuarioPlataformaDto } from './dto/crear-usuario-plataforma.dto.js';

/**
 * E4-03/5 · D09/D24 · suspensión y reactivación de la CUENTA global.
 *
 * Lo que se fija aquí: el motivo es obligatorio (422), suspender sube
 * `token_version` (sesiones cerradas) y reactivar NO lo baja (los tokens viejos
 * siguen inválidos), y todo queda auditado con el valor anterior y el nuevo.
 */
describe('UsuariosPlataformaService (E4-03/5 · D09/D24)', () => {
  const global: UsuarioAutenticado = {
    id: 'uuid-global',
    correo: 'global@plataforma.test',
    roles: ['ADMINISTRADOR'],
    rolesDetallados: [{ nombre: 'ADMINISTRADOR', barberiaId: null, ambito: 'GLOBAL' }],
  };

  const mockPrisma = {
    usuario: {
      findUnique: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
    },
    usuarioRol: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      count: vi.fn(),
      groupBy: vi.fn(),
    },
    rol: { findUnique: vi.fn(), findMany: vi.fn() },
    barberia: { findUnique: vi.fn() },
    auditoria: { findMany: vi.fn() },
    // F8 / T-81 · el listado usa el `$transaction` de ARRAY (página + total +
    // KPI en una sola foto); el resto del servicio usa el de callback.
    $transaction: vi.fn(async (entrada: unknown) => {
      if (typeof entrada === 'function') {
        return (entrada as (tx: unknown) => Promise<unknown>)(mockPrisma);
      }
      return Promise.all(entrada as Promise<unknown>[]);
    }),
  };

  const adminSede = { id: 'rol-admin-sede', nombre: 'ADMIN_BARBERIA', ambito: 'BARBERIA' };
  const rolCliente = { id: 'rol-cliente', nombre: 'CLIENTE', ambito: 'GLOBAL' };
  const rolBarbero = { id: 'rol-barbero', nombre: 'BARBERO', ambito: 'BARBERIA' };

  const mockAuditoria = { registrarEvento: vi.fn() };

  let service: UsuariosPlataformaService;

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsuariosPlataformaService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: AuditoriaService, useValue: mockAuditoria },
        // F7 / T-72: el servicio recibe el reloj por DI; el módulo de prueba debe
        // aportarlo igual que el módulo real, o Nest no resuelve el index [2].
        {
          provide: TiempoService,
          useValue: {
            ahora: () => new Date(),
            fechaLocal: (fecha: Date) => fecha.toISOString().slice(0, 10),
          },
        },
      ],
    }).compile();

    service = module.get<UsuariosPlataformaService>(UsuariosPlataformaService);
    mockAuditoria.registrarEvento.mockResolvedValue({ id: 'uuid-auditoria' });
  });

  const cuenta = (extra: Record<string, unknown> = {}) => ({
    id: 'uuid-objetivo',
    correo: 'objetivo@test.com',
    estadoCuenta: 'ACTIVO',
    tokenVersion: 0,
    ...extra,
  });

  it('ROJO: sin motivo → 422 MOTIVO_REQUERIDO y no se toca la cuenta', async () => {
    await expect(
      service.cambiarEstado('uuid-objetivo', global, { estadoCuenta: 'SUSPENDIDO' }),
    ).rejects.toMatchObject({ response: { codigo: 'MOTIVO_REQUERIDO', statusCode: 422 } });

    expect(mockPrisma.usuario.findUnique).not.toHaveBeenCalled();
    expect(mockPrisma.usuario.update).not.toHaveBeenCalled();
  });

  it('ROJO: un motivo en blanco tampoco vale (422)', async () => {
    await expect(
      service.cambiarEstado('uuid-objetivo', global, {
        estadoCuenta: 'SUSPENDIDO',
        motivo: '   ',
      }),
    ).rejects.toMatchObject({ response: { codigo: 'MOTIVO_REQUERIDO', statusCode: 422 } });
  });

  it('ROJO: cuenta inexistente → 404', async () => {
    mockPrisma.usuario.findUnique.mockResolvedValue(null);

    await expect(
      service.cambiarEstado('uuid-objetivo', global, {
        estadoCuenta: 'SUSPENDIDO',
        motivo: 'Abuso reiterado',
      }),
    ).rejects.toThrowError(/Usuario no encontrado/);
  });

  it('ROJO: suspender una cuenta ya suspendida → 409 ESTADO_INVALIDO', async () => {
    mockPrisma.usuario.findUnique.mockResolvedValue(cuenta({ estadoCuenta: 'SUSPENDIDO' }));

    await expect(
      service.cambiarEstado('uuid-objetivo', global, {
        estadoCuenta: 'SUSPENDIDO',
        motivo: 'Abuso reiterado',
      }),
    ).rejects.toMatchObject({ response: { codigo: 'ESTADO_INVALIDO', statusCode: 409 } });

    expect(mockPrisma.usuario.update).not.toHaveBeenCalled();
  });

  it('VERDE: suspender sube token_version (cierra sesiones) y audita anterior/nuevo', async () => {
    mockPrisma.usuario.findUnique.mockResolvedValue(cuenta());
    mockPrisma.usuario.update.mockResolvedValue({ id: 'uuid-objetivo' });

    const resultado = await service.cambiarEstado('uuid-objetivo', global, {
      estadoCuenta: 'SUSPENDIDO',
      motivo: 'Uso indebido del catálogo',
    });

    expect(mockPrisma.usuario.update).toHaveBeenCalledWith({
      where: { id: 'uuid-objetivo' },
      data: { estadoCuenta: 'SUSPENDIDO', tokenVersion: 1 },
    });
    expect(resultado).toEqual({
      id: 'uuid-objetivo',
      estadoCuenta: 'SUSPENDIDO',
      tokenVersion: 1,
      sesionesCerradas: true,
    });

    expect(mockAuditoria.registrarEvento).toHaveBeenCalledTimes(1);
    const [evento, tx] = mockAuditoria.registrarEvento.mock.calls[0];
    expect(evento).toMatchObject({
      usuarioId: 'uuid-global',
      accion: 'CUENTA_SUSPENDIDA',
      entidad: 'usuarios',
      entidadId: 'uuid-objetivo',
      contexto: {
        motivo: 'Uso indebido del catálogo',
        anterior: { estadoCuenta: 'ACTIVO', tokenVersion: 0 },
        nuevo: { estadoCuenta: 'SUSPENDIDO', tokenVersion: 1 },
      },
    });
    // D28: el evento viaja dentro de la MISMA transacción que el cambio.
    expect(tx).toBeDefined();
  });

  it('VERDE: reactivar devuelve a ACTIVO sin tocar token_version (los viejos siguen fuera)', async () => {
    mockPrisma.usuario.findUnique.mockResolvedValue(
      cuenta({ estadoCuenta: 'SUSPENDIDO', tokenVersion: 1 }),
    );
    mockPrisma.usuario.update.mockResolvedValue({ id: 'uuid-objetivo' });

    const resultado = await service.cambiarEstado('uuid-objetivo', global, {
      estadoCuenta: 'ACTIVO',
      motivo: 'Se aclaró el malentendido',
    });

    expect(mockPrisma.usuario.update).toHaveBeenCalledWith({
      where: { id: 'uuid-objetivo' },
      data: { estadoCuenta: 'ACTIVO', tokenVersion: 1 },
    });
    expect(resultado).toMatchObject({
      estadoCuenta: 'ACTIVO',
      tokenVersion: 1,
      sesionesCerradas: false,
    });

    const [evento] = mockAuditoria.registrarEvento.mock.calls[0];
    expect(evento).toMatchObject({
      accion: 'CUENTA_REACTIVADA',
      contexto: {
        anterior: { estadoCuenta: 'SUSPENDIDO', tokenVersion: 1 },
        nuevo: { estadoCuenta: 'ACTIVO', tokenVersion: 1 },
      },
    });
  });

  describe('obtenerTodosLosUsuarios (F8 / T-81 · paginación)', () => {
    const fila = (extra: Record<string, unknown> = {}) => ({
      id: 'uuid-1',
      nombreCompleto: 'Ana Pérez',
      correo: 'ana@test.com',
      telefono: '8090000000',
      estadoCuenta: 'ACTIVO',
      creadoAt: new Date('2026-10-02T10:00:00.000Z'),
      usuarioRoles: [{ rol: { nombre: 'ADMIN_BARBERIA' } }, { rol: { nombre: 'CLIENTE' } }],
      ...extra,
    });

    /**
     * El `$transaction` del listado: el `total` del conjunto filtrado y la
     * página. El KPI ya no viaja aquí —son agregados de toda la plataforma y los
     * pide la pantalla a su propia ruta, una vez por visita—.
     */
    function prepararListado(opciones: { total?: number; filas?: unknown[] } = {}) {
      mockPrisma.usuario.count.mockResolvedValueOnce(opciones.total ?? 1);
      mockPrisma.usuario.findMany.mockResolvedValue(opciones.filas ?? [fila()]);
    }

    it('VERDE: pagina en la base con skip/take y ordena con desempate estable', async () => {
      prepararListado();

      await service.obtenerTodosLosUsuarios({ page: 3, pageSize: 10 });

      expect(mockPrisma.usuario.findMany).toHaveBeenCalledWith({
        where: {},
        orderBy: [{ creadoAt: 'desc' }, { id: 'asc' }],
        skip: 20,
        take: 10,
        select: {
          id: true,
          nombreCompleto: true,
          correo: true,
          telefono: true,
          estadoCuenta: true,
          correoVerificado: true,
          telefonoVerificado: true,
          creadoAt: true,
          // Solo vínculos vigentes: `estado='INACTIVO'` es un rol revocado y
          // listarlo como si siguiera activo contradiría al JWT.
          usuarioRoles: {
            where: { estado: 'ACTIVO' },
            select: { rol: { select: { nombre: true } } },
          },
        },
      });
    });

    it('VERDE: el buscador y los filtros se resuelven en el where de la base', async () => {
      prepararListado();

      await service.obtenerTodosLosUsuarios({
        busqueda: '  Ana ',
        estado: 'SUSPENDIDO',
        rol: 'ADMIN_BARBERIA',
      });

      expect(mockPrisma.usuario.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              { estadoCuenta: 'SUSPENDIDO' },
              // Filtrar por rol solo puede encontrar vínculos VIGENTES.
              {
                usuarioRoles: {
                  some: { estado: 'ACTIVO', rol: { nombre: 'ADMIN_BARBERIA' } },
                },
              },
              {
                OR: [
                  { nombreCompleto: { contains: 'Ana', mode: 'insensitive' } },
                  { correo: { contains: 'Ana', mode: 'insensitive' } },
                  { cedula: { contains: 'Ana', mode: 'insensitive' } },
                  { telefono: { contains: 'Ana' } },
                ],
              },
            ],
          },
        }),
      );
    });

    it('VERDE: devuelve total del filtro y la página, sin el KPI', async () => {
      prepararListado({ total: 61 });

      const resultado = await service.obtenerTodosLosUsuarios({ page: 2, pageSize: 25 });

      expect(resultado).toMatchObject({ total: 61, pagina: 2, porPagina: 25 });
      expect(resultado.datos).toHaveLength(1);
      // El contrato es exactamente el del prompt: los KPI tienen su propia ruta.
      expect(Object.keys(resultado).sort()).toEqual(
        ['datos', 'pagina', 'porPagina', 'total'].sort(),
      );
    });

    it('VERDE: un cliente sin correo ni teléfono verificado se muestra como pendiente, no como activo', async () => {
      prepararListado({
        filas: [
          fila({
            correoVerificado: false,
            telefonoVerificado: false,
            usuarioRoles: [{ rol: { nombre: 'CLIENTE' } }],
          }),
        ],
      });

      const [usuario] = (await service.obtenerTodosLosUsuarios()).datos;

      expect(usuario.estadoCuenta).toBe('PENDIENTE_VERIFICACION');
    });

    it('VERDE: al verificar el correo o el teléfono, o ser personal, la cuenta aparece activa', async () => {
      prepararListado({
        filas: [
          fila({
            correoVerificado: true,
            telefonoVerificado: false,
            usuarioRoles: [{ rol: { nombre: 'CLIENTE' } }],
          }),
        ],
      });
      const [verificado] = (await service.obtenerTodosLosUsuarios()).datos;
      expect(verificado.estadoCuenta).toBe('ACTIVO');

      prepararListado({
        filas: [
          fila({
            correoVerificado: false,
            telefonoVerificado: true,
            usuarioRoles: [{ rol: { nombre: 'CLIENTE' } }],
          }),
        ],
      });
      const [verificadoPorTelefono] = (await service.obtenerTodosLosUsuarios()).datos;
      expect(verificadoPorTelefono.estadoCuenta).toBe('ACTIVO');

      prepararListado({
        filas: [
          fila({
            telefonoVerificado: false,
            usuarioRoles: [{ rol: { nombre: 'ADMIN_BARBERIA' } }],
          }),
        ],
      });
      const [personal] = (await service.obtenerTodosLosUsuarios()).datos;
      expect(personal.estadoCuenta).toBe('ACTIVO');
    });

    it('VERDE: el filtro PENDIENTE_VERIFICACION busca solo cuentas sin verificar', async () => {
      prepararListado();

      await service.obtenerTodosLosUsuarios({ estado: 'PENDIENTE_VERIFICACION' });

      expect(mockPrisma.usuario.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            estadoCuenta: 'ACTIVO',
            correoVerificado: false,
            telefonoVerificado: false,
            usuarioRoles: expect.objectContaining({ none: expect.any(Object) }),
          },
        }),
      );
    });

    it('VERDE: aplana usuario_roles a los nombres de rol, sin repetir', async () => {
      prepararListado({
        filas: [
          fila({
            usuarioRoles: [
              { rol: { nombre: 'ADMIN_BARBERIA' } },
              { rol: { nombre: 'ADMIN_BARBERIA' } },
              { rol: { nombre: 'CLIENTE' } },
            ],
          }),
        ],
      });

      const [usuario] = (await service.obtenerTodosLosUsuarios()).datos;

      expect(usuario.roles).toEqual(['ADMIN_BARBERIA', 'CLIENTE']);
    });

    it('VERDE: mapea creado_at a fechaRegistro y no cuela datos sensibles', async () => {
      prepararListado();

      const [usuario] = (await service.obtenerTodosLosUsuarios()).datos;

      expect(usuario).toEqual({
        id: 'uuid-1',
        nombreCompleto: 'Ana Pérez',
        correo: 'ana@test.com',
        telefono: '8090000000',
        estadoCuenta: 'ACTIVO',
        fechaRegistro: new Date('2026-10-02T10:00:00.000Z'),
        roles: ['ADMIN_BARBERIA', 'CLIENTE'],
      });
      expect(Object.keys(usuario).sort()).toEqual(
        [
          'id',
          'nombreCompleto',
          'correo',
          'telefono',
          'estadoCuenta',
          'fechaRegistro',
          'roles',
        ].sort(),
      );
    });
  });

  describe('obtenerResumenUsuarios (F8 / T-81 · KPI fuera del listado)', () => {
    /** Los cuatro promises del `$transaction` del resumen, en el orden del servicio. */
    function prepararResumen(
      opciones: { activos?: number; suspendidos?: number; vinculos?: unknown[] } = {},
    ) {
      mockPrisma.usuario.count
        .mockResolvedValueOnce(opciones.activos ?? 1)
        .mockResolvedValueOnce(opciones.suspendidos ?? 0);
      mockPrisma.usuarioRol.groupBy.mockResolvedValue(
        opciones.vinculos ?? [
          { rolId: 'rol-admin-sede', usuarioId: 'uuid-1', _count: { _all: 1 } },
          { rolId: 'rol-cliente', usuarioId: 'uuid-1', _count: { _all: 1 } },
        ],
      );
      mockPrisma.rol.findMany.mockResolvedValue([
        { id: 'rol-admin-sede', nombre: 'ADMIN_BARBERIA' },
        { id: 'rol-cliente', nombre: 'CLIENTE' },
        { id: 'rol-barbero', nombre: 'BARBERO' },
        { id: 'rol-admin', nombre: 'ADMINISTRADOR' },
      ]);
    }

    it('VERDE: cuenta activos, suspendidos y vínculos vigentes por rol', async () => {
      prepararResumen({ activos: 58, suspendidos: 3 });

      const resumen = await service.obtenerResumenUsuarios();

      expect(resumen).toEqual({
        total: 61,
        activos: 58,
        suspendidos: 3,
        porRol: { ADMINISTRADOR: 0, ADMIN_BARBERIA: 1, BARBERO: 0, CLIENTE: 1 },
      });
    });

    it('VERDE: mide la plataforma entera, sin filtros ni página', async () => {
      prepararResumen();

      await service.obtenerResumenUsuarios();

      expect(mockPrisma.usuario.count).toHaveBeenNthCalledWith(1, {
        where: expect.objectContaining({
          estadoCuenta: 'ACTIVO',
          OR: expect.any(Array),
        }),
      });
      expect(mockPrisma.usuario.count).toHaveBeenNthCalledWith(2, {
        where: { estadoCuenta: 'SUSPENDIDO' },
      });
    });

    it('VERDE: un rol revocado (vínculo INACTIVO) no suma', async () => {
      prepararResumen();

      await service.obtenerResumenUsuarios();

      expect(mockPrisma.usuarioRol.groupBy).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            estado: 'ACTIVO',
            usuario: expect.any(Object),
          }),
        }),
      );
    });

    it('VERDE: porRol cuenta cuentas distintas, no vínculos repetidos', async () => {
      prepararResumen({
        vinculos: [
          { rolId: 'rol-barbero', usuarioId: 'uuid-1', _count: { _all: 1 } },
          { rolId: 'rol-barbero', usuarioId: 'uuid-2', _count: { _all: 1 } },
        ],
      });

      const resumen = await service.obtenerResumenUsuarios();

      expect(resumen.porRol.BARBERO).toBe(2);
      expect(resumen.porRol.ADMIN_BARBERIA).toBe(0);
    });
  });

  describe('crearUsuario', () => {
    const dtoBase = {
      nombreCompleto: 'Ana Pérez',
      correo: 'ana@test.com',
      password: 'Secreta123',
      telefono: '8090000000',
      rolNombre: 'CLIENTE' as const,
    };

    const usuarioCreado = {
      id: 'uuid-nuevo',
      nombreCompleto: 'Ana Pérez',
      correo: 'ana@test.com',
      telefono: '8090000000',
      estadoCuenta: 'ACTIVO',
      creadoAt: new Date('2026-10-23T10:00:00.000Z'),
    };

    it('ROJO: correo ya registrado → 409 CORREO_YA_REGISTRADO y no crea nada', async () => {
      mockPrisma.usuario.findFirst.mockResolvedValue({
        correo: dtoBase.correo,
        telefono: '8091111111',
        cedula: null,
      });

      await expect(service.crearUsuario(dtoBase, global)).rejects.toMatchObject({
        response: { codigo: 'CORREO_YA_REGISTRADO', statusCode: 409 },
      });

      expect(mockPrisma.usuario.create).not.toHaveBeenCalled();
      expect(mockPrisma.usuarioRol.create).not.toHaveBeenCalled();
    });

    it('ROJO: cédula ya registrada → 409 CEDULA_YA_REGISTRADA', async () => {
      mockPrisma.usuario.findFirst.mockResolvedValue({
        correo: 'otra@test.com',
        telefono: '8091111111',
        cedula: '00112345678',
      });

      await expect(
        service.crearUsuario({ ...dtoBase, cedula: '00112345678' }, global),
      ).rejects.toMatchObject({
        response: { codigo: 'CEDULA_YA_REGISTRADA', statusCode: 409 },
      });
    });

    it('ROJO: teléfono ya registrado → 409 TELEFONO_YA_REGISTRADO', async () => {
      mockPrisma.usuario.findFirst.mockResolvedValue({
        correo: 'otra@test.com',
        telefono: dtoBase.telefono,
        cedula: null,
      });

      await expect(service.crearUsuario(dtoBase, global)).rejects.toMatchObject({
        response: { codigo: 'TELEFONO_YA_REGISTRADO', statusCode: 409 },
      });
    });

    it('ROJO: un rol de sede sin barbería → 422 BARBERIA_REQUERIDA', async () => {
      mockPrisma.usuario.findFirst.mockResolvedValue(null);
      mockPrisma.rol.findUnique.mockResolvedValue(rolBarbero);

      await expect(
        service.crearUsuario({ ...dtoBase, rolNombre: 'BARBERO' }, global),
      ).rejects.toMatchObject({
        response: { codigo: 'BARBERIA_REQUERIDA', statusCode: 422 },
      });

      expect(mockPrisma.usuario.create).not.toHaveBeenCalled();
    });

    it('ROJO: un rol GLOBAL con barbería → 422 BARBERIA_NO_APLICA', async () => {
      mockPrisma.usuario.findFirst.mockResolvedValue(null);
      mockPrisma.rol.findUnique.mockResolvedValue(rolCliente);

      await expect(
        service.crearUsuario({ ...dtoBase, barberiaId: 'uuid-barberia' }, global),
      ).rejects.toMatchObject({
        response: { codigo: 'BARBERIA_NO_APLICA', statusCode: 422 },
      });
    });

    it('ROJO: barbería inexistente → 404', async () => {
      mockPrisma.usuario.findFirst.mockResolvedValue(null);
      mockPrisma.rol.findUnique.mockResolvedValue(adminSede);
      mockPrisma.barberia.findUnique.mockResolvedValue(null);

      await expect(
        service.crearUsuario(
          { ...dtoBase, rolNombre: 'ADMIN_BARBERIA', barberiaId: 'uuid-barberia' },
          global,
        ),
      ).rejects.toThrowError(/Barbería no encontrada/);
    });

    it('VERDE: crea la cuenta ACTIVA, hashea, vincula el rol de sede y audita', async () => {
      mockPrisma.usuario.findFirst.mockResolvedValue(null);
      mockPrisma.rol.findUnique.mockResolvedValue(adminSede);
      mockPrisma.barberia.findUnique.mockResolvedValue({ id: 'uuid-barberia' });
      mockPrisma.usuario.create.mockResolvedValue(usuarioCreado);
      mockPrisma.usuarioRol.create.mockResolvedValue({ id: 'uuid-usuario-rol' });

      const resultado = await service.crearUsuario(
        { ...dtoBase, rolNombre: 'ADMIN_BARBERIA', barberiaId: 'uuid-barberia' },
        global,
      );

      const [argumento] = mockPrisma.usuario.create.mock.calls[0];
      expect(argumento.data).toMatchObject({
        nombreCompleto: 'Ana Pérez',
        correo: 'ana@test.com',
        telefono: '8090000000',
        cedula: null,
        estadoCuenta: 'ACTIVO',
      });
      // Mismo algoritmo y coste que /auth/register: bcrypt, 10 rondas.
      expect(argumento.data.passwordHash).toMatch(/^\$2[aby]\$10\$/);
      expect(argumento.data.passwordHash).not.toBe('Secreta123');

      expect(mockPrisma.usuarioRol.create).toHaveBeenCalledWith({
        data: { usuarioId: 'uuid-nuevo', rolId: 'rol-admin-sede', barberiaId: 'uuid-barberia' },
      });

      const [evento, tx] = mockAuditoria.registrarEvento.mock.calls[0];
      expect(evento).toMatchObject({
        usuarioId: 'uuid-global',
        accion: 'USUARIO_CREADO',
        entidad: 'usuarios',
        entidadId: 'uuid-nuevo',
        contexto: { rol: 'ADMIN_BARBERIA', barberiaId: 'uuid-barberia' },
      });
      // D28: el rastro viaja en la MISMA transacción que el alta.
      expect(tx).toBeDefined();

      expect(resultado).toEqual({
        id: 'uuid-nuevo',
        nombreCompleto: 'Ana Pérez',
        correo: 'ana@test.com',
        telefono: '8090000000',
        estadoCuenta: 'ACTIVO',
        fechaRegistro: usuarioCreado.creadoAt,
        roles: ['ADMIN_BARBERIA'],
      });
      expect(resultado).not.toHaveProperty('passwordHash');
    });

    it('VERDE: un CLIENTE se crea sin barbería (rol GLOBAL)', async () => {
      mockPrisma.usuario.findFirst.mockResolvedValue(null);
      mockPrisma.rol.findUnique.mockResolvedValue(rolCliente);
      mockPrisma.usuario.create.mockResolvedValue(usuarioCreado);
      mockPrisma.usuarioRol.create.mockResolvedValue({ id: 'uuid-usuario-rol' });

      await service.crearUsuario(dtoBase, global);

      expect(mockPrisma.usuarioRol.create).toHaveBeenCalledWith({
        data: { usuarioId: 'uuid-nuevo', rolId: 'rol-cliente', barberiaId: null },
      });
      const [evento] = mockAuditoria.registrarEvento.mock.calls[0];
      expect(evento.contexto).toMatchObject({ rol: 'CLIENTE', barberiaId: null });
    });

    it('VERDE: ADMIN_BARBERIA sin barberiaId se crea con barberia_id null y no comprueba sede', async () => {
      mockPrisma.usuario.findFirst.mockResolvedValue(null);
      mockPrisma.rol.findUnique.mockResolvedValue(adminSede);
      mockPrisma.usuario.create.mockResolvedValue(usuarioCreado);
      mockPrisma.usuarioRol.create.mockResolvedValue({ id: 'uuid-usuario-rol' });

      const resultado = await service.crearUsuario(
        { ...dtoBase, rolNombre: 'ADMIN_BARBERIA' },
        global,
      );

      // Sin sede no aplica la regla de un solo admin por sede.
      expect(mockPrisma.usuarioRol.findFirst).not.toHaveBeenCalled();
      expect(mockPrisma.barberia.findUnique).not.toHaveBeenCalled();
      expect(mockPrisma.usuarioRol.create).toHaveBeenCalledWith({
        data: { usuarioId: 'uuid-nuevo', rolId: 'rol-admin-sede', barberiaId: null },
      });
      expect(resultado.roles).toEqual(['ADMIN_BARBERIA']);
    });

    it('VERDE: ADMIN_BARBERIA con tambienBarbero sin sede guarda la intención y no crea BARBERO', async () => {
      mockPrisma.usuario.findFirst.mockResolvedValue(null);
      mockPrisma.rol.findUnique.mockResolvedValue(adminSede);
      mockPrisma.usuario.create.mockResolvedValue(usuarioCreado);
      mockPrisma.usuarioRol.create.mockResolvedValue({ id: 'uuid-usuario-rol' });

      const resultado = await service.crearUsuario(
        { ...dtoBase, rolNombre: 'ADMIN_BARBERIA', tambienBarbero: true },
        global,
      );

      const [argumento] = mockPrisma.usuario.create.mock.calls[0];
      expect(argumento.data).toMatchObject({ tambienAtiendeComoBarbero: true });
      expect(mockPrisma.usuarioRol.create).toHaveBeenCalledTimes(1);
      expect(mockPrisma.usuarioRol.create).toHaveBeenCalledWith({
        data: { usuarioId: 'uuid-nuevo', rolId: 'rol-admin-sede', barberiaId: null },
      });
      expect(resultado.roles).toEqual(['ADMIN_BARBERIA']);
    });

    it('ROJO: la carrera con otro alta (P2002) también sale como 409', async () => {
      mockPrisma.usuario.findFirst.mockResolvedValue(null);
      mockPrisma.rol.findUnique.mockResolvedValue(rolCliente);
      mockPrisma.usuario.create.mockRejectedValue({
        code: 'P2002',
        meta: { target: ['correo'] },
      });

      await expect(service.crearUsuario(dtoBase, global)).rejects.toMatchObject({
        response: { codigo: 'CORREO_YA_REGISTRADO', statusCode: 409 },
      });
    });
  });

  describe('obtenerAuditoriaUsuario', () => {
    it('ROJO: cuenta inexistente → 404', async () => {
      mockPrisma.usuario.findUnique.mockResolvedValue(null);

      await expect(service.obtenerAuditoriaUsuario('uuid-fantasma')).rejects.toThrowError(
        /Usuario no encontrado/,
      );
      expect(mockPrisma.auditoria.findMany).not.toHaveBeenCalled();
    });

    it('VERDE: lee el historial de la cuenta en DESC y extrae motivo y actor', async () => {
      mockPrisma.usuario.findUnique.mockResolvedValue({ id: 'uuid-objetivo' });
      mockPrisma.auditoria.findMany.mockResolvedValue([
        {
          id: 'aud-2',
          accion: 'CUENTA_SUSPENDIDA',
          entidad: 'usuarios',
          entidadId: 'uuid-objetivo',
          barberiaId: null,
          contexto: {
            motivo: 'Abuso reiterado',
            anterior: { estadoCuenta: 'ACTIVO', tokenVersion: 0 },
            nuevo: { estadoCuenta: 'SUSPENDIDO', tokenVersion: 1 },
            sesionesCerradas: true,
          },
          creadoAt: new Date('2026-10-20T10:00:00.000Z'),
          usuario: {
            id: 'uuid-global',
            nombreCompleto: 'Global',
            correo: 'global@plataforma.test',
          },
        },
        {
          id: 'aud-1',
          accion: 'USUARIO_CREADO',
          entidad: 'usuarios',
          entidadId: 'uuid-objetivo',
          barberiaId: null,
          contexto: { rol: 'CLIENTE' },
          creadoAt: new Date('2026-10-01T10:00:00.000Z'),
          usuario: null,
        },
      ]);

      const eventos = await service.obtenerAuditoriaUsuario('uuid-objetivo');

      expect(mockPrisma.auditoria.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            entidadId: 'uuid-objetivo',
            entidad: { in: ['usuarios', 'Usuario'] },
          },
          orderBy: { creadoAt: 'desc' },
        }),
      );

      expect(eventos[0]).toMatchObject({
        accion: 'CUENTA_SUSPENDIDA',
        motivo: 'Abuso reiterado',
        actor: { correo: 'global@plataforma.test' },
      });
      expect(eventos[0].contexto).toMatchObject({ sesionesCerradas: true });

      // Un evento sin motivo ni actor no inventa datos.
      expect(eventos[1].motivo).toBeNull();
      expect(eventos[1].actor).toBeNull();
    });
  });

  /**
   * I-05 · el panel de plataforma gestiona el ÚNICO rol global que existe.
   * Lo que se fija: no hay autoascenso ni autobloqueo, la plataforma no puede
   * quedarse sin administradores y retirar el rol cierra las sesiones abiertas.
   */
  describe('cambiarAdministrador · I-05', () => {
    it('concede ADMINISTRADOR y lo audita', async () => {
      mockPrisma.usuario.findUnique.mockResolvedValue(cuenta());
      mockPrisma.rol.findUnique.mockResolvedValue({ id: 'rol-global' });
      mockPrisma.usuarioRol.findFirst.mockResolvedValue(null);
      mockPrisma.usuarioRol.create.mockResolvedValue({ id: 'vinculo-nuevo' });

      const resultado = await service.cambiarAdministrador('uuid-objetivo', global, {
        habilitado: true,
      });

      expect(resultado).toEqual({ id: 'uuid-objetivo', esAdministrador: true });
      expect(mockPrisma.usuarioRol.create).toHaveBeenCalledWith({
        data: { usuarioId: 'uuid-objetivo', rolId: 'rol-global', barberiaId: null },
      });
      // Conceder no cierra sesiones: el rol entra en el siguiente login.
      expect(mockPrisma.usuario.update).not.toHaveBeenCalled();
      expect(mockAuditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({ accion: 'ADMINISTRADOR_PLATAFORMA_ASIGNADO' }),
        mockPrisma,
      );
    });

    it('no permite quitarse a sí mismo el rol de plataforma (422 ADMIN_PROPIO_ROL)', async () => {
      await expect(
        service.cambiarAdministrador('uuid-global', global, { habilitado: false }),
      ).rejects.toMatchObject({ response: { codigo: 'ADMIN_PROPIO_ROL', statusCode: 422 } });

      expect(mockPrisma.usuarioRol.delete).not.toHaveBeenCalled();
    });

    it('rechaza retirar el último administrador (422 ULTIMO_ADMINISTRADOR)', async () => {
      mockPrisma.usuario.findUnique.mockResolvedValue(cuenta());
      mockPrisma.rol.findUnique.mockResolvedValue({ id: 'rol-global' });
      mockPrisma.usuarioRol.findFirst.mockResolvedValue({
        id: 'vinculo-admin',
        estado: 'ACTIVO',
      });
      mockPrisma.usuarioRol.count.mockResolvedValue(1);

      await expect(
        service.cambiarAdministrador('uuid-objetivo', global, { habilitado: false }),
      ).rejects.toMatchObject({
        response: { codigo: 'ULTIMO_ADMINISTRADOR', statusCode: 422 },
      });

      expect(mockPrisma.usuarioRol.delete).not.toHaveBeenCalled();
    });

    it('retirar el rol cierra las sesiones del afectado (tokenVersion + 1)', async () => {
      mockPrisma.usuario.findUnique.mockResolvedValue(cuenta());
      mockPrisma.rol.findUnique.mockResolvedValue({ id: 'rol-global' });
      mockPrisma.usuarioRol.findFirst.mockResolvedValue({
        id: 'vinculo-admin',
        estado: 'ACTIVO',
      });
      mockPrisma.usuarioRol.count.mockResolvedValue(2);

      await service.cambiarAdministrador('uuid-objetivo', global, {
        habilitado: false,
        motivo: 'Cambio de equipo',
      });

      // Sin `@Delete` en este backend: revocar es apagar el vínculo.
      expect(mockPrisma.usuarioRol.update).toHaveBeenCalledWith({
        where: { id: 'vinculo-admin' },
        data: { estado: 'INACTIVO' },
      });
      expect(mockPrisma.usuario.update).toHaveBeenCalledWith({
        where: { id: 'uuid-objetivo' },
        data: { tokenVersion: { increment: 1 } },
      });
      expect(mockAuditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({
          accion: 'ADMINISTRADOR_PLATAFORMA_REVOCADO',
          contexto: expect.objectContaining({ motivo: 'Cambio de equipo', sesionesCerradas: true }),
        }),
        mockPrisma,
      );
    });

    it('obtenerRolesDeUsuario devuelve la sede de cada vínculo', async () => {
      mockPrisma.usuario.findUnique.mockResolvedValue(cuenta());
      mockPrisma.usuarioRol.findMany.mockResolvedValue([
        {
          id: 'v1',
          estado: 'ACTIVO',
          rol: { nombre: 'ADMIN_BARBERIA', ambito: 'BARBERIA' },
          barberia: { id: 'sede-1', nombre: 'Sede Centro' },
        },
        {
          id: 'v2',
          estado: 'ACTIVO',
          rol: { nombre: 'CLIENTE', ambito: 'GLOBAL' },
          barberia: null,
        },
      ]);

      const roles = await service.obtenerRolesDeUsuario('uuid-objetivo');

      expect(roles).toHaveLength(2);
      expect(roles.find((r) => r.id === 'v1')).toMatchObject({
        rolNombre: 'ADMIN_BARBERIA',
        barberiaId: 'sede-1',
        barberiaNombre: 'Sede Centro',
      });
      expect(roles.find((r) => r.id === 'v2')).toMatchObject({
        rolNombre: 'CLIENTE',
        barberiaId: null,
      });
    });
  });

  /**
   * Fase 1 · un solo `ADMIN_BARBERIA` ACTIVO por sede.
   *
   * La comprobación vive DENTRO de la transacción del alta: si se hace fuera,
   * dos administradores de plataforma creando dueños a la vez en la misma sede
   * pasan los dos. El 409 devuelve `adminActual` para que la interfaz pueda
   * ofrecer «reemplazar» en lugar de dejar al operador adivinando el correo.
   */
  describe('crearUsuario · un solo ADMIN_BARBERIA activo por sede', () => {
    const dtoAdmin: CrearUsuarioPlataformaDto = {
      nombreCompleto: 'Segundo Dueño',
      correo: 'segundo.dueno@test.com',
      telefono: '8095550202',
      password: 'Password123',
      rolNombre: 'ADMIN_BARBERIA',
      barberiaId: 'sede-1',
    };

    const adminActual = {
      id: 'usuario-admin-actual',
      correo: 'dueno.actual@test.com',
      nombreCompleto: 'Dueño Actual',
    };

    beforeEach(() => {
      // Alta limpia: no hay colisión de correo/teléfono/cédula…
      mockPrisma.usuario.findFirst.mockResolvedValue(null);
      // …el rol es de sede…
      mockPrisma.rol.findUnique.mockResolvedValue(adminSede);
      // …y la sede existe.
      mockPrisma.barberia.findUnique.mockResolvedValue({ id: 'sede-1' });
    });

    it('ROJO: la sede ya tiene un administrador activo → 409 SEDE_YA_TIENE_ADMIN con adminActual', async () => {
      mockPrisma.usuarioRol.findFirst.mockResolvedValue({ usuario: adminActual });

      let capturado: any;
      try {
        await service.crearUsuario(dtoAdmin, global);
      } catch (error: any) {
        capturado = error;
      }

      expect(capturado?.getStatus()).toBe(409);
      expect(capturado?.getResponse()).toEqual({
        statusCode: 409,
        codigo: 'SEDE_YA_TIENE_ADMIN',
        mensaje: 'La sede ya tiene un administrador activo.',
        adminActual,
      });
      // El alta se corta ANTES de escribir la cuenta: no queda un huérfano.
      expect(mockPrisma.usuario.create).not.toHaveBeenCalled();
      expect(mockPrisma.usuarioRol.create).not.toHaveBeenCalled();
      expect(mockAuditoria.registrarEvento).not.toHaveBeenCalled();
    });

    it('la comprobación busca SOLO vínculos ACTIVOS de ADMIN_BARBERIA en esa sede', async () => {
      mockPrisma.usuarioRol.findFirst.mockResolvedValue({ usuario: adminActual });

      await expect(service.crearUsuario(dtoAdmin, global)).rejects.toMatchObject({
        response: { codigo: 'SEDE_YA_TIENE_ADMIN' },
      });

      expect(mockPrisma.usuarioRol.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            barberiaId: 'sede-1',
            estado: 'ACTIVO',
            rol: { nombre: 'ADMIN_BARBERIA' },
          }),
        }),
      );
    });

    it('VERDE: la sede libre acepta al administrador y lo deja auditado', async () => {
      mockPrisma.usuarioRol.findFirst.mockResolvedValue(null);
      mockPrisma.usuario.create.mockResolvedValue({
        id: 'usuario-nuevo',
        nombreCompleto: dtoAdmin.nombreCompleto,
        correo: dtoAdmin.correo,
        telefono: dtoAdmin.telefono,
        estadoCuenta: 'ACTIVO',
        creadoAt: new Date('2026-11-15T12:00:00.000Z'),
      });
      mockPrisma.usuarioRol.create.mockResolvedValue({ id: 'vinculo-nuevo' });

      const creado = await service.crearUsuario(dtoAdmin, global);

      expect(creado).toMatchObject({
        id: 'usuario-nuevo',
        correo: 'segundo.dueno@test.com',
        roles: ['ADMIN_BARBERIA'],
      });
      expect(mockPrisma.usuarioRol.create).toHaveBeenCalledWith({
        data: {
          usuarioId: 'usuario-nuevo',
          rolId: adminSede.id,
          barberiaId: 'sede-1',
        },
      });
      expect(mockAuditoria.registrarEvento).toHaveBeenCalledWith(
        expect.objectContaining({ accion: 'USUARIO_CREADO' }),
        mockPrisma,
      );
    });

    it('un rol de sede que NO es administrador no consulta la cardinalidad de la sede', async () => {
      mockPrisma.rol.findUnique.mockResolvedValue(rolBarbero);
      mockPrisma.usuario.create.mockResolvedValue({
        id: 'usuario-barbero',
        nombreCompleto: 'Barbero Nuevo',
        correo: 'barbero.nuevo@test.com',
        telefono: '8095550203',
        estadoCuenta: 'ACTIVO',
        creadoAt: new Date('2026-11-15T12:00:00.000Z'),
      });
      mockPrisma.usuarioRol.create.mockResolvedValue({ id: 'vinculo-barbero' });

      // Literal explícito en vez de esparcir `dtoAdmin`: esparcir una instancia
      // pierde el prototipo del DTO (regla `no-misused-spread`).
      await service.crearUsuario(
        {
          nombreCompleto: dtoAdmin.nombreCompleto,
          correo: 'barbero.nuevo@test.com',
          telefono: dtoAdmin.telefono,
          password: dtoAdmin.password,
          rolNombre: 'BARBERO',
          barberiaId: dtoAdmin.barberiaId,
        },
        global,
      );

      expect(mockPrisma.usuarioRol.findFirst).not.toHaveBeenCalled();
    });
  });
});
