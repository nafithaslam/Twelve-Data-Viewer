import { createChart, type Candle, type RangeAnalysis } from 'pulsechart';

const container = document.querySelector<HTMLElement>('#chart');
if (!container) throw new Error('Missing container');
const chart = createChart(container, { symbol: 'SYNTHETIC-TS', timeframe: '1min', schedule: { kind: 'continuous' } });
const bars: readonly Candle[] = [100, 80, 110].map((close, index) => ({ time: index * 60000, open: close, high: close + 2, low: close - 2, close, provisional: false, source: 'history' }));
chart.loadHistory(bars, { provider: 'synthetic' }); chart.setViewport({ from: 0, to: 180000 }); chart.selectRange({ from: 0, to: 180000 });
const result: RangeAnalysis | null = chart.rangeAnalysis();
const status = document.querySelector('#result');
if (status) status.textContent = `Typed SDK ready. Return ${((result?.metrics.return.value ?? 0) * 100).toFixed(1)}%.`;
document.querySelector('#destroy')?.addEventListener('click', () => { chart.destroy(); if (status) status.textContent = 'Chart destroyed.'; }, { once: true });
window.addEventListener('pagehide', () => chart.destroy(), { once: true });
