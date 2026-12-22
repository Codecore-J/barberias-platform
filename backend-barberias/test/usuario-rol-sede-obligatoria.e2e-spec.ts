import { Test, TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';

/**
 * Trigger `trg_usuario_rol_sede_obligatoria` · regresión del 22 dic 2026.
 *
 * Tras la migración `20261222120000_...`, un vínculo `ADMIN_BARBERIA` con
 * `barberia_id = NULL` (administrador global sin sede asignada) debe poder
 * nacer, mientras que un `BARBERO` (u otro rol de ámbito BARBERIA) con
 * `barberia_id = NULL` sigue siendo rechazado por la base.
 *
 * Escribe con Prisma directamente, sin pasar por el servicio, para comprobar
 * que la regla vive en PostgreSQL (última línea de defensa).
 */
describe('Trigger usuario_roles sede obligatoria (E2E)', () => {
  let app: any;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    for (const rol of [
      { nombre: 'ADMIN_BARBERIA', ambito: 'BARBERIA' },
      { nombre: 'BARBERO', ambito: 'BARBERIA' },
    ]) {
      await prisma.rol.upsert({
        where: { nombre: rol.nombre },
        update: { ambito: rol.ambito },
        create: rol,
      });
    }
  }, 180_000);

  afterAll(async () => {
    if (app) await app.close();
  });

  it('permite insertar un vínculo ADMIN_BARBERIA con barberia_id NULL', async () => {
    const correo = `trigger-admin-${Date.now()}@trigger-sede.test`;
    const usuario = await prisma.usuario.create({
      data: {
        nombreCompleto: 'Trigger Admin Global',
        correo,
        passwordHash: 'x',
        estadoCuenta: 'ACTIVO',
      },
    });

    const rol = await prisma.rol.findUniqueOrThrow({
      where: { nombre: 'ADMIN_BARBERIA' },
    });

    const vinculo = await prisma.usuarioRol.create({
      data: {
        usuarioId: usuario.id,
        rolId: rol.id,
        barberiaId: null,
        estado: 'ACTIVO',
      },
    });

    expect(vinculo.id).toBeTruthy();
    expect(vinculo.barberiaId).toBeNull();

    await prisma.usuarioRol.delete({ where: { id: vinculo.id } });
    await prisma.usuario.delete({ where: { id: usuario.id } });
  }, 60_000);

  it('rechaza un vínculo BARBERO con barberia_id NULL', async () => {
    const correo = `trigger-barbero-${Date.now()}@trigger-sede.test`;
    const usuario = await prisma.usuario.create({
      data: {
        nombreCompleto: 'Trigger Barbero',
        correo,
        passwordHash: 'x',
        estadoCuenta: 'ACTIVO',
      },
    });

    const rol = await prisma.rol.findUniqueOrThrow({
      where: { nombre: 'BARBERO' },
    });

    let error: unknown;
    try {
      await prisma.usuarioRol.create({
        data: {
          usuarioId: usuario.id,
          rolId: rol.id,
          barberiaId: null,
          estado: 'ACTIVO',
        },
      });
    } catch (capturado) {
      error = capturado;
    }

    expect(error).toBeDefined();
    expect((error as Error).message).toMatch(
      /barberia_id|sede obligatoria|chk_usuario_rol_sede/i,
    );

    await prisma.usuario.delete({ where: { id: usuario.id } });
  }, 60_000);
});
