// Códigos de cupón propios de un local (por ejemplo, los de Riccollini): se cargan en el premio
// (`details.externalCodes`) y cada ganador recibe uno distinto, que es el que presenta en el local.
// El local lo valida en el portal igual que cualquier cupón: se guarda el hash en mayúsculas.
import type { Prisma } from '@prisma/client';
import { sha256 } from '@/lib/security';

export const EXTERNAL_CODE_PATTERN = /^[A-Za-z0-9-]{8,40}$/;

/** Forma con la que se busca el código (la misma que usan las rutas del portal del local). */
export function canonicalExternalCode(code: string) {
  return code.replace(/\s+/g, '').toUpperCase();
}

export function externalCodesOf(details: unknown): string[] {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return [];
  const list = (details as Record<string, unknown>).externalCodes;
  return Array.isArray(list) ? list.filter((code): code is string => typeof code === 'string' && EXTERNAL_CODE_PATTERN.test(code)) : [];
}

/** Detalles del premio sin la lista de códigos, para devolver al panel. */
export function publicDetails(details: unknown) {
  const codes = externalCodesOf(details);
  if (!details || typeof details !== 'object' || Array.isArray(details)) return { details, externalCodesCount: 0 };
  const rest = { ...(details as Record<string, unknown>) };
  delete rest.externalCodes;
  return { details: rest, externalCodesCount: codes.length };
}

/**
 * Primer código del premio que todavía no se entregó, o null si se terminaron.
 * Se llama con la fila del premio bloqueada (FOR UPDATE), así dos ganadores no reciben el mismo código.
 */
export async function nextFreeExternalCode(tx: Prisma.TransactionClient, codes: string[]) {
  if (!codes.length) return null;
  const hashes = codes.map((code) => sha256(canonicalExternalCode(code)));
  const used = new Set((await tx.redeemCode.findMany({ where: { codeHash: { in: hashes } }, select: { codeHash: true } })).map((row) => row.codeHash));
  const index = hashes.findIndex((hash) => !used.has(hash));
  return index === -1 ? null : codes[index];
}

/** Cuántos códigos del premio quedan sin entregar. */
export async function freeExternalCodesCount(db: Pick<Prisma.TransactionClient, 'redeemCode'>, codes: string[]) {
  if (!codes.length) return 0;
  const hashes = codes.map((code) => sha256(canonicalExternalCode(code)));
  return codes.length - (await db.redeemCode.count({ where: { codeHash: { in: hashes } } }));
}

/** Instrucción propia del premio para canjearlo (reemplaza "Andá al local con tu DNI…"), en `details.redeemHint`. */
export function redeemHintOf(details: unknown): string | null {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return null;
  const hint = (details as Record<string, unknown>).redeemHint;
  return typeof hint === 'string' && hint.trim() ? hint.trim() : null;
}
