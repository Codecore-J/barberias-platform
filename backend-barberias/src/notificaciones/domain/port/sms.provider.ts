/**
 * Canal SMS (ports & adapters).
 *
 * Mismo contrato que WhatsApp y correo: el dominio pide «envía este texto a
 * este número» y el adaptador decide el proveedor real (Twilio u otro gateway
 * HTTP). El Mock escribe en el log para desarrollo local sin costo.
 */
export const SMS_PROVIDER = Symbol('ISmsProvider');

export interface MensajeSms {
  /** Teléfono del destinatario tal como está registrado en `usuarios.telefono`. */
  telefono: string;
  texto: string;
}

export interface ISmsProvider {
  enviar(mensaje: MensajeSms): Promise<void>;
}
