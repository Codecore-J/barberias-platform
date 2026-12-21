// Optimización de concurrencia libuv (PERF-01): aumentar pool de hilos para criptografía (Bcrypt)
process.env.UV_THREADPOOL_SIZE = process.env.UV_THREADPOOL_SIZE || '16';

import { NestFactory, Reflector } from '@nestjs/core';
import { ValidationPipe, ClassSerializerInterceptor } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { WinstonModule } from 'nest-winston';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { PrismaExceptionFilter } from './shared/filters/prisma-exception.filter.js';
import { DecimalSerializerInterceptor } from './shared/interceptors/decimal-serializer.interceptor.js';
import { opcionesLogger } from './shared/observability/logger.config.js';
import { inicializarSentry } from './shared/observability/sentry.js';
import { origenAutorizado, origenesPermitidos } from './shared/cors/cors-policy.js';

async function bootstrap() {
  const allowedEnvs = ['dev', 'staging', 'production'];
  const appEnv = process.env.APP_ENV;
  
  if (!appEnv || !allowedEnvs.includes(appEnv)) {
    console.error(`FATAL ERROR: APP_ENV is required and must be one of: ${allowedEnvs.join(', ')}`);
    process.exit(1);
  }

  // Observabilidad · Sentry antes de construir la app: así también se capturan
  // los fallos del arranque (conexión a la base, configuración inválida). Sin
  // SENTRY_DSN no se inicializa y todo el pipeline de errores sigue igual.
  await inicializarSentry();

  // `bufferLogs` retiene lo que se emite durante el arranque (incluida la
  // conexión de Prisma) hasta que el logger de Winston está en su sitio; sin él
  // esas primeras líneas saldrían con el formato por defecto de Nest.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });
  app.useLogger(WinstonModule.createLogger(opcionesLogger()));

  // E1-10 · endurecimiento HTTP (punto 4 del backlog):
  // - `helmet()` añade las cabeceras de seguridad (X-Content-Type-Options,
  //   X-Frame-Options, Strict-Transport-Security, Referrer-Policy, CSP, ...).
  // - Límite de cuerpo de 100 kB en JSON y urlencoded para mitigar payloads
  //   excesivos. Estos middlewares se registran ANTES de `init()`, así que
  //   corren primero y el parser por defecto de Nest (que se registra en
  //   `listen()`) solo ve un cuerpo ya parseado (`req._body`) y lo salta.
  app.use(helmet());
  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ limit: '100kb', extended: true }));

  // Confianza en proxy inverso (Render / Cloudflare) para resolución de IP real (SEC-02)
  app.set('trust proxy', 1);

  // Prefijo global de API — todas las rutas serán /api/v1/..., excluyendo healthchecks de infraestructura (MON-01).
  // H64: la sonda de vida (liveness) se excluye igual que la de preparación, para que
  // Render pueda apuntar `healthCheckPath` a /api/v1/health/liveness sin que un Redis
  // caído provoque reinicios de una instancia que sí está sirviendo.
  app.setGlobalPrefix('api/v1', {
    exclude: [
      'health',
      'api/v1/health',
      'health/liveness',
      'api/v1/health/liveness',
      // Fase 7 · el webhook de WhatsApp queda fuera del prefijo: la URL que se
      // configura en Meta Cloud API o en el gateway es /webhooks/whatsapp y no
      // debe cambiar cuando la versión del prefijo cambie. Solo se declara la
      // ruta SIN prefijo: 'api/v1/webhooks/whatsapp' no existe —excluirla no
      // crea la ruta— y su presencia aquí hacía creer que la versión con
      // prefijo estaba publicada.
      'webhooks/whatsapp',
    ],
  });

  // Configuración estricta de CORS (CONF-02):
  // Solo se permiten orígenes autorizados del frontend oficial y entornos locales de desarrollo.
  //
  // P3 · un origen desconocido se rechaza con 403 y un cuerpo del contrato, no
  // con una excepción: antes el callback devolvía `new Error(...)`, Express lo
  // propagaba y el filtro global lo pintaba como **500 Internal Server Error**,
  // de modo que un preview local parecía una caída del backend. Este middleware
  // va ANTES de `enableCors` para que también cubra el preflight (OPTIONS).
  const allowedOrigins = origenesPermitidos();

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origenAutorizado(origin, allowedOrigins)) return next();

    return res.status(403).json({
      statusCode: 403,
      error: 'Forbidden',
      codigo: 'ORIGEN_NO_AUTORIZADO',
      mensaje: 'El origen de esta petición no está autorizado para acceder a esta API.',
      message: 'El origen de esta petición no está autorizado para acceder a esta API.',
    });
  });

  app.enableCors({
    origin: (origin, callback) => {
      // Sin origen (curl, pruebas locales, postman, server-to-server) se permite:
      // CORS es una defensa del navegador, no un mecanismo de autenticación.
      if (origenAutorizado(origin, allowedOrigins)) {
        return callback(null, true);
      }

      // Rechazo LIMPIO: sin cabeceras CORS el navegador bloquea la lectura y el
      // backend no responde 500. El 403 lo pone el middleware de arriba.
      return callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Origin',
      'X-Requested-With',
      'Content-Type',
      'Accept',
      'Authorization',
      'X-RateLimit-Limit',
      'X-RateLimit-Remaining',
      'X-RateLimit-Reset',
      'Retry-After',
    ],
    exposedHeaders: [
      'X-RateLimit-Limit',
      'X-RateLimit-Remaining',
      'X-RateLimit-Reset',
      'Retry-After',
    ],
    credentials: true,
    maxAge: 86400, // Cache de preflight por 24 horas
  });

  // Filtro global de excepciones Prisma:
  // - Postgres 40001 / Prisma P2034 (concurrencia) → HTTP 409 Conflict
  // - Prisma P2002 (violación de unicidad) → HTTP 409 Conflict
  // - Prisma P2025 (no encontrado) → HTTP 404 Not Found
  app.useGlobalFilters(new PrismaExceptionFilter());

  // Pipe de validación global: rechaza campos no declarados en los DTOs
  // y transforma los payloads al tipo correcto antes de llegar al controlador.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // Elimina propiedades no declaradas en el DTO
      forbidNonWhitelisted: true, // Retorna error 400 si llegan propiedades extra
      transform: true, // Transforma el JSON al tipo del DTO automáticamente
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // Interceptores globales de respuesta, en orden de fuera hacia dentro:
  //
  //  1. `DecimalSerializerInterceptor` convierte los `Prisma.Decimal` en
  //     `number`. Va el primero para ver la respuesta ya serializada por
  //     class-transformer, que es donde el `Decimal` deja de ser una instancia
  //     y se queda en `{s,e,d}` (ver el interceptor).
  //  2. `ClassSerializerInterceptor` aplica @Exclude() y @Expose(), y garantiza
  //     que passwordHash nunca se exponga.
  app.useGlobalInterceptors(
    new DecimalSerializerInterceptor(),
    new ClassSerializerInterceptor(app.get(Reflector)),
  );

  const puerto = Number(process.env.PORT) || 3000;
  await app.listen(puerto);
}

await bootstrap();
