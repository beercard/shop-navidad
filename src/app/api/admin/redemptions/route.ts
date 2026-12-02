import { NextRequest, NextResponse } from 'next/server';
import { authFailure, getAdminShopping } from '@/lib/admin';
import { prisma } from '@/lib/db';
import { apiError, serviceUnavailable } from '@/lib/http';
import { maskPhone } from '@/lib/phone';
import { decryptCode } from '@/lib/security';

/**
 * Premios canjeados del shopping, con la persona, el local y quién lo validó.
 * `merchantId` filtra por local; `format=csv` descarga la lista. Igual que en Participantes, el DNI no se muestra
 * y el celular completo solo lo ve el administrador general.
 */
export async function GET(request: NextRequest) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const params = request.nextUrl.searchParams;
    const scope = await getAdminShopping(params.get('shoppingSlug') ?? '', ['SUPERADMIN', 'SHOPPING_OPERATOR']);
    if ('error' in scope) { const failure = authFailure(scope.error); return NextResponse.json({ error: failure.error }, { status: failure.statusCode }); }
    const merchantId = params.get('merchantId')?.trim() || undefined;
    const rows = await prisma.redeemCode.findMany({
      where: { shoppingId: scope.shopping.id, status: 'REDEEMED', ...(merchantId ? { redeemedMerchantId: merchantId } : {}) },
      select: {
        id: true, redeemedAt: true, codeEncrypted: true,
        prize: { select: { name: true } },
        redeemedMerchant: { select: { id: true, name: true } },
        redeemedBy: { select: { name: true } },
        participation: { select: { participant: { select: { id: true, firstName: true, lastName: true, phone: true, phoneNormalized: true } } } },
      },
      orderBy: { redeemedAt: 'desc' },
      take: 5000,
    });
    const full = scope.admin.role === 'SUPERADMIN';
    const redemptions = rows.map((row) => {
      const person = row.participation.participant;
      const first = person.firstName?.trim() ?? '';
      const last = person.lastName?.trim() ?? '';
      return {
        id: row.id,
        redeemedAt: row.redeemedAt,
        prize: row.prize.name,
        merchantId: row.redeemedMerchant?.id ?? null,
        merchant: row.redeemedMerchant?.name ?? 'Validado desde el panel',
        // Sin persona que valide: se canjeó en la plataforma propia del local (Riccollini, Fundalab).
        validatedBy: row.redeemedBy?.name ?? 'En la plataforma del local',
        coupon: `••••${decryptCode(row.codeEncrypted).replace(/-/g, '').slice(-4).toUpperCase()}`,
        participantId: `P-${person.id.slice(0, 8).toUpperCase()}`,
        person: [first, last ? (full ? last : `${last.charAt(0).toUpperCase()}.`) : ''].filter(Boolean).join(' ') || 'Sin nombre',
        phone: full ? (person.phoneNormalized ?? person.phone ?? null) : maskPhone(person.phone),
      };
    });
    if (params.get('format') === 'csv') {
      const esc = (value: string | null) => `"${String(value ?? '').replaceAll('"', '""')}"`;
      const when = (date: Date | null) => (date ? date.toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', dateStyle: 'short', timeStyle: 'short' }) : '');
      const csv = ['Fecha de canje,Local,Premio,Persona,ID participante,Celular,Cupón,Validado por',
        ...redemptions.map((r) => [when(r.redeemedAt), r.merchant, r.prize, r.person, r.participantId, r.phone, r.coupon, r.validatedBy].map((v) => esc(v as string | null)).join(','))].join('\r\n');
      return new NextResponse(`﻿${csv}`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${scope.shopping.slug}-premios-canjeados.csv"`, 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json({ redemptions }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return apiError(error); }
}
