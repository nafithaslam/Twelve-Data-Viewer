import { PriceScale, TimeScale } from '../core/scales';
import type { Candle, Range } from '../core/types';
import { alignStroke, nearestCandle, priceLabel, priceTicks, timeTicks, utcLabel, type ChartLayout } from './chart-layout';
import type { IntegritySnapshot } from '../analytics/integrity-lens';

export type ChartThemeMode = 'light' | 'dark';
export interface ChartTheme {
  readonly background: string;
  readonly grid: string;
  readonly text: string;
  readonly bright: string;
  readonly up: string;
  readonly down: string;
  readonly crosshair: string;
  readonly accent: string;
  readonly tagText: string;
  readonly hudBg: string;
  readonly gapFill: string;
  readonly gapStroke: string;
  readonly closureFill: string;
  readonly selectionFill: string;
}

export const LIGHT_THEME: ChartTheme = Object.freeze({
  background: '#ffffff',
  grid: '#e8ecf2',
  text: '#64748b',
  bright: '#1d1d1f',
  up: '#16a34a',
  down: '#dc3545',
  crosshair: '#2469f0',
  accent: '#2469f0',
  tagText: '#ffffff',
  hudBg: 'rgba(255, 255, 255, 0.92)',
  gapFill: 'rgba(217, 119, 6, 0.12)',
  gapStroke: '#d97706',
  closureFill: 'rgba(100, 116, 139, 0.08)',
  selectionFill: 'rgba(36, 105, 240, 0.11)',
});

export const DARK_THEME: ChartTheme = Object.freeze({
  background: '#0d1624',
  grid: '#1c293a',
  text: '#8e9fb6',
  bright: '#e5edf8',
  up: '#22c55e',
  down: '#ef4444',
  crosshair: '#3b82f6',
  accent: '#3b82f6',
  tagText: '#ffffff',
  hudBg: 'rgba(13, 22, 36, 0.92)',
  gapFill: 'rgba(245, 158, 11, 0.14)',
  gapStroke: '#f59e0b',
  closureFill: 'rgba(148, 163, 184, 0.08)',
  selectionFill: 'rgba(59, 130, 246, 0.14)',
});

export const COLORS = LIGHT_THEME;
export function resolveTheme(mode: ChartThemeMode = 'light'): ChartTheme {
  if (mode !== 'light' && mode !== 'dark') throw new RangeError('Invalid chart theme');
  return mode === 'dark' ? DARK_THEME : LIGHT_THEME;
}

export interface RenderSnapshot {
  readonly bars: readonly Candle[];
  readonly time: Range;
  readonly price: Range | null;
  readonly duration: number;
  readonly symbol: string;
  readonly timeframe: string;
  readonly integrity?: IntegritySnapshot;
  readonly selection?: Range | null;
}
export interface PointerPosition { readonly x: number; readonly y: number }

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
function drawCandle(ctx: CanvasRenderingContext2D, x: number, open: number, high: number, low: number, close: number, provisional: boolean, bodyWidth: number, price: PriceScale, l: ChartLayout, ratio: number, theme: ChartTheme): void {
  const openY = l.top + price.toY(open)!, closeY = l.top + price.toY(close)!;
  const highY = l.top + price.toY(high)!, lowY = l.top + price.toY(low)!;
  const color = close >= open ? theme.up : theme.down;
  ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.setLineDash(provisional ? [2, 2] : []);
  line(ctx, alignStroke(x, ratio), highY, alignStroke(x, ratio), lowY);
  ctx.setLineDash([]);
  const bodyTop = Math.min(openY, closeY), bodyHeight = Math.max(1 / ratio, Math.abs(closeY - openY));
  if (provisional) ctx.strokeRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
  else ctx.fillRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
}
function clipPlot(ctx: CanvasRenderingContext2D, l: ChartLayout): void { ctx.beginPath(); ctx.rect(l.left, l.top, l.plotWidth, l.plotHeight); ctx.clip(); }
function textBox(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, background: string, textColor: string): void {
  const width = Math.min(maxWidth, ctx.measureText(text).width + 14);
  ctx.fillStyle = background; ctx.fillRect(x, y, width, 22);
  ctx.fillStyle = textColor; ctx.textAlign = 'left'; ctx.fillText(text, x + 7, y + 15, Math.max(1, width - 12));
}
export function paintIntegrity(ctx: CanvasRenderingContext2D, l: ChartLayout, snapshot: RenderSnapshot, ratio: number, theme: ChartTheme = LIGHT_THEME): void {
  if (!snapshot.integrity || l.plotWidth <= 0 || l.plotHeight <= 0) return;
  const scale = new TimeScale(snapshot.time, l.plotWidth);
  ctx.save(); clipPlot(ctx, l);
  for (const annotation of snapshot.integrity.annotations) {
    const from = Math.max(l.left, l.left + scale.toX(annotation.from)!), to = Math.min(l.left + l.plotWidth, l.left + scale.toX(annotation.to)!);
    if (to <= from) continue;
    if (annotation.kind === 'recovered') { ctx.fillStyle = theme.up; ctx.fillRect(from, l.top + l.plotHeight - 3, Math.max(1 / ratio, to - from), 3); continue; }
    const closure = annotation.kind === 'known-closure';
    ctx.fillStyle = closure ? theme.closureFill : theme.gapFill;
    ctx.fillRect(from, l.top, Math.max(1 / ratio, to - from), l.plotHeight);
    ctx.fillStyle = closure ? theme.text : theme.gapStroke; ctx.fillRect(from, l.top, to - from, 2);
    if (to - from > 90) { ctx.font = '10px Inter, ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(closure ? 'Closed' : annotation.kind === 'suspected-gap' ? 'Suspected gap' : 'Unexplained', (from + to) / 2, l.top + 48, to - from - 6); }
  }
  ctx.restore();
}

export function paintBase(ctx: CanvasRenderingContext2D, l: ChartLayout, snapshot: RenderSnapshot, ratio: number, theme: ChartTheme = LIGHT_THEME): number {
  ctx.clearRect(0, 0, l.width, l.height);
  ctx.fillStyle = theme.background; ctx.fillRect(0, 0, l.width, l.height);
  ctx.font = '600 12px Inter, ui-sans-serif, system-ui, sans-serif'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  ctx.fillStyle = theme.bright; ctx.fillText(`${snapshot.symbol}  ·  ${snapshot.timeframe}`, 16, 25);
  if (l.plotWidth < 30 || l.plotHeight < 30) return 0;
  const time = new TimeScale(snapshot.time, l.plotWidth), price = new PriceScale(snapshot.price, l.plotHeight);
  const closeY = snapshot.bars.length > 0 ? price.toY(snapshot.bars.at(-1)!.close) : null;
  ctx.save(); ctx.lineWidth = 1 / ratio; ctx.strokeStyle = theme.grid;
  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
  paintIntegrity(ctx, l, snapshot, ratio, theme);
  if (snapshot.price) for (const value of priceTicks(snapshot.price, Math.max(2, Math.floor(l.plotHeight / 65)))) {
    const y = alignStroke(l.top + price.toY(value)!, ratio);
    line(ctx, l.left, y, l.left + l.plotWidth, y);
    if (closeY === null || Math.abs(y - l.top - closeY) >= 24) {
      ctx.fillStyle = theme.text; ctx.fillText(priceLabel(value), l.left + l.plotWidth + 10, y + 4, 80);
    }
  }
  const count = Math.max(1, Math.floor(l.plotWidth / 115));
  for (const tick of timeTicks(snapshot.time, count)) {
    const x = alignStroke(l.left + time.toX(tick.time)!, ratio);
    line(ctx, x, l.top, x, l.top + l.plotHeight);
    ctx.fillStyle = theme.text; ctx.textAlign = x - l.left < 50 ? 'left' : l.left + l.plotWidth - x < 50 ? 'right' : 'center';
    ctx.fillText(tick.label, x, l.top + l.plotHeight + 23);
  }
  ctx.textAlign = 'left';
  if (snapshot.bars.length === 0 || !snapshot.price) {
    ctx.fillStyle = theme.text; ctx.textAlign = 'center'; ctx.fillText(snapshot.bars.length === 0 ? 'No candles in this view' : 'Price scale unavailable', l.left + l.plotWidth / 2, l.top + l.plotHeight / 2); ctx.restore(); return 0;
  }
  clipPlot(ctx, l);
  const slotWidth = snapshot.duration / (snapshot.time.to - snapshot.time.from) * l.plotWidth;
  const bodyWidth = Math.max(1 / ratio, Math.min(18, slotWidth * 0.68));
  let drawn = 0;
  if (slotWidth * ratio < 0.75) {
    let bucketPixel = -1, open = 0, close = 0, high = -Infinity, low = Infinity, provisional = true, count = 0;
    const flush = (): void => {
      if (count === 0) return;
      drawCandle(ctx, l.left + (bucketPixel + 0.5) / ratio, open, high, low, close, provisional, bodyWidth, price, l, ratio, theme);
      drawn += count;
    };
    for (const candle of snapshot.bars) {
      const relX = time.toX(candle.time + snapshot.duration / 2)!;
      if (relX + bodyWidth / 2 < 0 || relX - bodyWidth / 2 > l.plotWidth) continue;
      const pixel = Math.floor(relX * ratio);
      if (pixel !== bucketPixel) {
        flush();
        bucketPixel = pixel; open = candle.open; close = candle.close; high = candle.high; low = candle.low; provisional = candle.provisional; count = 1;
      } else {
        close = candle.close; high = Math.max(high, candle.high); low = Math.min(low, candle.low); provisional = provisional && candle.provisional; count++;
      }
    }
    flush();
  } else {
    for (const candle of snapshot.bars) {
      const x = l.left + time.toX(candle.time + snapshot.duration / 2)!;
      if (x + bodyWidth / 2 < l.left || x - bodyWidth / 2 > l.left + l.plotWidth) continue;
      drawCandle(ctx, x, candle.open, candle.high, candle.low, candle.close, candle.provisional, bodyWidth, price, l, ratio, theme);
      drawn++;
    }
  }
  const last = snapshot.bars.at(-1)!;
  const lastY = l.top + price.toY(last.close)!;
  ctx.setLineDash([3, 4]); ctx.strokeStyle = last.close >= last.open ? theme.up : theme.down; line(ctx, l.left, lastY, l.left + l.plotWidth, lastY); ctx.setLineDash([]);
  ctx.restore();
  ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
  textBox(ctx, priceLabel(last.close), l.left + l.plotWidth + 2, Math.max(l.top, Math.min(l.top + l.plotHeight - 22, lastY - 11)), 90, last.close >= last.open ? theme.up : theme.down, theme.tagText);
  return drawn;
}

export function paintOverlay(ctx: CanvasRenderingContext2D, l: ChartLayout, snapshot: RenderSnapshot, pointer: PointerPosition | null, ratio: number, theme: ChartTheme = LIGHT_THEME): void {
  ctx.clearRect(0, 0, l.width, l.height);
  if (snapshot.selection && l.plotWidth > 0 && l.plotHeight > 0) {
    const scale = new TimeScale(snapshot.time, l.plotWidth), from = Math.max(l.left, l.left + scale.toX(snapshot.selection.from)!), to = Math.min(l.left + l.plotWidth, l.left + scale.toX(snapshot.selection.to)!);
    if (to > from) {
      ctx.save(); clipPlot(ctx, l); ctx.fillStyle = theme.selectionFill; ctx.fillRect(from, l.top, to - from, l.plotHeight);
      ctx.strokeStyle = theme.accent; ctx.lineWidth = 1 / ratio; ctx.setLineDash([4, 3]); line(ctx, alignStroke(from, ratio), l.top, alignStroke(from, ratio), l.top + l.plotHeight); line(ctx, alignStroke(to, ratio), l.top, alignStroke(to, ratio), l.top + l.plotHeight); ctx.restore();
    }
  }
  if (!pointer || l.plotWidth < 30 || l.plotHeight < 30 || pointer.x < l.left || pointer.x > l.left + l.plotWidth || pointer.y < l.top || pointer.y > l.top + l.plotHeight) return;
  const time = new TimeScale(snapshot.time, l.plotWidth), price = new PriceScale(snapshot.price, l.plotHeight);
  const at = time.toTime(pointer.x - l.left)!;
  const candle = nearestCandle(snapshot.bars, at, snapshot.duration);
  const annotation = snapshot.integrity?.annotations.find(item => at >= item.from && at < item.to && item.kind !== 'recovered');
  const x = candle ? l.left + time.toX(candle.time + snapshot.duration / 2)! : pointer.x;
  ctx.save(); clipPlot(ctx, l); ctx.lineWidth = 1 / ratio; ctx.strokeStyle = theme.crosshair; ctx.setLineDash([4, 4]);
  line(ctx, alignStroke(x, ratio), l.top, alignStroke(x, ratio), l.top + l.plotHeight);
  line(ctx, l.left, alignStroke(pointer.y, ratio), l.left + l.plotWidth, alignStroke(pointer.y, ratio)); ctx.restore();
  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  const cursorPrice = price.toPrice(pointer.y - l.top);
  if (cursorPrice !== null) textBox(ctx, priceLabel(cursorPrice), l.left + l.plotWidth + 2, Math.max(l.top, Math.min(l.top + l.plotHeight - 22, pointer.y - 11)), 90, theme.bright, theme.background);
  const label = utcLabel(candle?.time ?? at, true);
  const labelWidth = Math.min(l.plotWidth, ctx.measureText(label).width + 14);
  textBox(ctx, label, Math.max(l.left, Math.min(l.left + l.plotWidth - labelWidth, x - labelWidth / 2)), l.top + l.plotHeight + 4, labelWidth, theme.bright, theme.background);
  ctx.fillStyle = theme.hudBg; ctx.fillRect(l.left, l.top, l.plotWidth, snapshot.integrity ? 40 : 24);
  ctx.fillStyle = theme.bright;
  const summary = candle ? `O ${priceLabel(candle.open)}   H ${priceLabel(candle.high)}   L ${priceLabel(candle.low)}   C ${priceLabel(candle.close)}${candle.provisional ? '   PROVISIONAL' : ''}` : annotation ? `${annotation.kind === 'known-closure' ? 'Known market closure' : annotation.kind === 'suspected-gap' ? 'Suspected gap' : 'Unexplained interval'} (${annotation.slots} slots)` : 'No candle in this interval';
  ctx.fillText(summary, l.left + 8, l.top + 16, Math.max(1, l.plotWidth - 16));
  if (snapshot.integrity) {
    const provenance = candle ? snapshot.integrity.provenance.find(item => item.time === candle.time) : undefined;
    const detail = provenance ? `${provenance.provider} / ${provenance.transport} / revision ${provenance.revision}${provenance.recoveredAt !== null ? ' / recovered' : ''}` : annotation ? `${annotation.recovery}${annotation.lastCheckedAt === null ? ' / not checked' : ' / checked ' + utcLabel(annotation.lastCheckedAt, true)}` : 'Coverage applies to observed history only';
    ctx.fillStyle = theme.text; ctx.fillText(detail, l.left + 8, l.top + 32, Math.max(1, l.plotWidth - 16));
  }
}
