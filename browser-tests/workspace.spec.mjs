import { test, expect } from '@playwright/test';

test('TradingView-style workspace supports chart types, indicators, drawings, watchlist, settings and responsive widths', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));

  await page.goto('/');
  await expect(page.locator('#chart-workspace')).toBeVisible();
  await expect(page.locator('#analytics-rail')).toBeVisible();
  await expect(page.locator('.bottom-toolbar')).toBeVisible();
  if (testInfo.project.name === 'mobile-dpr2') {
    await page.locator('#mobile-drawings-toggle').click();
  }
  await expect(page.locator('#drawing-toolbar')).toBeVisible();

  // 1. Chart Type Switching preserves symbol & timeframe
  await page.locator('#chart-type-select').selectOption('line');
  await page.locator('#chart-type-select').selectOption('heikin-ashi');
  await expect(page.locator('#interval-label')).toHaveText('1min candles · UTC');
  await page.locator('#chart-type-select').selectOption('candlestick');

  // 2. Technical Indicators Popover + Synchronized RSI Pane + Chips
  await page.locator('#indicators-btn').click();
  await page.locator('[data-ind-toggle="sma-20"]').check();
  await page.locator('[data-ind-toggle="rsi-14"]').check();
  await page.locator('#close-indicators').click();
  await expect(page.locator('#indicators-count')).toHaveText('2');
  await expect(page.locator('#active-indicators-strip')).toContainText('SMA (20)');
  await expect(page.locator('#active-indicators-strip')).toContainText('RSI (14)');

  // Verify Canvas base layer still renders crisp pixels with overlays + lower pane
  await expect.poll(async () => page.evaluate(() => {
    const c = document.querySelector('#chart canvas');
    return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 0);
  })).toBe(true);

  // 3. Left Drawing Toolbar: Trendline drag + Text popover + Undo/Redo + Clear
  const clickDrawControl = async selector => {
    const visible = await page.locator(selector).isVisible();
    if (!visible) await page.locator('#mobile-drawings-toggle').click();
    await page.locator(selector).click();
  };

  const surface = page.locator('#chart .pulsechart-surface');
  const box = await surface.boundingBox();
  await clickDrawControl('[data-draw-tool="trendline"]');
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.30, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('#drawings-count-label')).toHaveText('1 drawing');
  await expect(page.locator('#undo-drawing')).toBeEnabled();

  await clickDrawControl('[data-draw-tool="measure"]');
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.65);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.35, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('#drawings-count-label')).toHaveText('2 drawings');

  await page.locator('#undo-drawing').click();
  await expect(page.locator('#drawings-count-label')).toHaveText('1 drawing');
  await page.locator('#redo-drawing').click();
  await expect(page.locator('#drawings-count-label')).toHaveText('2 drawings');

  // Text note non-blocking popover
  await clickDrawControl('[data-draw-tool="text"]');
  await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.40);
  await expect(page.locator('#text-note-popover')).toBeVisible();
  await page.locator('#text-note-input').fill('Support zone');
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  await expect(page.locator('#drawings-count-label')).toHaveText('3 drawings');

  if (testInfo.project.name === 'desktop') {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'docs/TV_WORKSPACE_DESKTOP.png', fullPage: false });
  }

  // Lock & Hide toggles
  await clickDrawControl('#draw-lock');
  await expect(page.locator('#draw-delete')).toBeDisabled();
  await clickDrawControl('#draw-lock');
  await clickDrawControl('#draw-clear');
  await expect(page.locator('#drawings-count-label')).toHaveText('0 drawings');

  // 4. Chart Settings Popover
  await page.locator('#settings-btn').click();
  await page.locator('#set-grid').uncheck();
  await page.locator('#set-grid').check();
  await page.locator('#close-settings').click();

  // 5. Watchlist Add & Switch Safety (no fabricated quotes)
  await page.locator('#watchlist-add-input').fill('NVDA');
  await page.locator('#watchlist-add-form button[type="submit"]').click();
  await expect(page.locator('#watchlist-items')).toContainText('NVDA');
  await expect(page.locator('#watchlist-items')).toContainText('Unavailable');

  // 6. Responsive Viewports Check (Desktop, Tablet, Mobile) + Screenshot
  for (const vp of [
    { name: 'desktop-1440', width: 1440, height: 900 },
    { name: 'tablet-768', width: 768, height: 1024 },
    { name: 'mobile-390', width: 390, height: 844 },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(150);
    const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noOverflow).toBe(true);
    if (testInfo.project.name === 'desktop' && vp.name === 'mobile-390') {
      await page.screenshot({ path: 'docs/TV_WORKSPACE_MOBILE.png', fullPage: true });
    }
  }

  expect(errors).toEqual([]);
});
