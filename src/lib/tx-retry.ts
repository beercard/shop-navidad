import { Prisma } from '@prisma/client';

/**
 * Choques entre transacciones simultáneas que se resuelven reintentando: conflicto de serialización (P2034 /
 * SQLSTATE 40001) y deadlock detectado por PostgreSQL (SQLSTATE 40P01). El deadlock llega como P2010 cuando
 * ocurre dentro de una consulta cruda (por ejemplo, un SELECT ... FOR UPDATE), así que se mira el código SQL.
 * También un corte breve de conexión con la base.
 */
export function isTransientTransactionError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (error.code === 'P2034') return true;
  // Corte breve de conexión con la base: la transacción se vuelve a intentar entera.
  if (['P1001', 'P1002', 'P1008', 'P1017'].includes(error.code)) return true;
  const sqlState = typeof error.meta?.code === 'string' ? error.meta.code : '';
  return sqlState === '40P01' || sqlState === '40001' || /\b(40P01|40001)\b|deadlock detected/i.test(error.message);
}
