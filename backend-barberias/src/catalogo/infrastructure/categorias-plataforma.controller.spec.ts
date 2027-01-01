import { describe, expect, it, vi } from 'vitest';
import { CategoriasPlataformaController } from './categorias-plataforma.controller.js';
import { ROL_ADMINISTRADOR } from '../../iam/domain/roles.js';

/**
 * El ADMINISTRADOR de plataforma gestiona la taxonomía global sin elegir sede:
 * la ruta `/categorias` llama al servicio con `barberiaId: null` y la categoría
 * nace sin sede, visible y usable en todas.
 */
describe('CategoriasPlataformaController', () => {
  const CATEGORIA = { id: 'cat-1', nombre: 'Corte', barberiaId: null, activa: true };

  const adminGlobal = {
    id: 'u-global',
    correo: 'global@test.com',
    roles: [ROL_ADMINISTRADOR],
    rolesDetallados: [{ nombre: ROL_ADMINISTRADOR, barberiaId: null, ambito: 'GLOBAL' }],
  } as any;

  function montar() {
    const service = {
      listar: vi.fn().mockResolvedValue([CATEGORIA]),
      obtener: vi.fn().mockResolvedValue(CATEGORIA),
      crear: vi.fn().mockResolvedValue(CATEGORIA),
      actualizar: vi.fn().mockResolvedValue(CATEGORIA),
      eliminar: vi.fn().mockResolvedValue({ id: 'cat-1', eliminada: true }),
    };
    const auditoria = { registrarEvento: vi.fn().mockResolvedValue(undefined) };
    const controller = new CategoriasPlataformaController(service as any, auditoria as any);
    return { controller, service, auditoria };
  }

  it('crea una categoría global sin sede', async () => {
    const { controller, service } = montar();

    await controller.crear({ nombre: 'Corte' } as any);

    expect(service.crear).toHaveBeenCalledWith(null, { nombre: 'Corte' });
  });

  it('lista las categorías globales sin sede y audita la lectura', async () => {
    const { controller, service, auditoria } = montar();

    const resultado = await controller.listar(adminGlobal);

    expect(service.listar).toHaveBeenCalledWith(null);
    expect(resultado).toEqual([CATEGORIA]);
    expect(auditoria.registrarEvento).toHaveBeenCalledWith(
      expect.objectContaining({
        usuarioId: 'u-global',
        barberiaId: null,
        accion: 'CATEGORIAS_CONSULTADAS',
        contexto: expect.objectContaining({ origen: 'ADMINISTRADOR_PLATAFORMA' }),
      }),
    );
  });

  it('edita y elimina categorías globales sin sede', async () => {
    const { controller, service } = montar();

    await controller.actualizar('cat-1', { nombre: 'Corte premium' } as any);
    await controller.eliminar('cat-1');

    expect(service.actualizar).toHaveBeenCalledWith(null, 'cat-1', { nombre: 'Corte premium' });
    expect(service.eliminar).toHaveBeenCalledWith(null, 'cat-1');
  });
});
