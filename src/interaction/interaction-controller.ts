import type { ChartEngine } from '../core/chart-engine';
import { TimeframeEngine } from '../core/timeframe-engine';
import type { Range } from '../core/types';
import type { CanvasRenderer } from '../rendering/canvas-renderer';
import type { PointerPosition } from '../rendering/canvas-painter';
import { nearestCandle } from '../rendering/chart-layout';
import { dragRange, pinchRange, zoomRange } from './navigation';
import { PriceScale, TimeScale } from '../core/scales';
import {
  DrawingManager,
  hitTestDrawings,
  isAnnotationTool,
  type AnnotationDrawingTool,
  type ChartDrawing,
  type DrawingPoint,
} from '../analytics/drawings';

export type InteractionMode = 'pan' | 'inspect' | 'range';
export type WheelZoom = 'modifier' | 'always' | 'off';
export interface InteractionOptions {
  readonly wheelZoom?: WheelZoom;
  readonly drawings?: DrawingManager;
  readonly onDrawingsChange?: () => void;
  readonly onTextRequest?: (point: DrawingPoint, commit: (text: string) => void) => void;
}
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

  #drawings: DrawingManager | null;
  #onDrawingsChange: (() => void) | undefined;
  #onTextRequest: InteractionOptions['onTextRequest'] | undefined;
  #draftTool: AnnotationDrawingTool | null = null;
  #draftPoints: DrawingPoint[] = [];
  #draftPointerMoved = false;
  #dragDrawingId: string | null = null;
  #dragHandleIndex: number | null = null;
  #dragStartDomain: DrawingPoint | null = null;
  #dragInitialDrawing: ChartDrawing | null = null;
  #dragCheckpointRecorded = false;

  constructor(
    private readonly engine: ChartEngine,
    private readonly renderer: CanvasRenderer,
    options: InteractionOptions = {},
    private readonly onRange?: (bounds: Range | null) => void,
  ) {
    if (options.wheelZoom !== undefined && !['modifier', 'always', 'off'].includes(options.wheelZoom)) throw new RangeError('Invalid wheel zoom mode');
    this.#surface = renderer.surface;
    this.#wheel = options.wheelZoom ?? 'modifier';
    this.#drawings = options.drawings ?? null;
    this.#onDrawingsChange = options.onDrawingsChange;
    this.#onTextRequest = options.onTextRequest;
    this.#surface.tabIndex = 0;
    this.#surface.style.touchAction = 'pan-y';
    this.#surface.style.cursor = 'crosshair';
    this.#surface.setAttribute('aria-label', 'Candlestick chart. Drag horizontally to pan. Control or Command plus wheel to zoom. Arrow keys pan, plus and minus zoom, End follows latest data. UTC time.');
    this.#surface.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight + - End Escape Delete');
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
    return l.plotWidth > 0 && l.mainPlotHeight > 0 && point.x >= l.left && point.x <= l.left + l.plotWidth && point.y >= l.top && point.y <= l.top + l.plotHeight;
  }

  #insideMain(point: PointerPosition): boolean {
    const l = this.renderer.layout;
    return l.plotWidth > 0 && l.mainPlotHeight > 0 && point.x >= l.left && point.x <= l.left + l.plotWidth && point.y >= l.top && point.y <= l.top + l.mainPlotHeight;
  }

  #pointToDomain(point: PointerPosition, applyMagnet: boolean): DrawingPoint | null {
    const l = this.renderer.layout;
    const state = this.engine.state();
    if (!state.viewport.price || l.plotWidth <= 0 || l.mainPlotHeight <= 0) return null;
    const timeScale = new TimeScale(state.viewport.time, l.plotWidth);
    const priceScale = new PriceScale(state.viewport.price, l.mainPlotHeight);
    const rx = Math.max(0, Math.min(l.plotWidth, point.x - l.left));
    const ry = Math.max(0, Math.min(l.mainPlotHeight, point.y - l.top));
    const time = timeScale.toTime(rx);
    const price = priceScale.toPrice(ry);
    if (time === null || price === null) return null;
    if (!applyMagnet) return { time: Math.round(time), price };

    const duration = TimeframeEngine.duration(state.timeframe);
    const bar = nearestCandle(this.engine.visible(), time, duration);
    if (!bar) return { time: Math.round(time), price };
    const candidates = [bar.open, bar.high, bar.low, bar.close];
    let snappedPrice = price;
    let bestDist = Infinity;
    for (const candidate of candidates) {
      const cy = priceScale.toY(candidate);
      if (cy === null) continue;
      const d = Math.abs(cy - ry);
      if (d < bestDist) { bestDist = d; snappedPrice = candidate; }
    }
    return { time: Math.round(bar.time + duration / 2), price: snappedPrice };
  }

  #hitTest(point: PointerPosition) {
    if (!this.#drawings || !this.#insideMain(point)) return null;
    const l = this.renderer.layout;
    const state = this.engine.state();
    if (!state.viewport.price) return null;
    const timeScale = new TimeScale(state.viewport.time, l.plotWidth);
    const priceScale = new PriceScale(state.viewport.price, l.mainPlotHeight);
    const visibleDrawings = this.#drawings.visibleFor(state.symbol);
    return hitTestDrawings(
      visibleDrawings,
      point.x,
      point.y,
      t => {
        const x = timeScale.toX(t);
        return x === null ? null : l.left + x;
      },
      p => {
        const y = priceScale.toY(p);
        return y === null ? null : l.top + y;
      },
      9,
    );
  }

  #clearDraft(): void {
    this.#draftTool = null;
    this.#draftPoints = [];
    this.#draftPointerMoved = false;
    this.renderer.setDraftDrawing(null);
  }

  #limits(): readonly [number, number] { const d = TimeframeEngine.duration(this.engine.state().timeframe); return [d * 2, d * 10000]; }
  #rebase(): void { this.#dragging = false; this.#gesture = this.#points.size ? { range: this.engine.state().viewport.time, points: [...this.#points.values()] } : null; }

  #down = (event: PointerEvent): void => {
    if (this.#destroyed || (event.pointerType === 'mouse' && event.button !== 0) || this.#points.size >= 2) return;
    this.#stopZoom();
    const point = this.#position(event);
    if (!this.#inside(point)) return;
    this.#surface.focus({ preventScroll: true });

    const state = this.engine.state();
    const tool = this.#drawings?.state(state.symbol).tool ?? 'pan';
    const magnet = this.#drawings?.state(state.symbol).magnet ?? false;

    // 1. Active annotation drawing workflow
    if (this.#drawings && isAnnotationTool(tool) && this.#points.size === 0 && this.#insideMain(point)) {
      const domainPt = this.#pointToDomain(point, magnet);
      if (!domainPt) return;

      if (tool === 'hline' || tool === 'vline') {
        this.#drawings.add({ tool, symbol: state.symbol, timeframe: state.timeframe, points: [domainPt], at: Date.now() });
        this.renderer.invalidateBase();
        this.#onDrawingsChange?.();
        return;
      }

      if (tool === 'text') {
        const commit = (text: string): void => {
          const clean = text.trim();
          if (!clean || !this.#drawings || this.#destroyed) return;
          this.#drawings.add({ tool: 'text', symbol: state.symbol, timeframe: state.timeframe, points: [domainPt], text: clean, at: Date.now() });
          this.renderer.invalidateBase();
          this.#onDrawingsChange?.();
        };
        if (this.#onTextRequest) this.#onTextRequest(domainPt, commit);
        else commit('Note');
        return;
      }

      // Click-move-click second anchor completion for 2-point tools
      if (this.#draftTool === tool && this.#draftPoints.length === 1) {
        this.#drawings.add({
          tool,
          symbol: state.symbol,
          timeframe: state.timeframe,
          points: [this.#draftPoints[0]!, domainPt],
          at: Date.now(),
        });
        this.#clearDraft();
        this.renderer.invalidateBase();
        this.#onDrawingsChange?.();
        return;
      }

      this.#points.set(event.pointerId, point);
      this.#surface.setPointerCapture(event.pointerId);
      this.#draftTool = tool;
      this.#draftPoints = [domainPt];
      this.#draftPointerMoved = false;
      this.renderer.setDraftDrawing({ tool, points: [domainPt] });
      return;
    }

    // 2. Hit test existing drawings in Pan / Crosshair / Inspect mode before chart pan
    if (this.#drawings && this.#mode !== 'range' && this.#points.size === 0 && this.#insideMain(point)) {
      const hit = this.#hitTest(point);
      if (hit) {
        const snapshot = this.#drawings.state(state.symbol);
        const item = snapshot.items.find(d => d.id === hit.id) ?? null;
        this.#drawings.select(hit.id);
        this.renderer.invalidateBase();
        this.renderer.invalidateOverlay();
        this.#onDrawingsChange?.();
        const domainPt = this.#pointToDomain(point, false);
        if (item && !item.locked && !snapshot.lockedAll && domainPt) {
          this.#points.set(event.pointerId, point);
          this.#surface.setPointerCapture(event.pointerId);
          this.#dragDrawingId = item.id;
          this.#dragHandleIndex = hit.handleIndex;
          this.#dragStartDomain = domainPt;
          this.#dragInitialDrawing = item;
          this.#dragCheckpointRecorded = false;
          return;
        }
        return;
      } else if (this.#drawings.state(state.symbol).selectedId !== null) {
        this.#drawings.select(null);
        this.renderer.invalidateOverlay();
        this.#onDrawingsChange?.();
      }
    }

    // 3. Existing navigation / range selection
    this.#points.set(event.pointerId, point);
    this.#surface.setPointerCapture(event.pointerId);
    this.#rebase(); this.renderer.setCrosshair(point);
    if (this.#mode === 'range' && this.#points.size === 1) { this.engine.followLive(false); const l = this.renderer.layout; this.#rangeStart = new TimeScale(this.engine.state().viewport.time, l.plotWidth).toTime(point.x - l.left); }
    else if (this.#points.size > 1) this.#rangeStart = null;
  };

  #move = (event: PointerEvent): void => {
    if (this.#destroyed) return;
    const point = this.#position(event);
    const state = this.engine.state();
    const magnet = this.#drawings?.state(state.symbol).magnet ?? false;

    // Live click-move-click draft preview when mouse moves cleanly without button down
    if (!this.#points.has(event.pointerId) && this.#draftTool && this.#draftPoints.length === 1) {
      const domainPt = this.#pointToDomain(point, magnet);
      if (domainPt) {
        this.renderer.setDraftDrawing({ tool: this.#draftTool, points: [this.#draftPoints[0]!, domainPt] });
      }
      if (event.pointerType !== 'touch') this.renderer.setCrosshair(this.#inside(point) ? point : null);
      return;
    }

    if (!this.#points.has(event.pointerId)) { if (event.pointerType !== 'touch') this.renderer.setCrosshair(this.#inside(point) ? point : null); return; }

    // Active drag creation for brush / 2-point drawing
    if (this.#draftTool && this.#drawings) {
      const firstPt = this.#points.get(event.pointerId)!;
      if (Math.hypot(point.x - firstPt.x, point.y - firstPt.y) >= 4) this.#draftPointerMoved = true;
      const domainPt = this.#pointToDomain(point, this.#draftTool === 'brush' ? false : magnet);
      if (domainPt) {
        if (this.#draftTool === 'brush') {
          this.#draftPoints.push(domainPt);
          this.renderer.setDraftDrawing({ tool: 'brush', points: this.#draftPoints });
        } else {
          this.renderer.setDraftDrawing({ tool: this.#draftTool, points: [this.#draftPoints[0]!, domainPt] });
        }
      }
      this.renderer.setCrosshair(this.#inside(point) ? point : null);
      return;
    }

    // Active drag-move / handle-resize on existing selected drawing
    if (this.#dragDrawingId && this.#dragInitialDrawing && this.#dragStartDomain && this.#drawings) {
      const domainPt = this.#pointToDomain(point, this.#dragHandleIndex !== null && magnet);
      if (!domainPt) return;
      if (!this.#dragCheckpointRecorded) {
        this.#drawings.recordHistoryCheckpoint();
        this.#dragCheckpointRecorded = true;
      }
      if (this.#dragHandleIndex !== null) {
        const updated = this.#dragInitialDrawing.points.map((pt, i) => (i === this.#dragHandleIndex ? domainPt : pt));
        this.#drawings.updatePoints(this.#dragDrawingId, updated, Date.now());
      } else {
        const dTime = domainPt.time - this.#dragStartDomain.time;
        const dPrice = domainPt.price - this.#dragStartDomain.price;
        const updated = this.#dragInitialDrawing.points.map(pt => ({ time: Math.round(pt.time + dTime), price: pt.price + dPrice }));
        this.#drawings.updatePoints(this.#dragDrawingId, updated, Date.now());
      }
      this.renderer.invalidateBase();
      this.renderer.invalidateOverlay();
      return;
    }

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

  #up = (event: PointerEvent): void => {
    if (!this.#points.has(event.pointerId)) return;
    const point = this.#position(event);
    const state = this.engine.state();
    const magnet = this.#drawings?.state(state.symbol).magnet ?? false;

    if (this.#draftTool && this.#drawings) {
      this.#release(event.pointerId);
      if (this.#draftTool === 'brush') {
        if (this.#draftPoints.length >= 2) {
          this.#drawings.add({ tool: 'brush', symbol: state.symbol, timeframe: state.timeframe, points: this.#draftPoints, at: Date.now() });
          this.renderer.invalidateBase();
          this.#onDrawingsChange?.();
        }
        this.#clearDraft();
        return;
      }
      if (this.#draftPointerMoved) {
        const endPt = this.#pointToDomain(point, magnet);
        if (endPt) {
          this.#drawings.add({
            tool: this.#draftTool,
            symbol: state.symbol,
            timeframe: state.timeframe,
            points: [this.#draftPoints[0]!, endPt],
            at: Date.now(),
          });
          this.renderer.invalidateBase();
          this.#onDrawingsChange?.();
        }
        this.#clearDraft();
      }
      return;
    }

    if (this.#dragDrawingId) {
      this.#release(event.pointerId);
      const changed = this.#dragCheckpointRecorded;
      this.#dragDrawingId = null;
      this.#dragHandleIndex = null;
      this.#dragStartDomain = null;
      this.#dragInitialDrawing = null;
      this.#dragCheckpointRecorded = false;
      if (changed) this.#onDrawingsChange?.();
      return;
    }

    if (this.#mode === 'range' && this.#points.size === 1) this.#select(point);
    this.#release(event.pointerId); this.#rangeStart = null; this.#rebase();
  };

  #cancelPointer = (event: PointerEvent): void => {
    if (!this.#points.has(event.pointerId)) return;
    this.#release(event.pointerId);
    this.#dragDrawingId = null;
    this.#dragHandleIndex = null;
    this.#dragStartDomain = null;
    this.#dragInitialDrawing = null;
    this.#dragCheckpointRecorded = false;
    this.#rebase();
    this.renderer.setCrosshair(null);
  };

  #leave = (): void => { if (this.#points.size === 0) this.renderer.setCrosshair(null); };

  #cancel = (): void => {
    this.#stopZoom();
    this.#clearDraft();
    this.#dragDrawingId = null;
    this.#dragHandleIndex = null;
    this.#dragStartDomain = null;
    this.#dragInitialDrawing = null;
    this.#dragCheckpointRecorded = false;
    for (const id of [...this.#points.keys()]) this.#release(id);
    this.#gesture = null; this.#rangeStart = null; this.renderer.setCrosshair(null);
  };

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
    if (this.#destroyed) return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && this.#drawings) {
      const lower = event.key.toLowerCase();
      if (lower === 'z' && !event.shiftKey) {
        if (this.#drawings.undo()) { this.renderer.invalidateBase(); this.renderer.invalidateOverlay(); this.#onDrawingsChange?.(); }
        event.preventDefault();
        return;
      }
      if (lower === 'y' || (lower === 'z' && event.shiftKey)) {
        if (this.#drawings.redo()) { this.renderer.invalidateBase(); this.renderer.invalidateOverlay(); this.#onDrawingsChange?.(); }
        event.preventDefault();
        return;
      }
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const state = this.engine.state(), span = state.viewport.time.to - state.viewport.time.from;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { this.#stopZoom(); this.engine.pan((event.key === 'ArrowLeft' ? -1 : 1) * span * 0.15); }
    else if (['+', '=', '-', '_'].includes(event.key)) this.zoom(event.key === '+' || event.key === '=' ? 0.8 : 1.25);
    else if (event.key === 'End') { this.#stopZoom(); this.engine.followLive(true); }
    else if (event.key === 'Delete' || event.key === 'Backspace') {
      if (this.#drawings?.removeSelected()) {
        this.renderer.invalidateBase(); this.renderer.invalidateOverlay(); this.#onDrawingsChange?.();
        event.preventDefault();
        return;
      }
      return;
    } else if (event.key === 'Escape') {
      this.#cancel();
      this.onRange?.(null);
      if (this.#drawings) {
        this.#drawings.select(null);
        this.#drawings.setTool('pan');
        this.renderer.invalidateOverlay();
        this.#onDrawingsChange?.();
      }
    } else return;
    event.preventDefault();
  };

  zoom(factor: number): void {
    if (this.#destroyed) return;
    if (!Number.isFinite(factor) || factor <= 0) throw new RangeError('Invalid zoom');
    if (this.#points.size > 0) this.#cancel();
    this.#startSmoothZoom(0.5, factor, null);
  }
  mode(): InteractionMode { return this.#mode; }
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
