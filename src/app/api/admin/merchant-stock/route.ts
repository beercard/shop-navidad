import { NextRequest, NextResponse } from 'next/server';
import { authFailure, getAdminShopping } from '@/lib/admin';
import { prisma } from '@/lib/db';
import { apiError, serviceUnavailable } from '@/lib/http';

/** Stock que los locales sumaron a sus premios desde el portal, para que el shopping lo controle. */
export async function GET(request: NextRequest) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const scope = await getAdminShopping(request.nextUrl.searchParams.get('shoppingSlug') ?? '', ['SUPERADMIN', 'SHOPPING_OPERATOR']);
    if ('error' in scope) { const failure = authFailure(scope.error); return NextResponse.json({ error: failure.error }, { status: failure.statusCode }); }
    const logs = await prisma.auditLog.findMany({
      where: { shoppingId: scope.shopping.id, action: 'MERCHANT_STOCK_ADDED' },
      orderBy: { createdAt: 'desc' },
      take: 300,
      select: { id: true, createdAt: true, entityId: true, metadata: true, actor: { select: { name: true, email: true } } },
    });
    const prizeIds = [...new Set(logs.map((log) => log.entityId))];
    const merchantIds = [...new Set(logs.map((log) => (log.metadata as { merchantId?: string })?.merchantId).filter(Boolean) as string[])];
    const [prizes, merchants] = await Promise.all([
      prisma.prize.findMany({ where: { id: { in: prizeIds } }, select: { id: true, name: true, remainingStock: true, totalStock: true } }),
      prisma.merchant.findMany({ where: { id: { in: merchantIds } }, select: { id: true, name: true } }),
    ]);
    const loads = logs.map((log) => {
      const meta = (log.metadata ?? {}) as { merchantId?: string; quantity?: number };
      const prize = prizes.find((item) => item.id === log.entityId);
      return {
        id: log.id,
        at: log.createdAt,
        merchant: merchants.find((item) => item.id === meta.merchantId)?.name ?? '—',
        prize: prize?.name ?? 'Premio eliminado',
        quantity: Number(meta.quantity ?? 0),
        by: log.actor?.name ?? log.actor?.email ?? '—',
        remainingNow: prize?.remainingStock ?? null,
        totalNow: prize?.totalStock ?? null,
      };
    });
    return NextResponse.json({ loads, total: loads.reduce((sum, load) => sum + load.quantity, 0) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return apiError(error); }
}
