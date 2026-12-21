import { Injectable, Logger } from '@nestjs/common';
import { type IEmailProvider, type MensajeEmail } from '../domain/port/email.provider.js';
import { plantillaHtml } from './email-plantilla.js';

/** Endpoint HTTPS de Brevo (puerto 443, no bloqueado por Render). */
export const BREVO_API_URL = 'https://api.brevo.com/v3/smtp/email';

/** Timeout de envío: un proveedor colgado no puede retener el proceso. */
export const TIMEOUT_ENVIO_MS = 10000;

export const BREVO_CONFIG = Symbol('BREVO_CONFIG');

export interface BrevoConfig {
  /** `BREVO_API_KEY`. Sin ella el adaptador falla en lugar de fingir un envío. */
  apiKey: string;
  /** `EMAIL_FROM`. Formato `Nombre <email>` o solo `email`. */
  from?: string;
}

const REMITENTE_POR_DEFECTO_NOMBRE = 'Barberias Platform';
const REMITENTE_POR_DEFECTO_EMAIL = 'proyectos3me@gmail.com';

interface SenderParseado {
  name?: string;
  email: string;
}

/** Extrae nombre y email de `EMAIL_FROM` (formato `Nombre <email>` o solo email). */
function parsearRemitente(from?: string): SenderParseado {
  const texto = from?.trim();
  if (!texto) {
    return { name: REMITENTE_POR_DEFECTO_NOMBRE, email: REMITENTE_POR_DEFECTO_EMAIL };
  }
  const match = texto.match(/^(.*?)\s*<([^>]+)>\s*$/);
  if (match) {
    const name = match[1].trim();
    const email = match[2].trim();
    return { name: name || undefined, email };
  }
  return { email: texto };
}

@Injectable()
export class BrevoEmailProvider implements IEmailProvider {
  private readonly logger = new Logger(BrevoEmailProvider.name);

  private readonly url = BREVO_API_URL;

  constructor(private readonly config: BrevoConfig) {}

  async enviar(mensaje: MensajeEmail): Promise<void> {
    if (!this.config?.apiKey) {
      throw new Error('BrevoEmailProvider: falta BREVO_API_KEY en la configuración.');
    }

    const sender = parsearRemitente(this.config.from);

    let respuesta: Response;
    try {
      respuesta = await fetch(this.url, {
        method: 'POST',
        headers: {
          'api-key': this.config.apiKey,
          'Content-Type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({
          sender,
          to: [{ email: mensaje.destinatario }],
          subject: mensaje.asunto,
          htmlContent: plantillaHtml(mensaje),
        }),
        signal: AbortSignal.timeout(TIMEOUT_ENVIO_MS),
      });
    } catch (error) {
      const detalle = error instanceof Error ? error.message : String(error);
      throw new Error(`Brevo no respondió: ${detalle.slice(0, 200)}`);
    }

    if (!respuesta.ok) {
      const detalle = await respuesta.text().catch(() => '');
      throw new Error(
        `Brevo rechazó el envío (${respuesta.status}): ${detalle.slice(0, 200)}`,
      );
    }

    this.logger.log(`[Brevo] enviado a ${mensaje.destinatario}: "${mensaje.asunto}"`);
  }
}