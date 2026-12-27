import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../shared/prisma/prisma.service.js';
import type { UsuarioAutenticado } from '../iam/domain/jwt.interface.js';
import { esAdministradorGlobal } from '../iam/domain/roles.js';

interface EntradaCache {
  revision: string;
  expira: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIGENCIA_MS = 4_000;

/**
 * Revisión ligera para el refresco automático de pantallas.
 *
 * El frontend pregunta una sola vez cada pocos segundos (solo con la pestaña
 * visible) y compara la firma. Si no cambió, no recarga nada. La firma es un
 * md5 de las filas relevantes de la sede y de las tablas globales; se cachea
 * 4 s en el servidor para que varias pestañas o clientes no repitan el hash.
 */
@Injectable()
export class SincronizacionService {
  private readonly cache = new Map<string, EntradaCache>();

  constructor(private readonly prisma: PrismaService) {}

  async revision(usuario: UsuarioAutenticado, barberiaIdRaw?: string): Promise<string> {
    const barberiaId =
      barberiaIdRaw && UUID_RE.test(barberiaIdRaw.trim()) ? barberiaIdRaw.trim() : null;
    const esAdmin = esAdministradorGlobal(usuario);
    const clave = `${barberiaId ?? 'global'}:${usuario.id}:${esAdmin ? 'admin' : 'user'}`;

    const ahora = Date.now();
    const guardada = this.cache.get(clave);
    if (guardada && guardada.expira > ahora) return guardada.revision;

    const fila = await this.prisma.$queryRaw<{ revision: string | null }[]>(
      Prisma.sql`
        SELECT md5(concat_ws('|',
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM usuarios
              WHERE ${esAdmin}::boolean OR id = ${usuario.id}::uuid
            ) x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM barberias
              WHERE ${barberiaId}::uuid IS NULL OR id = ${barberiaId}::uuid
            ) x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM usuario_roles
              WHERE ${barberiaId}::uuid IS NULL
                 OR barberia_id = ${barberiaId}::uuid
                 OR usuario_id = ${usuario.id}::uuid
            ) x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM categorias_servicio x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM servicios
              WHERE ${barberiaId}::uuid IS NULL OR barberia_id = ${barberiaId}::uuid
            ) x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM servicios_barbero
              WHERE ${barberiaId}::uuid IS NULL OR barberia_id = ${barberiaId}::uuid
            ) x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM combos
              WHERE ${barberiaId}::uuid IS NULL OR barberia_id = ${barberiaId}::uuid
            ) x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM horarios
              WHERE ${barberiaId}::uuid IS NULL OR barberia_id = ${barberiaId}::uuid
            ) x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM horarios_barbero
              WHERE ${barberiaId}::uuid IS NULL OR barberia_id = ${barberiaId}::uuid
            ) x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM bloqueos_agenda
              WHERE ${barberiaId}::uuid IS NULL OR barberia_id = ${barberiaId}::uuid
            ) x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM reservas
              WHERE ${barberiaId}::uuid IS NULL
                 OR barberia_id = ${barberiaId}::uuid
                 OR cliente_id = ${usuario.id}::uuid
                 OR barbero_id = ${usuario.id}::uuid
            ) x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM pagos
              WHERE ${barberiaId}::uuid IS NULL OR barberia_id = ${barberiaId}::uuid
            ) x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM notificaciones
              WHERE usuario_id = ${usuario.id}::uuid
            ) x), ''),
          coalesce((SELECT md5(string_agg(x::text, '|' ORDER BY x::text))
            FROM (
              SELECT * FROM cliente_barberias
              WHERE usuario_id = ${usuario.id}::uuid
                 OR (${barberiaId}::uuid IS NOT NULL AND barberia_id = ${barberiaId}::uuid)
            ) x), '')
        )) AS revision
      `,
    );

    const revision = fila?.[0]?.revision ?? '';
    this.cache.set(clave, { revision, expira: ahora + VIGENCIA_MS });
    if (this.cache.size > 500) {
      for (const [k, v] of this.cache) {
        if (v.expira <= ahora) this.cache.delete(k);
      }
    }
    return revision;
  }
}
