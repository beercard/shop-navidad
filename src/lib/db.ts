import { Prisma, PrismaClient } from '@prisma/client';
import { qaDatabaseUrl } from '@/lib/qa-safety';

const selectedDatabase = process.env.QA_MODE === 'true' && process.env.NODE_ENV !== 'production'
  ? qaDatabaseUrl()
  : (process.env.VERCEL_ENV === 'preview' && process.env.PREVIEWDB_DATABASE_URL
      ? process.env.PREVIEWDB_DATABASE_URL
      : process.env.DATABASE_URL);

/**
 * Cortes de conexión con la base (no responde, se cerró la conexión, se agotó el tiempo): son pasajeros y la misma
 * consulta suele andar a los pocos cientos de milisegundos. Los errores de datos o de reglas no se reintentan.
 */
const CONNECTION_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017']);
export function isConnectionError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientInitializationError) return true;
  if (error instanceof Prisma.PrismaClientKnownRequestError && CONNECTION_CODES.has(error.code)) return true;
  if (error instanceof Prisma.PrismaClientKnownRequestError || error instanceof Prisma.PrismaClientUnknownRequestError || error instanceof Prisma.PrismaClientRustPanicError) {
    return /can't reach database|server has closed the connection|terminating connection|connection (?:closed|reset|refused|terminated)|ECONNRESET|ETIMEDOUT|timed out fetching a new connection/i.test(error.message);
  }
  return false;
}

const RETRY_DELAYS_MS = [300, 800, 1500, 2500];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Un solo reinicio a la vez aunque fallen varias consultas juntas.
let resetting: Promise<void> | null = null;
function resetPool(client: PrismaClient) {
  resetting ??= client.$disconnect().catch(() => undefined).finally(() => { resetting = null; });
  return resetting;
}

function createClient() {
  const base = new PrismaClient({
    ...(selectedDatabase ? { datasourceUrl: selectedDatabase } : {}),
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });
  // Reintento automático ante un corte breve de la base: hasta 4 reintentos (~5 s en total) antes de mostrar un error.
  return base.$extends({
    query: {
      async $allOperations({ args, query }) {
        for (let attempt = 0; ; attempt += 1) {
          try {
            return await query(args);
          } catch (error) {
            if (!isConnectionError(error) || attempt >= RETRY_DELAYS_MS.length) throw error;
            // Las conexiones guardadas quedaron cortadas: se descartan para que el reintento abra una nueva.
            await resetPool(base);
            await sleep(RETRY_DELAYS_MS[attempt] + Math.random() * 150);
          }
        }
      },
    },
  });
}

// El cliente extendido se usa igual que PrismaClient (mismas consultas y transacciones); se expone con ese tipo
// para que el resto del código, que recibe `Prisma.TransactionClient`, no cambie.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };
export const prisma: PrismaClient = globalForPrisma.prisma ?? (createClient() as unknown as PrismaClient);

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;
