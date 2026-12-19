import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/**
 * F8.1 · paginación de los listados del PROPIO usuario.
 *
 * `mis-notificaciones` y `mis-reservas` devolvían la lista entera: el cuerpo
 * crecía con cada cita y con cada aviso, sin techo. Estos listados se paginan
 * en la base (`skip`/`take`) manteniendo el contrato de respuesta —siguen
 * devolviendo un array—, así que un cliente que no manda nada recibe lo mismo
 * que antes, solo que como mucho 25 filas.
 *
 * Los nombres y topes son los mismos que usa la bandeja de plataforma
 * (`page`, `pageSize`, tope 100), para no tener dos convenciones en la API.
 */
export const PAGINA_POR_DEFECTO = 25;
export const PAGINA_MAXIMA = 100;

export class PaginacionDto {
  /** Página pedida, desde 1. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  /** Filas por página. Fuera de [1, 100] el `ValidationPipe` responde 400. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGINA_MAXIMA)
  pageSize?: number;
}

/** Lo que consumen los servicios: el DTO validado o un objeto parcial. */
export interface Paginacion {
  page?: number;
  pageSize?: number;
}

/**
 * Traduce `page`/`pageSize` a `skip`/`take`.
 *
 * El tope se vuelve a aplicar AQUÍ, no solo en el DTO: un llamador interno (o
 * un test) que llame al servicio sin pasar por el `ValidationPipe` no puede
 * saltarse el límite y pedir la tabla entera.
 */
export function resolverPaginacion(paginacion: Paginacion = {}): {
  skip: number;
  take: number;
} {
  const paginaPedida = Math.trunc(Number(paginacion.page ?? 1));
  const pagina =
    Number.isFinite(paginaPedida) && paginaPedida > 0 ? paginaPedida : 1;

  const tamanoPedido = Math.trunc(Number(paginacion.pageSize ?? PAGINA_POR_DEFECTO));
  const porPagina = Number.isFinite(tamanoPedido)
    ? Math.min(Math.max(tamanoPedido, 1), PAGINA_MAXIMA)
    : PAGINA_POR_DEFECTO;

  return { skip: (pagina - 1) * porPagina, take: porPagina };
}
