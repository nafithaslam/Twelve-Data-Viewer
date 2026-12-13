import { PriceScale, TimeScale } from '../core/scales';
import type { Candle, Range } from '../core/types';
import { alignStroke, nearestCandle, priceLabel, priceTicks, timeTicks, utcLabel, type ChartLayout } from './chart-layout';
import type { IntegritySnapshot } from '../analytics/integrity-lens';
import type { ChartType } from '../analytics/chart-types';
import type { ComputedIndicator } from '../analytics/indicators';
import { fibonacciLevels, type AnnotationDrawingTool, type ChartDrawing, type DrawingPoint } from '../analytics/drawings';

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

export interface ChartRenderSettings {
  readonly chartType: ChartType;
  readonly upColor?: string;
  readonly downColor?: string;
  readonly showGrid: boolean;
  readonly showCrosshair: boolean;
  readonly showPriceLine: boolean;
  readonly showAxisLabels: boolean;
  readonly background?: string;
}

export const DEFAULT_RENDER_SETTINGS: ChartRenderSettings = Object.freeze({
  chartType: 'candlestick',
  showGrid: true,
  showCrosshair: true,
  showPriceLine: true,
  showAxisLabels: true,
});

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

export interface DraftDrawing {
  readonly tool: AnnotationDrawingTool;
  readonly points: readonly DrawingPoint[];
  readonly color?: string;
  readonly text?: string;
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
  readonly chartType?: ChartType;
  readonly syntheticOhlc?: boolean;
  readonly indicators?: readonly ComputedIndicator[];
  readonly drawings?: readonly ChartDrawing[];
  readonly selectedDrawingId?: string | null;
  readonly draftDrawing?: DraftDrawing | null;
  readonly settings?: Partial<ChartRenderSettings>;
}

export interface PointerPosition { readonly x: number; readonly y: number }

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void {
  ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}

function effectiveTheme(theme: ChartTheme, settings?: Partial<ChartRenderSettings>): ChartTheme {
  if (!settings) return theme;
  return {
    ...theme,
    ...(settings.background ? { background: settings.background } : {}),
    ...(settings.upColor ? { up: settings.upColor } : {}),
    ...(settings.downColor ? { down: settings.downColor } : {}),
  };
}

function drawCandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  open: number,
  high: number,
  low: number,
  close: number,
  provisional: boolean,
  hollowUp: boolean,
  bodyWidth: number,
  price: PriceScale,
  l: ChartLayout,
  ratio: number,
  theme: ChartTheme,
): void {
  const openY = l.top + price.toY(open)!;
  const closeY = l.top + price.toY(close)!;
  const highY = l.top + price.toY(high)!;
  const lowY = l.top + price.toY(low)!;
  const isUp = close >= open;
  const color = isUp ? theme.up : theme.down;
  ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.setLineDash(provisional ? [2, 2] : []);
  line(ctx, alignStroke(x, ratio), highY, alignStroke(x, ratio), lowY);
  ctx.setLineDash([]);
  const bodyTop = Math.min(openY, closeY);
  const bodyHeight = Math.max(1 / ratio, Math.abs(closeY - openY));
  if (provisional || (hollowUp && isUp)) {
    if (hollowUp && isUp) {
      ctx.fillStyle = theme.background;
      ctx.fillRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
    }
    ctx.strokeRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
  } else {
    ctx.fillRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
  }
}

function drawOhlcBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  open: number,
  high: number,
  low: number,
  close: number,
  provisional: boolean,
  tickHalfWidth: number,
  price: PriceScale,
  l: ChartLayout,
  ratio: number,
  theme: ChartTheme,
): void {
  const openY = l.top + price.toY(open)!;
  const closeY = l.top + price.toY(close)!;
  const highY = l.top + price.toY(high)!;
  const lowY = l.top + price.toY(low)!;
  const color = close >= open ? theme.up : theme.down;
  const sx = alignStroke(x, ratio);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1 / ratio, 1.35);
  ctx.setLineDash(provisional ? [2, 2] : []);
  line(ctx, sx, highY, sx, lowY);
  line(ctx, sx - tickHalfWidth, openY, sx, openY);
  line(ctx, sx, closeY, sx + tickHalfWidth, closeY);
  ctx.setLineDash([]);
}

function clipMain(ctx: CanvasRenderingContext2D, l: ChartLayout): void {
  ctx.beginPath(); ctx.rect(l.left, l.top, l.plotWidth, l.mainPlotHeight); ctx.clip();
}

function clipOsc(ctx: CanvasRenderingContext2D, l: ChartLayout): void {
  if (l.oscTop === null || l.oscHeight <= 0) return;
  ctx.beginPath(); ctx.rect(l.left, l.oscTop, l.plotWidth, l.oscHeight); ctx.clip();
}

function textBox(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxWidth: number, background: string, textColor: string): void {
  const width = Math.min(maxWidth, ctx.measureText(text).width + 14);
  ctx.fillStyle = background; ctx.fillRect(x, y, width, 22);
  ctx.fillStyle = textColor; ctx.textAlign = 'left'; ctx.fillText(text, x + 7, y + 15, Math.max(1, width - 12));
}

export function paintIntegrity(ctx: CanvasRenderingContext2D, l: ChartLayout, snapshot: RenderSnapshot, ratio: number, theme: ChartTheme = LIGHT_THEME): void {
  if (!snapshot.integrity || l.plotWidth <= 0 || l.mainPlotHeight <= 0) return;
  const scale = new TimeScale(snapshot.time, l.plotWidth);
  ctx.save(); clipMain(ctx, l);
  for (const annotation of snapshot.integrity.annotations) {
    const from = Math.max(l.left, l.left + scale.toX(annotation.from)!), to = Math.min(l.left + l.plotWidth, l.left + scale.toX(annotation.to)!);
    if (to <= from) continue;
    if (annotation.kind === 'recovered') { ctx.fillStyle = theme.up; ctx.fillRect(from, l.top + l.mainPlotHeight - 3, Math.max(1 / ratio, to - from), 3); continue; }
    const closure = annotation.kind === 'known-closure';
    ctx.fillStyle = closure ? theme.closureFill : theme.gapFill;
    ctx.fillRect(from, l.top, Math.max(1 / ratio, to - from), l.mainPlotHeight);
    ctx.fillStyle = closure ? theme.text : theme.gapStroke; ctx.fillRect(from, l.top, to - from, 2);
    if (to - from > 90) { ctx.font = '10px Inter, ui-sans-serif, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(closure ? 'Closed' : annotation.kind === 'suspected-gap' ? 'Suspected gap' : 'Unexplained', (from + to) / 2, l.top + 48, to - from - 6); }
  }
  ctx.restore();
}

function paintLineSeries(
  ctx: CanvasRenderingContext2D,
  pts: readonly { readonly time: number; readonly value: number | null }[],
  timeScale: TimeScale,
  priceScale: PriceScale,
  l: ChartLayout,
  color: string,
  width = 1.6,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  let started = false;
  for (const pt of pts) {
    if (pt.value === null) { started = false; continue; }
    const rx = timeScale.toX(pt.time);
    const ry = priceScale.toY(pt.value);
    if (rx === null || ry === null) continue;
    const x = l.left + rx, y = l.top + ry;
    if (!started) { ctx.moveTo(x, y); started = true; }
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

function paintBollingerIndicator(
  ctx: CanvasRenderingContext2D,
  indicator: ComputedIndicator,
  timeScale: TimeScale,
  priceScale: PriceScale,
  l: ChartLayout,
): void {
  const color = indicator.config.kind === 'bollinger' ? indicator.config.color : '#7C3AED';
  const upper: { time: number; value: number | null }[] = [];
  const lower: { time: number; value: number | null }[] = [];
  const middle: { time: number; value: number | null }[] = [];
  for (const pt of indicator.points) {
    middle.push({ time: pt.time, value: pt.value });
    upper.push({ time: pt.time, value: pt.secondary ?? null });
    lower.push({ time: pt.time, value: pt.tertiary ?? null });
  }
  // Translucent fill between upper and lower bands
  ctx.save();
  ctx.beginPath();
  let hasFill = false;
  const lowerValid: { x: number; y: number }[] = [];
  for (let i = 0; i < indicator.points.length; i++) {
    const pt = indicator.points[i]!;
    if (pt.secondary === undefined || pt.secondary === null || pt.tertiary === undefined || pt.tertiary === null) continue;
    const rx = timeScale.toX(pt.time);
    const yUp = priceScale.toY(pt.secondary);
    const yLo = priceScale.toY(pt.tertiary);
    if (rx === null || yUp === null || yLo === null) continue;
    const x = l.left + rx;
    if (!hasFill) { ctx.moveTo(x, l.top + yUp); hasFill = true; }
    else ctx.lineTo(x, l.top + yUp);
    lowerValid.push({ x, y: l.top + yLo });
  }
  if (hasFill && lowerValid.length > 1) {
    for (let i = lowerValid.length - 1; i >= 0; i--) ctx.lineTo(lowerValid[i]!.x, lowerValid[i]!.y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(124, 58, 237, 0.08)';
    ctx.fill();
  }
  ctx.restore();

  paintLineSeries(ctx, upper, timeScale, priceScale, l, color, 1.1);
  paintLineSeries(ctx, middle, timeScale, priceScale, l, color, 1.4);
  paintLineSeries(ctx, lower, timeScale, priceScale, l, color, 1.1);
}

function paintVolumeSubPlot(
  ctx: CanvasRenderingContext2D,
  indicator: ComputedIndicator,
  timeDomain: Range,
  duration: number,
  timeScale: TimeScale,
  l: ChartLayout,
  ratio: number,
  theme: ChartTheme,
): void {
  if (!indicator.available) return;
  let maxVol = 0;
  for (const pt of indicator.points) {
    const rx = timeScale.toX(pt.time + duration / 2);
    if (rx === null || rx < -20 || rx > l.plotWidth + 20) continue;
    if (pt.value !== null && pt.value > maxVol) maxVol = pt.value;
  }
  if (maxVol <= 0) return;
  const maxBarH = Math.max(12, Math.round(l.mainPlotHeight * 0.18));
  const slotW = duration / Math.max(1, timeDomain.to - timeDomain.from) * l.plotWidth;
  const w = Math.max(1 / ratio, Math.min(16, slotW * 0.68));
  const baseY = l.top + l.mainPlotHeight;
  ctx.save();
  ctx.globalAlpha = 0.28;
  for (const pt of indicator.points) {
    if (pt.value === null || pt.value <= 0) continue;
    const rx = timeScale.toX(pt.time + duration / 2);
    if (rx === null || rx + w / 2 < 0 || rx - w / 2 > l.plotWidth) continue;
    const h = Math.max(1 / ratio, (pt.value / maxVol) * maxBarH);
    ctx.fillStyle = pt.up === false ? theme.down : theme.up;
    ctx.fillRect(l.left + rx - w / 2, baseY - h, w, h);
  }
  ctx.restore();
}

function oscBoundsFor(indicator: ComputedIndicator, timeScale: TimeScale): Range {
  if (indicator.config.kind === 'rsi') return { from: 0, to: 100 };
  let min = Infinity, max = -Infinity;
  for (const pt of indicator.points) {
    const rx = timeScale.toX(pt.time);
    if (rx === null || rx < -40 || rx > 4000) continue;
    for (const v of [pt.value, pt.secondary, pt.tertiary]) {
      if (v !== null && v !== undefined && Number.isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { from: -1, to: 1 };
  if (min === max) return { from: min - 1, to: max + 1 };
  const pad = (max - min) * 0.12;
  return { from: min - pad, to: max + pad };
}

function paintOscillatorPane(
  ctx: CanvasRenderingContext2D,
  l: ChartLayout,
  snapshot: RenderSnapshot,
  timeScale: TimeScale,
  osc: ComputedIndicator,
  ratio: number,
  theme: ChartTheme,
  showGrid: boolean,
  showAxisLabels: boolean,
): void {
  if (l.oscTop === null || l.oscHeight <= 0) return;
  const top = l.oscTop;
  const h = l.oscHeight;

  ctx.save();
  ctx.strokeStyle = theme.grid;
  ctx.lineWidth = 1 / ratio;
  line(ctx, l.left, alignStroke(top - 7, ratio), l.left + l.plotWidth, alignStroke(top - 7, ratio));

  const domain = oscBoundsFor(osc, timeScale);
  const oscScale = new PriceScale(domain, h);

  if (showGrid) {
    const tickVals = osc.config.kind === 'rsi' ? [30, 50, 70] : [domain.from, 0, domain.to].filter(v => v >= domain.from && v <= domain.to);
    for (const v of tickVals) {
      const y = oscScale.toY(v);
      if (y === null) continue;
      const py = alignStroke(top + y, ratio);
      ctx.save();
      ctx.setLineDash(v === 50 || v === 0 ? [3, 3] : [2, 3]);
      ctx.strokeStyle = theme.grid;
      line(ctx, l.left, py, l.left + l.plotWidth, py);
      ctx.restore();
      if (showAxisLabels) {
        ctx.fillStyle = theme.text;
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(v.toFixed(osc.config.kind === 'rsi' ? 0 : 2), l.left + l.plotWidth + 10, py + 3, 76);
      }
    }
  }

  clipOsc(ctx, l);

  if (osc.config.kind === 'rsi') {
    const y70 = oscScale.toY(70);
    const y30 = oscScale.toY(30);
    if (y70 !== null && y30 !== null) {
      ctx.fillStyle = 'rgba(36, 105, 240, 0.05)';
      ctx.fillRect(l.left, top + y70, l.plotWidth, y30 - y70);
    }
    ctx.strokeStyle = osc.config.kind === 'rsi' ? osc.config.color : theme.accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let started = false;
    for (const pt of osc.points) {
      if (pt.value === null) { started = false; continue; }
      const rx = timeScale.toX(pt.time + snapshot.duration / 2);
      const ry = oscScale.toY(pt.value);
      if (rx === null || ry === null) continue;
      const x = l.left + rx, y = top + ry;
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else if (osc.config.kind === 'macd') {
    const yZero = oscScale.toY(0) ?? h / 2;
    const slotW = snapshot.duration / (snapshot.time.to - snapshot.time.from) * l.plotWidth;
    const barW = Math.max(1 / ratio, Math.min(12, slotW * 0.55));
    for (const pt of osc.points) {
      const hist = pt.tertiary ?? null;
      if (hist === null) continue;
      const rx = timeScale.toX(pt.time + snapshot.duration / 2);
      const ry = oscScale.toY(hist);
      if (rx === null || ry === null || rx + barW < 0 || rx - barW > l.plotWidth) continue;
      ctx.fillStyle = hist >= 0 ? 'rgba(22, 163, 74, 0.45)' : 'rgba(220, 53, 69, 0.45)';
      const topY = Math.min(top + yZero, top + ry);
      ctx.fillRect(l.left + rx - barW / 2, topY, barW, Math.max(1 / ratio, Math.abs(ry - yZero)));
    }
    const drawMacdLine = (pick: (p: typeof osc.points[number]) => number | null | undefined, stroke: string): void => {
      ctx.strokeStyle = stroke; ctx.lineWidth = 1.3; ctx.beginPath();
      let started = false;
      for (const pt of osc.points) {
        const val = pick(pt);
        if (val === null || val === undefined) { started = false; continue; }
        const rx = timeScale.toX(pt.time + snapshot.duration / 2);
        const ry = oscScale.toY(val);
        if (rx === null || ry === null) continue;
        if (!started) { ctx.moveTo(l.left + rx, top + ry); started = true; } else ctx.lineTo(l.left + rx, top + ry);
      }
      ctx.stroke();
    };
    drawMacdLine(p => p.value, osc.config.kind === 'macd' ? osc.config.color : theme.accent);
    drawMacdLine(p => p.secondary, osc.config.kind === 'macd' ? osc.config.signalColor : '#F59E0B');
  }

  ctx.font = '600 10px Inter, ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = theme.text;
  ctx.textAlign = 'left';
  const latestTxt = osc.latestValue !== null ? ` · ${osc.latestValue.toFixed(2)}` : osc.unavailableReason ? ` · ${osc.unavailableReason}` : '';
  ctx.fillText(`${osc.label}${latestTxt}`, l.left + 8, top + 12);
  ctx.restore();
}

function paintDrawingItem(
  ctx: CanvasRenderingContext2D,
  tool: AnnotationDrawingTool,
  points: readonly DrawingPoint[],
  color: string,
  textValue: string | undefined,
  duration: number,
  timeScale: TimeScale,
  priceScale: PriceScale,
  l: ChartLayout,
  ratio: number,
  theme: ChartTheme,
  selected: boolean,
): void {
  if (points.length === 0) return;
  const toScreen = (pt: DrawingPoint): { x: number; y: number } | null => {
    const rx = timeScale.toX(pt.time);
    const ry = priceScale.toY(pt.price);
    return rx === null || ry === null ? null : { x: l.left + rx, y: l.top + ry };
  };
  const screen = points.map(toScreen).filter((p): p is { x: number; y: number } => p !== null);
  if (screen.length === 0) return;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = selected ? 2 : 1.5;

  if (tool === 'hline') {
    const y = alignStroke(screen[0]!.y, ratio);
    ctx.setLineDash([5, 3]);
    line(ctx, l.left, y, l.left + l.plotWidth, y);
    ctx.setLineDash([]);
    ctx.restore();
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    textBox(ctx, priceLabel(points[0]!.price), l.left + l.plotWidth + 2, Math.max(l.top, Math.min(l.top + l.mainPlotHeight - 20, y - 10)), 88, color, '#FFFFFF');
    return;
  }

  if (tool === 'vline') {
    const x = alignStroke(screen[0]!.x, ratio);
    ctx.setLineDash([5, 3]);
    line(ctx, x, l.top, x, l.top + l.mainPlotHeight);
    ctx.setLineDash([]);
    ctx.restore();
    return;
  }

  if (tool === 'text') {
    const pt = screen[0]!;
    const msg = textValue?.trim() || 'Note';
    ctx.font = '600 11px Inter, ui-sans-serif, system-ui, sans-serif';
    const w = Math.max(40, ctx.measureText(msg).width + 14);
    ctx.fillStyle = theme.hudBg;
    ctx.fillRect(pt.x, pt.y - 20, w, 22);
    ctx.strokeStyle = color;
    ctx.strokeRect(pt.x, pt.y - 20, w, 22);
    ctx.fillStyle = theme.bright;
    ctx.textAlign = 'left';
    ctx.fillText(msg, pt.x + 7, pt.y - 5);
    ctx.restore();
    return;
  }

  if (tool === 'brush') {
    if (screen.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(screen[0]!.x, screen[0]!.y);
      for (let i = 1; i < screen.length; i++) ctx.lineTo(screen[i]!.x, screen[i]!.y);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (screen.length < 2) { ctx.restore(); return; }
  const a = screen[0]!, b = screen[1]!;

  if (tool === 'trendline') {
    line(ctx, a.x, a.y, b.x, b.y);
  } else if (tool === 'rectangle') {
    const left = Math.min(a.x, b.x), top = Math.min(a.y, b.y);
    const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
    ctx.fillStyle = 'rgba(36, 105, 240, 0.12)';
    ctx.fillRect(left, top, w, h);
    ctx.strokeRect(left, top, w, h);
  } else if (tool === 'fibonacci') {
    const levels = fibonacciLevels(points[0]!, points[1]!);
    const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x, left + 80);
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    for (const lvl of levels) {
      const ly = priceScale.toY(lvl.price);
      if (ly === null) continue;
      const py = alignStroke(l.top + ly, ratio);
      ctx.strokeStyle = lvl.ratio === 0 || lvl.ratio === 0.5 || lvl.ratio === 1 ? color : 'rgba(100, 116, 139, 0.65)';
      ctx.setLineDash(lvl.ratio === 0 || lvl.ratio === 1 ? [] : [3, 3]);
      line(ctx, left, py, right, py);
      ctx.setLineDash([]);
      ctx.fillStyle = theme.bright;
      ctx.textAlign = 'left';
      ctx.fillText(`${(lvl.ratio * 100).toFixed(1)}% (${priceLabel(lvl.price)})`, left + 4, py - 3);
    }
  } else if (tool === 'measure') {
    const left = Math.min(a.x, b.x), top = Math.min(a.y, b.y);
    const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
    const pDiff = points[1]!.price - points[0]!.price;
    const pct = points[0]!.price !== 0 ? (pDiff / points[0]!.price) * 100 : 0;
    const barsCount = Math.round(Math.abs(points[1]!.time - points[0]!.time) / Math.max(1, duration));
    const fill = pDiff >= 0 ? 'rgba(22, 163, 74, 0.14)' : 'rgba(220, 53, 69, 0.14)';
    const stroke = pDiff >= 0 ? theme.up : theme.down;
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.fillRect(left, top, w, h);
    ctx.strokeRect(left, top, w, h);
    ctx.setLineDash([4, 3]);
    line(ctx, a.x, a.y, b.x, b.y);
    ctx.setLineDash([]);
    const sign = pDiff >= 0 ? '+' : '';
    const summary = `${sign}${priceLabel(pDiff)} (${sign}${pct.toFixed(2)}%) · ${barsCount} bars`;
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    const boxW = Math.max(80, ctx.measureText(summary).width + 12);
    const bx = Math.max(l.left + 4, Math.min(l.left + l.plotWidth - boxW - 4, (left + left + w - boxW) / 2));
    const by = Math.max(l.top + 4, top - 24);
    ctx.fillStyle = stroke;
    ctx.fillRect(bx, by, boxW, 20);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.fillText(summary, bx + 6, by + 14);
  }
  ctx.restore();
}

function paintDrawingHandles(
  ctx: CanvasRenderingContext2D,
  drawing: ChartDrawing,
  timeScale: TimeScale,
  priceScale: PriceScale,
  l: ChartLayout,
  theme: ChartTheme,
): void {
  if (drawing.tool === 'brush') return;
  ctx.save();
  ctx.fillStyle = theme.background;
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 1.5;
  for (const pt of drawing.points) {
    const rx = timeScale.toX(pt.time);
    const ry = priceScale.toY(pt.price);
    if (rx === null || ry === null) continue;
    ctx.beginPath();
    ctx.arc(l.left + rx, l.top + ry, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export function paintBase(ctx: CanvasRenderingContext2D, l: ChartLayout, snapshot: RenderSnapshot, ratio: number, baseTheme: ChartTheme = LIGHT_THEME): number {
  const theme = effectiveTheme(baseTheme, snapshot.settings);
  const showGrid = snapshot.settings?.showGrid !== false;
  const showPriceLine = snapshot.settings?.showPriceLine !== false;
  const showAxisLabels = snapshot.settings?.showAxisLabels !== false;
  const chartType: ChartType = snapshot.chartType ?? snapshot.settings?.chartType ?? 'candlestick';

  ctx.clearRect(0, 0, l.width, l.height);
  ctx.fillStyle = theme.background; ctx.fillRect(0, 0, l.width, l.height);
  ctx.font = '600 12px Inter, ui-sans-serif, system-ui, sans-serif'; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  ctx.fillStyle = theme.bright;
  const typeTag = snapshot.syntheticOhlc ? '  ·  Heikin-Ashi (Synthetic)' : chartType !== 'candlestick' ? `  ·  ${chartType.toUpperCase()}` : '';
  ctx.fillText(`${snapshot.symbol}  ·  ${snapshot.timeframe}${typeTag}`, 16, 25);

  if (l.plotWidth < 30 || l.mainPlotHeight < 30) return 0;

  const time = new TimeScale(snapshot.time, l.plotWidth);
  const price = new PriceScale(snapshot.price, l.mainPlotHeight);
  const closeY = snapshot.bars.length > 0 ? price.toY(snapshot.bars.at(-1)!.close) : null;

  ctx.save(); ctx.lineWidth = 1 / ratio; ctx.strokeStyle = theme.grid;
  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
  paintIntegrity(ctx, l, snapshot, ratio, theme);

  if (snapshot.price) {
    for (const value of priceTicks(snapshot.price, Math.max(2, Math.floor(l.mainPlotHeight / 65)))) {
      const y = alignStroke(l.top + price.toY(value)!, ratio);
      if (showGrid) line(ctx, l.left, y, l.left + l.plotWidth, y);
      if (showAxisLabels && (closeY === null || Math.abs(y - l.top - closeY) >= 24 || !showPriceLine)) {
        ctx.fillStyle = theme.text; ctx.fillText(priceLabel(value), l.left + l.plotWidth + 10, y + 4, 80);
      }
    }
  }

  const count = Math.max(1, Math.floor(l.plotWidth / 115));
  for (const tick of timeTicks(snapshot.time, count)) {
    const x = alignStroke(l.left + time.toX(tick.time)!, ratio);
    if (showGrid) line(ctx, x, l.top, x, l.top + l.plotHeight);
    if (showAxisLabels) {
      ctx.fillStyle = theme.text; ctx.textAlign = x - l.left < 50 ? 'left' : l.left + l.plotWidth - x < 50 ? 'right' : 'center';
      ctx.fillText(tick.label, x, l.top + l.plotHeight + 23);
    }
  }

  ctx.textAlign = 'left';
  if (snapshot.bars.length === 0 || !snapshot.price) {
    ctx.fillStyle = theme.text; ctx.textAlign = 'center';
    ctx.fillText(snapshot.bars.length === 0 ? 'No candles in this view' : 'Price scale unavailable', l.left + l.plotWidth / 2, l.top + l.mainPlotHeight / 2);
    ctx.restore();
    return 0;
  }

  clipMain(ctx, l);

  // Volume histogram inside bottom strip of main plot when available
  for (const ind of snapshot.indicators ?? []) {
    if (ind.pane === 'volume') paintVolumeSubPlot(ctx, ind, snapshot.time, snapshot.duration, time, l, ratio, theme);
  }

  const slotWidth = snapshot.duration / (snapshot.time.to - snapshot.time.from) * l.plotWidth;
  const bodyWidth = Math.max(1 / ratio, Math.min(18, slotWidth * 0.68));
  let drawn = 0;

  if (chartType === 'line' || chartType === 'area' || chartType === 'baseline') {
    const baseline = chartType === 'baseline'
      ? (snapshot.bars[0]!.close + snapshot.bars.at(-1)!.close) / 2
      : null;
    const pts: { x: number; y: number }[] = [];
    for (const bar of snapshot.bars) {
      const rx = time.toX(bar.time + snapshot.duration / 2);
      const ry = price.toY(bar.close);
      if (rx === null || ry === null) continue;
      pts.push({ x: l.left + rx, y: l.top + ry });
      drawn++;
    }
    if (pts.length > 0) {
      if (chartType === 'area') {
        const grad = ctx.createLinearGradient(0, l.top, 0, l.top + l.mainPlotHeight);
        grad.addColorStop(0, 'rgba(36, 105, 240, 0.24)');
        grad.addColorStop(1, 'rgba(36, 105, 240, 0.02)');
        ctx.beginPath();
        ctx.moveTo(pts[0]!.x, l.top + l.mainPlotHeight);
        for (const pt of pts) ctx.lineTo(pt.x, pt.y);
        ctx.lineTo(pts.at(-1)!.x, l.top + l.mainPlotHeight);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      } else if (chartType === 'baseline' && baseline !== null) {
        const baseY = l.top + (price.toY(baseline) ?? l.mainPlotHeight / 2);
        ctx.save();
        ctx.strokeStyle = theme.text;
        ctx.setLineDash([4, 4]);
        line(ctx, l.left, alignStroke(baseY, ratio), l.left + l.plotWidth, alignStroke(baseY, ratio));
        ctx.restore();
      }
      if (chartType === 'baseline' && baseline !== null) {
        const baseY = l.top + (price.toY(baseline) ?? l.mainPlotHeight / 2);
        ctx.lineWidth = 1.75;
        for (let i = 1; i < pts.length; i++) {
          const p0 = pts[i - 1]!, p1 = pts[i]!;
          ctx.strokeStyle = p1.y <= baseY ? theme.up : theme.down;
          line(ctx, p0.x, p0.y, p1.x, p1.y);
        }
      } else {
        ctx.strokeStyle = theme.accent;
        ctx.lineWidth = 1.85;
        ctx.beginPath();
        ctx.moveTo(pts[0]!.x, pts[0]!.y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
        ctx.stroke();
      }
    }
  } else if (chartType === 'ohlc') {
    const tickHalf = Math.max(2, Math.min(7, bodyWidth * 0.52));
    for (const candle of snapshot.bars) {
      const x = l.left + time.toX(candle.time + snapshot.duration / 2)!;
      if (x + tickHalf < l.left || x - tickHalf > l.left + l.plotWidth) continue;
      drawOhlcBar(ctx, x, candle.open, candle.high, candle.low, candle.close, candle.provisional, tickHalf, price, l, ratio, theme);
      drawn++;
    }
  } else {
    const hollowUp = chartType === 'hollow';
    if (slotWidth * ratio < 0.75) {
      let bucketPixel = -1, open = 0, close = 0, high = -Infinity, low = Infinity, provisional = true, countInBucket = 0;
      const flush = (): void => {
        if (countInBucket === 0) return;
        drawCandle(ctx, l.left + (bucketPixel + 0.5) / ratio, open, high, low, close, provisional, hollowUp, bodyWidth, price, l, ratio, theme);
        drawn += countInBucket;
      };
      for (const candle of snapshot.bars) {
        const relX = time.toX(candle.time + snapshot.duration / 2)!;
        if (relX + bodyWidth / 2 < 0 || relX - bodyWidth / 2 > l.plotWidth) continue;
        const pixel = Math.floor(relX * ratio);
        if (pixel !== bucketPixel) {
          flush();
          bucketPixel = pixel; open = candle.open; close = candle.close; high = candle.high; low = candle.low; provisional = candle.provisional; countInBucket = 1;
        } else {
          close = candle.close; high = Math.max(high, candle.high); low = Math.min(low, candle.low); provisional = provisional && candle.provisional; countInBucket++;
        }
      }
      flush();
    } else {
      for (const candle of snapshot.bars) {
        const x = l.left + time.toX(candle.time + snapshot.duration / 2)!;
        if (x + bodyWidth / 2 < l.left || x - bodyWidth / 2 > l.left + l.plotWidth) continue;
        drawCandle(ctx, x, candle.open, candle.high, candle.low, candle.close, candle.provisional, hollowUp, bodyWidth, price, l, ratio, theme);
        drawn++;
      }
    }
  }

  // Price overlay indicators (SMA, EMA, Bollinger)
  const overlayShiftPoints = (pts: readonly { readonly time: number; readonly value: number | null }[]) =>
    pts.map(p => ({ time: p.time + snapshot.duration / 2, value: p.value }));

  for (const ind of snapshot.indicators ?? []) {
    if (ind.pane !== 'overlay' || !ind.available) continue;
    if (ind.config.kind === 'bollinger') {
      const shifted = {
        ...ind,
        points: ind.points.map(p => ({ ...p, time: p.time + snapshot.duration / 2 })),
      };
      paintBollingerIndicator(ctx, shifted, time, price, l);
    } else if (ind.config.kind === 'sma' || ind.config.kind === 'ema') {
      paintLineSeries(ctx, overlayShiftPoints(ind.points), time, price, l, ind.config.color, 1.5);
    }
  }

  // Committed drawings clipped to main plot
  for (const drawing of snapshot.drawings ?? []) {
    if (!drawing.visible) continue;
    paintDrawingItem(
      ctx,
      drawing.tool,
      drawing.points,
      drawing.color,
      drawing.text,
      snapshot.duration,
      time,
      price,
      l,
      ratio,
      theme,
      drawing.id === snapshot.selectedDrawingId,
    );
  }

  const last = snapshot.bars.at(-1)!;
  const lastY = l.top + price.toY(last.close)!;
  if (showPriceLine) {
    ctx.setLineDash([3, 4]); ctx.strokeStyle = last.close >= last.open ? theme.up : theme.down; line(ctx, l.left, lastY, l.left + l.plotWidth, lastY); ctx.setLineDash([]);
  }
  ctx.restore();

  if (showPriceLine && showAxisLabels) {
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    textBox(ctx, priceLabel(last.close), l.left + l.plotWidth + 2, Math.max(l.top, Math.min(l.top + l.mainPlotHeight - 22, lastY - 11)), 90, last.close >= last.open ? theme.up : theme.down, theme.tagText);
  }

  // Lower oscillator sub-pane
  const osc = (snapshot.indicators ?? []).find(ind => ind.pane === 'rsi' || ind.pane === 'macd');
  if (osc && l.oscTop !== null && l.oscHeight > 0) {
    paintOscillatorPane(ctx, l, snapshot, time, osc, ratio, theme, showGrid, showAxisLabels);
  }

  return drawn;
}

export function paintOverlay(ctx: CanvasRenderingContext2D, l: ChartLayout, snapshot: RenderSnapshot, pointer: PointerPosition | null, ratio: number, baseTheme: ChartTheme = LIGHT_THEME): void {
  const theme = effectiveTheme(baseTheme, snapshot.settings);
  const showCrosshair = snapshot.settings?.showCrosshair !== false;
  const showAxisLabels = snapshot.settings?.showAxisLabels !== false;
  ctx.clearRect(0, 0, l.width, l.height);
  if (snapshot.selection && l.plotWidth > 0 && l.mainPlotHeight > 0) {
    const scale = new TimeScale(snapshot.time, l.plotWidth), from = Math.max(l.left, l.left + scale.toX(snapshot.selection.from)!), to = Math.min(l.left + l.plotWidth, l.left + scale.toX(snapshot.selection.to)!);
    if (to > from) {
      ctx.save(); clipMain(ctx, l); ctx.fillStyle = theme.selectionFill; ctx.fillRect(from, l.top, to - from, l.mainPlotHeight);
      ctx.strokeStyle = theme.accent; ctx.lineWidth = 1 / ratio; ctx.setLineDash([4, 3]); line(ctx, alignStroke(from, ratio), l.top, alignStroke(from, ratio), l.top + l.mainPlotHeight); line(ctx, alignStroke(to, ratio), l.top, alignStroke(to, ratio), l.top + l.mainPlotHeight); ctx.restore();
    }
  }

  const time = new TimeScale(snapshot.time, l.plotWidth), price = new PriceScale(snapshot.price, l.mainPlotHeight);

  // Selected drawing anchor handles
  if (snapshot.selectedDrawingId && snapshot.price && l.plotWidth > 0 && l.mainPlotHeight > 0) {
    const selected = snapshot.drawings?.find(d => d.id === snapshot.selectedDrawingId);
    if (selected && selected.visible) {
      ctx.save(); clipMain(ctx, l);
      paintDrawingHandles(ctx, selected, time, price, l, theme);
      ctx.restore();
    }
  }

  // Active rubber-band drawing preview
  if (snapshot.draftDrawing && snapshot.price && l.plotWidth > 0 && l.mainPlotHeight > 0) {
    ctx.save(); clipMain(ctx, l);
    paintDrawingItem(
      ctx,
      snapshot.draftDrawing.tool,
      snapshot.draftDrawing.points,
      snapshot.draftDrawing.color ?? theme.accent,
      snapshot.draftDrawing.text,
      snapshot.duration,
      time,
      price,
      l,
      ratio,
      theme,
      true,
    );
    ctx.restore();
  }

  if (!showCrosshair || !pointer || l.plotWidth < 30 || l.mainPlotHeight < 30 || pointer.x < l.left || pointer.x > l.left + l.plotWidth || pointer.y < l.top || pointer.y > l.top + l.plotHeight) return;

  const at = time.toTime(pointer.x - l.left)!;
  const candle = nearestCandle(snapshot.bars, at, snapshot.duration);
  const annotation = snapshot.integrity?.annotations.find(item => at >= item.from && at < item.to && item.kind !== 'recovered');
  const x = candle ? l.left + time.toX(candle.time + snapshot.duration / 2)! : pointer.x;

  ctx.save();
  ctx.beginPath(); ctx.rect(l.left, l.top, l.plotWidth, l.plotHeight); ctx.clip();
  ctx.lineWidth = 1 / ratio; ctx.strokeStyle = theme.crosshair; ctx.setLineDash([4, 4]);
  line(ctx, alignStroke(x, ratio), l.top, alignStroke(x, ratio), l.top + l.plotHeight);
  line(ctx, l.left, alignStroke(pointer.y, ratio), l.left + l.plotWidth, alignStroke(pointer.y, ratio));
  ctx.restore();

  ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  if (pointer.y <= l.top + l.mainPlotHeight) {
    const cursorPrice = price.toPrice(pointer.y - l.top);
    if (cursorPrice !== null && showAxisLabels) {
      textBox(ctx, priceLabel(cursorPrice), l.left + l.plotWidth + 2, Math.max(l.top, Math.min(l.top + l.mainPlotHeight - 22, pointer.y - 11)), 90, theme.bright, theme.background);
    }
  } else if (l.oscTop !== null && l.oscHeight > 0 && pointer.y >= l.oscTop) {
    const osc = (snapshot.indicators ?? []).find(ind => ind.pane === 'rsi' || ind.pane === 'macd');
    if (osc && showAxisLabels) {
      const oscVal = new PriceScale(oscBoundsFor(osc, time), l.oscHeight).toPrice(pointer.y - l.oscTop);
      if (oscVal !== null) {
        textBox(ctx, oscVal.toFixed(2), l.left + l.plotWidth + 2, Math.max(l.oscTop, Math.min(l.oscTop + l.oscHeight - 22, pointer.y - 11)), 90, theme.bright, theme.background);
      }
    }
  }

  if (showAxisLabels) {
    const label = utcLabel(candle?.time ?? at, true);
    const labelWidth = Math.min(l.plotWidth, ctx.measureText(label).width + 14);
    textBox(ctx, label, Math.max(l.left, Math.min(l.left + l.plotWidth - labelWidth, x - labelWidth / 2)), l.top + l.plotHeight + 4, labelWidth, theme.bright, theme.background);
  }

  ctx.fillStyle = theme.hudBg; ctx.fillRect(l.left, l.top, l.plotWidth, snapshot.integrity ? 40 : 24);
  ctx.fillStyle = theme.bright;
  const volText = candle?.volume !== undefined ? `   V ${candle.volume.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : '';
  const summary = candle ? `O ${priceLabel(candle.open)}   H ${priceLabel(candle.high)}   L ${priceLabel(candle.low)}   C ${priceLabel(candle.close)}${volText}${candle.provisional ? '   PROVISIONAL' : ''}${snapshot.syntheticOhlc ? '   (HA)' : ''}` : annotation ? `${annotation.kind === 'known-closure' ? 'Known market closure' : annotation.kind === 'suspected-gap' ? 'Suspected gap' : 'Unexplained interval'} (${annotation.slots} slots)` : 'No candle in this interval';
  ctx.fillText(summary, l.left + 8, l.top + 16, Math.max(1, l.plotWidth - 16));
  if (snapshot.integrity) {
    const provenance = candle ? snapshot.integrity.provenance.find(item => item.time === candle.time) : undefined;
    const detail = provenance ? `${provenance.provider} / ${provenance.transport} / revision ${provenance.revision}${provenance.recoveredAt !== null ? ' / recovered' : ''}` : annotation ? `${annotation.recovery}${annotation.lastCheckedAt === null ? ' / not checked' : ' / checked ' + utcLabel(annotation.lastCheckedAt, true)}` : 'Coverage applies to observed history only';
    ctx.fillStyle = theme.text; ctx.fillText(detail, l.left + 8, l.top + 32, Math.max(1, l.plotWidth - 16));
  }
}
