import { expect, request as pwRequest, test, type APIRequestContext, type Page } from '@playwright/test';
import { randomInt, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { TOQUE_IDS } from '../src/lib/toques';

// Auditoría master de la campaña "Toque Navideño" (toque-navideno-2026-<shopping>, 10 esferas por shopping).
// Corre contra el servidor compartido en modo QA. Cada caso usa personas nuevas (DNI y celular aleatorios) y no
// modifica campañas, premios ni stock salvo por los toques que hace. Como la campaña usa autoPaceStock, el cupo
// del día de cada premio puede agotarse con el uso de la base compartida: los casos aceptan "ganó" o "sin premio"
// en las campañas reales y dejan las reglas de stock y topes a `preproduction-audit.spec.ts`, que usa una campaña aislada.

const baseURL = 'http://127.0.0.1:3000';
const SHOPPINGS = ['centenario', 'uniplaza', 'sarmiento'] as const;
type ShoppingSlug = (typeof SHOPPINGS)[number];
const NAV_SECTIONS = [
  { label: 'Inicio', hash: 'inicio', heading: '#home-title' },
  { label: 'Esferas', hash: 'esferas', heading: '#spheres-title' },
  { label: 'Premios', hash: 'premios', heading: '#prizes-title' },
  { label: 'Mis premios', hash: 'mis-premios', heading: '#mine-title' },
];

const prisma = new PrismaClient({ datasourceUrl: process.env.QA_DATABASE_URL });
test.afterAll(async () => {
  await prisma.$disconnect();
});

function randomPerson() {
  // DNI de 8 dígitos y celular de Corrientes (379) con 7 dígitos aleatorios: evita choques en la base compartida.
  const dni = String(randomInt(90_000_000, 99_999_999));
  const phone = `3794${String(randomInt(100_000, 999_999))}`;
  return { firstName: 'Lucía', lastName: 'Auditoría', dni, phone };
}

async function registerPlayer(ctx: APIRequestContext, shoppingSlug: ShoppingSlug, person = randomPerson()) {
  const res = await ctx.post('/api/participants/register', {
    data: { shoppingSlug, ...person, consent: true, adult: true },
  });
  expect(res.status(), await res.text()).toBe(200);
  const body = await res.json();
  expect(body.success).toBe(true);
  expect(body.status).toBe('registered');
  return { ...person, participantId: body.participantId as string };
}

function play(ctx: APIRequestContext, shoppingSlug: string, cardId: string, idempotencyKey: string = randomUUID()) {
  return ctx.post('/api/participations', { data: { shoppingSlug, cardId, idempotencyKey } });
}

test.describe('Auditoría Master — Navegación inferior, responsive y reglas del Toque Navideño', () => {
  test('Caso 13 — Navegación inferior fija con 4 secciones sin tapar el contenido (los 3 shoppings)', async ({ page }) => {
    test.setTimeout(150_000);
    const viewports = [
      { width: 390, height: 844 },
      { width: 430, height: 932 },
    ];

    for (const shopping of SHOPPINGS) {
      for (const vp of viewports) {
        await page.setViewportSize(vp);
        await page.goto(`/${shopping}`, { waitUntil: 'networkidle' });

        const nav = page.getByRole('navigation', { name: 'Secciones de la campaña' });
        await expect(nav).toBeVisible();
        // Exactamente las 4 secciones actuales (la versión de 5 con Jugar/Descubrir/Mi progreso ya no existe).
        await expect(nav.getByRole('button')).toHaveText(NAV_SECTIONS.map((s) => s.label));

        const navStyle = await nav.evaluate((el) => {
          const rect = el.getBoundingClientRect();
          return { position: window.getComputedStyle(el).position, bottomGap: Math.abs(window.innerHeight - rect.bottom) };
        });
        expect(navStyle.position).toBe('fixed');
        expect(navStyle.bottomGap).toBeLessThanOrEqual(2);

        for (const section of NAV_SECTIONS) {
          const btn = nav.getByRole('button', { name: section.label, exact: true });
          await expect(btn).toBeVisible();
          const box = await btn.boundingBox();
          expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
          expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);

          await btn.click();
          await expect(btn).toHaveAttribute('aria-current', 'page');
          await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
          await expect(page.locator(section.heading)).toBeVisible();
          await expect(page).toHaveURL(new RegExp(`#${section.hash}$`));

          // Al fondo de la página, el último elemento de la sección queda por encima de la barra fija.
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          await page.waitForTimeout(120);
          const clearance = await page.evaluate(() => {
            const navEl = document.querySelector('nav[aria-label="Secciones de la campaña"]');
            const screen = navEl?.previousElementSibling?.previousElementSibling; // contenido · separador · barra
            const last = screen?.lastElementChild;
            if (!navEl || !last) return Number.NEGATIVE_INFINITY;
            return navEl.getBoundingClientRect().top - last.getBoundingClientRect().bottom;
          });
          expect(clearance, `${shopping} (${vp.width}x${vp.height}) sección ${section.label}: contenido tapado por la barra inferior`).toBeGreaterThanOrEqual(-2);
        }

        // Los nombres viejos en el hash siguen abriendo la sección equivalente (enlaces impresos o guardados).
        await page.goto(`/${shopping}#progreso`, { waitUntil: 'networkidle' });
        await expect(nav.getByRole('button', { name: 'Mis premios', exact: true })).toHaveAttribute('aria-current', 'page');
      }
    }
  });

  test('Caso 14 — Responsive en 390×844, 430×932, 768×1024 y 1440×900 sin desbordes horizontales', async ({ page }) => {
    test.setTimeout(180_000);
    const viewports = [
      { width: 390, height: 844 },
      { width: 430, height: 932 },
      { width: 768, height: 1024 },
      { width: 1440, height: 900 },
    ];
    const routes = ['/centenario', '/uniplaza', '/sarmiento', `/centenario/${TOQUE_IDS.centenario[0]}`, '/merchant', '/admin'];
    for (const route of routes) {
      for (const vp of viewports) {
        await page.setViewportSize(vp);
        await page.goto(route, { waitUntil: 'networkidle' });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `${route} desborda ${overflow}px en ${vp.width}×${vp.height}`).toBeLessThanOrEqual(0);
      }
    }
  });

  test('Casos 1 a 12 — Registro obligatorio, un toque por esfera, idempotencia, concurrencia, separación de shoppings y antifraude', async () => {
    test.setTimeout(90_000);
    const shopping: ShoppingSlug = 'centenario';
    const [cardA, cardB, cardC, cardD] = TOQUE_IDS.centenario;
    const player = await pwRequest.newContext({ baseURL });
    const other = await pwRequest.newContext({ baseURL });

    try {
      // La campaña pública es la del Toque Navideño con 10 esferas y sin recompensa por completar.
      const publicBefore = await player.get(`/api/campaigns/${shopping}/public`);
      expect(publicBefore.status()).toBe(200);
      const publicBeforeBody = await publicBefore.json();
      expect(publicBeforeBody.cardCount).toBe(10);
      expect(publicBeforeBody.campaign.settings.collectionTarget).toBe(10);
      expect(publicBeforeBody.campaign.settings.completionRewardEnabled).toBe(false);
      expect(publicBeforeBody.registered).toBe(false);

      // Caso 8 — Manipulación del cliente: campos extra (prizeId, status, forceWin…) se rechazan antes de jugar.
      const tampered = await player.post('/api/participations', {
        data: { shoppingSlug: shopping, cardId: cardA, idempotencyKey: randomUUID(), prizeId: 'forced-prize-id', status: 'won' },
      });
      expect(tampered.status()).toBe(400);
      expect((await tampered.json()).code).toBe('CLIENT_TAMPERING_DETECTED');
      const unknownField = await player.post('/api/participations', {
        data: { shoppingSlug: shopping, cardId: cardA, extra: 1 },
      });
      expect(unknownField.status()).toBe(400);
      expect((await unknownField.json()).code).toBe('CLIENT_TAMPERING_DETECTED');

      // Caso 0 — Sin registro no se juega, y el intento no deja jugada ni participante anónimo.
      const unregistered = await play(player, shopping, cardA);
      expect(unregistered.status()).toBe(403);
      expect((await unregistered.json()).code).toBe('REGISTRATION_REQUIRED');

      // Validaciones del registro: nombre solo letras y aceptación de bases obligatoria.
      const badName = await player.post('/api/participants/register', {
        data: { shoppingSlug: shopping, ...randomPerson(), firstName: 'Lucía 2', consent: true, adult: true },
      });
      expect(badName.status()).toBe(400);
      expect((await badName.json()).code).toBe('INVALID_NAME');
      const noConsent = await player.post('/api/participants/register', {
        data: { shoppingSlug: shopping, ...randomPerson(), consent: false, adult: true },
      });
      expect(noConsent.status()).toBe(400);
      expect((await noConsent.json()).code).toBe('CONSENT_REQUIRED');

      const person = await registerPlayer(player, shopping);
      const participantBefore = await prisma.participation.count({ where: { participantId: person.participantId } });
      expect(participantBefore).toBe(0);

      // Caso 11 — Separación de shoppings: una esfera de Centenario no existe en UniPlaza.
      const crossTenant = await play(player, 'uniplaza', cardA);
      expect(crossTenant.status()).toBe(404);
      expect((await crossTenant.json()).code).toBe('CARD_NOT_FOUND');

      // Caso 1 — Primer toque en la esfera A.
      const keyA = randomUUID();
      const scan1 = await play(player, shopping, cardA, keyA);
      expect(scan1.status()).toBe(200);
      const scan1Body = await scan1.json();
      expect(['won', 'no_prize']).toContain(scan1Body.status);
      expect(scan1Body.alreadyParticipated).toBe(false);
      expect(scan1Body.raffleEntryAdded).toBe(true);
      expect(scan1Body.collectionProgress.count).toBe(1);
      expect(scan1Body.instantPrizeLimitReached).toBe(false); // maxPrizesPerPerson 0: sin tope por persona
      if (scan1Body.status === 'won') {
        expect(scan1Body.prize?.name).toBeTruthy();
        expect(scan1Body.redeemCode).toBeTruthy();
        expect(String(scan1Body.redeemQr)).toMatch(/^data:image\//);
      }

      // Caso 10 — Reintento con la misma idempotencyKey (corte de red): misma respuesta, sin duplicar jugada.
      const retrySameKey = await play(player, shopping, cardA, keyA);
      expect(retrySameKey.status()).toBe(200);
      const retryBody = await retrySameKey.json();
      expect(retryBody.alreadyParticipated).toBe(true);
      expect(retryBody.idempotentReplay).toBe(true);
      expect(retryBody.status).toBe(scan1Body.status);
      expect(retryBody.redeemCode).toBe(scan1Body.redeemCode);
      expect(retryBody.collectionProgress.count).toBe(1);

      // Caso 2 — Misma esfera con otra clave: ya jugada, devuelve el mismo resultado y no suma nada.
      const repeatSameCard = await play(player, shopping, cardA);
      expect(repeatSameCard.status()).toBe(200);
      const repeatBody = await repeatSameCard.json();
      expect(repeatBody.alreadyParticipated).toBe(true);
      expect(repeatBody.duplicateRejected).toBe(true);
      expect(repeatBody.raffleEntryAdded).toBe(false);
      expect(repeatBody.status).toBe(scan1Body.status);
      expect(repeatBody.prize?.id).toBe(scan1Body.prize?.id);
      expect(repeatBody.redeemCode).toBe(scan1Body.redeemCode);
      expect(repeatBody.collectionProgress.count).toBe(1);

      // Caso 5 — Tres pedidos simultáneos a la misma esfera B: un solo toque real, los otros ven el mismo resultado.
      const simSame = await Promise.all([play(player, shopping, cardB), play(player, shopping, cardB), play(player, shopping, cardB)]);
      for (const res of simSame) expect(res.status()).toBe(200);
      const simSameBodies = await Promise.all(simSame.map((res) => res.json()));
      expect(simSameBodies.filter((b) => b.alreadyParticipated === false)).toHaveLength(1);
      const freshB = simSameBodies.find((b) => b.alreadyParticipated === false);
      for (const b of simSameBodies) {
        expect(b.status).toBe(freshB.status);
        expect(b.prize?.id).toBe(freshB.prize?.id);
        expect(b.collectionProgress.count).toBe(2);
      }

      // Caso 6 — Dos esferas distintas (C y D) a la vez: las dos cuentan, sin interbloqueos ni errores.
      const [simC, simD] = await Promise.all([play(player, shopping, cardC), play(player, shopping, cardD)]);
      expect(simC.status()).toBe(200);
      expect(simD.status()).toBe(200);
      const [bodyC, bodyD] = await Promise.all([simC.json(), simD.json()]);
      expect(bodyC.alreadyParticipated).toBe(false);
      expect(bodyD.alreadyParticipated).toBe(false);
      expect(Math.max(bodyC.collectionProgress.count, bodyD.collectionProgress.count)).toBe(4);

      // Caso 3/4 — Se puede ganar en cada esfera (sin tope por persona): nunca aparece el límite de premio instantáneo.
      for (const b of [scan1Body, freshB, bodyC, bodyD]) expect(b.instantPrizeLimitReached).toBe(false);

      // Integridad en la base: 4 jugadas, 4 participaciones de sorteo, 1 cupón por cada premio ganado.
      const wins = [scan1Body, freshB, bodyC, bodyD].filter((b) => b.status === 'won');
      const participations = await prisma.participation.findMany({ where: { participantId: person.participantId } });
      expect(participations).toHaveLength(4);
      expect(new Set(participations.map((p) => p.cardId)).size).toBe(4);
      expect(participations.filter((p) => p.status === 'WON')).toHaveLength(wins.length);
      const raffleEntries = await prisma.event.count({ where: { participantId: person.participantId, eventType: 'RAFFLE_ENTRY_REGISTERED' } });
      expect(raffleEntries).toBe(4);
      const redeemCodes = await prisma.redeemCode.count({ where: { participation: { participantId: person.participantId } } });
      expect(redeemCodes).toBe(wins.length);

      // Persistencia: la campaña pública reconoce a la persona y su avance; "Mis premios" lista sus cupones.
      const publicAfter = await (await player.get(`/api/campaigns/${shopping}/public`)).json();
      expect(publicAfter.registered).toBe(true);
      expect(publicAfter.firstName).toBe(person.firstName);
      expect(publicAfter.collectionProgress.count).toBe(4);
      expect([...publicAfter.collectionProgress.cardIds].sort()).toEqual([cardA, cardB, cardC, cardD].sort());
      expect(publicAfter.completionReward.unlocked).toBe(false);
      expect(publicAfter.bonusRaffleEntriesCount).toBe(0);
      const coupons = (await (await player.get(`/api/coupons?shoppingSlug=${shopping}`)).json()).coupons as Array<{ code?: string; state: string }>;
      expect(coupons).toHaveLength(wins.length);
      expect(coupons.map((c) => c.code).sort()).toEqual(wins.map((w) => w.redeemCode).sort());
      for (const coupon of coupons) expect(coupon.state).toBe('available');

      // Caso 12 — Un toque por esfera y por persona, no por esfera global: otra persona juega la esfera A normalmente.
      await registerPlayer(other, shopping);
      const otherScan = await play(other, shopping, cardA);
      expect(otherScan.status()).toBe(200);
      const otherBody = await otherScan.json();
      expect(otherBody.alreadyParticipated).toBe(false);
      expect(otherBody.collectionProgress.count).toBe(1);
      // Y sus cupones no se mezclan con los de la primera persona.
      const otherCoupons = (await (await other.get(`/api/coupons?shoppingSlug=${shopping}`)).json()).coupons as unknown[];
      expect(otherCoupons).toHaveLength(otherBody.status === 'won' ? 1 : 0);

      // Separación de campañas: el avance en Centenario no aparece en UniPlaza.
      const uniplazaPublic = await (await player.get('/api/campaigns/uniplaza/public')).json();
      expect(uniplazaPublic.registered).toBe(false);
      expect(uniplazaPublic.collectionProgress.count).toBe(0);
    } finally {
      await player.dispose();
      await other.dispose();
    }
  });

  // Antes: "Sección 8 — Recompensa especial por completar todas las postas". La campaña actual tiene
  // completionRewardEnabled=false, así que se reemplaza por el recorrido completo de las 10 esferas en la PWA.
  test('Sección 8 — Recorrido completo de las 10 esferas en la PWA (registro, toques, esfera repetida y Mis premios)', async ({ browser }) => {
    test.setTimeout(240_000);
    const shopping: ShoppingSlug = 'sarmiento';
    const cards = TOQUE_IDS.sarmiento;
    expect(cards).toHaveLength(10);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const person = randomPerson();
    const results: Array<{ cardId: string; won: boolean; code?: string }> = [];
    const resultHeading = (p: Page) => p.getByRole('heading', { level: 1, name: /¡Ganaste un premio!|Esta vez no hubo premio/ });

    try {
      for (const [index, cardId] of cards.entries()) {
        await page.goto(`/${shopping}/${cardId}?c=qr`);
        const touch = page.getByRole('button', { name: 'Hacer mi toque' });
        await expect(touch).toBeEnabled({ timeout: 20_000 });

        if (index === 0) {
          await expect(page.getByText('La primera vez te pedimos tus datos.')).toBeVisible();
          await touch.click();
          const dialog = page.getByRole('dialog');
          await expect(dialog).toBeVisible();
          await dialog.getByLabel('Nombre').fill(person.firstName);
          await dialog.getByLabel('Apellido').fill(person.lastName);
          await dialog.getByLabel('DNI').fill(person.dni);
          await dialog.getByLabel('Celular').fill(person.phone);
          await dialog.getByRole('checkbox').check();
          await dialog.getByRole('button', { name: 'Guardar' }).click();
          // Al guardar, el toque sigue solo.
          await expect(dialog).toBeHidden({ timeout: 20_000 });
        } else {
          await expect(page.getByText(`Hola, ${person.firstName}. Un toque y listo.`)).toBeVisible();
          await touch.click();
        }

        const heading = resultHeading(page);
        await expect(heading).toBeVisible({ timeout: 20_000 });
        const won = /Ganaste/.test((await heading.textContent()) ?? '');
        let code: string | undefined;
        if (won) {
          const codeEl = page.locator('code[aria-label^="Código de canje"]');
          await expect(codeEl).toBeVisible();
          code = (await codeEl.textContent())?.trim();
          await expect(page.getByRole('img', { name: /Código QR de canje/ })).toBeVisible();
        }
        results.push({ cardId, won, code });

        const remaining = 10 - (index + 1);
        await expect(page.getByText(
          remaining === 0 ? 'Ya encontraste todas las esferas.' : `te ${remaining === 1 ? 'queda 1' : `quedan ${remaining}`} por encontrar`,
          { exact: false },
        )).toBeVisible();
        // Sin recompensa por completar: nunca aparece la credencial de recorrido completo.
        await expect(page.getByTestId('completion-reward-credential')).toHaveCount(0);
      }

      // Esfera repetida: se informa que ya se jugó y se puede ver lo que tocó, sin jugar de nuevo.
      await page.goto(`/${shopping}/${cards[0]}`);
      await expect(page.getByRole('heading', { level: 1, name: 'Ya hiciste tu toque acá' })).toBeVisible({ timeout: 20_000 });
      await page.getByRole('button', { name: 'Ver qué me tocó acá' }).click();
      await expect(page.getByRole('heading', { level: 1, name: results[0].won ? 'Acá ya ganaste' : 'Ya hiciste tu toque acá' })).toBeVisible();
      if (results[0].won) await expect(page.locator('code[aria-label^="Código de canje"]')).toHaveText(results[0].code!);

      // Base: 10 jugadas de esta persona, una por esfera, y sin premios repetidos mientras hubo distintos disponibles.
      const participant = await prisma.participant.findFirstOrThrow({
        where: { campaign: { slug: `toque-navideno-2026-${shopping}` }, dni: person.dni },
        include: { participations: true },
      });
      expect(participant.participations).toHaveLength(10);
      expect(participant.participations.filter((p) => p.status === 'WON')).toHaveLength(results.filter((r) => r.won).length);
      // Métrica de carteles: cada apertura por QR quedó registrada una vez (por cartel, visitante y día).
      const qrViews = await prisma.event.count({ where: { participantId: participant.id, eventType: 'POSTER_VIEW' } });
      expect(qrViews).toBeGreaterThanOrEqual(9);

      // Inicio: el contador muestra 10/10; Mis premios muestra el recorrido completo y los cupones ganados.
      await page.goto(`/${shopping}`, { waitUntil: 'networkidle' });
      await expect(page.getByRole('button', { name: /10\/10/ })).toBeVisible();
      await page.getByRole('navigation', { name: 'Secciones de la campaña' }).getByRole('button', { name: 'Mis premios', exact: true }).click();
      await expect(page.getByText('10 de 10')).toBeVisible();
      await expect(page.getByText('Hiciste todos tus toques navideños')).toBeVisible();
      const wonCodes = results.filter((r) => r.won).map((r) => r.code!);
      await expect(page.getByRole('button', { name: `Disponibles (${wonCodes.length})` })).toBeVisible();
      const showQr = page.getByRole('button', { name: 'Mostrar QR' });
      await expect(showQr).toHaveCount(wonCodes.length);
      if (wonCodes.length) {
        // Cada cupón guarda su código y su QR: al abrir uno se ve un código de los ganados en el recorrido.
        await showQr.first().click();
        const walletCode = page.locator('.cw-voucher code');
        await expect(walletCode).toBeVisible();
        expect(wonCodes).toContain((await walletCode.textContent())?.trim());
        await expect(page.locator('.cw-voucher').getByRole('img', { name: /Código QR de canje/ })).toBeVisible();
      }
    } finally {
      await context.close();
    }
  });
});
