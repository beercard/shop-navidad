import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { authFailure, getAdminShopping, logAudit } from '@/lib/admin';
import { prisma } from '@/lib/db';
import { EXTERNAL_CODE_PATTERN, freeExternalCodesCount, publicDetails } from '@/lib/external-codes';
import { apiError, serviceUnavailable } from '@/lib/http';

const schema = z.object({ shoppingSlug: z.string(), name: z.string().trim().min(2).max(120).optional(), description: z.string().max(1000).nullable().optional(), imageUrl: z.string().url().max(500).nullable().optional(), weight: z.number().int().min(1).max(100000).optional(), startsAt: z.string().datetime().nullable().optional(), endsAt: z.string().datetime().nullable().optional(), active: z.boolean().optional(), dailyLimit: z.number().int().min(1).max(100_000).nullable().optional(), stockAdjustment: z.number().int().min(-1_000_000).max(1_000_000).optional(), stockReason: z.string().trim().min(2).max(200).optional(), merchantIds: z.array(z.string().min(1)).max(500).optional(),
  // Códigos de cupón propios del local. Lista = reemplazar (el stock pasa a ser los códigos sin entregar); null = quitar.
  // Instrucción propia para canjear (reemplaza "Andá al local con tu DNI…"); null = volver al texto general.
  redeemHint: z.string().trim().min(3).max(300).nullable().optional(),
  // Se canjea en la plataforma propia del local: los cupones quedan canjeados al entregarse (y los ya entregados también).
  externalRedeem: z.boolean().optional(),
  externalCodes: z.array(z.string().trim().regex(EXTERNAL_CODE_PATTERN)).min(1).max(5000).nullable().optional() });

export async function PATCH(request: NextRequest, context: { params: Promise<{ prizeId: string }> }) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const { prizeId } = await context.params;
    const input = schema.parse(await request.json());
    const scope = await getAdminShopping(input.shoppingSlug, ['SUPERADMIN', 'SHOPPING_OPERATOR']);
    if ('error' in scope) { const failure = authFailure(scope.error); return NextResponse.json({ error: failure.error }, { status: failure.statusCode }); }
    const current = await prisma.prize.findFirst({ where: { id: prizeId, shoppingId: scope.shopping.id } });
    if (!current) return NextResponse.json({ error: 'No encontramos ese premio.' }, { status: 404 });
    if (input.externalCodes && input.stockAdjustment) return NextResponse.json({ error: 'Con códigos propios el stock se calcula solo: no mandes un ajuste de stock.' }, { status: 400 });
    // Un código repetido en la lista = un uso más de ese código (el local lo emitió así).
    if (input.stockAdjustment && !input.stockReason) return NextResponse.json({ error: 'Agregá un motivo para el movimiento de stock.' }, { status: 400 });
    // Locales donde se retira: undefined = no tocar; lista (incluso vacía) = reemplazar.
    const merchantIds = input.merchantIds ? [...new Set(input.merchantIds)] : undefined;
    if (merchantIds?.length) {
      const found = await prisma.merchant.count({ where: { id: { in: merchantIds }, shoppingId: scope.shopping.id } });
      if (found !== merchantIds.length) return NextResponse.json({ error: 'Todos los locales deben pertenecer a este shopping.' }, { status: 400 });
    }
    const prize = await prisma.$transaction(async (tx) => {
      if (merchantIds) {
        await tx.prizeMerchant.deleteMany({ where: { prizeId, ...(merchantIds.length ? { merchantId: { notIn: merchantIds } } : {}) } });
        if (merchantIds.length) await tx.prizeMerchant.createMany({ data: merchantIds.map((merchantId) => ({ merchantId, prizeId })), skipDuplicates: true });
      }
      if (input.stockAdjustment) {
        const changed = await tx.prize.updateMany({ where: { id: prizeId, shoppingId: scope.shopping.id, ...(input.stockAdjustment < 0 ? { remainingStock: { gte: -input.stockAdjustment } } : {}) }, data: { remainingStock: { increment: input.stockAdjustment }, totalStock: { increment: input.stockAdjustment } } });
        if (changed.count !== 1) throw new Error('STOCK_UNDERFLOW');
        await tx.inventoryMovement.create({ data: { prizeId, actorId: scope.admin.id, campaignId: current.campaignId, shoppingId: current.shoppingId, delta: input.stockAdjustment, reason: input.stockReason! } });
      }
      if (input.redeemHint !== undefined) {
        const fresh = await tx.prize.findUniqueOrThrow({ where: { id: prizeId }, select: { details: true } });
        const base = fresh.details && typeof fresh.details === 'object' && !Array.isArray(fresh.details) ? { ...(fresh.details as Record<string, unknown>) } : {};
        if (input.redeemHint) base.redeemHint = input.redeemHint; else delete base.redeemHint;
        await tx.prize.update({ where: { id: prizeId }, data: { details: base as Prisma.InputJsonValue } });
      }
      let markedRedeemed = 0;
      if (input.externalRedeem !== undefined) {
        const fresh = await tx.prize.findUniqueOrThrow({ where: { id: prizeId }, select: { details: true, merchants: { select: { merchantId: true }, take: 1 } } });
        const base = fresh.details && typeof fresh.details === 'object' && !Array.isArray(fresh.details) ? { ...(fresh.details as Record<string, unknown>) } : {};
        if (input.externalRedeem) base.externalRedeem = true; else delete base.externalRedeem;
        await tx.prize.update({ where: { id: prizeId }, data: { details: base as Prisma.InputJsonValue } });
        if (input.externalRedeem) {
          // Los cupones ya entregados y vigentes pasan a canjeados, con la fecha en que se entregaron.
          const pending = await tx.redeemCode.findMany({ where: { prizeId, status: 'ISSUED', expiresAt: { gt: new Date() } }, select: { id: true, createdAt: true, participationId: true } });
          for (const code of pending) {
            await tx.redeemCode.update({ where: { id: code.id }, data: { status: 'REDEEMED', redeemedAt: code.createdAt, redeemedMerchantId: fresh.merchants[0]?.merchantId ?? null } });
          }
          if (pending.length) await tx.participation.updateMany({ where: { id: { in: pending.map((code) => code.participationId) }, status: 'WON' }, data: { status: 'REDEEMED' } });
          markedRedeemed = pending.length;
        }
      }
      if (input.externalCodes !== undefined) {
        const latest = (await tx.prize.findUniqueOrThrow({ where: { id: prizeId }, select: { details: true } })).details;
        const base = latest && typeof latest === 'object' && !Array.isArray(latest) ? { ...(latest as Record<string, unknown>) } : {};
        if (input.externalCodes) base.externalCodes = input.externalCodes; else delete base.externalCodes;
        await tx.prize.update({ where: { id: prizeId }, data: { details: base as Prisma.InputJsonValue } });
        if (input.externalCodes) {
          await tx.$queryRaw`SELECT id FROM "prizes" WHERE id = ${prizeId} FOR UPDATE`;
          const locked = await tx.prize.findUniqueOrThrow({ where: { id: prizeId }, select: { remainingStock: true } });
          const delta = (await freeExternalCodesCount(tx, input.externalCodes)) - locked.remainingStock;
          if (delta !== 0) {
            await tx.prize.update({ where: { id: prizeId }, data: { remainingStock: { increment: delta }, totalStock: { increment: delta } } });
            await tx.inventoryMovement.create({ data: { prizeId, actorId: scope.admin.id, campaignId: current.campaignId, shoppingId: current.shoppingId, delta, reason: `Stock igual a los códigos de cupón sin entregar (${input.externalCodes.length} cargados)` } });
          }
        }
      }
      const updated = await tx.prize.update({ where: { id: prizeId }, data: {
        name: input.name, description: input.description, imageUrl: input.imageUrl,
        weight: input.weight, startsAt: input.startsAt === undefined ? undefined : input.startsAt ? new Date(input.startsAt) : null,
        endsAt: input.endsAt === undefined ? undefined : input.endsAt ? new Date(input.endsAt) : null, active: input.active,
        // undefined = no tocar; null = quitar el tope diario.
        dailyLimit: input.dailyLimit,
      } });
      await logAudit(tx, { actorId: scope.admin.id, shoppingId: scope.shopping.id, campaignId: current.campaignId, action: input.stockAdjustment ? 'PRIZE_UPDATED_STOCK' : 'PRIZE_UPDATED', entityType: 'Prize', entityId: prizeId, metadata: { fields: Object.keys(input).filter((field) => field !== 'shoppingSlug'), ...(input.externalCodes ? { externalCodesCount: input.externalCodes.length } : {}), ...(input.externalRedeem !== undefined ? { externalRedeem: input.externalRedeem, markedRedeemed } : {}), stockAdjustment: input.stockAdjustment ?? 0, ...(merchantIds ? { merchantCount: merchantIds.length } : {}) } });
      return { ...updated, markedRedeemed };
    });
    return NextResponse.json({ prize: { ...prize, ...publicDetails(prize.details) }, markedRedeemed: prize.markedRedeemed });
  } catch (error) { if (error instanceof Error && error.message === 'STOCK_UNDERFLOW') return NextResponse.json({ error: 'El stock disponible no alcanza para ese ajuste.' }, { status: 409 }); return apiError(error); }
}
