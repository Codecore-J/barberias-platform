import { Logger, Module } from '@nestjs/common';
import { EMAIL_PROVIDER } from '../domain/port/email.provider.js';
import { WHATSAPP_PROVIDER } from '../domain/port/whatsapp.provider.js';
import { SMS_PROVIDER } from '../domain/port/sms.provider.js';
import { MockEmailProvider } from './mock-email.provider.js';
import { MockWhatsAppProvider } from './mock-whatsapp.provider.js';
import { HttpWhatsAppProvider } from './http-whatsapp.provider.js';
import { ResendEmailProvider } from './resend-email.provider.js';
import { SmtpEmailProvider } from './smtp-email.provider.js';
import { BrevoEmailProvider } from './brevo-email.provider.js';
import { FallbackEmailProvider, type ProveedorConNombre } from './fallback-email.provider.js';
import { MockSmsProvider } from './mock-sms.provider.js';
import { TwilioSmsProvider } from './twilio-sms.provider.js';
import { HttpSmsProvider } from './http-sms.provider.js';

const logger = new Logger('NotificacionesAdaptadoresModule');

/**
 * V2.1 · Los dos adaptadores de entrega, aislados del resto del grafo.
 *
 * La selección es consciente: si falta la API key se avisa en el arranque para
 * que nadie crea que está enviando de verdad.
 *
 *  - `BREVO_API_KEY` → correo REAL vía Brevo (HTTPS 443, funciona en Render);
 *    tiene prioridad sobre SMTP/Resend.
 *  - `SMTP_HOST` + `SMTP_PASS` → correo REAL vía SMTP (nodemailer); queda como
 *    alternativa si Brevo no está definido.
 *  - `RESEND_API_KEY` → correo REAL vía Resend; si no hay ni Brevo ni SMTP.
 *  - Sin ninguna credencial → MockEmailProvider (solo log).
 *  - `WHATSAPP_API_URL` + `WHATSAPP_API_TOKEN` → WhatsApp REAL por HTTP; si
 *    falta alguno de los dos, Mock.
 *  - `SMS_PROVIDER=twilio` (por defecto) + `TWILIO_ACCOUNT_SID`,
 *    `TWILIO_AUTH_TOKEN` y `TWILIO_FROM` → SMS REAL con Twilio. Con
 *    `SMS_PROVIDER=http` + `SMS_API_URL` + `SMS_API_TOKEN` (+ `SMS_FROM`
 *    opcional) → gateway HTTP genérico. Sin credenciales → MockSmsProvider.
 */
@Module({
  providers: [
    {
      provide: EMAIL_PROVIDER,
      useFactory: () => {
        const from = process.env.EMAIL_FROM;
        const cadena: ProveedorConNombre[] = [];

        // 1) Brevo (prioritario)
        const brevoApiKey = process.env.BREVO_API_KEY;
        if (brevoApiKey) {
          cadena.push({ nombre: 'Brevo', provider: new BrevoEmailProvider({ apiKey: brevoApiKey, from }) });
        }

        // 2) Resend (respaldo)
        const resendApiKey = process.env.RESEND_API_KEY;
        if (resendApiKey) {
          cadena.push({ nombre: 'Resend', provider: new ResendEmailProvider({ apiKey: resendApiKey, from }) });
        }

        // 3) SMTP / Gmail con contraseña de aplicación (último respaldo)
        const smtpHost = process.env.SMTP_HOST;
        const smtpPass = process.env.SMTP_PASS;
        const smtpUser = process.env.SMTP_USER;
        const smtpPort = process.env.SMTP_PORT;
        if (smtpHost && smtpPass) {
          if (!smtpUser) {
            logger.warn('SMTP_HOST/SMTP_PASS presentes sin SMTP_USER: se usará SMTP_USER por defecto.');
          }
          cadena.push({
            nombre: 'SMTP',
            provider: new SmtpEmailProvider({
              host: smtpHost,
              port: smtpPort ? Number(smtpPort) : undefined,
              user: smtpUser ?? '',
              pass: smtpPass,
              from,
            }),
          });
        }

        if (cadena.length === 0) {
          logger.log('Ningún proveedor de correo configurado: se usa MockEmailProvider (solo log).');
          return new MockEmailProvider();
        }

        if (cadena.length === 1) {
          logger.log(`Correo: ${cadena[0].nombre} (único proveedor configurado).`);
          return cadena[0].provider;
        }

        logger.log(`Cadena de correo: ${cadena.map((p) => p.nombre).join(' -> ')}`);
        return new FallbackEmailProvider(cadena);
      },
    },
    {
      provide: WHATSAPP_PROVIDER,
      useFactory: () => {
        const apiUrl = process.env.WHATSAPP_API_URL;
        const token = process.env.WHATSAPP_API_TOKEN;

        if (apiUrl && token) {
          return new HttpWhatsAppProvider({ apiUrl, token });
        }

        logger.log(
          'WHATSAPP_API_URL/WHATSAPP_API_TOKEN no definidos: WhatsApp sale por MockWhatsAppProvider (solo log).',
        );
        return new MockWhatsAppProvider();
      },
    },
    {
      provide: SMS_PROVIDER,
      useFactory: () => {
        const proveedor = (process.env.SMS_PROVIDER ?? 'twilio').trim().toLowerCase();

        if (proveedor === 'http' || proveedor === 'generic') {
          const apiUrl = process.env.SMS_API_URL;
          const token = process.env.SMS_API_TOKEN;

          if (apiUrl && token) {
            return new HttpSmsProvider({ apiUrl, token, from: process.env.SMS_FROM });
          }

          logger.log(
            'SMS_PROVIDER=http sin SMS_API_URL/SMS_API_TOKEN: SMS sale por MockSmsProvider (solo log).',
          );
          return new MockSmsProvider();
        }

        if (proveedor !== 'twilio') {
          logger.warn(
            `SMS_PROVIDER desconocido (${proveedor}): SMS sale por MockSmsProvider (solo log).`,
          );
          return new MockSmsProvider();
        }

        const accountSid = process.env.TWILIO_ACCOUNT_SID;
        const authToken = process.env.TWILIO_AUTH_TOKEN;
        const from = process.env.TWILIO_FROM;

        if (accountSid && authToken && from) {
          return new TwilioSmsProvider({ accountSid, authToken, from });
        }

        logger.log(
          'TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN/TWILIO_FROM no definidos: SMS sale por MockSmsProvider (solo log).',
        );
        return new MockSmsProvider();
      },
    },
  ],
  exports: [EMAIL_PROVIDER, WHATSAPP_PROVIDER, SMS_PROVIDER],
})
export class NotificacionesAdaptadoresModule {}