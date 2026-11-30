import { expect, request as pwRequest, test, type APIRequestContext } from '@playwright/test';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { PrismaClient, type Prize } from '@prisma/client';
import fs from 'node:fs';
import path from 'node:path';
import { TOQUE_IDS } from '../src/lib/toques';

// Auditoría de preproducción del Toque Navideño sobre la base QA compartida.
// Las reglas que dependen de stock y topes (no repetir premio, alwaysWin, tope diario, autoPaceStock, último premio
// en concurrencia, canje en comercios, carteles NFC y métricas) se prueban en una campaña AISLADA creada con Prisma
// en UniPlaza (slug único, 10 carteles y premios propios). Esa campaña queda PAUSADA y solo se activa durante
// cada caso (`withAuditCampaign`), porque una segunda campaña activa en el shopping puede cambiar la campaña que
// resuelven la portada y el registro sin `campaignSlug`. Al final se borra todo lo creado.
// Las campañas toque-navideno-2026-* y sus premios no se modifican.

function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function loadEnvLocal() {
  for (const file of ['.env.local', '.env.dev.local', '.env']) {
    const full = path.join(process.cwd(), file);
    if (!fs.existsSync(full)) continue;
    for (const rawLine of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const idx = line.indexOf('=');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim();
      let val = line.slice(idx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
      if (!(key in process.env)) process.env[key] = val;
    }
  }
}

loadEnvLocal();

const baseURL = 'http://127.0.0.1:3000';
const prisma = new PrismaClient({ datasourceUrl: process.env.QA_DATABASE_URL });
const AUDIT_SHOPPING = 'uniplaza';
const suffix = randomUUID().replace(/-/g, '').slice(0, 8);
const auditCampaignSlug = `audit-toque-${suffix}`;
// Códigos propios de los 10 carteles de la campaña aislada (no chocan con los de toque-navideno).
const auditCardIds = Array.from({ length: 10 }, (_, i) => `aud${suffix.slice(0, 5)}${String(i + 1).padStart(2, '0')}`);

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 15_000 });

let adminCtx: APIRequestContext;
let auditCampaign: { id: string; shoppingId: string };
type MerchantAccount = { id: string; email: string; ctx: APIRequestContext; merchantId: string; merchantSlug: string };
let merchantAccount: MerchantAccount;
let otherMerchantAccount: MerchantAccount;
const createdMerchantIds: string[] = [];
const createdUserIds: string[] = [];
const contexts: APIRequestContext[] = [];

const BASE_SETTINGS = {
  requireRegistration: true,
  alwaysWin: true,
  autoPaceStock: false,
  maxPrizesPerPerson: 0,
  completionRewardEnabled: false,
  collectionTarget: 10,
};

function randomPerson() {
  return { firstName: 'Martín', lastName: 'Preproducción', dni: String(randomInt(90_000_000, 99_999_999)), phone: `3794${randomInt(100_000, 999_999)}` };
}

async function newContext() {
  const ctx = await pwRequest.newContext({ baseURL });
  contexts.push(ctx);
  return ctx;
}

/** Persona registrada en la campaña aislada (el registro va con campaignSlug para no depender de qué campaña resuelve el shopping). */
async function newAuditPlayer() {
  const ctx = await newContext();
  const person = randomPerson();
  const res = await ctx.post('/api/participants/register', {
    data: { shoppingSlug: AUDIT_SHOPPING, campaignSlug: auditCampaignSlug, ...person, consent: true, adult: true },
  });
  expect(res.status(), await res.text()).toBe(200);
  return { ctx, person, participantId: (await res.json()).participantId as string };
}

function play(ctx: APIRequestContext, shoppingSlug: string, cardId: string) {
  return ctx.post('/api/participations', { data: { shoppingSlug, cardId, idempotencyKey: randomUUID() } });
}

async function playOk(ctx: APIRequestContext, cardId: string) {
  const res = await play(ctx, AUDIT_SHOPPING, cardId);
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
}

/** Reemplaza los premios activos de la campaña aislada: desactiva los anteriores y crea los indicados. */
async function setAuditPrizes(defs: Array<{ name: string; stock: number; dailyLimit?: number | null; remainingStock?: number }>) {
  await prisma.prize.updateMany({ where: { campaignId: auditCampaign.id }, data: { active: false } });
  const prizes: Prize[] = [];
  for (const def of defs) {
    prizes.push(await prisma.prize.create({
      data: {
        campaignId: auditCampaign.id,
        shoppingId: auditCampaign.shoppingId,
        name: `Auditoría ${suffix} · ${def.name}`,
        totalStock: def.stock,
        remainingStock: def.remainingStock ?? def.stock,
        dailyLimit: def.dailyLimit ?? null,
        weight: 1,
        maxPerPerson: 1,
      },
    }));
  }
  return prizes;
}

async function setAuditSettings(overrides: Record<string, unknown>) {
  await prisma.campaign.update({ where: { id: auditCampaign.id }, data: { settings: { ...BASE_SETTINGS, ...overrides } } });
}

/** Activa la campaña aislada solo mientras dura `fn` y la vuelve a pausar aunque falle. */
async function withAuditCampaign<T>(fn: () => Promise<T>): Promise<T> {
  await prisma.campaign.update({ where: { id: auditCampaign.id }, data: { status: 'ACTIVE' } });
  try {
    return await fn();
  } finally {
    await prisma.campaign.update({ where: { id: auditCampaign.id }, data: { status: 'PAUSED' } });
  }
}

async function createValidator(merchant: { id: string; slug: string }, label: string): Promise<MerchantAccount> {
  const email = `audit-val-${label}-${randomUUID()}@example.invalid`;
  const password = `Audit-${randomUUID()}-123!`;
  const created = await adminCtx.post('/api/admin/users', {
    data: { name: `Val ${label}`, email, password, role: 'MERCHANT_VALIDATOR', shoppingSlugs: [AUDIT_SHOPPING], merchantIds: [merchant.id] },
  });
  expect(created.status()).toBe(201);
  const userId = (await created.json()).user.id as string;
  createdUserIds.push(userId);
  const ctx = await newContext();
  const logRes = await ctx.post('/api/auth/login', { data: { email, password } });
  expect(logRes.status()).toBe(200);
  return { id: userId, email, ctx, merchantId: merchant.id, merchantSlug: merchant.slug };
}

test.beforeAll(async () => {
  test.skip(process.env.QA_MODE !== 'true' || !process.env.QA_ADMIN_EMAIL, 'Requiere la base QA aislada.');

  // Solo se limpia el contador de intentos de login de la cuenta QA (lo comparten otras corridas); no el resto.
  await prisma.rateLimitBucket.deleteMany({ where: { key: `login:${sha256(process.env.QA_ADMIN_EMAIL!.trim().toLowerCase())}` } });
  adminCtx = await newContext();
  const loginRes = await adminCtx.post('/api/auth/login', {
    data: { email: process.env.QA_ADMIN_EMAIL, password: process.env.QA_ADMIN_PASSWORD },
  });
  expect(loginRes.status()).toBe(200);

  // Campaña aislada: empieza antes que la real (así el tablero por defecto sigue mostrando la real) y queda pausada.
  const shopping = await prisma.shopping.findUniqueOrThrow({ where: { slug: AUDIT_SHOPPING } });
  const real = await prisma.campaign.findUniqueOrThrow({ where: { slug: `toque-navideno-2026-${AUDIT_SHOPPING}` } });
  const campaign = await prisma.campaign.create({
    data: {
      slug: auditCampaignSlug,
      shoppingId: shopping.id,
      name: `Auditoría Toque ${suffix}`,
      status: 'PAUSED',
      startsAt: new Date(real.startsAt.getTime() - 86_400_000),
      endsAt: new Date(Date.now() + 30 * 86_400_000),
      settings: BASE_SETTINGS,
    },
  });
  auditCampaign = { id: campaign.id, shoppingId: shopping.id };
  for (const [index, publicId] of auditCardIds.entries()) {
    await prisma.card.create({
      data: { shoppingId: shopping.id, campaignId: campaign.id, publicId, status: 'ACTIVE', kind: 'ROULETTE', location: `Esfera auditoría ${index + 1}` },
    });
  }

  // Dos comercios de auditoría en el mismo shopping, con una cuenta validadora cada uno.
  const createMerchant = async (label: string) => {
    const res = await adminCtx.post('/api/admin/merchants', {
      data: { shoppingSlug: AUDIT_SHOPPING, slug: `audit-merch-${label}-${suffix}`, name: `Audit Merchant ${label.toUpperCase()}` },
    });
    expect(res.status()).toBe(201);
    const merchant = (await res.json()).merchant as { id: string; slug: string };
    createdMerchantIds.push(merchant.id);
    return merchant;
  };
  const m1 = await createMerchant('a');
  const m2 = await createMerchant('b');

  merchantAccount = await createValidator(m1, 'a');
  otherMerchantAccount = await createValidator(m2, 'b');
});

test.afterAll(async () => {
  for (const ctx of contexts) await ctx.dispose().catch(() => {});
  if (auditCampaign) {
    const campaignId = auditCampaign.id;
    try {
      await prisma.campaign.update({ where: { id: campaignId }, data: { status: 'PAUSED' } });
      await prisma.event.deleteMany({ where: { campaignId } });
      await prisma.event.deleteMany({ where: { card: { campaignId } } });
      await prisma.collectionCard.deleteMany({ where: { progress: { campaignId } } });
      await prisma.collectionProgress.deleteMany({ where: { campaignId } });
      await prisma.redeemCode.deleteMany({ where: { campaignId } });
      await prisma.inventoryMovement.deleteMany({ where: { campaignId } });
      await prisma.participation.deleteMany({ where: { campaignId } });
      await prisma.event.deleteMany({ where: { participant: { campaignId } } });
      await prisma.participant.deleteMany({ where: { campaignId } });
      await prisma.auditLog.deleteMany({ where: { campaignId } });
      await prisma.prize.deleteMany({ where: { campaignId } });
      await prisma.card.deleteMany({ where: { campaignId } });
      await prisma.location.deleteMany({ where: { campaignId } });
      await prisma.campaign.delete({ where: { id: campaignId } });
    } catch (error) {
      console.error('No se pudo limpiar la campaña de auditoría', auditCampaignSlug, error);
    }
  }
  try {
    if (createdUserIds.length) {
      await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUserIds } } });
      await prisma.adminUser.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    if (createdMerchantIds.length) await prisma.merchant.deleteMany({ where: { id: { in: createdMerchantIds } } });
  } catch (error) {
    console.error('No se pudieron limpiar los comercios o validadores de auditoría', error);
  }
  await prisma.$disconnect();
});

test('1. Recorrido completo de 10 esferas (collectionTarget 10, sin recompensa por completar, sin premios repetidos)', async () => {
  await setAuditSettings({});
  const prizes = await setAuditPrizes(Array.from({ length: 12 }, (_, i) => ({ name: `Premio ${i + 1}`, stock: 5 })));

  await withAuditCampaign(async () => {
    const player = await newAuditPlayer();
    const wonPrizeIds: string[] = [];
    for (const [step, cardId] of auditCardIds.entries()) {
      const json = await playOk(player.ctx, cardId);
      // alwaysWin con stock disponible: cada esfera da premio, y nunca uno ya ganado mientras haya distintos.
      expect(json.status).toBe('won');
      expect(json.alreadyParticipated).toBe(false);
      expect(json.collectionProgress.count).toBe(step + 1);
      expect(json.completionReward.enabled).toBe(false);
      expect(json.completionReward.unlocked).toBe(false);
      expect(json.bonusRaffleEntriesCount).toBe(0);
      expect(json.raffleEntriesCount).toBe(step + 1);
      expect(wonPrizeIds).not.toContain(json.prize.id);
      wonPrizeIds.push(json.prize.id);
    }
    expect(new Set(wonPrizeIds).size).toBe(10);

    // Una esfera ya jugada no suma: el recorrido queda en 10/10.
    const again = await playOk(player.ctx, auditCardIds[0]);
    expect(again.alreadyParticipated).toBe(true);
    expect(again.collectionProgress.count).toBe(10);
    expect(again.completionReward.unlocked).toBe(false);

    const publicRes = await player.ctx.get(`/api/campaigns/${AUDIT_SHOPPING}/public?campaign=${auditCampaignSlug}`);
    expect(publicRes.status()).toBe(200);
    const publicBody = await publicRes.json();
    expect(publicBody.cardCount).toBe(10);
    expect(publicBody.collectionProgress.count).toBe(10);
    expect(publicBody.registered).toBe(true);
    expect(publicBody.instantPrizeWon).toBeTruthy();
  });

  // Stock: cada premio ganado bajó exactamente 1 y quedó registrado su movimiento de inventario.
  const after = await prisma.prize.findMany({ where: { id: { in: prizes.map((p) => p.id) } } });
  expect(after.reduce((acc, p) => acc + (p.totalStock - p.remainingStock), 0)).toBe(10);
  expect(await prisma.inventoryMovement.count({ where: { campaignId: auditCampaign.id, delta: -1 } })).toBe(10);
});

test('2. Reglas de premios: alwaysWin repite solo si ya ganó todos, tope diario, stock 0 y autoPaceStock', async () => {
  await withAuditCampaign(async () => {
    // A. Dos premios: las dos primeras esferas dan premios distintos; la tercera repite (alwaysWin) en vez de dejarla sin premio.
    await setAuditSettings({});
    const [p1, p2] = await setAuditPrizes([{ name: 'A1', stock: 10 }, { name: 'A2', stock: 10 }]);
    const repeater = await newAuditPlayer();
    const r1 = await playOk(repeater.ctx, auditCardIds[0]);
    const r2 = await playOk(repeater.ctx, auditCardIds[1]);
    const r3 = await playOk(repeater.ctx, auditCardIds[2]);
    expect([r1.status, r2.status, r3.status]).toEqual(['won', 'won', 'won']);
    expect(new Set([r1.prize.id, r2.prize.id])).toEqual(new Set([p1.id, p2.id]));
    expect([p1.id, p2.id]).toContain(r3.prize.id);

    // A'. Sin alwaysWin, quien ya ganó todos los premios disponibles se queda sin premio.
    await setAuditSettings({ alwaysWin: false });
    const r4 = await playOk(repeater.ctx, auditCardIds[3]);
    expect(r4.status).toBe('no_prize');

    // B. Tope diario (dailyLimit 1): el primero gana; el segundo ve "sin premio" aunque quede stock.
    await setAuditSettings({});
    const [daily] = await setAuditPrizes([{ name: 'Diario', stock: 10, dailyLimit: 1 }]);
    const d1 = await newAuditPlayer();
    const d2 = await newAuditPlayer();
    expect((await playOk(d1.ctx, auditCardIds[0])).status).toBe('won');
    const d2Res = await playOk(d2.ctx, auditCardIds[0]);
    expect(d2Res.status).toBe('no_prize');
    expect(d2Res.alreadyParticipated).toBe(false);
    expect(d2Res.collectionProgress.count).toBe(1); // el toque igual cuenta para el recorrido
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: daily.id } })).remainingStock).toBe(9);

    // C. Stock agotado: sin premio, y el stock nunca queda negativo.
    const [empty] = await setAuditPrizes([{ name: 'Agotado', stock: 5, remainingStock: 0 }]);
    const s1 = await newAuditPlayer();
    expect((await playOk(s1.ctx, auditCardIds[0])).status).toBe('no_prize');
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: empty.id } })).remainingStock).toBe(0);

    // D. autoPaceStock sin dailyLimit: tope del día = ceil(stock / días restantes). Con 3 de stock y ~30 días, 1 por día.
    await setAuditSettings({ autoPaceStock: true });
    const [paced] = await setAuditPrizes([{ name: 'Ritmo', stock: 3 }]);
    const a1 = await newAuditPlayer();
    const a2 = await newAuditPlayer();
    expect((await playOk(a1.ctx, auditCardIds[0])).status).toBe('won');
    expect((await playOk(a2.ctx, auditCardIds[0])).status).toBe('no_prize');
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: paced.id } })).remainingStock).toBe(2);
    await setAuditSettings({});
  });
});

test('3. Concurrencia: último premio disputado por 6 personas a la vez y una persona en 3 esferas a la vez', async () => {
  await setAuditSettings({});
  const [last] = await setAuditPrizes([{ name: 'Último', stock: 1 }]);
  await withAuditCampaign(async () => {
    const players = await Promise.all(Array.from({ length: 6 }, () => newAuditPlayer()));
    const responses = await Promise.all(players.map((p) => play(p.ctx, AUDIT_SHOPPING, auditCardIds[4])));
    for (const res of responses) expect(res.status()).toBe(200);
    const bodies = await Promise.all(responses.map((res) => res.json()));
    expect(bodies.filter((b) => b.status === 'won')).toHaveLength(1);
    expect(bodies.filter((b) => b.status === 'no_prize')).toHaveLength(5);
    const prizeAfter = await prisma.prize.findUniqueOrThrow({ where: { id: last.id } });
    expect(prizeAfter.remainingStock).toBe(0);
    expect(await prisma.redeemCode.count({ where: { prizeId: last.id } })).toBe(1);
    expect(await prisma.participation.count({ where: { prizeId: last.id } })).toBe(1);

    // Una persona toca 3 esferas distintas a la vez: 3 jugadas, sin premios repetidos y sin errores por candados.
    await setAuditPrizes([{ name: 'C1', stock: 5 }, { name: 'C2', stock: 5 }, { name: 'C3', stock: 5 }]);
    const multi = await newAuditPlayer();
    const multiRes = await Promise.all(auditCardIds.slice(5, 8).map((cardId) => play(multi.ctx, AUDIT_SHOPPING, cardId)));
    for (const res of multiRes) expect(res.status()).toBe(200);
    const multiBodies = await Promise.all(multiRes.map((res) => res.json()));
    expect(multiBodies.every((b) => b.status === 'won' && b.alreadyParticipated === false)).toBe(true);
    expect(new Set(multiBodies.map((b) => b.prize.id)).size).toBe(3);
    expect(await prisma.participation.count({ where: { participantId: multi.participantId } })).toBe(3);
  });
});

test('4. Identidad y antifraude: registro obligatorio, DNI + celular, recuperación en otro dispositivo', async () => {
  // Campaña real de Centenario (solo lectura de reglas; consume como máximo 1 premio del día).
  const shoppingSlug = 'centenario';
  const cardId = TOQUE_IDS.centenario[0];
  const person = randomPerson();

  const device1 = await newContext();
  const reg = await device1.post('/api/participants/register', { data: { shoppingSlug, ...person, consent: true, adult: true } });
  expect(reg.status()).toBe(200);
  expect((await reg.json()).status).toBe('registered');
  const first = await play(device1, shoppingSlug, cardId);
  expect(first.status()).toBe(200);
  const firstBody = await first.json();
  expect(firstBody.alreadyParticipated).toBe(false);

  const repeat = await play(device1, shoppingSlug, cardId);
  const repeatBody = await repeat.json();
  expect(repeatBody.alreadyParticipated).toBe(true);
  expect(repeatBody.duplicateRejected).toBe(true);

  // Dispositivo 2 (cookies borradas / otro celular): sin registro no juega.
  const device2 = await newContext();
  const anon = await play(device2, shoppingSlug, cardId);
  expect(anon.status()).toBe(403);
  expect((await anon.json()).code).toBe('REGISTRATION_REQUIRED');

  // No puede volver a registrarse con el mismo DNI y otro celular, ni con el mismo celular y otro DNI.
  const otherPhone = await device2.post('/api/participants/register', {
    data: { shoppingSlug, ...person, phone: `3795${randomInt(100_000, 999_999)}`, consent: true, adult: true },
  });
  expect(otherPhone.status()).toBe(409);
  expect((await otherPhone.json()).code).toBe('DNI_IN_USE');
  const otherDni = await device2.post('/api/participants/register', {
    data: { shoppingSlug, ...person, dni: String(randomInt(80_000_000, 89_999_999)), consent: true, adult: true },
  });
  expect(otherDni.status()).toBe(409);
  expect((await otherDni.json()).code).toBe('PHONE_IN_USE');

  // "Ya me registré" con datos desconocidos: no existe.
  const unknown = await device2.post('/api/participants/register', {
    data: { shoppingSlug, dni: String(randomInt(80_000_000, 89_999_999)), phone: `3796${randomInt(100_000, 999_999)}`, recover: true },
  });
  expect(unknown.status()).toBe(404);
  expect((await unknown.json()).code).toBe('NOT_REGISTERED');

  // Recuperación con el mismo DNI + celular: es la misma persona y la esfera sigue jugada (no hay segundo toque).
  const recovered = await device2.post('/api/participants/register', {
    data: { shoppingSlug, dni: person.dni, phone: person.phone, recover: true },
  });
  expect(recovered.status()).toBe(200);
  expect((await recovered.json()).status).toBe('recovered');
  const replay = await play(device2, shoppingSlug, cardId);
  expect(replay.status()).toBe(200);
  const replayBody = await replay.json();
  expect(replayBody.alreadyParticipated).toBe(true);
  expect(replayBody.status).toBe(firstBody.status);
  expect(replayBody.prize?.id).toBe(firstBody.prize?.id);

  const rows = await prisma.participant.findMany({
    where: { campaign: { slug: 'toque-navideno-2026-centenario' }, dniHash: sha256(person.dni) },
    include: { _count: { select: { participations: true } } },
  });
  expect(rows).toHaveLength(1);
  expect(rows[0]._count.participations).toBe(1);
});

test('5. Permisos RBAC: bloqueo de /api/admin para no autorizados y validadores comerciales', async () => {
  const anon = await newContext();
  const anonRes = await anon.get(`/api/admin/campaigns?shoppingSlug=${AUDIT_SHOPPING}`);
  expect(anonRes.status()).toBe(401);

  const merchRes = await merchantAccount.ctx.get(`/api/admin/campaigns?shoppingSlug=${AUDIT_SHOPPING}`);
  expect(merchRes.status()).toBe(403);

  const merchUsersRes = await merchantAccount.ctx.get('/api/admin/users');
  expect(merchUsersRes.status()).toBe(403);

  const merchStats = await merchantAccount.ctx.get(`/api/admin/analytics/stats?shoppingSlug=${AUDIT_SHOPPING}`);
  expect(merchStats.status()).toBe(403);
});

test('6. Integridad y seguridad: rechazo de manipulación en el cliente y no filtración de secretos', async () => {
  const player = await newContext();
  const tamperRes = await player.post('/api/participations', {
    data: { shoppingSlug: 'centenario', cardId: TOQUE_IDS.centenario[1], prizeId: 'any-prize', forceWin: true, remainingStock: 999 },
  });
  expect(tamperRes.status()).toBe(400);
  expect((await tamperRes.json()).code).toBe('CLIENT_TAMPERING_DETECTED');
  // El intento queda registrado como sospechoso.
  const suspicious = await prisma.event.findFirst({
    where: { eventType: 'SUSPICIOUS_ATTEMPT', shopping: { slug: 'centenario' }, createdAt: { gte: new Date(Date.now() - 60_000) } },
    orderBy: { createdAt: 'desc' },
  });
  expect(suspicious).toBeTruthy();

  const publicRes = await player.get('/api/campaigns/centenario/public');
  expect(publicRes.status()).toBe(200);
  const publicData = await publicRes.json();
  expect(publicData.shopping).toBeDefined();
  expect(publicData.campaign).toBeDefined();
  const raw = JSON.stringify(publicData);
  for (const secret of ['passwordHash', 'codeEncrypted', 'sessionHash', 'dniHash', 'phoneHash']) expect(raw).not.toContain(secret);
  // Las reglas internas del sorteo no se publican.
  for (const key of ['alwaysWin', 'autoPaceStock', 'maxPrizesPerPerson', 'requireRegistration']) {
    expect(publicData.campaign.settings).not.toHaveProperty(key);
  }
  expect(publicData.prizes.length).toBeGreaterThan(0);
  for (const prize of publicData.prizes) {
    expect(prize).toHaveProperty('id');
    expect(prize).toHaveProperty('name');
    for (const key of ['weight', 'dailyLimit', 'maxPerPerson', 'totalStock', 'referenceProbabilityPercent']) expect(prize).not.toHaveProperty(key);
  }
});

test('7. Portal comercios: comercio no autorizado, canje válido y canje duplicado', async () => {
  await setAuditSettings({});
  const [prize] = await setAuditPrizes([{ name: 'Canje', stock: 5 }]);
  const assign = await adminCtx.put(`/api/admin/merchants/${merchantAccount.merchantId}/prizes`, {
    data: { shoppingSlug: AUDIT_SHOPPING, prizeIds: [prize.id] },
  });
  expect(assign.status()).toBe(200);

  await withAuditCampaign(async () => {
    const player = await newAuditPlayer();
    const won = await playOk(player.ctx, auditCardIds[0]);
    expect(won.status).toBe('won');
    const redeemCode = won.redeemCode as string;
    expect(redeemCode).toBeTruthy();

    // A. Comercio sin ese premio asignado.
    const cross = await otherMerchantAccount.ctx.post('/api/merchant/coupons/lookup', {
      data: { merchantSlug: otherMerchantAccount.merchantSlug, code: redeemCode },
    });
    expect(cross.status()).toBe(403);
    expect((await cross.json()).code).toBe('MERCHANT_NOT_AUTHORIZED');
    const crossRedeem = await otherMerchantAccount.ctx.post('/api/merchant/coupons/redeem', {
      data: { merchantSlug: otherMerchantAccount.merchantSlug, code: redeemCode },
    });
    expect(crossRedeem.status()).toBe(403);

    // B. Un validador no puede operar en nombre de otro comercio.
    const impersonate = await otherMerchantAccount.ctx.post('/api/merchant/coupons/lookup', {
      data: { merchantSlug: merchantAccount.merchantSlug, code: redeemCode },
    });
    expect(impersonate.status()).toBe(403);

    // C. Comercio autorizado: consulta y canje.
    const lookup = await merchantAccount.ctx.post('/api/merchant/coupons/lookup', {
      data: { merchantSlug: merchantAccount.merchantSlug, code: redeemCode },
    });
    expect(lookup.status()).toBe(200);
    expect((await lookup.json()).valid).toBe(true);
    const redeem = await merchantAccount.ctx.post('/api/merchant/coupons/redeem', {
      data: { merchantSlug: merchantAccount.merchantSlug, code: redeemCode },
    });
    expect(redeem.status()).toBe(200);

    // D. Segundo intento: ya canjeado.
    const dupLookup = await merchantAccount.ctx.post('/api/merchant/coupons/lookup', {
      data: { merchantSlug: merchantAccount.merchantSlug, code: redeemCode },
    });
    expect(dupLookup.status()).toBe(409);
    expect((await dupLookup.json()).code).toBe('ALREADY_REDEEMED');
    // El reintento del mismo validador (p. ej. doble toque o corte de red) es idempotente: 200 con alreadyRedeemed.
    const retryRedeem = await merchantAccount.ctx.post('/api/merchant/coupons/redeem', {
      data: { merchantSlug: merchantAccount.merchantSlug, code: redeemCode },
    });
    expect(retryRedeem.status()).toBe(200);
    expect((await retryRedeem.json()).alreadyRedeemed).toBe(true);
    // Otro validador del mismo comercio no puede volver a canjearlo.
    const secondValidator = await createValidator({ id: merchantAccount.merchantId, slug: merchantAccount.merchantSlug }, 'a2');
    const dupRedeem = await secondValidator.ctx.post('/api/merchant/coupons/redeem', {
      data: { merchantSlug: merchantAccount.merchantSlug, code: redeemCode },
    });
    expect(dupRedeem.status()).toBe(409);
    expect((await dupRedeem.json()).code).toBe('ALREADY_REDEEMED');

    // E. En "Mis premios" el cupón pasa al historial como canjeado y ya no expone su código.
    const coupons = (await (await player.ctx.get(`/api/coupons?shoppingSlug=${AUDIT_SHOPPING}`)).json()).coupons as Array<{ state: string; code?: string }>;
    expect(coupons).toHaveLength(1);
    expect(coupons[0].state).toBe('redeemed');
    expect(coupons[0].code).toBeUndefined();
  });
  const stored = await prisma.redeemCode.findFirstOrThrow({ where: { prizeId: prize.id } });
  expect(stored.status).toBe('REDEEMED');
  expect(stored.redeemedMerchantId).toBe(merchantAccount.merchantId);
});

test('8. Carteles permanentes NFC/QR: redirección a la esfera, juego por ubicación y carteles inactivos', async () => {
  await setAuditSettings({});
  await setAuditPrizes([{ name: 'NFC', stock: 5 }]);
  const activeLocSlug = `audit-loc-active-${suffix}`;
  const inactiveLocSlug = `audit-loc-inactive-${suffix}`;
  const locActive = await prisma.location.create({
    data: { shoppingId: auditCampaign.shoppingId, campaignId: auditCampaign.id, slug: activeLocSlug, name: 'Cartel permanente entrada', active: true },
  });
  await prisma.location.create({
    data: { shoppingId: auditCampaign.shoppingId, campaignId: auditCampaign.id, slug: inactiveLocSlug, name: 'Cartel en desuso', active: false },
  });
  const linkedCardId = auditCardIds[9];
  await prisma.card.update({
    where: { shoppingId_publicId: { shoppingId: auditCampaign.shoppingId, publicId: linkedCardId } },
    data: { locationId: locActive.id },
  });

  await withAuditCampaign(async () => {
    const client = await pwRequest.newContext({ baseURL, maxRedirects: 0 });
    contexts.push(client);

    // A. Cartel activo: redirige al shopping con ubicación, campaña y esfera (la portada lleva a /<shopping>/<esfera>).
    const activeRes = await client.get(`/nfc/${AUDIT_SHOPPING}/${activeLocSlug}`);
    expect(activeRes.status()).toBe(307);
    const location = new URL(activeRes.headers()['location'], baseURL);
    expect(location.pathname).toBe(`/${AUDIT_SHOPPING}`);
    expect(location.searchParams.get('location')).toBe(activeLocSlug);
    expect(location.searchParams.get('campaign')).toBe(auditCampaignSlug);
    expect(location.searchParams.get('card')).toBe(linkedCardId);

    // B. Cartel inactivo: 404 legible.
    const inactiveRes = await client.get(`/nfc/${AUDIT_SHOPPING}/${inactiveLocSlug}`);
    expect(inactiveRes.status()).toBe(404);
    expect(await inactiveRes.text()).toContain('No encontramos este cartel o está desactivado');

    // C. El slug permanente también sirve como código de esfera al jugar; el inactivo se rechaza.
    const player = await newAuditPlayer();
    const byLocation = await playOk(player.ctx, activeLocSlug);
    expect(byLocation.alreadyParticipated).toBe(false);
    expect(byLocation.collectionProgress.cardIds).toContain(linkedCardId);
    const byCard = await playOk(player.ctx, linkedCardId);
    expect(byCard.alreadyParticipated).toBe(true);
    const inactivePlay = await play(player.ctx, AUDIT_SHOPPING, inactiveLocSlug);
    expect(inactivePlay.status()).toBe(410);
    expect((await inactivePlay.json()).code).toBe('CARD_INACTIVE');
  });
  await prisma.card.update({
    where: { shoppingId_publicId: { shoppingId: auditCampaign.shoppingId, publicId: linkedCardId } },
    data: { locationId: null },
  });
});

test('9. Métricas del tablero: toques, premios, canjes y visitas por canal coinciden con la base', async () => {
  await setAuditSettings({});
  await setAuditPrizes([{ name: 'Métricas', stock: 5 }]);
  const viewCard = auditCardIds[3];
  await withAuditCampaign(async () => {
    // Una visita por QR y una por NFC al mismo cartel desde dos visitantes distintos; recargar no suma.
    const qrVisitor = await pwRequest.newContext({ baseURL, userAgent: `audit-qr-${suffix}` });
    const nfcVisitor = await pwRequest.newContext({ baseURL, userAgent: `audit-nfc-${suffix}` });
    contexts.push(qrVisitor, nfcVisitor);
    for (let i = 0; i < 2; i++) expect((await qrVisitor.get(`/api/campaigns/${AUDIT_SHOPPING}/public?cardId=${viewCard}&c=qr`)).status()).toBe(200);
    expect((await nfcVisitor.get(`/api/campaigns/${AUDIT_SHOPPING}/public?cardId=${viewCard}&c=nfc`)).status()).toBe(200);
  });

  const statsRes = await adminCtx.get(`/api/admin/analytics/stats?shoppingSlug=${AUDIT_SHOPPING}&campaign=${auditCampaignSlug}`);
  expect(statsRes.status()).toBe(200);
  const stats = await statsRes.json();
  expect(stats.campaign.slug).toBe(auditCampaignSlug);

  const campaignId = auditCampaign.id;
  const toques = await prisma.participation.count({ where: { campaignId } });
  const awarded = await prisma.participation.count({ where: { campaignId, prizeId: { not: null } } });
  const redeemed = await prisma.redeemCode.count({ where: { campaignId, status: 'REDEEMED' } });
  const players = await prisma.participation.groupBy({ by: ['participantId'], where: { campaignId } });
  expect(toques).toBeGreaterThan(0);
  expect(stats.headline.toques).toBe(toques);
  expect(stats.headline.prizesAwarded).toBe(awarded);
  expect(stats.headline.prizesRedeemed).toBe(redeemed);
  expect(stats.funnel.played).toBe(players.length);
  expect(stats.funnel.totalPosters).toBe(10);
  // La persona del caso 1 hizo las 10 esferas.
  expect(stats.funnel.completedAll).toBeGreaterThanOrEqual(1);

  const poster = (stats.posters as Array<{ publicId: string; views: number; viewsByChannel: Record<string, number> }>).find((p) => p.publicId === viewCard);
  expect(poster).toBeTruthy();
  expect(poster!.viewsByChannel.qr).toBe(1);
  expect(poster!.viewsByChannel.nfc).toBe(1);
  expect(poster!.views).toBe(2);
});
