import type { ChartEngine } from '../core/chart-engine';
import { TimeframeEngine } from '../core/timeframe-engine';
import type { Range } from '../core/types';
import type { CanvasRenderer } from '../rendering/canvas-renderer';
import type { PointerPosition } from '../rendering/canvas-painter';
import { dragRange, pinchRange, zoomRange } from './navigation';
import { TimeScale } from '../core/scales';

export type InteractionMode = 'pan' | 'inspect' | 'range';
export type WheelZoom = 'modifier' | 'always' | 'off';
export interface InteractionOptions { readonly wheelZoom?: WheelZoom }
interface Gesture { readonly range: Range; readonly points: readonly PointerPosition[] }

export class InteractionController {
  #surface: HTMLElement;
  #points = new Map<number, PointerPosition>();
  #gesture: Gesture | null = null;
  #dragging = false;
  #mode: InteractionMode = 'pan';
  #wheel: WheelZoom;
  #destroyed = false;
  #unsubscribe: () => void;
  #rangeStart: number | null = null;
  #zoomTargetSpan: number | null = null;
  #zoomAnchor = 0.5;
  #zoomPointer: PointerPosition | null = null;
  #zoomRaf: number | null = null;
  #zoomLastAt = 0;
  #applyingZoom = false;
  constructor(private readonly engine: ChartEngine, private readonly renderer: CanvasRenderer, options: InteractionOptions = {}, private readonly onRange?: (bounds: Range | null) => void) {
    if (options.wheelZoom !== undefined && !['modifier', 'always', 'off'].includes(options.wheelZoom)) throw new RangeError('Invalid wheel zoom mode');
    this.#surface = renderer.surface;
    this.#wheel = options.wheelZoom ?? 'modifier';
    this.#surface.tabIndex = 0;
    this.#surface.style.touchAction = 'pan-y';
    this.#surface.style.cursor = 'crosshair';
    this.#surface.setAttribute('aria-label', 'Candlestick chart. Drag horizontally to pan. Control or Command plus wheel to zoom. Arrow keys pan, plus and minus zoom, End follows latest data. UTC time.');
    this.#surface.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight + - End Escape');
    this.#surface.addEventListener('pointerdown', this.#down);
    this.#surface.addEventListener('pointermove', this.#move);
    this.#surface.addEventListener('pointerup', this.#up);
    this.#surface.addEventListener('pointercancel', this.#cancelPointer);
    this.#surface.addEventListener('lostpointercapture', this.#cancelPointer);
    this.#surface.addEventListener('pointerleave', this.#leave);
    this.#surface.addEventListener('wheel', this.#onWheel, { passive: false });
    this.#surface.addEventListener('keydown', this.#key);
    window.addEventListener('blur', this.#cancel);
    let size = engine.state().viewport;
    this.#unsubscribe = engine.subscribe(event => {
      const next = engine.state().viewport;
      if (!this.#applyingZoom && (event.kind === 'viewport' || event.kind === 'reset')) this.#stopZoom();
      if (event.kind === 'reset' || next.width !== size.width || next.height !== size.height) this.#cancel();
      size = next;
    });
  }
  #position(event: { clientX: number; clientY: number }): PointerPosition {
    const rect = this.#surface.getBoundingClientRect(), l = this.renderer.layout;
    return { x: (event.clientX - rect.left) * l.width / Math.max(1, rect.width), y: (event.clientY - rect.top) * l.height / Math.max(1, rect.height) };
  }
  #inside(point: PointerPosition): boolean {
    const l = this.renderer.layout;
    return l.plotWidth > 0 && l.plotHeight > 0 && point.x >= l.left && point.x <= l.left + l.plotWidth && point.y >= l.top && point.y <= l.top + l.plotHeight;
  }
  #limits(): readonly [number, number] { const d = TimeframeEngine.duration(this.engine.state().timeframe); return [d * 2, d * 10000]; }
  #rebase(): void { this.#dragging = false; this.#gesture = this.#points.size ? { range: this.engine.state().viewport.time, points: [...this.#points.values()] } : null; }
  #down = (event: PointerEvent): void => {
    if (this.#destroyed || (event.pointerType === 'mouse' && event.button !== 0) || this.#points.size >= 2) return;
    this.#stopZoom();
    const point = this.#position(event);
    if (!this.#inside(point)) return;
    this.#surface.focus({ preventScroll: true });
    this.#points.set(event.pointerId, point);
    this.#surface.setPointerCapture(event.pointerId);
    this.#rebase(); this.renderer.setCrosshair(point);
    if (this.#mode === 'range' && this.#points.size === 1) { this.engine.followLive(false); const l = this.renderer.layout; this.#rangeStart = new TimeScale(this.engine.state().viewport.time, l.plotWidth).toTime(point.x - l.left); }
    else if (this.#points.size > 1) this.#rangeStart = null;
  };
  #move = (event: PointerEvent): void => {
    if (this.#destroyed) return;
    const point = this.#position(event);
    if (!this.#points.has(event.pointerId)) { if (event.pointerType !== 'touch') this.renderer.setCrosshair(this.#inside(point) ? point : null); return; }
    this.#points.set(event.pointerId, point);
    if (!this.#gesture) return;
    const points = [...this.#points.values()], initial = this.#gesture.points, l = this.renderer.layout;
    if (points.length === 2 && initial.length === 2) {
      const a = initial[0]!, b = initial[1]!, c = points[0]!, d = points[1]!;
      const oldDistance = Math.abs(b.x - a.x), distance = Math.abs(d.x - c.x);
      if (oldDistance < 8 || distance < 8) return;
      const [minimum, maximum] = this.#limits();
      this.engine.setViewport(pinchRange(this.#gesture.range, (a.x + b.x) / 2 - l.left, (c.x + d.x) / 2 - l.left, oldDistance, distance, l.plotWidth, minimum, maximum));
      this.renderer.setCrosshair(null);
    } else if (this.#mode === 'range') { if (this.#dragging || Math.abs(point.x - initial[0]!.x) >= 4) { this.#dragging = true; this.#select(point); } }
    else if (this.#mode === 'inspect') this.renderer.setCrosshair(this.#inside(point) ? point : null);
    else if (this.#dragging || Math.abs(point.x - initial[0]!.x) >= 4) {
      this.#dragging = true;
      this.engine.setViewport(dragRange(this.#gesture.range, point.x - initial[0]!.x, l.plotWidth)); this.renderer.setCrosshair(null);
    }
  };
  #release(id: number): void {
    this.#points.delete(id);
    if (this.#surface.hasPointerCapture(id)) this.#surface.releasePointerCapture(id);
  }
  #up = (event: PointerEvent): void => { if (!this.#points.has(event.pointerId)) return; if (this.#mode === 'range' && this.#points.size === 1) this.#select(this.#position(event)); this.#release(event.pointerId); this.#rangeStart = null; this.#rebase(); };
  #cancelPointer = (event: PointerEvent): void => { if (!this.#points.has(event.pointerId)) return; this.#release(event.pointerId); this.#rebase(); this.renderer.setCrosshair(null); };
  #leave = (): void => { if (this.#points.size === 0) this.renderer.setCrosshair(null); };
  #cancel = (): void => { this.#stopZoom(); for (const id of [...this.#points.keys()]) this.#release(id); this.#gesture = null; this.#rangeStart = null; this.renderer.setCrosshair(null); };
  #stopZoom(): void {
    if (this.#zoomRaf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.#zoomRaf);
    this.#zoomRaf = null;
    this.#zoomTargetSpan = null;
    this.#zoomPointer = null;
  }
  #applyZoomViewport(anchorFraction: number, factor: number, minimum: number, maximum: number): void {
    this.#applyingZoom = true;
    try {
      this.engine.setViewport(zoomRange(this.engine.state().viewport.time, anchorFraction, factor, minimum, maximum));
    } finally {
      this.#applyingZoom = false;
    }
  }
  #stepZoom = (now: number): void => {
    this.#zoomRaf = null;
    if (this.#destroyed || this.#zoomTargetSpan === null) return;
    const view = this.engine.state().viewport.time;
    const currentSpan = view.to - view.from;
    const [minimum, maximum] = this.#limits();
    const targetSpan = Math.max(minimum, Math.min(maximum, this.#zoomTargetSpan));
    const ratio = targetSpan / currentSpan;
    if (Math.abs(1 - ratio) < 0.001) {
      this.#applyZoomViewport(this.#zoomAnchor, ratio, minimum, maximum);
      if (this.#zoomPointer) this.renderer.setCrosshair(this.#zoomPointer);
      this.#stopZoom();
      return;
    }
    const dt = Math.max(4, Math.min(48, this.#zoomLastAt ? now - this.#zoomLastAt : 16));
    this.#zoomLastAt = now;
    const alpha = 1 - Math.exp(-dt / 55);
    const stepFactor = Math.exp(Math.log(ratio) * alpha);
    this.#applyZoomViewport(this.#zoomAnchor, stepFactor, minimum, maximum);
    if (this.#zoomPointer) this.renderer.setCrosshair(this.#zoomPointer);
    this.#zoomRaf = requestAnimationFrame(this.#stepZoom);
  };
  #startSmoothZoom(anchorFraction: number, factor: number, pointer: PointerPosition | null): void {
    const view = this.engine.state().viewport.time;
    const currentSpan = view.to - view.from;
    const [minimum, maximum] = this.#limits();
    const baseSpan = this.#zoomTargetSpan ?? currentSpan;
    const targetSpan = Math.max(minimum, Math.min(maximum, baseSpan * factor));
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || typeof requestAnimationFrame !== 'function') {
      this.#stopZoom();
      this.#applyZoomViewport(anchorFraction, targetSpan / currentSpan, minimum, maximum);
      if (pointer) this.renderer.setCrosshair(pointer);
      return;
    }
    if (Math.abs(1 - targetSpan / currentSpan) < 0.001) {
      this.#stopZoom();
      this.#applyZoomViewport(anchorFraction, targetSpan / currentSpan, minimum, maximum);
      if (pointer) this.renderer.setCrosshair(pointer);
      return;
    }
    this.#zoomTargetSpan = targetSpan;
    this.#zoomAnchor = anchorFraction;
    this.#zoomPointer = pointer;
    const immediateRatio = Math.exp(Math.log(targetSpan / currentSpan) * 0.25);
    this.#applyZoomViewport(anchorFraction, immediateRatio, minimum, maximum);
    if (pointer) this.renderer.setCrosshair(pointer);
    if (this.#zoomRaf === null) {
      this.#zoomLastAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.#zoomRaf = requestAnimationFrame(this.#stepZoom);
    }
  }
  #select(point: PointerPosition): void {
    if (this.#rangeStart === null) return;
    const l = this.renderer.layout, x = Math.max(0, Math.min(l.plotWidth, point.x - l.left));
    const at = new TimeScale(this.engine.state().viewport.time, l.plotWidth).toTime(x);
    if (at === null) return;
    this.onRange?.({ from: Math.min(this.#rangeStart, at), to: Math.max(this.#rangeStart, at) + 1 }); this.renderer.setCrosshair(null);
  }
  #onWheel = (event: WheelEvent): void => {
    if (this.#destroyed || this.#wheel === 'off' || (this.#wheel === 'modifier' && !event.ctrlKey && !event.metaKey)) return;
    const point = this.#position(event), l = this.renderer.layout;
    if (!this.#inside(point) || !Number.isFinite(event.deltaY)) return;
    event.preventDefault();
    if (this.#points.size > 0) this.#cancel();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? l.plotHeight : 1);
    const factor = Math.exp(Math.max(-0.7, Math.min(0.7, delta * 0.002)));
    this.#startSmoothZoom((point.x - l.left) / l.plotWidth, factor, point);
  };
  #key = (event: KeyboardEvent): void => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const state = this.engine.state(), span = state.viewport.time.to - state.viewport.time.from;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { this.#stopZoom(); this.engine.pan((event.key === 'ArrowLeft' ? -1 : 1) * span * 0.15); }
    else if (['+', '=', '-', '_'].includes(event.key)) this.zoom(event.key === '+' || event.key === '=' ? 0.8 : 1.25);
    else if (event.key === 'End') { this.#stopZoom(); this.engine.followLive(true); }
    else if (event.key === 'Escape') { this.#cancel(); this.onRange?.(null); }
    else return;
    event.preventDefault();
  };
  zoom(factor: number): void {
    if (this.#destroyed) return;
    if (!Number.isFinite(factor) || factor <= 0) throw new RangeError('Invalid zoom');
    if (this.#points.size > 0) this.#cancel();
    this.#startSmoothZoom(0.5, factor, null);
  }
  setMode(mode: InteractionMode): void { if (!['pan', 'inspect', 'range'].includes(mode)) throw new RangeError('Invalid interaction mode'); this.#cancel(); this.#mode = mode; }
  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true; this.#cancel(); this.#unsubscribe();
    this.#surface.removeEventListener('pointerdown', this.#down); this.#surface.removeEventListener('pointermove', this.#move);
    this.#surface.removeEventListener('pointerup', this.#up); this.#surface.removeEventListener('pointercancel', this.#cancelPointer);
    this.#surface.removeEventListener('lostpointercapture', this.#cancelPointer); this.#surface.removeEventListener('pointerleave', this.#leave);
    this.#surface.removeEventListener('wheel', this.#onWheel); this.#surface.removeEventListener('keydown', this.#key); window.removeEventListener('blur', this.#cancel);
  }
}
