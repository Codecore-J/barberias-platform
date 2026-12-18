import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { AnalyticsController } from './analytics.controller.js';
import { ROL_ADMIN_BARBERIA, ROL_ADMINISTRADOR, ROL_BARBERO, ROL_CLIENTE } from '../../iam/domain/roles.js';

describe('AnalyticsController', () => {
  let controller: AnalyticsController;
  let service: any;

  beforeEach(() => {
    service = {
      getShopAnalytics: vi.fn().mockResolvedValue({ ok: true }),
      getShopAnalyticsCsv: vi.fn().mockResolvedValue({
        csv: 'Reporte de analíticas',
        nombreSede: 'Sede Norte',
        fecha: '2026-10-31',
      }),
    };
    controller = new AnalyticsController(service);
  });

  it('permite a ADMIN_BARBERIA de la sede', async () => {
    const user = { roles: [ROL_ADMIN_BARBERIA], rolesDetallados: [{ nombre: ROL_ADMIN_BARBERIA, barberiaId: 'shop-1' }] };
    const result = await controller.getAnalytics('shop-1', {} as any, user as any);
    expect(result).toEqual({ ok: true });
    expect(service.getShopAnalytics).toHaveBeenCalledWith('shop-1', undefined, undefined);
  });

  it('rechaza a BARBERO con 403', async () => {
    const user = { roles: [ROL_BARBERO], rolesDetallados: [{ nombre: ROL_BARBERO, barberiaId: 'shop-1' }] };
    await expect(controller.getAnalytics('shop-1', {} as any, user as any)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rechaza a CLIENTE con 403', async () => {
    const user = { roles: [ROL_CLIENTE], rolesDetallados: [] };
    await expect(controller.getAnalytics('shop-1', {} as any, user as any)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rechaza a ADMIN_BARBERIA de otra sede con 403', async () => {
    const user = { roles: [ROL_ADMIN_BARBERIA], rolesDetallados: [{ nombre: ROL_ADMIN_BARBERIA, barberiaId: 'shop-2' }] };
    await expect(controller.getAnalytics('shop-1', {} as any, user as any)).rejects.toBeInstanceOf(ForbiddenException);
  });

  // T-37 / F1 · un vínculo ADMIN_BARBERIA sin sede NO es comodín. Antes,
  // `verificarAcceso` aceptaba `!rol.barberiaId`, así que una fila corrupta
  // abría las analíticas de CUALQUIER sede.
  it('rechaza a ADMIN_BARBERIA con barberiaId nulo (no es comodín)', async () => {
    const user = { roles: [ROL_ADMIN_BARBERIA], rolesDetallados: [{ nombre: ROL_ADMIN_BARBERIA, barberiaId: null }] };
    await expect(controller.getAnalytics('shop-1', {} as any, user as any)).rejects.toBeInstanceOf(ForbiddenException);
  });

  // T-11 · Antes: «permite a ADMINISTRADOR global» (esperaba 200 y las fechas
  // propagadas). Ahora: espera 403. Por qué: la analítica de sede es
  // `caja.ver_y_cerrar` (ADMIN_BARBERIA del vínculo exacto); el administrador
  // global quedó fuera de la operación de sede y su lectura de red vive en
  // `PlataformaAnalyticsController` (`GET /analytics/plataforma/hoy`).
  it('rechaza a ADMINISTRADOR global con 403 (fuera de la operación de sede)', async () => {
    const user = { roles: [ROL_ADMINISTRADOR], rolesDetallados: [] };
    await expect(
      controller.getAnalytics('shop-1', { desde: '2026-10-01', hasta: '2026-10-31' } as any, user as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(service.getShopAnalytics).not.toHaveBeenCalled();
  });

  describe('exportCsv', () => {
    const res = () => ({ setHeader: vi.fn() }) as any;

    it('devuelve el CSV con las cabeceras de descarga', async () => {
      const user = { roles: [ROL_ADMIN_BARBERIA], rolesDetallados: [{ nombre: ROL_ADMIN_BARBERIA, barberiaId: 'shop-1' }] };
      const response = res();

      const csv = await controller.exportCsv('shop-1', {} as any, user as any, response);

      expect(csv).toBe('Reporte de analíticas');
      expect(service.getShopAnalyticsCsv).toHaveBeenCalledWith('shop-1', undefined, undefined);
      expect(response.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
      expect(response.setHeader).toHaveBeenCalledWith(
        'Content-Disposition',
        'attachment; filename="analiticas-sede-norte-2026-10-31.csv"',
      );
    });

    // T-11 · Antes: actor ADMINISTRADOR global (200). Ahora: actor ADMIN_BARBERIA
    // de la sede. Por qué: el global ya recibe 403 en la ruta de sede, así que
    // para medir lo que esta prueba mide —que las fechas lleguen al servicio—
    // el actor debe ser el que sí puede exportar la caja de esa sede.
    it('propaga las fechas al servicio', async () => {
      const user = { roles: [ROL_ADMIN_BARBERIA], rolesDetallados: [{ nombre: ROL_ADMIN_BARBERIA, barberiaId: 'shop-1' }] };
      const response = res();

      await controller.exportCsv(
        'shop-1',
        { desde: '2026-10-01', hasta: '2026-10-31' } as any,
        user as any,
        response,
      );

      expect(service.getShopAnalyticsCsv).toHaveBeenCalledWith('shop-1', '2026-10-01', '2026-10-31');
    });

    it('rechaza a BARBERO con 403 y sin cabeceras', async () => {
      const user = { roles: [ROL_BARBERO], rolesDetallados: [{ nombre: ROL_BARBERO, barberiaId: 'shop-1' }] };
      const response = res();

      await expect(controller.exportCsv('shop-1', {} as any, user as any, response)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(response.setHeader).not.toHaveBeenCalled();
      expect(service.getShopAnalyticsCsv).not.toHaveBeenCalled();
    });

    it('rechaza a ADMIN_BARBERIA de otra sede con 403', async () => {
      const user = { roles: [ROL_ADMIN_BARBERIA], rolesDetallados: [{ nombre: ROL_ADMIN_BARBERIA, barberiaId: 'shop-2' }] };
      const response = res();

      await expect(controller.exportCsv('shop-1', {} as any, user as any, response)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(service.getShopAnalyticsCsv).not.toHaveBeenCalled();
    });
  });
});
