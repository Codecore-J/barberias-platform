import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import * as webpush from 'web-push';
import { PrismaService } from '../../shared/prisma/prisma.service.js';

export interface SuscripcionPushDto {
  endpoint: string;
  keys?: {
    p256dh?: string;
    auth?: string;
  };
}

export interface AvisoPush {
  titulo: string;
  cuerpo: string;
  tipo?: string;
  url?: string;
}

/**
 * Push real (Web Push + VAPID).
 *
 * Sin las tres variables de entorno (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
 * `VAPID_SUBJECT`) el servicio queda inactivo y lo informa en el log: el
 * sondeo con la app abierta sigue funcionando, pero no se pueden entregar
 * notificaciones con la app cerrada. Las claves se generan con
 * `npx web-push generate-vapid-keys`.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private readonly publicKey = (process.env.VAPID_PUBLIC_KEY ?? '').trim();
  private readonly privateKey = (process.env.VAPID_PRIVATE_KEY ?? '').trim();
  private readonly subject =
    (process.env.VAPID_SUBJECT ?? 'mailto:avisos@imperialbarbers.local').trim() || 'mailto:avisos@imperialbarbers.local';
  private activo: boolean;

  constructor(private readonly prisma: PrismaService) {
    this.activo = Boolean(this.publicKey && this.privateKey);
    if (this.activo) {
      try {
        webpush.setVapidDetails(this.subject, this.publicKey, this.privateKey);
      } catch (error) {
        this.logger.error(
          `Claves VAPID inválidas: ${error instanceof Error ? error.message : String(error)}`,
        );
        this.activo = false;
      }
    } else {
      this.logger.warn(
        'Push desactivado: faltan VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY en el entorno.',
      );
    }
  }

  configurado(): boolean {
    return this.activo;
  }

  clavePublica(): string | null {
    return this.activo ? this.publicKey : null;
  }

  async suscribir(usuarioId: string, dto: SuscripcionPushDto) {
    const endpoint = (dto?.endpoint ?? '').trim();
    const p256dh = (dto?.keys?.p256dh ?? '').trim();
    const auth = (dto?.keys?.auth ?? '').trim();

    if (!endpoint || !endpoint.startsWith('https://')) {
      throw new BadRequestException('La suscripción push no tiene un endpoint válido.');
    }
    if (!p256dh || !auth) {
      throw new BadRequestException('La suscripción push no tiene las claves p256dh/auth.');
    }
    if (endpoint.length > 2000 || p256dh.length > 255 || auth.length > 255) {
      throw new BadRequestException('La suscripción push es demasiado grande.');
    }

    // El endpoint es único: si este navegador cambia de cuenta, la fila se
    // reasigna al usuario que acaba de conceder el permiso.
    return this.prisma.suscripcionPush.upsert({
      where: { endpoint },
      create: { usuarioId, endpoint, p256dh, auth },
      update: { usuarioId, p256dh, auth },
      select: { id: true, endpoint: true },
    });
  }

  async desuscribir(usuarioId: string, endpoint: string) {
    const limpio = (endpoint ?? '').trim();
    if (!limpio) return { eliminadas: 0 };
    const resultado = await this.prisma.suscripcionPush.deleteMany({
      where: { usuarioId, endpoint: limpio },
    });
    return { eliminadas: resultado.count };
  }

  tituloDe(tipo?: string): string {
    const titulos: Record<string, string> = {
      RESERVA_CREADA: 'Reserva registrada',
      RESERVA_PENDIENTE: 'Nueva reserva pendiente',
      PROPUESTA_CITA: 'Nueva propuesta de cita',
      COLA_ENTRADA: 'Estás en cola',
      COLA_CAMBIO_HORA: 'Cambió tu hora en cola',
      COLA_PROXIMO: 'Tu turno está por empezar',
      RESERVA_ASIGNADA: 'Cita asignada',
      RESERVA_CONFIRMADA: 'Reserva confirmada',
      RESERVA_CANCELADA: 'Reserva cancelada',
      RESERVA_EXPIRADA: 'Reserva expirada',
      RECORDATORIO_CITA: 'Recordatorio de cita',
      RESERVA_RECORDATORIO: 'Recordatorio de cita',
      PAGO_REGISTRADO: 'Pago registrado',
      PAGO_ANULADO: 'Pago anulado',
      CUENTA_SUSPENDIDA: 'Cuenta suspendida',
      CUENTA_REACTIVADA: 'Cuenta reactivada',
    };
    return (tipo && titulos[tipo]) || 'Imperial Barbers';
  }

  urlDe(tipo?: string): string {
    if (tipo === 'RESERVA_PENDIENTE' || tipo === 'RESERVA_ASIGNADA') return '/admin/agenda';
    if (tipo === 'PROPUESTA_CITA') return '/admin/propuestas-horario';
    if (tipo === 'PAGO_REGISTRADO' || tipo === 'PAGO_ANULADO') return '/admin/tickets';
    if (tipo?.startsWith('RESERVA_') || tipo?.includes('RECORDATORIO') || tipo?.startsWith('COLA_')) return '/reservas/mis-reservas';
    return '/';
  }

  async enviarAUsuario(usuarioId: string, aviso: AvisoPush): Promise<void> {
    if (!this.activo) return;

    let suscripciones: { endpoint: string; p256dh: string; auth: string }[];
    try {
      suscripciones = await this.prisma.suscripcionPush.findMany({
        where: { usuarioId },
        select: { endpoint: true, p256dh: true, auth: true },
      });
    } catch (error) {
      this.logger.warn(
        `No se pudieron leer las suscripciones push: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }

    if (suscripciones.length === 0) return;

    const payload = JSON.stringify({
      titulo: aviso.titulo,
      cuerpo: aviso.cuerpo,
      tipo: aviso.tipo ?? null,
      url: aviso.url ?? '/',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
    });

    await Promise.allSettled(
      suscripciones.map(async (suscripcion) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: suscripcion.endpoint,
              keys: { p256dh: suscripcion.p256dh, auth: suscripcion.auth },
            },
            payload,
            { TTL: 3600, urgency: 'high' },
          );
        } catch (error: any) {
          const status = Number(error?.statusCode ?? error?.status ?? 0);
          if (status === 404 || status === 410) {
            // Suscripción caducada o revocada: se limpia para no reintentar.
            await this.prisma.suscripcionPush
              .deleteMany({ where: { endpoint: suscripcion.endpoint } })
              .catch(() => undefined);
            return;
          }
          this.logger.warn(`Push falló (${status || 'red'}): ${error?.message ?? error}`);
        }
      }),
    );
  }
}
