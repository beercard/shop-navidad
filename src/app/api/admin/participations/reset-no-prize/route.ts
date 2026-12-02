import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authFailure, getAdminShopping } from '@/lib/admin';
import { prisma } from '@/lib/db';
import { apiError, serviceUnavailable } from '@/lib/http';

const schema = z.object({
  shoppingSlug: z.string().trim().min(1),
  from: z.coerce.date(),
  to: z.coerce.date(),
  dryRun: z.boolean().optional(),
  reason: z.string().trim().max(200).optional(),
});

/**
 * Reinicia las esferas que salieron "sin premio" en un rango de tiempo, para que esas personas puedan volver a
 * tocarlas (por ejemplo, cuando se llenó el cupo diario y no debía). Se borran solo participaciones NO_PRIZE (y la esfera del recorrido), que no
 * tienen cupón ni stock asociado; el detalle queda en la auditoría. Con `dryRun` solo cuenta. Solo el administrador general.
 */
export async function POST(request: NextRequest) {
  if (!process.env.DATABASE_URL) return serviceUnavailable();
  try {
    const input = schema.parse(await request.json());
    const scope = await getAdminShopping(input.shoppingSlug, ['SUPERADMIN']);
    if ('error' in scope) { const failure = authFailure(scope.error); return NextResponse.json({ error: failure.error }, { status: failure.statusCode }); }
    const where = { shoppingId: scope.shopping.id, status: 'NO_PRIZE' as const, prizeId: null, createdAt: { gte: input.from, lt: input.to }, campaign: { status: 'ACTIVE' as const } };
    const rows = await prisma.participation.findMany({ where, select: { id: true, participantId: true, campaignId: true, cardId: true, createdAt: true, card: { select: { publicId: true } } } });
    const people = new Set(rows.map((row) => row.participantId)).size;
    if (input.dryRun || !rows.length) return NextResponse.json({ dryRun: true, plays: rows.length, people });
    const deleted = await prisma.$transaction(async (tx) => {
      const result = await tx.participation.deleteMany({ where: { id: { in: rows.map((row) => row.id) }, status: 'NO_PRIZE', prizeId: null } });
      // La esfera también sale del recorrido de la persona: la app la muestra como "ya tocada" si figura ahí.
      // Al volver a tocarla se agrega de nuevo.
      const progress = await tx.collectionProgress.findMany({ where: { participantId: { in: [...new Set(rows.map((row) => row.participantId))] }, campaignId: { in: [...new Set(rows.map((row) => row.campaignId))] } }, select: { id: true, participantId: true, campaignId: true } });
      const progressOf = new Map(progress.map((item) => [`${item.participantId}:${item.campaignId}`, item.id]));
      for (const row of rows) {
        const progressId = progressOf.get(`${row.participantId}:${row.campaignId}`);
        if (progressId) await tx.collectionCard.deleteMany({ where: { progressId, cardId: row.cardId } });
      }
      await tx.auditLog.create({
        data: {
          actorId: scope.admin.id, shoppingId: scope.shopping.id, campaignId: rows[0].campaignId, action: 'NO_PRIZE_PLAYS_RESET', entityType: 'Participation', entityId: scope.shopping.id,
          metadata: { reason: input.reason ?? 'Esferas reiniciadas', from: input.from, to: input.to, count: result.count, people, plays: rows.map((row) => ({ id: row.id, participantId: row.participantId, card: row.card.publicId, at: row.createdAt })) },
        },
      });
      return result.count;
    });
    return NextResponse.json({ plays: deleted, people });
  } catch (error) { return apiError(error); }
}
