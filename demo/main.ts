import { createChart, TimeframeEngine, type Candle, type Timeframe, type DataSession, type InspectedCandle, type ChartThemeMode } from '../src/index';
import './style.css';
import type { RangeMetric, RangeMetricName } from '../src/index';

const container = document.querySelector<HTMLElement>('#chart');
if (!container) throw new Error('Chart container missing');

const savedTheme = ((): ChartThemeMode => {
  try { return localStorage.getItem('tdv-theme') === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
})();
document.documentElement.dataset.theme = savedTheme;

const chart = createChart(container, { symbol: 'SAMPLE', timeframe: '1min', schedule: { kind: 'continuous' }, theme: savedTheme });

// Explicit synthetic graphics fixture. These values are not market observations.
const start = Date.UTC(2026, 11, 13, 10, 0);
const candles: Candle[] = [];
let prior = 100;
for (let i = 0; i < 90; i++) {
  const close = 100 + i * 0.065 + Math.sin(i * 0.28) * 1.7 + Math.cos(i * 0.9) * 0.35;
  candles.push({ time: start + i * 60000, open: prior, close, high: Math.max(prior, close) + 0.3 + (i % 3) * 0.12, low: Math.min(prior, close) - 0.25 - (i % 4) * 0.08, source: 'history', provisional: false });
  prior = close;
}
let sampleHistory = candles.filter((_, index) => index !== 55 && index !== 56);
chart.loadHistory(sampleHistory, { provider: 'synthetic' });
chart.push({ time: start + 90 * 60000 + 1000, price: prior + 0.45 }, { provider: 'synthetic' });
chart.push({ time: start + 90 * 60000 + 15000, price: prior - 0.15 }, { provider: 'synthetic' });
chart.setViewport({ from: start + 30 * 60000, to: start + 92 * 60000 });

const abort = new AbortController();
let data: DataSession | null = null;
let offData = (): void => {};
let copyTimer: ReturnType<typeof setTimeout> | null = null;
const feedStatus = document.querySelector<HTMLElement>('#feed-status');
const status = document.querySelector('#view-status');
const text = (selector: string, value: string): void => { const node = document.querySelector(selector); if (node) node.textContent = value; };
const date = (time: number): string => new Date(time).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
const formatPrice = (value: number): string => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(value) < 1 ? 6 : 2 });

function applyTheme(mode: ChartThemeMode): void {
  document.documentElement.dataset.theme = mode;
  chart.setTheme(mode);
  const toggle = document.querySelector<HTMLButtonElement>('#theme-toggle');
  if (toggle) toggle.setAttribute('aria-pressed', String(mode === 'dark'));
  text('#theme-label', mode === 'dark' ? 'Light' : 'Dark');
  try { localStorage.setItem('tdv-theme', mode); } catch { /* ignore storage errors */ }
}
applyTheme(savedTheme);

function updateOverview(): void {
  const snap = chart.agentSnapshot();
  const latest = snap.series.latestVisible;
  text('#instrument-symbol', snap.symbol);
  if (!latest) {
    text('#overview-close', '—');
    text('#overview-change', '—');
    const changeEl = document.querySelector<HTMLElement>('#overview-change');
    if (changeEl) changeEl.dataset.direction = 'flat';
    text('#overview-ohlc', '—');
    text('#overview-updated', 'No visible bars');
    return;
  }
  text('#overview-close', formatPrice(latest.close));
  text('#overview-ohlc', `O ${formatPrice(latest.open)} · H ${formatPrice(latest.high)} · L ${formatPrice(latest.low)} · C ${formatPrice(latest.close)}`);
  text('#overview-updated', `${latest.provisional ? 'Provisional' : 'Closed'} · ${date(latest.time)}`);

  const first = chart.state().size > 0 ? chart.provenanceAt(latest.time) : null;
  const baselineOpen = latest.open;
  const delta = latest.close - baselineOpen;
  const pct = baselineOpen > 0 ? (delta / baselineOpen) * 100 : null;
  const dir = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
  const arrow = dir === 'up' ? '▲ ' : dir === 'down' ? '▼ ' : '';
  const sign = delta > 0 ? '+' : '';
  const changeEl = document.querySelector<HTMLElement>('#overview-change');
  if (changeEl) changeEl.dataset.direction = dir;
  text('#overview-change', pct !== null ? `${arrow}${sign}${formatPrice(delta)} (${sign}${pct.toFixed(2)}%)` : `${arrow}${sign}${formatPrice(delta)}`);
  if (first?.recoveredAt) text('#overview-updated', `Recovered · ${date(latest.time)}`);
}

let agentFrame: number | null = null;
function updateAgentSummary(): void {
  agentFrame = null;
  const agent = chart.agentSnapshot();
  text('#agent-readout', `Schema v${agent.schemaVersion} · ${agent.series.size} retained / ${agent.series.visibleCount} visible · Actions: ${agent.actions.join(', ') || 'none'}`);
  const details = document.querySelector<HTMLDetailsElement>('#agent-json-details');
  if (details?.open) text('#agent-json-preview', JSON.stringify(agent, null, 2));
  updateOverview();
}
function queueAgentSummary(): void { if (agentFrame === null) agentFrame = requestAnimationFrame(updateAgentSummary); }

const unsubscribe = chart.subscribe(() => {
  if (status) status.textContent = chart.state().viewport.followLive ? 'Following latest' : 'Historical inspection';
  queueAgentSummary();
});

let integrityFrame: number | null = null;
const warningCopy: Record<string, string> = {
  'schedule-unknown': 'Trading schedule unknown. Coverage percentages are unavailable.',
  'history-unloaded': 'Coverage is limited to retained or checked history.',
  'provisional-candles': 'Provisional candles are excluded from authoritative coverage.',
  'incomplete-candles': 'Some candle observations are partial or have an uncertain cutoff.',
  'suspected-gaps': 'Missing interval records need checking. Their cause is unconfirmed.',
  'unexplained-intervals': 'Elapsed intervals have no candle. Market closures may explain them.',
  'observations-outside-schedule': 'Some observations fall outside the supplied trading sessions.',
  'annotation-history-truncated': 'Older gap observations were discarded to limit memory.',
};

function updateIntegrity(): void {
  integrityFrame = null;
  const view = chart.integrity();
  const percent = (value: number | null): string => value === null ? 'Unavailable' : `${(value * 100).toFixed(1)}%`;
  text('#observed-coverage', percent(view.observedCoverage)); text('#authoritative-coverage', percent(view.authoritativeCoverage));
  text('#coverage-count', `${view.observedSlots} observed / ${view.eligibleSlots ?? '?'} eligible closed slots`);
  text('#integrity-status', view.suspectedSlots > 0 ? `${view.suspectedSlots} suspected slots` : view.unexplainedSlots > 0 ? `${view.unexplainedSlots} unexplained slots` : 'No interval gaps detected');
  const badge = document.querySelector<HTMLElement>('#integrity-status'); if (badge) badge.dataset.state = view.suspectedSlots + view.unexplainedSlots > 0 ? 'warning' : view.eligibleSlots === null ? 'unknown' : 'clear';
  text('#coverage-window', view.window ? `Analyzed ${date(view.window.from)} to ${date(view.window.to)}` : 'No retained closed interval to analyze');
  const sources = new Map<string, number>();
  for (const source of view.provenance) { const name = `${source.provider} / ${source.transport}`; sources.set(name, (sources.get(name) ?? 0) + 1); }
  text('#integrity-sources', [...sources].map(([source, count]) => `${source} (${count})`).join(' · ') || 'No provenance observations yet');
  text('#integrity-warnings', view.warnings.map(warning => warningCopy[warning] ?? warning).join(' '));
  const gaps = document.querySelector('#integrity-gaps');
  if (gaps) {
    const items = view.annotations.filter(item => item.kind !== 'known-closure');
    gaps.replaceChildren();
    for (const item of items.slice(0, 6)) {
      const row = document.createElement('li'); row.className = item.kind === 'recovered' ? 'gap-recovered' : 'gap-open';
      const name = item.kind === 'suspected-gap' ? 'Suspected gap' : item.kind === 'unexplained-interval' ? 'Unexplained interval' : 'Recovered observation';
      row.textContent = `${name} · ${date(item.from)} · ${item.slots} slot${item.slots === 1 ? '' : 's'} · ${item.recovery}${item.lastCheckedAt === null ? ' · not checked' : (item.kind === 'recovered' ? ' · received ' : ' · checked ') + date(item.lastCheckedAt)}`;
      gaps.append(row);
    }
    if (items.length > 6) { const more = document.createElement('li'); more.textContent = `Showing 6 of ${items.length} annotations`; gaps.append(more); }
  }
  const repair = document.querySelector<HTMLButtonElement>('#repair-gap');
  if (repair) { repair.textContent = data ? 'Check first gap' : 'Repair sample gap'; repair.disabled = !view.annotations.some(item => item.kind === 'suspected-gap' || item.kind === 'unexplained-interval'); }
  queueAgentSummary();
}
const queueIntegrity = (): void => { if (integrityFrame === null) integrityFrame = requestAnimationFrame(updateIntegrity); };
const offIntegrity = chart.subscribeIntegrity(queueIntegrity); queueIntegrity();

let rangeFrame: number | null = null;
const metricNames: Record<RangeMetricName, string> = { return: 'return', volatility: 'volatility', maximumDrawdown: 'drawdown', minLow: 'minimum low', maxHigh: 'maximum high', meanClose: 'mean close', firstClose: 'first close', lastClose: 'last close' };
const metricReasons: Record<string, string> = { 'no-observations': 'No eligible observations', 'insufficient-observations': 'More closed observations needed', 'non-positive-close': 'Nonpositive close', 'incomplete-range': 'Range has unresolved data', 'schedule-unknown': 'Trading schedule unknown', 'endpoints-excluded': 'Selected endpoint excluded', 'numerical-overflow': 'Outside finite numeric range' };
const metricText = (metric: RangeMetric, fraction = false): string => metric.value === null ? `Unavailable · ${metricReasons[metric.reason ?? ''] ?? metric.reason}` : fraction ? `${(metric.value * 100).toFixed(2)}%` : metric.value.toLocaleString('en-US', { maximumFractionDigits: 6 });

function updateRange(): void {
  rangeFrame = null; const analysis = chart.rangeAnalysis();
  for (const [selector, key] of [['#range-return', 'return'], ['#range-volatility', 'volatility'], ['#range-drawdown', 'maximumDrawdown'], ['#range-low', 'minLow'], ['#range-high', 'maxHigh'], ['#range-mean', 'meanClose']] as const) text(selector, analysis ? metricText(analysis.metrics[key], key === 'return' || key === 'volatility' || key === 'maximumDrawdown') : '—');
  text('#range-bounds', analysis ? `Selected ${date(analysis.selection.from)} to ${date(analysis.selection.to)} (exclusive)` : 'Use Range mode to drag a period, or analyze the current view.');
  text('#range-samples', analysis ? `${analysis.sampling.used} closed, complete observations used of ${analysis.quality.eligibleSlots ?? '?'} scheduled slots. ${analysis.sampling.total - analysis.sampling.used} observations excluded.${analysis.sampledWindow ? ` Sampled ${date(analysis.sampledWindow.from)} to ${date(analysis.sampledWindow.to)} (exclusive).` : ''}` : 'The calculation follows the selected timestamps as the view changes.');
  text('#range-warnings', analysis ? analysis.warnings.map(warning => warningCopy[warning] ?? ({ 'risk-unavailable': 'Path risk is unavailable until its data requirements are met.', 'observations-excluded': 'Forming, provisional, incomplete or out-of-session observations are excluded.', 'non-positive-closes': 'Nonpositive closes cannot support log-return risk.', 'no-analysis-observations': 'No eligible observations are available.' }[warning] ?? warning)).join(' ') : '');
  const comparison = analysis?.comparison;
  text('#range-comparison', analysis ? comparison ? `Revision ${analysis.revision} compared with ${comparison.previous.revision}. ${comparison.changedMetrics.map(key => `${metricNames[key]} ${metricText(comparison.previous.metrics[key], ['return', 'volatility', 'maximumDrawdown'].includes(key))} → ${metricText(analysis.metrics[key], ['return', 'volatility', 'maximumDrawdown'].includes(key))}`).join(' · ') || 'Underlying observations or quality changed; metric values are unchanged.'}` : `Selection revision ${analysis.revision}. Historical repairs will show the prior result here.` : '');
  const exportButton = document.querySelector<HTMLButtonElement>('#export-range'); if (exportButton) exportButton.disabled = analysis === null;
  const clearButton = document.querySelector<HTMLButtonElement>('#clear-range'); if (clearButton) clearButton.disabled = analysis === null;
  queueAgentSummary();
}
const queueRange = (): void => { if (rangeFrame === null) rangeFrame = requestAnimationFrame(updateRange); };
const offRange = chart.subscribeRange(queueRange); queueRange();

function updateProvenance(event: InspectedCandle): void {
  const clearBtn = document.querySelector<HTMLButtonElement>('#step-clear');
  if (clearBtn) clearBtn.disabled = !event.candle && !event.annotation;
  if (event.candle) {
    const c = event.candle;
    const p = event.provenance;
    text('#prov-time', date(c.time));
    text('#prov-ohlc', `${formatPrice(c.open)} / ${formatPrice(c.high)} / ${formatPrice(c.low)} / ${formatPrice(c.close)}`);
    text('#prov-source', p ? `${p.provider} / ${p.transport} · rev ${p.revision}` : `${c.source} · unrecorded provenance`);
    text('#prov-status', `${c.provisional ? 'Provisional' : c.incomplete ? 'Incomplete' : 'Authoritative'}${p?.recoveredAt ? ` · recovered ${date(p.recoveredAt)}` : ''}`);
    text('#prov-detail', p ? `First observed ${date(p.firstObservedAt)} · Last observed ${date(p.observedAt)}${p.recoveredAt ? ` · Healed ${date(p.recoveredAt)}` : ''}.` : 'No additional provenance metadata recorded for this bar.');
  } else if (event.annotation) {
    const a = event.annotation;
    text('#prov-time', `${date(a.from)} (${a.slots} slot${a.slots === 1 ? '' : 's'})`);
    text('#prov-ohlc', 'No candle in this interval');
    text('#prov-source', a.kind);
    text('#prov-status', `${a.recovery}${a.lastCheckedAt ? ` · checked ${date(a.lastCheckedAt)}` : ' · not checked'}`);
    text('#prov-detail', a.firstDetectedAt ? `First detected ${date(a.firstDetectedAt)}.` : 'Known schedule closure.');
  } else {
    text('#prov-time', 'Hover or step candles');
    text('#prov-ohlc', '—');
    text('#prov-source', '—');
    text('#prov-status', '—');
    text('#prov-detail', 'Move the crosshair over the chart or step candles to verify origin, revision, and healing timestamps.');
  }
}
const offInspect = chart.subscribeInspect(updateProvenance);
queueAgentSummary();

const offDiagnostics = chart.subscribeDiagnostics(stats => {
  text('#diagnostics-readout', stats.enabled ? `Frames ${stats.frameCount} (base ${stats.basePaintCount}, overlay ${stats.overlayPaintCount}) · Last ${stats.lastFrameMs}ms · Median ${stats.medianFrameMs}ms · P95 ${stats.p95FrameMs}ms · Update→Paint ${stats.lastUpdateToPaintMs}ms · Drawn ${stats.lastDrawnCandles}/${stats.visibleCandles} visible` : 'Disabled. Enable Diagnostics to measure frame duration, update-to-paint latency, and drawn candle count.');
});

async function refreshGatewayResources(): Promise<void> {
  try {
    const res = await fetch('/api/resources', { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error();
    const info = await res.json() as { rest: { usedInWindow: number; budget: number; activeRequests: number }; stream: { activeSymbols: number; connected: boolean }; browserClients: number; providerHeadroom: string };
    text('#resource-readout', `Local REST ${info.rest.usedInWindow}/${info.rest.budget} (active ${info.rest.activeRequests}) · Stream ${info.stream.connected ? 'connected' : 'idle'} (${info.stream.activeSymbols} sym, ${info.browserClients} clients) · Provider headroom: ${info.providerHeadroom}`);
  } catch {
    text('#resource-readout', 'Gateway metrics unavailable (start local gateway with npm run gateway to inspect process budgets).');
  }
}

function setModeUI(mode: 'pan' | 'inspect' | 'range'): void {
  chart.setInteractionMode(mode);
  document.querySelector('#mode-pan')?.setAttribute('aria-pressed', String(mode === 'pan'));
  document.querySelector('#inspect')?.setAttribute('aria-pressed', String(mode === 'inspect'));
  document.querySelector('#range-mode')?.setAttribute('aria-pressed', String(mode === 'range'));
}

function switchDataSource(live: boolean): void {
  const button = document.querySelector<HTMLButtonElement>('#connect-live');
  const select = document.querySelector<HTMLSelectElement>('#instrument-select');
  const name = document.querySelector('#instrument-name');
  const fixture = document.querySelector<HTMLElement>('#fixture-label');
  if (!live && data) {
    offData(); data.destroy(); data = null;
    chart.reset('SAMPLE', '1min');
    chart.setMarketSchedule({ kind: 'continuous' });
    chart.loadHistory(sampleHistory, { provider: 'synthetic' });
    chart.push({ time: start + 90 * 60000 + 1000, price: prior + 0.45 }, { provider: 'synthetic' });
    chart.setViewport({ from: start + 30 * 60000, to: start + 92 * 60000 });
    if (button) { button.textContent = 'Connect BTC/USD'; button.dataset.connected = 'false'; }
    if (select) select.value = 'SAMPLE';
    if (name) name.textContent = 'Sample price series';
    if (fixture) { fixture.textContent = 'Synthetic fixture'; fixture.dataset.source = 'synthetic'; }
    if (feedStatus) { feedStatus.textContent = 'Sample mode'; feedStatus.dataset.phase = 'sample'; }
    text('#interval-label', '1min candles · UTC');
    for (const other of document.querySelectorAll<HTMLButtonElement>('[data-timeframe]')) other.setAttribute('aria-pressed', String(other.dataset.timeframe === '1min'));
  } else if (live && !data) {
    chart.reset('BTC/USD');
    chart.setMarketSchedule({ kind: 'continuous' });
    data = chart.connectData();
    const update = (): void => {
      if (!feedStatus || !data) return;
      const state = data.state();
      feedStatus.dataset.phase = state.phase;
      feedStatus.textContent = `${state.phase}${state.code ? ` (${state.code})` : ''}${state.reason ? ` · ${state.reason}` : ''}${state.recovery === 'partial' ? ' · coverage unresolved' : ''}`;
    };
    offData = data.subscribe(update); update();
    if (button) { button.textContent = 'Return to sample'; button.dataset.connected = 'true'; }
    if (select) select.value = 'BTC/USD';
    if (name) name.textContent = 'Bitcoin / US Dollar';
    if (fixture) { fixture.textContent = 'Twelve Data'; fixture.dataset.source = 'live'; }
    void refreshGatewayResources();
  }
  const schedule = document.querySelector<HTMLSelectElement>('#market-schedule');
  if (schedule) schedule.value = 'continuous';
  queueIntegrity();
  queueAgentSummary();
  const sampleButton = document.querySelector<HTMLButtonElement>('#sample-range');
  if (sampleButton) sampleButton.disabled = data !== null;
}

document.querySelector('#theme-toggle')?.addEventListener('click', () => {
  applyTheme(chart.theme() === 'light' ? 'dark' : 'light');
}, { signal: abort.signal });

document.querySelector('#instrument-select')?.addEventListener('change', event => {
  const select = event.currentTarget as HTMLSelectElement;
  switchDataSource(select.value === 'BTC/USD');
}, { signal: abort.signal });

document.querySelector('#connect-live')?.addEventListener('click', () => {
  switchDataSource(data === null);
}, { signal: abort.signal });

document.querySelector('#mode-pan')?.addEventListener('click', () => setModeUI('pan'), { signal: abort.signal });
document.querySelector('#inspect')?.addEventListener('click', () => {
  setModeUI(document.querySelector('#inspect')?.getAttribute('aria-pressed') === 'true' ? 'pan' : 'inspect');
}, { signal: abort.signal });
document.querySelector('#range-mode')?.addEventListener('click', () => {
  setModeUI(document.querySelector('#range-mode')?.getAttribute('aria-pressed') === 'true' ? 'pan' : 'range');
}, { signal: abort.signal });

document.querySelector('#reset-view')?.addEventListener('click', () => {
  if (data) chart.followLive(true);
  else chart.setViewport({ from: start + 30 * 60000, to: start + 92 * 60000 });
}, { signal: abort.signal });

document.querySelector('#toggle-sidebar')?.addEventListener('click', event => {
  const button = event.currentTarget as HTMLButtonElement;
  const grid = document.querySelector('#workspace-grid');
  const collapsed = !(grid?.classList.contains('sidebar-collapsed') ?? false);
  grid?.classList.toggle('sidebar-collapsed', collapsed);
  button.setAttribute('aria-pressed', String(collapsed));
}, { signal: abort.signal });

document.querySelector('#fullscreen-toggle')?.addEventListener('click', async event => {
  const button = event.currentTarget as HTMLButtonElement;
  const workspace = document.querySelector<HTMLElement>('#chart-workspace');
  if (!workspace || typeof workspace.requestFullscreen !== 'function') return;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await workspace.requestFullscreen();
    button.setAttribute('aria-pressed', String(Boolean(document.fullscreenElement)));
  } catch { /* ignore fullscreen rejection */ }
}, { signal: abort.signal });

for (const tab of document.querySelectorAll<HTMLButtonElement>('[data-rail-filter]')) {
  tab.addEventListener('click', () => {
    const filter = tab.dataset.railFilter ?? 'all';
    for (const other of document.querySelectorAll<HTMLButtonElement>('[data-rail-filter]')) {
      other.setAttribute('aria-selected', String(other === tab));
    }
    for (const section of document.querySelectorAll<HTMLElement>('.rail-section')) {
      section.classList.toggle('is-hidden', filter !== 'all' && section.dataset.section !== filter);
    }
  }, { signal: abort.signal });
}

document.querySelector('#agent-json-details')?.addEventListener('toggle', event => {
  const details = event.currentTarget as HTMLDetailsElement;
  if (details.open) text('#agent-json-preview', chart.exportAgentJSON());
}, { signal: abort.signal });

document.querySelector('#copy-agent')?.addEventListener('click', async event => {
  const button = event.currentTarget as HTMLButtonElement;
  try {
    await navigator.clipboard?.writeText(chart.exportAgentJSON());
    button.textContent = 'Copied';
    if (copyTimer) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { button.textContent = 'Copy JSON'; copyTimer = null; }, 1600);
  } catch {
    button.textContent = 'Copy unavailable';
  }
}, { signal: abort.signal });

document.querySelector('#step-prev')?.addEventListener('click', () => chart.stepInspection(-1), { signal: abort.signal });
document.querySelector('#step-next')?.addEventListener('click', () => chart.stepInspection(1), { signal: abort.signal });
document.querySelector('#step-clear')?.addEventListener('click', () => chart.inspectAt(null), { signal: abort.signal });
document.querySelector('#toggle-diagnostics')?.addEventListener('click', event => {
  const button = event.currentTarget as HTMLButtonElement;
  const next = button.getAttribute('aria-pressed') !== 'true';
  button.setAttribute('aria-pressed', String(next));
  chart.setDiagnostics(next);
}, { signal: abort.signal });
document.querySelector('#export-agent')?.addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([chart.exportAgentJSON()], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'twelvedata-viewer-context.json'; link.click(); queueMicrotask(() => URL.revokeObjectURL(url));
}, { signal: abort.signal });
document.querySelector('#refresh-resources')?.addEventListener('click', () => { void refreshGatewayResources(); }, { signal: abort.signal });

document.querySelector('#analyze-view')?.addEventListener('click', () => chart.selectRange(chart.state().viewport.time), { signal: abort.signal });
document.querySelector('#sample-range')?.addEventListener('click', () => { if (!data) chart.selectRange({ from: start + 50 * 60000, to: start + 63 * 60000 }); }, { signal: abort.signal });
document.querySelector('#clear-range')?.addEventListener('click', () => chart.clearRange(), { signal: abort.signal });
document.querySelector('#export-range')?.addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([chart.exportRangeJSON()], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'twelvedata-viewer-range.json'; link.click(); queueMicrotask(() => URL.revokeObjectURL(url));
}, { signal: abort.signal });
document.querySelector('#market-schedule')?.addEventListener('change', event => { const select = event.currentTarget as HTMLSelectElement; chart.setMarketSchedule({ kind: select.value === 'continuous' ? 'continuous' : 'unknown' }); }, { signal: abort.signal });
document.querySelector('#repair-gap')?.addEventListener('click', async event => {
  const button = event.currentTarget as HTMLButtonElement; button.disabled = true;
  try { if (data) await chart.recoverIntegrityGap(); else { chart.reconcile([candles[55]!, candles[56]!], { provider: 'synthetic' }); sampleHistory = [...candles]; } }
  catch { const warnings = document.querySelector('#integrity-warnings'); if (warnings) warnings.textContent = 'Gap check did not complete. The interval remains unresolved.'; }
  finally { queueIntegrity(); }
}, { signal: abort.signal });

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-timeframe]')) button.addEventListener('click', async () => {
  const frame = button.dataset.timeframe as Timeframe;
  if (data) await data.setTimeframe(frame);
  else {
    const aggregated = TimeframeEngine.aggregate(sampleHistory, '1min', frame);
    chart.setTimeframe(frame, aggregated.map(c => ({ ...c, source: 'history', provisional: false })), { provider: 'synthetic' });
  }
  const active = chart.state().timeframe;
  for (const other of document.querySelectorAll<HTMLButtonElement>('[data-timeframe]')) other.setAttribute('aria-pressed', String(other.dataset.timeframe === active));
  text('#interval-label', `${active} candles · UTC`);
}, { signal: abort.signal });

document.querySelector('#zoom-in')?.addEventListener('click', () => chart.zoom(0.8), { signal: abort.signal });
document.querySelector('#zoom-out')?.addEventListener('click', () => chart.zoom(1.25), { signal: abort.signal });
document.querySelector('#follow')?.addEventListener('click', () => chart.followLive(), { signal: abort.signal });

window.addEventListener('pagehide', () => {
  if (integrityFrame !== null) cancelAnimationFrame(integrityFrame);
  if (rangeFrame !== null) cancelAnimationFrame(rangeFrame);
  if (agentFrame !== null) cancelAnimationFrame(agentFrame);
  if (copyTimer) clearTimeout(copyTimer);
  offDiagnostics(); offInspect(); offRange(); offIntegrity(); offData(); unsubscribe(); abort.abort(); chart.destroy();
}, { once: true });
