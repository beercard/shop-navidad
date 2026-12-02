import { NextRequest, NextResponse } from 'next/server';
import { authFailure, getAdminShopping } from '@/lib/admin';
import { prisma } from '@/lib/db';
import { apiError, serviceUnavailable } from '@/lib/http';
import { MERCHANT_COUPON_LOOKUP, MERCHANT_PORTAL_OPENED } from '@/lib/merchant-activity';

type Row = { merchant_id: string; days: number; last_at: Date | null; today: boolean };
type LookupRow = { merchant_id: string; lookups: number; failed: number; last_at: Date | null };

/**
 * Actividad de cada local en el portal de canje: si lo abre, cuándo fue la última vez, cuántos cupones consultó
 * y cuántos tiene pendientes y canjeados. Antes de que existiera el registro de aperturas se usa el último ingreso
 * de sus cuentas y sus canjes, así que "nunca" es seguro: ese local no entró ni canjeó nada.
 */
export async function GET(request: NextRequest) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const scope = await getAdminShopping(request.nextUrl.searchParams.get('shoppingSlug') ?? '', ['SUPERADMIN', 'SHOPPING_OPERATOR']);
    if ('error' in scope) { const failure = authFailure(scope.error); return NextResponse.json({ error: failure.error }, { status: failure.statusCode }); }
    const shoppingId = scope.shopping.id;
    const campaign = await prisma.campaign.findFirst({ where: { shoppingId, status: 'ACTIVE' }, orderBy: { startsAt: 'desc' }, select: { id: true, startsAt: true } });
    const since = campaign?.startsAt ?? new Date(Date.now() - 30 * 86_400_000);
    const todayStart = new Date(new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10) + 'T03:00:00.000Z');

    const [merchants, opens, lookups, awarded, redeemed, validated] = await Promise.all([
      prisma.merchant.findMany({
        where: { shoppingId, active: true, ...(campaign ? { prizes: { some: { prize: { campaignId: campaign.id, active: true } } } } : {}) },
        select: { id: true, name: true, users: { select: { user: { select: { active: true, lastLoginAt: true } } } } },
        orderBy: { name: 'asc' },
      }),
      prisma.$queryRaw<Row[]>`
        SELECT metadata->>'merchantId' AS merchant_id, count(DISTINCT metadata->>'day')::int AS days,
          max(coalesce((metadata->>'lastAt')::timestamptz, "createdAt")) AS last_at,
          bool_or("createdAt" >= ${todayStart} OR (metadata->>'lastAt')::timestamptz >= ${todayStart}) AS today
        FROM events WHERE "shoppingId" = ${shoppingId} AND "eventType" = ${MERCHANT_PORTAL_OPENED} AND "createdAt" >= ${since}
        GROUP BY 1`,
      prisma.$queryRaw<LookupRow[]>`
        SELECT metadata->>'merchantId' AS merchant_id, count(*)::int AS lookups,
          (count(*) FILTER (WHERE metadata->>'result' <> 'VALID'))::int AS failed, max("createdAt") AS last_at
        FROM events WHERE "shoppingId" = ${shoppingId} AND "eventType" = ${MERCHANT_COUPON_LOOKUP} AND "createdAt" >= ${since}
        GROUP BY 1`,
      // Cupones entregados de premios de cada local (un premio compartido cuenta para cada local donde se retira).
      prisma.$queryRaw<{ merchant_id: string; issued: number; pending: number }[]>`
        SELECT pm."merchantId" AS merchant_id, count(*)::int AS issued,
          (count(*) FILTER (WHERE rc.status = 'ISSUED' AND rc."expiresAt" > now()))::int AS pending
        FROM redeem_codes rc JOIN prize_merchants pm ON pm."prizeId" = rc."prizeId"
        WHERE rc."shoppingId" = ${shoppingId} AND rc."createdAt" >= ${since}
        GROUP BY 1`,
      prisma.redeemCode.groupBy({ by: ['redeemedMerchantId'], where: { shoppingId, status: 'REDEEMED', redeemedAt: { gte: since } }, _count: { _all: true }, _max: { redeemedAt: true } }),
      // Para "abrió el portal" solo cuentan los canjes validados por una persona (no los que se canjean en la plataforma del local).
      prisma.redeemCode.groupBy({ by: ['redeemedMerchantId'], where: { shoppingId, status: 'REDEEMED', redeemedAt: { gte: since }, redeemedById: { not: null } }, _max: { redeemedAt: true } }),
    ]);
    const openMap = new Map(opens.map((row) => [row.merchant_id, row]));
    const lookupMap = new Map(lookups.map((row) => [row.merchant_id, row]));
    const awardedMap = new Map(awarded.map((row) => [row.merchant_id, row]));
    const redeemedMap = new Map(redeemed.map((row) => [row.redeemedMerchantId, row]));
    const validatedMap = new Map(validated.map((row) => [row.redeemedMerchantId, row._max.redeemedAt]));
    const max = (...dates: (Date | string | null | undefined)[]) => dates.filter(Boolean).map((d) => new Date(d!)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

    const rows = merchants.map((merchant) => {
      const open = openMap.get(merchant.id);
      const look = lookupMap.get(merchant.id);
      const red = redeemedMap.get(merchant.id);
      const lastLogin = max(...merchant.users.map(({ user }) => (user.lastLoginAt && user.lastLoginAt >= since ? user.lastLoginAt : null)));
      const lastSeen = max(open?.last_at, look?.last_at, validatedMap.get(merchant.id), lastLogin);
      const activeToday = Boolean(open?.today) || Boolean(lastSeen && lastSeen >= todayStart);
      return {
        id: merchant.id,
        name: merchant.name,
        accounts: merchant.users.filter(({ user }) => user.active).length,
        status: activeToday ? 'today' : lastSeen ? 'before' : 'never',
        lastSeen,
        daysOpened: open?.days ?? 0,
        lookups: look?.lookups ?? 0,
        failedLookups: look?.failed ?? 0,
        issued: awardedMap.get(merchant.id)?.issued ?? 0,
        pending: awardedMap.get(merchant.id)?.pending ?? 0,
        redeemed: red?._count._all ?? 0,
        lastRedeemedAt: red?._max.redeemedAt ?? null,
      };
    });
    const totals = {
      merchants: rows.length,
      today: rows.filter((r) => r.status === 'today').length,
      before: rows.filter((r) => r.status === 'before').length,
      never: rows.filter((r) => r.status === 'never').length,
      neverWithPending: rows.filter((r) => r.status === 'never' && r.pending > 0).length,
      pendingAtNever: rows.filter((r) => r.status === 'never').reduce((sum, r) => sum + r.pending, 0),
    };
    return NextResponse.json({ since, trackingNote: 'Aperturas registradas desde el 1/12 a la noche; antes se usa el último ingreso y los canjes.', totals, merchants: rows }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return apiError(error); }
}
