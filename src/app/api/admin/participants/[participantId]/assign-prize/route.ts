import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authFailure, getAdminShopping } from '@/lib/admin';
import { prisma } from '@/lib/db';
import { externalCodesOf, externalRedeemOf, nextFreeExternalCode } from '@/lib/external-codes';
import { apiError, serviceUnavailable } from '@/lib/http';
import { encryptCode, newRedeemCode, sha256 } from '@/lib/security';

const schema = z.object({ shoppingSlug: z.string().min(1), prizeId: z.string().min(1), cardId: z.string().max(40).optional(), reason: z.string().trim().max(200).optional(), replaceParticipationId: z.string().max(40).optional() });

/**
 * Asigna a mano un toque con un premio elegido (por ejemplo, para compensar a alguien). Usa una esfera que la persona
 * todavía no tocó (o la indicada), descuenta stock, entrega código (propio del local si el premio lo tiene) y queda en
 * la auditoría. Solo el administrador general.
 * Con `replaceParticipationId` cambia el premio de un toque ya hecho (misma esfera): el premio anterior vuelve al stock,
 * su cupón queda anulado (y su código propio, libre) y la persona recibe el nuevo premio con un cupón nuevo.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ participantId: string }> }) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const { participantId } = await context.params;
    const input = schema.parse(await request.json());
    const scope = await getAdminShopping(input.shoppingSlug, ['SUPERADMIN']);
    if ('error' in scope) { const failure = authFailure(scope.error); return NextResponse.json({ error: failure.error }, { status: failure.statusCode }); }
    const result = await prisma.$transaction(async (tx) => {
      const person = await tx.participant.findFirst({ where: { id: participantId, shoppingId: scope.shopping.id }, select: { id: true, campaignId: true, firstName: true, lastName: true } });
      if (!person) return { error: 'No encontramos ese participante.', status: 404 };
      const campaign = await tx.campaign.findUniqueOrThrow({ where: { id: person.campaignId }, select: { id: true, endsAt: true, settings: true } });
      await tx.$queryRaw`SELECT id FROM "prizes" WHERE id = ${input.prizeId} FOR UPDATE`;
      const prize = await tx.prize.findFirst({ where: { id: input.prizeId, shoppingId: scope.shopping.id, campaignId: campaign.id, active: true }, include: { merchants: { select: { merchantId: true } } } });
      if (!prize) return { error: 'Ese premio no está activo en esta campaña.', status: 404 };
      if (prize.remainingStock <= 0) return { error: 'Ese premio no tiene stock.', status: 409 };
      if (input.replaceParticipationId) {
        const play = await tx.participation.findFirst({ where: { id: input.replaceParticipationId, participantId: person.id, campaignId: campaign.id, prizeId: { not: null } }, include: { redeemCode: true, prize: { select: { name: true } }, card: { select: { publicId: true, location: true } } } });
        if (!play || !play.prizeId) return { error: 'No encontramos ese toque con premio.', status: 404 };
        if (play.prizeId === prize.id) return { error: 'Ese toque ya tiene ese premio.', status: 409 };
        if (play.redeemCode?.redeemedById) return { error: 'Ese premio ya lo validó un local; no se puede cambiar.', status: 409 };
        const ownCodes = externalCodesOf(prize.details);
        const external = ownCodes.length ? await nextFreeExternalCode(tx, ownCodes) : null;
        if (ownCodes.length && !external) return { error: 'Ese premio no tiene códigos libres.', status: 409 };
        const onPlatform = externalRedeemOf(prize.details);
        const now = new Date();
        const settings = (campaign.settings ?? {}) as Record<string, unknown>;
        const expiresAt = new Date(Math.min(settings.couponsValidUntilCampaignEnd === true ? Infinity : now.getTime() + 7 * 86_400_000, campaign.endsAt.getTime(), prize.endsAt?.getTime() ?? Infinity));
        const rawCode = external?.code ?? newRedeemCode();
        await tx.participation.update({ where: { id: play.id }, data: { prizeId: prize.id, status: onPlatform ? 'REDEEMED' : 'WON' } });
        const codeData = { codeHash: external ? external.hash : sha256(rawCode), codeEncrypted: encryptCode(rawCode), prizeId: prize.id, expiresAt, status: onPlatform ? 'REDEEMED' as const : 'ISSUED' as const, redeemedAt: onPlatform ? now : null, redeemedById: null, redeemedMerchantId: onPlatform ? prize.merchants[0]?.merchantId ?? null : null };
        if (play.redeemCode) await tx.redeemCode.update({ where: { id: play.redeemCode.id }, data: codeData });
        else await tx.redeemCode.create({ data: { ...codeData, participationId: play.id, campaignId: campaign.id, shoppingId: scope.shopping.id } });
        await tx.prize.update({ where: { id: play.prizeId }, data: { remainingStock: { increment: 1 } } });
        await tx.prize.update({ where: { id: prize.id }, data: { remainingStock: { decrement: 1 } } });
        await tx.inventoryMovement.create({ data: { prizeId: play.prizeId, actorId: scope.admin.id, campaignId: campaign.id, shoppingId: scope.shopping.id, delta: 1, reason: `Premio cambiado por otro · participación ${play.id}` } });
        await tx.inventoryMovement.create({ data: { prizeId: prize.id, actorId: scope.admin.id, campaignId: campaign.id, shoppingId: scope.shopping.id, delta: -1, reason: `Premio asignado en reemplazo · participación ${play.id}` } });
        await tx.auditLog.create({ data: { actorId: scope.admin.id, shoppingId: scope.shopping.id, campaignId: campaign.id, action: 'PRIZE_REPLACED', entityType: 'Participation', entityId: play.id, metadata: { participantId: person.id, fromPrizeId: play.prizeId, toPrizeId: prize.id, card: play.card.publicId, reason: input.reason ?? null } } });
        return { participant: [person.firstName, person.lastName].filter(Boolean).join(' '), replaced: play.prize?.name ?? null, prize: prize.name, sphere: play.card.location ?? play.card.publicId, code: rawCode, redeemedOnPlatform: onPlatform, expiresAt };
      }
      const played = new Set((await tx.participation.findMany({ where: { participantId: person.id, campaignId: campaign.id }, select: { cardId: true } })).map((row) => row.cardId));
      const cards = await tx.card.findMany({ where: { campaignId: campaign.id, shoppingId: scope.shopping.id, status: 'ACTIVE' }, select: { id: true, publicId: true, location: true }, orderBy: { location: 'asc' } });
      const card = input.cardId ? cards.find((item) => item.publicId === input.cardId && !played.has(item.id)) : cards.find((item) => !played.has(item.id));
      if (!card) return { error: input.cardId ? 'Esa esfera ya la tocó o no existe.' : 'Ya tocó todas las esferas.', status: 409 };
      const ownCodes = externalCodesOf(prize.details);
      const external = ownCodes.length ? await nextFreeExternalCode(tx, ownCodes) : null;
      if (ownCodes.length && !external) return { error: 'Ese premio no tiene códigos libres.', status: 409 };
      const onPlatform = externalRedeemOf(prize.details);
      const now = new Date();
      const settings = (campaign.settings ?? {}) as Record<string, unknown>;
      const expiresAt = new Date(Math.min(settings.couponsValidUntilCampaignEnd === true ? Infinity : now.getTime() + 7 * 86_400_000, campaign.endsAt.getTime(), prize.endsAt?.getTime() ?? Infinity));
      const rawCode = external?.code ?? newRedeemCode();
      const participation = await tx.participation.create({ data: { participantId: person.id, cardId: card.id, campaignId: campaign.id, shoppingId: scope.shopping.id, prizeId: prize.id, status: onPlatform ? 'REDEEMED' : 'WON', idempotencyKey: `admin-assign:${sha256(`${person.id}:${card.id}:${now.toISOString()}`).slice(0, 24)}` } });
      await tx.redeemCode.create({ data: { codeHash: external ? external.hash : sha256(rawCode), codeEncrypted: encryptCode(rawCode), participationId: participation.id, prizeId: prize.id, campaignId: campaign.id, shoppingId: scope.shopping.id, expiresAt, ...(onPlatform ? { status: 'REDEEMED' as const, redeemedAt: now, redeemedMerchantId: prize.merchants[0]?.merchantId ?? null } : {}) } });
      await tx.prize.update({ where: { id: prize.id }, data: { remainingStock: { decrement: 1 } } });
      await tx.inventoryMovement.create({ data: { prizeId: prize.id, actorId: scope.admin.id, campaignId: campaign.id, shoppingId: scope.shopping.id, delta: -1, reason: `Premio asignado desde el panel · participación ${participation.id}` } });
      const progress = await tx.collectionProgress.upsert({ where: { participantId_campaignId: { participantId: person.id, campaignId: campaign.id } }, create: { participantId: person.id, campaignId: campaign.id }, update: {} });
      await tx.collectionCard.createMany({ data: [{ progressId: progress.id, cardId: card.id }], skipDuplicates: true });
      await tx.auditLog.create({ data: { actorId: scope.admin.id, shoppingId: scope.shopping.id, campaignId: campaign.id, action: 'PRIZE_ASSIGNED_MANUALLY', entityType: 'Participation', entityId: participation.id, metadata: { participantId: person.id, prizeId: prize.id, card: card.publicId, reason: input.reason ?? null } } });
      return { participant: [person.firstName, person.lastName].filter(Boolean).join(' '), prize: prize.name, sphere: card.location ?? card.publicId, code: rawCode, redeemedOnPlatform: onPlatform, expiresAt };
    });
    if ('error' in result) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}
