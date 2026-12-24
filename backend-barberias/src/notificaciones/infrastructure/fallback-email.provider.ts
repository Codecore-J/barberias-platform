import { Injectable, Logger } from '@nestjs/common';
import { type IEmailProvider, type MensajeEmail } from '../domain/port/email.provider.js';

export interface ProveedorConNombre {
  nombre: string;
  provider: IEmailProvider;
}

/**
 * Proveedor de correo con cadena de respaldo (Pieza 2).
 *
 * Intenta los proveedores en orden. Si uno falla, registra el error (sin
 * exponer claves) y pasa al siguiente. Solo lanza si TODOS fallan.
 * Cada intento tiene un reintento corto para absorber fallos transitorios.
 */
@Injectable()
export class FallbackEmailProvider implements IEmailProvider {
  private readonly logger = new Logger(FallbackEmailProvider.name);

  constructor(private readonly proveedores: ProveedorConNombre[]) {}

  async enviar(mensaje: MensajeEmail): Promise<void> {
    if (this.proveedores.length === 0) {
      throw new Error('FallbackEmailProvider: no hay proveedores configurados.');
    }

    const errores: string[] = [];

    for (const { nombre, provider } of this.proveedores) {
      for (let intento = 1; intento <= 2; intento++) {
        try {
          await provider.enviar(mensaje);
          this.logger.log(`[correo] enviado por ${nombre} (intento ${intento}).`);
          return;
        } catch (error) {
          const detalle = error instanceof Error ? error.message : String(error);
          this.logger.warn(
            `[correo] ${nombre} fallo (intento ${intento}): ${detalle.slice(0, 200)}`,
          );
          if (intento === 2) {
            errores.push(`${nombre}: ${detalle.slice(0, 120)}`);
          }
        }
      }
    }

    throw new Error(
      `Todos los proveedores de correo fallaron: ${errores.join(' | ')}`,
    );
  }

  /** Lista de nombres de proveedores configurados, para diagnóstico. */
  nombres(): string[] {
    return this.proveedores.map((p) => p.nombre);
  }

  /** Prueba cada proveedor en orden y reporta cuál respondió. */
  async probar(
    destinatario: string,
  ): Promise<{ ok: boolean; proveedor: string | null; errores: string[] }> {
    const errores: string[] = [];
    for (const { nombre, provider } of this.proveedores) {
      try {
        await provider.enviar({
          destinatario,
          asunto: 'Diagnóstico de correo · Imperial Barbers',
          cuerpo: 'Prueba de envío.',
        });
        return { ok: true, proveedor: nombre, errores };
      } catch (error) {
        const detalle = error instanceof Error ? error.message : String(error);
        errores.push(`${nombre}: ${detalle.slice(0, 120)}`);
      }
    }
    return { ok: false, proveedor: null, errores };
  }
}
