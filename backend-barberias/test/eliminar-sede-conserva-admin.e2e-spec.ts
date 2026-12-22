import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';

const DOMINIO = 'eliminar-sede-conserva-admin.e2e.test';
const PREFIJO_SEDE = 'E2E-ESC-';

async function limpiar(prisma: PrismaService): Promise<void> {
  const usuarios = await prisma.usuario.findMany({
    where: { correo: { endsWith: `@${DOMINIO}` } },
    select: { id: true },
  });
  const usuarioIds = usuarios.map((u) => u.id);
  const sedes = await prisma.barberia.findMany({
    where: {
      OR: [
        { codigoAcceso: { startsWith: PREFIJO_SEDE } },
        ...(usuarioIds.length ? [{ responsableId: { in: usuarioIds } }] : []),
      ],
    },
    select: { id: true },
  });
  const sedeIds = sedes.map((s) => s.id);

  await prisma.auditoria.deleteMany({
    where: {
      OR: [
        ...(usuarioIds.length ? [{ usuarioId: { in: usuarioIds } }] : []),
        ...(sedeIds.length ? [{ barberiaId: { in: sedeIds } }] : []),
      ],
    },
  });
  if (usuarioIds.length) {
    await prisma.usuarioRol.deleteMany({ where: { usuarioId: { in: usuarioIds } } });
  }
  if (sedeIds.length) {
    await prisma.usuarioRol.deleteMany({ where: { barberiaId: { in: sedeIds } } });
    await prisma.barberia.deleteMany({ where: { id: { in: sedeIds } } });
  }
  if (usuarioIds.length) {
    await prisma.usuario.deleteMany({ where: { id: { in: usuarioIds } } });
  }
}

describe('Eliminar sede conserva al admin (E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwtService: JwtService;

  const api = '/api/v1';
  const sufijo = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const digitos = String(Date.now()).slice(-7);

  const correos = {
    global: `global.esc-${sufijo}@${DOMINIO}`,
    admin: `admin.esc-${sufijo}@${DOMINIO}`,
  };
  const password = 'Password1!';

  const telefono = (p: number) => `809${digitos.slice(0, 6)}${p}`;

  let tokenGlobal = '';
  let tokenAdmin = '';
  let adminId = '';
  let sedeId = '';
  let sedeNombre = '';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: async () => ({
          totalHits: 0,
          timeToExpire: 0,
          isBlocked: false,
          timeToBlockExpire: 0,
        }),
      })
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    await app.init();
    prisma = app.get(PrismaService);
    jwtService = app.get(JwtService);

    await limpiar(prisma);

    const rolAdministrador = await prisma.rol.upsert({
      where: { nombre: 'ADMINISTRADOR' },
      update: {},
      create: { nombre: 'ADMINISTRADOR', ambito: 'GLOBAL' },
    });
    for (const rol of [
      { nombre: 'ADMIN_BARBERIA', ambito: 'BARBERIA' },
      { nombre: 'BARBERO', ambito: 'BARBERIA' },
      { nombre: 'CLIENTE', ambito: 'GLOBAL' },
    ]) {
      await prisma.rol.upsert({ where: { nombre: rol.nombre }, update: {}, create: rol });
    }

    // Admin global
    const regGlobal = await request(app.getHttpServer())
      .post(`${api}/auth/register`)
      .send({
        nombreCompleto: 'Global ESC',
        correo: correos.global,
        telefono: telefono(0),
        password,
      });
    expect([200, 201]).toContain(regGlobal.status);

    const global = await prisma.usuario.findUniqueOrThrow({
      where: { correo: correos.global },
      select: { id: true },
    });
    await prisma.usuarioRol.create({
      data: { usuarioId: global.id, rolId: rolAdministrador.id, barberiaId: null },
    });

    const loginGlobal = await request(app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ correo: correos.global, password });
    expect(loginGlobal.status).toBe(200);
    tokenGlobal = loginGlobal.body.accessToken;

    // Sede + admin_barberia via plataforma
    sedeNombre = `Sede ESC-${sufijo}`;
    const altaSede = await prisma.barberia.create({
      data: {
        nombre: sedeNombre,
        telefono: `849${digitos}`,
        ubicacion: 'Sede ESC E2E',
        estado: 'ACTIVO',
        codigoAcceso: `${PREFIJO_SEDE}${sufijo}`,
        enlaceUnico: `https://esc-${sufijo}.test`,
        responsableId: global.id,
      },
      select: { id: true },
    });
    sedeId = altaSede.id;

    const altaAdmin = await request(app.getHttpServer())
      .post(`${api}/plataforma/usuarios`)
      .set({ Authorization: `Bearer ${tokenGlobal}` })
      .send({
        nombreCompleto: 'Admin ESC',
        correo: correos.admin,
        telefono: telefono(1),
        password,
        rolNombre: 'ADMIN_BARBERIA',
        barberiaId: sedeId,
      });
    expect(altaAdmin.status, JSON.stringify(altaAdmin.body)).toBe(201);
    adminId = altaAdmin.body.id;

    const loginAdmin = await request(app.getHttpServer())
      .post(`${api}/auth/login`)
      .send({ correo: correos.admin, password });
    expect(loginAdmin.status).toBe(200);
    tokenAdmin = loginAdmin.body.accessToken;
  }, 240_000);

  afterAll(async () => {
    if (prisma) await limpiar(prisma);
    if (app) await app.close();
  });

  it('borrar la sede deja al admin con ADMIN_BARBERIA global (barberia_id null, ACTIVO)', async () => {
    const res = await request(app.getHttpServer())
      .delete(`${api}/shops/${sedeId}`)
      .set({ Authorization: `Bearer ${tokenGlobal}` })
      .send({ confirmacion: sedeNombre });
    expect(res.status, JSON.stringify(res.body)).toBe(204);

    const vinculo = await prisma.usuarioRol.findFirst({
      where: { usuarioId: adminId, rol: { nombre: 'ADMIN_BARBERIA' } },
      select: { barberiaId: true, estado: true },
    });
    expect(vinculo).not.toBeNull();
    expect(vinculo?.barberiaId).toBeNull();
    expect(vinculo?.estado).toBe('ACTIVO');
  }, 60_000);

  it('el admin sin sede puede crear otra sede (primer acceso)', async () => {
    const res = await request(app.getHttpServer())
      .post(`${api}/shops`)
      .set({ Authorization: `Bearer ${tokenAdmin}` })
      .send({
        nombre: `Sede Nueva ESC-${sufijo}`,
        telefono: `849${digitos}`,
        ubicacion: 'Sede nueva',
        latitud: 18.4861,
        longitud: -69.9312,
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);

    const vinculo = await prisma.usuarioRol.findFirst({
      where: { usuarioId: adminId, rol: { nombre: 'ADMIN_BARBERIA' } },
      select: { barberiaId: true },
    });
    expect(vinculo?.barberiaId).toBe(res.body.id);
  }, 60_000);
});
