import { NextRequest, NextResponse } from 'next/server';
import { authFailure, getAdminShopping } from '@/lib/admin';
import { prisma } from '@/lib/db';
import { apiError, serviceUnavailable } from '@/lib/http';
import { sha256 } from '@/lib/security';

/**
 * Quita los premios sin canjear de un participante (por ejemplo, los organizadores que prueban el juego) y los
 * devuelve al stock. Cada cupón queda anulado y su código propio del local (si tenía) vuelve a quedar libre.
 * Los premios ya canjeados no se tocan (se informan aparte), salvo con `includeRedeemed: true`, para canjes de prueba.
 * Con `participationIds` se quitan solo esas jugadas; con `releaseCodes: false` el código no se vuelve a entregar.
 * Solo el administrador general.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ participantId: string }> }) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const { participantId } = await context.params;
    const body = await request.json().catch(() => ({}));
    const scope = await getAdminShopping(typeof body.shoppingSlug === 'string' ? body.shoppingSlug : '', ['SUPERADMIN']);
    if ('error' in scope) { const failure = authFailure(scope.error); return NextResponse.json({ error: failure.error }, { status: failure.statusCode }); }
    const includeRedeemed = body.includeRedeemed === true;
    // Solo estas participaciones (opcional). Sin lista, se quitan todos los premios del participante.
    const onlyIds = Array.isArray(body.participationIds) ? body.participationIds.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0).slice(0, 100) : null;
    if (onlyIds && !onlyIds.length) return NextResponse.json({ error: 'La lista de participaciones está vacía.' }, { status: 400 });
    // `releaseCodes: false`: el cupón se anula pero su código propio del local NO vuelve a entregarse (la persona ya
    // lo vio y podría usarlo en la plataforma del local), y por eso tampoco vuelve la unidad al stock.
    const releaseCodes = body.releaseCodes !== false;
    const reason = typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 200) : 'Premio quitado desde el panel';

    const result = await prisma.$transaction(async (tx) => {
      const person = await tx.participant.findFirst({ where: { id: participantId, shoppingId: scope.shopping.id }, select: { id: true, firstName: true, lastName: true } });
      if (!person) return null;
      const plays = await tx.participation.findMany({
        where: { participantId: person.id, prizeId: { not: null }, status: { in: ['WON', 'EXPIRED', 'REDEEMED'] }, ...(onlyIds ? { id: { in: onlyIds } } : {}) },
        select: { id: true, status: true, prizeId: true, campaignId: true, shoppingId: true, prize: { select: { name: true } }, redeemCode: { select: { id: true, status: true } } },
      });
      const voided: string[] = [];
      const keptRedeemed: string[] = [];
      for (const play of plays) {
        if (!includeRedeemed && (play.status === 'REDEEMED' || play.redeemCode?.status === 'REDEEMED')) { keptRedeemed.push(play.prize!.name); continue; }
        if (play.redeemCode) {
          // Se cambia el hash para liberar el código: si era un código propio del local, se puede volver a entregar.
          await tx.redeemCode.update({ where: { id: play.redeemCode.id }, data: releaseCodes ? { status: 'REVOKED', codeHash: sha256(`void:${play.redeemCode.id}`) } : { status: 'REVOKED' } });
        }
        await tx.participation.update({ where: { id: play.id }, data: { status: 'VOID' } });
        voided.push(play.prize!.name);
        if (!releaseCodes) continue;
        await tx.prize.update({ where: { id: play.prizeId! }, data: { remainingStock: { increment: 1 } } });
        await tx.inventoryMovement.create({ data: { prizeId: play.prizeId!, actorId: scope.admin.id, campaignId: play.campaignId, shoppingId: play.shoppingId, delta: 1, reason: `${reason} · participación ${play.id}` } });
      }
      await tx.auditLog.create({ data: { actorId: scope.admin.id, shoppingId: scope.shopping.id, action: 'PARTICIPANT_PRIZES_VOIDED', entityType: 'Participant', entityId: person.id, metadata: { voided: voided.length, keptRedeemed: keptRedeemed.length, includeRedeemed, releaseCodes, participationIds: onlyIds ?? undefined, reason } } });
      return { participant: [person.firstName, person.lastName].filter(Boolean).join(' '), voided, keptRedeemed };
    });
    if (!result) return NextResponse.json({ error: 'No encontramos ese participante.' }, { status: 404 });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return apiError(error); }
}
