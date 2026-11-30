// Checklist E2E de 10 puntos para la campaña "Toque Navideño" (una campaña por shopping, 10 esferas cada una).
//
// Las pruebas de pantalla usan las campañas reales `toque-navideno-2026-<shopping>` de la base QA. Las reglas que
// necesitan un estado especial (stock de 1 unidad, cupo diario, campaña vencida, concurrencia) se prueban contra un
// shopping "sandbox" propio (`pw-chk-*`) que se crea con Prisma copiando la configuración de la campaña real y se
// borra al terminar, para no tocar el stock ni el cupo del día que comparten otras pruebas.
// Todo lo que se crea en las campañas reales (participantes, toques y cupones) se borra al final y el stock se repone.
import { expect, request as pwRequest, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { Prisma, PrismaClient } from '@prisma/client';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function loadEnvLocal() {
  const files = process.env.PLAYWRIGHT_BASE_URL
    ? ['.env.dev.local', '.env.local', '.env']
    : ['.env.local', '.env.dev.local', '.env'];
  for (const file of files) {
    const full = path.join(process.cwd(), file);
    if (!fs.existsSync(full)) continue;
    const content = fs.readFileSync(full, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!val || val === '[SENSITIVE]') continue;
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

loadEnvLocal();
const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000';
const prisma = new PrismaClient({ datasourceUrl: process.env.QA_DATABASE_URL || process.env.DATABASE_URL });

const SANDBOX_PREFIX = 'pw-chk-';
const DAY_MS = 86_400_000;
const CAMPAIGN = {
  centenario: 'toque-navideno-2026-centenario',
  uniplaza: 'toque-navideno-2026-uniplaza',
  sarmiento: 'toque-navideno-2026-sarmiento',
} as const;
type ShoppingSlug = keyof typeof CAMPAIGN;
// Hoja de control de carteles (scripts/data/toque-navideno.mjs). El cartel 01 lleva el deseo "Paz", el 02 "Amor"...
const CARTELES: Record<ShoppingSlug, string[]> = {
  centenario: ['uaksn', 'szeuc', 'htt4j', 'ze62m', 'gnxt6', '23nah', 'cv46u', 'dfdyt', '4dd5j', 'ut9gr'],
  uniplaza: ['jasnb', '59mda', 'k8f2w', 'mn4m6', 'gw38d', 'jh8pe', 'z6p5q', 'wvgja', 'gvjvj', 'hzsdw'],
  sarmiento: ['zu9ug', '4ry7c', 'kwxyb', 'xv6mt', 'h7m2v', '9eavp', '2pjsn', 'gbzcc', 'uerbv', '2negx'],
};

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

// ---------- Identidades de prueba (DNI y celular aleatorios) ----------

type Identity = { firstName: string; lastName: string; dni: string; phone: string; e164: string };
const usedDniHashes = new Set<string>();

function letters(count: number) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz';
  return Array.from({ length: count }, () => alphabet[randomInt(alphabet.length)]).join('');
}

function newIdentity(): Identity {
  const dni = String(randomInt(30_000_000, 99_999_999));
  const local = `379${randomInt(4_000_000, 9_999_999)}`;
  usedDniHashes.add(sha256(dni));
  return { firstName: `Ana${letters(5)}`, lastName: `Prueba${letters(5)}`, dni, phone: local, e164: `+549${local}` };
}

async function register(api: APIRequestContext, shoppingSlug: string, id: Identity) {
  return api.post('/api/participants/register', {
    data: { shoppingSlug, firstName: id.firstName, lastName: id.lastName, dni: id.dni, phone: id.phone, consent: true, adult: true },
  });
}

async function play(api: APIRequestContext, shoppingSlug: string, cardId: string, idempotencyKey = randomUUID()) {
  return api.post('/api/participations', { data: { shoppingSlug, cardId, idempotencyKey } });
}

/** Contexto HTTP aislado (su propia cookie de participante) ya registrado en el shopping indicado. */
async function registeredClient(shoppingSlug: string, id = newIdentity()) {
  const api = await pwRequest.newContext({ baseURL });
  const res = await register(api, shoppingSlug, id);
  expect(res.status(), await res.text()).toBe(200);
  const body = await res.json();
  return { api, id, participantId: body.participantId as string };
}

async function fillRegistration(dialog: Locator, id: Identity) {
  await dialog.getByLabel('Nombre', { exact: true }).fill(id.firstName);
  await dialog.getByLabel('Apellido', { exact: true }).fill(id.lastName);
  await dialog.getByLabel('DNI', { exact: true }).fill(id.dni);
  await dialog.getByLabel('Celular', { exact: true }).fill(id.phone);
  await dialog.getByRole('checkbox').check();
}

async function horizontalOverflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

// ---------- Cupo del día (mismo cálculo que src/lib/game.ts con autoPaceStock) ----------

function startOfArgentinaDay(now = new Date()) {
  const offset = 3 * 3_600_000; // Argentina: UTC-3, sin horario de verano.
  return new Date(Math.floor((now.getTime() - offset) / DAY_MS) * DAY_MS + offset);
}

/** Premios que todavía se pueden entregar hoy en la campaña. Si es 0, el toque responde "Esta vez no hubo premio". */
async function dailyQuotaLeft(campaignSlug: string) {
  const campaign = await prisma.campaign.findUniqueOrThrow({
    where: { slug: campaignSlug },
    include: { prizes: { where: { active: true, remainingStock: { gt: 0 } } } },
  });
  const dayStart = startOfArgentinaDay();
  const autoPace = (campaign.settings as Record<string, unknown>).autoPaceStock === true;
  const daysLeft = Math.max(1, Math.ceil((campaign.endsAt.getTime() - dayStart.getTime()) / DAY_MS));
  const given = await prisma.participation.groupBy({
    by: ['prizeId'],
    where: { prizeId: { in: campaign.prizes.map((p) => p.id) }, createdAt: { gte: dayStart } },
    _count: { _all: true },
  });
  const givenBy = new Map(given.map((row) => [row.prizeId, row._count._all]));
  let left = 0;
  for (const prize of campaign.prizes) {
    const g = givenBy.get(prize.id) ?? 0;
    const cap = prize.dailyLimit ?? (autoPace ? Math.ceil((prize.remainingStock + g) / daysLeft) : Infinity);
    left += Math.max(0, cap - g);
  }
  return left;
}

// ---------- Limpieza de lo creado en las campañas reales ----------

async function cleanupParticipants(ids: string[]) {
  if (!ids.length) return;
  const plays = await prisma.participation.findMany({ where: { participantId: { in: ids } }, select: { id: true, prizeId: true } });
  const playIds = plays.map((p) => p.id);
  if (playIds.length) {
    await prisma.redeemCode.deleteMany({ where: { participationId: { in: playIds } } });
    await prisma.inventoryMovement.deleteMany({ where: { reason: { in: playIds.map((id) => `Premio asignado · participación ${id}`) } } });
    await prisma.participation.deleteMany({ where: { id: { in: playIds } } });
  }
  // Se repone el stock que consumieron los premios ganados por estas personas de prueba.
  const wonBy = new Map<string, number>();
  for (const p of plays) if (p.prizeId) wonBy.set(p.prizeId, (wonBy.get(p.prizeId) ?? 0) + 1);
  for (const [prizeId, count] of wonBy) {
    await prisma.prize.update({ where: { id: prizeId }, data: { remainingStock: { increment: count } } });
  }
  await prisma.collectionProgress.deleteMany({ where: { participantId: { in: ids } } });
  await prisma.event.deleteMany({ where: { participantId: { in: ids } } });
  await prisma.participant.deleteMany({ where: { id: { in: ids } } });
}

async function cleanupUsedIdentities() {
  if (!usedDniHashes.size) return;
  const rows = await prisma.participant.findMany({ where: { dniHash: { in: [...usedDniHashes] } }, select: { id: true } });
  await cleanupParticipants(rows.map((r) => r.id));
  usedDniHashes.clear();
}

// ---------- Shopping sandbox (aislado) ----------

type SandboxPrize = { name: string; stock: number; dailyLimit?: number | null; maxPerPerson?: number };
type Sandbox = Awaited<ReturnType<typeof createSandbox>>;
let realSettings: Record<string, unknown> = {};

async function createSandbox(opts: { prizes: SandboxPrize[]; cards?: number; settings?: Record<string, unknown>; endsAt?: Date }) {
  const slug = `${SANDBOX_PREFIX}${randomUUID().slice(0, 8)}`;
  const now = Date.now();
  const shopping = await prisma.shopping.create({ data: { slug, name: `Sandbox ${slug}`, active: true } });
  const campaign = await prisma.campaign.create({
    data: {
      slug: `${slug}-toque`,
      shoppingId: shopping.id,
      name: 'Toque Navideño (sandbox de pruebas)',
      status: 'ACTIVE',
      startsAt: new Date(now - 60_000),
      endsAt: opts.endsAt ?? new Date(now + 2 * DAY_MS),
      // Misma configuración que la campaña real; el reparto automático diario se apaga salvo que el caso lo pida.
      settings: { ...realSettings, autoPaceStock: false, ...opts.settings } as Prisma.InputJsonValue,
    },
  });
  const cardIds = Array.from({ length: opts.cards ?? 10 }, (_, i) => `${slug}-c${String(i + 1).padStart(2, '0')}`);
  await prisma.card.createMany({
    data: cardIds.map((publicId) => ({ publicId, shoppingId: shopping.id, campaignId: campaign.id, status: 'ACTIVE' as const, kind: 'TOQUE' })),
  });
  const prizes = [];
  for (const p of opts.prizes) {
    prizes.push(
      await prisma.prize.create({
        data: {
          campaignId: campaign.id,
          shoppingId: shopping.id,
          name: `${p.name} ${slug}`,
          totalStock: p.stock,
          remainingStock: p.stock,
          weight: 1,
          active: true,
          maxPerPerson: p.maxPerPerson ?? 1,
          dailyLimit: p.dailyLimit ?? null,
        },
      }),
    );
  }
  return { slug, shopping, campaign, cardIds, prizes };
}

async function destroySandbox(shoppingId: string) {
  const campaigns = await prisma.campaign.findMany({ where: { shoppingId }, select: { id: true } });
  const campaignIds = campaigns.map((c) => c.id);
  await prisma.redeemCode.deleteMany({ where: { shoppingId } });
  await prisma.inventoryMovement.deleteMany({ where: { shoppingId } });
  await prisma.event.deleteMany({ where: { shoppingId } });
  await prisma.collectionProgress.deleteMany({ where: { campaignId: { in: campaignIds } } });
  await prisma.participation.deleteMany({ where: { shoppingId } });
  await prisma.participant.deleteMany({ where: { shoppingId } });
  await prisma.prize.deleteMany({ where: { shoppingId } });
  await prisma.card.deleteMany({ where: { shoppingId } });
  await prisma.location.deleteMany({ where: { shoppingId } });
  await prisma.campaign.deleteMany({ where: { shoppingId } });
  await prisma.shopping.deleteMany({ where: { id: shoppingId } });
}

async function withSandbox(opts: Parameters<typeof createSandbox>[0], fn: (sb: Sandbox) => Promise<void>) {
  const sb = await createSandbox(opts);
  try {
    await fn(sb);
  } finally {
    await destroySandbox(sb.shopping.id);
  }
}

const prizesOf = (n: number, stock: number) => Array.from({ length: n }, (_, i) => ({ name: `Premio ${i + 1}`, stock }));

test.describe.serial('Verificación real de los 10 puntos del checklist E2E (Toque Navideño)', () => {
  test.beforeAll(async () => {
    const leftovers = await prisma.shopping.findMany({ where: { slug: { startsWith: SANDBOX_PREFIX } }, select: { id: true } });
    for (const s of leftovers) await destroySandbox(s.id);

    // Las tres campañas reales tienen que estar vigentes, con 10 esferas activas cada una.
    const now = new Date();
    for (const shopping of Object.keys(CAMPAIGN) as ShoppingSlug[]) {
      const campaign = await prisma.campaign.findUniqueOrThrow({
        where: { slug: CAMPAIGN[shopping] },
        include: { cards: { where: { status: 'ACTIVE' }, select: { publicId: true } } },
      });
      expect(campaign.status).toBe('ACTIVE');
      expect(campaign.startsAt.getTime()).toBeLessThanOrEqual(now.getTime());
      expect(campaign.endsAt.getTime()).toBeGreaterThan(now.getTime());
      expect(campaign.cards.map((c) => c.publicId).sort()).toEqual([...CARTELES[shopping]].sort());
    }
    const centenario = await prisma.campaign.findUniqueOrThrow({ where: { slug: CAMPAIGN.centenario } });
    realSettings = centenario.settings as Record<string, unknown>;
  });

  test.afterAll(async () => {
    await cleanupUsedIdentities();
    await prisma.$disconnect();
  });

  test('[1] Escaneo y toque: abrir una esfera, registrarse, hacer el toque y volver a escanear la misma esfera', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const id = newIdentity();
    const cardId = CARTELES.centenario[0];
    try {
      // 1. Escaneo del QR del cartel 01: pantalla de esfera con su deseo.
      await page.goto(`/centenario/${cardId}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Toque\s+navideño/);
      await expect(page.getByText('Esfera de la Paz')).toBeVisible();
      await expect(page.getByText('La primera vez te pedimos tus datos.')).toBeVisible();

      // 2. Sin registro, "Hacer mi toque" abre el formulario (una sola vez).
      await page.getByRole('button', { name: 'Hacer mi toque' }).click();
      const dialog = page.getByRole('dialog', { name: 'Completá tus datos' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText('Es una sola vez.')).toBeVisible();
      await fillRegistration(dialog, id);

      const expectWin = (await dailyQuotaLeft(CAMPAIGN.centenario)) > 0;
      const playPromise = page.waitForResponse((r) => r.url().includes('/api/participations') && r.request().method() === 'POST');
      await dialog.getByRole('button', { name: 'Guardar' }).click();
      // Al guardar, el toque sigue solo.
      const playRes = await playPromise;
      expect(playRes.status()).toBe(200);
      const first = await playRes.json();
      expect(first.alreadyParticipated).toBe(false);
      await expect(dialog).toBeHidden();

      if (expectWin) {
        expect(first.status).toBe('won');
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(/¡Ganaste\s+un premio!/);
        await expect(page.getByRole('heading', { level: 2, name: first.prize.name })).toBeVisible();
        await expect(page.getByRole('img', { name: /Código QR de canje/ })).toBeVisible();
        await expect(page.getByLabel(`Código de canje ${first.redeemCode}`)).toHaveText(first.redeemCode);
      } else {
        expect(first.status).toBe('no_prize');
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Esta vez\s+no hubo premio/);
      }

      // 3. Volver a escanear la misma esfera: avisa que ya se jugó y muestra el mismo resultado sin otro toque.
      await page.goto(`/centenario/${cardId}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Ya hiciste\s+tu toque acá/);
      await expect(page.getByText('Cada esfera se juega una sola vez. Tus premios siguen guardados.')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Hacer mi toque' })).toHaveCount(0);
      const replayPromise = page.waitForResponse((r) => r.url().includes('/api/participations') && r.request().method() === 'POST');
      await page.getByRole('button', { name: 'Ver qué me tocó acá' }).click();
      const replay = await (await replayPromise).json();
      expect(replay.alreadyParticipated).toBe(true);
      expect(replay.duplicateRejected).toBe(true);
      expect(replay.raffleEntryAdded).toBe(false);
      expect(replay.status).toBe(first.status);
      if (expectWin) {
        expect(replay.redeemCode).toBe(first.redeemCode);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Acá ya\s+ganaste/);
        await expect(page.getByLabel(`Código de canje ${first.redeemCode}`)).toBeVisible();
      }

      // 4. Un tercer intento directo a la API tampoco crea otro toque.
      const again = await (await play(page.request, 'centenario', cardId)).json();
      expect(again.alreadyParticipated).toBe(true);
      const participant = await prisma.participant.findFirstOrThrow({ where: { dniHash: sha256(id.dni), campaign: { slug: CAMPAIGN.centenario } } });
      expect(await prisma.participation.count({ where: { participantId: participant.id } })).toBe(1);
    } finally {
      await ctx.close();
    }
  });

  test('[2] Esferas diferentes: dos esferas distintas habilitan un toque cada una y repetirlas no suma', async () => {
    await withSandbox({ prizes: prizesOf(4, 5) }, async (sb) => {
      const { api } = await registeredClient(sb.slug);
      const [c1, c2] = sb.cardIds;

      const k1 = randomUUID();
      const p1 = await (await play(api, sb.slug, c1, k1)).json();
      expect(p1.alreadyParticipated).toBe(false);
      expect(p1.raffleEntryAdded).toBe(true);
      expect(p1.status).toBe('won');
      expect(p1.collectionProgress).toEqual({ count: 1, cardIds: [c1] });

      const p2 = await (await play(api, sb.slug, c2)).json();
      expect(p2.alreadyParticipated).toBe(false);
      expect(p2.status).toBe('won');
      expect(p2.collectionProgress.count).toBe(2);
      expect(p2.collectionProgress.cardIds).toEqual(expect.arrayContaining([c1, c2]));

      // Repetir las dos esferas no habilita otro toque.
      for (const card of [c1, c2]) {
        const dup = await (await play(api, sb.slug, card)).json();
        expect(dup.alreadyParticipated).toBe(true);
        expect(dup.duplicateRejected).toBe(true);
        expect(dup.raffleEntryAdded).toBe(false);
        expect(dup.collectionProgress.count).toBe(2);
      }
      // Reintento de red con la misma clave de idempotencia: mismo resultado, sin duplicar.
      const retry = await (await play(api, sb.slug, c1, k1)).json();
      expect(retry.idempotentReplay).toBe(true);
      expect(retry.redeemCode).toBe(p1.redeemCode);
    });
  });

  test('[3] Premios: siempre gana mientras haya cupo y no repite premio mientras queden premios distintos', async () => {
    await withSandbox({ prizes: prizesOf(3, 5), cards: 5 }, async (sb) => {
      const { api } = await registeredClient(sb.slug);
      const won: string[] = [];
      for (const card of sb.cardIds.slice(0, 3)) {
        const body = await (await play(api, sb.slug, card)).json();
        expect(body.status).toBe('won');
        expect(body.redeemCode).toBeTruthy();
        expect(body.instantPrizeLimitReached).toBe(false);
        won.push(body.prize.id);
      }
      // Tres toques, tres premios distintos (hay tres disponibles).
      expect(new Set(won).size).toBe(3);
      expect(won.sort()).toEqual(sb.prizes.map((p) => p.id).sort());

      // Ya ganó todos los distintos: con `alwaysWin` vuelve a ganar (se permite repetir antes que dejarla sin premio).
      const fourth = await (await play(api, sb.slug, sb.cardIds[3])).json();
      expect(fourth.status).toBe('won');
      expect(won).toContain(fourth.prize.id);

      // No hay tope de premios por persona: otra persona también gana.
      const other = await registeredClient(sb.slug);
      const otherPlay = await (await play(other.api, sb.slug, sb.cardIds[0])).json();
      expect(otherPlay.status).toBe('won');
      expect(otherPlay.redeemCode).not.toBe(fourth.redeemCode);
    });
  });

  test('[4] Participaciones: cada esfera distinta genera una participación y repetir no la duplica', async () => {
    await withSandbox({ prizes: prizesOf(3, 5) }, async (sb) => {
      const { api, participantId } = await registeredClient(sb.slug);
      const [c1, c2] = sb.cardIds;

      const p1 = await (await play(api, sb.slug, c1)).json();
      expect(p1.scanRaffleEntriesCount).toBe(1);
      expect(p1.raffleEntryAdded).toBe(true);
      for (let i = 0; i < 2; i++) {
        const dup = await (await play(api, sb.slug, c1)).json();
        expect(dup.scanRaffleEntriesCount).toBe(1);
        expect(dup.raffleEntryAdded).toBe(false);
      }
      const p2 = await (await play(api, sb.slug, c2)).json();
      expect(p2.scanRaffleEntriesCount).toBe(2);
      expect(p2.raffleEntryAdded).toBe(true);
      const dup2 = await (await play(api, sb.slug, c2)).json();
      expect(dup2.scanRaffleEntriesCount).toBe(2);

      // En la base: 2 toques, 2 participaciones de sorteo, 2 cupones y 3 repeticiones rechazadas.
      expect(await prisma.participation.count({ where: { participantId } })).toBe(2);
      expect(await prisma.redeemCode.count({ where: { participation: { participantId } } })).toBe(2);
      expect(await prisma.event.count({ where: { participantId, eventType: 'RAFFLE_ENTRY_REGISTERED' } })).toBe(2);
      expect(await prisma.event.count({ where: { participantId, eventType: 'DUPLICATE_PLAY_REJECTED' } })).toBe(3);
      expect(await prisma.collectionCard.count({ where: { progress: { participantId } } })).toBe(2);
    });
  });

  // Antes: "recompensa especial por completar el recorrido". En el Toque Navideño esa recompensa está deshabilitada
  // (`completionRewardEnabled: false`); el equivalente es completar las 10 esferas con un premio distinto en cada una.
  test('[5] Recorrido completo: las 10 esferas dan 10 toques con premios distintos y ninguna recompensa extra', async () => {
    expect(realSettings.completionRewardEnabled).toBe(false);
    expect(realSettings.collectionTarget).toBe(10);
    await withSandbox({ prizes: prizesOf(12, 3), cards: 10 }, async (sb) => {
      const { api, participantId } = await registeredClient(sb.slug);
      const prizeIds: string[] = [];
      let last: Record<string, any> = {};
      for (const [index, card] of sb.cardIds.entries()) {
        last = await (await play(api, sb.slug, card)).json();
        expect(last.status).toBe('won');
        expect(last.collectionProgress.count).toBe(index + 1);
        expect(last.completionReward.enabled).toBe(false);
        expect(last.completionReward.unlocked).toBe(false);
        expect(last.bonusRaffleEntriesCount).toBe(0);
        prizeIds.push(last.prize.id);
      }
      expect(new Set(prizeIds).size).toBe(10);
      expect(last.collectionProgress.cardIds.sort()).toEqual([...sb.cardIds].sort());
      expect(last.raffleEntriesCount).toBe(10);

      // La pantalla pública refleja 10 de 10 y no emite ninguna recompensa de recorrido.
      const pub = await (await api.get(`/api/campaigns/${sb.slug}/public`)).json();
      expect(pub.collectionProgress.count).toBe(10);
      expect(pub.cardCount).toBe(10);
      expect(pub.completionReward.unlocked).toBe(false);
      const rewardEvents = await prisma.event.count({
        where: { participantId, eventType: { in: ['ROUTE_COMPLETION_REWARD_ISSUED', 'EXTRA_RAFFLE_ENTRY_ISSUED', 'EXCLUSIVE_DRAW_ELIGIBILITY_ISSUED'] } },
      });
      expect(rewardEvents).toBe(0);
    });
  });

  test('[6] Concurrencia: solicitudes simultáneas no duplican toques, premios ni stock', async () => {
    // 6A: la misma persona toca la misma esfera dos veces a la vez -> un solo toque y un solo cupón.
    await withSandbox({ prizes: prizesOf(3, 5) }, async (sb) => {
      const { api, participantId } = await registeredClient(sb.slug);
      const [a, b] = await Promise.all([play(api, sb.slug, sb.cardIds[0]), play(api, sb.slug, sb.cardIds[0])]);
      expect(a.status()).toBe(200);
      expect(b.status()).toBe(200);
      const bodies = [await a.json(), await b.json()];
      expect(bodies.filter((x) => x.alreadyParticipated === false)).toHaveLength(1);
      expect(bodies.every((x) => x.status === 'won')).toBe(true);
      expect(bodies[0].redeemCode).toBe(bodies[1].redeemCode);
      expect(await prisma.participation.count({ where: { participantId } })).toBe(1);
      expect(await prisma.redeemCode.count({ where: { participation: { participantId } } })).toBe(1);
    });

    // 6B: la misma persona toca dos esferas distintas a la vez y queda una sola unidad -> un único premio.
    await withSandbox({ prizes: [{ name: 'Última unidad', stock: 1 }] }, async (sb) => {
      const { api, participantId } = await registeredClient(sb.slug);
      const [a, b] = await Promise.all([play(api, sb.slug, sb.cardIds[0]), play(api, sb.slug, sb.cardIds[1])]);
      const bodies = [await a.json(), await b.json()];
      expect(bodies.map((x) => x.status).sort()).toEqual(['no_prize', 'won']);
      expect(await prisma.participation.count({ where: { participantId } })).toBe(2);
      expect((await prisma.prize.findUniqueOrThrow({ where: { id: sb.prizes[0].id } })).remainingStock).toBe(0);
    });

    // 6C: seis personas tocan la misma esfera a la vez con 2 unidades de stock -> exactamente 2 ganadores.
    await withSandbox({ prizes: [{ name: 'Dos unidades', stock: 2 }] }, async (sb) => {
      const clients = await Promise.all(Array.from({ length: 6 }, () => registeredClient(sb.slug)));
      const responses = await Promise.all(clients.map(({ api }) => play(api, sb.slug, sb.cardIds[0])));
      const bodies = await Promise.all(responses.map((r) => r.json()));
      expect(responses.every((r) => r.status() === 200)).toBe(true);
      expect(bodies.filter((x) => x.status === 'won')).toHaveLength(2);
      expect(bodies.filter((x) => x.status === 'no_prize')).toHaveLength(4);
      expect((await prisma.prize.findUniqueOrThrow({ where: { id: sb.prizes[0].id } })).remainingStock).toBe(0);
      expect(await prisma.redeemCode.count({ where: { prizeId: sb.prizes[0].id } })).toBe(2);
    });
  });

  test('[7] Stock, cupo del día y vigencia: sin stock o sin cupo no hay premio; campaña vencida o pausada rechaza', async ({ browser }) => {
    // 7A: stock agotado.
    await withSandbox({ prizes: [{ name: 'Última unidad', stock: 1 }] }, async (sb) => {
      const u1 = await registeredClient(sb.slug);
      const u2 = await registeredClient(sb.slug);
      const b1 = await (await play(u1.api, sb.slug, sb.cardIds[0])).json();
      expect(b1.status).toBe('won');
      expect(b1.redeemCode).toBeTruthy();
      expect((await prisma.prize.findUniqueOrThrow({ where: { id: sb.prizes[0].id } })).remainingStock).toBe(0);

      const b2 = await (await play(u2.api, sb.slug, sb.cardIds[0])).json();
      expect(b2.status).toBe('no_prize');
      expect(b2.redeemCode).toBeUndefined();
      expect((await prisma.prize.findUniqueOrThrow({ where: { id: sb.prizes[0].id } })).remainingStock).toBe(0);

      // 7D: campaña vencida -> 409 CAMPAIGN_CLOSED y el registro tampoco se acepta.
      await prisma.campaign.update({ where: { id: sb.campaign.id }, data: { endsAt: new Date(Date.now() - 60_000), startsAt: new Date(Date.now() - DAY_MS) } });
      const expired = await play(u2.api, sb.slug, sb.cardIds[1]);
      expect(expired.status()).toBe(409);
      const expiredBody = await expired.json();
      expect(expiredBody.code).toBe('CAMPAIGN_CLOSED');
      expect(expiredBody.error).toMatch(/finaliz/);
      const lateApi = await pwRequest.newContext({ baseURL });
      const lateReg = await register(lateApi, sb.slug, newIdentity());
      expect(lateReg.status()).toBe(400);
      expect((await lateReg.json()).code).toBe('CAMPAIGN_NOT_ACTIVE');

      // 7E: campaña pausada -> 409 CAMPAIGN_CLOSED.
      await prisma.campaign.update({ where: { id: sb.campaign.id }, data: { status: 'PAUSED', endsAt: new Date(Date.now() + DAY_MS) } });
      const paused = await play(u2.api, sb.slug, sb.cardIds[1]);
      expect(paused.status()).toBe(409);
      expect((await paused.json()).code).toBe('CAMPAIGN_CLOSED');
    });

    // 7B: cupo diario fijo del premio (dailyLimit = 1) con stock de sobra.
    await withSandbox({ prizes: [{ name: 'Cupo diario', stock: 10, dailyLimit: 1 }] }, async (sb) => {
      const u1 = await registeredClient(sb.slug);
      const u2 = await registeredClient(sb.slug);
      expect((await (await play(u1.api, sb.slug, sb.cardIds[0])).json()).status).toBe('won');
      const b2 = await (await play(u2.api, sb.slug, sb.cardIds[0])).json();
      expect(b2.status).toBe('no_prize');
      expect((await prisma.prize.findUniqueOrThrow({ where: { id: sb.prizes[0].id } })).remainingStock).toBe(9);
    });

    // 7C: reparto automático (autoPaceStock, como la campaña real): 3 unidades y 3 días restantes -> 1 por día.
    expect(realSettings.autoPaceStock).toBe(true);
    await withSandbox(
      { prizes: [{ name: 'Reparto automático', stock: 3 }], settings: { autoPaceStock: true }, endsAt: new Date(startOfArgentinaDay().getTime() + 3 * DAY_MS) },
      async (sb) => {
        const u1 = await registeredClient(sb.slug);
        const u2 = await registeredClient(sb.slug);
        expect((await (await play(u1.api, sb.slug, sb.cardIds[0])).json()).status).toBe('won');
        expect((await (await play(u2.api, sb.slug, sb.cardIds[0])).json()).status).toBe('no_prize');
        expect((await prisma.prize.findUniqueOrThrow({ where: { id: sb.prizes[0].id } })).remainingStock).toBe(2);
      },
    );

    // 7F: pantalla "Esta vez no hubo premio" (respuesta del servidor simulada para no agotar el cupo real).
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    try {
      const cardId = CARTELES.centenario[1];
      await page.route('**/api/campaigns/centenario/public?*', async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        await route.fulfill({ response, json: { ...json, registered: true, firstName: 'Ana' } });
      });
      await page.route('**/api/participations', (route) =>
        route.fulfill({
          json: { status: 'no_prize', alreadyParticipated: false, raffleEntryAdded: true, collectionProgress: { count: 1, cardIds: [cardId] }, completionReward: null },
        }),
      );
      await page.goto(`/centenario/${cardId}`);
      await expect(page.getByText('Hola, Ana. Un toque y listo.')).toBeVisible();
      await page.getByRole('button', { name: 'Hacer mi toque' }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Esta vez\s+no hubo premio/);
      await expect(page.getByText('Tu deseo de Amor ya está en el aire. Tu toque navideño quedó registrado.')).toBeVisible();
      await expect(page.getByText('Seguí buscando esferas: te quedan 9 por encontrar.')).toBeVisible();
      await expect(page.getByRole('img', { name: /Código QR de canje/ })).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });

  test('[8] Persistencia: al cerrar y volver a entrar, o desde otro dispositivo con el mismo DNI y celular, se conservan toques y premios', async ({ browser }) => {
    const cardId = CARTELES.centenario[2];
    const ctxA = await browser.newContext({ reducedMotion: 'reduce' });
    const ctxB = await browser.newContext({ reducedMotion: 'reduce' });
    try {
      const pageA = await ctxA.newPage();
      const id = newIdentity();
      expect((await register(pageA.request, 'centenario', id)).status()).toBe(200);
      const expectWin = (await dailyQuotaLeft(CAMPAIGN.centenario)) > 0;
      const played = await (await play(pageA.request, 'centenario', cardId)).json();
      expect(played.status).toBe(expectWin ? 'won' : 'no_prize');

      // Se cierra la pestaña de la PWA y se vuelve a entrar en el mismo dispositivo.
      await pageA.close();
      const pageA2 = await ctxA.newPage();
      await pageA2.goto('/centenario#mis-premios');
      await expect(pageA2.getByRole('heading', { name: 'Mis premios', level: 2 })).toBeVisible();
      await expect(pageA2.getByText('1 de 10')).toBeVisible();
      if (expectWin) {
        await pageA2.getByRole('button', { name: 'Mostrar QR' }).first().click();
        await expect(pageA2.getByLabel(`Código de canje ${played.redeemCode}`)).toBeVisible();
      }
      await pageA2.getByRole('navigation', { name: 'Secciones de la campaña' }).getByRole('button', { name: 'Inicio', exact: true }).click();
      await expect(pageA2.getByRole('heading', { name: `${id.firstName}, tus toques navideños` })).toBeVisible();

      // Otro dispositivo (sin cookies): "Ya me registré" con el mismo DNI y celular recupera el toque y el premio.
      const pageB = await ctxB.newPage();
      await pageB.goto(`/centenario/${cardId}`);
      await pageB.getByRole('button', { name: 'Hacer mi toque' }).click();
      await pageB.getByRole('button', { name: 'Ya me registré' }).click();
      const dialog = pageB.getByRole('dialog', { name: 'Recuperá tus toques' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel('Nombre', { exact: true })).toHaveCount(0);
      await dialog.getByLabel('DNI', { exact: true }).fill(id.dni);
      await dialog.getByLabel('Celular', { exact: true }).fill(id.phone);
      const recoverRes = pageB.waitForResponse((r) => r.url().includes('/api/participants/register'));
      const replayRes = pageB.waitForResponse((r) => r.url().includes('/api/participations') && r.request().method() === 'POST');
      await dialog.getByRole('button', { name: 'Recuperar mis toques' }).click();
      expect((await (await recoverRes).json()).status).toBe('recovered');
      const replay = await (await replayRes).json();
      expect(replay.alreadyParticipated).toBe(true);
      if (expectWin) {
        expect(replay.redeemCode).toBe(played.redeemCode);
        await expect(pageB.getByRole('heading', { level: 1 })).toHaveText(/Acá ya\s+ganaste/);
        await pageB.goto('/centenario#mis-premios');
        await pageB.getByRole('button', { name: 'Mostrar QR' }).first().click();
        await expect(pageB.getByLabel(`Código de canje ${played.redeemCode}`)).toBeVisible();
      } else {
        await expect(pageB.getByRole('heading', { level: 1 })).toHaveText(/Ya hiciste\s+tu toque acá/);
      }
      // La identidad sigue siendo una sola persona en la campaña.
      expect(await prisma.participant.count({ where: { dniHash: sha256(id.dni), campaign: { slug: CAMPAIGN.centenario } } })).toBe(1);
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('[9] Separación de campañas: personas, premios, esferas y toques de cada shopping no se mezclan', async () => {
    const id = newIdentity();
    const { api, participantId: cenId } = await registeredClient('centenario', id);
    const cenCard = CARTELES.centenario[3];
    const cenPlay = await (await play(api, 'centenario', cenCard)).json();
    expect(['won', 'no_prize']).toContain(cenPlay.status);

    // Con la misma sesión, UniPlaza y Sarmiento no ven nada de Centenario.
    for (const shopping of ['uniplaza', 'sarmiento'] as const) {
      const pub = await (await api.get(`/api/campaigns/${shopping}/public`)).json();
      expect(pub.shopping.slug).toBe(shopping);
      expect(pub.registered).toBe(false);
      expect(pub.participant).toBeNull();
      expect(pub.collectionProgress.count).toBe(0);
      expect((await (await api.get(`/api/coupons?shoppingSlug=${shopping}`)).json()).coupons).toEqual([]);
    }
    // Los premios de cada shopping son propios.
    const cenPrizes = (await (await api.get('/api/campaigns/centenario/public')).json()).prizes.map((p: { id: string }) => p.id);
    const uniPrizes = (await (await api.get('/api/campaigns/uniplaza/public')).json()).prizes.map((p: { id: string }) => p.id);
    expect(cenPrizes.filter((pid: string) => uniPrizes.includes(pid))).toEqual([]);

    // Una esfera de un shopping no sirve en otro.
    const cross1 = await play(api, 'uniplaza', cenCard);
    expect(cross1.status()).toBe(404);
    expect((await cross1.json()).code).toBe('CARD_NOT_FOUND');
    const cross2 = await play(api, 'centenario', CARTELES.uniplaza[0]);
    expect(cross2.status()).toBe(404);
    expect((await cross2.json()).code).toBe('CARD_NOT_FOUND');

    // El registro es por campaña: en UniPlaza hay que registrarse y queda como otra fila.
    const uniCard = CARTELES.uniplaza[3];
    const unregistered = await play(api, 'uniplaza', uniCard);
    expect(unregistered.status()).toBe(403);
    expect((await unregistered.json()).code).toBe('REGISTRATION_REQUIRED');
    const uniReg = await register(api, 'uniplaza', id);
    expect(uniReg.status()).toBe(200);
    const uniBody = await uniReg.json();
    expect(uniBody.status).toBe('registered');
    expect(uniBody.participantId).not.toBe(cenId);

    const expectWin = (await dailyQuotaLeft(CAMPAIGN.uniplaza)) > 0;
    const uniPlay = await (await play(api, 'uniplaza', uniCard)).json();
    expect(uniPlay.status).toBe(expectWin ? 'won' : 'no_prize');
    expect(uniPlay.collectionProgress).toEqual({ count: 1, cardIds: [uniCard] });
    if (expectWin) {
      expect(uniPrizes).toContain(uniPlay.prize.id);
      expect(uniPlay.redeemCode).not.toBe(cenPlay.redeemCode);
    }
    // En la base, cada toque y cada cupón queda en su campaña.
    const plays = await prisma.participation.findMany({
      where: { participantId: { in: [cenId, uniBody.participantId] } },
      select: { participantId: true, campaign: { select: { slug: true } }, prize: { select: { campaign: { select: { slug: true } } } } },
    });
    expect(plays).toHaveLength(2);
    for (const p of plays) {
      const expected = p.participantId === cenId ? CAMPAIGN.centenario : CAMPAIGN.uniplaza;
      expect(p.campaign.slug).toBe(expected);
      if (p.prize) expect(p.prize.campaign.slug).toBe(expected);
    }
    const cenCoupons = (await (await api.get('/api/coupons?shoppingSlug=centenario')).json()).coupons;
    expect(cenCoupons).toHaveLength(cenPlay.status === 'won' ? 1 : 0);
  });

  test('[10] Móvil y escritorio: navegación, botones, diálogos y contenido en 390×844, 430×932, tablet y escritorio', async ({ browser }) => {
    test.setTimeout(240_000);
    const viewports = [
      { label: 'Móvil 390×844', width: 390, height: 844 },
      { label: 'Móvil 430×932', width: 430, height: 932 },
      { label: 'Tablet 768×1024', width: 768, height: 1024 },
      { label: 'Escritorio 1440×900', width: 1440, height: 900 },
    ];
    const sections: Array<[string, RegExp | string]> = [
      ['Esferas', 'Esferas con deseos'],
      ['Premios', 'Premios para ganar'],
      ['Mis premios', 'Mis premios'],
      ['Inicio', /Llegó el toque\s*Navideño/],
    ];

    for (const shopping of Object.keys(CAMPAIGN) as ShoppingSlug[]) {
      for (const vp of viewports) {
        const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, reducedMotion: 'reduce' });
        const page = await ctx.newPage();
        try {
          const where = `${shopping} en ${vp.label}`;
          await page.goto(`/${shopping}`);
          await expect(page.getByRole('heading', { level: 1 }), where).toHaveText(/Llegó el toque\s*Navideño/);
          expect(await horizontalOverflow(page), `${where}: overflow horizontal`).toBeLessThanOrEqual(0);

          const nav = page.getByRole('navigation', { name: 'Secciones de la campaña' });
          await expect(nav).toBeVisible();
          const position = await nav.evaluate((el) => window.getComputedStyle(el).position);
          expect(position, `${where}: barra de navegación`).toBe(vp.width < 960 ? 'fixed' : 'sticky');

          // Diálogo "Cómo se juega": abre y cierra.
          await page.getByRole('button', { name: /Cómo se juega, paso a paso/ }).click();
          const how = page.getByRole('dialog', { name: 'Cómo se juega' });
          await expect(how).toBeVisible();
          await how.getByRole('button', { name: 'Cerrar' }).click();
          await expect(how).toBeHidden();

          for (const [tab, heading] of sections) {
            await nav.getByRole('button', { name: tab, exact: true }).click();
            await expect(nav.getByRole('button', { name: tab, exact: true })).toHaveAttribute('aria-current', 'page');
            await expect(page.getByRole('heading', { name: heading }).first(), `${where}: ${tab}`).toBeVisible();
            expect(await horizontalOverflow(page), `${where}: pestaña ${tab} desborda`).toBeLessThanOrEqual(0);
          }
          await nav.getByRole('button', { name: 'Premios', exact: true }).click();
          await expect(page.getByText('Disponible').first()).toBeVisible();

          // Pantalla de esfera: botón principal y diálogo de registro sin desbordes.
          await page.goto(`/${shopping}/${CARTELES[shopping][0]}`);
          await expect(page.getByText('Esfera de la Paz')).toBeVisible();
          const cta = page.getByRole('button', { name: 'Hacer mi toque' });
          await expect(cta).toBeVisible();
          expect(await horizontalOverflow(page), `${where}: esfera desborda`).toBeLessThanOrEqual(0);
          await cta.click();
          const dialog = page.getByRole('dialog', { name: 'Completá tus datos' });
          await expect(dialog).toBeVisible();
          for (const label of ['Nombre', 'Apellido', 'DNI', 'Celular']) {
            await expect(dialog.getByLabel(label, { exact: true })).toBeVisible();
          }
          await expect(dialog.getByRole('button', { name: 'Guardar' })).toBeVisible();
          const box = await dialog.boundingBox();
          expect(box && box.x >= 0 && box.x + box.width <= vp.width + 1, `${where}: el diálogo entra en pantalla`).toBe(true);
          expect(await horizontalOverflow(page), `${where}: diálogo desborda`).toBeLessThanOrEqual(0);
          await dialog.getByRole('button', { name: 'Cerrar' }).click();
          await expect(dialog).toBeHidden();
          await expect(cta).toBeVisible();
        } finally {
          await ctx.close();
        }
      }
    }
  });
});
