import { NextRequest, NextResponse } from 'next/server';
import { authFailure, getAdminShopping } from '@/lib/admin';
import { getCampaignStats, postersCsv, prizesCsv } from '@/lib/campaign-stats';
import { prisma } from '@/lib/db';
import { apiError, serviceUnavailable } from '@/lib/http';

const csvResponse = (csv: string, filename: string) => new NextResponse(`﻿${csv}`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' } });

/**
 * Descargas CSV. Sin `type` devuelve el informe histórico de tarjetas; `type=posters` y `type=prizes`
 * exportan las tablas del tablero de estadísticas (opcionalmente para una campaña: `campaign=<id o slug>`).
 */
export async function GET(request: NextRequest) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const shoppingSlug = request.nextUrl.searchParams.get('shoppingSlug') ?? '';
    const scope = await getAdminShopping(shoppingSlug, ['SUPERADMIN', 'SHOPPING_OPERATOR']);
    if ('error' in scope) { const failure = authFailure(scope.error); return NextResponse.json({ error: failure.error }, { status: failure.statusCode }); }
    const type = request.nextUrl.searchParams.get('type');
    if (type === 'posters' || type === 'prizes') {
      const campaignRef = request.nextUrl.searchParams.get('campaign')?.trim() || null;
      if (campaignRef && (campaignRef.length > 120 || !/^[a-zA-Z0-9_-]+$/.test(campaignRef))) return NextResponse.json({ error: 'La campaña indicada no es válida.' }, { status: 400 });
      const stats = await getCampaignStats(scope.shopping, campaignRef);
      if (!stats) return NextResponse.json({ error: 'No encontramos esa campaña en este shopping.' }, { status: 404 });
      return type === 'posters'
        ? csvResponse(postersCsv(stats), `${stats.campaign.slug}-esferas-${stats.today}.csv`)
        : csvResponse(prizesCsv(stats), `${stats.campaign.slug}-premios-${stats.today}.csv`);
    }
    if (type) return NextResponse.json({ error: 'El tipo de informe no es válido.' }, { status: 400 });
    const rows = await prisma.card.findMany({ where: { shoppingId: scope.shopping.id }, include: { _count: { select: { participations: true } } }, orderBy: { publicId: 'asc' } });
    const escape = (value: string) => `"${value.replaceAll('"', '""')}"`;
    const csv = ['Tarjeta,Ubicación,Participaciones', ...rows.map((row) => `${escape(row.publicId)},${escape(row.location ?? '')},${row._count.participations}`)].join('\r\n');
    return csvResponse(csv, `${scope.shopping.slug}-informe-tarjetas.csv`);
  } catch (error) { return apiError(error); }
}
