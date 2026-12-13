import { timestamp, type Timeframe } from '../core/types';

export type InteractionMode = 'pan' | 'inspect' | 'range';
export type DrawingTool =
  | 'crosshair'
  | 'pan'
  | 'range'
  | 'trendline'
  | 'hline'
  | 'vline'
  | 'rectangle'
  | 'fibonacci'
  | 'measure'
  | 'brush'
  | 'text';

export type AnnotationDrawingTool = Exclude<DrawingTool, 'crosshair' | 'pan' | 'range'>;

export interface DrawingPoint {
  readonly time: number;
  readonly price: number;
}

export interface ChartDrawing {
  readonly id: string;
  readonly tool: AnnotationDrawingTool;
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly points: readonly DrawingPoint[];
  readonly color: string;
  readonly locked: boolean;
  readonly visible: boolean;
  readonly text?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface NewDrawingInput {
  readonly id?: string;
  readonly tool: AnnotationDrawingTool;
  readonly symbol: string;
  readonly timeframe: Timeframe;
  readonly points: readonly DrawingPoint[];
  readonly color?: string;
  readonly locked?: boolean;
  readonly visible?: boolean;
  readonly text?: string;
  readonly at?: number;
}

export interface DrawingsSnapshot {
  readonly tool: DrawingTool;
  readonly magnet: boolean;
  readonly lockedAll: boolean;
  readonly hiddenAll: boolean;
  readonly selectedId: string | null;
  readonly count: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly items: readonly ChartDrawing[];
}

export interface HitTestMatch {
  readonly id: string;
  readonly handleIndex: number | null;
}

const FIBONACCI_LEVELS: readonly number[] = Object.freeze([0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]);

export function validateDrawingPoint(point: DrawingPoint): DrawingPoint {
  timestamp(Math.round(point.time));
  if (!Number.isFinite(point.price)) throw new RangeError('Drawing price must be finite');
  return Object.freeze({ time: Math.round(point.time), price: point.price });
}

export function isAnnotationTool(tool: DrawingTool): tool is AnnotationDrawingTool {
  return tool !== 'crosshair' && tool !== 'pan' && tool !== 'range';
}

export function fibonacciLevels(p1: DrawingPoint, p2: DrawingPoint): readonly Readonly<{ ratio: number; price: number }>[] {
  const span = p2.price - p1.price;
  return Object.freeze(
    FIBONACCI_LEVELS.map(ratio => Object.freeze({ ratio, price: p2.price - span * ratio })),
  );
}

export function distanceToSegmentPx(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 0.0001) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestDrawings(
  drawings: readonly ChartDrawing[],
  pointerX: number,
  pointerY: number,
  toX: (time: number) => number | null,
  toY: (price: number) => number | null,
  tolerancePx = 8,
): HitTestMatch | null {
  for (let i = drawings.length - 1; i >= 0; i--) {
    const drawing = drawings[i]!;
    if (!drawing.visible || drawing.points.length === 0) continue;

    const coords = drawing.points
      .map(pt => ({ x: toX(pt.time), y: toY(pt.price) }))
      .filter((pt): pt is { x: number; y: number } => pt.x !== null && pt.y !== null);
    if (coords.length === 0) continue;

    if (drawing.tool !== 'brush') {
      for (let h = 0; h < coords.length; h++) {
        const pt = coords[h]!;
        if (Math.hypot(pointerX - pt.x, pointerY - pt.y) <= tolerancePx + 2) {
          return Object.freeze({ id: drawing.id, handleIndex: h });
        }
      }
    }

    if (drawing.tool === 'hline') {
      if (Math.abs(pointerY - coords[0]!.y) <= tolerancePx) {
        return Object.freeze({ id: drawing.id, handleIndex: null });
      }
    } else if (drawing.tool === 'vline') {
      if (Math.abs(pointerX - coords[0]!.x) <= tolerancePx) {
        return Object.freeze({ id: drawing.id, handleIndex: null });
      }
    } else if (drawing.tool === 'text') {
      const pt = coords[0]!;
      if (pointerX >= pt.x - 4 && pointerX <= pt.x + 140 && pointerY >= pt.y - 20 && pointerY <= pt.y + 8) {
        return Object.freeze({ id: drawing.id, handleIndex: null });
      }
    } else if (drawing.tool === 'trendline' && coords.length >= 2) {
      if (distanceToSegmentPx(pointerX, pointerY, coords[0]!.x, coords[0]!.y, coords[1]!.x, coords[1]!.y) <= tolerancePx) {
        return Object.freeze({ id: drawing.id, handleIndex: null });
      }
    } else if ((drawing.tool === 'rectangle' || drawing.tool === 'measure' || drawing.tool === 'fibonacci') && coords.length >= 2) {
      const a = coords[0]!;
      const b = coords[1]!;
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x, b.x);
      const top = Math.min(a.y, b.y);
      const bottom = Math.max(a.y, b.y);
      if (pointerX >= left - tolerancePx && pointerX <= right + tolerancePx && pointerY >= top - tolerancePx && pointerY <= bottom + tolerancePx) {
        return Object.freeze({ id: drawing.id, handleIndex: null });
      }
    } else if (drawing.tool === 'brush') {
      for (let s = 1; s < coords.length; s++) {
        const a = coords[s - 1]!;
        const b = coords[s]!;
        if (distanceToSegmentPx(pointerX, pointerY, a.x, a.y, b.x, b.y) <= tolerancePx) {
          return Object.freeze({ id: drawing.id, handleIndex: null });
        }
      }
    }
  }
  return null;
}

/**
 * Pure domain-coordinate drawing store with bounded undo/redo history.
 * Coordinates are stored exclusively as UTC timestamps and prices for resolution-independent fidelity.
 */
export class DrawingManager {
  #items: ChartDrawing[] = [];
  #undoStack: (readonly ChartDrawing[])[] = [];
  #redoStack: (readonly ChartDrawing[])[] = [];
  #tool: DrawingTool = 'pan';
  #magnet = false;
  #lockedAll = false;
  #hiddenAll = false;
  #selectedId: string | null = null;
  #nextId = 1;
  readonly #maxHistory = 50;

  #pushUndo(): void {
    this.#undoStack.push(Object.freeze([...this.#items]));
    if (this.#undoStack.length > this.#maxHistory) this.#undoStack.shift();
    this.#redoStack = [];
  }

  state(symbol?: string): DrawingsSnapshot {
    const filtered = symbol === undefined ? this.#items : this.#items.filter(item => item.symbol === symbol);
    const items = this.#hiddenAll ? [] : filtered;
    return Object.freeze({
      tool: this.#tool,
      magnet: this.#magnet,
      lockedAll: this.#lockedAll,
      hiddenAll: this.#hiddenAll,
      selectedId: this.#selectedId,
      count: filtered.length,
      canUndo: this.#undoStack.length > 0,
      canRedo: this.#redoStack.length > 0,
      items: Object.freeze(items),
    });
  }

  visibleFor(symbol: string): readonly ChartDrawing[] {
    if (this.#hiddenAll) return Object.freeze([]);
    return Object.freeze(this.#items.filter(item => item.symbol === symbol && item.visible));
  }

  all(): readonly ChartDrawing[] {
    return Object.freeze([...this.#items]);
  }

  setTool(tool: DrawingTool): void {
    this.#tool = tool;
  }

  setMagnet(enabled: boolean): void {
    this.#magnet = Boolean(enabled);
  }

  setLockedAll(locked: boolean): void {
    this.#lockedAll = Boolean(locked);
  }

  setHiddenAll(hidden: boolean): void {
    this.#hiddenAll = Boolean(hidden);
  }

  select(id: string | null): void {
    this.#selectedId = id && this.#items.some(item => item.id === id) ? id : null;
  }

  add(input: NewDrawingInput): ChartDrawing {
    const pts = input.points.map(validateDrawingPoint);
    if (pts.length === 0) throw new RangeError('Drawing requires at least one point');
    const at = input.at ?? 0;
    const id = input.id?.trim() || `drw-${this.#nextId++}`;
    this.#pushUndo();
    const drawing: ChartDrawing = Object.freeze({
      id,
      tool: input.tool,
      symbol: input.symbol,
      timeframe: input.timeframe,
      points: Object.freeze(pts),
      color: input.color ?? '#2469F0',
      locked: input.locked ?? false,
      visible: input.visible ?? true,
      ...(input.text === undefined ? {} : { text: input.text }),
      createdAt: at,
      updatedAt: at,
    });
    this.#items.push(drawing);
    this.#selectedId = id;
    return drawing;
  }

  recordHistoryCheckpoint(): void {
    this.#pushUndo();
  }

  updatePoints(id: string, points: readonly DrawingPoint[], at = 0): ChartDrawing | null {
    if (this.#lockedAll) return null;
    const idx = this.#items.findIndex(item => item.id === id);
    if (idx < 0) return null;
    const existing = this.#items[idx]!;
    if (existing.locked) return existing;
    const next: ChartDrawing = Object.freeze({
      ...existing,
      points: Object.freeze(points.map(validateDrawingPoint)),
      updatedAt: at,
    });
    this.#items[idx] = next;
    return next;
  }

  moveBy(id: string, deltaTime: number, deltaPrice: number, at = 0): ChartDrawing | null {
    if (this.#lockedAll) return null;
    const existing = this.#items.find(item => item.id === id);
    if (!existing || existing.locked) return existing ?? null;
    return this.updatePoints(
      id,
      existing.points.map(pt => ({ time: Math.round(pt.time + deltaTime), price: pt.price + deltaPrice })),
      at,
    );
  }

  remove(id: string): boolean {
    if (this.#lockedAll) return false;
    const idx = this.#items.findIndex(item => item.id === id);
    if (idx < 0) return false;
    if (this.#items[idx]!.locked) return false;
    this.#pushUndo();
    this.#items.splice(idx, 1);
    if (this.#selectedId === id) this.#selectedId = null;
    return true;
  }

  removeSelected(): boolean {
    if (!this.#selectedId) return false;
    return this.remove(this.#selectedId);
  }

  clear(symbol?: string): number {
    if (this.#lockedAll) return 0;
    const toRemove = symbol === undefined
      ? this.#items.filter(item => !item.locked)
      : this.#items.filter(item => item.symbol === symbol && !item.locked);
    if (toRemove.length === 0) return 0;
    this.#pushUndo();
    const removeIds = new Set(toRemove.map(item => item.id));
    this.#items = this.#items.filter(item => !removeIds.has(item.id));
    if (this.#selectedId && removeIds.has(this.#selectedId)) this.#selectedId = null;
    return toRemove.length;
  }

  undo(): boolean {
    const prev = this.#undoStack.pop();
    if (!prev) return false;
    this.#redoStack.push(Object.freeze([...this.#items]));
    this.#items = [...prev];
    if (this.#selectedId && !this.#items.some(item => item.id === this.#selectedId)) {
      this.#selectedId = null;
    }
    return true;
  }

  redo(): boolean {
    const next = this.#redoStack.pop();
    if (!next) return false;
    this.#undoStack.push(Object.freeze([...this.#items]));
    this.#items = [...next];
    if (this.#selectedId && !this.#items.some(item => item.id === this.#selectedId)) {
      this.#selectedId = null;
    }
    return true;
  }

  restore(items: readonly ChartDrawing[]): void {
    this.#items = items.map(item => Object.freeze({
      ...item,
      points: Object.freeze(item.points.map(validateDrawingPoint)),
    }));
    let maxNumeric = 0;
    for (const item of this.#items) {
      const m = /^drw-(\d+)$/.exec(item.id);
      if (m) maxNumeric = Math.max(maxNumeric, Number(m[1]));
    }
    this.#nextId = Math.max(this.#nextId, maxNumeric + 1);
    this.#undoStack = [];
    this.#redoStack = [];
    this.#selectedId = null;
  }

  destroy(): void {
    this.#items = [];
    this.#undoStack = [];
    this.#redoStack = [];
    this.#selectedId = null;
  }
}
