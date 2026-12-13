import type { ChartEngine } from '../core/chart-engine';
import { TimeframeEngine } from '../core/timeframe-engine';
import { chartLayout } from './chart-layout';
import { paintBase, paintOverlay, type PointerPosition, type RenderSnapshot } from './canvas-painter';
import { FrameScheduler, type FrameClock } from './frame-scheduler';
import type { IntegritySnapshot } from '../analytics/integrity-lens';
import type { Range } from '../core/types';

export interface RendererOptions { readonly clock?: FrameClock; readonly autoResize?: boolean; readonly integrity?: () => IntegritySnapshot; readonly selection?: () => Range | null }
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
  constructor(container: HTMLElement, private readonly engine: ChartEngine, options: RendererOptions = {}) {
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
      if (layers.has('base') || !this.#snapshot) {
        const state = this.engine.state();
        this.#snapshot = { bars: this.engine.visible(), time: state.viewport.time, price: state.viewport.price, duration: TimeframeEngine.duration(state.timeframe), symbol: state.symbol, timeframe: state.timeframe, ...(options.integrity ? { integrity: options.integrity() } : {}) };
        paintBase(this.#baseContext, chartLayout(this.#width, this.#height), this.#snapshot, this.#ratio);
      }
      paintOverlay(this.#overlayContext, chartLayout(this.#width, this.#height), { ...this.#snapshot, ...(options.selection ? { selection: options.selection() } : {}) }, this.#pointer, this.#ratio);
    });
    this.#unsubscribe = engine.subscribe(() => this.#scheduler.invalidate('base'));
    container.append(this.#root);
    if (options.autoResize !== false) {
      if (typeof ResizeObserver !== 'undefined') { this.#observer = new ResizeObserver(this.#onResize); this.#observer.observe(this.#root); }
      window.addEventListener('resize', this.#onResize); this.#watchResolution();
    }
    this.#onResize();
    this.#scheduler.invalidate('base');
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
  get layout() { return chartLayout(this.#width, this.#height); }
  invalidateIntegrity(): void { this.#scheduler.invalidate('base'); }
  invalidateOverlay(): void { this.#scheduler.invalidate('overlay'); }
  setCrosshair(pointer: PointerPosition | null): void {
    if (this.#destroyed) return;
    if (pointer && ![pointer.x, pointer.y].every(Number.isFinite)) throw new RangeError('Invalid crosshair');
    this.#pointer = pointer ? Object.freeze({ ...pointer }) : null; this.#scheduler.invalidate('overlay');
  }
  resize(width: number, height: number, pixelRatio = window.devicePixelRatio || 1): void {
    if (this.#destroyed) return;
    const layout = chartLayout(width, height);
    if (!Number.isFinite(pixelRatio) || pixelRatio <= 0) throw new RangeError('Invalid pixel ratio');
    // Two surfaces, approximately 32M total backing pixels, at most 8192 per dimension.
    const ratio = Math.min(pixelRatio, 4, 8192 / Math.max(1, width), 8192 / Math.max(1, height), Math.sqrt(16000000 / Math.max(1, width * height)));
    if (this.#width === width && this.#height === height && this.#ratio === ratio) return;
    this.#width = width; this.#height = height; this.#ratio = ratio;
    for (const canvas of [this.#base, this.#overlay]) {
      canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    }
    this.#baseContext.setTransform(ratio, 0, 0, ratio, 0, 0); this.#overlayContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.#pointer = null; this.engine.resize(layout.plotWidth, layout.plotHeight); this.#scheduler.invalidate('base');
  }
  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true; this.#unsubscribe(); this.#scheduler.destroy();
    this.#observer?.disconnect(); this.#observer = null;
    this.#resolution?.removeEventListener('change', this.#onResolution); this.#resolution = null;
    window.removeEventListener('resize', this.#onResize);
    this.#root.remove();
    this.#base.width = this.#base.height = this.#overlay.width = this.#overlay.height = 0;
    this.#snapshot = null; this.#pointer = null;
  }
}
