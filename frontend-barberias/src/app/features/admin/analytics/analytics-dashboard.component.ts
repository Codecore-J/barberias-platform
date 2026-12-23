import { ChangeDetectorRef, Component, OnInit, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { mensajeDeError } from '../../../core/utils/error-message';
import { rolEfectivo } from '../../../core/utils/rol';
import { haySede } from '../../../core/utils/sede';
import { finalize } from 'rxjs/operators';
import { AnalyticsService, ShopAnalyticsResponse, ShopsOverviewResponse } from '../../../core/services/analytics.service';
import { TenantService } from '../../../core/services/tenant.service';
import { AuthService } from '../../../auth/auth.service';

@Component({
  selector: 'app-analytics-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './analytics-dashboard.component.html',
  styleUrls: ['./analytics-dashboard.component.css'],
})
export class AnalyticsDashboardComponent implements OnInit {
  private readonly cdr = inject(ChangeDetectorRef);

  data: ShopAnalyticsResponse | null = null;
  overview: ShopsOverviewResponse | null = null;
  loading = false;
  cargandoOverview = false;
  exportando = false;
  error: string | null = null;
  errorOverview: string | null = null;

  desde: string = '';
  hasta: string = '';

  /** Filtro rápido activo, solo para resaltar el botón correspondiente. */
  filtroActivo: '7' | '30' | 'mes' | 'custom' = '30';

  /**
   * T-16 · ALCANCE de la pantalla, que no es lo mismo que la sede activa.
   *
   * `sede`: el cuerpo pide `GET /shops/:shopId/analytics`, que el backend acota
   * a esa barbería (y el overview, si aparece, solo suma las sedes que el actor
   * administra). `consolidado`: no hay sede y el actor es el ADMINISTRADOR
   * global, así que no existe una barbería única que anunciar; la pantalla vive
   * del overview de plataforma.
   *
   * Antes el encabezado decía «Rendimiento de la Sede» siempre y, sin sede, el
   * cuerpo intentaba pedir analíticas de sede para acabar mostrando un error
   * encima de un consolidado perfectamente válido.
   */
  /**
   * QA prod 22-dic-2026: el ADMINISTRADOR global no tiene `caja.ver_y_cerrar`
   * (matriz objetivo), así que `GET /shops/:shopId/analytics` le responde 403.
   * Con una sede seleccionada la pantalla pedía esa ruta y se quedaba con «No
   * posees los permisos requeridos (ADMIN_BARBERIA)». Su alcance es siempre el
   * consolidado de plataforma (`GET /shops/overview`), tenga o no sede activa.
   * Una cuenta dual ADMINISTRADOR + ADMIN_BARBERIA conserva la vista de sede.
   */
  private readonly esGlobalPlataforma = computed(() => {
    const roles = this.authService.authState().user?.roles ?? [];
    return roles.includes('ADMINISTRADOR') && !roles.includes('ADMIN_BARBERIA');
  });

  readonly alcance = computed<'sede' | 'consolidado'>(() => {
    if (this.esGlobalPlataforma()) return 'consolidado';
    return !haySede(this.tenantService.barberiaActivaId()) && this.rolActual() === 'ADMINISTRADOR'
      ? 'consolidado'
      : 'sede';
  });

  /** Nombre de la sede activa (nunca hardcodeado: viene del estado de sesión). */
  get nombreSede(): string {
    return this.tenantService.nombreBarberiaActiva();
  }

  /** Cuántas sedes suma el consolidado; `0` mientras no llega la respuesta. */
  get totalSedes(): number {
    return this.overview?.sedes.length ?? 0;
  }

  /**
   * El bloque multisede solo aporta cuando hay algo que comparar: en la vista
   * consolidada basta con una sede (es el único detalle disponible), y en la
   * vista de sede con una sola sede repetiría las métricas de arriba.
   */
  get mostrarOverview(): boolean {
    const sedes = this.overview?.sedes.length ?? 0;
    return this.alcance() === 'consolidado' ? sedes > 0 : sedes > 1;
  }

  private readonly rolActual = computed(() =>
    rolEfectivo(this.authService.authState().user?.roles),
  );

  constructor(
    private analyticsService: AnalyticsService,
    private tenantService: TenantService,
    private authService: AuthService,
    private router: Router,
  ) {}

  ngOnInit(): void {
    this.aplicarFiltroRapido('30');
  }

  /**
   * Rangos rápidos del panel.
   *
   * F8 / T-84 · QA2-08: se restaba el número de días ENTERO, así que «Últimos 7
   * días» pedía hoy−7 … hoy (8 días) y «Últimos 30», hoy−30 … hoy (31). El rango
   * es inclusivo por los dos extremos, así que N días = hoy−(N−1) … hoy. «Este
   * mes» no sufre el problema: el 1 ya es el primer día.
   */
  aplicarFiltroRapido(dias: '7' | '30' | 'mes'): void {
    const today = new Date();
    const hastaDate = new Date(today);
    const desdeDate = new Date(today);

    if (dias === '7') {
      desdeDate.setDate(today.getDate() - 6);
    } else if (dias === '30') {
      desdeDate.setDate(today.getDate() - 29);
    } else if (dias === 'mes') {
      desdeDate.setDate(1);
    }

    this.desde = this.formatDate(desdeDate);
    this.hasta = this.formatDate(hastaDate);
    this.filtroActivo = dias;
    this.recargar();
  }

  /** El botón «Aplicar» usa las fechas escritas a mano. */
  aplicarRangoManual(): void {
    if (!this.desde || !this.hasta) {
      this.error = 'Indica la fecha "Desde" y la fecha "Hasta" para aplicar el rango.';
      return;
    }
    if (this.desde > this.hasta) {
      this.error = 'La fecha "Desde" no puede ser posterior a la fecha "Hasta".';
      return;
    }
    this.filtroActivo = 'custom';
    this.recargar();
  }

  recargar(): void {
    this.cargar();
    this.cargarOverview();
  }

  cargar(): void {
    // La vista consolidada no pide analíticas de sede: aunque haya una sede
    // activa (ADMINISTRADOR global), esa ruta es de `caja.ver_y_cerrar` y le
    // respondería 403.
    if (this.alcance() === 'consolidado') {
      this.loading = false;
      this.data = null;
      this.error = null;
      this.cdr.markForCheck();
      return;
    }

    const shopId = this.tenantService.barberiaActivaId();
    if (!shopId) {
      this.loading = false;
      this.data = null;
      // T-16 · en la vista consolidada la ausencia de sede NO es un error: no
      // hay una sede que pedir. Solo el alcance de sede explica cómo resolverlo.
      this.error =
        this.alcance() === 'consolidado'
          ? null
          : 'No hay una sede activa seleccionada. Elige una barbería para ver sus analíticas.';
      this.cdr.markForCheck();
      return;
    }

    this.loading = true;
    this.error = null;

    this.analyticsService
      .getAnalytics(this.desde || undefined, this.hasta || undefined)
      .pipe(
        // `finalize` corre en next, error y unsubscribe: la pantalla no puede
        // quedarse en «Cargando...» porque una petición falle o se cancele.
        finalize(() => {
          this.loading = false;
          this.cdr.markForCheck();
        }),
      )
      .subscribe({
        next: (res) => {
          this.data = res;
          this.cdr.markForCheck();
        },
        error: (err) => {
          this.data = null;
          this.error = mensajeDeError(err, 'No se pudieron cargar las analíticas de la sede.');
          this.cdr.markForCheck();
        },
      });
  }

  cargarOverview(): void {
    this.cargandoOverview = true;
    this.errorOverview = null;

    this.analyticsService
      .getShopsOverview(this.desde || undefined, this.hasta || undefined)
      .pipe(
        finalize(() => {
          this.cargandoOverview = false;
          this.cdr.markForCheck();
        }),
      )
      .subscribe({
        next: (res) => {
          this.overview = res;
          this.cdr.markForCheck();
        },
        error: (err) => {
          this.overview = null;
          this.errorOverview = mensajeDeError(err, 'No se pudo cargar el resumen multisede.');
          this.cdr.markForCheck();
        },
      });
  }

  /** Paso 13 · pide el CSV y lo entrega como descarga del navegador. */
  exportarCsv(): void {
    if (this.exportando) return;

    // T-16 · el CSV es el reporte de UNA sede (`GET /shops/:id/analytics/export`).
    // En la vista consolidada no hay sede que exportar: se dice en vez de fallar
    // con un mensaje de "sin sede" que no explica nada.
    if (this.alcance() === 'consolidado') {
      this.error = this.esGlobalPlataforma()
        ? 'El CSV es el reporte de una sede. El administrador de plataforma no exporta reportes por sede.'
        : 'El CSV es el reporte de una sede. Selecciona una sede para exportar su reporte.';
      this.cdr.markForCheck();
      return;
    }

    this.exportando = true;
    this.error = null;

    this.analyticsService
      .exportAnalytics(this.desde || undefined, this.hasta || undefined)
      .pipe(
        finalize(() => {
          this.exportando = false;
          this.cdr.markForCheck();
        }),
      )
      .subscribe({
        next: (blob) => {
          const url = window.URL.createObjectURL(blob);
          const enlace = document.createElement('a');
          enlace.href = url;
          const nombreSede = this.nombreSede || 'sede';
          const base = nombreSede
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'sede';
          enlace.download = `analiticas-${base}-${this.hasta || 'reporte'}.csv`;
          enlace.click();
          window.URL.revokeObjectURL(url);
        },
        error: () => {
          this.error = 'No se pudo exportar el reporte. Inténtalo de nuevo.';
        },
      });
  }

  irASede(barberiaId: string): void {
    this.tenantService.seleccionarBarberia(barberiaId).subscribe({
      next: () => {
        this.router.navigate(['/admin/agenda']);
      },
      error: () => {
        this.router.navigate(['/admin/agenda']);
      },
    });
  }

  private formatDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  getObjectKeys(obj: Record<string, number> | undefined): string[] {
    return obj ? Object.keys(obj) : [];
  }
}
