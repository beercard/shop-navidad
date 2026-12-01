// Actividad de los locales en el portal: cuándo lo abren y cuándo intentan validar un cupón.
// Se guarda como eventos para la estadística "Actividad de locales" del panel. Nunca frena al portal si falla.
import { prisma } from '@/lib/db';
import { sha256 } from '@/lib/security';

export const MERCHANT_PORTAL_OPENED = 'MERCHANT_PORTAL_OPENED';
export const MERCHANT_COUPON_LOOKUP = 'MERCHANT_COUPON_LOOKUP';

const argentinaDay = (date = new Date()) => new Date(date.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);

/** Una apertura por local, cuenta y día de Argentina (se actualiza la hora de la última apertura del día). */
export async function recordPortalOpen(merchant: { id: string; shoppingId: string }, userId: string) {
  const day = argentinaDay();
  try {
    await prisma.event.upsert({
      where: { dedupeKey: sha256(`merchant-portal:v1:${merchant.id}:${userId}:${day}`) },
      update: { metadata: { merchantId: merchant.id, userId, day, lastAt: new Date().toISOString() } },
      create: { eventType: MERCHANT_PORTAL_OPENED, shoppingId: merchant.shoppingId, dedupeKey: sha256(`merchant-portal:v1:${merchant.id}:${userId}:${day}`), metadata: { merchantId: merchant.id, userId, day, lastAt: new Date().toISOString() } },
    });
  } catch (error) { console.error('recordPortalOpen', error); }
}

/** Cada consulta de un cupón desde el portal, con el resultado (VALID, INVALID_CODE, ALREADY_REDEEMED…). */
export async function recordCouponLookup(merchant: { id: string; shoppingId: string }, userId: string, result: string) {
  try {
    await prisma.event.create({ data: { eventType: MERCHANT_COUPON_LOOKUP, shoppingId: merchant.shoppingId, metadata: { merchantId: merchant.id, userId, result } } });
  } catch (error) { console.error('recordCouponLookup', error); }
}
