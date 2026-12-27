import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { NotificacionService } from '../application/notificacion.service.js';
import { NotificacionProcessor } from '../application/notificacion.processor.js';
import { NotificacionController } from './notificacion.controller.js';
import { PushController } from './push.controller.js';
import { PushService } from '../application/push.service.js';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'notificaciones',
    }),
  ],
  controllers: [NotificacionController, PushController],
  providers: [NotificacionService, NotificacionProcessor, PushService],
  exports: [NotificacionService, PushService],
})
export class NotificacionModule {}
