import { Prisma, type Participation, type Prize } from '@prisma/client';
import { isTransientTransactionError } from '@/lib/tx-retry';
import { evaluateAndIssueCompletionReward, readCompletionRewardState } from '@/lib/completion-reward';
import { prisma } from '@/lib/db';
import { findOrCreateParticipant, readCollectionProgress } from '@/lib/participants';
import { chooseWeighted, decryptCode, encryptCode, newRedeemCode, sha256 } from '@/lib/security';
import { externalCodesOf, externalRedeemOf, nextFreeExternalCode, redeemHintOf } from '@/lib/external-codes';

export type GameErrorCode =
  | 'CAMPAIGN_NOT_FOUND'
  | 'CARD_NOT_FOUND'
  | 'CARD_INACTIVE'
  | 'CAMPAIGN_CLOSED'
  | 'ALREADY_PARTICIPATED'
  | 'REGISTRATION_REQUIRED'
  | 'RETRY_TRANSACTION';

export class GameError extends Error {
  constructor(public code: GameErrorCode, message: string, public status = 409) {
    super(message);
  }
}

const ARGENTINA_UTC_OFFSET_MS = 3 * 60 * 60_000;

/** Inicio del día en curso en Argentina (UTC-3, sin horario de verano), como instante UTC. */
export function startOfArgentinaDay(now: Date): Date {
  const local = new Date(now.getTime() - ARGENTINA_UTC_OFFSET_MS);
  return new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + ARGENTINA_UTC_OFFSET_MS,
  );
}

function settingsRecord(settings: unknown): Record<string, unknown> {
  return settings && typeof settings === 'object' && !Array.isArray(settings)
    ? (settings as Record<string, unknown>)
    : {};
}

/**
 * Tope de premios instantáneos por persona en la campaña (`settings.maxPrizesPerPerson`).
 * Devuelve null cuando no hay tope. Si la clave no existe, las campañas demo (`settings.demo === true`)
 * y las de QA (slug `qa-…`) conservan el tope histórico de 1; el resto no tiene tope.
 */
export function maxPrizesPerPerson(campaign: { slug: string; settings: unknown }): number | null {
  const settings = settingsRecord(campaign.settings);
  if (!('maxPrizesPerPerson' in settings) || settings.maxPrizesPerPerson == null) {
    return settings.demo === true || campaign.slug.startsWith('qa-') ? 1 : null;
  }
  const cap = Number(settings.maxPrizesPerPerson);
  return Number.isInteger(cap) && cap > 0 ? cap : null;
}

type Existing = Participation & {
  prize: Prize | null;
  redeemCode: { codeEncrypted: string; expiresAt: Date; status: string } | null;
};

async function existingResult(
  tx: Prisma.TransactionClient | typeof prisma,
  existing: Existing,
  participantId: string,
  campaignId: string,
  campaignSettings: unknown,
  activeCardPublicIds: string[],
  prizeCap: number | null,
  options?: { duplicateRejected?: boolean; idempotentReplay?: boolean },
) {
  const progress = await readCollectionProgress(participantId, campaignId, tx);
  const completionReward = await readCompletionRewardState({
    db: tx,
    campaignId,
    participantId,
    settings: campaignSettings,
    activeCardPublicIds,
    collectedPublicIds: progress.cardIds,
  });
  const campaignWins = await tx.participation.findMany({
    where: {
      participantId,
      campaignId,
      OR: [{ status: { in: ['WON', 'REDEEMED'] } }, { prizeId: { not: null } }],
    },
    include: { prize: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const priorCampaignWin = campaignWins[0];
  const prizeCapReached = prizeCap !== null && campaignWins.length >= prizeCap;
  // Los premios que se canjean en la plataforma del local quedan "canjeados" al entregarse, pero la persona
  // necesita seguir viendo su código para usarlo allá.
  const onPlatform = externalRedeemOf(existing.prize?.details);
  const canShowCode =
    (existing.status === 'WON' || (onPlatform && existing.status === 'REDEEMED')) &&
    (existing.redeemCode?.status === 'ISSUED' || (onPlatform && existing.redeemCode?.status === 'REDEEMED')) &&
    existing.redeemCode.expiresAt > new Date();

  return {
    status: existing.status === 'NO_PRIZE' ? ('no_prize' as const) : ('won' as const),
    prize: existing.prize
      ? { id: existing.prize.id, name: existing.prize.name, description: existing.prize.description, redeemHint: redeemHintOf(existing.prize.details) }
      : undefined,
    redeemCode: canShowCode && existing.redeemCode ? decryptCode(existing.redeemCode.codeEncrypted) : undefined,
    expiresAt: canShowCode ? existing.redeemCode?.expiresAt : undefined,
    collectionProgress: progress,
    completionReward,
    raffleEntriesCount: completionReward.totalRaffleEntriesCount,
    scanRaffleEntriesCount: completionReward.scanRaffleEntriesCount,
    bonusRaffleEntriesCount: completionReward.bonusRaffleEntriesCount,
    exclusiveDrawEligible: completionReward.exclusiveDrawEligible,
    raffleEntryAdded: false,
    alreadyParticipated: true,
    duplicateRejected: Boolean(options?.duplicateRejected),
    idempotentReplay: Boolean(options?.idempotentReplay),
    instantPrizeLimitReached: prizeCapReached && existing.status === 'NO_PRIZE',
    priorInstantPrize: priorCampaignWin?.prize
      ? { id: priorCampaignWin.prize.id, name: priorCampaignWin.prize.name }
      : undefined,
  };
}

/**
 * El servidor es la única autoridad:
 * 1. Valida shopping, cartel/ubicación activa y vigencia de campaña.
 * 2. Serializa las operaciones por participante (SELECT ... FOR UPDATE) y por premio elegido (candado de fila).
 * 3. Regla 1: Una jugada por (campaña + participante + cartel). Escaneos repetidos devuelven el resultado previo sin duplicar jugadas ni participaciones de sorteo.
 * 4. Regla 2: Se puede ganar en cada cartel. Límites: registro obligatorio si `settings.requireRegistration`, tope opcional de premios
 *    por persona (`settings.maxPrizesPerPerson`), `maxPerPerson` por premio y `dailyLimit` por premio (día de Argentina).
 * 5. Regla 3: Cada cartel distinto válido suma una participación única y auditable para el sorteo final.
 */
export async function playCard(input: {
  token: string;
  shoppingSlug: string;
  cardId: string;
  idempotencyKey: string;
}) {
  const normalizedCardId = input.cardId.trim();

  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const shopping = await tx.shopping.findUnique({ where: { slug: input.shoppingSlug } });
          if (!shopping?.active) {
            throw new GameError('CAMPAIGN_NOT_FOUND', 'No encontramos este shopping.', 404);
          }

          let card = await tx.card.findFirst({
            where: { publicId: normalizedCardId, shoppingId: shopping.id },
            include: { campaign: true, place: true },
          });

          // Si el QR físico contiene el slug permanente de una ubicación (Location), resolver su tarjeta activa en la campaña vigente.
          if (!card) {
            const location = await tx.location.findFirst({
              where: { slug: normalizedCardId.toLowerCase(), shoppingId: shopping.id },
            });
            if (location) {
              if (!location.active) {
                throw new GameError('CARD_INACTIVE', 'Este cartel físico fue deshabilitado.', 410);
              }
              card = await tx.card.findFirst({
                where: {
                  shoppingId: shopping.id,
                  locationId: location.id,
                  ...(location.campaignId ? { campaignId: location.campaignId } : {}),
                },
                include: { campaign: true, place: true },
                orderBy: { createdAt: 'desc' },
              });
            }
          }

          if (!card) {
            throw new GameError('CARD_NOT_FOUND', 'No encontramos esa tarjeta en este shopping.', 404);
          }
          if (card.status !== 'ACTIVE' || (card.place && !card.place.active)) {
            throw new GameError('CARD_INACTIVE', 'Esta tarjeta o cartel no está habilitado.', 410);
          }

          const campaign = card.campaign;
          const now = new Date();
          if (campaign.status !== 'ACTIVE' || campaign.startsAt > now || campaign.endsAt <= now) {
            const detail =
              campaign.startsAt > now
                ? 'La campaña de esta tarjeta todavía no comenzó.'
                : campaign.endsAt <= now || campaign.status === 'ENDED'
                  ? 'La campaña de esta tarjeta ya finalizó.'
                  : 'La campaña de esta tarjeta no está activa ahora.';
            throw new GameError('CAMPAIGN_CLOSED', detail, 409);
          }

          const participant = await findOrCreateParticipant(tx, input.token, campaign.id, shopping.id);

          // Bloqueo de fila por participante para serializar solicitudes concurrentes (mismo cartel o dos carteles distintos a la vez).
          await tx.$queryRaw`SELECT id FROM "participants" WHERE id = ${participant.id} FOR UPDATE`;

          // Registro obligatorio: sin DNI cargado no se puede jugar (la transacción se revierte, no queda fila anónima).
          if (settingsRecord(campaign.settings).requireRegistration === true && !participant.dniHash) {
            throw new GameError('REGISTRATION_REQUIRED', 'Completá tus datos para participar.', 403);
          }
          const prizeCap = maxPrizesPerPerson(campaign);

          const activeCardsRows = await tx.card.findMany({
            where: {
              campaignId: campaign.id,
              shoppingId: shopping.id,
              status: 'ACTIVE',
              OR: [{ locationId: null }, { place: { active: true } }],
            },
            select: { publicId: true },
            orderBy: { publicId: 'asc' },
          });
          const activeCardPublicIds = activeCardsRows.map((row) => row.publicId);

          const priorByKey = await tx.participation.findFirst({
            where: { participantId: participant.id, idempotencyKey: input.idempotencyKey },
            include: { prize: true, redeemCode: { select: { codeEncrypted: true, expiresAt: true, status: true } } },
          });
          if (priorByKey) {
            return existingResult(tx, priorByKey, participant.id, campaign.id, campaign.settings, activeCardPublicIds, prizeCap, { idempotentReplay: true });
          }

          const priorCard = await tx.participation.findUnique({
            where: {
              participantId_cardId_campaignId: {
                participantId: participant.id,
                cardId: card.id,
                campaignId: campaign.id,
              },
            },
            include: { prize: true, redeemCode: { select: { codeEncrypted: true, expiresAt: true, status: true } } },
          });
          if (priorCard) {
            await tx.event.create({
              data: {
                eventType: 'DUPLICATE_PLAY_REJECTED',
                campaignId: campaign.id,
                shoppingId: shopping.id,
                cardId: card.id,
                participantId: participant.id,
                metadata: { publicId: card.publicId },
              },
            });
            return existingResult(tx, priorCard, participant.id, campaign.id, campaign.settings, activeCardPublicIds, prizeCap, { duplicateRejected: true });
          }

          // REGLA 2: se puede ganar en cada cartel, con tope opcional de premios por persona en la campaña.
          const campaignWins = await tx.participation.findMany({
            where: {
              participantId: participant.id,
              campaignId: campaign.id,
              OR: [{ status: { in: ['WON', 'REDEEMED'] } }, { prizeId: { not: null } }],
            },
            include: { prize: { select: { id: true, name: true } } },
            orderBy: { createdAt: 'asc' },
          });
          const priorCampaignWin = campaignWins[0];
          const alreadyWonInCampaign = prizeCap !== null && campaignWins.length >= prizeCap;
          const winsByPrize = new Map<string, number>();
          for (const win of campaignWins) {
            if (win.prizeId) winsByPrize.set(win.prizeId, (winsByPrize.get(win.prizeId) ?? 0) + 1);
          }

          let selected: Prize | undefined;
          // Código propio del local (premios con `details.externalCodes`): se elige con el premio bloqueado.
          let externalCode: { code: string; hash: string } | null = null;
          if (!alreadyWonInCampaign) {
            const candidates = await tx.prize.findMany({
              where: {
                campaignId: campaign.id,
                shoppingId: shopping.id,
                active: true,
                remainingStock: { gt: 0 },
                AND: [
                  { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
                  { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
                ],
              },
              include: { merchants: { select: { merchantId: true } } },
            });
            // Tope diario por premio (día de Argentina). Si el premio tiene `dailyLimit`, manda ese número.
            // Si no lo tiene y la campaña usa `settings.autoPaceStock`, el tope del día se calcula solo:
            // lo que queda de stock repartido entre los días que faltan, para que alcance hasta el cierre.
            const autoPace = settingsRecord(campaign.settings).autoPaceStock === true;
            const daysLeft = Math.max(1, Math.ceil((campaign.endsAt.getTime() - startOfArgentinaDay(now).getTime()) / 86_400_000));
            const dailyLimited = candidates.filter((prize) => autoPace || prize.dailyLimit !== null).map((prize) => prize.id);
            const awardedToday = new Map<string, number>();
            if (dailyLimited.length) {
              const rows = await tx.participation.groupBy({
                by: ['prizeId'],
                where: { prizeId: { in: dailyLimited }, createdAt: { gte: startOfArgentinaDay(now) } },
                _count: { _all: true },
              });
              for (const row of rows) {
                if (row.prizeId) awardedToday.set(row.prizeId, row._count._all);
              }
            }
            const dailyCapFor = (prize: (typeof candidates)[number]): number | null => {
              if (prize.dailyLimit !== null) return prize.dailyLimit;
              if (!autoPace) return null;
              // Stock que había al empezar el día, dividido por los días que quedan (incluido hoy).
              return Math.ceil((prize.remainingStock + (awardedToday.get(prize.id) ?? 0)) / daysLeft);
            };
            const underDailyLimit = candidates.filter((prize) => {
              const cap = dailyCapFor(prize);
              return cap === null || (awardedToday.get(prize.id) ?? 0) < cap;
            });
            // Premios exclusivos (con `settings.exclusiveSpread`, los de 1 o 2 unidades: una camisa, unas zapatillas, un
            // perfume): cada unidad se libera recién en su tramo de la campaña, para que no se entreguen los primeros días.
            // Con 1 unidad se libera a mitad de campaña; con 2, al primer y al segundo tercio. Hasta entonces no participan
            // del sorteo, y después compiten con su peso normal (con `weightByStock`, 1 contra miles: salen de a poco).
            const spreadSettings = settingsRecord(campaign.settings);
            const exclusiveMax = spreadSettings.exclusiveSpread === true ? Number(spreadSettings.exclusiveMaxStock ?? 2) : 0;
            const released = (prize: (typeof candidates)[number]) => {
              if (!exclusiveMax || prize.totalStock > exclusiveMax) return true;
              const from = (prize.startsAt ?? campaign.startsAt).getTime();
              const to = (prize.endsAt && prize.endsAt < campaign.endsAt ? prize.endsAt : campaign.endsAt).getTime();
              const unit = prize.totalStock - prize.remainingStock + 1;
              return now.getTime() >= from + ((to - from) * unit) / (prize.totalStock + 1);
            };
            const releasedPrizes = underDailyLimit.filter(released);
            // Primero, premios que esta persona todavía no ganó (tope por persona de cada premio).
            const eligible = releasedPrizes.filter((prize) => (winsByPrize.get(prize.id) ?? 0) < prize.maxPerPerson);
            // Con `settings.onePrizePerMerchant`, además se evitan los locales de los que ya ganó algo, para repartir
            // entre locales. Si no queda ninguno de un local nuevo, se vuelve a la lista anterior antes que dejarla sin premio.
            const gameSettings = settingsRecord(campaign.settings);
            let preferred = eligible;
            if (gameSettings.onePrizePerMerchant === true && campaignWins.length && eligible.length) {
              const wonPrizeIds = [...winsByPrize.keys()];
              const wonMerchants = new Set((await tx.prizeMerchant.findMany({ where: { prizeId: { in: wonPrizeIds } }, select: { merchantId: true } })).map((row) => row.merchantId));
              const newMerchants = eligible.filter((prize) => !prize.merchants.some(({ merchantId }) => wonMerchants.has(merchantId)));
              if (newMerchants.length) preferred = newMerchants;
            }
            // Con `settings.alwaysWin`, si ya ganó todos los disponibles se permite repetir antes que dejarla sin premio.
            // El stock y el tope diario se respetan siempre.
            const allowRepeat = gameSettings.alwaysWin === true && eligible.length === 0;
            // Con `settings.weightByStock`, la chance de cada premio es proporcional a las unidades que le quedan
            // (por su peso): los de más unidades salen más seguido y los de pocas, menos.
            const weighOf = (prize: (typeof candidates)[number]) => (gameSettings.weightByStock === true ? Math.max(1, prize.remainingStock) * Math.max(1, prize.weight) : prize.weight);
            const pool = (allowRepeat ? [...releasedPrizes] : [...preferred]).map((prize) => ({ ...prize, weight: weighOf(prize) }));
            const dayStart = startOfArgentinaDay(now);
            while (pool.length && !selected) {
              const weighted = chooseWeighted(pool);
              if (!weighted) break;
              const discard = () => pool.splice(pool.findIndex(({ id }) => id === weighted.id), 1);
              // Candado sobre el premio elegido hasta el final de la transacción: quienes compiten por el mismo
              // premio pasan de a uno, así el stock y el tope del día se controlan con datos ya confirmados.
              // Los que sacan premios distintos no se esperan entre sí.
              const locked = await tx.$queryRaw<{ remainingStock: number }[]>`
                SELECT "remainingStock" FROM "prizes" WHERE id = ${weighted.id} AND active = true FOR UPDATE`;
              const stockNow = Number(locked[0]?.remainingStock ?? 0);
              if (stockNow <= 0) {
                discard();
                continue;
              }
              if (autoPace || weighted.dailyLimit !== null) {
                const givenToday = await tx.participation.count({
                  where: { prizeId: weighted.id, createdAt: { gte: dayStart } },
                });
                const cap = weighted.dailyLimit ?? Math.ceil((stockNow + givenToday) / daysLeft);
                if (givenToday >= cap) {
                  discard();
                  continue;
                }
              }
              const ownCodes = externalCodesOf(weighted.details);
              const freeCode = ownCodes.length ? await nextFreeExternalCode(tx, ownCodes) : null;
              if (ownCodes.length && !freeCode) {
                discard();
                continue;
              }
              const reserved = await tx.prize.updateMany({
                where: { id: weighted.id, remainingStock: { gt: 0 } },
                data: { remainingStock: { decrement: 1 } },
              });
              if (reserved.count === 1) {
                selected = weighted;
                externalCode = freeCode;
              } else discard();
            }
          } else {
            await tx.event.create({
              data: {
                eventType: 'INSTANT_PRIZE_LIMIT_APPLIED',
                campaignId: campaign.id,
                shoppingId: shopping.id,
                cardId: card.id,
                participantId: participant.id,
                metadata: { priorPrizeId: priorCampaignWin?.prize?.id ?? null, maxPrizesPerPerson: prizeCap },
              },
            });
          }

          // Premios que el local canjea en su propia plataforma: quedan canjeados al entregarse.
          const redeemedOnPlatform = Boolean(selected && externalRedeemOf(selected.details));
          const participation = await tx.participation.create({
            data: {
              participantId: participant.id,
              cardId: card.id,
              campaignId: campaign.id,
              shoppingId: shopping.id,
              prizeId: selected?.id,
              idempotencyKey: input.idempotencyKey,
              status: selected ? (redeemedOnPlatform ? 'REDEEMED' : 'WON') : 'NO_PRIZE',
            },
          });

          let rawCode: string | undefined;
          let expiresAt: Date | undefined;
          if (selected) {
            rawCode = externalCode?.code ?? newRedeemCode();
            // Con `settings.couponsValidUntilCampaignEnd` el cupón vale hasta el cierre de la campaña; si no, 7 días.
            const couponWindowMs = settingsRecord(campaign.settings).couponsValidUntilCampaignEnd === true ? Infinity : 7 * 24 * 60 * 60_000;
            expiresAt = new Date(
              Math.min(
                now.getTime() + couponWindowMs,
                campaign.endsAt.getTime(),
                selected.endsAt?.getTime() ?? Infinity,
              ),
            );
            await tx.redeemCode.create({
              data: {
                codeHash: externalCode ? externalCode.hash : sha256(rawCode),
                codeEncrypted: encryptCode(rawCode),
                participationId: participation.id,
                prizeId: selected.id,
                campaignId: campaign.id,
                shoppingId: shopping.id,
                expiresAt,
                ...(redeemedOnPlatform
                  ? { status: 'REDEEMED' as const, redeemedAt: now, redeemedMerchantId: (selected as typeof selected & { merchants?: { merchantId: string }[] }).merchants?.[0]?.merchantId ?? null }
                  : {}),
              },
            });
            await tx.inventoryMovement.create({
              data: {
                prizeId: selected.id,
                campaignId: campaign.id,
                shoppingId: shopping.id,
                delta: -1,
                reason: `Premio asignado · participación ${participation.id}`,
              },
            });
            await tx.event.create({
              data: {
                eventType: 'PRIZE_ASSIGNED',
                campaignId: campaign.id,
                shoppingId: shopping.id,
                cardId: card.id,
                participantId: participant.id,
                metadata: { prizeId: selected.id, participationId: participation.id },
              },
            });
          }

          // REGLA 3: Registro único e idempotente de participación para el sorteo final (1 por campaña + participante + cartel).
          const collection = await tx.collectionProgress.upsert({
            where: { participantId_campaignId: { participantId: participant.id, campaignId: campaign.id } },
            create: { participantId: participant.id, campaignId: campaign.id },
            update: {},
          });
          await tx.collectionCard.createMany({
            data: [{ progressId: collection.id, cardId: card.id }],
            skipDuplicates: true,
          });
          const raffleDedupeKey = sha256(`raffle:v1:${campaign.id}:${participant.id}:${card.id}`);
          await tx.event.upsert({
            where: { dedupeKey: raffleDedupeKey },
            update: {},
            create: {
              eventType: 'RAFFLE_ENTRY_REGISTERED',
              campaignId: campaign.id,
              shoppingId: shopping.id,
              cardId: card.id,
              participantId: participant.id,
              dedupeKey: raffleDedupeKey,
              metadata: { cardPublicId: card.publicId, participationId: participation.id },
            },
          });
          await tx.event.create({
            data: {
              eventType: 'CARD_PLAYED',
              campaignId: campaign.id,
              shoppingId: shopping.id,
              cardId: card.id,
              participantId: participant.id,
              metadata: {
                result: selected ? 'WON' : 'NO_PRIZE',
                instantPrizeLimitReached: alreadyWonInCampaign,
              },
            },
          });

          const collected = await tx.collectionCard.findMany({
            where: { progressId: collection.id },
            select: { card: { select: { publicId: true } } },
          });
          const collectedPublicIds = collected.map(({ card: collectedCard }) => collectedCard.publicId);

          const completionReward = await evaluateAndIssueCompletionReward({
            tx,
            shoppingId: shopping.id,
            campaignId: campaign.id,
            participantId: participant.id,
            triggerCardId: card.id,
            settings: campaign.settings,
            activeCardPublicIds,
            collectedPublicIds,
          });

          // Aviso de premios agotados configurado en la campaña (settings.soldOutTitle / soldOutMessage): se muestra
          // cuando el toque no dio premio, por ejemplo cuando el shopping ya repartió todo su stock.
          const campaignSettings = (campaign.settings ?? {}) as Record<string, unknown>;
          const soldOutMessage = !selected && typeof campaignSettings.soldOutMessage === 'string' && campaignSettings.soldOutMessage.trim()
            ? { title: typeof campaignSettings.soldOutTitle === 'string' && campaignSettings.soldOutTitle.trim() ? campaignSettings.soldOutTitle.trim() : '¡Premios agotados!', text: campaignSettings.soldOutMessage.trim() }
            : undefined;
          return {
            soldOutMessage,
            status: selected ? ('won' as const) : ('no_prize' as const),
            prize: selected
              ? { id: selected.id, name: selected.name, description: selected.description, redeemHint: redeemHintOf(selected.details) }
              : undefined,
            redeemCode: rawCode,
            expiresAt,
            collectionProgress: {
              count: collectedPublicIds.length,
              cardIds: collectedPublicIds,
            },
            completionReward,
            raffleEntriesCount: completionReward.totalRaffleEntriesCount,
            scanRaffleEntriesCount: completionReward.scanRaffleEntriesCount,
            bonusRaffleEntriesCount: completionReward.bonusRaffleEntriesCount,
            exclusiveDrawEligible: completionReward.exclusiveDrawEligible,
            raffleEntryAdded: true,
            alreadyParticipated: false,
            instantPrizeLimitReached: alreadyWonInCampaign,
            priorInstantPrize: priorCampaignWin?.prize
              ? { id: priorCampaignWin.prize.id, name: priorCampaignWin.prize.name }
              : undefined,
          };
        },
        // Read Committed + candados explícitos (fila del participante y fila del premio elegido). Con Serializable,
        // todos los toques simultáneos de una campaña chocaban entre sí y la mitad terminaba en error bajo carga.
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 10_000, timeout: 15_000 },
      );
    } catch (error) {
      if (error instanceof GameError) throw error;
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (isTransientTransactionError(error) || error.code === 'P2002') &&
        attempt < 7
      ) {
        await new Promise((resolve) => setTimeout(resolve, 18 + Math.random() * 40 * (attempt + 1)));
        continue;
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new GameError('ALREADY_PARTICIPATED', 'Ya participaste con esta tarjeta.', 409);
      }
      throw error;
    }
  }
  throw new GameError('RETRY_TRANSACTION', 'Hay muchas personas jugando a la vez. Probá de nuevo.', 503);
}
