import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../src/shared/prisma/prisma.service.js';
import { TiempoService } from '../src/shared/time/tiempo.service.js';
import { AuditoriaService } from '../src/auditoria/application/auditoria.service.js';
import { SolicitudAntecedenteService } from '../src/antecedente/application/solicitud-antecedente.service.js';

/**
 * T-54 · visibilidad de antecedentes (C-5) en el flujo de solicitudes.
 *
 * Las cuatro rutas `records` se eliminaron en F5. La garantía se conserva en el
 * flujo nuevo: el BARBERO solo ve sus propias solicitudes y los clientes de su
 * agenda; el ADMIN_BARBERIA ve toda su sede; el ADMINISTRADOR global resuelve
 * la bandeja transversal, sin filtro de sede.
 */
const SEDE = '11111111-1111-4111-8111-111111111111';
const ADMIN_GLOBAL = '33333333-3333-4333-8333-333333333333';
const ADMIN_SEDE = '22222222-2222-4222-8222-222222222222';
const BARBERO = '44444444-4444-4444-8444-444444444444';

function prismaFalso() {
  return {
    barberia: { findUnique: vi.fn(async () => ({ id: SEDE, zonaHoraria: 'UTC' })) },
    usuarioRol: { findFirst: vi.fn(), findMany: vi.fn() },
    // El tipo del argumento importa: sin él la tupla de `mock.calls` es `[]` y
    // no hay forma de leer el `where` sin recurrir a un cast a `any`.
    reserva: { findMany: vi.fn(async (_args?: unknown) => [] as unknown[]) },
    solicitudAntecedente: {
      findMany: vi.fn(
        async (_args?: { where?: Record<string, unknown> }) => [] as unknown[],
      ),
    },
  };
}

/** `where` de la última consulta a la bandeja de solicitudes. */
function ultimoWhere(prisma: ReturnType<typeof prismaFalso>) {
  return prisma.solicitudAntecedente.findMany.mock.lastCall?.[0]?.where;
}

function preparar(prisma: ReturnType<typeof prismaFalso>) {
  return new SolicitudAntecedenteService(
    prisma as unknown as PrismaService,
    { ahora: () => new Date(), aInstante: () => new Date() } as unknown as TiempoService,
    { registrarEvento: vi.fn() } as unknown as AuditoriaService,
  );
}

describe('T-54 · visibilidad de antecedentes (C-5)', () => {
  it('el BARBERO solo lista las solicitudes que él mismo pidió', async () => {
    const prisma = prismaFalso();
    const service = preparar(prisma);
    prisma.usuarioRol.findFirst.mockResolvedValue({ rol: { nombre: 'BARBERO' } });

    await service.listar(BARBERO, SEDE);

    expect(prisma.solicitudAntecedente.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { barberiaId: SEDE, solicitanteId: BARBERO },
      }),
    );
  });

  it('el ADMIN_BARBERIA ve las solicitudes de toda su sede', async () => {
    const prisma = prismaFalso();
    const service = preparar(prisma);
    prisma.usuarioRol.findFirst.mockResolvedValue({ rol: { nombre: 'ADMIN_BARBERIA' } });

    await service.listar(ADMIN_SEDE, SEDE);

    const where = ultimoWhere(prisma) as Record<string, unknown>;
    expect(where).toEqual({ barberiaId: SEDE });
    expect(where).not.toHaveProperty('solicitanteId');
  });

  it('el BARBERO solo ve los clientes de su propia agenda en el selector', async () => {
    const prisma = prismaFalso();
    const service = preparar(prisma);
    prisma.usuarioRol.findFirst.mockResolvedValue({ rol: { nombre: 'BARBERO' } });

    await service.listarClientes(BARBERO, SEDE);

    expect(prisma.reserva.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { barberiaId: SEDE, barberoId: BARBERO },
      }),
    );
  });

  it('el ADMINISTRADOR global lee la bandeja de la sede en solo lectura (23 dic 2026)', async () => {
    const prisma = prismaFalso();
    const service = preparar(prisma);
    // El primer `findFirst` busca un rol de sede (no hay) y el segundo resuelve
    // que la cuenta es ADMINISTRADOR global.
    prisma.usuarioRol.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'rol-global' });

    await service.listar(ADMIN_GLOBAL, SEDE);

    const where = ultimoWhere(prisma) as Record<string, unknown>;
    expect(where).toEqual({ barberiaId: SEDE });
    expect(where).not.toHaveProperty('solicitanteId');
  });

  it('el ADMINISTRADOR global ve los clientes de la sede en el selector (23 dic 2026)', async () => {
    const prisma = prismaFalso();
    const service = preparar(prisma);
    prisma.usuarioRol.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'rol-global' });

    await service.listarClientes(ADMIN_GLOBAL, SEDE);

    expect(prisma.reserva.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { barberiaId: SEDE } }),
    );
  });

  it('quien no es ADMINISTRADOR global no ve la bandeja de plataforma', async () => {
    const prisma = prismaFalso();
    const service = preparar(prisma);
    prisma.usuarioRol.findFirst.mockResolvedValue(null);

    const error = await service.listarPendientesGlobal(ADMIN_SEDE).catch((e: unknown) => e);

    expect(error).toMatchObject({
      status: 403,
      response: { codigo: 'SIN_PERMISO_ANTECEDENTES' },
    });
    expect(prisma.solicitudAntecedente.findMany).not.toHaveBeenCalled();
  });

  it('el ADMINISTRADOR ve la cola PENDIENTE de toda la plataforma, sin filtro de sede', async () => {
    const prisma = prismaFalso();
    const service = preparar(prisma);
    prisma.usuarioRol.findFirst.mockResolvedValue({ id: 'rol-global' });

    await service.listarPendientesGlobal(ADMIN_GLOBAL);

    const where = ultimoWhere(prisma) as Record<string, unknown>;
    expect(where).toEqual({ estado: 'PENDIENTE' });
    expect(where).not.toHaveProperty('barberiaId');
  });
});
