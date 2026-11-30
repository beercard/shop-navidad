import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { seedDemo } from '../src/lib/demo-seed.mjs';

// Centro QA y carga de datos DEMO contra la base QA aislada, que comparte la campaña real "Toque Navideño" ABIERTA.
// Reglas para no pisar a la campaña real ni a otras pruebas que corren a la vez:
// - nunca se llama a /api/qa/reset;
// - si la carga demo por la API llega a escribir, las campañas `navidad-demo-*` se pausan enseguida (la carga las deja
//   ACTIVAS y competirían con la campaña real del mismo shopping);
// - la idempotencia de la carga se verifica además dentro de una transacción que se revierte: no deja rastro.
test.use({ actionTimeout: 15_000, navigationTimeout: 60_000 });

const prisma = new PrismaClient({ datasourceUrl: process.env.QA_DATABASE_URL });
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const DEMO_SLUGS = ['navidad-demo-centenario', 'navidad-demo-uniplaza'];
const DEMO_IDS = ['camp-demo-centenario', 'camp-demo-uniplaza'];
const ROLLBACK = new Error('rollback-intencional');

type Status = {
  baseUrl: string | null;
  baseUrlError: string | null;
  campaigns: { id: string; slug: string; shoppingId: string; status: string }[];
  prizes: { id: string; campaignId: string; remainingStock: number; totalStock: number }[];
  cards: { id: string; campaignId: string; shoppingId: string; publicId: string }[];
  shops: { id: string; slug: string }[];
};

async function pauseDemoCampaigns() {
  await prisma.campaign.updateMany({ where: { slug: { in: DEMO_SLUGS }, status: { not: 'PAUSED' } }, data: { status: 'PAUSED' } });
}

/** Ingreso del superadmin QA. La cuenta es compartida: si otro proceso agotó su límite de intentos, se libera solo ese límite. */
async function signInSuperadmin(request: APIRequestContext) {
  const email = process.env.QA_ADMIN_EMAIL!;
  const data = { email, password: process.env.QA_ADMIN_PASSWORD };
  let response = await request.post('/api/auth/login', { data });
  if (response.status() === 429) {
    await prisma.rateLimitBucket.deleteMany({ where: { key: `login:${sha256(email.trim().toLowerCase())}` } });
    response = await request.post('/api/auth/login', { data });
  }
  expect(response.status()).toBe(200);
}

async function qaStatus(request: APIRequestContext, query = ''): Promise<Status> {
  const response = await request.get(`/api/qa/status${query}`);
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toContain('no-store');
  return response.json();
}

const realCampaigns = () => prisma.campaign.findMany({
  where: { slug: { startsWith: 'toque-navideno-' } },
  select: { id: true, slug: true, name: true, status: true, startsAt: true, endsAt: true, settings: true, shoppingId: true },
  orderBy: { slug: 'asc' },
});

const demoRows = async () => ({
  campaigns: await prisma.campaign.findMany({ where: { slug: { in: DEMO_SLUGS } }, select: { id: true, status: true, updatedAt: true } }),
  prizes: await prisma.prize.count({ where: { campaignId: { in: DEMO_IDS } } }),
  cards: await prisma.card.count({ where: { campaignId: { in: DEMO_IDS } } }),
});

/** Ejecuta la carga demo real dos veces dentro de una transacción que siempre se revierte. */
async function seedTwiceAndRollBack() {
  let observed: { first: Awaited<ReturnType<typeof seedDemo>>; second: Awaited<ReturnType<typeof seedDemo>>; demo: unknown[]; prizesAfter: unknown[]; realInside: unknown[]; cards: number; prizes: number } | undefined;
  try {
    await prisma.$transaction(async (tx) => {
      const inner = { $transaction: (fn: (client: Prisma.TransactionClient) => Promise<unknown>) => fn(tx) } as unknown as PrismaClient;
      const first = await seedDemo(inner);
      const prizesAfterFirst = await tx.prize.findMany({ where: { campaignId: { in: DEMO_IDS } }, select: { id: true, remainingStock: true, totalStock: true }, orderBy: { id: 'asc' } });
      const second = await seedDemo(inner);
      observed = {
        first,
        second,
        demo: await tx.campaign.findMany({ where: { slug: { in: DEMO_SLUGS } }, select: { slug: true, shoppingId: true, shopping: { select: { slug: true } } }, orderBy: { slug: 'asc' } }),
        prizesAfter: [prizesAfterFirst, await tx.prize.findMany({ where: { campaignId: { in: DEMO_IDS } }, select: { id: true, remainingStock: true, totalStock: true }, orderBy: { id: 'asc' } })],
        realInside: await tx.campaign.findMany({ where: { slug: { startsWith: 'toque-navideno-' } }, select: { id: true, slug: true, name: true, status: true, startsAt: true, endsAt: true, settings: true, shoppingId: true }, orderBy: { slug: 'asc' } }),
        cards: await tx.card.count({ where: { campaignId: { in: DEMO_IDS } } }),
        prizes: await tx.prize.count({ where: { campaignId: { in: DEMO_IDS } } }),
      };
      throw ROLLBACK;
    }, { timeout: 60_000 });
  } catch (error) { if (error !== ROLLBACK) throw error; }
  return observed!;
}

async function openQaCenter(page: Page) {
  await page.goto('/qa');
  await expect(page.getByText('DATOS DEMO PERSISTIDOS')).toBeVisible();
}

test.afterAll(async () => {
  await pauseDemoCampaigns().catch(() => undefined);
  await prisma.$disconnect();
});

test('carga demo idempotente, sin tocar la campaña real, con lecturas sin efectos y aislamiento por shopping', async ({ page, request }) => {
  test.skip(process.env.QA_MODE !== 'true' || !process.env.QA_ADMIN_EMAIL || !process.env.QA_ADMIN_PASSWORD, 'Requiere la base QA aislada y el superadmin QA.');
  test.setTimeout(180_000);

  const realBefore = await realCampaigns();
  expect(realBefore.map(({ slug }) => slug)).toEqual(['toque-navideno-2026-centenario', 'toque-navideno-2026-sarmiento', 'toque-navideno-2026-uniplaza']);
  expect(realBefore.every(({ status }) => status === 'ACTIVE')).toBe(true);
  const realCentenario = realBefore.find(({ slug }) => slug === 'toque-navideno-2026-centenario')!;
  const realUniplaza = realBefore.find(({ slug }) => slug === 'toque-navideno-2026-uniplaza')!;

  let locationId: string | undefined;
  try {
    // Sin sesión de superadmin no hay acceso al centro QA ni a la carga demo.
    expect((await request.post('/api/qa/demo/seed')).status()).toBe(401);
    expect((await request.get('/api/qa/status')).status()).toBe(401);

    await signInSuperadmin(page.request);
    await openQaCenter(page);
    const statusBefore = await qaStatus(page.request);
    // El centro QA nunca lista datos de la campaña real.
    expect(statusBefore.campaigns.some(({ slug }) => slug.startsWith('toque-navideno-'))).toBe(false);
    const demoBefore = await demoRows();

    // Carga desde la interfaz (con la confirmación del navegador).
    page.on('dialog', (dialog) => void dialog.accept());
    const seedButton = page.getByRole('button', { name: 'Cargar / actualizar datos demo' });
    const seedResponse = page.waitForResponse((response) => response.url().includes('/api/qa/demo/seed') && response.request().method() === 'POST');
    await seedButton.click();
    const seeded = await seedResponse;
    await pauseDemoCampaigns();
    const seededBody = await seeded.json();

    if (statusBefore.baseUrl) {
      // Con APP_BASE_URL pública: la carga escribe y repetirla actualiza sin duplicar ni reponer stock.
      expect(seeded.status(), JSON.stringify(seededBody)).toBe(200);
      await expect(page.getByRole('status').filter({ hasText: 'Datos DEMO listos' })).toContainText('10 premios, 20 tarjetas y 6 pistas');
      const first = await qaStatus(page.request);
      const again = await page.request.post('/api/qa/demo/seed');
      await pauseDemoCampaigns();
      expect(again.status()).toBe(200);
      expect((await again.json()).result.counts).toMatchObject({ campaignsCreated: 0, prizesCreated: 0, cardsCreated: 0, cluesCreated: 0 });
      const second = await qaStatus(page.request);
      expect(second.cards).toHaveLength(first.cards.length);
      expect(second.prizes.map(({ id, remainingStock }) => [id, remainingStock])).toEqual(first.prizes.map(({ id, remainingStock }) => [id, remainingStock]));
      await page.reload();
      await expect(page.locator('.qa-qr-card')).toHaveCount(10);
      await expect(page.locator('.qa-qr-card strong').first()).toHaveText('CEN-DEMO-001');
      await expect(page.locator('.qa-qr-card img').first()).toHaveAttribute('alt', /CEN-DEMO-001/);
      await page.getByRole('button', { name: 'UniPlaza Shopping' }).click();
      await expect(page.locator('.qa-qr-card')).toHaveCount(10);
      await expect(page.locator('.qa-qr-card strong').first()).toHaveText('UNI-DEMO-001');
    } else {
      // Sin APP_BASE_URL pública (p. ej. 127.0.0.1) la API rechaza la carga antes de escribir y la interfaz lo explica.
      expect(seeded.status()).toBe(400);
      expect(seededBody.error).toBe(statusBefore.baseUrlError);
      await expect(page.locator('.qa-content > .qa-notice.error[role="alert"]')).toHaveText(seededBody.error);
      await expect(page.getByRole('status').filter({ hasText: 'Datos DEMO listos' })).toHaveCount(0);
      const demoAfter = await demoRows();
      expect(demoAfter).toEqual(demoBefore);
    }

    // Idempotencia de la carga demo (el mismo código que usa la API), sin dejar rastro en la base compartida.
    const rolled = await seedTwiceAndRollBack();
    expect(rolled.first.counts.campaignsCreated + rolled.first.counts.campaignsUpdated).toBe(2);
    expect(rolled.first.counts.prizesCreated + rolled.first.counts.prizesUpdated).toBe(10);
    expect(rolled.first.counts.cardsCreated + rolled.first.counts.cardsUpdated).toBe(20);
    expect(rolled.second.counts).toEqual({ campaignsCreated: 0, campaignsUpdated: 2, prizesCreated: 0, prizesUpdated: 10, cardsCreated: 0, cardsUpdated: 20, cluesCreated: 0, cluesUpdated: 6 });
    expect(rolled.second.campaigns.map(({ campaignId, cardIds }) => [campaignId, cardIds[0], cardIds.length])).toEqual([['camp-demo-centenario', 'CEN-DEMO-001', 10], ['camp-demo-uniplaza', 'UNI-DEMO-001', 10]]);
    expect(rolled.cards).toBe(20);
    expect(rolled.prizes).toBe(10);
    // Repetir la carga no repone el stock (conserva lo consumido).
    expect(rolled.prizesAfter[1]).toEqual(rolled.prizesAfter[0]);
    // Cada campaña demo queda en su propio shopping y la carga no modifica ninguna campaña real.
    expect(rolled.demo).toEqual([
      expect.objectContaining({ slug: 'navidad-demo-centenario', shoppingId: realCentenario.shoppingId }),
      expect.objectContaining({ slug: 'navidad-demo-uniplaza', shoppingId: realUniplaza.shoppingId }),
    ]);
    expect(rolled.realInside).toEqual(realBefore);
    // La transacción se revirtió: la base compartida quedó igual que antes.
    expect((await demoRows()).cards).toBe(statusBefore.cards.filter(({ campaignId }) => DEMO_IDS.includes(campaignId)).length);
    expect(await realCampaigns()).toEqual(realBefore);
    const openByShopping = await prisma.campaign.groupBy({ by: ['shoppingId'], where: { status: 'ACTIVE' }, _count: { _all: true } });
    for (const real of realBefore) expect(openByShopping.find(({ shoppingId }) => shoppingId === real.shoppingId)?._count._all).toBe(1);

    // Lectura pública anónima: responde con la campaña real, no crea participante ni emite cookies.
    const visitorToken = randomUUID();
    const read = await request.get('/api/campaigns/centenario/public', { headers: { cookie: `navidad_player_session=${visitorToken}` } });
    expect(read.status()).toBe(200);
    expect(read.headers()['set-cookie']).toBeUndefined();
    expect((await read.json()).campaign.id).toBe(realCentenario.id);
    const bare = await request.get('/api/campaigns/uniplaza/public');
    expect(bare.status()).toBe(200);
    expect(bare.headers()['set-cookie']).toBeUndefined();
    expect((await bare.json()).campaign.id).toBe(realUniplaza.id);
    expect(await prisma.participant.count({ where: { sessionHash: sha256(visitorToken) } })).toBe(0);

    // Aislamiento por shopping en el centro QA.
    const uniplazaOnly = await qaStatus(page.request, '?shoppingSlug=uniplaza');
    const uniplaza = uniplazaOnly.shops.find(({ slug }) => slug === 'uniplaza')!;
    expect(uniplazaOnly.campaigns.every(({ shoppingId }) => shoppingId === uniplaza.id)).toBe(true);
    expect(uniplazaOnly.cards.every((card) => card.shoppingId === uniplaza.id && !card.publicId.startsWith('CEN-'))).toBe(true);
    expect((await page.request.get('/api/qa/status?shoppingSlug=otro-shopping')).status()).toBe(404);

    // Una tarjeta de un shopping no existe en el otro (ni demo ni real), ni siquiera pidiéndola por id.
    const realCard = await prisma.card.findFirstOrThrow({ where: { campaignId: realCentenario.id, status: 'ACTIVE' }, select: { publicId: true } });
    for (const cardId of ['CEN-DEMO-001', realCard.publicId]) {
      const crossTenant = await request.post('/api/participations', { data: { shoppingSlug: 'uniplaza', cardId, idempotencyKey: randomUUID() } });
      expect(crossTenant.status()).toBe(404);
      expect((await crossTenant.json()).code).toBe('CARD_NOT_FOUND');
    }
    const crossCardRead = await request.get(`/api/campaigns/uniplaza/public?cardId=${encodeURIComponent(realCard.publicId)}`);
    expect(crossCardRead.status()).toBe(404);

    // Cartel NFC/QR permanente: solo se vincula a campañas de su shopping, su QR no se ve desde otro y la visita se cuenta una vez.
    const crossCampaign = await page.request.post('/api/admin/locations', { data: { shoppingSlug: 'centenario', campaignId: realUniplaza.id, slug: `qa-cross-${randomUUID().slice(0, 8)}`, name: 'Cartel cruzado QA' } });
    expect(crossCampaign.status()).toBe(400);
    const locationSlug = `qa-scan-${randomUUID().slice(0, 8)}`;
    const locationCreate = await page.request.post('/api/admin/locations', { data: { shoppingSlug: 'centenario', campaignId: realCentenario.id, slug: locationSlug, name: 'Entrada QA', active: true } });
    expect(locationCreate.status()).toBe(201);
    locationId = (await locationCreate.json()).location.id as string;
    const qrFile = await page.request.get(`/api/admin/locations/${locationId}/qr?shoppingSlug=centenario`);
    if (statusBefore.baseUrl) {
      expect(qrFile.status()).toBe(200);
      expect(qrFile.headers()['content-type']).toContain('image/svg+xml');
      expect(await qrFile.text()).toContain('<svg');
    }
    expect((await page.request.get(`/api/admin/locations/${locationId}/qr?shoppingSlug=uniplaza`)).status()).toBe(404);
    const visit = await page.request.get(`/nfc/centenario/${locationSlug}`, { maxRedirects: 0 });
    expect(visit.status()).toBe(307);
    const destination = new URL(visit.headers().location);
    expect(destination.pathname).toBe('/centenario');
    expect(destination.searchParams.get('location')).toBe(locationSlug);
    expect(destination.searchParams.get('campaign')).toBe('toque-navideno-2026-centenario');
    expect((await page.request.get(`/nfc/uniplaza/${locationSlug}`, { maxRedirects: 0 })).status()).toBe(404);
    const visitsOf = async () => (await (await page.request.get('/api/admin/locations?shoppingSlug=centenario')).json()).locations.find((item: { id: string }) => item.id === locationId)._count.events as number;
    const firstVisitCount = await visitsOf();
    expect(firstVisitCount).toBe(1);
    await page.request.get(`/nfc/centenario/${locationSlug}`, { maxRedirects: 0 });
    expect(await visitsOf()).toBe(firstVisitCount);
    expect((await page.request.patch(`/api/admin/locations/${locationId}`, { data: { shoppingSlug: 'uniplaza', active: false } })).status()).toBe(404);
    expect((await page.request.patch(`/api/admin/locations/${locationId}`, { data: { shoppingSlug: 'centenario', active: false } })).status()).toBe(200);
    expect((await page.request.get(`/nfc/centenario/${locationSlug}`, { maxRedirects: 0 })).status()).toBe(404);
  } finally {
    await pauseDemoCampaigns();
    if (locationId) {
      await prisma.event.deleteMany({ where: { locationId } });
      await prisma.location.deleteMany({ where: { id: locationId } });
    }
  }
});
