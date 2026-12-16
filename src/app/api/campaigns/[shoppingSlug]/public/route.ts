import { NextRequest, NextResponse } from 'next/server';
import { parsePosterChannel, recordPosterView } from '@/lib/campaign-stats';
import { getClientIp } from '@/lib/client-ip';
import { readCompletionRewardState } from '@/lib/completion-reward';
import { prisma } from '@/lib/db';
import { apiError, serviceUnavailable } from '@/lib/http';
import { readCollectionProgress, participantCookieName } from '@/lib/participants';
import { maskPhone } from '@/lib/phone';
import { sha256 } from '@/lib/security';

const CAMPAIGN_CACHE_MS = 10_000;
const campaignCache = new Map<string, { at: number; value: Promise<Awaited<ReturnType<typeof queryCampaign>>> }>();

/**
 * Shopping + campaña vigente con premios, tarjetas y pistas. Es lo mismo para todas las personas, así que se
 * guarda `CAMPAIGN_CACHE_MS` en memoria: con miles de celulares abiertos evita repetir la consulta más pesada en cada pedido.
 * El stock que se muestra puede tener hasta 10 segundos de atraso; el sorteo siempre usa el stock real.
 */
function loadCampaign(shoppingSlug: string, requestedCampaign: string | undefined, requestedCardId: string | undefined) {
  const key = [shoppingSlug, requestedCampaign ?? '', requestedCardId ?? ''].join('|');
  const hit = campaignCache.get(key);
  if (hit && Date.now() - hit.at < CAMPAIGN_CACHE_MS) return hit.value;
  const value = queryCampaign(shoppingSlug, requestedCampaign, requestedCardId);
  campaignCache.set(key, { at: Date.now(), value });
  value.catch(() => campaignCache.delete(key));
  if (campaignCache.size > 500) {
    for (const [oldKey, entry] of campaignCache) if (Date.now() - entry.at >= CAMPAIGN_CACHE_MS) campaignCache.delete(oldKey);
  }
  return value;
}

async function queryCampaign(shoppingSlug: string, requestedCampaign: string | undefined, requestedCardId: string | undefined) {
  const shopping = await prisma.shopping.findUnique({ where: { slug: shoppingSlug } });
  if (!shopping?.active) return { shopping: null, campaign: null };
  const now = new Date();
  const campaign = await prisma.campaign.findFirst({
    // Si hubiera más de una campaña activa en el shopping, siempre se elige la misma.
    orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
    where: {
      shoppingId: shopping.id,
      ...(requestedCampaign ? { slug: requestedCampaign } : {}),
      ...(requestedCardId
        ? {
            cards: {
              some: {
                shoppingId: shopping.id,
                publicId: requestedCardId,
                status: 'ACTIVE',
                OR: [{ locationId: null }, { place: { active: true } }],
              },
            },
          }
        : {}),
      status: 'ACTIVE',
      startsAt: { lte: now },
      endsAt: { gt: now },
    },
    include: {
      prizes: {
        where: { shoppingId: shopping.id, active: true },
        orderBy: { name: 'asc' },
        include: { merchants: { where: { merchant: { active: true } }, select: { merchant: { select: { name: true } } } } },
      },
      cards: {
        where: {
          shoppingId: shopping.id,
          status: 'ACTIVE',
          OR: [{ locationId: null }, { place: { active: true } }],
        },
        select: { id: true, publicId: true, location: true, kind: true, place: { select: { sector: true } } },
        orderBy: { publicId: 'asc' },
      },
      clues: {
        where: { shoppingId: shopping.id, active: true, startsAt: { lte: now }, endsAt: { gt: now } },
        orderBy: { startsAt: 'desc' },
        select: { text: true, startsAt: true, endsAt: true, card: { select: { publicId: true } } },
      },
    },
  });

  return { shopping, campaign };
}

export async function GET(request: NextRequest, context: { params: Promise<{ shoppingSlug: string }> }) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const { shoppingSlug } = await context.params;
    const requestedCampaign = request.nextUrl.searchParams.get('campaign')?.trim() || undefined;
    const requestedCardId = request.nextUrl.searchParams.get('cardId')?.trim() || undefined;
    if (requestedCardId && (requestedCardId.length > 40 || !/^[a-zA-Z0-9_-]+$/.test(requestedCardId))) {
      return NextResponse.json({ error: 'El identificador de tarjeta no es válido.', code: 'INVALID_CARD_ID' }, { status: 400 });
    }
    const now = new Date();
    const { shopping, campaign } = await loadCampaign(shoppingSlug, requestedCampaign, requestedCardId);
    if (!shopping) {
      return NextResponse.json({ error: 'No encontramos este shopping.', code: 'SHOPPING_NOT_FOUND' }, { status: 404 });
    }

    if (!campaign) {
      return NextResponse.json(
        { error: 'Todavía no hay una campaña activa en este shopping.', code: 'CAMPAIGN_UNAVAILABLE' },
        { status: 404 },
      );
    }

    // Lectura libre de efectos secundarios: no crea participante ni emite cookies.
    const token = request.cookies.get(participantCookieName)?.value;
    const participant = token
      ? await prisma.participant.findUnique({
          where: {
            sessionHash_campaignId_shoppingId: {
              sessionHash: sha256(token),
              campaignId: campaign.id,
              shoppingId: shopping.id,
            },
          },
          select: { id: true, phone: true, consentAt: true, dniHash: true, firstName: true },
        })
      : null;

    // Medición: una visita por cartel, visitante y día. No crea participante ni cookies y nunca interrumpe la respuesta.
    const viewedCard = requestedCardId ? campaign.cards.find((card) => card.publicId === requestedCardId) : undefined;
    const posterView = viewedCard
      ? recordPosterView({
          shoppingId: shopping.id,
          campaignId: campaign.id,
          cardId: viewedCard.id,
          participantId: participant?.id ?? null,
          visitorHash: sha256(`${getClientIp(request)}|${request.headers.get('user-agent') ?? ''}`),
          channel: parsePosterChannel(request.nextUrl.searchParams.get('c')),
        })
      : null;

    const collectionProgress = participant
      ? await readCollectionProgress(participant.id, campaign.id)
      : { count: 0, cardIds: [] };

    // Esferas que el panel reinició porque salieron sin premio (por ejemplo, con el cupo diario lleno) y que esta
    // persona todavía no volvió a tocar: la app le avisa que puede volver a tocarlas para ganar.
    const replayCardIds = participant ? await pendingReplayCards(shopping.id, campaign.id, participant.id, collectionProgress.cardIds, campaign.cards.map((card) => card.publicId)) : [];

    // Premios ganados que la persona todavía no canjeó y siguen vigentes: la app le recuerda que vaya a usarlos.
    const unused = participant
      ? await prisma.redeemCode.aggregate({ where: { campaignId: campaign.id, status: 'ISSUED', expiresAt: { gt: now }, participation: { participantId: participant.id, status: 'WON' } }, _count: { _all: true }, _min: { expiresAt: true } })
      : null;
    const pendingPrizes = unused && unused._count._all > 0 ? { count: unused._count._all, expiresAt: unused._min.expiresAt?.toISOString() ?? null } : null;

    const activeCardPublicIds = campaign.cards.map((c) => c.publicId);
    const completionReward = await readCompletionRewardState({
      campaignId: campaign.id,
      participantId: participant?.id ?? null,
      settings: campaign.settings,
      activeCardPublicIds,
      collectedPublicIds: collectionProgress.cardIds,
    });

    const priorWin = participant
      ? await prisma.participation.findFirst({
          where: {
            participantId: participant.id,
            campaignId: campaign.id,
            OR: [{ status: { in: ['WON', 'REDEEMED'] } }, { prizeId: { not: null } }],
          },
          include: { prize: { select: { id: true, name: true } } },
        })
      : null;

    await posterView;

    return NextResponse.json(
      {
        shopping: { slug: shopping.slug, name: shopping.name, brandSettings: publicBrandSettings(shopping.brandSettings) },
        campaign: {
          id: campaign.id,
          name: campaign.name,
          startsAt: campaign.startsAt,
          endsAt: campaign.endsAt,
          rulesUrl: campaign.rulesUrl,
          settings: publicSettings(campaign.settings),
        },
        prizes: campaign.prizes.map(({ id, name, description, imageUrl, remainingStock, startsAt, endsAt, merchants }) => ({
          merchants: merchants.map(({ merchant }) => merchant.name),
          id,
          name,
          description,
          imageUrl,
          remainingStock,
          available: remainingStock > 0 && (!startsAt || startsAt <= now) && (!endsAt || endsAt > now),
        })),
        // Solo se revelan ubicaciones de tarjetas ya descubiertas por esta persona; el resto queda oculto.
        cards: campaign.cards
          .filter((card) => collectionProgress.cardIds.includes(card.publicId))
          .map(({ publicId, location, kind }) => ({ publicId, location, kind })),
        cardCount: campaign.cards.length,
        zones: zoneProgress(campaign.cards, collectionProgress.cardIds),
        clue: nextClue(campaign.clues, collectionProgress.cardIds),
        collectionProgress,
        replayCardIds,
        pendingPrizes,
        completionReward,
        raffleEntriesCount: completionReward.totalRaffleEntriesCount,
        scanRaffleEntriesCount: completionReward.scanRaffleEntriesCount,
        bonusRaffleEntriesCount: completionReward.bonusRaffleEntriesCount,
        exclusiveDrawEligible: completionReward.exclusiveDrawEligible,
        // Registro completo (con DNI) de la persona de esta sesión en la campaña.
        registered: Boolean(participant?.dniHash),
        firstName: participant?.firstName ?? null,
        participant: participant
          ? {
              id: participant.id,
              registered: Boolean(participant.phone),
              maskedPhone: maskPhone(participant.phone),
            }
          : null,
        instantPrizeWon: priorWin?.prize
          ? { id: priorWin.prize.id, name: priorWin.prize.name, status: priorWin.status }
          : null,
      },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ shoppingSlug: string }> }) {
  return GET(request, context);
}

async function pendingReplayCards(shoppingId: string, campaignId: string, participantId: string, collected: string[], active: string[]) {
  const resets = await prisma.auditLog.findMany({ where: { shoppingId, campaignId, action: 'NO_PRIZE_PLAYS_RESET' }, select: { metadata: true } });
  if (!resets.length) return [];
  const done = new Set(collected);
  const valid = new Set(active);
  const cards = new Set<string>();
  for (const { metadata } of resets) {
    const plays = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as { plays?: unknown }).plays : null;
    if (!Array.isArray(plays)) continue;
    for (const play of plays as { participantId?: unknown; card?: unknown }[]) {
      if (play.participantId === participantId && typeof play.card === 'string' && valid.has(play.card) && !done.has(play.card)) cards.add(play.card);
    }
  }
  return [...cards];
}

type ClueRow = { text: string; startsAt: Date; endsAt: Date; card: { publicId: string } | null };

/**
 * Pista progresiva: primero la de la próxima tarjeta que esta persona todavía no encontró (orden por código);
 * si ya encontró todas las que tienen pista, una pista general. Cada hallazgo hace aparecer la siguiente.
 */
function nextClue(clues: ClueRow[], foundIds: string[]) {
  const found = new Set(foundIds);
  const pending = clues
    .filter((clue) => clue.card && !found.has(clue.card.publicId))
    .sort((a, b) => a.card!.publicId.localeCompare(b.card!.publicId))[0];
  const chosen = pending ?? clues.find((clue) => !clue.card);
  if (!chosen) return null;
  return { text: chosen.text, startsAt: chosen.startsAt, endsAt: chosen.endsAt, forNextCard: Boolean(pending) };
}

/** Avance por zona (sector de la ubicación). Solo cuenta tarjetas: no revela dónde está cada una. */
function zoneProgress(cards: Array<{ publicId: string; place: { sector: string | null } | null }>, foundIds: string[]) {
  const found = new Set(foundIds);
  const zones = new Map<string, { name: string; total: number; found: number }>();
  for (const card of cards) {
    const sector = card.place?.sector?.trim();
    if (!sector) continue;
    const zone = zones.get(sector) ?? { name: sector, total: 0, found: 0 };
    zone.total += 1;
    if (found.has(card.publicId)) zone.found += 1;
    zones.set(sector, zone);
  }
  return [...zones.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function publicSettings(settings: unknown) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
  const allowed = [
    'collectionTarget',
    'collectionUnlockText',
    'publicMessage',
    'completionRewardEnabled',
    'completionRewardMode',
    'requiredCardIds',
    'completionRewardTitle',
    'completionRewardTerms',
    'homeNotice',
  ];
  return Object.fromEntries(Object.entries(settings).filter(([key]) => allowed.includes(key)));
}

function publicBrandSettings(settings: unknown) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
  const allowed = ['primary', 'accent', 'surface', 'text', 'fontPreset', 'publicMessage', 'collectionUnlockText'];
  return Object.fromEntries(Object.entries(settings).filter(([key]) => allowed.includes(key)));
}
