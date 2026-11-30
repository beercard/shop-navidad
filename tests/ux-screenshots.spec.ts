import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// Capturas mobile/desktop de la campaña pública para la revisión de diseño.
// Por defecto quedan en test-results (ignorado por git); con UX_SCREENSHOTS_DIR=docs/ux-redesign/vN se guardan en el repo.
const slugs = [
  { slug: 'centenario', card: 'uaksn' },
  { slug: 'uniplaza', card: 'jasnb' },
  { slug: 'sarmiento', card: 'zu9ug' },
] as const;
const destinations = [
  { id: 'inicio', label: 'Inicio', heading: /Llegó el toque/i },
  { id: 'esferas', label: 'Esferas', heading: /Esferas con deseos/ },
  { id: 'premios', label: 'Premios', heading: /Premios para ganar/ },
  { id: 'mis-premios', label: 'Mis premios', heading: /^Mis premios$/ },
] as const;

async function expectFits(page: Page, context: string) {
  const layout = await page.evaluate(() => ({ viewport: innerWidth, page: document.documentElement.scrollWidth }));
  expect(layout.page, `${context} desborda a ${layout.page}px`).toBeLessThanOrEqual(layout.viewport);
}

test('capturas de la campaña pública, la esfera y el registro en mobile y desktop', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const output = process.env.UX_SCREENSHOTS_DIR ? path.resolve(process.env.UX_SCREENSHOTS_DIR) : testInfo.outputPath('capturas');
  await mkdir(output, { recursive: true });
  const shot = (name: string) => page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true, animations: 'disabled' });

  for (const { slug, card } of slugs) {
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: width >= 768 ? 1000 : 844 });
      const campaignResponse = page.waitForResponse((response) => new URL(response.url()).pathname === `/api/campaigns/${slug}/public`);
      await page.goto(`/${slug}`);
      expect((await campaignResponse).ok()).toBe(true);
      await expect(page.locator('[data-testid="campaign-stage"]')).toHaveAttribute('data-shopping', slug);
      await expect(page.getByRole('heading', { name: /tus toques navideños/i })).toBeVisible();
      await expect(page.getByRole('button', { name: /Ver las esferas/ })).toBeVisible();
      await expect(page.locator('section[aria-labelledby="steps-title"] > ol > li')).toHaveCount(4);
      const nav = page.getByRole('navigation', { name: 'Secciones de la campaña' });
      for (const destination of destinations) {
        if (destination.id !== 'inicio') await nav.getByRole('button', { name: destination.label, exact: true }).click();
        await expect(page.getByRole('heading', { name: destination.heading }).first()).toBeVisible();
        await expectFits(page, `${slug}/${destination.id} a ${width}px`);
        if (width === 390 || width === 1440) await shot(`${slug}-${destination.id}-${width}`);
      }

      // Esfera del cartel, lista para el toque (sólo se mira: no se juega).
      await page.goto(`/${slug}/${card}`);
      await expect(page.locator('main[data-shopping]')).toHaveAttribute('data-shopping', slug);
      await expect(page.getByRole('button', { name: 'Hacer mi toque' })).toBeEnabled();
      await expectFits(page, `esfera ${slug} a ${width}px`);
      if (width === 390 || width === 1440) await shot(`${slug}-esfera-${width}`);
    }

    // Registro en diálogo: una persona nueva toca "Hacer mi toque" y se le piden los datos antes de jugar.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.context().clearCookies();
    await page.goto(`/${slug}/${card}`);
    await expect(page.getByText('La primera vez te pedimos tus datos.')).toBeVisible();
    await page.getByRole('button', { name: 'Hacer mi toque' }).click();
    const dialog = page.getByRole('dialog', { name: 'Completá tus datos' });
    await expect(dialog).toBeVisible();
    await expectFits(page, `registro ${slug}`);
    await shot(`${slug}-registro-390`);
  }
});
