// Estadísticas de campaña para el panel de administración: embudo, esferas, premios, días y comercios.
// Todo se calcula con agregados en la base (groupBy / SQL), nunca fila por fila.
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import type { ShoppingBrandId } from '@/lib/brand';
import { toqueNumber, wishForCard } from '@/lib/toques';

export const POSTER_VIEW_EVENT = 'POSTER_VIEW';
export type PosterChannel = 'qr' | 'nfc' | 'direct';
type ChannelCounts = Record<PosterChannel, number>;

const ARGENTINA_UTC_OFFSET_MS = 3 * 60 * 60_000;
const DAY_MS = 86_400_000;
const MAX_DAILY_ROWS = 62;

/** Canal del cartel según el parámetro `c`. Solo se aceptan los valores exactos `qr` y `nfc`; el resto es acceso directo. */
export function parsePosterChannel(raw: string | null | undefined): PosterChannel {
  return raw === 'qr' || raw === 'nfc' ? raw : 'direct';
}

/** Fecha de Argentina (UTC-3, sin horario de verano) en formato AAAA-MM-DD. */
export function argentinaDate(date: Date = new Date()): string {
  return new Date(date.getTime() - ARGENTINA_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

/** Instante UTC en el que empieza un día de Argentina. */
function argentinaDayStart(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + ARGENTINA_UTC_OFFSET_MS);
}
function addDays(day: string, amount: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + amount * DAY_MS).toISOString().slice(0, 10);
}
function diffDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY_MS);
}

/**
 * Registra que alguien abrió la página de un cartel. Una sola fila por cartel, visitante y día de Argentina
 * (`dedupeKey` único): recargar la página no suma visitas. Nunca lanza: la medición no puede romper la respuesta pública.
 */
export async function recordPosterView(input: {
  shoppingId: string;
  campaignId: string;
  cardId: string;
  participantId: string | null;
  visitorHash: string;
  channel: PosterChannel;
}): Promise<void> {
  try {
    const visitor = input.participantId ?? input.visitorHash;
    await prisma.event.createMany({
      data: [{
        eventType: POSTER_VIEW_EVENT,
        shoppingId: input.shoppingId,
        campaignId: input.campaignId,
        cardId: input.cardId,
        participantId: input.participantId,
        dedupeKey: `poster-view:${input.cardId}:${visitor}:${argentinaDate()}`,
        // `v` permite unir la visita anónima previa al registro con la persona ya registrada.
        metadata: { channel: input.channel, v: input.visitorHash },
      }],
      skipDuplicates: true,
    });
  } catch (error) {
    console.error('No se pudo registrar la visita al cartel', error);
  }
}

export type CampaignStats = {
  generatedAt: string;
  timezone: string;
  today: string;
  shopping: { slug: string; name: string };
  campaign: { id: string; slug: string; name: string; status: string; startsAt: string; endsAt: string; startDate: string; endDate: string; daysElapsed: number; daysRemaining: number };
  campaigns: { id: string; slug: string; name: string; status: string }[];
  tracking: { posterViewsSince: string | null };
  headline: { participants: number; toques: number; prizesAwarded: number; prizesRedeemed: number; redemptionRate: number | null; uniqueVisitors: number; posterViews: number };
  /** Estado real de los cupones: stock que queda por entregar, canjes validados en el local, canjes en la plataforma propia del local (se marcan solos), sin canjear y vigentes, y vencidos. */
  coupons: { available: number; redeemedInStore: number; redeemedOnPlatform: number; pending: number; expired: number };
  funnel: { visited: number; registered: number; played: number; completedAll: number; totalPosters: number; droppedBeforeRegistering: number; registeredWithoutPlaying: number };
  completion: { totalPosters: number; completedAll: number; distribution: { posters: number; participants: number }[] };
  posters: {
    cardId: string; publicId: string; number: number | null; wish: string; location: string | null; status: string;
    views: number; uniqueVisitors: number; viewsByChannel: ChannelCounts;
    toques: number; toquesByChannel: ChannelCounts; prizesAwarded: number; conversionRate: number | null;
    /** Cupones de los premios que salieron en esta esfera, por estado. */
    redeemedInStore: number; redeemedOnPlatform: number; pendingCoupons: number; expiredCoupons: number;
  }[];
  prizes: {
    id: string; name: string; active: boolean; totalStock: number; remainingStock: number;
    awarded: number; redeemed: number; awardedToday: number; dailyLimit: number | null;
    avgPerDay: number; projectedRunOutDate: string | null; lastsUntilEnd: boolean; neededPerDay: number | null;
    status: 'ok' | 'risk' | 'out' | 'idle';
  }[];
  daily: { date: string; views: number; toques: number; newParticipants: number; prizesAwarded: number; prizesRedeemed: number }[];
  merchants: { id: string | null; name: string; active: boolean; redemptions: number }[];
};

const emptyChannels = (): ChannelCounts => ({ qr: 0, nfc: 0, direct: 0 });
const rate = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 1000) / 1000 : null);

/**
 * Estadísticas completas de una campaña de un shopping. `campaignRef` puede ser el id o el slug;
 * sin él se usa la campaña activa vigente (o la más reciente). Devuelve null si la campaña pedida no existe.
 */
export async function getCampaignStats(shopping: { id: string; slug: string; name: string }, campaignRef?: string | null): Promise<CampaignStats | null> {
  const now = new Date();
  const today = argentinaDate(now);
  const campaigns = await prisma.campaign.findMany({
    where: { shoppingId: shopping.id },
    select: { id: true, slug: true, name: true, status: true, startsAt: true, endsAt: true },
    orderBy: { startsAt: 'desc' },
  });
  const campaign = campaignRef
    ? campaigns.find((item) => item.id === campaignRef || item.slug === campaignRef)
    : campaigns.find((item) => item.status === 'ACTIVE' && item.startsAt <= now && item.endsAt > now)
      ?? campaigns.find((item) => item.status === 'ACTIVE')
      ?? campaigns[0];
  if (!campaign) return null;

  const campaignId = campaign.id;
  const shoppingId = shopping.id;
  const todayStart = argentinaDayStart(today);
  // Solo cuenta lo ocurrido desde el inicio de la campaña: las pruebas previas al lanzamiento no suman.
  const since = campaign.startsAt;
  const arDay = (column: Prisma.Sql) => Prisma.sql`to_char(${column} - interval '3 hours', 'YYYY-MM-DD')`;
  const awardedFilter = Prisma.sql`"prizeId" IS NOT NULL AND status NOT IN ('VOID', 'NO_PRIZE')`;

  // Visitas a carteles. El visitante es la persona registrada si se conoce; si la visita fue anónima se une por la
  // huella `v` a la persona que después se registró desde el mismo dispositivo, y si no queda como anónima.
  // Una visita = un visitante en un cartel en un día de Argentina, con el canal de su primera apertura.
  const viewsCte = Prisma.sql`
    WITH links AS (
      SELECT metadata->>'v' AS v, min("participantId") AS pid
      FROM events
      WHERE "campaignId" = ${campaignId} AND "shoppingId" = ${shoppingId} AND "eventType" = ${POSTER_VIEW_EVENT}
        AND "participantId" IS NOT NULL AND metadata->>'v' IS NOT NULL AND "createdAt" >= ${since}
      GROUP BY 1
    ), views AS (
      SELECT e."cardId" AS card_id, e."createdAt" AS created_at,
        CASE WHEN e.metadata->>'channel' IN ('qr', 'nfc') THEN e.metadata->>'channel' ELSE 'direct' END AS channel,
        coalesce(e."participantId", l.pid, 'anon:' || coalesce(e.metadata->>'v', e.id)) AS visitor,
        ${arDay(Prisma.sql`e."createdAt"`)} AS day
      FROM events e
      LEFT JOIN links l ON e."participantId" IS NULL AND l.v = e.metadata->>'v'
      WHERE e."campaignId" = ${campaignId} AND e."shoppingId" = ${shoppingId} AND e."eventType" = ${POSTER_VIEW_EVENT} AND e."cardId" IS NOT NULL AND e."createdAt" >= ${since}
    ), daily_views AS (
      SELECT DISTINCT ON (card_id, visitor, day) card_id, visitor, day, channel
      FROM views ORDER BY card_id, visitor, day, created_at
    )`;

  const [
    cards, prizes, merchants, viewsByCard, viewTotals, viewsByDay, toquesByCard, awardedByPrize, redeemedByPrize,
    playsByDay, participantsByDay, redeemedByDay, distributionRows, registered, registeredWithoutPlaying, redeemedByMerchant,
  ] = await Promise.all([
    prisma.card.findMany({ where: { campaignId, shoppingId }, select: { id: true, publicId: true, location: true, status: true, place: { select: { name: true } } } }),
    prisma.prize.findMany({ where: { campaignId, shoppingId }, select: { id: true, name: true, active: true, totalStock: true, remainingStock: true, dailyLimit: true }, orderBy: { name: 'asc' } }),
    prisma.merchant.findMany({ where: { shoppingId }, select: { id: true, name: true, active: true }, orderBy: { name: 'asc' } }),
    prisma.$queryRaw<{ card_id: string; views: number; qr: number; nfc: number; direct: number; visitors: number }[]>(Prisma.sql`${viewsCte}
      SELECT card_id, count(*)::int AS views,
        (count(*) FILTER (WHERE channel = 'qr'))::int AS qr,
        (count(*) FILTER (WHERE channel = 'nfc'))::int AS nfc,
        (count(*) FILTER (WHERE channel = 'direct'))::int AS direct,
        count(DISTINCT visitor)::int AS visitors
      FROM daily_views GROUP BY card_id`),
    prisma.$queryRaw<{ views: number; anonymous: number; known: number; since: Date | null }[]>(Prisma.sql`${viewsCte}
      SELECT (SELECT count(*) FROM daily_views)::int AS views,
        (SELECT count(DISTINCT visitor) FROM views WHERE visitor LIKE 'anon:%')::int AS anonymous,
        (SELECT count(*) FROM participants p
          WHERE p."campaignId" = ${campaignId} AND p."shoppingId" = ${shoppingId} AND p."createdAt" >= ${since}
            AND (p."dniHash" IS NOT NULL
              OR EXISTS (SELECT 1 FROM participations pt WHERE pt."participantId" = p.id AND pt."campaignId" = ${campaignId} AND pt."createdAt" >= ${since})
              OR p.id IN (SELECT visitor FROM views)))::int AS known,
        (SELECT min(created_at) FROM views) AS since`),
    prisma.$queryRaw<{ day: string; views: number }[]>(Prisma.sql`${viewsCte}
      SELECT day, count(*)::int AS views FROM daily_views GROUP BY day`),
    // Canal de cada toque: el de la visita más reciente de esa persona a ese cartel (preferentemente anterior al toque).
    prisma.$queryRaw<{ card_id: string; channel: PosterChannel; toques: number; prizes: number }[]>(Prisma.sql`${viewsCte},
      attributed AS (
        SELECT DISTINCT ON (pt.id) pt.id, pt."cardId" AS card_id, coalesce(v.channel, 'direct') AS channel,
          (pt."prizeId" IS NOT NULL AND pt.status <> 'NO_PRIZE') AS awarded
        FROM participations pt
        LEFT JOIN views v ON v.card_id = pt."cardId" AND v.visitor = pt."participantId"
        WHERE pt."campaignId" = ${campaignId} AND pt."shoppingId" = ${shoppingId} AND pt.status <> 'VOID' AND pt."createdAt" >= ${since}
        ORDER BY pt.id, (v.created_at <= pt."createdAt" + interval '2 minutes') DESC NULLS LAST, v.created_at DESC NULLS LAST
      )
      SELECT card_id, channel, count(*)::int AS toques, (count(*) FILTER (WHERE awarded))::int AS prizes
      FROM attributed GROUP BY card_id, channel`),
    prisma.$queryRaw<{ prize_id: string; awarded: number; today: number }[]>(Prisma.sql`
      SELECT "prizeId" AS prize_id, count(*)::int AS awarded, (count(*) FILTER (WHERE "createdAt" >= ${todayStart}))::int AS today
      FROM participations
      WHERE "campaignId" = ${campaignId} AND "shoppingId" = ${shoppingId} AND "createdAt" >= ${since} AND ${awardedFilter}
      GROUP BY 1`),
    prisma.redeemCode.groupBy({ by: ['prizeId'], where: { campaignId, shoppingId, status: 'REDEEMED', createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.$queryRaw<{ day: string; toques: number; prizes: number }[]>(Prisma.sql`
      SELECT ${arDay(Prisma.sql`"createdAt"`)} AS day, count(*)::int AS toques, (count(*) FILTER (WHERE ${awardedFilter}))::int AS prizes
      FROM participations
      WHERE "campaignId" = ${campaignId} AND "shoppingId" = ${shoppingId} AND "createdAt" >= ${since} AND status <> 'VOID'
      GROUP BY 1`),
    prisma.$queryRaw<{ day: string; participants: number }[]>(Prisma.sql`
      SELECT ${arDay(Prisma.sql`"createdAt"`)} AS day, count(*)::int AS participants
      FROM participants
      WHERE "campaignId" = ${campaignId} AND "shoppingId" = ${shoppingId} AND "dniHash" IS NOT NULL AND "createdAt" >= ${since}
      GROUP BY 1`),
    prisma.$queryRaw<{ day: string; redeemed: number }[]>(Prisma.sql`
      SELECT ${arDay(Prisma.sql`"redeemedAt"`)} AS day, count(*)::int AS redeemed
      FROM redeem_codes
      WHERE "campaignId" = ${campaignId} AND "shoppingId" = ${shoppingId} AND status = 'REDEEMED' AND "createdAt" >= ${since} AND "redeemedAt" IS NOT NULL
      GROUP BY 1`),
    prisma.$queryRaw<{ posters: number; participants: number }[]>(Prisma.sql`
      SELECT posters, count(*)::int AS participants FROM (
        SELECT "participantId", count(DISTINCT "cardId")::int AS posters
        FROM participations
        WHERE "campaignId" = ${campaignId} AND "shoppingId" = ${shoppingId} AND "createdAt" >= ${since} AND status <> 'VOID'
        GROUP BY 1
      ) per_person GROUP BY posters`),
    prisma.participant.count({ where: { campaignId, shoppingId, dniHash: { not: null }, createdAt: { gte: since } } }),
    prisma.participant.count({ where: { campaignId, shoppingId, dniHash: { not: null }, createdAt: { gte: since }, participations: { none: { status: { not: 'VOID' } } } } }),
    prisma.redeemCode.groupBy({ by: ['redeemedMerchantId'], where: { campaignId, shoppingId, status: 'REDEEMED', createdAt: { gte: since } }, _count: { _all: true } }),
  ]);

  // Esferas
  const viewsMap = new Map(viewsByCard.map((row) => [row.card_id, row]));
  const toquesMap = new Map<string, { toques: number; prizes: number; channels: ChannelCounts }>();
  for (const row of toquesByCard) {
    const entry = toquesMap.get(row.card_id) ?? { toques: 0, prizes: 0, channels: emptyChannels() };
    entry.toques += row.toques;
    entry.prizes += row.prizes;
    entry.channels[parsePosterChannel(row.channel)] += row.toques;
    toquesMap.set(row.card_id, entry);
  }
  const brand = shopping.slug as ShoppingBrandId;
  const couponsByCard = new Map((await prisma.$queryRaw<{ card_id: string; in_store: number; on_platform: number; pending: number; expired: number }[]>(Prisma.sql`
    SELECT pt."cardId" AS card_id,
      (count(*) FILTER (WHERE rc.status = 'REDEEMED' AND rc."redeemedById" IS NOT NULL))::int AS in_store,
      (count(*) FILTER (WHERE rc.status = 'REDEEMED' AND rc."redeemedById" IS NULL))::int AS on_platform,
      (count(*) FILTER (WHERE rc.status = 'ISSUED' AND rc."expiresAt" > ${now}))::int AS pending,
      (count(*) FILTER (WHERE rc.status = 'EXPIRED' OR (rc.status = 'ISSUED' AND rc."expiresAt" <= ${now})))::int AS expired
    FROM redeem_codes rc JOIN participations pt ON pt.id = rc."participationId"
    WHERE rc."campaignId" = ${campaignId} AND rc."shoppingId" = ${shoppingId}
    GROUP BY pt."cardId"`)).map((row) => [row.card_id, row]));
  const posters = cards
    .map((card) => {
      const views = viewsMap.get(card.id);
      const plays = toquesMap.get(card.id);
      const number = toqueNumber(brand, card.publicId);
      return {
        cardId: card.id,
        publicId: card.publicId,
        number,
        wish: wishForCard(brand, card.publicId) as string,
        location: card.location?.trim() || card.place?.name || null,
        status: card.status as string,
        views: views?.views ?? 0,
        uniqueVisitors: views?.visitors ?? 0,
        viewsByChannel: views ? { qr: views.qr, nfc: views.nfc, direct: views.direct } : emptyChannels(),
        toques: plays?.toques ?? 0,
        toquesByChannel: plays?.channels ?? emptyChannels(),
        prizesAwarded: plays?.prizes ?? 0,
        // Si hay más toques que visitantes medidos (toques anteriores a la medición de visitas), la conversión no es confiable.
        conversionRate: (plays?.toques ?? 0) <= (views?.visitors ?? 0) ? rate(plays?.toques ?? 0, views?.visitors ?? 0) : null,
        redeemedInStore: couponsByCard.get(card.id)?.in_store ?? 0,
        redeemedOnPlatform: couponsByCard.get(card.id)?.on_platform ?? 0,
        pendingCoupons: couponsByCard.get(card.id)?.pending ?? 0,
        expiredCoupons: couponsByCard.get(card.id)?.expired ?? 0,
      };
    })
    // Sin actividad, las tarjetas que no son carteles impresos y no están activas no aportan al tablero.
    .filter((poster) => poster.number !== null || poster.status === 'ACTIVE' || poster.views > 0 || poster.toques > 0)
    .sort((a, b) => b.toques - a.toques || b.views - a.views || (a.number ?? 999) - (b.number ?? 999) || a.publicId.localeCompare(b.publicId));

  // Embudo y esferas completadas
  const activeCards = cards.filter((card) => card.status === 'ACTIVE').length;
  const totalPosters = activeCards || cards.length;
  const played = distributionRows.reduce((sum, row) => sum + row.participants, 0);
  const completedAll = totalPosters > 0 ? distributionRows.filter((row) => row.posters >= totalPosters).reduce((sum, row) => sum + row.participants, 0) : 0;
  const distributionMap = new Map<number, number>();
  for (const row of distributionRows) {
    const bucket = Math.min(row.posters, Math.max(totalPosters, 1));
    distributionMap.set(bucket, (distributionMap.get(bucket) ?? 0) + row.participants);
  }
  const distribution = Array.from({ length: totalPosters }, (_, index) => ({ posters: index + 1, participants: distributionMap.get(index + 1) ?? 0 }));
  const totals = viewTotals[0] ?? { views: 0, anonymous: 0, known: 0, since: null };
  const visited = totals.anonymous + totals.known;

  // Fechas de la campaña (días de Argentina)
  const startDate = argentinaDate(campaign.startsAt);
  const endDate = argentinaDate(new Date(campaign.endsAt.getTime() - 1));
  const activityDays = [...playsByDay.map((row) => row.day), ...participantsByDay.map((row) => row.day), ...redeemedByDay.map((row) => row.day), ...viewsByDay.map((row) => row.day)].sort();
  const rateStart = startDate;
  const rateEnd = today > endDate ? endDate : today;
  const daysElapsed = Math.max(1, diffDays(rateStart, rateEnd) + 1);
  const projectionBase = today < startDate ? startDate : today;
  const daysRemaining = Math.max(0, diffDays(projectionBase, endDate) + 1);

  // Premios y proyección de stock
  const awardedMap = new Map(awardedByPrize.map((row) => [row.prize_id, row]));
  const redeemedMap = new Map(redeemedByPrize.map((row) => [row.prizeId, row._count._all]));
  const prizeRows = prizes.map((prize) => {
    const awarded = awardedMap.get(prize.id)?.awarded ?? 0;
    const avgPerDay = Math.round((awarded / daysElapsed) * 100) / 100;
    let projectedRunOutDate: string | null = null;
    let status: CampaignStats['prizes'][number]['status'] = 'ok';
    if (prize.remainingStock <= 0) { status = 'out'; projectedRunOutDate = awarded > 0 ? today : null; }
    else if (awarded === 0) status = 'idle';
    else if (daysRemaining > 0) {
      projectedRunOutDate = addDays(projectionBase, Math.min(3650, Math.floor(prize.remainingStock / (awarded / daysElapsed))));
      if (projectedRunOutDate < endDate) status = 'risk';
    }
    return {
      id: prize.id,
      name: prize.name,
      active: prize.active,
      totalStock: prize.totalStock,
      remainingStock: prize.remainingStock,
      awarded,
      redeemed: redeemedMap.get(prize.id) ?? 0,
      awardedToday: awardedMap.get(prize.id)?.today ?? 0,
      dailyLimit: prize.dailyLimit,
      avgPerDay,
      projectedRunOutDate,
      lastsUntilEnd: status === 'ok' || status === 'idle',
      neededPerDay: daysRemaining > 0 ? Math.round((prize.remainingStock / daysRemaining) * 100) / 100 : null,
      status,
    };
  });
  const prizesAwarded = prizeRows.reduce((sum, row) => sum + row.awarded, 0);
  const prizesRedeemed = prizeRows.reduce((sum, row) => sum + row.redeemed, 0);

  // Serie diaria continua, sin huecos
  const dailyMap = new Map<string, CampaignStats['daily'][number]>();
  const dayRow = (date: string) => {
    let row = dailyMap.get(date);
    if (!row) { row = { date, views: 0, toques: 0, newParticipants: 0, prizesAwarded: 0, prizesRedeemed: 0 }; dailyMap.set(date, row); }
    return row;
  };
  for (const row of viewsByDay) dayRow(row.day).views = row.views;
  for (const row of playsByDay) { dayRow(row.day).toques = row.toques; dayRow(row.day).prizesAwarded = row.prizes; }
  for (const row of participantsByDay) dayRow(row.day).newParticipants = row.participants;
  for (const row of redeemedByDay) dayRow(row.day).prizesRedeemed = row.redeemed;
  const daily: CampaignStats['daily'] = [];
  if (activityDays.length || startDate <= today) {
    let first = activityDays[0] && activityDays[0] < startDate ? activityDays[0] : (startDate <= today ? startDate : activityDays[0]);
    const lastActivity = activityDays[activityDays.length - 1];
    const last = lastActivity && lastActivity > rateEnd ? lastActivity : (today < startDate ? lastActivity ?? today : rateEnd);
    if (first && last) {
      if (diffDays(first, last) + 1 > MAX_DAILY_ROWS) first = addDays(last, -(MAX_DAILY_ROWS - 1));
      for (let day = first; day <= last; day = addDays(day, 1)) daily.push(dailyMap.get(day) ?? { date: day, views: 0, toques: 0, newParticipants: 0, prizesAwarded: 0, prizesRedeemed: 0 });
    }
  }

  // Canjes por comercio
  const merchantCounts = new Map(redeemedByMerchant.map((row) => [row.redeemedMerchantId, row._count._all]));
  const merchantRows: CampaignStats['merchants'] = merchants.map((merchant) => ({ id: merchant.id, name: merchant.name, active: merchant.active, redemptions: merchantCounts.get(merchant.id) ?? 0 }));
  const knownMerchants = new Set(merchants.map((merchant) => merchant.id));
  const unassigned = [...merchantCounts].filter(([id]) => !id || !knownMerchants.has(id)).reduce((sum, [, count]) => sum + count, 0);
  if (unassigned > 0) merchantRows.push({ id: null, name: 'Canjes sin comercio asignado', active: true, redemptions: unassigned });
  merchantRows.sort((a, b) => b.redemptions - a.redemptions || a.name.localeCompare(b.name, 'es'));

  const couponRows = await prisma.$queryRaw<{ in_store: number; on_platform: number; pending: number; expired: number }[]>(Prisma.sql`
      SELECT (count(*) FILTER (WHERE status = 'REDEEMED' AND "redeemedById" IS NOT NULL))::int AS in_store,
        (count(*) FILTER (WHERE status = 'REDEEMED' AND "redeemedById" IS NULL))::int AS on_platform,
        (count(*) FILTER (WHERE status = 'ISSUED' AND "expiresAt" > ${now}))::int AS pending,
        (count(*) FILTER (WHERE status = 'EXPIRED' OR (status = 'ISSUED' AND "expiresAt" <= ${now})))::int AS expired
      FROM redeem_codes WHERE "campaignId" = ${campaignId} AND "shoppingId" = ${shoppingId}`);
  const coupon = couponRows[0] ?? { in_store: 0, on_platform: 0, pending: 0, expired: 0 };
  const coupons = { available: prizes.filter((prize) => prize.active).reduce((sum, prize) => sum + Math.max(0, prize.remainingStock), 0), redeemedInStore: coupon.in_store, redeemedOnPlatform: coupon.on_platform, pending: coupon.pending, expired: coupon.expired };

  return {
    generatedAt: now.toISOString(),
    timezone: 'America/Argentina/Buenos_Aires (UTC-3)',
    today,
    shopping: { slug: shopping.slug, name: shopping.name },
    campaign: { id: campaign.id, slug: campaign.slug, name: campaign.name, status: campaign.status, startsAt: campaign.startsAt.toISOString(), endsAt: campaign.endsAt.toISOString(), startDate, endDate, daysElapsed, daysRemaining },
    campaigns: campaigns.map(({ id, slug, name, status }) => ({ id, slug, name, status })),
    tracking: { posterViewsSince: totals.since ? new Date(totals.since).toISOString() : null },
    headline: { participants: registered, toques: playsByDay.reduce((sum, row) => sum + row.toques, 0), prizesAwarded, prizesRedeemed, redemptionRate: rate(prizesRedeemed, prizesAwarded), uniqueVisitors: visited, posterViews: totals.views },
    coupons,
    funnel: { visited, registered, played, completedAll, totalPosters, droppedBeforeRegistering: Math.max(0, visited - registered), registeredWithoutPlaying },
    completion: { totalPosters, completedAll, distribution },
    posters,
    prizes: prizeRows,
    daily,
    merchants: merchantRows,
  };
}

const csvCell = (value: string | number | null) => (typeof value === 'number' ? String(value) : `"${(value ?? '').replaceAll('"', '""')}"`);
const csvPercent = (value: number | null) => (value === null ? '' : `${String(Math.round(value * 1000) / 10).replace('.', ',')}%`);

/** CSV de la tabla de esferas (con BOM lo agrega la ruta). */
export function postersCsv(stats: CampaignStats): string {
  const header = 'Cartel,Código,Deseo,Ubicación,Visitas,Visitantes únicos,Visitas QR,Visitas NFC,Visitas directas,Toques,Toques QR,Toques NFC,Toques directos,Premios entregados,Conversión';
  return [header, ...stats.posters.map((p) => [
    p.number ?? '', csvCell(p.publicId), csvCell(p.wish), csvCell(p.location), p.views, p.uniqueVisitors, p.viewsByChannel.qr, p.viewsByChannel.nfc, p.viewsByChannel.direct,
    p.toques, p.toquesByChannel.qr, p.toquesByChannel.nfc, p.toquesByChannel.direct, p.prizesAwarded, csvCell(csvPercent(p.conversionRate)),
  ].join(','))].join('\r\n');
}

/** CSV de la tabla de premios. Los decimales van entre comillas con coma, como los lee una planilla en español. */
export function prizesCsv(stats: CampaignStats): string {
  const decimal = (value: number | null) => csvCell(value === null ? '' : String(value).replace('.', ','));
  const header = 'Premio,Activo,Stock total,Entregados,Canjeados,Quedan,Entregados hoy,Tope diario,Promedio por día,Se agotaría el,Alcanza hasta el final,Ritmo máximo por día';
  return [header, ...stats.prizes.map((p) => [
    csvCell(p.name), csvCell(p.active ? 'Sí' : 'No'), p.totalStock, p.awarded, p.redeemed, p.remainingStock, p.awardedToday, p.dailyLimit ?? '',
    decimal(p.avgPerDay), csvCell(p.projectedRunOutDate), csvCell(p.status === 'out' ? 'Agotado' : p.lastsUntilEnd ? 'Sí' : 'No'), decimal(p.neededPerDay),
  ].join(','))].join('\r\n');
}
