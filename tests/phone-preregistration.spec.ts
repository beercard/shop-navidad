// Registro de participantes del Toque Navideño: nombre, apellido, DNI y celular, sin OTP ni código de recuperación.
// La identidad dentro de una campaña es DNI + celular (un DNI = una persona); volver a ingresar el mismo par desde otro
// dispositivo recupera los toques y los premios ("Ya me registré").
//
// Corre contra las campañas reales `toque-navideno-2026-<shopping>` de la base QA con DNIs y celulares aleatorios.
// Todo lo creado (participantes, toques, cupones, usuarios temporales y un shopping sandbox `pw-reg-*` para los carteles
// NFC) se borra al terminar y el stock consumido se repone.
import { expect, request as pwRequest, test, type APIRequestContext, type Locator } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizePhone } from '../src/lib/phone';

function loadEnvLocal() {
  const files = ['.env.local', '.env.dev.local', '.env'];
  for (const file of files) {
    const full = path.join(process.cwd(), file);
    if (!fs.existsSync(full)) continue;
    const content = fs.readFileSync(full, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const idx = line.indexOf('=');
      if (idx === -1) continue;
      const key = line.slice(0, idx).trim();
      let val = line.slice(idx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
  }
}

loadEnvLocal();

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000';
const prisma = new PrismaClient({ datasourceUrl: process.env.QA_DATABASE_URL || process.env.DATABASE_URL });
const CAMPAIGN = { centenario: 'toque-navideno-2026-centenario', uniplaza: 'toque-navideno-2026-uniplaza' } as const;
const CENTENARIO_CARDS = ['uaksn', 'szeuc', 'htt4j', 'ze62m', 'gnxt6', '23nah', 'cv46u', 'dfdyt', '4dd5j', 'ut9gr'];
const SANDBOX_PREFIX = 'pw-reg-';
const TEMP_USER_DOMAIN = '@pw-reg.invalid';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

test.describe.configure({ mode: 'serial' });
test.use({ actionTimeout: 20_000 });

// ---------- Identidades aleatorias y limpieza ----------

type Identity = { firstName: string; lastName: string; dni: string; phone: string; e164: string };
const usedDniHashes = new Set<string>();
const usedPhoneHashes = new Set<string>();
const createdParticipantIds = new Set<string>();

function letters(count: number) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz';
  return Array.from({ length: count }, () => alphabet[randomInt(alphabet.length)]).join('');
}

function newDni() {
  const dni = String(randomInt(30_000_000, 99_999_999));
  usedDniHashes.add(sha256(dni));
  return dni;
}

function newPhone() {
  const local = `379${randomInt(4_000_000, 9_999_999)}`;
  usedPhoneHashes.add(sha256(`+549${local}`));
  return local;
}

function newIdentity(): Identity {
  const phone = newPhone();
  return { firstName: `Lucía${letters(4)}`, lastName: `Gómez${letters(4)}`, dni: newDni(), phone, e164: `+549${phone}` };
}

function registration(shoppingSlug: string, id: Identity, extra: Record<string, unknown> = {}) {
  return { shoppingSlug, firstName: id.firstName, lastName: id.lastName, dni: id.dni, phone: id.phone, consent: true, adult: true, ...extra };
}

async function register(api: APIRequestContext, shoppingSlug: string, id: Identity, extra: Record<string, unknown> = {}) {
  return api.post('/api/participants/register', { data: registration(shoppingSlug, id, extra) });
}

async function recover(api: APIRequestContext, shoppingSlug: string, dni: string, phone: string) {
  return api.post('/api/participants/register', { data: { shoppingSlug, dni, phone, recover: true } });
}

async function play(api: APIRequestContext, shoppingSlug: string, cardId: string) {
  return api.post('/api/participations', { data: { shoppingSlug, cardId, idempotencyKey: randomUUID() } });
}

const newClient = (cookieToken?: string) =>
  pwRequest.newContext({ baseURL, ...(cookieToken ? { extraHTTPHeaders: { Cookie: `navidad_player_session=${cookieToken}` } } : {}) });

async function campaignId(slug: string) {
  return (await prisma.campaign.findUniqueOrThrow({ where: { slug }, select: { id: true } })).id;
}

async function cleanupParticipants(ids: string[]) {
  if (!ids.length) return;
  const plays = await prisma.participation.findMany({ where: { participantId: { in: ids } }, select: { id: true, prizeId: true } });
  const playIds = plays.map((p) => p.id);
  if (playIds.length) {
    await prisma.redeemCode.deleteMany({ where: { participationId: { in: playIds } } });
    await prisma.inventoryMovement.deleteMany({ where: { reason: { in: playIds.map((id) => `Premio asignado · participación ${id}`) } } });
    await prisma.participation.deleteMany({ where: { id: { in: playIds } } });
  }
  // Se repone el stock consumido por los premios que ganaron estas personas de prueba.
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
  const rows = await prisma.participant.findMany({
    where: { OR: [{ dniHash: { in: [...usedDniHashes] } }, { phoneHash: { in: [...usedPhoneHashes] } }, { id: { in: [...createdParticipantIds] } }] },
    select: { id: true },
  });
  await cleanupParticipants(rows.map((r) => r.id));
  usedDniHashes.clear();
  usedPhoneHashes.clear();
  createdParticipantIds.clear();
}

async function destroySandbox(shoppingId: string) {
  await prisma.redeemCode.deleteMany({ where: { shoppingId } });
  await prisma.inventoryMovement.deleteMany({ where: { shoppingId } });
  await prisma.event.deleteMany({ where: { shoppingId } });
  await prisma.collectionProgress.deleteMany({ where: { campaign: { shoppingId } } });
  await prisma.participation.deleteMany({ where: { shoppingId } });
  await prisma.participant.deleteMany({ where: { shoppingId } });
  await prisma.prize.deleteMany({ where: { shoppingId } });
  await prisma.card.deleteMany({ where: { shoppingId } });
  await prisma.location.deleteMany({ where: { shoppingId } });
  await prisma.campaign.deleteMany({ where: { shoppingId } });
  await prisma.shopping.deleteMany({ where: { id: shoppingId } });
}

async function fillRegistration(dialog: Locator, id: Identity) {
  await dialog.getByLabel('Nombre', { exact: true }).fill(id.firstName);
  await dialog.getByLabel('Apellido', { exact: true }).fill(id.lastName);
  await dialog.getByLabel('DNI', { exact: true }).fill(id.dni);
  await dialog.getByLabel('Celular', { exact: true }).fill(id.phone);
  await dialog.getByRole('checkbox').check();
}

test.beforeAll(async () => {
  const leftovers = await prisma.shopping.findMany({ where: { slug: { startsWith: SANDBOX_PREFIX } }, select: { id: true } });
  for (const s of leftovers) await destroySandbox(s.id);
  await prisma.adminUser.deleteMany({ where: { email: { endsWith: TEMP_USER_DOMAIN } } });
});

test.afterAll(async () => {
  await cleanupUsedIdentities();
  await prisma.$disconnect();
});

test.describe('Registro con DNI y celular, sin OTP — suite de verificación obligatoria', () => {
  // 1. Registro válido
  test('1. Registro válido: guarda nombre, DNI y celular normalizados, crea la cookie y no expone datos en eventos', async () => {
    const client = await newClient();
    const id = newIdentity();
    const dniWithDots = `${id.dni.slice(0, 2)}.${id.dni.slice(2, 5)}.${id.dni.slice(5)}`;
    const res = await client.post('/api/participants/register', {
      data: registration('centenario', id, { dni: dniWithDots, phone: `0${id.phone.slice(0, 3)} 15 ${id.phone.slice(3)}`, consentVersion: '2026-v2' }),
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ success: true, status: 'registered', phone: id.e164, firstName: id.firstName });
    expect(body.maskedPhone).toBe(`${id.e164.slice(0, 6)} •••• ${id.e164.slice(-4)}`);
    // El código de recuperación del flujo anterior ya no existe.
    expect(body.recoveryCode).toBeUndefined();
    expect(res.headers()['set-cookie']).toContain('navidad_player_session=');
    expect(res.headers()['cache-control']).toContain('no-store');

    const participant = await prisma.participant.findUniqueOrThrow({ where: { id: body.participantId } });
    expect(participant.campaignId).toBe(await campaignId(CAMPAIGN.centenario));
    expect(participant).toMatchObject({
      firstName: id.firstName,
      lastName: id.lastName,
      dni: id.dni,
      dniHash: sha256(id.dni),
      phone: id.e164,
      phoneNormalized: id.e164,
      phoneHash: sha256(id.e164),
      consentVersion: '2026-v2',
      recoveryCodeHash: null,
    });
    expect(participant.consentAt).not.toBeNull();
    expect(participant.adultConfirmedAt).not.toBeNull();

    // El evento de auditoría no guarda el DNI ni el celular completo.
    const event = await prisma.event.findFirstOrThrow({ where: { participantId: body.participantId, eventType: 'PARTICIPANT_REGISTERED' } });
    const metadata = JSON.stringify(event.metadata);
    expect(metadata).not.toContain(id.dni);
    expect(metadata).not.toContain(id.phone);
    expect(metadata).toContain(id.e164.slice(-4));

    // La sesión de la cookie ya figura registrada en la campaña.
    const pub = await (await client.get('/api/campaigns/centenario/public')).json();
    expect(pub.registered).toBe(true);
    expect(pub.firstName).toBe(id.firstName);
    expect(pub.participant.id).toBe(body.participantId);
  });

  // 2. Rechazos de datos inválidos
  test('2. Rechazo de datos inválidos con código 400 y código de error por campo', async () => {
    const cases: Array<{ name: string; data: (id: Identity) => Record<string, unknown>; code: string }> = [
      { name: 'celular vacío', data: (id) => registration('centenario', id, { phone: '' }), code: 'INVALID_PHONE' },
      { name: 'celular con letras', data: (id) => registration('centenario', id, { phone: 'abcd-efgh' }), code: 'INVALID_PHONE' },
      { name: 'celular sin código de área', data: (id) => registration('centenario', id, { phone: '412345' }), code: 'INVALID_PHONE' },
      { name: 'celular repetido', data: (id) => registration('centenario', id, { phone: '0000000000' }), code: 'INVALID_PHONE' },
      { name: 'sin aceptar bases', data: (id) => registration('centenario', id, { consent: false }), code: 'CONSENT_REQUIRED' },
      { name: 'sin confirmar mayoría de edad', data: (id) => registration('centenario', id, { adult: false }), code: 'ADULT_REQUIRED' },
      { name: 'nombre con números', data: (id) => registration('centenario', id, { firstName: 'Juan3' }), code: 'INVALID_NAME' },
      { name: 'nombre de una letra', data: (id) => registration('centenario', id, { firstName: 'J' }), code: 'INVALID_NAME' },
      { name: 'apellido vacío', data: (id) => registration('centenario', id, { lastName: '' }), code: 'INVALID_NAME' },
      { name: 'DNI corto', data: (id) => registration('centenario', id, { dni: '123' }), code: 'INVALID_DNI' },
      { name: 'DNI con letras', data: (id) => registration('centenario', id, { dni: '12a45678' }), code: 'INVALID_DNI' },
      { name: 'shopping inexistente', data: (id) => registration('no-existe', id), code: 'SHOPPING_NOT_FOUND' },
      { name: 'consentimiento con tipo inválido', data: (id) => registration('centenario', id, { consent: 'si' }), code: 'INVALID_PAYLOAD' },
    ];
    for (const c of cases) {
      const client = await newClient();
      const id = newIdentity();
      const res = await client.post('/api/participants/register', { data: c.data(id) });
      expect(res.status(), c.name).toBe(400);
      const body = await res.json();
      expect(body.code, c.name).toBe(c.code);
      expect(typeof body.error, c.name).toBe('string');
      expect(await prisma.participant.count({ where: { dniHash: sha256(id.dni) } }), c.name).toBe(0);
      await client.dispose();
    }
  });

  // 3. Normalización
  test('3. Normalización consistente: formatos con 0, 15, +54 y 9 producen el mismo E.164 canónico', () => {
    const variations = ['11 4123-4567', '011 4123-4567', '011 15 4123 4567', '+54 9 11 4123 4567', '+54 11 4123 4567', '5491141234567', '+54 011 15 4123 4567'];
    for (const v of variations) {
      const res = normalizePhone(v);
      expect(res.valid, v).toBe(true);
      expect(res.e164, v).toBe('+5491141234567');
    }
    // Corrientes (Centenario Shopping), el formato que pide el formulario (sin 0 ni 15) y variantes.
    for (const v of ['0379 15 412 3456', '379 412 3456', '3794123456', '+54 9 379 412-3456']) {
      const res = normalizePhone(v);
      expect(res.valid, v).toBe(true);
      expect(res.e164, v).toBe('+5493794123456');
    }
  });

  // 4. Concurrencia
  test('4. Concurrencia: dos registros simultáneos de la misma persona dejan un único participante', async () => {
    const cid = await campaignId(CAMPAIGN.centenario);

    // A. Mismo DNI y celular desde dos dispositivos a la vez: uno registra y el otro recupera la misma fila.
    const id = newIdentity();
    const [r1, r2] = await Promise.all([register(await newClient(), 'centenario', id), register(await newClient(), 'centenario', id)]);
    expect([r1.status(), r2.status()]).toEqual([200, 200]);
    const [b1, b2] = [await r1.json(), await r2.json()];
    expect([b1.status, b2.status].sort()).toEqual(['recovered', 'registered']);
    expect(b1.participantId).toBe(b2.participantId);
    expect(await prisma.participant.count({ where: { campaignId: cid, dniHash: sha256(id.dni) } })).toBe(1);

    // B. Mismo DNI con dos celulares distintos a la vez: uno entra y el otro queda rechazado (un DNI = una persona).
    const dni = newDni();
    const a = { ...newIdentity(), dni };
    const b = { ...newIdentity(), dni };
    const [ra, rb] = await Promise.all([register(await newClient(), 'centenario', a), register(await newClient(), 'centenario', b)]);
    expect([ra.status(), rb.status()].sort()).toEqual([200, 409]);
    const rejected = ra.status() === 409 ? await ra.json() : await rb.json();
    expect(rejected.code).toBe('DNI_IN_USE');
    expect(await prisma.participant.count({ where: { campaignId: cid, dniHash: sha256(dni) } })).toBe(1);
  });

  // 5. Aislamiento por shopping
  test('5. La misma persona en Centenario y UniPlaza: un registro independiente por campaña', async () => {
    const id = newIdentity();
    const rCen = await register(await newClient(), 'centenario', id);
    const rUni = await register(await newClient(), 'uniplaza', id);
    expect(rCen.status()).toBe(200);
    expect(rUni.status()).toBe(200);
    const [bCen, bUni] = [await rCen.json(), await rUni.json()];
    expect(bCen.status).toBe('registered');
    expect(bUni.status).toBe('registered');
    expect(bCen.participantId).not.toBe(bUni.participantId);
    const rows = await prisma.participant.findMany({ where: { dniHash: sha256(id.dni) }, select: { campaign: { select: { slug: true } } } });
    expect(rows.map((r) => r.campaign.slug).sort()).toEqual([CAMPAIGN.centenario, CAMPAIGN.uniplaza]);
  });

  // 6. Reingreso desde la misma sesión
  test('6. Reingreso desde la misma sesión: devuelve already_registered sin duplicar', async () => {
    const client = await newClient(`session-reenter-${randomUUID()}`);
    const id = newIdentity();
    const b1 = await (await register(client, 'centenario', id)).json();
    expect(b1.status).toBe('registered');
    const r2 = await register(client, 'centenario', id);
    expect(r2.status()).toBe(200);
    const b2 = await r2.json();
    expect(b2.status).toBe('already_registered');
    expect(b2.participantId).toBe(b1.participantId);
    expect(await prisma.participant.count({ where: { dniHash: sha256(id.dni) } })).toBe(1);
  });

  // 7. Una sesión ajena no ve nada del participante
  test('7. Una sesión ajena no puede ver ni usar los toques o cupones de otro participante', async () => {
    const owner = await newClient(`owner-${randomUUID()}`);
    const id = newIdentity();
    expect((await register(owner, 'centenario', id)).status()).toBe(200);
    const card = CENTENARIO_CARDS[4];
    const played = await play(owner, 'centenario', card);
    expect(played.status()).toBe(200);
    const playBody = await played.json();
    const ownerCoupons = (await (await owner.get('/api/coupons?shoppingSlug=centenario')).json()).coupons;
    expect(ownerCoupons).toHaveLength(playBody.status === 'won' ? 1 : 0);

    const attacker = await newClient(`attacker-${randomUUID()}`);
    const pub = await (await attacker.get('/api/campaigns/centenario/public')).json();
    expect(pub.registered).toBe(false);
    expect(pub.participant).toBeNull();
    expect(pub.collectionProgress).toEqual({ count: 0, cardIds: [] });
    expect((await (await attacker.get('/api/coupons?shoppingSlug=centenario')).json()).coupons).toEqual([]);

    // Tampoco puede jugar "como" el dueño: sin registro propio, el toque se rechaza.
    const attempt = await play(attacker, 'centenario', card);
    expect(attempt.status()).toBe(403);
    expect((await attempt.json()).code).toBe('REGISTRATION_REQUIRED');
  });

  // 8 y 9. Apropiación de identidad y recuperación (reemplaza al antiguo código de recuperación).
  test('8 y 9. DNI o celular de otra persona: 409; "Ya me registré" con el mismo DNI y celular recupera la cuenta', async () => {
    const dev1 = await newClient(`device-one-${randomUUID()}`);
    const id = newIdentity();
    const reg = await (await register(dev1, 'centenario', id)).json();
    expect(reg.status).toBe('registered');

    const dev2 = await newClient(`device-two-${randomUUID()}`);
    // A. Mismo DNI con otro celular -> 409 DNI_IN_USE.
    const otherPhone = await register(dev2, 'centenario', { ...id, phone: newPhone() });
    expect(otherPhone.status()).toBe(409);
    expect((await otherPhone.json()).code).toBe('DNI_IN_USE');
    // B. Mismo celular con otro DNI -> 409 PHONE_IN_USE.
    const otherDni = await register(dev2, 'centenario', { ...id, dni: newDni() });
    expect(otherDni.status()).toBe(409);
    expect((await otherDni.json()).code).toBe('PHONE_IN_USE');
    // C. "Ya me registré" con datos que no existen -> 404 NOT_REGISTERED.
    const unknown = await recover(dev2, 'centenario', newDni(), newPhone());
    expect(unknown.status()).toBe(404);
    expect((await unknown.json()).code).toBe('NOT_REGISTERED');
    // D. "Ya me registré" con el DNI correcto y otro celular -> sigue rechazado.
    const halfRight = await recover(dev2, 'centenario', id.dni, newPhone());
    expect(halfRight.status()).toBe(409);
    expect(await prisma.participant.count({ where: { dniHash: sha256(id.dni) } })).toBe(1);

    // E. "Ya me registré" con el mismo DNI y celular -> recupera la misma persona, sin pisar el nombre.
    const ok = await recover(dev2, 'centenario', id.dni, id.phone);
    expect(ok.status()).toBe(200);
    const okBody = await ok.json();
    expect(okBody.status).toBe('recovered');
    expect(okBody.participantId).toBe(reg.participantId);
    expect(okBody.firstName).toBe(id.firstName);
    const pub2 = await (await dev2.get('/api/campaigns/centenario/public')).json();
    expect(pub2.registered).toBe(true);
    expect(pub2.participant.id).toBe(reg.participantId);
    // La sesión vieja deja de estar asociada (la cuenta queda en un solo dispositivo a la vez).
    const pub1 = await (await dev1.get('/api/campaigns/centenario/public')).json();
    expect(pub1.registered).toBe(false);
    const recoveredEvent = await prisma.event.count({ where: { participantId: reg.participantId, eventType: 'PARTICIPANT_RECOVERED' } });
    expect(recoveredEvent).toBe(1);
  });

  // 10 y 11. Reglas del juego
  test('10 y 11. Reglas: registro obligatorio, un toque por esfera y por persona, sin campos manipulados', async () => {
    const client = await newClient(`player-rules-${randomUUID()}`);
    const card = CENTENARIO_CARDS[6];

    const unregistered = await play(client, 'centenario', card);
    expect(unregistered.status()).toBe(403);
    expect((await unregistered.json()).code).toBe('REGISTRATION_REQUIRED');

    const id = newIdentity();
    expect((await register(client, 'centenario', id)).status()).toBe(200);
    const r1 = await play(client, 'centenario', card);
    expect(r1.status()).toBe(200);
    const b1 = await r1.json();
    expect(b1.alreadyParticipated).toBe(false);
    expect(['won', 'no_prize']).toContain(b1.status);

    const r2 = await play(client, 'centenario', card);
    expect(r2.status()).toBe(200);
    const b2 = await r2.json();
    expect(b2.alreadyParticipated).toBe(true);
    expect(b2.duplicateRejected).toBe(true);
    expect(b2.redeemCode).toBe(b1.redeemCode);

    // El cliente no puede elegir premio, campaña ni identidad.
    for (const extra of [{ prizeId: 'cualquiera' }, { forceWin: true }, { participantId: 'otro' }, { foo: 'bar' }]) {
      const tampered = await client.post('/api/participations', { data: { shoppingSlug: 'centenario', cardId: CENTENARIO_CARDS[7], ...extra } });
      expect(tampered.status(), JSON.stringify(extra)).toBe(400);
      expect((await tampered.json()).code).toBe('CLIENT_TAMPERING_DETECTED');
    }
    const unknownCard = await play(client, 'centenario', 'no-existe');
    expect(unknownCard.status()).toBe(404);
    expect((await unknownCard.json()).code).toBe('CARD_NOT_FOUND');

    const participant = await prisma.participant.findFirstOrThrow({ where: { dniHash: sha256(id.dni) } });
    expect(await prisma.participation.count({ where: { participantId: participant.id } })).toBe(1);
  });

  // 12. RBAC
  test('12. Controles de acceso: anónimos, comercios y otros shoppings no ven los datos de participantes', async () => {
    const password = `Pw-${randomUUID()}`;
    const passwordHash = await bcrypt.hash(password, 10);
    const centenario = await prisma.shopping.findUniqueOrThrow({ where: { slug: 'centenario' } });
    const merchant = await prisma.merchant.findFirstOrThrow({ where: { shoppingId: centenario.id, active: true }, orderBy: { slug: 'asc' } });
    const operatorEmail = `operador-${randomUUID().slice(0, 8)}${TEMP_USER_DOMAIN}`;
    const merchantEmail = `local-${randomUUID().slice(0, 8)}${TEMP_USER_DOMAIN}`;
    const operator = await prisma.adminUser.create({
      data: { email: operatorEmail, name: 'Operador temporal de pruebas', passwordHash, role: 'SHOPPING_OPERATOR', shoppingScopes: { create: { shoppingId: centenario.id } } },
    });
    const merchantUser = await prisma.adminUser.create({
      data: { email: merchantEmail, name: 'Local temporal de pruebas', passwordHash, role: 'MERCHANT_VALIDATOR', merchantScopes: { create: { merchantId: merchant.id } } },
    });
    try {
      const anon = await newClient();
      expect((await anon.get('/api/admin/participants?shoppingSlug=centenario')).status()).toBe(401);

      // Un participante propio para verificar cómo se muestra el celular.
      const id = newIdentity();
      const reg = await (await register(await newClient(), 'centenario', id)).json();

      const merchantApi = await newClient();
      expect((await merchantApi.post('/api/auth/login', { data: { email: merchantEmail, password } })).status()).toBe(200);
      const session = await merchantApi.get('/api/merchant/session');
      expect(session.status()).toBe(200);
      expect((await session.json()).merchant.shopping.slug).toBe('centenario');
      expect((await merchantApi.get('/api/admin/participants?shoppingSlug=centenario')).status()).toBe(403);

      const operatorApi = await newClient();
      expect((await operatorApi.post('/api/auth/login', { data: { email: operatorEmail, password } })).status()).toBe(200);
      expect((await operatorApi.get('/api/admin/participants?shoppingSlug=uniplaza')).status()).toBe(403);
      const list = await operatorApi.get(`/api/admin/participants?shoppingSlug=centenario&campaignId=${await campaignId(CAMPAIGN.centenario)}&limit=100`);
      expect(list.status()).toBe(200);
      const raw = await list.text();
      // El operador del shopping ve el celular enmascarado y nunca el DNI.
      expect(raw).not.toContain(id.e164);
      expect(raw).not.toContain(id.dni);
      const row = JSON.parse(raw).participants.find((p: { id: string }) => p.id === `P-${reg.participantId.slice(0, 8).toUpperCase()}`);
      expect(row).toBeTruthy();
      expect(row.phone).toBe(`${id.e164.slice(0, 6)} •••• ${id.e164.slice(-4)}`);
      expect(row.registered).toBe(true);
    } finally {
      await prisma.adminUser.deleteMany({ where: { id: { in: [operator.id, merchantUser.id] } } });
    }
  });

  // 13. Carteles permanentes: URLs de esfera (QR/NFC) y entrada /nfc/<shopping>/<ubicación>.
  test('13. Carteles QR/NFC: las URLs de esfera responden y los carteles permanentes redirigen', async ({ page }) => {
    const client = await pwRequest.newContext({ baseURL, maxRedirects: 0 });
    const card = CENTENARIO_CARDS[0];
    for (const url of [`/centenario/${card}`, `/centenario/${card.toUpperCase()}`, `/centenario/participar/${card}`, `/participar/${card}`, `/centenario/${card}?c=nfc`]) {
      expect((await client.get(url)).status(), url).toBe(200);
    }
    const pub = await client.get(`/api/campaigns/centenario/public?cardId=${card}&c=qr`);
    expect(pub.status()).toBe(200);
    expect((await pub.json()).campaign.name).toBeTruthy();
    expect((await client.get('/api/campaigns/centenario/public?cardId=zzzzz')).status()).toBe(404);
    expect((await client.get(`/api/campaigns/uniplaza/public?cardId=${card}`)).status()).toBe(404);
    const bad = await client.get('/api/campaigns/centenario/public?cardId=bad%21id');
    expect(bad.status()).toBe(400);
    expect((await bad.json()).code).toBe('INVALID_CARD_ID');

    // /participar/<id> sin shopping encuentra la esfera en su shopping; un código inexistente avisa.
    await page.goto(`/participar/${card}`);
    await expect(page.getByText('Esfera de la Paz')).toBeVisible();
    await expect(page.getByRole('link', { name: /Centenario Shopping, ir al inicio/ })).toHaveAttribute('href', '/centenario');
    await page.goto('/centenario/zzzzz');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/No encontramos\s+esta esfera/);

    // La base QA no tiene ubicaciones: se usa un shopping sandbox con un cartel permanente vinculado a una esfera.
    const slug = `${SANDBOX_PREFIX}${randomUUID().slice(0, 8)}`;
    const shopping = await prisma.shopping.create({ data: { slug, name: `Sandbox ${slug}` } });
    try {
      const campaign = await prisma.campaign.create({
        data: { slug: `${slug}-toque`, shoppingId: shopping.id, name: 'Sandbox NFC', status: 'ACTIVE', startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 86_400_000), settings: { requireRegistration: true } },
      });
      const location = await prisma.location.create({ data: { shoppingId: shopping.id, campaignId: campaign.id, slug: 'pasillo-central', name: 'Pasillo central' } });
      await prisma.card.create({ data: { publicId: `${slug}-c01`, shoppingId: shopping.id, campaignId: campaign.id, locationId: location.id } });
      const res = await client.get(`/nfc/${slug}/pasillo-central`);
      expect(res.status()).toBe(307);
      const target = new URL(res.headers().location);
      expect(target.pathname).toBe(`/${slug}`);
      expect(target.searchParams.get('card')).toBe(`${slug}-c01`);
      expect(target.searchParams.get('campaign')).toBe(campaign.slug);
      // El slug de la ubicación también sirve como código de la esfera (y exige registro igual que el resto).
      const viaLocation = await play(client, slug, 'pasillo-central');
      expect(viaLocation.status()).toBe(403);
      expect((await viaLocation.json()).code).toBe('REGISTRATION_REQUIRED');
      // Un cartel desactivado deja de responder.
      await prisma.location.update({ where: { id: location.id }, data: { active: false } });
      expect((await client.get(`/nfc/${slug}/pasillo-central`)).status()).toBe(404);
    } finally {
      await destroySandbox(shopping.id);
    }
  });

  // 14. Pantalla de registro en distintos tamaños
  test('14. Usabilidad y responsividad del registro (390, 430, 768, 1440) y errores visibles por campo', async ({ browser }) => {
    test.setTimeout(120_000);
    const viewports = [
      { width: 390, height: 844, name: 'iPhone 14' },
      { width: 430, height: 932, name: 'iPhone 15 Pro Max' },
      { width: 768, height: 1024, name: 'iPad Mini' },
      { width: 1440, height: 900, name: 'Desktop HD' },
    ];
    for (const vp of viewports) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      try {
        await page.goto(`/centenario/${CENTENARIO_CARDS[0]}`);
        await page.getByRole('button', { name: 'Hacer mi toque' }).click();
        const dialog = page.getByRole('dialog', { name: 'Completá tus datos' });
        await expect(dialog, vp.name).toBeVisible();
        await expect(dialog.getByText('Es una sola vez.')).toBeVisible();
        for (const label of ['Nombre', 'Apellido', 'DNI', 'Celular']) {
          await expect(dialog.getByLabel(label, { exact: true }), `${vp.name}: ${label}`).toBeVisible();
        }
        await expect(dialog.getByRole('checkbox')).toBeVisible();
        await expect(dialog.getByRole('button', { name: 'Guardar' })).toBeVisible();

        // Enviar vacío marca cada campo sin llamar al servidor.
        let calledServer = false;
        page.on('request', (r) => { if (r.url().includes('/api/participants/register')) calledServer = true; });
        await dialog.getByRole('button', { name: 'Guardar' }).click();
        for (const message of ['Ingresá tu nombre.', 'Ingresá tu apellido.', 'Ingresá tu DNI.', 'Ingresá tu celular.', 'Marcá la casilla para poder participar.']) {
          await expect(dialog.getByText(message), `${vp.name}: ${message}`).toBeVisible();
        }
        await expect(dialog.getByLabel('Nombre', { exact: true })).toBeFocused();
        expect(calledServer).toBe(false);

        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
        expect(scrollWidth, vp.name).toBeLessThanOrEqual(clientWidth + 2);
        const box = await dialog.boundingBox();
        expect(box && box.x >= 0 && box.x + box.width <= vp.width + 1, `${vp.name}: el diálogo entra en pantalla`).toBe(true);

        // Escape cierra el diálogo.
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      } finally {
        await ctx.close();
      }
    }

    // Errores del servidor mostrados en el formulario (sin hacer ningún toque).
    const existing = newIdentity();
    expect((await register(await newClient(), 'centenario', existing)).status()).toBe(200);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    try {
      await page.route('**/api/participations', (route) => route.abort());
      await page.goto(`/centenario/${CENTENARIO_CARDS[0]}`);
      await page.getByRole('button', { name: 'Hacer mi toque' }).click();
      const dialog = page.getByRole('dialog', { name: 'Completá tus datos' });
      // Mismo DNI con otro celular.
      await fillRegistration(dialog, { ...existing, phone: newPhone() });
      await dialog.getByRole('button', { name: 'Guardar' }).click();
      await expect(dialog.getByText('Ese DNI ya está registrado con otro celular. Ingresá el mismo celular que usaste la primera vez.')).toBeVisible();
      await expect(dialog.getByLabel('DNI', { exact: true })).toHaveAttribute('aria-invalid', 'true');
      // "Ya me registré" con datos que no existen.
      await dialog.getByRole('button', { name: 'Ya me registré' }).click();
      const recoverDialog = page.getByRole('dialog', { name: 'Recuperá tus toques' });
      await recoverDialog.getByLabel('DNI', { exact: true }).fill(newDni());
      await recoverDialog.getByLabel('Celular', { exact: true }).fill(newPhone());
      await recoverDialog.getByRole('button', { name: 'Recuperar mis toques' }).click();
      await expect(recoverDialog.getByTestId('registration-error-msg')).toContainText('No encontramos un registro con ese DNI y ese celular.');
    } finally {
      await ctx.close();
    }
  });

  // 15. Datos previos conservados. (Antes: "participantes sin teléfono tras la migración". La base QA del Toque Navideño
  // arranca vacía, así que se crean filas previas propias y se verifica que el registro las completa en lugar de duplicarlas.)
  test('15. Participantes existentes no pierden información: el registro completa filas previas sin duplicarlas', async () => {
    const cid = await campaignId(CAMPAIGN.centenario);
    const centenario = await prisma.shopping.findUniqueOrThrow({ where: { slug: 'centenario' } });

    // A. Fila anónima de la misma sesión (anterior al registro) -> se completa la misma fila.
    const token = `legacy-anon-${randomUUID()}`;
    const anon = await prisma.participant.create({ data: { sessionHash: sha256(token), campaignId: cid, shoppingId: centenario.id } });
    createdParticipantIds.add(anon.id);
    const id = newIdentity();
    const res = await register(await newClient(token), 'centenario', id);
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('registered');
    expect(body.participantId).toBe(anon.id);
    const completed = await prisma.participant.findUniqueOrThrow({ where: { id: anon.id } });
    expect(completed.createdAt.getTime()).toBe(anon.createdAt.getTime());
    expect(completed.dniHash).toBe(sha256(id.dni));

    // B. Registro viejo con celular y sin DNI, desde otro dispositivo -> se reconoce por el celular y se completa el DNI.
    const legacyPhone = newPhone();
    const legacyE164 = `+549${legacyPhone}`;
    const legacy = await prisma.participant.create({
      data: {
        sessionHash: sha256(`legacy-phone-${randomUUID()}`),
        campaignId: cid,
        shoppingId: centenario.id,
        phone: legacyE164,
        phoneNormalized: legacyE164,
        phoneHash: sha256(legacyE164),
        firstName: 'Legado',
        consentAt: new Date(Date.now() - 86_400_000),
        consentVersion: '2025-v1',
      },
    });
    createdParticipantIds.add(legacy.id);
    const legacyId = { ...newIdentity(), phone: legacyPhone, e164: legacyE164 };
    const res2 = await register(await newClient(), 'centenario', legacyId);
    expect(res2.status()).toBe(200);
    const body2 = await res2.json();
    expect(body2.status).toBe('recovered');
    expect(body2.participantId).toBe(legacy.id);
    const merged = await prisma.participant.findUniqueOrThrow({ where: { id: legacy.id } });
    expect(merged.dniHash).toBe(sha256(legacyId.dni));
    expect(merged.consentVersion).toBe('2025-v1');
    expect(merged.consentAt?.getTime()).toBe(legacy.consentAt?.getTime());
    expect(await prisma.participant.count({ where: { campaignId: cid, phoneHash: sha256(legacyE164) } })).toBe(1);
  });
});
