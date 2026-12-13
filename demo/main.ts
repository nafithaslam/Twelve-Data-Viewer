import { createChart, TimeframeEngine, type Candle, type Timeframe, type DataSession } from '../src/index';
import './style.css';
import type { RangeMetric, RangeMetricName } from '../src/index';

const container = document.querySelector<HTMLElement>('#chart');
if (!container) throw new Error('Chart container missing');
const chart = createChart(container, { symbol: 'SAMPLE', timeframe: '1min', schedule: { kind: 'continuous' } });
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
const feedStatus = document.querySelector('#feed-status');
const status = document.querySelector('#view-status');
const unsubscribe = chart.subscribe(() => { if (status) status.textContent = chart.state().viewport.followLive ? 'Following latest' : 'Historical inspection'; });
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
  const text = (selector: string, value: string): void => { const node = document.querySelector(selector); if (node) node.textContent = value; };
  const percent = (value: number | null): string => value === null ? 'Unavailable' : `${(value * 100).toFixed(1)}%`;
  text('#observed-coverage', percent(view.observedCoverage)); text('#authoritative-coverage', percent(view.authoritativeCoverage));
  text('#coverage-count', `${view.observedSlots} observed / ${view.eligibleSlots ?? '?'} eligible closed slots`);
  text('#integrity-status', view.suspectedSlots > 0 ? `${view.suspectedSlots} suspected slots` : view.unexplainedSlots > 0 ? `${view.unexplainedSlots} unexplained slots` : 'No interval gaps detected');
  const badge = document.querySelector<HTMLElement>('#integrity-status'); if (badge) badge.dataset.state = view.suspectedSlots + view.unexplainedSlots > 0 ? 'warning' : view.eligibleSlots === null ? 'unknown' : 'clear';
  const date = (time: number): string => new Date(time).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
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
}
const queueIntegrity = (): void => { if (integrityFrame === null) integrityFrame = requestAnimationFrame(updateIntegrity); };
const offIntegrity = chart.subscribeIntegrity(queueIntegrity); queueIntegrity();
let rangeFrame: number | null = null;
const metricNames: Record<RangeMetricName, string> = { return: 'return', volatility: 'volatility', maximumDrawdown: 'drawdown', minLow: 'minimum low', maxHigh: 'maximum high', meanClose: 'mean close', firstClose: 'first close', lastClose: 'last close' };
const metricReasons: Record<string, string> = { 'no-observations': 'No eligible observations', 'insufficient-observations': 'More closed observations needed', 'non-positive-close': 'Nonpositive close', 'incomplete-range': 'Range has unresolved data', 'schedule-unknown': 'Trading schedule unknown', 'endpoints-excluded': 'Selected endpoint excluded', 'numerical-overflow': 'Outside finite numeric range' };
const metricText = (metric: RangeMetric, fraction = false): string => metric.value === null ? `Unavailable · ${metricReasons[metric.reason ?? ''] ?? metric.reason}` : fraction ? `${(metric.value * 100).toFixed(2)}%` : metric.value.toLocaleString('en-US', { maximumFractionDigits: 6 });
function updateRange(): void {
  rangeFrame = null; const analysis = chart.rangeAnalysis();
  const text = (selector: string, value: string): void => { const node = document.querySelector(selector); if (node) node.textContent = value; };
  for (const [selector, key] of [['#range-return', 'return'], ['#range-volatility', 'volatility'], ['#range-drawdown', 'maximumDrawdown'], ['#range-low', 'minLow'], ['#range-high', 'maxHigh'], ['#range-mean', 'meanClose']] as const) text(selector, analysis ? metricText(analysis.metrics[key], key === 'return' || key === 'volatility' || key === 'maximumDrawdown') : '—');
  const date = (time: number): string => new Date(time).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  text('#range-bounds', analysis ? `Selected ${date(analysis.selection.from)} to ${date(analysis.selection.to)} (exclusive)` : 'Use Range mode to drag a period, or analyze the current view.');
  text('#range-samples', analysis ? `${analysis.sampling.used} closed, complete observations used of ${analysis.quality.eligibleSlots ?? '?'} scheduled slots. ${analysis.sampling.total - analysis.sampling.used} observations excluded.${analysis.sampledWindow ? ` Sampled ${date(analysis.sampledWindow.from)} to ${date(analysis.sampledWindow.to)} (exclusive).` : ''}` : 'The calculation follows the selected timestamps as the view changes.');
  text('#range-warnings', analysis ? analysis.warnings.map(warning => warningCopy[warning] ?? ({ 'risk-unavailable': 'Path risk is unavailable until its data requirements are met.', 'observations-excluded': 'Forming, provisional, incomplete or out-of-session observations are excluded.', 'non-positive-closes': 'Nonpositive closes cannot support log-return risk.', 'no-analysis-observations': 'No eligible observations are available.' }[warning] ?? warning)).join(' ') : '');
  const comparison = analysis?.comparison;
  text('#range-comparison', analysis ? comparison ? `Revision ${analysis.revision} compared with ${comparison.previous.revision}. ${comparison.changedMetrics.map(key => `${metricNames[key]} ${metricText(comparison.previous.metrics[key], ['return', 'volatility', 'maximumDrawdown'].includes(key))} → ${metricText(analysis.metrics[key], ['return', 'volatility', 'maximumDrawdown'].includes(key))}`).join(' · ') || 'Underlying observations or quality changed; metric values are unchanged.'}` : `Selection revision ${analysis.revision}. Historical repairs will show the prior result here.` : '');
  const exportButton = document.querySelector<HTMLButtonElement>('#export-range'); if (exportButton) exportButton.disabled = analysis === null;
  const clearButton = document.querySelector<HTMLButtonElement>('#clear-range'); if (clearButton) clearButton.disabled = analysis === null;
}
const queueRange = (): void => { if (rangeFrame === null) rangeFrame = requestAnimationFrame(updateRange); };
const offRange = chart.subscribeRange(queueRange); queueRange();
document.querySelector('#range-mode')?.addEventListener('click', event => {
  const button = event.currentTarget as HTMLButtonElement, active = button.getAttribute('aria-pressed') !== 'true'; button.setAttribute('aria-pressed', String(active));
  document.querySelector('#inspect')?.setAttribute('aria-pressed', 'false'); chart.setInteractionMode(active ? 'range' : 'pan');
}, { signal: abort.signal });
document.querySelector('#analyze-view')?.addEventListener('click', () => chart.selectRange(chart.state().viewport.time), { signal: abort.signal });
document.querySelector('#sample-range')?.addEventListener('click', () => { if (!data) chart.selectRange({ from: start + 50 * 60000, to: start + 63 * 60000 }); }, { signal: abort.signal });
document.querySelector('#clear-range')?.addEventListener('click', () => chart.clearRange(), { signal: abort.signal });
document.querySelector('#export-range')?.addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([chart.exportRangeJSON()], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'pulsechart-range.json'; link.click(); queueMicrotask(() => URL.revokeObjectURL(url));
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
  const interval = document.querySelector('#interval-label'); if (interval) interval.textContent = `${active} candles · UTC`;
}, { signal: abort.signal });
document.querySelector('#connect-live')?.addEventListener('click', event => {
  const button = event.currentTarget as HTMLButtonElement;
  const name = document.querySelector('#instrument-name'), fixture = document.querySelector('#fixture-label');
  if (data) {
    offData(); data.destroy(); data = null; chart.reset('SAMPLE', '1min'); chart.setMarketSchedule({ kind: 'continuous' }); chart.loadHistory(sampleHistory, { provider: 'synthetic' });
    chart.push({ time: start + 90 * 60000 + 1000, price: prior + 0.45 }, { provider: 'synthetic' });
    chart.setViewport({ from: start + 30 * 60000, to: start + 92 * 60000 });
    button.textContent = 'Connect BTC/USD'; if (name) name.textContent = 'Sample price series'; if (fixture) fixture.textContent = 'Synthetic fixture'; if (feedStatus) feedStatus.textContent = 'Sample mode';
    const interval = document.querySelector('#interval-label'); if (interval) interval.textContent = '1min candles · UTC';
    for (const other of document.querySelectorAll<HTMLButtonElement>('[data-timeframe]')) other.setAttribute('aria-pressed', String(other.dataset.timeframe === '1min'));
  } else {
    chart.reset('BTC/USD'); chart.setMarketSchedule({ kind: 'continuous' }); data = chart.connectData();
    const update = (): void => {
      if (!feedStatus || !data) return;
      const state = data.state();
      feedStatus.textContent = `${state.phase}${state.code ? ` (${state.code})` : ''}${state.reason ? ` · ${state.reason}` : ''}${state.recovery === 'partial' ? ' · coverage unresolved' : ''}`;
    };
    offData = data.subscribe(update); update(); button.textContent = 'Return to sample';
    if (name) name.textContent = 'Bitcoin / US Dollar'; if (fixture) fixture.textContent = 'Twelve Data';
  }
  const schedule = document.querySelector<HTMLSelectElement>('#market-schedule'); if (schedule) schedule.value = 'continuous'; queueIntegrity();
  const sampleButton = document.querySelector<HTMLButtonElement>('#sample-range'); if (sampleButton) sampleButton.disabled = data !== null;
}, { signal: abort.signal });
document.querySelector('#zoom-in')?.addEventListener('click', () => chart.zoom(0.8), { signal: abort.signal });
document.querySelector('#zoom-out')?.addEventListener('click', () => chart.zoom(1.25), { signal: abort.signal });
document.querySelector('#follow')?.addEventListener('click', () => chart.followLive(), { signal: abort.signal });
document.querySelector('#inspect')?.addEventListener('click', event => {
  const button = event.currentTarget as HTMLButtonElement;
  const inspect = button.getAttribute('aria-pressed') !== 'true';
  button.setAttribute('aria-pressed', String(inspect)); chart.setInteractionMode(inspect ? 'inspect' : 'pan');
  document.querySelector('#range-mode')?.setAttribute('aria-pressed', 'false');
}, { signal: abort.signal });
window.addEventListener('pagehide', () => { if (integrityFrame !== null) cancelAnimationFrame(integrityFrame); if (rangeFrame !== null) cancelAnimationFrame(rangeFrame); offRange(); offIntegrity(); offData(); unsubscribe(); abort.abort(); chart.destroy(); }, { once: true });
