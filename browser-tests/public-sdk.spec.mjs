import { test, expect } from '@playwright/test';

const base = 'http://127.0.0.1:4180';

test('JavaScript options reject an invalid wheel mode and roll back constructor resources', async ({ page }) => {
  await page.goto(`${base}/examples/vanilla.html`);
  const result = await page.evaluate(async () => {
    const { createChart } = await import('/sdk/index.js');
    const host = document.createElement('div'); host.style.cssText = 'width:500px;height:300px'; document.body.append(host);
    let chart, rejected = false;
    try { chart = createChart(host, { symbol: 'TEST', wheelZoom: 'unsupported' }); } catch (error) { rejected = error instanceof RangeError; }
    const surfacesAfterAttempt = host.querySelectorAll('canvas').length;
    chart?.destroy(); host.remove();
    return { rejected, surfacesAfterAttempt };
  });
  expect(result).toEqual({ rejected: true, surfacesAfterAttempt: 0 });
});

test('invalid reset preserves the existing data session and chart state', async ({ page }) => {
  await page.goto(`${base}/examples/vanilla.html`);
  const result = await page.evaluate(async () => {
    const { createChart } = await import('/sdk/index.js');
    const host = document.createElement('div'); host.style.cssText = 'width:500px;height:300px'; document.body.append(host);
    const chart = createChart(host, { symbol: 'TEST' });
    chart.loadHistory([{ time: 0, open: 10, high: 12, low: 8, close: 11, source: 'history', provisional: false }]);
    let closed = false;
    const session = chart.connectData({ fetcher: async () => new Promise(() => {}), socketFactory: () => ({ onopen: null, onmessage: null, onclose: null, onerror: null, close() { closed = true; } }) });
    let rejected = false; try { chart.reset('', '1min'); } catch { rejected = true; }
    const preserved = { rejected, sessionStopped: session.state().phase === 'stopped', socketClosed: closed, symbol: chart.state().symbol, size: chart.state().size };
    chart.destroy(); host.remove(); return { ...preserved, cleanedAfterDestroy: closed };
  });
  expect(result).toEqual({ rejected: true, sessionStopped: false, socketClosed: false, symbol: 'TEST', size: 1, cleanedAfterDestroy: true });
});

test('distributed public API supports data, navigation, subscriptions, analysis and disposal', async ({ page }) => {
  await page.goto(`${base}/examples/vanilla.html`);
  const result = await page.evaluate(async () => {
    const sdk = await import('/sdk/index.js');
    const host = document.createElement('div'); host.style.cssText = 'width:600px;height:350px'; document.body.append(host);
    const chart = sdk.createChart(host, { symbol: 'TEST', schedule: { kind: 'continuous' }, wheelZoom: 'off' });
    const expected = ['loadHistory', 'reconcile', 'push', 'seedProvisional', 'setTimeframe', 'reset', 'state', 'setViewport', 'pan', 'zoom', 'followLive', 'resize', 'setInteractionMode', 'subscribe', 'setMarketSchedule', 'integrity', 'provenanceAt', 'subscribeIntegrity', 'recoverIntegrityGap', 'selectRange', 'selectedRange', 'rangeAnalysis', 'subscribeRange', 'clearRange', 'exportRangeJSON', 'getMarketContext', 'exportMarketContextJSON', 'getVisibleRange', 'getChartState', 'getDataIntegrity', 'getRangeAnalytics', 'setInstrumentMetadata', 'setTheme', 'theme', 'connectData', 'destroy'];
    const completeApi = expected.every(name => typeof chart[name] === 'function');
    let changes = 0, integrity = 0, ranges = 0;
    const off = chart.subscribe(() => changes++), offIntegrity = chart.subscribeIntegrity(() => integrity++), offRange = chart.subscribeRange(() => ranges++);
    const bar = (time, close) => ({ time, open: close, high: close + 1, low: close - 1, close, source: 'history', provisional: false });
    chart.loadHistory([bar(120000, 110), bar(0, 100), bar(60000, 80)]);
    chart.setInstrumentMetadata({ name: 'Test Asset', currency: 'USD' });
    chart.setViewport({ from: 0, to: 180000 }); chart.resize(600, 350, 2); chart.setInteractionMode('range');
    chart.selectRange({ from: 0, to: 180000 }); const initial = chart.rangeAnalysis(); const exported = JSON.parse(chart.exportRangeJSON());
    const ctx = chart.getMarketContext(); const ctxJson = JSON.parse(chart.exportMarketContextJSON());
    const visibleRange = chart.getVisibleRange(); const chartState = chart.getChartState();
    const dataIntegrity = chart.getDataIntegrity(); const rangeAnalytics = chart.getRangeAnalytics();
    chart.pan(60000); chart.zoom(0.8); const anchored = chart.selectedRange();
    chart.reconcile([bar(60000, 70)]); const corrected = chart.rangeAnalysis();
    const live = chart.push({ time: 180001, price: 115 }); const duplicate = chart.push({ time: 180001, price: 115 });
    chart.seedProvisional({ ...bar(180000, 114), provisional: true }, 180500);
    const quality = chart.integrity({ range: { from: 0, to: 180000 } }); const provenance = chart.provenanceAt(60000);
    chart.clearRange(); chart.followLive();
    chart.setTimeframe('5min', [bar(0, 105)]); chart.reset('OTHER', '1min'); const resetSize = chart.state().size;
    const resetInstrumentName = chart.getMarketContext().metadata.instrumentName;
    off(); off(); offIntegrity(); offRange(); const before = [changes, integrity, ranges]; chart.loadHistory([bar(0, 10)]); const unsubscribed = JSON.stringify(before) === JSON.stringify([changes, integrity, ranges]);
    chart.destroy(); chart.destroy(); const cleaned = host.querySelectorAll('canvas').length === 0 && chart.state().size === 0 && chart.rangeAnalysis() === null; host.remove();
    return { completeApi, initialReturn: initial.metrics.return.value, originalDrawdown: exported.metrics.maximumDrawdown.value, correctedDrawdown: corrected.metrics.maximumDrawdown.value, anchored, live: live.status, duplicate: duplicate.status, observedCoverage: quality.observedCoverage, immutable: Object.isFrozen(quality) && Object.isFrozen(provenance) && Object.isFrozen(ctx) && Object.isFrozen(ctx.metadata) && Object.isFrozen(visibleRange) && Object.isFrozen(chartState), ctxInstrumentName: ctx.metadata.instrumentName, ctxLatestPrice: ctx.marketState.latestPrice, ctxSelectedRange: ctx.chartContext.selectedRange, ctxAbsChange: ctx.rangeIntelligence?.absolutePriceChange.value, ctxJsonVersion: ctxJson.schemaVersion, hasIntegrityAndAnalytics: dataIntegrity.observedCoverage === 1 && rangeAnalytics?.metrics.maxHigh.value === 111, resetInstrumentName, resetSize, unsubscribed, cleaned, changes, integrity, ranges };
  });
  expect(result.completeApi).toBe(true); expect(result.initialReturn).toBeCloseTo(0.1); expect(result.originalDrawdown).toBeCloseTo(0.2); expect(result.correctedDrawdown).toBeCloseTo(0.3);
  expect(result).toMatchObject({ anchored: { from: 0, to: 180000 }, live: 'updated', duplicate: 'duplicate', observedCoverage: 1, immutable: true, ctxInstrumentName: 'Test Asset', ctxLatestPrice: 110, ctxSelectedRange: { from: 0, to: 180000 }, ctxAbsChange: 10, ctxJsonVersion: 1, hasIntegrityAndAnalytics: true, resetInstrumentName: null, resetSize: 0, unsubscribed: true, cleaned: true });
  expect(result.changes).toBeGreaterThan(0); expect(result.integrity).toBeGreaterThan(0); expect(result.ranges).toBeGreaterThan(0);
});
