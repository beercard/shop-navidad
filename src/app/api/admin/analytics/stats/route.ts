import { NextRequest, NextResponse } from 'next/server';
import { authFailure, getAdminShopping } from '@/lib/admin';
import { getCampaignStats } from '@/lib/campaign-stats';
import { apiError, serviceUnavailable } from '@/lib/http';

/**
 * Tablero de estadísticas de una campaña: embudo, esferas, premios, días y comercios en una sola respuesta.
 * SUPERADMIN consulta cualquier shopping; SHOPPING_OPERATOR solo los que tiene asignados (lo resuelve getAdminShopping).
 */
export async function GET(request: NextRequest) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const scope = await getAdminShopping(request.nextUrl.searchParams.get('shoppingSlug') ?? '', ['SUPERADMIN', 'SHOPPING_OPERATOR']);
    if ('error' in scope) { const failure = authFailure(scope.error); return NextResponse.json({ error: failure.error }, { status: failure.statusCode }); }
    const campaignRef = request.nextUrl.searchParams.get('campaign')?.trim() || null;
    if (campaignRef && (campaignRef.length > 120 || !/^[a-zA-Z0-9_-]+$/.test(campaignRef))) return NextResponse.json({ error: 'La campaña indicada no es válida.' }, { status: 400 });
    const stats = await getCampaignStats(scope.shopping, campaignRef);
    if (!stats) return NextResponse.json({ error: campaignRef ? 'No encontramos esa campaña en este shopping.' : 'Este shopping todavía no tiene campañas.', code: 'CAMPAIGN_NOT_FOUND' }, { status: 404 });
    return NextResponse.json(stats, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return apiError(error); }
}
