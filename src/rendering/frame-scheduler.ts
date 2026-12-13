export type DirtyLayer = 'base' | 'overlay';
export interface FrameClock {
  request(callback: () => void): number;
  cancel(id: number): void;
}
/** One pending frame per renderer. No work is scheduled while idle. */
export class FrameScheduler {
  #pending: number | null = null;
  #dirty = new Set<DirtyLayer>();
  #destroyed = false;
  constructor(private readonly clock: FrameClock, private readonly draw: (layers: ReadonlySet<DirtyLayer>) => void) {}
  invalidate(layer: DirtyLayer): void {
    if (this.#destroyed) return;
    this.#dirty.add(layer);
    if (this.#pending !== null) return;
    this.#pending = this.clock.request(() => {
      this.#pending = null;
      if (this.#destroyed) return;
      const dirty = new Set(this.#dirty);
      this.#dirty.clear();
      this.draw(dirty);
    });
  }
  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    if (this.#pending !== null) this.clock.cancel(this.#pending);
    this.#pending = null;
    this.#dirty.clear();
  }
}
