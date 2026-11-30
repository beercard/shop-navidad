import AxeBuilder from '@axe-core/playwright';
import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type BrowserContext, type Locator, type Page } from '@playwright/test';

// Revisión de diseño automatizable: sin desbordes horizontales, objetivos táctiles y accesibilidad (axe).
// Complementa tests/responsive.spec.ts, que cubre temas, secciones públicas, teclado y movimiento reducido.
test.describe.configure({ timeout: 120_000 });

const widths = [320, 360, 375, 390, 430, 768, 1024, 1440];
const spheres = ['/centenario/uaksn', '/uniplaza/jasnb', '/sarmiento/zu9ug'];
const routes = ['/', '/merchant', '/admin', '/offline', ...spheres];
const qaReady = process.env.QA_MODE === 'true' && Boolean(process.env.QA_ADMIN_EMAIL && process.env.QA_ADMIN_PASSWORD);

// Violaciones reales ya reportadas (no se corrigen desde los tests). Se excluyen sólo estos casos y quedan anotados.
const KNOWN_AXE_ISSUES: Array<{ rule: string; target: RegExp; route?: RegExp; note: string }> = [];

// Sin desbordes tolerados en el panel (el del Escritorio a 320 px se corrigió el 30/11/2026).
const KNOWN_ADMIN_OVERFLOW = null as { section: string; container: string; note: string } | null;

/** Elementos visibles que salen del viewport y no están dentro de un contenedor con scroll propio. */
async function overflowOffenders(page: Page, knownContainer?: string) {
  return page.evaluate((known) => {
    const out: string[] = [];
    for (const element of document.querySelectorAll('body *')) {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.right <= window.innerWidth + 0.5 || getComputedStyle(element).visibility === 'hidden') continue;
      let clipped = false;
      for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowX !== 'visible' || getComputedStyle(parent).visibility === 'hidden') { clipped = true; break; }
      }
      if (clipped || (known && element.closest(known))) continue;
      out.push(`${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''} → ${Math.round(rect.right)}px «${(element.textContent ?? '').trim().slice(0, 40)}»`);
    }
    return out;
  }, knownContainer);
}

async function overflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

async function expectTouchTarget(locator: Locator, name: string) {
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  expect(box?.height ?? 0, `${name}: alto ${box?.height}px`).toBeGreaterThanOrEqual(44);
  expect(box?.width ?? 0, `${name}: ancho ${box?.width}px`).toBeGreaterThanOrEqual(44);
}

async function seriousViolations(page: Page, route: string) {
  await page.evaluate(() => window.scrollTo(0, 0));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const out: string[] = [];
  for (const violation of results.violations) {
    if (violation.impact !== 'serious' && violation.impact !== 'critical') continue;
    for (const node of violation.nodes) {
      const target = node.target.join(' ');
      const known = KNOWN_AXE_ISSUES.find((issue) => issue.rule === violation.id && issue.target.test(target) && (!issue.route || issue.route.test(route)));
      if (known) { test.info().annotations.push({ type: 'known-issue', description: `${route}: ${known.note}` }); continue; }
      out.push(`${violation.id}: ${target} — ${node.failureSummary?.split('\n').slice(1).join(' ').trim()}`);
    }
  }
  return out;
}

async function waitForRoute(page: Page, route: string) {
  if (spheres.includes(route)) await expect(page.getByRole('button', { name: 'Hacer mi toque' })).toBeEnabled();
  else await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
}

for (const route of routes) {
  test(`sin scroll horizontal en ${route} (8 anchos)`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(route);
    await waitForRoute(page, route);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(() => overflow(page), { message: `${route} desborda a ${width}px` }).toBeLessThanOrEqual(0);
    }
  });
}

test('portal de locales: acceso con objetivos táctiles >= 44 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/merchant');
  await expect(page.getByRole('heading', { name: 'Ingresá con la cuenta de tu local' })).toBeVisible();
  await expectTouchTarget(page.getByLabel('Usuario del local'), 'Usuario del local');
  await expectTouchTarget(page.getByLabel('Contraseña', { exact: true }), 'Contraseña');
  await expectTouchTarget(page.getByRole('button', { name: 'Ver contraseña' }), 'Ver contraseña');
  await expectTouchTarget(page.getByRole('button', { name: 'Ingresar' }), 'Ingresar');
  // Mostrar la contraseña no cambia el tamaño del campo ni del botón.
  await page.getByRole('button', { name: 'Ver contraseña' }).click();
  await expectTouchTarget(page.getByRole('button', { name: 'Ocultar contraseña' }), 'Ocultar contraseña');
});

for (const route of ['/', '/merchant', '/admin', '/offline', ...spheres, '/centenario', '/uniplaza', '/sarmiento']) {
  test(`accesibilidad (axe, WCAG 2.2 A/AA graves) en ${route}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(route);
    if (['/centenario', '/uniplaza', '/sarmiento'].includes(route)) await expect(page.getByRole('heading', { name: /tus toques navideños/i })).toBeVisible();
    else await waitForRoute(page, route);
    expect(await seriousViolations(page, route)).toEqual([]);
  });
}

// Pruebas con sesión: el administrador QA ingresa UNA sola vez por corrida (el ingreso tiene un límite de 8 intentos
// cada 15 minutos por correo y la base QA es compartida). Su sesión se reutiliza para crear la cuenta del local y
// para abrir el panel; el formulario de ingreso del panel se cubre sin sesión en responsive.spec.ts.
test.describe('con sesión', () => {
  test.describe.configure({ mode: 'serial' });
  let adminApi: APIRequestContext;
  let adminCookies: Awaited<ReturnType<BrowserContext['cookies']>> = [];

  test.beforeAll(async ({ playwright }) => {
    test.skip(!qaReady, 'Requiere la base QA aislada y el administrador QA.');
    adminApi = await playwright.request.newContext({ baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000' });
    const login = await adminApi.post('/api/auth/login', { data: { email: process.env.QA_ADMIN_EMAIL, password: process.env.QA_ADMIN_PASSWORD } });
    expect(login.status(), `ingreso del administrador QA: ${await login.text()}`).toBe(200);
    adminCookies = (await adminApi.storageState()).cookies;
  });

  test.afterAll(async () => { await adminApi?.dispose(); });

  test('portal de locales con sesión: acciones principales >= 44 px, sin desborde y sin violaciones axe graves', async ({ page }) => {
    // Cuenta de local descartable, creada por el administrador QA sobre un comercio existente de Centenario.
    const request = adminApi;
    const merchants = (await (await request.get('/api/admin/merchants?shoppingSlug=centenario')).json()).merchants as Array<{ id: string; active?: boolean }>;
    const merchant = merchants.find((item) => item.active !== false) ?? merchants[0];
    expect(merchant, 'no hay comercios en Centenario').toBeTruthy();
    const email = `qa-ux-layout-${randomUUID()}@example.invalid`;
    const password = `Qa-${randomUUID()}-A1!`;
    const created = await request.post('/api/admin/users', { data: { name: 'QA UX layout', email, password, role: 'MERCHANT_VALIDATOR', shoppingSlugs: ['centenario'], merchantIds: [merchant.id] } });
    expect(created.status()).toBe(201);

    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/merchant');
    await page.getByLabel('Usuario del local').fill(email);
    await page.getByLabel('Contraseña', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await expect(page.getByRole('heading', { name: 'Validar premio' })).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Secciones del portal' });
    for (const name of ['Validar', 'Historial', 'Cuenta']) await expectTouchTarget(nav.getByRole('button', { name }), `menú › ${name}`);
    await expectTouchTarget(page.getByRole('button', { name: 'Escanear QR' }), 'Escanear QR');
    await expectTouchTarget(page.getByLabel('O escribí el código del cupón'), 'Código del cupón');
    await expectTouchTarget(page.getByRole('button', { name: 'Validar código' }), 'Validar código');
    expect(await seriousViolations(page, '/merchant (con sesión)')).toEqual([]);

    for (const [section, heading] of [['Historial', 'Historial de entregas'], ['Cuenta', 'Cuenta'], ['Validar', 'Validar premio']] as const) {
      await nav.getByRole('button', { name: section }).click();
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      for (const width of [320, 390, 768, 1280]) {
        await page.setViewportSize({ width, height: 740 });
        await expect.poll(() => overflow(page), { message: `portal › ${section} desborda a ${width}px` }).toBeLessThanOrEqual(0);
      }
      await page.setViewportSize({ width: 360, height: 740 });
    }
    await nav.getByRole('button', { name: 'Historial' }).click();
    for (const name of ['Hoy', '7 días', 'Todo']) await expectTouchTarget(page.getByRole('group', { name: 'Período' }).getByRole('button', { name }), `Período › ${name}`);
    expect(await seriousViolations(page, '/merchant › Historial')).toEqual([]);

    // Se cierra la sesión del local para no dejarla abierta en la base compartida.
    await nav.getByRole('button', { name: 'Cuenta' }).click();
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page.getByRole('heading', { name: 'Ingresá con la cuenta de tu local' })).toBeVisible();
  });

  test('panel autenticado: cada sección del menú lateral entra en móvil sin desborde', async ({ page }) => {
    test.setTimeout(240_000);
    await page.context().addCookies(adminCookies);
    await page.setViewportSize({ width: 1280, height: 844 });
    await page.goto('/admin');
    // Con el servidor de desarrollo compartido la primera compilación del Escritorio puede tardar.
    await expect(page.getByRole('heading', { level: 1, name: 'Escritorio' })).toBeVisible({ timeout: 30_000 });
    const sidebarNav = page.getByRole('navigation', { name: 'Secciones del panel' });
    await expect(sidebarNav.getByRole('button', { name: 'Escritorio' })).toHaveAttribute('aria-current', 'page');
    await page.waitForLoadState('networkidle');
    expect(await seriousViolations(page, '/admin › Escritorio (escritorio)')).toEqual([]);

    const sections = ['Escritorio', 'Premios', 'Esferas y ubicaciones', 'Comercios', 'Participantes', 'Canjes', 'Campaña', 'Usuarios'];
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      for (const section of sections) {
        // En móvil el menú lateral se abre desde la barra superior y se cierra al elegir una sección.
        const menuButton = page.getByRole('button', { name: 'Menú', exact: true });
        await expect(menuButton).toBeVisible();
        await expectTouchTarget(menuButton, 'Menú del panel');
        await menuButton.click();
        await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
        await sidebarNav.getByRole('button', { name: section, exact: true }).click();
        await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
        await expect(page.getByRole('heading', { level: 1, name: section, exact: true })).toBeVisible();
        await page.waitForLoadState('networkidle');
        await expect(page.locator('.admin-main .loading')).toHaveCount(0);
        const known = KNOWN_ADMIN_OVERFLOW && section === KNOWN_ADMIN_OVERFLOW.section ? KNOWN_ADMIN_OVERFLOW.container : undefined;
        const fits = await expect.poll(() => overflow(page), { timeout: known ? 2_000 : 5_000 }).toBeLessThanOrEqual(0).then(() => true, () => false);
        if (!fits) {
          // Sólo se tolera el desborde conocido: cualquier otro elemento fuera del viewport hace fallar la prueba.
          expect(await overflowOffenders(page, known), `Panel › ${section} desborda a ${width}px`).toEqual([]);
          expect(known, `Panel › ${section} desborda a ${width}px`).toBeTruthy();
          test.info().annotations.push({ type: 'known-issue', description: KNOWN_ADMIN_OVERFLOW?.note ?? '' });
        }
      }
    }
    await page.getByRole('button', { name: 'Menú', exact: true }).click();
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page.getByRole('heading', { name: 'Panel de administración' })).toBeVisible();
  });
});
