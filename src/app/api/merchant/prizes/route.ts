import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authFailure } from '@/lib/admin';
import { prisma } from '@/lib/db';
import { externalCodesOf } from '@/lib/external-codes';
import { apiError, serviceUnavailable } from '@/lib/http';
import { getMerchantScope } from '@/lib/merchant';

const MAX_PER_LOAD = 500;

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
    availableInGame: prize.remainingStock,
    won: count(won, prize.id),
    pending: count(pending, prize.id),
    redeemed: count(redeemedHere, prize.id),
    startsAt: prize.startsAt && prize.startsAt > now ? prize.startsAt : null,
    shared: prize._count.merchants > 1,
    // Con códigos propios del local el stock son esos códigos: se suman pidiéndoselos al shopping.
    canAddStock: prize.active && externalCodesOf(prize.details).length === 0,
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

const addSchema = z.object({ prizeId: z.string().min(1).max(60), quantity: z.number().int().min(1).max(MAX_PER_LOAD) });

/** El local suma unidades a uno de sus premios (por ejemplo, cuando se le terminó el cupo y quiere dar más). */
export async function POST(request: NextRequest) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const { scope, response } = await scopeOrError();
    if (!scope) return response;
    const input = addSchema.parse(await request.json());
    const prize = await prisma.prize.findFirst({
      where: { id: input.prizeId, shoppingId: scope.merchant.shoppingId, merchants: { some: { merchantId: scope.merchant.id } }, active: true, campaign: { status: 'ACTIVE', endsAt: { gt: new Date() } } },
      select: { id: true, name: true, campaignId: true, shoppingId: true, details: true },
    });
    if (!prize) return NextResponse.json({ error: 'Ese premio no está disponible para tu local.' }, { status: 404 });
    if (externalCodesOf(prize.details).length) return NextResponse.json({ error: 'Este premio usa códigos propios de tu local. Para sumar más, mandale los códigos nuevos al shopping.', code: 'EXTERNAL_CODES' }, { status: 409 });
    await prisma.$transaction(async (tx) => {
      await tx.prize.update({ where: { id: prize.id }, data: { remainingStock: { increment: input.quantity }, totalStock: { increment: input.quantity } } });
      await tx.inventoryMovement.create({ data: { prizeId: prize.id, actorId: scope.admin.id, campaignId: prize.campaignId, shoppingId: prize.shoppingId, delta: input.quantity, reason: `Stock sumado por el local ${scope.merchant.name} desde el portal` } });
      await tx.auditLog.create({ data: { actorId: scope.admin.id, shoppingId: prize.shoppingId, campaignId: prize.campaignId, action: 'MERCHANT_STOCK_ADDED', entityType: 'Prize', entityId: prize.id, metadata: { merchantId: scope.merchant.id, quantity: input.quantity } } });
    });
    return NextResponse.json({ added: input.quantity, prizes: await listPrizes(scope.merchant.id, scope.merchant.shoppingId) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}
