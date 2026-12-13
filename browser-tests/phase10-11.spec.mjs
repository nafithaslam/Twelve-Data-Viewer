import { test, expect } from '@playwright/test';

test('provenance inspector steps candles, diagnostics toggles, and agent snapshot exports cleanly', async ({ page }) => {
  await page.route('**/api/resources', route => route.fulfill({
    json: {
      checkedAt: Date.now(),
      rest: { budget: 8, usedInWindow: 2, remainingBudget: 6, activeRequests: 0, cooldownUntil: null, totalRequests: 2, totalRateLimited: 0 },
      stream: { connected: true, activeSymbols: 1, subscribedSymbols: ['BTC/USD'], controlMessagesInWindow: 3, controlMessageBudget: 80, denied: false, reconnectAttempts: 0 },
      browserClients: 1,
      maxBrowserClients: 16,
      configuredSymbols: 1,
      providerHeadroom: 'unknown',
    },
  }));

  await page.goto('/');
  await expect(page.locator('#agent-readout')).toContainText('Schema v1');

  await page.getByRole('button', { name: 'Next candle', exact: true }).click();
  await expect(page.locator('#prov-time')).toContainText('UTC');
  await expect(page.locator('#prov-source')).toContainText('synthetic / manual');
  await expect(page.locator('#prov-status')).toContainText('Authoritative');

  await page.getByRole('button', { name: 'Diagnostics', exact: true }).click();
  await expect(page.locator('#diagnostics-readout')).toContainText('Frames');
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.locator('#diagnostics-readout')).toContainText('Median');

  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Agent JSON', exact: true }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('pulsechart-agent-snapshot.json');

  await page.getByRole('button', { name: 'Check Gateway Quota', exact: true }).click();
  await expect(page.locator('#resource-readout')).toContainText('Local REST 2/8');
  await expect(page.locator('#resource-readout')).toContainText('Provider headroom: unknown');

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
