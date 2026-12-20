import { Inject, Injectable, Logger } from '@nestjs/common';
import { type ISmsProvider, type MensajeSms } from '../domain/port/sms.provider.js';
import { normalizarTelefonoSms, TIMEOUT_SMS_MS } from './twilio-sms.provider.js';

/**
 * Adaptador SMS genérico por HTTP para gateways distintos de Twilio
 * (`SMS_PROVIDER=http`): POST JSON `{ to, from, text }` con Bearer token.
 */
export const SMS_HTTP_CONFIG = Symbol('SMS_HTTP_CONFIG');

export interface SmsHttpConfig {
  /** `SMS_API_URL`: endpoint del gateway. */
  apiUrl: string;
  /** `SMS_API_TOKEN`: token de la API, viaja como Bearer. */
  token: string;
  /** `SMS_FROM`: remitente opcional que el gateway pueda exigir. */
  from?: string;
}

@Injectable()
export class HttpSmsProvider implements ISmsProvider {
  private readonly logger = new Logger(HttpSmsProvider.name);

  constructor(@Inject(SMS_HTTP_CONFIG) private readonly config: SmsHttpConfig) {}

  async enviar({ telefono, texto }: MensajeSms): Promise<void> {
    if (!this.config?.apiUrl || !this.config?.token) {
      throw new Error(
        'HttpSmsProvider: faltan SMS_API_URL o SMS_API_TOKEN en la configuración.',
      );
    }

    const destino = normalizarTelefonoSms(telefono);
    const respuesta = await fetch(this.config.apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: destino,
        from: this.config.from,
        text: texto,
      }),
      signal: AbortSignal.timeout(TIMEOUT_SMS_MS),
    });

    if (!respuesta.ok) {
      const detalle = await respuesta.text().catch(() => '');
      throw new Error(
        `SMS API rechazó el envío (${respuesta.status}): ${detalle.slice(0, 200)}`,
      );
    }

    this.logger.log(`[SMS] entregado a ${destino}`);
  }
}
