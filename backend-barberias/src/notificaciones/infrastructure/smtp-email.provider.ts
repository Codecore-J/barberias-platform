import { Injectable, Logger } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { type IEmailProvider, type MensajeEmail } from '../domain/port/email.provider.js';
import { plantillaHtml } from './email-plantilla.js';

/** Timeout de envío: un proveedor colgado no puede retener el proceso. */
export const TIMEOUT_ENVIO_MS = 15000;

export const SMTP_CONFIG = Symbol('SMTP_CONFIG');

export interface SmtpConfig {
  /** `SMTP_HOST`. Sin él el adaptador no se instancia. */
  host: string;
  /** `SMTP_PORT` (465 = SSL, 587 = STARTTLS). */
  port?: number;
  /** `SMTP_USER`. */
  user: string;
  /** `SMTP_PASS` (contraseña de aplicación). */
  pass: string;
  /** `EMAIL_FROM`. */
  from?: string;
}

const REMITENTE_POR_DEFECTO = 'proyectos3me@gmail.com';

@Injectable()
export class SmtpEmailProvider implements IEmailProvider {
  private readonly logger = new Logger(SmtpEmailProvider.name);

  constructor(private readonly config: SmtpConfig) {}

  async enviar(mensaje: MensajeEmail): Promise<void> {
    if (!this.config?.host || !this.config?.pass || !this.config?.user) {
      throw new Error('SmtpEmailProvider: faltan SMTP_HOST/SMTP_USER/SMTP_PASS en la configuración.');
    }

    const port = this.config.port ?? 465;
    const secure = port === 465;

    const transporter = nodemailer.createTransport({
      host: this.config.host,
      port,
      secure,
      auth: { user: this.config.user, pass: this.config.pass },
      connectionTimeout: TIMEOUT_ENVIO_MS,
      greetingTimeout: TIMEOUT_ENVIO_MS,
      socketTimeout: TIMEOUT_ENVIO_MS,
    });

    const from = this.config.from?.trim() || REMITENTE_POR_DEFECTO;

    try {
      await transporter.sendMail({
        from,
        to: mensaje.destinatario,
        subject: mensaje.asunto,
        html: plantillaHtml(mensaje),
      });
    } catch (error) {
      const detalle = error instanceof Error ? error.message : String(error);
      throw new Error(`SMTP rechazó el envío: ${detalle.slice(0, 200)}`);
    }

    this.logger.log(`[SMTP] enviado a ${mensaje.destinatario}: "${mensaje.asunto}"`);
  }
}