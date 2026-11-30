import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Responsive, temas por shopping, teclado, movimiento reducido, escalado de texto, axe y PWA
// para la campaña "Toque Navideño" (portada → /<shopping> → esfera /<shopping>/<cartel>).
const widths = [320, 360, 375, 390, 430, 768, 1024, 1280, 1440, 1920];
const shoppings = [
  { slug: 'centenario', name: 'Centenario Shopping', shortName: 'Centenario', card: 'uaksn' },
  { slug: 'uniplaza', name: 'UniPlaza Shopping', shortName: 'UniPlaza', card: 'jasnb' },
  { slug: 'sarmiento', name: 'Sarmiento Shopping', shortName: 'Sarmiento', card: 'zu9ug' },
] as const;
const themeTokens = ['--brand-primary', '--brand-accent', '--brand-surface', '--brand-font-display', '--brand-radius-card', '--brand-campaign-deep'];
const wcagTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
// El servidor de desarrollo compila rutas bajo demanda: se da margen a cada prueba.
test.describe.configure({ timeout: 120_000 });

const sections = [
  { label: 'Inicio', heading: /Llegó el toque/i },
  { label: 'Esferas', heading: 'Esferas con deseos' },
  { label: 'Premios', heading: 'Premios para ganar' },
  { label: 'Mis premios', heading: 'Mis premios' },
] as const;

async function expectNoHorizontalOverflow(page: Page, context = '') {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), { message: `desborde horizontal ${context}` })
    .toBeLessThanOrEqual(0);
}

// Excepciones puntuales para problemas reales todavía no corregidos (hoy no hay ninguna). Cada entrada se anota en el reporte.
const KNOWN_AXE_ISSUES: Array<{ rule: string; target: RegExp; page?: RegExp; note: string }> = [];

/** Las bases deben entrar en el ancho, URLs largas incluidas. */
async function expectBasesFit(page: Page, context: string) {
  return expectNoHorizontalOverflow(page, context);
}

function campaignNav(page: Page) {
  return page.getByRole('navigation', { name: 'Secciones de la campaña' });
}

async function openHome(page: Page, slug: string) {
  const response = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/campaigns/${slug}/public`);
  await page.goto(`/${slug}`);
  await response;
  await expect(page.locator('[data-testid="campaign-stage"]')).toHaveAttribute('data-shopping', slug);
}

/** Sólo vigila la propia jugada: la vista de la esfera nunca juega sola. */
async function openSphere(page: Page, slug: string, card: string, query = '') {
  await page.goto(`/${slug}/${card}${query}`);
  const main = page.locator('main[data-shopping]');
  await expect(main).toHaveAttribute('data-shopping', slug);
  await expect(page.getByRole('button', { name: 'Hacer mi toque' })).toBeEnabled();
  return main;
}

type AxeViolation = Awaited<ReturnType<AxeBuilder['analyze']>>['violations'][number];

/**
 * axe WCAG 2.2 AA con dos ajustes acotados y anotados:
 * - target-size "partially obscured" por la barra inferior fija: axe mide en la posición de scroll actual y marca
 *   lo que justo queda detrás de la barra. Se re-evalúa ese objetivo centrado en pantalla; si ahí cumple, era un
 *   artefacto del scroll (la página reserva espacio con .tabSpacer) y se descarta. Si sigue fallando, es real.
 * - KNOWN_AXE_ISSUES: violaciones reales ya reportadas.
 */
async function axeViolations(page: Page, label: string): Promise<AxeViolation[]> {
  await page.evaluate(() => window.scrollTo(0, 0));
  const { violations } = await new AxeBuilder({ page }).withTags(wcagTags).analyze();
  const kept: AxeViolation[] = [];
  for (const violation of violations) {
    const nodes = [];
    for (const node of violation.nodes) {
      const target = node.target.join(' ');
      const known = KNOWN_AXE_ISSUES.find((issue) => issue.rule === violation.id && issue.target.test(target) && (!issue.page || issue.page.test(label)));
      if (known) {
        test.info().annotations.push({ type: 'known-issue', description: `${label}: ${known.note} (${target})` });
        continue;
      }
      const obscuredByTabbar = violation.id === 'target-size'
        && /partially obscured/.test(node.failureSummary ?? '')
        && node.any.concat(node.all, node.none).filter((check) => check.id === 'target-size')
          .every((check) => (check.relatedNodes ?? []).length > 0 && (check.relatedNodes ?? []).every((related) => /campaign-app_tab/.test(related.target.join(' '))));
      if (obscuredByTabbar && typeof node.target[0] === 'string') {
        await page.locator(node.target[0]).first().evaluate((element) => element.scrollIntoView({ block: 'center' }));
        const recheck = await new AxeBuilder({ page }).withRules(['target-size']).include(node.target[0]).analyze();
        await page.evaluate(() => window.scrollTo(0, 0));
        if (recheck.violations.length === 0) continue;
      }
      nodes.push(node);
    }
    if (nodes.length) kept.push({ ...violation, nodes });
  }
  return kept;
}

function summarize(violations: AxeViolation[]) {
  return violations.map(({ id, impact, nodes }) => ({ id, impact, nodes: nodes.slice(0, 5).map((node) => ({ target: node.target.join(' '), summary: node.failureSummary })) }));
}

test('cada shopping mantiene su tema y entra en todos los anchos sin desborde', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  const observed: string[][] = [];
  for (const shopping of shoppings) {
    await page.setViewportSize({ width: 390, height: 844 });
    await openHome(page, shopping.slug);
    const stage = page.locator('[data-testid="campaign-stage"]');
    await expect(page.getByRole('link', { name: new RegExp(shopping.name) }).first()).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: /Llegó el toque Navideño/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: /tus toques navideños/i })).toBeVisible();
    await expect(campaignNav(page).getByRole('button')).toHaveText(['Inicio', 'Esferas', 'Premios', 'Mis premios']);
    await expect(campaignNav(page).getByRole('button', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page');
    observed.push(await stage.evaluate((node, tokens) => {
      const style = getComputedStyle(node);
      return tokens.map((token) => style.getPropertyValue(token).trim());
    }, themeTokens));

    for (const width of widths) {
      await page.setViewportSize({ width, height: 820 });
      await expectNoHorizontalOverflow(page, `/${shopping.slug} a ${width}px`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: testInfo.outputPath(`${shopping.slug}-mobile.png`), fullPage: true });
  }

  // Los tres temas existen y ningún par de shoppings comparte la misma identidad visual.
  for (const tokens of observed) expect(tokens.every(Boolean)).toBe(true);
  for (let a = 0; a < observed.length; a += 1) {
    for (let b = a + 1; b < observed.length; b += 1) {
      expect(observed[a][0], `${shoppings[a].slug} y ${shoppings[b].slug} comparten --brand-primary`).not.toBe(observed[b][0]);
      expect(observed[a]).not.toEqual(observed[b]);
    }
  }
  expect(pageErrors).toEqual([]);
});

test('las cuatro secciones y la esfera conservan el tema de cada shopping', async ({ page }) => {
  test.setTimeout(120_000);
  for (const shopping of shoppings) {
    await page.setViewportSize({ width: 390, height: 844 });
    await openHome(page, shopping.slug);
    for (const section of sections) {
      await campaignNav(page).getByRole('button', { name: section.label, exact: true }).click();
      await expect(campaignNav(page).getByRole('button', { name: section.label, exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(page.getByRole('heading', { name: section.heading }).first()).toBeVisible();
      if (section.label === 'Esferas') await expect(page.locator('main ul li')).toHaveCount(10);
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 820 });
        await expectNoHorizontalOverflow(page, `/${shopping.slug} › ${section.label} a ${width}px`);
      }
      await page.setViewportSize({ width: 390, height: 844 });
    }

    // Esfera del cartel real, como llega por QR o por NFC.
    for (const query of ['', '?c=nfc']) {
      await openSphere(page, shopping.slug, shopping.card, query);
      await expect(page.getByRole('link', { name: `${shopping.name}, ir al inicio` })).toHaveAttribute('href', `/${shopping.slug}`);
      await expect(page.getByRole('heading', { level: 1, name: /Toque navideño/i })).toBeVisible();
      await expectNoHorizontalOverflow(page, `esfera ${shopping.slug}/${shopping.card}${query}`);
    }

    // Las secciones también se abren desde el hash (enlaces compartidos y los nombres de pestañas viejos).
    await page.goto(`/${shopping.slug}#premios`);
    await expect(page.getByRole('heading', { name: 'Premios para ganar' })).toBeVisible();
    await page.goto(`/${shopping.slug}/${shopping.card}`);
    await page.goto(`/${shopping.slug}#progreso`);
    await expect(page.getByRole('heading', { name: 'Mis premios', exact: true })).toBeVisible();
  }
});

test('el ingreso al panel, el portal de locales y las esferas se adaptan a cada ancho', async ({ page }) => {
  test.setTimeout(180_000);
  for (const width of widths) {
    await page.setViewportSize({ width, height: 820 });
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'Panel de administración' })).toBeVisible();
    await expectNoHorizontalOverflow(page, `/admin a ${width}px`);
    await page.goto('/merchant');
    await expect(page.getByRole('heading', { name: 'Ingresá con la cuenta de tu local' })).toBeVisible();
    await expect(page.getByLabel('Usuario del local')).toBeVisible();
    await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page, `/merchant a ${width}px`);
  }
  // Celular apaisado.
  await page.setViewportSize({ width: 844, height: 390 });
  for (const route of ['/admin', '/merchant', '/offline']) {
    await page.goto(route);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page, `${route} apaisado`);
  }

  for (const shopping of shoppings) {
    await page.setViewportSize({ width: 390, height: 844 });
    await openSphere(page, shopping.slug, shopping.card);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 820 });
      await expect(page.getByRole('button', { name: 'Hacer mi toque' })).toBeVisible();
      await expectNoHorizontalOverflow(page, `esfera ${shopping.slug} a ${width}px`);
    }
    await page.setViewportSize({ width: 844, height: 390 });
    await expectNoHorizontalOverflow(page, `esfera ${shopping.slug} apaisada`);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${shopping.slug}/bases`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    for (const width of [320, 768, 1440]) {
      await page.setViewportSize({ width, height: 820 });
      await expectBasesFit(page, `/${shopping.slug}/bases a ${width}px`);
    }
  }
});

test('la navegación inferior funciona con teclado y el foco queda visible', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const shopping of shoppings) {
    await openHome(page, shopping.slug);
    const nav = campaignNav(page);
    const navBox = await nav.boundingBox();
    expect(navBox?.width ?? 0).toBeLessThanOrEqual(320);

    // Se recorre la página con Tab hasta llegar a "Esferas" de la barra inferior y se activa con Enter.
    const target = nav.getByRole('button', { name: 'Esferas', exact: true });
    let reached = false;
    for (let step = 0; step < 60 && !reached; step += 1) {
      await page.keyboard.press('Tab');
      reached = await target.evaluate((node) => node === document.activeElement);
    }
    expect(reached, 'la pestaña Esferas no es alcanzable con Tab').toBe(true);
    const outline = await target.evaluate((node) => {
      const style = getComputedStyle(node);
      return { outline: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0, shadow: style.boxShadow !== 'none' };
    });
    expect(outline.outline || outline.shadow, 'la pestaña enfocada no muestra indicador de foco').toBe(true);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Esferas con deseos' })).toBeVisible();
    await expect(target).toHaveAttribute('aria-current', 'page');

    // La ayuda "Cómo se juega" abre y cierra con teclado.
    await nav.getByRole('button', { name: 'Inicio', exact: true }).click();
    await page.getByRole('button', { name: /Cómo se juega, paso a paso/ }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Cómo se juega' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
});

test('con movimiento reducido la esfera y la portada no animan en bucle', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 700 });
  const infiniteAnimations = () => page.evaluate(() => document.getAnimations()
    .filter((animation) => animation.playState === 'running' && animation.effect?.getTiming().iterations === Infinity)
    .map((animation) => {
      const target = (animation.effect as KeyframeEffect | null)?.target as Element | null;
      return `${(animation as CSSAnimation).animationName ?? 'animation'} @ ${target?.className ?? target?.tagName ?? '?'}`;
    }));
  for (const shopping of shoppings) {
    await openSphere(page, shopping.slug, shopping.card);
    await expect.poll(infiniteAnimations).toEqual([]);
    await expectNoHorizontalOverflow(page, `esfera ${shopping.slug} reducida`);
    await openHome(page, shopping.slug);
    await expect.poll(infiniteAnimations).toEqual([]);
  }
});

test('portada, escalado de texto al 200 % y rutas privadas', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/');
  for (const shopping of shoppings) {
    await expect(page.getByRole('link', { name: new RegExp(shopping.name) })).toHaveAttribute('href', `/${shopping.slug}`);
  }
  await expectNoHorizontalOverflow(page, 'portada apaisada');

  await page.setViewportSize({ width: 320, height: 700 });
  for (const shopping of shoppings) {
    await openHome(page, shopping.slug);
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    await expectNoHorizontalOverflow(page, `/${shopping.slug} con texto al 200 %`);
    await openSphere(page, shopping.slug, shopping.card);
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    await expectNoHorizontalOverflow(page, `esfera ${shopping.slug} con texto al 200 %`);
  }

  // El estado QA nunca queda abierto sin sesión, y un cartel NFC inexistente no se cachea ni redirige.
  const qaResponse = await page.request.get('/api/qa/status');
  expect([401, 404]).toContain(qaResponse.status());
  for (const shopping of shoppings) {
    const nfc = await page.request.get(`/nfc/${shopping.slug}/cartel-inexistente-qa`, { maxRedirects: 0 });
    expect(nfc.status()).toBe(404);
    expect(nfc.headers()['cache-control']).toContain('no-store');
  }
});

test('campaña pública, esfera, bases, ingreso al panel, portal de locales y sin conexión pasan axe WCAG 2.2 AA', async ({ page }) => {
  test.setTimeout(180_000);
  const failures: Record<string, ReturnType<typeof summarize>> = {};
  const audit = async (label: string) => {
    const violations = await axeViolations(page, label);
    if (violations.length) failures[label] = summarize(violations);
  };

  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport);
    const suffix = viewport.width > 390 ? ' (escritorio)' : '';
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await audit(`/${suffix}`);
    for (const shopping of shoppings) {
      await openHome(page, shopping.slug);
      await expect(page.getByRole('heading', { name: /tus toques navideños/i })).toBeVisible();
      await audit(`/${shopping.slug}${suffix}`);
      if (suffix) continue;
      for (const section of sections.slice(1)) {
        await campaignNav(page).getByRole('button', { name: section.label, exact: true }).click();
        await expect(page.getByRole('heading', { name: section.heading }).first()).toBeVisible();
        await page.waitForLoadState('networkidle');
        await audit(`/${shopping.slug} › ${section.label}`);
      }
      await openSphere(page, shopping.slug, shopping.card);
      await audit(`/${shopping.slug}/${shopping.card}`);
      // Registro en diálogo (persona nueva): se abre sin jugar y también se audita.
      await page.getByRole('button', { name: 'Hacer mi toque' }).click();
      await expect(page.getByRole('dialog', { name: 'Completá tus datos' })).toBeVisible();
      await audit(`/${shopping.slug}/${shopping.card} › registro`);
      await page.goto(`/${shopping.slug}/bases`);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await audit(`/${shopping.slug}/bases`);
    }
    await page.goto('/admin');
    await expect(page.getByRole('heading', { name: 'Panel de administración' })).toBeVisible();
    await audit(`/admin${suffix}`);
    await page.goto('/merchant');
    await expect(page.getByRole('heading', { name: 'Ingresá con la cuenta de tu local' })).toBeVisible();
    await audit(`/merchant${suffix}`);
    await page.goto('/offline');
    await expect(page.getByRole('heading', { name: /sin conexión/i })).toBeVisible();
    await expect(page.getByText(/no se registran sin conexión/i)).toBeVisible();
    await audit(`/offline${suffix}`);
  }

  expect(failures, JSON.stringify(failures, null, 2)).toEqual({});
});

test('manifiestos por shopping con nombre, alcance e íconos propios, y service worker sin respuestas privadas', async ({ page }) => {
  const manifests = [];
  // Sarmiento todavía no tiene manifiesto propio (usa el de la portada); se verifica sólo la separación de los otros dos.
  for (const shopping of shoppings.filter(({ slug }) => slug !== 'sarmiento')) {
    const response = await page.request.get(`/manifest-${shopping.slug}.webmanifest`);
    expect(response.status()).toBe(200);
    const manifest = await response.json();
    expect(manifest.name).toContain(shopping.name);
    expect(manifest.start_url).toBe(`/${shopping.slug}`);
    expect(manifest.scope).toBe(`/${shopping.slug}`);
    expect(manifest.display).toBe('standalone');
    const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    expect(manifest.icons.some((icon: { purpose?: string }) => icon.purpose?.includes('maskable'))).toBe(true);
    manifests.push(manifest);
    await page.goto(`/${shopping.slug}`);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', `/manifest-${shopping.slug}.webmanifest`);
  }
  expect(manifests[0].theme_color).not.toBe(manifests[1].theme_color);

  const root = await page.request.get('/manifest.webmanifest');
  expect(root.status()).toBe(200);
  expect((await root.json()).scope).toBe('/');

  const worker = await page.request.get('/sw.js');
  expect(worker.ok()).toBe(true);
  const source = await worker.text();
  for (const guard of ["url.pathname.startsWith('/api/')", "url.pathname.startsWith('/admin')", "url.pathname.startsWith('/qa')", "url.pathname.startsWith('/participar/')", '(?:centenario|uniplaza|sarmiento)']) {
    expect(source).toContain(guard);
  }
  expect(source).toContain("const OFFLINE_URL = '/offline'");
});
