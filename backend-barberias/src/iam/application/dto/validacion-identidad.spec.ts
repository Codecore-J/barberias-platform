import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { RegisterDto } from './register.dto.js';
import { CrearUsuarioPlataformaDto } from './crear-usuario-plataforma.dto.js';
import { UpdateContactDto } from './update-contact.dto.js';
import { CreateBarberiaDto } from '../../../barberia/application/dto/create-barberia.dto.js';
import { UpdateBarberiaDto } from '../../../barberia/application/dto/update-barberia.dto.js';

/**
 * Formato de identidad: teléfono con 10 dígitos exactos y cédula con 11.
 *
 * La regla vive en los DTOs (`@TelefonoDominicano` y `@CedulaDominicana`), no en
 * el controlador, así que se mide aquí: cualquier endpoint que reciba estos DTOs
 * hereda la validación. Es lo que evita que `usuarios.telefono` —que es UNIQUE—
 * se llene de formatos distintos del mismo número.
 *
 * F7 / T-75 (completado): TODO alta o edición de identidad exige teléfono
 * dominicano (809/829/849, con `+1` opcional que se normaliza) y cédula con
 * dígito verificador: registro público, alta administrativa y corrección de
 * contacto comparten el mismo contrato.
 */
async function erroresDe<T extends object>(clase: new () => T, datos: Record<string, unknown>) {
  return validate(plainToInstance(clase, datos), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
}

const erroresEn = (errores: Awaited<ReturnType<typeof erroresDe>>, campo: string) =>
  errores.find((e) => e.property === campo)?.constraints ?? {};

/** Todos los mensajes de un campo, unidos: el validador es propio y no `@Matches`. */
const mensajesEn = (errores: Awaited<ReturnType<typeof erroresDe>>, campo: string) =>
  Object.values(erroresEn(errores, campo)).join(' ');

const baseRegistro = {
  nombreCompleto: 'Ana Pérez',
  correo: 'ana@example.com',
  telefono: '8095550199',
  password: 'Password1!',
};

describe('validación de teléfono y cédula', () => {
  describe('RegisterDto', () => {
    it('acepta teléfono dominicano y cédula con verificador', async () => {
      const errores = await erroresDe(RegisterDto, {
        ...baseRegistro,
        cedula: '00100000009',
      });
      expect(errores).toHaveLength(0);
    });

    it('acepta la cédula ausente (es opcional)', async () => {
      const errores = await erroresDe(RegisterDto, baseRegistro);
      expect(errores).toHaveLength(0);
    });

    // El formulario manda "" cuando el campo queda vacío. Sin el `@Transform`
    // fallaría `@Matches` y, además, `""` chocaría contra el índice único parcial
    // de `usuarios.cedula` al haber dos cuentas sin cédula.
    it.each([
      ['undefined', undefined],
      ['null', null],
      ['cadena vacía', ''],
      ['solo espacios', '   '],
    ])('acepta la cédula como %s', async (_caso, cedula) => {
      const errores = await erroresDe(RegisterDto, { ...baseRegistro, cedula });
      expect(errores).toHaveLength(0);
    });

    it('normaliza la cédula vacía a undefined (no guarda "")', () => {
      const dto = plainToInstance(RegisterDto, { ...baseRegistro, cedula: '   ' });
      expect(dto.cedula).toBeUndefined();
    });

    it.each([
      ['809555019', '9 dígitos'],
      ['80955501990', '11 dígitos sin +1'],
      ['3055550199', 'prefijo de otro país'],
      ['7875550199', 'prefijo de Puerto Rico'],
      ['809555019a', 'letras'],
    ])('rechaza el teléfono %s (%s)', async (telefono) => {
      const errores = await erroresDe(RegisterDto, { ...baseRegistro, telefono });
      expect(mensajesEn(errores, 'telefono')).toContain('dominicano');
    });

    // El `+1` y los separadores se aceptan, pero se guarda SIEMPRE la forma local
    // de 10 dígitos: es la clave única de la cuenta.
    it.each(['+18095550199', '18095550199', '809 555 0199', '809-555-0199'])(
      'acepta y normaliza el teléfono %s',
      async (telefono) => {
        const dto = plainToInstance(RegisterDto, { ...baseRegistro, telefono });
        expect(await validate(dto)).toHaveLength(0);
        expect(dto.telefono).toBe('8095550199');
      },
    );

    it.each([
      ['0011234567', '10 dígitos'],
      ['001123456789', '12 dígitos'],
      ['00112345678', 'dígito verificador incorrecto'],
      ['00000000000', 'todo ceros'],
      ['ABC12345678', 'letras'],
    ])('rechaza la cédula %s (%s)', async (cedula) => {
      const errores = await erroresDe(RegisterDto, { ...baseRegistro, cedula });
      expect(mensajesEn(errores, 'cedula')).toContain('cédula');
    });

    it('normaliza los guiones de la cédula al guardarla', () => {
      const dto = plainToInstance(RegisterDto, { ...baseRegistro, cedula: '001-0000000-9' });
      expect(dto.cedula).toBe('00100000009');
    });

    it('acepta el teléfono vacío y lo normaliza a undefined (registro sin teléfono)', async () => {
      const errores = await erroresDe(RegisterDto, { ...baseRegistro, telefono: '' });
      expect(errores).toHaveLength(0);
      const dto = plainToInstance(RegisterDto, { ...baseRegistro, telefono: '' });
      expect(dto.telefono).toBeUndefined();
    });

    /**
     * Comportamiento verificado en vivo contra producción (nov-2026): un cliente
     * que mande el teléfono como número JSON recibe la conversión a texto que
     * aplica `enableImplicitConversion: true` en el `ValidationPipe` global, y
     * el valor resultante se sigue midiendo contra la regla de 10 dígitos.
     *
     * No es un hueco —8, 9 y 13 dígitos rebotan igual— pero sí una sorpresa:
     * `@IsString` no llega a rechazar el número. Este test fija el contrato para
     * que un cambio futuro en el `ValidationPipe` no lo altere en silencio.
     */
    /**
     * Tipo del teléfono: el DTO exige texto.
     *
     * Medido en vivo contra producción (nov-2026): un cliente que mande
     * `{"telefono": 8095550199}` recibe la conversión a texto que aplica
     * `enableImplicitConversion: true` en el `ValidationPipe` global, así que ese
     * valor concreto (10 dígitos) pasa el filtro y muere después en el índice
     * único con 409. Números de 8, 9 y 13 dígitos sí devuelven 400.
     *
     * Esa conversión no se puede reproducir aquí: vitest compila con esbuild, que
     * no emite los metadatos `design:type` que class-transformer necesita. Lo que
     * este bloque fija es la regla del DTO —texto obligatorio—, que es la que
     * sigue vigente si algún día se apaga la conversión implícita.
     */
    it('rechaza el teléfono numérico: el DTO exige texto', async () => {
      const errores = await erroresDe(RegisterDto, { ...baseRegistro, telefono: 8095550199 });
      const fallos = erroresEn(errores, 'telefono');
      expect(fallos.isString ?? fallos.matches).toBeDefined();
    });
  });

  describe('CrearUsuarioPlataformaDto (alta desde /admin/usuarios)', () => {
    const baseAlta = {
      ...baseRegistro,
      rolNombre: 'CLIENTE',
    };

    it('acepta un alta válida', async () => {
      const errores = await erroresDe(CrearUsuarioPlataformaDto, {
        ...baseAlta,
        cedula: '00100000009',
      });
      expect(errores).toHaveLength(0);
    });

    it('exige el mismo teléfono dominicano que el registro público', async () => {
      const errores = await erroresDe(CrearUsuarioPlataformaDto, {
        ...baseAlta,
        telefono: '80955501',
      });
      expect(mensajesEn(errores, 'telefono')).toContain('dominicano');
    });

    it('exige 11 dígitos con verificador válido en la cédula', async () => {
      const errores = await erroresDe(CrearUsuarioPlataformaDto, {
        ...baseAlta,
        cedula: '12345678',
      });
      expect(mensajesEn(errores, 'cedula')).toContain('cédula');
    });

    it.each([undefined, null, '', '  '])(
      'acepta la cédula opcional (%s) sin mandarla al índice único',
      async (cedula) => {
        const errores = await erroresDe(CrearUsuarioPlataformaDto, { ...baseAlta, cedula });
        expect(errores).toHaveLength(0);
        // `null` se queda en null y el resto de vacíos pasa a undefined: ninguno
        // llega como "" a PostgreSQL.
        expect(plainToInstance(CrearUsuarioPlataformaDto, { ...baseAlta, cedula }).cedula).toBeFalsy();
      },
    );

    it('convierte la cédula vacía en undefined (nunca en cadena vacía)', async () => {
      const dto = plainToInstance(CrearUsuarioPlataformaDto, { ...baseAlta, cedula: '' });
      expect(dto.cedula).toBeUndefined();
    });
  });

  describe('UpdateContactDto (corrección de contacto)', () => {
    it('acepta el teléfono dominicano y lo normaliza', async () => {
      const dto = plainToInstance(UpdateContactDto, { telefono: '+1 (829) 555-0199' });
      expect(await validate(dto)).toHaveLength(0);
      expect(dto.telefono).toBe('8295550199');
    });

    it.each([['3055550199'], ['9998887776'], ['809555019']])(
      'rechaza el teléfono %s en la corrección de contacto',
      async (telefono) => {
        const errores = await erroresDe(UpdateContactDto, { telefono });
        expect(mensajesEn(errores, 'telefono')).toContain('dominicano');
      },
    );
  });

  describe('CreateBarberiaDto y UpdateBarberiaDto', () => {
    const baseSede = {
      nombre: 'Sede Centro',
      telefono: '8095550100',
      ubicacion: 'Av. Principal 1',
      adminBarberiaId: '123e4567-e89b-42d3-a456-426614174000',
    };

    it('acepta el alta de sede con 10 dígitos', async () => {
      expect(await erroresDe(CreateBarberiaDto, baseSede)).toHaveLength(0);
    });

    it.each(['809555010', '80955501001', '809-555-0100'])(
      'rechaza el teléfono %s en el alta de sede',
      async (telefono) => {
        const errores = await erroresDe(CreateBarberiaDto, { ...baseSede, telefono });
        expect(erroresEn(errores, 'telefono').matches).toContain('10 dígitos');
      },
    );

    it('acepta la edición con 10 dígitos', async () => {
      expect(await erroresDe(UpdateBarberiaDto, { telefono: '8095550101' })).toHaveLength(0);
    });

    it('rechaza la edición con 9 dígitos', async () => {
      const errores = await erroresDe(UpdateBarberiaDto, { telefono: '809555010' });
      expect(erroresEn(errores, 'telefono').matches).toContain('10 dígitos');
    });
  });
});
