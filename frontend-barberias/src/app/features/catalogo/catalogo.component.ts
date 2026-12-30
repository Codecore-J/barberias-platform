import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule, CurrencyPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ServiciosService } from '../../core/services/servicios.service';
import {
  CatalogoHibridoService,
  CategoriaDelCatalogo,
  ServicioDeCatalogo,
} from '../../core/services/catalogo-hibrido.service';
import { TenantService } from '../../core/services/tenant.service';
import { FondoRotativoComponent } from '../../shared/ui/fondo-rotativo/fondo-rotativo.component';

/** Los servicios de una categoría agrupados por el barbero que los realiza. */
interface GrupoDeBarbero {
  barberoId: string;
  barberoNombre: string;
  servicios: ServicioDeCatalogo[];
}

/**
 * Vitrina del cliente (V3 · catálogo híbrido).
 *
 * Navega PRIMERO por categorías —las define el ADMIN de la sede— y dentro de cada
 * una muestra los servicios de los barberos, cada uno con su precio y su
 * duración. Es lo que devuelve `GET /shops/:shopId/servicios` ya anidado; el
 * backend omite las categorías inactivas y las que no tienen servicios activos,
 * así que aquí no hay que filtrar nada.
 *
 * El catálogo heredado (`GET /shops/:shopId/services`) se mantiene como RESPALDO
 * visual: una sede que todavía no publicó servicios híbridos sigue teniendo
 * cartelera en vez de una pantalla vacía. La reserva sigue creándose contra ese
 * catálogo heredado, por eso el botón de reservar lleva al asistente y no
 * promete un flujo que el backend aún no acepta.
 */
@Component({
  selector: 'app-catalogo',
  standalone: true,
  imports: [CommonModule, RouterLink, CurrencyPipe, FondoRotativoComponent],
  template: `
    <div class="min-h-screen space-y-8 sm:space-y-10 py-6 sm:py-10 relative bg-obsidian">
      <div class="fixed inset-0 z-0 pointer-events-none overflow-hidden">
        <app-fondo-rotativo [opacidad]="0.22" />
        <div class="absolute inset-0 bg-gradient-to-b from-obsidian/95 via-obsidian/85 to-obsidian"></div>
      </div>
      <div class="relative z-10 space-y-8 sm:space-y-10">

      <!-- Portada y cabecera de la ficha -->
      <section class="max-w-6xl mx-auto px-4">
        <div class="card card-hover rounded-3xl overflow-hidden border border-amber-500/25">
          <div class="relative h-40 sm:h-48 overflow-hidden">
            <app-fondo-rotativo [opacidad]="1" [intervalo]="5500" />
            <div class="absolute inset-0 bg-gradient-to-t from-[#0b0b0e] via-black/40 to-transparent"></div>
            <span class="absolute left-4 bottom-4 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/70 border border-amber-500/40 text-amber-300 text-[11px] font-bold uppercase tracking-wider backdrop-blur-sm">
              <i class="pi pi-shop text-[10px]"></i>
              <span>{{ tenantService.nombreBarberiaActiva() }}</span>
            </span>
          </div>
          <div class="p-5 sm:p-6 text-center space-y-2">
            <h2 class="text-3xl sm:text-5xl font-display font-extrabold text-white text-balance">
              Catálogo de <span class="gold-gradient-text">Servicios</span>
            </h2>
            <p class="text-zinc-300 max-w-2xl mx-auto text-sm sm:text-base">
              Elige una categoría y descubre los servicios que ofrecen nuestros barberos, con su precio y
              su duración.
            </p>

            @if (categorias().length > 0) {
              <div class="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <span class="px-3 py-1 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-200 border border-amber-500/30">
                  {{ categorias().length }} categoría{{ categorias().length === 1 ? '' : 's' }}
                </span>
                <span class="px-3 py-1 rounded-full text-[11px] font-bold bg-amber-500/10 text-amber-200 border border-amber-500/30">
                  {{ totalServicios() }} servicio{{ totalServicios() === 1 ? '' : 's' }} disponible{{ totalServicios() === 1 ? '' : 's' }}
                </span>
              </div>
            }
          </div>
        </div>
      </section>

      <!-- Cargando -->
      @if (catalogoService.cargandoCatalogo()) {
        <section class="max-w-6xl mx-auto px-4">
          <div class="card rounded-3xl border border-white/10 p-8 text-center space-y-3" role="status" aria-live="polite">
            <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-400">
              <i class="pi pi-spin pi-spinner text-lg" aria-hidden="true"></i>
            </div>
            <p class="text-sm font-semibold text-zinc-100">Cargando el catálogo</p>
            <p class="text-xs text-zinc-400">Buscando las categorías y servicios de la sede.</p>
          </div>
        </section>
      }

      <!-- Error de la API (incluye el 403 de otro sede y el 409 del contrato D40) -->
      @if (catalogoService.errorCatalogo()) {
        <div class="max-w-3xl mx-auto px-4">
          <div
            class="text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-2xl p-4 flex items-start gap-3"
            role="alert"
          >
            <i class="pi pi-exclamation-triangle mt-0.5"></i>
            <span class="flex-1">{{ catalogoService.errorCatalogo() }}</span>
            <button
              type="button"
              (click)="recargar()"
              class="btn-icono rounded-lg px-2.5 py-1.5 text-xs font-bold text-rose-200 hover:bg-rose-500/20 hover:text-white"
              aria-label="Reintentar cargar el catálogo"
              title="Reintentar"
            >
              <i class="pi pi-refresh" aria-hidden="true"></i>
              <span class="btn-icono__texto">Reintentar</span>
            </button>
          </div>
        </div>
      }

      <!-- Categorías expandibles (catálogo híbrido) -->
      @if (!catalogoService.cargandoCatalogo() && categorias().length > 0) {
        <section class="max-w-6xl mx-auto px-4 space-y-4">
          @for (categoria of categorias(); track categoria.id) {
            <div class="card card-hover rounded-3xl border border-white/10 overflow-hidden">
              <button
                (click)="alternarCategoria(categoria.id)"
                class="w-full flex items-center gap-3 sm:gap-4 p-4 sm:p-5 text-left hover:bg-white/[0.03] transition-colors"
                [attr.aria-expanded]="estaAbierta(categoria.id)"
              >
                                  <div
                  class="w-11 h-11 rounded-full border flex items-center justify-center shrink-0"
                  [class.bg-amber-500/15]="estaAbierta(categoria.id)"
                  [class.border-amber-500/40]="estaAbierta(categoria.id)"
                  [class.text-amber-400]="estaAbierta(categoria.id)"
                  [class.bg-zinc-800/60]="!estaAbierta(categoria.id)"
                  [class.border-zinc-700]="!estaAbierta(categoria.id)"
                  [class.text-zinc-400]="!estaAbierta(categoria.id)"
                >
                  <i class="pi pi-tags"></i>
                </div>

                <div class="flex-1 min-w-0">
                  <h3 class="text-base sm:text-lg font-bold text-white line-clamp-2 break-words">{{ categoria.nombre }}</h3>
                  <p class="text-xs text-zinc-400 line-clamp-1">
                    {{ categoria.descripcion || 'Servicios de esta categoría' }}
                  </p>
                </div>

                <span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-zinc-800 text-zinc-300 border border-zinc-700 whitespace-nowrap">
                  {{ categoria.servicios.length }} servicio{{ categoria.servicios.length === 1 ? '' : 's' }}
                </span>

                <i
                  class="pi text-amber-400/80 transition-transform shrink-0"
                  [ngClass]="estaAbierta(categoria.id) ? 'pi-chevron-up' : 'pi-chevron-down'"
                ></i>
              </button>

              @if (estaAbierta(categoria.id)) {
                <div class="px-4 sm:px-5 pb-5 space-y-5 border-t border-white/5 pt-5">
                  @for (grupo of gruposDeBarbero(categoria); track grupo.barberoId) {
                    <div class="space-y-3">
                      <div class="flex items-center gap-2">
                        <span class="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-400/25 to-amber-600/25 border border-amber-500/30 flex items-center justify-center text-amber-300 text-[11px] font-bold">
                          {{ inicial(grupo.barberoNombre) }}
                        </span>
                        <p class="text-xs font-bold uppercase tracking-wider text-amber-400/90">
                          {{ grupo.barberoNombre }}
                        </p>
                      </div>

                      <div class="grid grid-cols-1 gap-3">
                        @for (servicio of grupo.servicios; track servicio.id) {
                          <div class="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-3.5 sm:p-4 flex items-start sm:items-center gap-3 sm:gap-4 hover:border-amber-500/40 transition-colors">
                            <div class="w-11 h-11 rounded-xl bg-gradient-to-br from-zinc-800 via-zinc-900 to-zinc-950 border border-amber-500/30 flex items-center justify-center text-amber-300 shrink-0">
                              <i class="pi pi-scissors text-base" aria-hidden="true"></i>
                            </div>
                            <div class="flex-1 min-w-0">
                              <h4 class="text-sm sm:text-base font-bold text-white leading-snug break-words capitalize">
                                {{ servicio.nombre }}
                              </h4>
                              <p class="text-xs text-zinc-400 mt-0.5">
                                <i class="pi pi-clock text-[10px] mr-1 text-amber-400"></i>{{ servicio.duracionMinutos }} min
                              </p>
                            </div>
                            <div class="text-right shrink-0">
                              <p class="text-base sm:text-lg font-bold text-amber-300 tabular-nums whitespace-nowrap">
                                {{ servicio.precio | currency:'USD':'symbol':'1.0-2' }}
                              </p>
                            </div>
                          </div>
                        }
                      </div>
                    </div>
                  }
                </div>
              }
            </div>
          }

          <div class="flex justify-center pt-4">
            <button
              routerLink="/reservas/nueva"
              class="w-full sm:w-auto px-8 py-3.5 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-[0_0_30px_rgba(212,175,55,0.35)] hover:brightness-110 transition-all flex items-center justify-center gap-2"
            >
              <i class="pi pi-calendar-plus"></i> Reservar una cita
            </button>
          </div>
        </section>
      }

      <!-- Combos disponibles de la sede (catálogo heredado) -->
      @if (!catalogoService.cargandoCatalogo() && combosCliente().length > 0) {
        <section class="max-w-6xl mx-auto px-4 space-y-4">
          <h3 class="text-xl sm:text-2xl font-display font-bold text-white">Combos <span class="gold-gradient-text">disponibles</span></h3>
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            @for (combo of combosCliente(); track combo.id) {
              <div class="card card-hover rounded-3xl p-5 sm:p-6 border border-amber-500/20 relative overflow-hidden flex flex-col h-full">
                <div class="flex justify-between items-start gap-3 mb-4">
                  <div class="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-400/20 to-amber-600/20 border border-amber-500/30 flex items-center justify-center text-amber-300 text-xl shrink-0">
                    <i class="pi pi-star" aria-hidden="true"></i>
                  </div>
                  <div class="text-right">
                    <div class="text-xl sm:text-2xl font-display font-bold text-amber-300 tabular-nums">
                      {{ combo.precio | currency:'USD':'symbol':'1.0-2' }}
                    </div>
                    <div class="text-xs text-zinc-400 font-medium tracking-wide">{{ combo.duracionMinutos }} MIN</div>
                  </div>
                </div>
                <div class="flex-grow space-y-2">
                  <h3 class="text-lg sm:text-xl font-bold text-white leading-tight flex flex-wrap items-center gap-2">
                    {{ combo.nombre }}
                    <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 uppercase tracking-wider">COMBO</span>
                  </h3>
                  @if (combo.serviciosIncluidos && combo.serviciosIncluidos.length > 0) {
                    <div class="mt-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5">
                      <p class="text-[10px] font-bold uppercase tracking-widest text-amber-400 mb-1.5">Incluye</p>
                      <ul class="space-y-1">
                        @for (incluido of combo.serviciosIncluidos; track incluido.id ?? incluido.nombre) {
                          <li class="flex items-start justify-between gap-2 text-xs text-zinc-200">
                            <span class="min-w-0 truncate">{{ incluido.nombre }} <span class="text-zinc-400">· {{ incluido.duracionMinutos }} min</span></span>
                            <span class="shrink-0 text-amber-300/90 font-semibold whitespace-nowrap">{{ incluido.precio | currency:'USD':'symbol':'1.0-0' }}</span>
                          </li>
                        }
                      </ul>
                      <div class="mt-1.5 pt-1.5 border-t border-amber-500/20 flex items-center justify-between text-xs">
                        <span class="text-zinc-400 font-semibold uppercase tracking-wider">Total</span>
                        <span class="text-amber-300 font-bold">{{ combo.precio | currency:'USD':'symbol':'1.0-0' }}</span>
                      </div>
                    </div>
                  }
                </div>
                <div class="pt-5 mt-auto">
                  <a routerLink="/reservas/nueva" class="w-full py-3 rounded-xl text-sm font-bold text-amber-200 border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 transition-colors flex items-center justify-center gap-2">
                    <i class="pi pi-calendar-plus"></i> Reservar Este Servicio
                  </a>
                </div>
              </div>
            }
          </div>
        </section>
      }

      <!-- Respaldo: catálogo heredado mientras la sede no tenga servicios híbridos -->
      @if (!catalogoService.cargandoCatalogo() && categorias().length === 0) {
        @if (serviciosService.isLoading()) {
          <div class="max-w-6xl mx-auto px-4">
            <div class="card rounded-3xl border border-white/10 p-8 text-center space-y-3" role="status" aria-live="polite">
              <i class="pi pi-spin pi-spinner text-2xl text-amber-400" aria-hidden="true"></i>
              <p class="text-sm font-semibold text-zinc-100">Cargando los servicios</p>
              <p class="text-xs text-zinc-400">Consultando la carta de servicios de la sede.</p>
            </div>
          </div>
        }

        @if (!serviciosService.isLoading() && serviciosService.servicios().length > 0) {
          <section class="max-w-6xl mx-auto px-4 space-y-5">
            <p class="text-center text-xs text-zinc-400">
              Esta sede todavía no organizó su catálogo por categorías; te mostramos su carta de servicios.
            </p>

            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
              @for (servicio of serviciosService.servicios(); track servicio.id) {
                <div class="card card-hover rounded-3xl p-5 sm:p-6 border border-white/10 relative overflow-hidden flex flex-col h-full">
                  <div class="flex justify-between items-start gap-3 mb-5">
                    <div class="w-12 h-12 rounded-2xl bg-gradient-to-br from-zinc-800 via-zinc-900 to-zinc-950 border border-amber-500/30 flex items-center justify-center text-amber-300 text-xl shrink-0">
                      <i class="pi pi-scissors" aria-hidden="true"></i>
                    </div>
                    <div class="text-right">
                      <div class="text-xl sm:text-2xl font-display font-bold text-amber-300 tabular-nums">
                        {{ servicio.precio | currency:'USD':'symbol':'1.0-2' }}
                      </div>
                      <div class="text-xs text-zinc-400 font-medium tracking-wide">{{ servicio.duracionMinutos }} MIN</div>
                    </div>
                  </div>

                  <div class="flex-grow space-y-2">
                    <h3 class="text-lg sm:text-xl font-bold text-white leading-tight flex flex-wrap items-center gap-2">
                      {{ servicio.nombre }}
                      @if (servicio.esCombo) {
                        <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 uppercase tracking-wider">COMBO</span>
                      }
                    </h3>
                    <p class="text-sm text-zinc-300 leading-relaxed line-clamp-3">
                      {{ servicio.descripcion || 'Servicio profesional de barbería.' }}
                    </p>

                    @if (servicio.esCombo && servicio.serviciosIncluidos && servicio.serviciosIncluidos.length > 0) {
                      <div class="mt-2 rounded-xl border border-amber-500/20 bg-amber-500/5 p-2.5">
                        <p class="text-[10px] font-bold uppercase tracking-widest text-amber-400 mb-1.5">Incluye</p>
                        <ul class="space-y-1">
                          @for (incluido of servicio.serviciosIncluidos; track incluido.id ?? incluido.nombre) {
                            <li class="flex items-start justify-between gap-2 text-xs text-zinc-200">
                              <span class="min-w-0 truncate">{{ incluido.nombre }} <span class="text-zinc-400">· {{ incluido.duracionMinutos }} min</span></span>
                              <span class="shrink-0 text-amber-300/90 font-semibold whitespace-nowrap">{{ incluido.precio | currency:'USD':'symbol':'1.0-0' }}</span>
                            </li>
                          }
                        </ul>
                        <div class="mt-1.5 pt-1.5 border-t border-amber-500/20 flex items-center justify-between text-xs">
                          <span class="text-zinc-400 font-semibold uppercase tracking-wider">Total</span>
                          <span class="text-amber-300 font-bold">{{ servicio.precio | currency:'USD':'symbol':'1.0-0' }}</span>
                        </div>
                      </div>
                    }
                  </div>

                  <div class="pt-5 mt-auto">
                    <a routerLink="/reservas/nueva" class="w-full py-3 rounded-xl text-sm font-bold text-amber-200 border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 transition-colors flex items-center justify-center gap-2">
                      <i class="pi pi-calendar-plus"></i> Reservar Este Servicio
                    </a>
                  </div>
                </div>
              }
            </div>
          </section>
        }

        <!-- Vacío de verdad: ni catálogo híbrido ni heredado -->
        @if (respaldoListo() && !serviciosService.isLoading() && serviciosService.servicios().length === 0) {
          <div class="max-w-md mx-auto px-4 text-center space-y-5 pt-6">
            <div class="w-20 h-20 mx-auto rounded-3xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-3xl text-amber-400">
              <i class="pi pi-folder-open"></i>
            </div>
            <div class="space-y-2">
              <h3 class="text-xl font-bold text-white">Catálogo vacío</h3>
              <p class="text-zinc-300 text-sm">
                Esta barbería aún no ha publicado servicios. Vuelve más tarde o consulta con la sede.
              </p>
            </div>
            <a routerLink="/barberias" class="px-6 py-3 rounded-xl font-bold text-sm text-zinc-950 gold-gradient-bg shadow-lg hover:brightness-110 transition-all inline-flex items-center justify-center gap-2">
              <i class="pi pi-arrow-left"></i> Volver a Barberías
            </a>
          </div>
        }
      }

          </div>
    </div>
  `
})
export class CatalogoComponent implements OnInit {
  protected readonly catalogoService = inject(CatalogoHibridoService);
  protected readonly serviciosService = inject(ServiciosService);
  protected readonly tenantService = inject(TenantService);

  /** Ids de categoría desplegadas; el conjunto evita re-renderizar el @for. */
  readonly categoriasAbiertas = signal<Set<string>>(new Set());

  /** true cuando el respaldo heredado ya respondió (o no hizo falta pedirlo). */
  readonly respaldoListo = signal(false);

  readonly categorias = computed(() => this.catalogoService.catalogo());

  readonly totalServicios = computed(() =>
    this.categorias().reduce((acc, categoria) => acc + categoria.servicios.length, 0),
  );

  readonly combosCliente = computed(() =>
    this.serviciosService.servicios().filter((s) => s.esCombo),
  );

  ngOnInit(): void {
    // El híbrido manda; el heredado solo se pide si vino vacío o falló, para
    // no gastar una petición de más en cada visita.
    this.cargar();
  }

  recargar(): void {
    this.cargar();
  }

  private cargar(): void {
    this.catalogoService.cargarCatalogo().subscribe({
      next: (categorias) => {
        const primera = categorias[0];
        this.categoriasAbiertas.set(primera ? new Set([primera.id]) : new Set());
        if (categorias.length === 0) {
          this.cargarRespaldo();
        } else {
          // Los combos son del catálogo heredado: se cargan aparte para que el
          // cliente también los vea (con sus servicios incluidos) aunque la sede
          // ya tenga categorías híbridas.
          this.serviciosService.cargarServicios(true).subscribe();
        }
      },
      error: () => {
        this.categoriasAbiertas.set(new Set());
        this.cargarRespaldo();
      },
    });
  }

  /** Respaldo heredado (`GET /shops/:id/services`), solo si el híbrido falló. */
  private cargarRespaldo(): void {
    this.serviciosService.cargarServicios(true).subscribe({
      complete: () => this.respaldoListo.set(true),
    });
  }

  alternarCategoria(id: string): void {
    const abiertas = new Set(this.categoriasAbiertas());
    if (abiertas.has(id)) {
      abiertas.delete(id);
    } else {
      abiertas.add(id);
    }
    this.categoriasAbiertas.set(abiertas);
  }

  estaAbierta(id: string): boolean {
    return this.categoriasAbiertas().has(id);
  }

  /**
   * Agrupa los servicios de una categoría por barbero. Un mismo servicio puede
   * repetirse entre barberos con precios distintos: el modelo permite que cada
   * uno ponga su tarifa, así que se muestran separados y no como duplicados.
   */
  gruposDeBarbero(categoria: CategoriaDelCatalogo): GrupoDeBarbero[] {
    const porBarbero = new Map<string, GrupoDeBarbero>();

    for (const servicio of categoria.servicios) {
      const id = servicio.barbero.id || servicio.barbero.nombre;
      const grupo = porBarbero.get(id) ?? {
        barberoId: id,
        barberoNombre: servicio.barbero.nombre,
        servicios: [],
      };
      grupo.servicios.push(servicio);
      porBarbero.set(id, grupo);
    }

    return Array.from(porBarbero.values());
  }

  inicial(nombre: string): string {
    return (nombre || 'B').charAt(0).toUpperCase();
  }
}
