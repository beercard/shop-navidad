import { expect, test, type Page } from '@playwright/test';

// PWA sobre el build de producción (npm run test:pwa:production): en dev no hay service worker de producción.
const shoppings = [
  { slug: 'centenario', card: 'uaksn', manifest: '/manifest-centenario.webmanifest' },
  { slug: 'uniplaza', card: 'jasnb', manifest: '/manifest-uniplaza.webmanifest' },
  { slug: 'sarmiento', card: 'zu9ug', manifest: null },
] as const;
// Rutas que el service worker nunca debe guardar: API, panel, QA, portal de locales y todo lo que cuelga de un shopping
// (esferas /<shopping>/<cartel>, rutas viejas /<shopping>/participar/..., bases).
const privatePath = /^\/(?:api|admin|qa|merchant|participar)(?:\/|$)|^\/(?:centenario|uniplaza|sarmiento)\/.+/;

async function cachedPaths(page: Page) {
  return page.evaluate(async () =>
    (await Promise.all((await caches.keys()).map(async (key) => (await caches.open(key)).keys())))
      .flat()
      .map((request) => new URL(request.url).pathname));
}

test('la PWA de producción se instala, controla las rutas y cae en la pantalla sin conexión sin guardar respuestas privadas', async ({ page, context }) => {
  test.skip(process.env.PW_SERVER !== 'production', 'Correr contra el build de producción con npm run test:pwa:production.');
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });

  // Instalable: cada shopping con manifiesto propio enlaza un manifiesto válido con íconos que existen.
  for (const shopping of shoppings) {
    if (!shopping.manifest) continue;
    await page.goto(`/${shopping.slug}`);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', shopping.manifest);
    const manifest = await (await page.request.get(shopping.manifest)).json();
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe(`/${shopping.slug}`);
    expect(manifest.scope).toBe(`/${shopping.slug}`);
    for (const icon of manifest.icons as Array<{ src: string }>) {
      const response = await page.request.get(icon.src);
      expect(response.status(), icon.src).toBe(200);
      expect(response.headers()['content-type']).toContain('image/png');
    }
  }

  await page.goto('/offline');
  await expect(page.getByRole('heading', { name: 'Te quedaste sin conexión' })).toBeVisible();
  const installed = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const offline = await caches.match(new URL('/offline', location.origin).href);
    return { script: registration.active?.scriptURL, scope: registration.scope, offlineShellCached: Boolean(offline) };
  });
  expect(installed.script).toContain('/sw.js');
  expect(new URL(installed.scope).pathname).toBe('/');
  expect(installed.offlineShellCached).toBe(true);
  // La pantalla sin conexión se guarda con sus estilos y scripts.
  expect((await cachedPaths(page)).some((path) => path.startsWith('/_next/static/'))).toBe(true);
  expect((await cachedPaths(page)).filter((path) => privatePath.test(path))).toEqual([]);

  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  for (const shopping of shoppings) {
    // Inicio del shopping, esfera real del cartel y la ruta vieja /participar, todas bajo el control del service worker.
    await page.goto(`/${shopping.slug}`);
    await expect(page.locator(`[data-testid="campaign-stage"][data-shopping="${shopping.slug}"]`)).toBeVisible();
    await expect(page.getByRole('heading', { name: /tus toques navideños/i })).toBeVisible();

    await page.goto(`/${shopping.slug}/${shopping.card}`);
    await expect(page.locator(`main[data-shopping="${shopping.slug}"]`)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    await page.goto(`/${shopping.slug}/participar/QA-CACHE-ROUTE`);
    await expect(page.locator(`main[data-shopping="${shopping.slug}"]`)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: /No encontramos esta esfera/ })).toBeVisible();
  }
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  // Ni las esferas, ni las respuestas de la API (datos de la persona, premios, cupones) quedaron en caché.
  expect((await cachedPaths(page)).filter((path) => privatePath.test(path))).toEqual([]);

  await context.setOffline(true);
  try {
    for (const route of ['/uniplaza', '/centenario', '/sarmiento', '/']) {
      await page.goto(route);
      await expect(page.getByRole('heading', { name: 'Te quedaste sin conexión' })).toBeVisible();
      await expect(page.getByText(/giros y canjes necesitan respuesta del servidor/i)).toBeVisible();
      await expect(page.getByRole('link', { name: 'Volver a intentar' })).toHaveAttribute('href', '/');
    }
  } finally {
    await context.setOffline(false);
  }
});
