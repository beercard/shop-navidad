import { getClientIp } from '@/lib/client-ip';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authFailure } from '@/lib/admin';
import { getMerchantScope } from '@/lib/merchant';
import { apiError, serviceUnavailable } from '@/lib/http';
import { checkRateLimit } from '@/lib/rate-limit';
import { sha256 } from '@/lib/security';
import { recordCouponLookup } from '@/lib/merchant-activity';
import { codeHashCandidates } from '@/lib/external-codes';

const schema = z.object({ merchantSlug: z.string().trim().min(1).max(80).optional(), code: z.string().trim().min(8).max(40).transform((value) => value.replace(/\s+/g, '').toUpperCase()).pipe(z.string().regex(/^[A-Z0-9-]{8,40}$/)) });

const noStore = { 'Cache-Control': 'private, no-store' };

export async function POST(request: NextRequest) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const input = schema.parse(await request.json());
    const scope = await getMerchantScope();
    if ('error' in scope) {
      if (scope.error === 'MERCHANT_REQUIRED') return NextResponse.json({ error: 'Elegí un comercio asignado a tu cuenta.' }, { status: 400 });
      const failure = authFailure(scope.error === 'UNAUTHORIZED' ? 'UNAUTHORIZED' : 'FORBIDDEN');
      return NextResponse.json({ error: failure.error }, { status: failure.statusCode });
    }
    if (input.merchantSlug && input.merchantSlug !== scope.merchant.slug) return NextResponse.json({ error: 'Esta cuenta no está habilitada para ese comercio.', code: 'FORBIDDEN' }, { status: 403 });
    // Cada consulta queda registrada para la estadística de actividad de locales del panel.
    const respond = async (body: Record<string, unknown>, init?: ResponseInit) => {
      await recordCouponLookup(scope.merchant, scope.admin.id, typeof body.code === 'string' ? body.code : 'VALID');
      return NextResponse.json(body, init);
    };
    const clientIp = getClientIp(request);
    const limit = await checkRateLimit(`merchant-lookup:${scope.merchant.id}:${sha256(clientIp)}`, 60, 15 * 60_000);
    if (!limit.allowed) return respond({ error: 'Hubo muchos intentos. Esperá unos minutos y probá de nuevo.', code: 'RATE_LIMITED' }, { status: 429 });
    const { prisma } = await import('@/lib/db');
    const redeemCode = await prisma.redeemCode.findFirst({
      where: { codeHash: { in: codeHashCandidates(input.code) }, shoppingId: scope.merchant.shoppingId },
      // Si el código tiene varios usos, primero el que todavía no se canjeó.
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
      include: {
        prize: {
          select: {
            id: true,
            name: true,
            description: true,
            active: true,
            merchants: { select: { merchantId: true, merchant: { select: { name: true, active: true } } } },
          },
        },
        campaign: { select: { name: true, status: true, startsAt: true, endsAt: true } },
        // Datos para el mostrador: nombre y DNI de quien ganó (el local los compara con el documento) y el comercio que ya canjeó.
        participation: { select: { participant: { select: { firstName: true, lastName: true, dni: true } } } },
        redeemedMerchant: { select: { name: true } },
      },
    });
    if (!redeemCode) {
      // El código puede ser real pero de otro shopping de la campaña: se avisa sin revelar nada más que el nombre del shopping.
      const elsewhere = await prisma.redeemCode.findUnique({ where: { codeHash: sha256(input.code) }, select: { shopping: { select: { name: true } } } });
      if (elsewhere) return respond({ error: `Este cupón es de ${elsewhere.shopping.name}. No se puede canjear en este shopping.`, code: 'OTHER_SHOPPING', shoppingName: elsewhere.shopping.name }, { status: 404, headers: noStore });
      return respond({ error: 'Código inválido.', code: 'INVALID_CODE' }, { status: 404, headers: noStore });
    }
    const prize = { name: redeemCode.prize.name };
    const isAuthorized = redeemCode.prize.merchants.some((m) => m.merchantId === scope.merchant.id);
    if (!isAuthorized) {
      const merchants = redeemCode.prize.merchants.filter((m) => m.merchant.active).map((m) => m.merchant.name).sort((a, b) => a.localeCompare(b, 'es')).slice(0, 6);
      return respond({ error: 'Premio no habilitado para este comercio.', code: 'MERCHANT_NOT_AUTHORIZED', prize, merchants }, { status: 403, headers: noStore });
    }
    if (redeemCode.status === 'REDEEMED') {
      return respond({
        error: 'Cupón ya utilizado.',
        code: 'ALREADY_REDEEMED',
        redeemedAt: redeemCode.redeemedAt,
        redeemedHere: redeemCode.redeemedMerchantId === scope.merchant.id,
        redeemedMerchantName: redeemCode.redeemedMerchant?.name ?? null,
        prize,
      }, { status: 409, headers: noStore });
    }
    const now = new Date();
    if (redeemCode.status === 'REVOKED') return respond({ error: 'Cupón anulado. Pedile al cliente que consulte con el shopping.', code: 'CODE_REVOKED', prize }, { status: 410, headers: noStore });
    if (redeemCode.status !== 'ISSUED' || redeemCode.expiresAt <= now) return respond({ error: 'Cupón vencido.', code: 'CODE_EXPIRED', expiresAt: redeemCode.expiresAt.toISOString(), prize }, { status: 410, headers: noStore });
    if (!redeemCode.prize.active || redeemCode.campaign.status !== 'ACTIVE' || redeemCode.campaign.startsAt > now || redeemCode.campaign.endsAt <= now) return respond({ error: 'La campaña o el premio ya no están vigentes.', code: 'OFFER_UNAVAILABLE', prize }, { status: 410, headers: noStore });
    const holder = redeemCode.participation.participant;
    const firstName = holder.firstName?.trim().split(/\s+/)[0] || null;
    return respond({
      valid: true,
      prize: { name: redeemCode.prize.name, description: redeemCode.prize.description },
      campaign: redeemCode.campaign.name,
      expiresAt: redeemCode.expiresAt.toISOString(),
      maskedCode: `••••-${input.code.slice(-4)}`,
      participant: {
        firstName,
        fullName: [holder.firstName, holder.lastName].map((part) => part?.trim()).filter(Boolean).join(' ') || null,
        dni: holder.dni ?? null,
      },
    }, { headers: noStore });
  } catch (error) { return apiError(error); }
}
