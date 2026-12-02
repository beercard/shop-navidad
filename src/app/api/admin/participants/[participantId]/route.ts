import { NextRequest, NextResponse } from 'next/server';
import { authFailure, getAdminShopping } from '@/lib/admin';
import { prisma } from '@/lib/db';
import { apiError, serviceUnavailable } from '@/lib/http';
import { maskPhone } from '@/lib/phone';
import { sphereLabels } from '@/lib/sphere-labels';

/** Detalle de un participante: cada esfera que tocó, el premio que le salió, de qué local es y si ya lo canjeó. */
export async function GET(request: NextRequest, context: { params: Promise<{ participantId: string }> }) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const { participantId } = await context.params;
    const scope = await getAdminShopping(request.nextUrl.searchParams.get('shoppingSlug') ?? '', ['SUPERADMIN', 'SHOPPING_OPERATOR']);
    if ('error' in scope) { const failure = authFailure(scope.error); return NextResponse.json({ error: failure.error }, { status: failure.statusCode }); }
    const person = await prisma.participant.findFirst({
      where: { id: participantId, shoppingId: scope.shopping.id },
      select: {
        id: true, firstName: true, lastName: true, phone: true, phoneNormalized: true, createdAt: true, dniHash: true,
        campaign: { select: { name: true } },
        participations: {
          where: { status: { not: 'VOID' } },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true, status: true, createdAt: true,
            card: { select: { publicId: true, location: true, place: { select: { name: true } } } },
            prize: { select: { name: true, merchants: { select: { merchant: { select: { name: true } } } } } },
            redeemCode: { select: { status: true, expiresAt: true, redeemedAt: true, redeemedMerchant: { select: { name: true } }, redeemedBy: { select: { name: true } } } },
          },
        },
      },
    });
    if (!person) return NextResponse.json({ error: 'No encontramos ese participante.' }, { status: 404 });
    const activeCards = await prisma.card.findMany({ where: { shoppingId: scope.shopping.id, status: 'ACTIVE', campaign: { status: 'ACTIVE' } }, select: { publicId: true, location: true, place: { select: { name: true } } } });
    const totalCards = activeCards.length;
    const labels = sphereLabels(activeCards);
    const full = scope.admin.role === 'SUPERADMIN';
    const last = person.lastName?.trim() ?? '';
    const now = new Date();
    const plays = person.participations.map((play) => {
      const code = play.redeemCode;
      const state = !play.prize ? 'none' : code?.status === 'REDEEMED' ? 'redeemed' : code?.status === 'REVOKED' ? 'void' : code && code.expiresAt <= now ? 'expired' : 'pending';
      return {
        id: play.id,
        playedAt: play.createdAt,
        sphere: labels.get(play.card.publicId) ?? sphereLabels([play.card]).get(play.card.publicId)!,
        cardId: play.card.publicId,
        prize: play.prize?.name ?? null,
        merchants: play.prize?.merchants.map(({ merchant }) => merchant.name) ?? [],
        state,
        expiresAt: code?.expiresAt ?? null,
        redeemedAt: code?.redeemedAt ?? null,
        redeemedAtMerchant: code?.redeemedMerchant?.name ?? null,
        redeemedBy: code?.redeemedBy?.name ?? null,
      };
    });
    const byMerchant = new Map<string, number>();
    for (const play of plays) for (const merchant of play.merchants) byMerchant.set(merchant, (byMerchant.get(merchant) ?? 0) + 1);
    return NextResponse.json({
      participant: {
        id: `P-${person.id.slice(0, 8).toUpperCase()}`,
        name: [person.firstName?.trim(), last ? (full ? last : `${last.charAt(0).toUpperCase()}.`) : ''].filter(Boolean).join(' ') || 'Sin nombre',
        phone: full ? (person.phoneNormalized ?? person.phone ?? null) : maskPhone(person.phone),
        registered: Boolean(person.dniHash),
        createdAt: person.createdAt,
        campaign: person.campaign?.name ?? null,
      },
      summary: {
        spheres: new Set(plays.map((play) => play.cardId)).size,
        totalCards,
        prizes: plays.filter((play) => play.prize).length,
        redeemed: plays.filter((play) => play.state === 'redeemed').length,
        pending: plays.filter((play) => play.state === 'pending').length,
        repeatedMerchants: [...byMerchant.entries()].filter(([, count]) => count > 1).map(([merchant, count]) => ({ merchant, count })),
      },
      plays,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return apiError(error); }
}
