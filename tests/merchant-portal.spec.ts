import AxeBuilder from '@axe-core/playwright';
import { expect, request as pwRequest, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

// Portal de locales ("Toque Navideño") contra la API real y la base QA aislada.
// La base QA es compartida con otras pruebas y tiene las campañas reales ABIERTAS, así que esta suite no toca sus
// premios ni sus cuentas: arma un shopping de prueba propio (campaña, premio, carteles, locales y cuentas) y lo borra
// al terminar. Los cupones se obtienen como un participante real: registro con DNI y juego en un cartel.
test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 15_000 });

const baseURL = 'http://127.0.0.1:3000';
const prisma = new PrismaClient({ datasourceUrl: process.env.QA_DATABASE_URL });
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const codeHash = (code: string) => sha256(code.replace(/\s+/g, '').toUpperCase());

const suffix = randomUUID().slice(0, 8);
const SHOP = `prueba-portal-${suffix}`;
const OTHER_SHOP = `prueba-portal-otro-${suffix}`;
const PRIZE = `Premio de prueba ${suffix}`;
const MERCHANT_A = `Local Prueba A ${suffix}`;
const MERCHANT_B = `Local Prueba B ${suffix}`;
const HOLDER = { firstName: 'Lucía', lastName: 'Prueba', dni: String(randomInt(20_000_000, 49_999_999)) };

type Account = { id: string; email: string; password: string; ctx: APIRequestContext };
let admin: APIRequestContext;
let player: APIRequestContext;
let shoppingIds: string[] = [];
let couponCampaignId: string | undefined;
let campaignId: string;
let merchantA: { id: string; slug: string };
let merchantB: { id: string; slug: string };
let a1: Account; let a2: Account; let b1: Account; let c1: Account;
let cardIds: string[] = [];
let cardCursor = 0;
const contexts: APIRequestContext[] = [];

async function newApi(extraHTTPHeaders?: Record<string, string>) {
  const ctx = await pwRequest.newContext({ baseURL, extraHTTPHeaders });
  contexts.push(ctx);
  return ctx;
}

async function login(email: string, password: string) {
  const ctx = await newApi();
  const res = await ctx.post('/api/auth/login', { data: { email, password } });
  return { ctx, status: res.status() };
}

async function createAccount(shoppingSlug: string, merchantId: string, label: string): Promise<Account> {
  const email = `qa-${label}-${randomUUID()}@example.invalid`;
  const password = `Qa-${randomUUID()}-A1!`;
  const created = await admin.post('/api/admin/users', { data: { name: `Cajero ${label}`, email, password, role: 'MERCHANT_VALIDATOR', shoppingSlugs: [shoppingSlug], merchantIds: [merchantId] } });
  expect(created.status()).toBe(201);
  const id = (await created.json()).user.id as string;
  const { ctx, status } = await login(email, password);
  expect(status).toBe(200);
  return { id, email, password, ctx };
}

async function createMerchant(shoppingSlug: string, name: string) {
  const res = await admin.post('/api/admin/merchants', { data: { shoppingSlug, slug: `local-${randomUUID().slice(0, 8)}`, name } });
  expect(res.status()).toBe(201);
  return (await res.json()).merchant as { id: string; slug: string; name: string };
}

/** Juega el siguiente cartel del shopping de prueba con el participante registrado y devuelve el cupón ganado. */
async function wonCode() {
  const cardId = cardIds[cardCursor++];
  const res = await player.post('/api/participations', { data: { shoppingSlug: SHOP, cardId, idempotencyKey: randomUUID() } });
  const body = await res.json();
  expect(res.status(), JSON.stringify(body)).toBe(200);
  expect(body.status).toBe('won');
  expect(body.prize.name).toBe(PRIZE);
  expect(body.redeemCode).toMatch(/^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/);
  return body.redeemCode as string;
}

/** Ingreso del superadmin QA (cuenta compartida): si otro proceso agotó su límite de intentos, se libera solo ese límite. */
async function signInSuperadmin() {
  const ctx = await newApi();
  const email = process.env.QA_ADMIN_EMAIL!;
  const data = { email, password: process.env.QA_ADMIN_PASSWORD };
  let res = await ctx.post('/api/auth/login', { data });
  if (res.status() === 429) {
    await prisma.rateLimitBucket.deleteMany({ where: { key: `login:${sha256(email.trim().toLowerCase())}` } });
    res = await ctx.post('/api/auth/login', { data });
  }
  expect(res.status()).toBe(200);
  return ctx;
}

async function cleanup() {
  const campaigns = (await prisma.campaign.findMany({ where: { OR: [{ shoppingId: { in: shoppingIds } }, ...(couponCampaignId ? [{ id: couponCampaignId }] : [])] }, select: { id: true } })).map(({ id }) => id);
  const users = (await prisma.adminUser.findMany({ where: { merchantScopes: { some: { merchant: { shoppingId: { in: shoppingIds } } } } }, select: { id: true } })).map(({ id }) => id);
  const scope = { OR: [{ shoppingId: { in: shoppingIds } }, { campaignId: { in: campaigns } }] };
  const participants = (await prisma.participant.findMany({ where: scope, select: { id: true } })).map(({ id }) => id);
  await prisma.redeemCode.deleteMany({ where: scope });
  await prisma.event.deleteMany({ where: { OR: [...scope.OR, { participantId: { in: participants } }] } });
  await prisma.collectionCard.deleteMany({ where: { progress: { campaignId: { in: campaigns } } } });
  await prisma.collectionProgress.deleteMany({ where: { campaignId: { in: campaigns } } });
  await prisma.participation.deleteMany({ where: scope });
  await prisma.otpChallenge.deleteMany({ where: scope });
  await prisma.participant.deleteMany({ where: { id: { in: participants } } });
  await prisma.inventoryMovement.deleteMany({ where: scope });
  await prisma.clue.deleteMany({ where: scope });
  await prisma.card.deleteMany({ where: scope });
  await prisma.prize.deleteMany({ where: scope });
  await prisma.location.deleteMany({ where: { shoppingId: { in: shoppingIds } } });
  await prisma.auditLog.deleteMany({ where: { OR: [...scope.OR, { actorId: { in: users } }] } });
  await prisma.adminUser.deleteMany({ where: { id: { in: users }, role: 'MERCHANT_VALIDATOR' } });
  await prisma.merchant.deleteMany({ where: { shoppingId: { in: shoppingIds } } });
  await prisma.campaign.deleteMany({ where: { id: { in: campaigns } } });
  await prisma.shopping.deleteMany({ where: { id: { in: shoppingIds } } });
}

test.beforeAll(async () => {
  test.skip(process.env.QA_MODE !== 'true' || !process.env.QA_ADMIN_EMAIL, 'Requiere la base QA aislada.');
  test.setTimeout(120_000);
  admin = await signInSuperadmin();
  const now = Date.now();
  // Shopping de prueba con una campaña abierta como la real: registro obligatorio, siempre gana, cupón hasta el cierre.
  const shop = await prisma.shopping.create({ data: { slug: SHOP, name: `Shopping de prueba ${suffix}` } });
  const otherShop = await prisma.shopping.create({ data: { slug: OTHER_SHOP, name: `Otro shopping de prueba ${suffix}` } });
  shoppingIds = [shop.id, otherShop.id];
  const campaign = await prisma.campaign.create({ data: {
    shoppingId: shop.id, slug: `prueba-portal-${suffix}`, name: `Toque de prueba ${suffix}`, status: 'ACTIVE',
    startsAt: new Date(now - 60 * 60_000), endsAt: new Date(now + 7 * 86_400_000),
    settings: { requireRegistration: true, alwaysWin: true, maxPrizesPerPerson: 0, couponsValidUntilCampaignEnd: true },
  } });
  campaignId = campaign.id;
  const prize = await prisma.prize.create({ data: { campaignId: campaign.id, shoppingId: shop.id, name: PRIZE, description: 'Premio ficticio de la prueba del portal de locales.', totalStock: 500, remainingStock: 500, weight: 1, maxPerPerson: 1000 } });
  cardIds = Array.from({ length: 40 }, (_, index) => `PP${suffix}-${String(index + 1).padStart(2, '0')}`);
  await prisma.card.createMany({ data: cardIds.map((publicId) => ({ publicId, shoppingId: shop.id, campaignId: campaign.id, status: 'ACTIVE' as const, activatedAt: new Date() })) });

  // Locales y cuentas por la API de administración. El premio se entrega solo en el local A.
  merchantA = await createMerchant(SHOP, MERCHANT_A);
  merchantB = await createMerchant(SHOP, MERCHANT_B);
  const merchantC = await createMerchant(OTHER_SHOP, `Local Prueba C ${suffix}`);
  expect((await admin.put(`/api/admin/merchants/${merchantA.id}/prizes`, { data: { shoppingSlug: SHOP, prizeIds: [prize.id] } })).status()).toBe(200);
  // Un local no puede recibir premios de otro shopping.
  expect((await admin.put(`/api/admin/merchants/${merchantC.id}/prizes`, { data: { shoppingSlug: OTHER_SHOP, prizeIds: [prize.id] } })).status()).toBe(400);
  a1 = await createAccount(SHOP, merchantA.id, 'a1');
  a2 = await createAccount(SHOP, merchantA.id, 'a2');
  b1 = await createAccount(SHOP, merchantB.id, 'b1');
  c1 = await createAccount(OTHER_SHOP, merchantC.id, 'c1');

  // Participante registrado (nombre y apellido solo con letras, DNI y celular).
  player = await newApi();
  const registered = await player.post('/api/participants/register', { data: { shoppingSlug: SHOP, ...HOLDER, phone: `379${randomInt(4_000_000, 4_999_999)}`, consent: true, adult: true } });
  expect(registered.status(), await registered.text()).toBe(200);
});

test.afterAll(async () => {
  try { if (shoppingIds.length || couponCampaignId) await cleanup(); }
  finally {
    for (const ctx of contexts) await ctx.dispose().catch(() => undefined);
    await prisma.$disconnect();
  }
});

test('datos reales: cada premio del Toque Navideño tiene su local y cada cuenta de local un único comercio de su shopping', async () => {
  for (const shopping of ['centenario', 'uniplaza', 'sarmiento']) {
    const prizes = await prisma.prize.findMany({ where: { campaign: { slug: `toque-navideno-2026-${shopping}` } }, select: { shoppingId: true, merchants: { select: { merchant: { select: { shoppingId: true } } } } } });
    expect(prizes.length).toBeGreaterThan(0);
    expect(prizes.filter(({ merchants }) => merchants.length === 1).length).toBeGreaterThan(0);
    expect(prizes.filter(({ shoppingId, merchants }) => merchants.some(({ merchant }) => merchant.shoppingId !== shoppingId))).toEqual([]);
  }
  for (const shopping of ['centenario', 'uniplaza']) {
    const accounts = await prisma.adminUser.findMany({ where: { role: 'MERCHANT_VALIDATOR', merchantScopes: { some: { merchant: { shopping: { slug: shopping } } } } }, select: { merchantScopes: { select: { merchant: { select: { shoppingId: true } } } }, shoppingScopes: { select: { shoppingId: true } } } });
    expect(accounts.length).toBeGreaterThan(0);
    for (const account of accounts) {
      expect(account.merchantScopes).toHaveLength(1);
      expect(account.shoppingScopes.map(({ shoppingId }) => shoppingId)).toEqual([account.merchantScopes[0].merchant.shoppingId]);
    }
  }
});

test('login y sesión: el comercio queda fijo en el servidor', async ({ browser }) => {
  const session = await a1.ctx.get('/api/merchant/session');
  expect(session.status()).toBe(200);
  expect(session.headers()['cache-control']).toContain('no-store');
  const body = await session.json();
  expect(body.merchant).toMatchObject({ id: merchantA.id, slug: merchantA.slug, name: MERCHANT_A, shopping: { slug: SHOP } });
  expect((await (await b1.ctx.get('/api/merchant/session')).json()).merchant.slug).toBe(merchantB.slug);
  const anonymous = await newApi();
  expect((await anonymous.get('/api/merchant/session')).status()).toBe(401);
  expect(await (await anonymous.get('/api/merchant/session?optional=1')).json()).toEqual({ user: null, merchant: null });
  expect((await login(a1.email, 'contraseña-incorrecta-123')).status).toBe(401);
  // Pedir otro comercio por parámetro no cambia el comercio de la sesión.
  const spoof = await a1.ctx.post('/api/merchant/coupons/lookup', { data: { code: 'AAAA-BBBB-CCCC-DDDD', merchantSlug: merchantB.slug } });
  expect(spoof.status()).toBe(403);
  expect((await spoof.json()).code).toBe('FORBIDDEN');

  // Interfaz: "Usuario del local" + "Contraseña" con botón para verla; sin selector de comercio.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    await page.goto('/merchant');
    await expect(page.getByRole('heading', { name: 'Ingresá con la cuenta de tu local' })).toBeVisible();
    await page.getByLabel('Usuario del local').fill(a1.email);
    await page.getByLabel('Contraseña', { exact: true }).fill('contraseña-incorrecta-123');
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'No pudimos ingresar' })).toContainText('El correo o la contraseña no coinciden');
    const password = page.getByLabel('Contraseña', { exact: true });
    await password.fill(a1.password);
    await expect(password).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Ver contraseña' }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Ocultar contraseña' }).click();
    await expect(password).toHaveAttribute('type', 'password');
    const loginResponse = page.waitForResponse((response) => response.url().includes('/api/auth/login') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Ingresar' }).click();
    expect((await loginResponse).status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Validar premio' })).toBeVisible();
    await expect(page.getByRole('banner')).toContainText(MERCHANT_A);
    await expect(page.getByRole('banner')).toContainText(`Shopping de prueba ${suffix}`);
    await expect(page.getByRole('combobox')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Secciones del portal' }).getByRole('button')).toHaveText(['Validar', 'Historial', 'Cuenta']);
  } finally { await context.close(); }
});

test('consulta por QR o código manual: mismas reglas, sin canjear y sin datos de contacto', async () => {
  const code = await wonCode();
  const viaQr = await a1.ctx.post('/api/merchant/coupons/lookup', { data: { code } });
  const manual = await a1.ctx.post('/api/merchant/coupons/lookup', { data: { code: ` ${code.toLowerCase().replace(/-/g, ' - ')} ` } });
  expect(viaQr.status()).toBe(200);
  expect(manual.status()).toBe(200);
  const first = await viaQr.json();
  expect(await manual.json()).toEqual(first);
  expect(first).toMatchObject({ valid: true, prize: { name: PRIZE }, maskedCode: `••••-${code.slice(-4)}` });
  // Lo que el local necesita para comparar con el documento: nombre y DNI. Nada de celular ni datos internos.
  expect(first.participant).toEqual({ firstName: HOLDER.firstName, fullName: `${HOLDER.firstName} ${HOLDER.lastName}`, dni: HOLDER.dni });
  expect(JSON.stringify(first)).not.toContain(code);
  expect(JSON.stringify(first).toLowerCase()).not.toMatch(/phone|celular|tel[eé]fono|sessionhash|codehash|codeencrypted/);
  // Formato inválido: rechazado por validación.
  expect((await a1.ctx.post('/api/merchant/coupons/lookup', { data: { code: 'x$%&/()=' } })).status()).toBe(400);
  // Código con formato válido pero inexistente.
  const missing = await a1.ctx.post('/api/merchant/coupons/lookup', { data: { code: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ' } });
  expect(missing.status()).toBe(404);
  expect((await missing.json()).code).toBe('INVALID_CODE');
  // Consultar nunca canjea.
  const row = await prisma.redeemCode.findUniqueOrThrow({ where: { codeHash: codeHash(code) } });
  expect(row.status).toBe('ISSUED');
  expect(row.redeemedAt).toBeNull();
});

test('canje: confirmación, reintento idempotente y segundo canje rechazado', async () => {
  const code = await wonCode();
  const redeem = await a1.ctx.post('/api/merchant/coupons/redeem', { data: { code } });
  expect(redeem.status()).toBe(200);
  const body = await redeem.json();
  expect(body).toMatchObject({ ok: true, prize: { name: PRIZE } });
  expect(body.alreadyRedeemed).toBeUndefined();
  const record = await prisma.redeemCode.findUniqueOrThrow({ where: { codeHash: codeHash(code) } });
  expect(record).toMatchObject({ status: 'REDEEMED', redeemedMerchantId: merchantA.id, redeemedById: a1.id });
  expect(record.redeemedAt).toBeTruthy();
  // Reintento por pérdida de conexión (misma cuenta): no duplica y devuelve la misma hora.
  const retry = await a1.ctx.post('/api/merchant/coupons/redeem', { data: { code } });
  expect(retry.status()).toBe(200);
  const retryBody = await retry.json();
  expect(retryBody.alreadyRedeemed).toBe(true);
  expect(retryBody.redeemedAt).toBe(record.redeemedAt!.toISOString());
  expect(await prisma.redeemCode.count({ where: { codeHash: codeHash(code), status: 'REDEEMED' } })).toBe(1);
  // Otra cuenta, aunque sea del mismo local: ya entregado.
  const other = await a2.ctx.post('/api/merchant/coupons/redeem', { data: { code } });
  expect(other.status()).toBe(409);
  expect((await other.json()).code).toBe('ALREADY_REDEEMED');
  const lookup = await a2.ctx.post('/api/merchant/coupons/lookup', { data: { code } });
  expect(lookup.status()).toBe(409);
  expect(await lookup.json()).toMatchObject({ code: 'ALREADY_REDEEMED', redeemedHere: true, redeemedMerchantName: MERCHANT_A, prize: { name: PRIZE } });
});

test('cupón vencido y anulado son rechazados', async () => {
  const expired = await wonCode();
  const revoked = await wonCode();
  await prisma.redeemCode.update({ where: { codeHash: codeHash(expired) }, data: { expiresAt: new Date(Date.now() - 60_000) } });
  await prisma.redeemCode.update({ where: { codeHash: codeHash(revoked) }, data: { status: 'REVOKED' } });
  for (const [code, expected] of [[expired, 'CODE_EXPIRED'], [revoked, 'CODE_REVOKED']] as const) {
    for (const path of ['lookup', 'redeem']) {
      const res = await a1.ctx.post(`/api/merchant/coupons/${path}`, { data: { code } });
      expect(res.status()).toBe(410);
      expect((await res.json()).code).toBe(expected);
    }
  }
});

test('otro local no puede consultar ni canjear, ni elegir el local habilitado; otro shopping tampoco', async () => {
  const code = await wonCode();
  for (const path of ['lookup', 'redeem']) {
    const res = await b1.ctx.post(`/api/merchant/coupons/${path}`, { data: { code } });
    expect(res.status()).toBe(403);
    expect((await res.json()).code).toBe('MERCHANT_NOT_AUTHORIZED');
  }
  // El rechazo dice dónde se retira, para orientar al cliente.
  expect(await (await b1.ctx.post('/api/merchant/coupons/lookup', { data: { code } })).json()).toMatchObject({ prize: { name: PRIZE }, merchants: [MERCHANT_A] });
  // Intentar suplantar al local A mediante parámetros.
  expect((await b1.ctx.post('/api/merchant/coupons/redeem', { data: { code, merchantSlug: merchantA.slug } })).status()).toBe(403);
  expect((await b1.ctx.get(`/api/merchant/coupons/history?merchantSlug=${merchantA.slug}`)).status()).toBe(403);
  // Un local de otro shopping solo se entera de a qué shopping pertenece el cupón.
  for (const path of ['lookup', 'redeem']) {
    const res = await c1.ctx.post(`/api/merchant/coupons/${path}`, { data: { code } });
    expect(res.status()).toBe(404);
    const body = await res.json();
    if (path === 'lookup') expect(body).toMatchObject({ code: 'OTHER_SHOPPING', shoppingName: `Shopping de prueba ${suffix}` });
    else expect(body.code).toBe('INVALID_CODE');
    expect(JSON.stringify(body)).not.toContain(PRIZE);
  }
  // El cupón sigue disponible para el local habilitado.
  expect((await a1.ctx.post('/api/merchant/coupons/lookup', { data: { code } })).status()).toBe(200);
  expect((await prisma.redeemCode.findUniqueOrThrow({ where: { codeHash: codeHash(code) } })).status).toBe('ISSUED');
});

test('dos canjes simultáneos producen como máximo un éxito real', async () => {
  const code = await wonCode();
  const results = await Promise.all([
    a1.ctx.post('/api/merchant/coupons/redeem', { data: { code } }),
    a2.ctx.post('/api/merchant/coupons/redeem', { data: { code } }),
  ]);
  const bodies = await Promise.all(results.map(async (r) => ({ status: r.status(), body: await r.json() })));
  expect(bodies.filter(({ status, body }) => status === 200 && !body.alreadyRedeemed)).toHaveLength(1);
  expect(bodies.filter(({ status }) => status !== 200).every(({ status }) => status === 409)).toBe(true);
  const rows = await prisma.redeemCode.findMany({ where: { codeHash: codeHash(code) } });
  expect(rows).toHaveLength(1);
  expect(rows[0].status).toBe('REDEEMED');
});

test('historial: solo las entregas del local autenticado y con el código enmascarado', async () => {
  const res = await a1.ctx.get('/api/merchant/coupons/history');
  expect(res.status()).toBe(200);
  expect(res.headers()['cache-control']).toContain('no-store');
  const mine = await res.json();
  expect(mine.redemptions.length).toBeGreaterThanOrEqual(2);
  expect(mine.todayCount).toBe(mine.redemptions.length);
  expect(mine.merchant).toMatchObject({ id: merchantA.id, name: MERCHANT_A });
  const ids = mine.redemptions.map((r: { id: string }) => r.id);
  expect(await prisma.redeemCode.count({ where: { id: { in: ids }, NOT: { redeemedMerchantId: merchantA.id } } })).toBe(0);
  for (const row of mine.redemptions) {
    expect(row.maskedCode).toMatch(/^••••-[2-9A-HJ-NP-Z]{4}$/);
    expect(row.prize.name).toBe(PRIZE);
    expect(['Cajero a1', 'Cajero a2']).toContain(row.redeemedBy.name);
  }
  expect(JSON.stringify(mine)).not.toMatch(/codeEncrypted|codeHash|[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}/);
  // Filtros de período: formato inválido rechazado.
  expect((await a1.ctx.get('/api/merchant/coupons/history?from=30-11-2026')).status()).toBe(400);
  const theirs = await (await b1.ctx.get('/api/merchant/coupons/history')).json();
  expect(theirs.redemptions).toHaveLength(0);
  expect(theirs.todayCount).toBe(0);
});

test('una cuenta suspendida pierde el acceso de inmediato y reactivarla no revive la sesión anterior', async () => {
  const suspended = await admin.patch(`/api/admin/users/${a2.id}`, { data: { active: false } });
  expect(suspended.status()).toBe(200);
  expect((await a2.ctx.get('/api/merchant/session')).status()).toBe(401);
  expect((await a2.ctx.post('/api/merchant/coupons/lookup', { data: { code: 'AAAA-BBBB-CCCC-DDDD' } })).status()).toBe(401);
  expect((await login(a2.email, a2.password)).status).toBe(401);
  expect((await admin.patch(`/api/admin/users/${a2.id}`, { data: { active: true } })).status()).toBe(200);
  expect((await a2.ctx.get('/api/merchant/session')).status()).toBe(401);
  expect((await login(a2.email, a2.password)).status).toBe(200);
});

test('una cuenta de local no accede a la administración', async () => {
  for (const path of [`/api/admin/summary?shoppingSlug=${SHOP}`, `/api/admin/prizes?shoppingSlug=${SHOP}`, '/api/admin/users', '/api/qa/status']) {
    expect([401, 403]).toContain((await a1.ctx.get(path)).status());
  }
  const prizesBefore = await prisma.prize.count({ where: { shoppingId: { in: shoppingIds } } });
  const forged = await a1.ctx.post('/api/admin/prizes', { data: { shoppingSlug: SHOP, campaignId, name: 'Premio forjado', stock: 999, weight: 1 } });
  expect([401, 403]).toContain(forged.status());
  expect(await prisma.prize.count({ where: { shoppingId: { in: shoppingIds } } })).toBe(prizesBefore);
  expect([401, 403]).toContain((await a1.ctx.patch(`/api/admin/users/${a1.id}`, { data: { active: true } })).status());
  expect([401, 403]).toContain((await a1.ctx.post(`/api/admin/users/${b1.id}/password`)).status());
});

test('contraseña temporal del superadmin y cambio de contraseña desde Cuenta', async ({ browser }) => {
  const account = await createAccount(SHOP, merchantA.id, 'clave');
  // Solo existen contraseñas temporales para cuentas de local.
  const reset = await admin.post(`/api/admin/users/${account.id}/password`);
  expect(reset.status()).toBe(200);
  expect(reset.headers()['cache-control']).toContain('no-store');
  const temporaryPassword = (await reset.json()).temporaryPassword as string;
  expect(temporaryPassword.length).toBeGreaterThanOrEqual(24);
  expect((await admin.post(`/api/admin/users/${randomUUID()}/password`)).status()).toBe(404);
  // La contraseña anterior y las sesiones abiertas dejan de servir.
  expect((await account.ctx.get('/api/merchant/session')).status()).toBe(401);
  expect((await login(account.email, account.password)).status).toBe(401);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const newPassword = `Nueva-${randomUUID()}`;
  try {
    await page.goto('/merchant');
    await page.getByLabel('Usuario del local').fill(account.email);
    await page.getByLabel('Contraseña', { exact: true }).fill(temporaryPassword);
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await expect(page.getByRole('heading', { name: 'Validar premio' })).toBeVisible();
    await page.getByRole('navigation', { name: 'Secciones del portal' }).getByRole('button', { name: 'Cuenta' }).click();
    await expect(page.getByRole('heading', { name: 'Cuenta' })).toBeVisible();
    await expect(page.getByText('Sesión iniciada como Cajero clave.')).toBeVisible();
    await page.getByText('Cambiar la contraseña').click();
    // Contraseña actual equivocada: se avisa y no cambia nada.
    await page.getByLabel('Contraseña actual', { exact: true }).fill('no-es-la-actual-123');
    await page.getByLabel('Contraseña nueva', { exact: true }).fill(newPassword);
    const rejected = page.waitForResponse((response) => response.url().includes('/api/auth/password') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Guardar contraseña nueva' }).click();
    const rejectedResponse = await rejected;
    expect(rejectedResponse.status(), await rejectedResponse.text()).toBe(400);
    await expect(page.getByRole('alert').filter({ hasText: 'La contraseña actual no coincide.' })).toBeVisible();
    await page.getByLabel('Contraseña actual', { exact: true }).fill(temporaryPassword);
    await page.getByLabel('Contraseña nueva', { exact: true }).fill(newPassword);
    const changed = page.waitForResponse((response) => response.url().includes('/api/auth/password') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Guardar contraseña nueva' }).click();
    expect((await changed).status()).toBe(200);
    await expect(page.getByRole('status').filter({ hasText: 'Contraseña cambiada.' })).toContainText('Este dispositivo sigue con la sesión abierta');
    // Este dispositivo sigue conectado; la contraseña temporal ya no sirve y la nueva sí.
    expect((await page.request.get('/api/merchant/session')).status()).toBe(200);
    expect((await login(account.email, temporaryPassword)).status).toBe(401);
    expect((await login(account.email, newPassword)).status).toBe(200);
    // Cerrar sesión pide confirmación y vuelve al ingreso.
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page.getByRole('alertdialog')).toContainText('¿Cerrar la sesión en este dispositivo?');
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page.getByRole('heading', { name: 'Ingresá con la cuenta de tu local' })).toBeVisible();
    expect((await page.request.get('/api/merchant/session')).status()).toBe(401);
  } finally { await context.close(); }
});

test('cupones del participante: solo los propios y con QR únicamente mientras están disponibles', async () => {
  // La API de cupones solo acepta los shoppings reales: se usa una campaña PAUSADA propia en Centenario (no compite con
  // la campaña real abierta) y los cupones se insertan directamente, sin jugar sobre los premios reales.
  const { encryptCode, newRedeemCode } = await import('../src/lib/security');
  const centenario = await prisma.shopping.findUniqueOrThrow({ where: { slug: 'centenario' } });
  const campaign = await prisma.campaign.create({ data: { shoppingId: centenario.id, slug: `prueba-cupones-${suffix}`, name: `Cupones de prueba ${suffix}`, status: 'PAUSED', startsAt: new Date(Date.now() - 3_600_000), endsAt: new Date(Date.now() + 86_400_000) } });
  couponCampaignId = campaign.id;
  const prize = await prisma.prize.create({ data: { campaignId: campaign.id, shoppingId: centenario.id, name: `Cupón de prueba ${suffix}`, totalStock: 0, remainingStock: 0, active: false } });
  const card = await prisma.card.create({ data: { publicId: `PC${suffix}`, shoppingId: centenario.id, campaignId: campaign.id, status: 'INACTIVE' } });
  const issue = async (state: 'available' | 'expired' | 'void') => {
    const token = randomUUID();
    const code = newRedeemCode();
    const participant = await prisma.participant.create({ data: { sessionHash: sha256(token), campaignId: campaign.id, shoppingId: centenario.id, firstName: 'Prueba' } });
    const participation = await prisma.participation.create({ data: { participantId: participant.id, cardId: card.id, campaignId: campaign.id, shoppingId: centenario.id, prizeId: prize.id, status: 'WON', idempotencyKey: randomUUID() } });
    await prisma.redeemCode.create({ data: { codeHash: codeHash(code), codeEncrypted: encryptCode(code), participationId: participation.id, prizeId: prize.id, campaignId: campaign.id, shoppingId: centenario.id, status: state === 'void' ? 'REVOKED' : 'ISSUED', expiresAt: new Date(Date.now() + (state === 'expired' ? -60_000 : 86_400_000)) } });
    return { code, ctx: await newApi({ cookie: `navidad_player_session=${token}` }) };
  };
  const available = await issue('available');
  const expired = await issue('expired');
  const voided = await issue('void');
  const coupons = async (ctx: APIRequestContext) => {
    const res = await ctx.get('/api/coupons?shoppingSlug=centenario');
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toContain('no-store');
    return (await res.json()).coupons;
  };

  const mine = await coupons(available.ctx);
  expect(mine).toHaveLength(1);
  expect(mine[0]).toMatchObject({ state: 'available', code: available.code, prize: { name: `Cupón de prueba ${suffix}` } });
  expect(mine[0].qr).toMatch(/^data:image\/(svg\+xml|png);base64,/);
  expect(JSON.stringify(mine).toLowerCase()).not.toMatch(/phone|tel[eé]fono|sessionhash|codehash|codeencrypted|dni/);
  // Otro shopping, otra persona o una visita sin cookie no lo ven (y no se crea sesión).
  expect((await (await available.ctx.get('/api/coupons?shoppingSlug=uniplaza')).json()).coupons).toEqual([]);
  expect(await coupons(await newApi({ cookie: `navidad_player_session=${randomUUID()}` }))).toEqual([]);
  const noCookie = await (await newApi()).get('/api/coupons?shoppingSlug=centenario');
  expect((await noCookie.json()).coupons).toEqual([]);
  expect(noCookie.headers()['set-cookie']).toBeUndefined();
  expect((await available.ctx.get(`/api/coupons?shoppingSlug=${SHOP}`)).status()).toBe(400);
  // Vencido y anulado: se muestran con su estado, sin código ni QR.
  for (const [entry, state] of [[expired, 'expired'], [voided, 'void']] as const) {
    const [item] = await coupons(entry.ctx);
    expect(item.state).toBe(state);
    expect(item.code).toBeUndefined();
    expect(item.qr).toBeUndefined();
  }
  // Canjeado: el estado cambia y el código y el QR dejan de exponerse.
  await prisma.redeemCode.update({ where: { codeHash: codeHash(available.code) }, data: { status: 'REDEEMED', redeemedAt: new Date() } });
  const [after] = await coupons(available.ctx);
  expect(after.state).toBe('redeemed');
  expect(after.redeemedAt).toBeTruthy();
  expect(after.code).toBeUndefined();
  expect(after.qr).toBeUndefined();
});

async function expectAccessible(page: Page, label: string, exclude?: string) {
  const builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  if (exclude) builder.exclude(exclude);
  const results = await builder.analyze();
  const serious = results.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical');
  expect(serious.map((violation) => `${label} → ${violation.id}: ${violation.nodes.slice(0, 3).map((node) => node.target.join(' ')).join(' | ')}`)).toEqual([]);
}

async function portalPage(browser: Browser, account: Account, colorScheme: 'light' | 'dark' = 'light') {
  const context = await browser.newContext({ storageState: await account.ctx.storageState(), colorScheme, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto('/merchant');
  await expect(page.getByRole('heading', { name: 'Validar premio' })).toBeVisible();
  return { context, page };
}

async function typeCode(page: Page, code: string) {
  await page.getByLabel('O escribí el código del cupón').fill(code);
  await page.getByRole('button', { name: 'Validar código' }).click();
}

test('interfaz: rechazo de otro local y de otro shopping, y código incompleto', async ({ browser }) => {
  const code = await wonCode();
  const other = await portalPage(browser, b1);
  try {
    await typeCode(other.page, code);
    await expect(other.page.getByRole('heading', { name: 'Es de otro local' })).toBeVisible();
    await expect(other.page.getByText(`Se retira en ${MERCHANT_A}.`)).toBeVisible();
    await expect(other.page.getByText('No entregar acá')).toBeVisible();
    await other.page.getByRole('button', { name: 'Validar otro' }).click();
    // Código incompleto: se avisa sin consultar al servidor.
    await other.page.getByLabel('O escribí el código del cupón').fill(code.slice(0, 9));
    await expect(other.page.getByText('8 de 16 caracteres')).toBeVisible();
    await other.page.getByRole('button', { name: 'Validar código' }).click();
    await expect(other.page.getByRole('alert').filter({ hasText: 'Faltan 8 caracteres' })).toHaveText('Faltan 8 caracteres: el código tiene 16 letras y números.');
  } finally { await other.context.close(); }
  const foreign = await portalPage(browser, c1);
  try {
    await typeCode(foreign.page, code);
    await expect(foreign.page.getByRole('heading', { name: 'Es de otro shopping' })).toBeVisible();
    await expect(foreign.page.getByText(`Este cupón es de Shopping de prueba ${suffix}.`)).toBeVisible();
  } finally { await foreign.context.close(); }
  expect((await prisma.redeemCode.findUniqueOrThrow({ where: { codeHash: codeHash(code) } })).status).toBe('ISSUED');
});

for (const scheme of ['light', 'dark'] as const) {
  test(`interfaz y accesibilidad (axe) del portal en modo ${scheme}: cámara no disponible, validar, entregar, rechazos e historial`, async ({ browser }) => {
    test.setTimeout(120_000);
    const code = await wonCode();
    const { context, page } = await portalPage(browser, a1, scheme);
    try {
      await expectAccessible(page, 'inicio');
      // Sin cámara disponible: aviso y alternativa manual.
      await page.getByRole('button', { name: 'Escanear QR' }).click();
      await expect(page.getByRole('heading', { name: 'Escaneá el QR del cliente' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Escaneá el QR del cliente' }).getByRole('alert')).toBeVisible();
      await expectAccessible(page, 'escáner sin cámara');
      await page.getByRole('button', { name: 'Escribir el código' }).click();
      await expect(page.getByLabel('O escribí el código del cupón')).toBeFocused();

      await typeCode(page, code.toLowerCase().replace(/-/g, ''));
      await expect(page.getByText('Válido', { exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: `Entregá: ${PRIZE}` })).toBeVisible();
      await expect(page.getByText(`Para ${HOLDER.firstName} ${HOLDER.lastName}`)).toBeVisible();
      await expect(page.getByRole('note')).toContainText('Pedí el DNI y comparalo');
      await expect(page.getByRole('note')).toContainText(`DNI ${Number(HOLDER.dni).toLocaleString('es-AR')}`);
      await expect(page.getByText(`••••-${code.slice(-4)}`)).toBeVisible();
      // El bloque del DNI tiene un error de contraste conocido en modo oscuro: se controla aparte (prueba marcada como fallo esperado).
      await expectAccessible(page, 'cupón válido');
      expect((await prisma.redeemCode.findUniqueOrThrow({ where: { codeHash: codeHash(code) } })).status).toBe('ISSUED');

      const redeemed = page.waitForResponse((response) => response.url().includes('/api/merchant/coupons/redeem') && response.request().method() === 'POST');
      await page.getByRole('button', { name: 'Confirmar entrega' }).click();
      expect((await redeemed).status()).toBe(200);
      await expect(page.getByRole('heading', { name: 'Entrega registrada' })).toBeVisible();
      await expect(page.getByText(`${PRIZE}, para ${HOLDER.firstName}`)).toBeVisible();
      await expectAccessible(page, 'entrega registrada');
      await page.getByRole('button', { name: 'Validar otro' }).click();

      // El mismo cupón otra vez: ya fue entregado en este local.
      await typeCode(page, code);
      await expect(page.getByRole('heading', { name: 'Ya fue entregado' })).toBeVisible();
      await expect(page.getByText(/en este local\./)).toBeVisible();
      await expectAccessible(page, 'ya entregado');
      await page.getByRole('button', { name: 'Validar otro' }).click();

      await typeCode(page, 'ZZZZ-ZZZZ-ZZZZ-ZZZZ');
      await expect(page.getByRole('heading', { name: 'No encontramos ese código' })).toBeVisible();
      await expectAccessible(page, 'código inexistente');
      await page.getByRole('button', { name: 'Validar otro cupón' }).click();

      await expect(page.getByRole('region', { name: 'Entregas de hoy' })).toContainText(`••••-${code.slice(-4)}`);
      await page.getByRole('navigation', { name: 'Secciones del portal' }).getByRole('button', { name: 'Historial' }).click();
      await expect(page.getByRole('heading', { name: 'Historial de entregas' })).toBeVisible();
      await expect(page.getByRole('listitem').filter({ hasText: `••••-${code.slice(-4)}` })).toContainText(PRIZE);
      expect(await page.locator('body').innerText()).not.toContain(code);
      await expectAccessible(page, 'historial');
      await page.getByRole('navigation', { name: 'Secciones del portal' }).getByRole('button', { name: 'Cuenta' }).click();
      await expect(page.getByRole('heading', { name: 'Cuenta' })).toBeVisible();
      await expectAccessible(page, 'cuenta');
    } finally { await context.close(); }
  });
}

test('modo oscuro: el bloque "Pedí el DNI y comparalo" se lee bien (contraste AA)', async ({ browser }) => {
  // Regresión del 30/11/2026: `.idCheck` tenía fondo blanco fijo con texto claro en modo oscuro.
  const code = await wonCode();
  const { context, page } = await portalPage(browser, a1, 'dark');
  try {
    await typeCode(page, code);
    await expect(page.getByRole('note')).toContainText('Pedí el DNI y comparalo');
    const results = await new AxeBuilder({ page }).include('[role="note"]').withRules(['color-contrast']).analyze();
    expect(results.violations.map(({ id }) => id)).toEqual([]);
  } finally { await context.close(); }
});
