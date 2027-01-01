import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY } from 'rxjs';
import { RegisterComponent } from './register.component';
import { AuthService } from '../auth.service';

/**
 * El alta no debe quedarse muda cuando el formulario está incompleto.
 *
 * Antes, pulsar «Crear cuenta» con campos vacíos no marcaba los controles como
 * tocados y, como los avisos solo se pintan con `touched`, la pantalla no
 * mostraba nada. Ahora el envío inválido marca todo y muestra los mensajes en
 * español, sin llamar al backend.
 */
describe('RegisterComponent · validación visible', () => {
  let fixture: ComponentFixture<RegisterComponent>;
  let auth: AuthService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RegisterComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(RegisterComponent);
    auth = TestBed.inject(AuthService);
    fixture.detectChanges();
  });

  it('ROJO: pulsar Crear cuenta en vacío muestra los avisos y no llama al backend', () => {
    const espia = vi.spyOn(auth, 'register').mockReturnValue(EMPTY);

    fixture.componentInstance.onSubmit();
    fixture.detectChanges();

    expect(espia).not.toHaveBeenCalled();
    expect(fixture.componentInstance.registerForm.get('nombreCompleto')?.touched).toBe(true);
    expect(fixture.componentInstance.registerForm.get('correo')?.touched).toBe(true);
    expect(fixture.componentInstance.registerForm.get('password')?.touched).toBe(true);
    const texto = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(texto).toContain('El nombre debe tener al menos 3 caracteres.');
    expect(texto).toContain('Ingresa un correo válido.');
    expect(texto).toContain('Mínimo 8 caracteres, con letra y número.');
  });
});
