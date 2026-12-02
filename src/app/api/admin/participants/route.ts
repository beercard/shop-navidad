import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import { authFailure, getAdminShopping } from '@/lib/admin';
import { maskPhone } from '@/lib/phone';
import { prisma } from '@/lib/db';
import { apiError, serviceUnavailable } from '@/lib/http';
import { sphereLabels } from '@/lib/sphere-labels';

export async function GET(request: NextRequest) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const scope = await getAdminShopping(request.nextUrl.searchParams.get('shoppingSlug') ?? '', ['SUPERADMIN', 'SHOPPING_OPERATOR']);
    if ('error' in scope) { const failure = authFailure(scope.error); return NextResponse.json({ error: failure.error }, { status: failure.statusCode }); }
    const page = Math.max(1, Number(request.nextUrl.searchParams.get('page') ?? 1));
    const limit = Math.min(100, Math.max(1, Number(request.nextUrl.searchParams.get('limit') ?? 25)));
    const campaignId = request.nextUrl.searchParams.get('campaignId') ?? undefined;
    const [total, rows] = await Promise.all([
      prisma.participant.count({ where: { shoppingId: scope.shopping.id, campaignId } }),
      prisma.participant.findMany({
        where: { shoppingId: scope.shopping.id, campaignId },
        include: {
          collections: {
            where: { campaignId },
            include: { cards: { select: { card: { select: { publicId: true, location: true, place: { select: { name: true } } } } } } },
          },
          participations: {
            where: { campaignId },
            include: { prize: { select: { name: true } }, redeemCode: { select: { status: true, expiresAt: true } } },
            orderBy: { createdAt: 'desc' },
            take: 10,
          },
          events: {
            where: {
              ...(campaignId ? { campaignId } : {}),
              eventType: { in: ['ROUTE_COMPLETION_REWARD_ISSUED', 'EXTRA_RAFFLE_ENTRY_ISSUED', 'EXCLUSIVE_DRAW_ELIGIBILITY_ISSUED'] },
            },
            select: { eventType: true, metadata: true, createdAt: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    // Campaña vigente: cuántas esferas hay para tocar y si la recompensa por recorrido está activa.
    const current = await prisma.campaign.findFirst({ where: { shoppingId: scope.shopping.id, ...(campaignId ? { id: campaignId } : { status: 'ACTIVE' }) }, orderBy: { startsAt: 'desc' }, select: { id: true, settings: true } });
    const activeCards = current ? await prisma.card.findMany({ where: { campaignId: current.id, shoppingId: scope.shopping.id, status: 'ACTIVE' }, select: { publicId: true, location: true, place: { select: { name: true } } } }) : [];
    const totalCards = activeCards.length;
    const labels = sphereLabels(activeCards);
    const settings = current?.settings && typeof current.settings === 'object' && !Array.isArray(current.settings) ? (current.settings as Record<string, unknown>) : {};
    const completionRewardEnabled = settings.completionRewardEnabled !== false;
    // Resumen de toda la campaña (no solo de esta página).
    const since = current ? (await prisma.campaign.findUnique({ where: { id: current.id }, select: { startsAt: true } }))?.startsAt ?? new Date(0) : new Date(0);
    const won = Prisma.sql`pt."prizeId" IS NOT NULL AND pt.status IN ('WON', 'REDEEMED', 'EXPIRED')`;
    const [summaryRow] = await prisma.$queryRaw<{ with_prize: number; all_spheres: number; repeated: number }[]>(Prisma.sql`
      SELECT
        (SELECT count(DISTINCT pt."participantId") FROM participations pt WHERE pt."shoppingId" = ${scope.shopping.id} AND pt."createdAt" >= ${since} AND ${won})::int AS with_prize,
        (SELECT count(*) FROM (SELECT pt."participantId" FROM participations pt JOIN cards c ON c.id = pt."cardId" AND c.status = 'ACTIVE'
            WHERE pt."shoppingId" = ${scope.shopping.id} AND pt."createdAt" >= ${since} AND pt.status <> 'VOID'
            GROUP BY 1 HAVING count(DISTINCT pt."cardId") >= ${totalCards || 1000}) x)::int AS all_spheres,
        (SELECT count(DISTINCT pid) FROM (SELECT pt."participantId" AS pid FROM participations pt JOIN prize_merchants pm ON pm."prizeId" = pt."prizeId"
            WHERE pt."shoppingId" = ${scope.shopping.id} AND pt."createdAt" >= ${since} AND ${won}
            GROUP BY pt."participantId", pm."merchantId" HAVING count(*) > 1) y)::int AS repeated`);
    const participants = rows.map(({ id, createdAt, collections, participations, events, phone, phoneNormalized, firstName, lastName, dniHash }) => {
      const cardIds = Array.from(new Set(collections.flatMap((col) => col.cards.map(({ card }) => card.publicId))));
      // Nombres de las esferas ("Amor 1", "Paz 2"…) en el orden del recorrido, en vez de sus códigos.
      const order = [...labels.keys()];
      const fallback = sphereLabels(collections.flatMap((col) => col.cards.map(({ card }) => card)));
      const sortedLabels = [...cardIds].sort((a, b) => (order.indexOf(a) + 1 || 999) - (order.indexOf(b) + 1 || 999)).map((cardId) => labels.get(cardId) ?? fallback.get(cardId) ?? cardId);
      const prizesWon = participations.filter((p) => p.prize && (p.status === 'WON' || p.status === 'REDEEMED' || p.status === 'EXPIRED')).map((p) => p.prize!.name);
      const rewardEvent = events.find((e) => e.eventType === 'ROUTE_COMPLETION_REWARD_ISSUED');
      const bonusEntry = events.some((e) => e.eventType === 'EXTRA_RAFFLE_ENTRY_ISSUED') ? 1 : 0;
      const exclusiveEligible = events.some((e) => e.eventType === 'EXCLUSIVE_DRAW_ELIGIBILITY_ISSUED');
      const rewardMeta = rewardEvent?.metadata && typeof rewardEvent.metadata === 'object' && !Array.isArray(rewardEvent.metadata)
        ? (rewardEvent.metadata as Record<string, unknown>)
        : null;
      const displayPhone = scope.admin.role === 'SUPERADMIN' ? (phoneNormalized ?? phone ?? null) : maskPhone(phone);
      return {
        id: `P-${id.slice(0, 8).toUpperCase()}`,
        key: id,
        // Nombre de pila e inicial del apellido: alcanza para reconocer a la persona sin exponer el DNI.
        displayName: [firstName?.trim(), lastName?.trim() ? `${lastName.trim().charAt(0).toUpperCase()}.` : ''].filter(Boolean).join(' ') || null,
        registered: Boolean(dniHash),
        phone: displayPhone,
        phoneMasked: maskPhone(phone),
        createdAt,
        collectionProgress: { count: cardIds.length, cardIds, cardLabels: sortedLabels },
        scanRaffleEntries: cardIds.length,
        bonusRaffleEntries: bonusEntry,
        raffleEntries: cardIds.length + bonusEntry,
        exclusiveDrawEligible: exclusiveEligible,
        completionReward: rewardEvent
          ? {
              unlocked: true,
              mode: typeof rewardMeta?.mode === 'string' ? rewardMeta.mode : exclusiveEligible ? 'EXCLUSIVE_DRAW' : 'EXTRA_RAFFLE_ENTRY',
              referenceId: typeof rewardMeta?.referenceId === 'string' ? rewardMeta.referenceId : null,
              completedAt: rewardEvent.createdAt,
            }
          : { unlocked: false, mode: null, referenceId: null, completedAt: null },
        instantPrizeWon: prizesWon[0] ?? null,
        prizesWon,
        participations: participations.map(({ status, createdAt: playedAt, prize, redeemCode }) => ({
          status,
          playedAt,
          prize: prize?.name ?? null,
          redemptionStatus: redeemCode?.status ?? null,
          redeemExpiresAt: redeemCode?.expiresAt ?? null,
        })),
      };
    });
    return NextResponse.json({ participants, meta: { totalCards, completionRewardEnabled, summary: { participants: total, withPrize: summaryRow?.with_prize ?? 0, allSpheres: summaryRow?.all_spheres ?? 0, repeatedMerchant: summaryRow?.repeated ?? 0 } }, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
  } catch (error) { return apiError(error); }
}
