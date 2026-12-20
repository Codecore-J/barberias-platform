import { Injectable, Logger } from '@nestjs/common';
import { type ISmsProvider, type MensajeSms } from '../domain/port/sms.provider.js';

/**
 * Adaptador local de SMS: escribe el mensaje en el log con el mismo formato
 * que usaría el proveedor real (`[SMS Mock] Enviando a 809...: "..."`) para
 * poder probar el registro sin gastar SMS ni tener credenciales.
 */
@Injectable()
export class MockSmsProvider implements ISmsProvider {
  private readonly logger = new Logger(MockSmsProvider.name);

  async enviar({ telefono, texto }: MensajeSms): Promise<void> {
    this.logger.log(`[SMS Mock] Enviando a ${telefono}: "${texto}"`);
  }
}
