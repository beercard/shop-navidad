import { NextResponse } from 'next/server';
import { authFailure } from '@/lib/admin';
import { prisma } from '@/lib/db';
import { apiError, serviceUnavailable } from '@/lib/http';
import { getMerchantScope } from '@/lib/merchant';

async function scopeOrError() {
  const scope = await getMerchantScope();
  if (!('error' in scope)) return { scope };
  if (scope.error === 'MERCHANT_REQUIRED') return { response: NextResponse.json({ error: 'Elegí un comercio asignado a tu cuenta.' }, { status: 400 }) };
  const failure = authFailure(scope.error === 'UNAUTHORIZED' ? 'UNAUTHORIZED' : 'FORBIDDEN');
  return { response: NextResponse.json({ error: failure.error }, { status: failure.statusCode }) };
}

/** Premios del local en la campaña vigente: cuántos quedan por salir en el juego, cuántos se ganaron y cuántos se canjearon. */
async function listPrizes(merchantId: string, shoppingId: string) {
  const now = new Date();
  const prizes = await prisma.prize.findMany({
    where: { shoppingId, merchants: { some: { merchantId } }, campaign: { status: 'ACTIVE', endsAt: { gt: now } }, NOT: { name: { startsWith: '[ELIMINADO]' } } },
    select: { id: true, name: true, active: true, totalStock: true, remainingStock: true, startsAt: true, details: true, _count: { select: { merchants: true } } },
    orderBy: [{ active: 'desc' }, { name: 'asc' }],
  });
  const ids = prizes.map((prize) => prize.id);
  const [won, redeemedHere, pending] = await Promise.all([
    prisma.redeemCode.groupBy({ by: ['prizeId'], where: { prizeId: { in: ids } }, _count: { _all: true } }),
    prisma.redeemCode.groupBy({ by: ['prizeId'], where: { prizeId: { in: ids }, status: 'REDEEMED' }, _count: { _all: true } }),
    prisma.redeemCode.groupBy({ by: ['prizeId'], where: { prizeId: { in: ids }, status: 'ISSUED', expiresAt: { gt: now } }, _count: { _all: true } }),
  ]);
  const count = (rows: { prizeId: string; _count: { _all: number } }[], id: string) => rows.find((row) => row.prizeId === id)?._count._all ?? 0;
  return prizes.map((prize) => ({
    id: prize.id,
    name: prize.name,
    active: prize.active,
    // Un premio pausado no sale en el juego: no suma en "por salir" aunque le quede stock.
    availableInGame: prize.active ? Math.max(0, prize.remainingStock) : 0,
    won: count(won, prize.id),
    pending: count(pending, prize.id),
    redeemed: count(redeemedHere, prize.id),
    startsAt: prize.startsAt && prize.startsAt > now ? prize.startsAt : null,
    shared: prize._count.merchants > 1,
    // Con códigos propios del local el stock son esos códigos: se suman pidiéndoselos al shopping.
  }));
}

export async function GET() {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const { scope, response } = await scopeOrError();
    if (!scope) return response;
    return NextResponse.json({ prizes: await listPrizes(scope.merchant.id, scope.merchant.shoppingId) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return apiError(error); }
}

/** La carga de stock desde el portal de locales está desactivada: el stock lo administra solo el shopping desde el panel. */
export async function POST() {
  return NextResponse.json({ error: 'La carga de stock desde el portal está desactivada. Para sumar premios, consultá con la administración del shopping.', code: 'STOCK_SELF_SERVICE_DISABLED' }, { status: 403 });
}
