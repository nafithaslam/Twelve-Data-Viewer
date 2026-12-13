/** Snapshot dispatch. Removed listeners are skipped, newly added listeners wait for the next emit.
 * Listener exceptions are returned after delivery, so committed state stays committed. */
export class EventEmitter<T> {
  #listeners = new Set<(event: T) => void>();
  #destroyed = false;
  subscribe(listener: (event: T) => void): () => void {
    if (this.#destroyed) throw new Error('Emitter destroyed');
    // Each subscription has independent identity, even for the same function.
    const wrapper = (value: T): void => listener(value);
    this.#listeners.add(wrapper);
    return () => { this.#listeners.delete(wrapper); };
  }
  emit(event: T): readonly unknown[] {
    const errors: unknown[] = [];
    for (const listener of [...this.#listeners]) {
      if (!this.#listeners.has(listener)) continue;
      try { listener(event); } catch (error) { errors.push(error); }
    }
    return Object.freeze(errors);
  }
  get size(): number { return this.#listeners.size; }
  destroy(): void { this.#destroyed = true; this.#listeners.clear(); }
}
