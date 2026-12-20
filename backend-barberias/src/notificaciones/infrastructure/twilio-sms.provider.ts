import { Inject, Injectable, Logger } from '@nestjs/common';
import { type ISmsProvider, type MensajeSms } from '../domain/port/sms.provider.js';

/**
 * Adaptador SMS real con Twilio Messages API, sin SDK: POST con Basic Auth
 * (`AccountSid:AuthToken`) y cuerpo `application/x-www-form-urlencoded`.
 */
export const TWILIO_CONFIG = Symbol('TWILIO_CONFIG');

export interface TwilioConfig {
  /** `TWILIO_ACCOUNT_SID`. */
  accountSid: string;
  /** `TWILIO_AUTH_TOKEN`. */
  authToken: string;
  /** `TWILIO_FROM`: número emisor en formato E.164 (p. ej. `+14155550100`). */
  from: string;
}

/** Timeout de envío: un proveedor colgado no debe retener la petición. */
export const TIMEOUT_SMS_MS = 5000;

/**
 * Normaliza el teléfono al formato E.164 que exigen Twilio y los gateways SMS:
 * 10 dígitos locales dominicanos → `+1` + los 10 dígitos; 11 dígitos que ya
 * empiezan por 1 → `+` + los dígitos; un número con `+` viaja tal cual.
 */
export function normalizarTelefonoSms(telefono: string): string {
  const digitos = (telefono ?? '').replace(/\D/g, '');
  if (digitos.length === 10) {
    return `+1${digitos}`;
  }
  if (digitos.length === 11 && digitos.startsWith('1')) {
    return `+${digitos}`;
  }
  return (telefono ?? '').trim().startsWith('+') ? telefono.trim() : telefono;
}

@Injectable()
export class TwilioSmsProvider implements ISmsProvider {
  private readonly logger = new Logger(TwilioSmsProvider.name);

  constructor(@Inject(TWILIO_CONFIG) private readonly config: TwilioConfig) {}

  async enviar({ telefono, texto }: MensajeSms): Promise<void> {
    if (!this.config?.accountSid || !this.config?.authToken || !this.config?.from) {
      throw new Error(
        'TwilioSmsProvider: faltan TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN o TWILIO_FROM en la configuración.',
      );
    }

    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(this.config.accountSid)}/Messages.json`;
    const credenciales = Buffer.from(
      `${this.config.accountSid}:${this.config.authToken}`,
    ).toString('base64');

    const cuerpo = new URLSearchParams({
      To: normalizarTelefonoSms(telefono),
      From: this.config.from,
      Body: texto,
    });

    const respuesta = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credenciales}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: cuerpo.toString(),
      signal: AbortSignal.timeout(TIMEOUT_SMS_MS),
    });

    if (!respuesta.ok) {
      const detalle = await respuesta.text().catch(() => '');
      throw new Error(
        `Twilio rechazó el envío SMS (${respuesta.status}): ${detalle.slice(0, 200)}`,
      );
    }

    this.logger.log(`[SMS] entregado a ${normalizarTelefonoSms(telefono)}`);
  }
}
