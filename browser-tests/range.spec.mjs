import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('range results explain repair changes and download an independent JSON revision', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Sample range', exact: true }).click();
  await expect(page.locator('#range-return')).not.toContainText('Unavailable');
  await expect(page.locator('#range-drawdown')).toContainText('Range has unresolved data');
  await expect(page.locator('#range-warnings')).toContainText('Missing interval records');
  const beforeReturn = await page.locator('#range-return').textContent();
  const pending = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export JSON', exact: true }).click(); const download = await pending;
  await download.saveAs(testInfo.outputPath('range-before.json'));
  const exported = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(exported).toMatchObject({ schemaVersion: 1, revision: 1, comparison: null, metrics: { maximumDrawdown: { value: null } }, units: { annualized: false } });
  await page.getByRole('button', { name: 'Repair sample gap', exact: true }).click();
  await expect(page.locator('#range-drawdown')).not.toContainText('Unavailable');
  await expect(page.locator('#range-volatility')).not.toContainText('Unavailable');
  await expect(page.locator('#range-return')).toHaveText(beforeReturn);
  await expect(page.locator('#range-comparison')).toContainText('Revision 2 compared with 1');
  expect(exported.metrics.maximumDrawdown.value).toBeNull();
  await page.screenshot({ path: testInfo.outputPath('phase-7-range-recovery.png'), fullPage: true });
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Export JSON', exact: true })).toBeDisabled();
});

test('drag selection supports mouse and real touch input without panning the window', async ({ page, context }, testInfo) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Range', exact: true }).click();
  const surface = page.locator('#chart .pulsechart-surface'); await surface.scrollIntoViewIfNeeded(); const box = await surface.boundingBox();
  const x1 = box.x + 16 + (box.width - 110) * 0.15, x2 = box.x + 16 + (box.width - 110) * 0.6, y = box.y + 130;
  if (testInfo.project.name === 'mobile-dpr2') {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, x: x1, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 1, x: x2, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await cdp.detach();
  } else { await page.mouse.move(x1, y); await page.mouse.down(); await page.mouse.move(x2, y, { steps: 6 }); await page.mouse.up(); }
  await expect(page.locator('#range-bounds')).toContainText('Selected'); await expect(page.locator('#view-status')).toHaveText('Historical inspection');
  await surface.focus(); await page.keyboard.press('Escape'); await expect(page.locator('#range-bounds')).toContainText('Use Range mode');
});

test('public range analysis is independent of zoom, resize and unrelated live appends', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createChart } = await import('/src/index.ts');
    const host = document.createElement('div'); host.style.cssText = 'width:640px;height:350px'; document.body.append(host);
    const chart = createChart(host, { symbol: 'TEST', schedule: { kind: 'continuous' } });
    const bar = (time, close) => ({ time, open: close, high: close + 1, low: close - 1, close, provisional: false, source: 'history' });
    chart.loadHistory([bar(0, 100), bar(60000, 80), bar(120000, 110)]);
    chart.selectRange({ from: 0, to: 180000 }); const before = chart.rangeAnalysis(); const saved = chart.exportRangeJSON();
    chart.pan(-60000); chart.zoom(0.8); chart.resize(500, 250); chart.push({ time: 600001, price: 120 });
    const stable = chart.rangeAnalysis();
    chart.reconcile([bar(60000, 70)]); const corrected = chart.rangeAnalysis(); chart.reconcile([bar(60000, 70)]); const replayed = chart.rangeAnalysis();
    chart.setTimeframe('5min', [bar(0, 100)]); const cleared = chart.rangeAnalysis() === null;
    chart.destroy(); host.remove();
    return { before, stable, corrected, replayedRevision: replayed.revision, saved: JSON.parse(saved), cleared };
  });
  expect(result.stable).toEqual(result.before); expect(result.corrected.revision).toBe(2); expect(result.corrected.metrics.maximumDrawdown.value).toBeCloseTo(0.3); expect(result.replayedRevision).toBe(2); expect(result.saved.metrics.maximumDrawdown.value).toBeCloseTo(0.2); expect(result.cleared).toBe(true);
});

test('retention eviction warns without shifting a selected endpoint or inventing its return', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createChart } = await import('/src/index.ts'); const host = document.createElement('div'); host.style.cssText = 'width:600px;height:300px'; document.body.append(host);
    const chart = createChart(host, { symbol: 'TEST', capacity: 3, schedule: { kind: 'continuous' } });
    chart.loadHistory([0, 60000, 120000].map(time => ({ time, open: 10, high: 12, low: 8, close: 11, source: 'history', provisional: false })));
    chart.selectRange({ from: 0, to: 180000 }); chart.rangeAnalysis(); chart.push({ time: 180001, price: 12 }); const result = { selection: chart.selectedRange(), analysis: chart.rangeAnalysis() };
    chart.destroy(); host.remove(); return result;
  });
  expect(result.selection).toEqual({ from: 0, to: 180000 }); expect(result.analysis.metrics.return).toEqual({ value: null, reason: 'incomplete-range' }); expect(result.analysis.warnings).toContain('history-unloaded');
});
