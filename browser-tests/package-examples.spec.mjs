import { test, expect } from '@playwright/test';

const base = 'http://127.0.0.1:4180/examples';
for (const [file, label] of [['typescript.html', 'Typed SDK ready'], ['vanilla.html', 'ES module SDK ready']]) {
  test(`distributed SDK works in ${file}`, async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/${file}`); await expect(page.locator('#result')).toContainText(label); await expect(page.locator('canvas')).toHaveCount(2);
    const box = await page.locator('canvas').first().boundingBox(); expect(box.width).toBeGreaterThan(100); expect(box.height).toBe(340);
    await page.getByRole('button', { name: 'Destroy chart', exact: true }).click(); await expect(page.locator('canvas')).toHaveCount(0); expect(errors).toEqual([]);
  });
}

test('IIFE namespace supports multiple independently disposable instances', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/multiple.html`); await expect(page.locator('canvas')).toHaveCount(4);
  expect(await page.evaluate(() => typeof window.PulseChart.createChart)).toBe('function');
  expect(await page.evaluate(() => Object.values(window.PulseChart).some(Array.isArray))).toBe(false);
  await page.getByRole('button', { name: 'Destroy first chart', exact: true }).click(); await expect(page.locator('#first canvas')).toHaveCount(0); await expect(page.locator('#second canvas')).toHaveCount(2);
  await page.getByRole('button', { name: 'Update second chart', exact: true }).click(); await expect(page.locator('#result')).toHaveText('Second chart updated independently.');
  await page.getByRole('button', { name: 'Destroy all', exact: true }).click(); await expect(page.locator('canvas')).toHaveCount(0); expect(errors).toEqual([]);
});

test('embedded IIFE chart resizes inside its own document and disposes on removal', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/embedded.html`);
  const embedded = page.frameLocator('iframe'); await expect(embedded.locator('canvas')).toHaveCount(2);
  const initial = await embedded.locator('canvas').first().evaluate(canvas => canvas.getBoundingClientRect().width);
  await page.getByRole('button', { name: 'Resize embedded view', exact: true }).click();
  await expect.poll(async () => embedded.locator('canvas').first().evaluate(canvas => canvas.getBoundingClientRect().width)).toBeLessThan(initial);
  await page.getByRole('button', { name: 'Remove embedded view', exact: true }).click(); await expect(page.locator('iframe')).toHaveCount(0); expect(errors).toEqual([]);
});
