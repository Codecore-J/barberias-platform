import { Inject, Injectable, Logger } from '@nestjs/common';
import { type IEmailProvider, type MensajeEmail } from '../domain/port/email.provider.js';
import { plantillaHtml } from './email-plantilla.js';

/**
 * Fase 7 · adaptador de correo REAL contra Resend, con fetch nativo de Node.
 *
 * Sin SDK: una llamada HTTP, un timeout de 5 s y nada más (el mandato de
 * «cero dependencias pesadas»). La configuración llega por inyección desde el
 * `useFactory` de `NotificacionesModule`, que es quien lee las variables de
 * entorno: aquí dentro no se toca `process.env`, así el proveedor se prueba
 * montando el objeto de config a mano.
 */
export const RESEND_CONFIG = Symbol('RESEND_CONFIG');

export interface ResendConfig {
  /** `RESEND_API_KEY`. Sin ella el adaptador falla en lugar de fingir un envío. */
  apiKey: string;
  /** `EMAIL_FROM`. Resend exige un remitente verificado en el dominio. */
  from?: string;
}

export const RESEND_API_URL = 'https://api.resend.com/emails';

/** Timeout de envío: un proveedor colgado no puede retener el proceso. */
export const TIMEOUT_ENVIO_MS = 5000;

/**
 * Remitente de pruebas de Resend si `EMAIL_FROM` no está declarado.
 * Es `resend.dev`, no `resend.com`: el dominio `.dev` es el que Resend tiene
 * verificado para su sandbox. Con `.com` la API responde 422 (dominio no
 * verificado) y ningún correo sale, incluso con la API key correcta.
 */
const REMITENTE_POR_DEFECTO = 'onboarding@resend.dev';

@Injectable()
export class ResendEmailProvider implements IEmailProvider {
  private readonly logger = new Logger(ResendEmailProvider.name);

  private readonly url = RESEND_API_URL;

  constructor(@Inject(RESEND_CONFIG) private readonly config: ResendConfig) {}

  async enviar(mensaje: MensajeEmail): Promise<void> {
    if (!this.config?.apiKey) {
      throw new Error('ResendEmailProvider: falta RESEND_API_KEY en la configuración.');
    }

    const respuesta = await fetch(this.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.config.from?.trim() || REMITENTE_POR_DEFECTO,
        to: [mensaje.destinatario],
        subject: mensaje.asunto,
        html: plantillaHtml(mensaje),
      }),
      signal: AbortSignal.timeout(TIMEOUT_ENVIO_MS),
    });

    if (!respuesta.ok) {
      const detalle = await respuesta.text().catch(() => '');
      throw new Error(
        `Resend rechazó el envío (${respuesta.status}): ${detalle.slice(0, 200)}`,
      );
    }

    this.logger.log(`[Resend] enviado a ${mensaje.destinatario}: "${mensaje.asunto}"`);
  }
}