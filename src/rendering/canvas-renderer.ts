import type { ChartEngine } from '../core/chart-engine';
import { TimeframeEngine } from '../core/timeframe-engine';
import { PriceScale, TimeScale } from '../core/scales';
import { EventEmitter } from '../core/event-emitter';
import { chartLayout, nearestCandle } from './chart-layout';
import {
  DEFAULT_RENDER_SETTINGS,
  paintBase,
  paintOverlay,
  resolveTheme,
  type ChartRenderSettings,
  type ChartTheme,
  type ChartThemeMode,
  type DraftDrawing,
  type PointerPosition,
  type RenderSnapshot,
} from './canvas-painter';
import { FrameScheduler, type FrameClock } from './frame-scheduler';
import type { CandleProvenance, IntegrityAnnotation, IntegritySnapshot } from '../analytics/integrity-lens';
import { isValidChartType, transformBars, type ChartType } from '../analytics/chart-types';
import { computeIndicators, validateIndicatorConfig, type ComputedIndicator, type IndicatorConfig } from '../analytics/indicators';
import type { ChartDrawing } from '../analytics/drawings';
import type { Candle, Range } from '../core/types';

export interface RenderDiagnostics {
  readonly enabled: boolean;
  readonly frameCount: number;
  readonly basePaintCount: number;
  readonly overlayPaintCount: number;
  readonly lastFrameMs: number;
  readonly medianFrameMs: number;
  readonly p95FrameMs: number;
  readonly lastUpdateToPaintMs: number;
  readonly lastDrawnCandles: number;
  readonly visibleCandles: number;
}
export interface InspectEvent {
  readonly candle: Readonly<Candle> | null;
  readonly provenance: CandleProvenance | null;
  readonly annotation: IntegrityAnnotation | null;
  readonly at: number | null;
}
export interface RendererOptions {
  readonly clock?: FrameClock;
  readonly autoResize?: boolean;
  readonly diagnostics?: boolean;
  readonly theme?: ChartThemeMode;
  readonly chartType?: ChartType;
  readonly indicators?: readonly IndicatorConfig[];
  readonly settings?: Partial<ChartRenderSettings>;
  readonly integrity?: () => IntegritySnapshot;
  readonly selection?: () => Range | null;
  readonly drawings?: () => readonly ChartDrawing[];
  readonly selectedDrawingId?: () => string | null;
  readonly onInspect?: (event: InspectEvent) => void;
}
export class CanvasRenderer {
  #root: HTMLDivElement;
  #base: HTMLCanvasElement;
  #overlay: HTMLCanvasElement;
  #baseContext: CanvasRenderingContext2D;
  #overlayContext: CanvasRenderingContext2D;
  #scheduler: FrameScheduler;
  #unsubscribe: () => void;
  #observer: ResizeObserver | null = null;
  #resolution: MediaQueryList | null = null;
  #pointer: PointerPosition | null = null;
  #snapshot: RenderSnapshot | null = null;
  #width = 0;
  #height = 0;
  #ratio = 1;
  #destroyed = false;
  #diagEnabled: boolean;
  #diagEvents = new EventEmitter<RenderDiagnostics>();
  #frameCount = 0;
  #basePaintCount = 0;
  #overlayPaintCount = 0;
  #lastFrameMs = 0;
  #frameTimes: number[] = [];
  #lastInvalidateAt: number | null = null;
  #lastUpdateToPaintMs = 0;
  #lastDrawnCandles = 0;
  #lastInspectKey = '';
  #onInspect: ((event: InspectEvent) => void) | undefined;
  #themeMode: ChartThemeMode;
  #theme: ChartTheme;
  #settings: ChartRenderSettings;
  #indicators: readonly IndicatorConfig[] = [];
  #computedIndicators: readonly ComputedIndicator[] = [];
  #draftDrawing: DraftDrawing | null = null;

  constructor(container: HTMLElement, private readonly engine: ChartEngine, options: RendererOptions = {}) {
    this.#diagEnabled = options.diagnostics === true;
    this.#onInspect = options.onInspect;
    this.#themeMode = options.theme ?? 'light';
    this.#theme = resolveTheme(this.#themeMode);
    const initialChartType = options.chartType ?? options.settings?.chartType ?? 'candlestick';
    if (!isValidChartType(initialChartType)) throw new RangeError('Invalid chart type');
    this.#settings = Object.freeze({ ...DEFAULT_RENDER_SETTINGS, ...options.settings, chartType: initialChartType });
    if (options.indicators) {
      for (const item of options.indicators) validateIndicatorConfig(item);
      this.#indicators = Object.freeze([...options.indicators]);
    }
    this.#root = document.createElement('div');
    this.#root.className = 'pulsechart-surface';
    Object.assign(this.#root.style, { position: 'relative', width: '100%', height: '100%', overflow: 'hidden' });
    this.#root.setAttribute('role', 'img');
    this.#root.setAttribute('aria-label', 'Candlestick chart. Solid candles are historical, outlined candles are provisional. Time axis is UTC.');
    this.#base = document.createElement('canvas'); this.#overlay = document.createElement('canvas');
    for (const canvas of [this.#base, this.#overlay]) {
      Object.assign(canvas.style, { position: 'absolute', inset: '0', display: 'block' });
      canvas.setAttribute('aria-hidden', 'true'); this.#root.append(canvas);
    }
    this.#base.style.pointerEvents = 'none';
    const base = this.#base.getContext('2d'), overlay = this.#overlay.getContext('2d');
    if (!base || !overlay) throw new Error('Canvas 2D is unavailable');
    this.#baseContext = base; this.#overlayContext = overlay;
    this.#scheduler = new FrameScheduler(options.clock ?? { request: callback => requestAnimationFrame(callback), cancel: id => cancelAnimationFrame(id) }, layers => {
      const start = this.#diagEnabled ? performance.now() : 0;
      const layout = chartLayout(this.#width, this.#height, this.#hasOscillator());
      const baseRedrawn = layers.has('base') || !this.#snapshot;
      if (baseRedrawn) {
        const state = this.engine.state();
        const bounds = this.engine.seriesBounds();
        const allStored = bounds ? this.engine.candlesInRange(bounds) : [];
        const visibleRaw = this.engine.visible();
        const transformedVisible = transformBars(visibleRaw, this.#settings.chartType);
        const transformedAll = this.#indicators.length > 0 && this.#settings.chartType === 'heikin-ashi'
          ? transformBars(allStored, 'heikin-ashi').bars
          : allStored;
        this.#computedIndicators = this.#indicators.length > 0 ? computeIndicators(transformedAll, this.#indicators) : [];
        const drawings = options.drawings ? options.drawings() : [];
        const selectedDrawingId = options.selectedDrawingId ? options.selectedDrawingId() : null;
        this.#snapshot = {
          bars: transformedVisible.bars,
          time: state.viewport.time,
          price: state.viewport.price,
          duration: TimeframeEngine.duration(state.timeframe),
          symbol: state.symbol,
          timeframe: state.timeframe,
          chartType: this.#settings.chartType,
          syntheticOhlc: transformedVisible.synthetic,
          indicators: this.#computedIndicators,
          drawings,
          selectedDrawingId,
          settings: this.#settings,
          ...(options.integrity ? { integrity: options.integrity() } : {}),
        };
        this.#lastDrawnCandles = paintBase(this.#baseContext, layout, this.#snapshot, this.#ratio, this.#theme);
      }
      const drawings = options.drawings ? options.drawings() : this.#snapshot?.drawings ?? [];
      const selectedDrawingId = options.selectedDrawingId ? options.selectedDrawingId() : null;
      const overlaySnapshot: RenderSnapshot = {
        ...this.#snapshot!,
        drawings,
        selectedDrawingId,
        draftDrawing: this.#draftDrawing,
        ...(options.selection ? { selection: options.selection() } : {}),
      };
      paintOverlay(this.#overlayContext, layout, overlaySnapshot, this.#pointer, this.#ratio, this.#theme);
      this.#emitInspect(overlaySnapshot, layout);
      if (this.#diagEnabled) {
        const elapsed = performance.now() - start;
        this.#frameCount++;
        if (baseRedrawn) this.#basePaintCount++;
        this.#overlayPaintCount++;
        this.#lastFrameMs = elapsed;
        this.#frameTimes.push(elapsed);
        if (this.#frameTimes.length > 64) this.#frameTimes.shift();
        if (this.#lastInvalidateAt !== null) {
          this.#lastUpdateToPaintMs = Math.max(0, performance.now() - this.#lastInvalidateAt);
          this.#lastInvalidateAt = null;
        }
        this.#diagEvents.emit(this.diagnostics());
      }
    });
    this.#unsubscribe = engine.subscribe(() => {
      if (this.#diagEnabled && this.#lastInvalidateAt === null) this.#lastInvalidateAt = performance.now();
      this.#scheduler.invalidate('base');
    });
    container.append(this.#root);
    if (options.autoResize !== false) {
      if (typeof ResizeObserver !== 'undefined') { this.#observer = new ResizeObserver(this.#onResize); this.#observer.observe(this.#root); }
      window.addEventListener('resize', this.#onResize); this.#watchResolution();
    }
    this.#onResize();
    this.#scheduler.invalidate('base');
  }

  #hasOscillator(): boolean {
    return this.#indicators.some(ind => ind.visible && (ind.kind === 'rsi' || ind.kind === 'macd'));
  }

  #emitInspect(snapshot: RenderSnapshot, l: ReturnType<typeof chartLayout>): void {
    if (!this.#onInspect) return;
    let candle: Readonly<Candle> | null = null;
    let provenance: CandleProvenance | null = null;
    let annotation: IntegrityAnnotation | null = null;
    let at: number | null = null;
    if (this.#pointer && l.plotWidth >= 30 && l.mainPlotHeight >= 30 && this.#pointer.x >= l.left && this.#pointer.x <= l.left + l.plotWidth && this.#pointer.y >= l.top && this.#pointer.y <= l.top + l.plotHeight) {
      const time = new TimeScale(snapshot.time, l.plotWidth).toTime(this.#pointer.x - l.left);
      if (time !== null) {
        at = time;
        candle = nearestCandle(snapshot.bars, time, snapshot.duration) ?? null;
        provenance = candle && snapshot.integrity ? snapshot.integrity.provenance.find(item => item.time === candle!.time) ?? null : null;
        annotation = !candle && snapshot.integrity ? snapshot.integrity.annotations.find(item => time >= item.from && time < item.to && item.kind !== 'recovered') ?? null : null;
      }
    }
    const key = `${candle?.time ?? ''}|${provenance?.revision ?? ''}|${annotation?.kind ?? ''}|${annotation?.from ?? ''}|${annotation?.recovery ?? ''}`;
    if (key === this.#lastInspectKey) return;
    this.#lastInspectKey = key;
    this.#onInspect(Object.freeze({ candle, provenance, annotation, at }));
  }

  chartType(): ChartType { return this.#settings.chartType; }
  setChartType(chartType: ChartType): void {
    if (this.#destroyed) return;
    if (!isValidChartType(chartType)) throw new RangeError('Invalid chart type');
    if (this.#settings.chartType === chartType) return;
    this.#settings = Object.freeze({ ...this.#settings, chartType });
    this.#scheduler.invalidate('base');
  }

  indicators(): readonly IndicatorConfig[] { return this.#indicators; }
  computedIndicators(): readonly ComputedIndicator[] { return this.#computedIndicators; }
  setIndicators(configs: readonly IndicatorConfig[]): void {
    if (this.#destroyed) return;
    for (const cfg of configs) validateIndicatorConfig(cfg);
    const hadOsc = this.#hasOscillator();
    this.#indicators = Object.freeze([...configs]);
    const hasOsc = this.#hasOscillator();
    if (hadOsc !== hasOsc && this.#width > 0 && this.#height > 0) {
      const l = chartLayout(this.#width, this.#height, hasOsc);
      this.engine.resize(l.plotWidth, l.mainPlotHeight);
    }
    this.#scheduler.invalidate('base');
  }

  renderSettings(): ChartRenderSettings { return this.#settings; }
  setRenderSettings(partial: Partial<ChartRenderSettings>): void {
    if (this.#destroyed) return;
    if (partial.chartType !== undefined && !isValidChartType(partial.chartType)) throw new RangeError('Invalid chart type');
    this.#settings = Object.freeze({ ...this.#settings, ...partial });
    this.#scheduler.invalidate('base');
  }

  setDraftDrawing(draft: DraftDrawing | null): void {
    if (this.#destroyed) return;
    this.#draftDrawing = draft ? Object.freeze({ ...draft, points: Object.freeze([...draft.points]) }) : null;
    this.#scheduler.invalidate('overlay');
  }

  setDiagnostics(enabled: boolean): void {
    if (this.#destroyed) return;
    this.#diagEnabled = Boolean(enabled);
    if (!this.#diagEnabled) {
      this.#frameTimes = [];
      this.#lastInvalidateAt = null;
    }
    this.#diagEvents.emit(this.diagnostics());
  }
  diagnostics(): RenderDiagnostics {
    const sorted = [...this.#frameTimes].sort((a, b) => a - b);
    const pick = (q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0;
    return Object.freeze({
      enabled: this.#diagEnabled,
      frameCount: this.#frameCount,
      basePaintCount: this.#basePaintCount,
      overlayPaintCount: this.#overlayPaintCount,
      lastFrameMs: Number(this.#lastFrameMs.toFixed(3)),
      medianFrameMs: Number(pick(0.5).toFixed(3)),
      p95FrameMs: Number(pick(0.95).toFixed(3)),
      lastUpdateToPaintMs: Number(this.#lastUpdateToPaintMs.toFixed(3)),
      lastDrawnCandles: this.#lastDrawnCandles,
      visibleCandles: this.#snapshot?.bars.length ?? 0,
    });
  }
  subscribeDiagnostics(listener: (stats: RenderDiagnostics) => void): () => void { return this.#diagEvents.subscribe(listener); }
  setCrosshairAtTime(time: number | null): void {
    if (this.#destroyed) return;
    if (time === null) { this.setCrosshair(null); return; }
    const l = this.layout;
    const state = this.engine.state();
    const duration = TimeframeEngine.duration(state.timeframe);
    const x = new TimeScale(state.viewport.time, l.plotWidth).toX(time + duration / 2);
    const bars = this.engine.candlesInRange({ from: time, to: time + duration });
    const close = bars[0]?.close ?? state.viewport.price?.from;
    const y = close !== undefined ? new PriceScale(state.viewport.price, l.mainPlotHeight).toY(close) : l.mainPlotHeight / 2;
    if (x === null || y === null) { this.setCrosshair(null); return; }
    this.setCrosshair({ x: l.left + Math.max(0, Math.min(l.plotWidth, x)), y: l.top + Math.max(0, Math.min(l.mainPlotHeight, y)) });
  }
  #watchResolution(): void {
    this.#resolution?.removeEventListener('change', this.#onResolution);
    this.#resolution = typeof window.matchMedia === 'function' ? window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`) : null;
    this.#resolution?.addEventListener('change', this.#onResolution);
  }
  #onResolution = (): void => { if (!this.#destroyed) { this.#watchResolution(); this.#onResize(); } };
  #onResize = (): void => {
    if (this.#destroyed) return;
    const rect = this.#root.getBoundingClientRect(); this.resize(rect.width, rect.height);
  };
  get surface(): HTMLElement { return this.#root; }
  get layout() { return chartLayout(this.#width, this.#height, this.#hasOscillator()); }
  theme(): ChartThemeMode { return this.#themeMode; }
  setTheme(mode: ChartThemeMode): void {
    if (this.#destroyed) return;
    const next = resolveTheme(mode);
    if (this.#themeMode === mode) return;
    this.#themeMode = mode;
    this.#theme = next;
    this.#scheduler.invalidate('base');
  }
  invalidateBase(): void { this.#scheduler.invalidate('base'); }
  invalidateIntegrity(): void { this.#scheduler.invalidate('base'); }
  invalidateOverlay(): void { this.#scheduler.invalidate('overlay'); }
  setCrosshair(pointer: PointerPosition | null): void {
    if (this.#destroyed) return;
    if (pointer && ![pointer.x, pointer.y].every(Number.isFinite)) throw new RangeError('Invalid crosshair');
    this.#pointer = pointer ? Object.freeze({ ...pointer }) : null; this.#scheduler.invalidate('overlay');
  }
  resize(width: number, height: number, pixelRatio = window.devicePixelRatio || 1): void {
    if (this.#destroyed) return;
    const layout = chartLayout(width, height, this.#hasOscillator());
    if (!Number.isFinite(pixelRatio) || pixelRatio <= 0) throw new RangeError('Invalid pixel ratio');
    const ratio = Math.min(pixelRatio, 4, 8192 / Math.max(1, width), 8192 / Math.max(1, height), Math.sqrt(16000000 / Math.max(1, width * height)));
    if (this.#width === width && this.#height === height && this.#ratio === ratio) return;
    this.#width = width; this.#height = height; this.#ratio = ratio;
    for (const canvas of [this.#base, this.#overlay]) {
      canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    }
    this.#baseContext.setTransform(ratio, 0, 0, ratio, 0, 0); this.#overlayContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.#pointer = null; this.engine.resize(layout.plotWidth, layout.mainPlotHeight); this.#scheduler.invalidate('base');
  }
  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true; this.#unsubscribe(); this.#scheduler.destroy(); this.#diagEvents.destroy();
    this.#observer?.disconnect(); this.#observer = null;
    this.#resolution?.removeEventListener('change', this.#onResolution); this.#resolution = null;
    window.removeEventListener('resize', this.#onResize);
    this.#root.remove();
    this.#base.width = this.#base.height = this.#overlay.width = this.#overlay.height = 0;
    this.#snapshot = null; this.#pointer = null; this.#frameTimes = []; this.#lastInspectKey = ''; this.#onInspect = undefined;
    this.#indicators = []; this.#computedIndicators = []; this.#draftDrawing = null;
  }
}
