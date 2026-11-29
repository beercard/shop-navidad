import { prisma } from '@/lib/db';

/**
 * Límite de uso por ventana fija, guardado en PostgreSQL. Quien llama pasa una identidad ya hasheada.
 *
 * Es una sola sentencia atómica (INSERT ... ON CONFLICT DO UPDATE): no abre transacción ni puede fallar
 * por choques entre pedidos simultáneos con la misma clave, que es lo normal cuando miles de personas
 * comparten la conexión del shopping.
 */
export async function checkRateLimit(key: string, limit: number, windowMs: number) {
  const windowSeconds = windowMs / 1000;
  const rows = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "rate_limit_buckets" ("key", "count", "resetAt", "updatedAt")
    VALUES (
      ${key},
      1,
      (now() AT TIME ZONE 'UTC') + (${windowSeconds}::double precision * interval '1 second'),
      (now() AT TIME ZONE 'UTC')
    )
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE
        WHEN "rate_limit_buckets"."resetAt" <= (now() AT TIME ZONE 'UTC') THEN 1
        ELSE "rate_limit_buckets"."count" + 1
      END,
      "resetAt" = CASE
        WHEN "rate_limit_buckets"."resetAt" <= (now() AT TIME ZONE 'UTC') THEN EXCLUDED."resetAt"
        ELSE "rate_limit_buckets"."resetAt"
      END,
      "updatedAt" = (now() AT TIME ZONE 'UTC')
    RETURNING "count"`;
  const count = Number(rows[0]?.count ?? 1);
  return { allowed: count <= limit, remaining: Math.max(0, limit - count) };
}
