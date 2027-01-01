import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { RefrescoService } from './refresco.service.js';
import { AuthService } from '../../auth/auth.service.js';
import { TenantService } from './tenant.service.js';
import { Router } from '@angular/router';

/**
 * El auto-refresco reactiva la ruta actual cuando cambia la revisión del
 * backend. En el asistente de reserva eso destruía el componente y borraba la
 * tarjeta de confirmación de la cita a los pocos segundos. Estas pruebas fijan
 * que en `/reservas/nueva` no se navega, y que en el resto sí.
 */
describe('RefrescoService · no interrumpe el asistente de reserva', () => {
  afterEach(() => TestBed.resetTestingModule());

  function montar(url: string) {
    const navigate = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        RefrescoService,
        {
          provide: AuthService,
          useValue: { authState: signal({ user: { id: 'u-1' } }) },
        },
        {
          provide: TenantService,
          useValue: { barberiaActivaId: signal('sede-1') },
        },
        {
          provide: Router,
          useValue: { get url() { return url; }, navigateByUrl: navigate },
        },
      ],
    });

    const service = TestBed.inject(RefrescoService);
    const http = TestBed.inject(HttpTestingController);
    return { service, http, navigate };
  }

  it('no recarga /reservas/nueva aunque cambie la revisión', () => {
    const { service, http, navigate } = montar('/reservas/nueva');

    service.consultarAhora();
    http.expectOne((req) => req.url.endsWith('/sincronizacion/revision')).flush({ revision: 'r1' });

    service.consultarAhora();
    http.expectOne((req) => req.url.endsWith('/sincronizacion/revision')).flush({ revision: 'r2' });

    expect(navigate).not.toHaveBeenCalled();
  });

  it('sí recarga una pantalla de datos cuando cambia la revisión', () => {
    const { service, http, navigate } = montar('/admin/agenda');

    service.consultarAhora();
    http.expectOne((req) => req.url.endsWith('/sincronizacion/revision')).flush({ revision: 'r1' });

    service.consultarAhora();
    http.expectOne((req) => req.url.endsWith('/sincronizacion/revision')).flush({ revision: 'r2' });

    expect(navigate).toHaveBeenCalledWith('/admin/agenda', { replaceUrl: true });
  });
});
