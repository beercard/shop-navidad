import { NextRequest, NextResponse } from 'next/server';
import { authFailure, getAdminShopping } from '@/lib/admin';
import { prisma } from '@/lib/db';
import { apiError, serviceUnavailable } from '@/lib/http';

const FILTERS = ['all', 'pending'] as const;
type Filter = (typeof FILTERS)[number];

const day = (date: Date) => date.toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric' });
const cell = (value: string | number) => {
  const text = String(value);
  // Evita que Excel interprete como fórmula un texto cargado por el participante.
  const safe = /^[=+\-@]/.test(text) && !/^\+?\d+$/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
};

/**
 * Descarga de participantes de la campaña activa en CSV (separado por ";" para que Excel en español lo abra en
 * columnas). `filter=pending` deja solo a quienes tienen premios sin canjear y vigentes, para avisarles que vayan a
 * canjearlos. Incluye el celular completo en formato WhatsApp (549…), así que solo la usa el administrador general y
 * cada descarga queda en la auditoría. El DNI nunca se exporta.
 */
export async function GET(request: NextRequest) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const params = request.nextUrl.searchParams;
    const scope = await getAdminShopping(params.get('shoppingSlug') ?? '', ['SUPERADMIN']);
    if ('error' in scope) { const failure = authFailure(scope.error); return NextResponse.json({ error: failure.error }, { status: failure.statusCode }); }
    const filter = (FILTERS as readonly string[]).includes(params.get('filter') ?? '') ? params.get('filter') as Filter : 'all';
    const campaign = await prisma.campaign.findFirst({ where: { shoppingId: scope.shopping.id, status: 'ACTIVE' }, orderBy: { startsAt: 'desc' }, select: { id: true, slug: true } });
    if (!campaign) return NextResponse.json({ error: 'No hay una campaña activa en este shopping.' }, { status: 404 });
    const now = new Date();
    const rows = await prisma.participant.findMany({
      where: { shoppingId: scope.shopping.id, campaignId: campaign.id },
      select: {
        firstName: true, lastName: true, phone: true, phoneNormalized: true, createdAt: true,
        participations: {
          where: { campaignId: campaign.id },
          select: { status: true, prize: { select: { name: true } }, redeemCode: { select: { status: true, expiresAt: true } } },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const header = ['Nombre', 'Apellido', 'Celular (WhatsApp)', 'Registro', 'Esferas tocadas', 'Premios ganados', 'Premios canjeados', 'Premios sin canjear', 'Detalle sin canjear', 'Vencen'];
    const lines: string[] = [header.map(cell).join(';')];
    let people = 0;
    let pendingTotal = 0;
    for (const person of rows) {
      const won = person.participations.filter((play) => play.prize && play.status !== 'VOID');
      const redeemed = won.filter((play) => play.status === 'REDEEMED' || play.redeemCode?.status === 'REDEEMED');
      const pending = won.filter((play) => play.status === 'WON' && play.redeemCode?.status === 'ISSUED' && play.redeemCode.expiresAt > now);
      if (filter === 'pending' && !pending.length) continue;
      people += 1;
      pendingTotal += pending.length;
      const phone = (person.phoneNormalized ?? person.phone ?? '').replace(/^\+/, '');
      // El cupón vence a las 00:00 del día siguiente: en "Vencen" se muestra el último día válido (de ahí el -1 ms).
      const expires = pending.map((play) => play.redeemCode!.expiresAt.getTime());
      lines.push([
        person.firstName?.trim() ?? '', person.lastName?.trim() ?? '', phone, day(person.createdAt),
        person.participations.filter((play) => play.status !== 'VOID').length, won.length, redeemed.length, pending.length,
        pending.map((play) => play.prize!.name).join(' | '), expires.length ? day(new Date(Math.min(...expires) - 1)) : '',
      ].map(cell).join(';'));
    }
    await prisma.auditLog.create({ data: { actorId: scope.admin.id, shoppingId: scope.shopping.id, campaignId: campaign.id, action: 'PARTICIPANTS_EXPORTED', entityType: 'Campaign', entityId: campaign.id, metadata: { filter, participants: people, pendingPrizes: pendingTotal } } });
    const today = now.toISOString().slice(0, 10);
    const name = filter === 'pending' ? `${scope.shopping.slug}-premios-sin-canjear-${today}.csv` : `${scope.shopping.slug}-participantes-${today}.csv`;
    return new NextResponse(`﻿${lines.join('\r\n')}\r\n`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'private, no-store' } });
  } catch (error) { return apiError(error); }
}
