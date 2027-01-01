import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { of } from 'rxjs';
import { ReservaWizardComponent } from './reserva-wizard.component';
import { ServiciosService } from '../../core/services/servicios.service';
import { ReservasService } from '../../core/services/reservas.service';
import { CatalogoHibridoService } from '../../core/services/catalogo-hibrido.service';
import { TenantService } from '../../core/services/tenant.service';

/**
 * Flujo del cliente según el dueño:
 *   sede/barbería → barbero → servicio o combo → pregunta cola/hora →
 *   descripción y confirmación.
 *
 * La pregunta ya no se preselecciona y la hora específica usa el detalle de
 * disponibilidad (slots libres + tramos bloqueados con su motivo).
 */
describe('ReservaWizardComponent · flujo del cliente', () => {
  const SEDE = {
    id: 'sede-1',
    nombre: 'Sede Principal',
    telefono: '8095550000',
    ubicacion: 'Santo Domingo',
    responsableId: 'r-1',
    estado: 'ACTIVO',
  };
  const OTRA_SEDE = { ...SEDE, id: 'sede-2', nombre: 'Sede Norte' };

  const categoria = {
    id: 'cat-1',
    nombre: 'Corte',
    descripcion: null,
    servicios: [
      {
        id: 'sb-1',
        nombre: 'Corte clásico',
        precio: 500,
        duracionMinutos: 30,
        barbero: { id: 'barbero-1', nombre: 'Luis' },
        imagenUrl: null,
      },
    ],
  };

  let fixture: ComponentFixture<ReservaWizardComponent>;
  let component: ReservaWizardComponent;

  const catalogo = signal([categoria]);
  const cargandoCatalogo = signal(false);
  const errorCatalogo = signal<string | null>(null);
  const servicios = signal<any[]>([]);
  const isLoadingServicios = signal(false);
  const isLoadingReservas = signal(false);
  const errorReservas = signal<string | null>(null);

  const barberiaActiva = signal<any>(SEDE);
  const barberiasVinculadas = signal<any[]>([SEDE, OTRA_SEDE]);
  const cambiarSedeActiva = vi.fn(() => of(null));
  const cargarCatalogo = vi.fn(() => of([categoria]));
  const cargarServicios = vi.fn(() => of([]));
  const obtenerDisponibilidadDetalle = vi.fn(() =>
    of({
      fecha: '2027-01-05',
      duracionMinutos: 30,
      slots: [{ inicio: '2027-01-05T14:00:00.000Z', fin: '2027-01-05T14:30:00.000Z' }],
      bloqueados: [
        { inicio: '2027-01-05T12:00:00.000Z', fin: '2027-01-05T13:00:00.000Z', motivo: 'COLA' as const },
      ],
    }),
  );
  const estimarCola = vi.fn(() =>
    of({
      disponible: true,
      motivo: null,
      horaEstimada: '10:15',
      posicion: 1,
      pausada: false,
    }),
  );
  const crearReserva = vi.fn(() => of({ id: 'reserva-1' }));
  const crearReservaEnCola = vi.fn(() => of({ id: 'cola-1', horaEstimada: '10:15' }));

  beforeEach(async () => {
    window.scrollTo = vi.fn() as any;
    cambiarSedeActiva.mockClear();
    obtenerDisponibilidadDetalle.mockClear();
    estimarCola.mockClear();
    crearReserva.mockClear();
    crearReservaEnCola.mockClear();
    barberiaActiva.set(SEDE);

    await TestBed.configureTestingModule({
      imports: [ReservaWizardComponent],
      providers: [
        provideRouter([]),
        {
          provide: ServiciosService,
          useValue: {
            servicios,
            isLoading: isLoadingServicios,
            cargarServicios,
          },
        },
        {
          provide: CatalogoHibridoService,
          useValue: {
            catalogo,
            cargandoCatalogo,
            errorCatalogo,
            cargarCatalogo,
          },
        },
        {
          provide: ReservasService,
          useValue: {
            isLoading: isLoadingReservas,
            error: errorReservas,
            obtenerDisponibilidadDetalle,
            estimarCola,
            crearReserva,
            crearReservaEnCola,
          },
        },
        {
          provide: TenantService,
          useValue: {
            barberiaActiva,
            barberiasVinculadas,
            barberiaActivaId: () => barberiaActiva()?.id ?? null,
            nombreBarberiaActiva: () => barberiaActiva()?.nombre ?? '',
            cambiarSedeActiva,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ReservaWizardComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  function elegirBarberoYServicio(): void {
    component.elegirBarbero('barbero-1');
    component.toggleServicioHibrido('sb-1');
    fixture.detectChanges();
  }

  it('muestra en orden sede/barbería, barbero y servicio', () => {
    const texto = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(texto.indexOf('1 · Sede o barbería')).toBeGreaterThanOrEqual(0);
    expect(texto.indexOf('2 · Barbero')).toBeGreaterThan(texto.indexOf('1 · Sede o barbería'));
    // El paso 3 aparece al elegir barbero.
    elegirBarberoYServicio();
    const conBarbero = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(conBarbero.indexOf('3 · Servicios de Luis')).toBeGreaterThan(
      conBarbero.indexOf('2 · Barbero'),
    );
  });

  it('permite cambiar de sede desde el paso 1 y recarga el catálogo', () => {
    component.elegirSede('sede-2');
    expect(cambiarSedeActiva).toHaveBeenCalledWith('sede-2');
    expect(cargarCatalogo).toHaveBeenCalled();
    expect(cargarServicios).toHaveBeenCalled();
  });

  it('pregunta cola o hora después del servicio, sin opción preseleccionada', () => {
    elegirBarberoYServicio();
    expect(component.canProceed()).toBe(true);
    component.nextStep();
    fixture.detectChanges();

    expect(component.currentStep()).toBe(2);
    expect(component.modalidadElegida()).toBeNull();
    expect(component.canProceed()).toBe(false);
    const pregunta = document.body.querySelector('[data-testid="pregunta-modalidad"]');
    expect(pregunta).toBeTruthy();
    expect(pregunta?.textContent).toContain('¿Cola o hora específica?');
  });

  it('hora específica: usa el detalle, muestra solo libres y explica los bloqueos de cola', () => {
    elegirBarberoYServicio();
    component.nextStep();
    fixture.detectChanges();

    component.elegirHoraExacta();
    fixture.detectChanges();

    expect(obtenerDisponibilidadDetalle).toHaveBeenCalledWith(
      component.fechaSeleccionada,
      30,
      'barbero-1',
    );
    expect(component.slotsDisponibles()).toHaveLength(1);
    expect(component.bloqueosDisponibles()[0].motivo).toBe('COLA');
    const bloqueos = document.body.querySelector('[data-testid="horas-no-disponibles"]');
    expect(bloqueos?.textContent).toContain('Ocupado por la cola');

    component.slotSeleccionado.set('2027-01-05T14:00:00.000Z');
    expect(component.canProceed()).toBe(true);
    component.nextStep();
    fixture.detectChanges();

    expect(component.currentStep()).toBe(3);
    const resumen = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(resumen).toContain('Sede Principal');
    expect(resumen).toContain('Luis');
    expect(resumen).toContain('Corte clásico');
    expect(resumen).toContain('Duración estimada: 30 min');

    component.confirmarReserva();
    expect(crearReserva).toHaveBeenCalledWith(
      expect.objectContaining({
        barberoId: 'barbero-1',
        serviciosBarberoIds: ['sb-1'],
      }),
    );
  });

  it('cola: estima la hora, describe lo reservado y confirma en cola', () => {
    elegirBarberoYServicio();
    component.nextStep();
    fixture.detectChanges();

    component.elegirModoCola();
    fixture.detectChanges();

    expect(estimarCola).toHaveBeenCalledWith(component.fechaSeleccionada, 'barbero-1', 30);
    expect(component.canProceed()).toBe(true);
    const textoCola = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(textoCola).toContain('Tu servicio empieza aproximadamente a las 10:15');

    component.nextStep();
    fixture.detectChanges();
    const resumen = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(resumen).toContain('En cola, hora estimada 10:15');
    expect(resumen).toContain('Corte clásico');

    component.confirmarReserva();
    expect(crearReservaEnCola).toHaveBeenCalledWith(
      expect.objectContaining({
        barberoId: 'barbero-1',
        serviciosBarberoIds: ['sb-1'],
        precioTotalEsperado: 500,
      }),
    );
  });
});
