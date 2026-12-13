import { range, type Range } from '../core/types';

export function zoomRange(initial: Range, anchorFraction: number, factor: number, minimum: number, maximum: number): Readonly<Range> {
  if (![anchorFraction, factor, minimum, maximum].every(Number.isFinite) || factor <= 0 || minimum <= 0 || maximum < minimum) throw new RangeError('Invalid zoom');
  const old = range(initial), span = old.to - old.from;
  const next = Math.max(minimum, Math.min(maximum, span * factor));
  const anchor = old.from + span * anchorFraction;
  return range({ from: anchor - next * anchorFraction, to: anchor + next * (1 - anchorFraction) });
}
export function dragRange(initial: Range, deltaX: number, width: number): Readonly<Range> {
  if (!Number.isFinite(deltaX) || !Number.isFinite(width) || width <= 0) throw new RangeError('Invalid drag');
  const old = range(initial), delta = -deltaX / width * (old.to - old.from);
  return range({ from: old.from + delta, to: old.to + delta });
}
export function pinchRange(initial: Range, startMid: number, currentMid: number, startDistance: number, distance: number, width: number, minimum: number, maximum: number): Readonly<Range> {
  if (![startMid, currentMid, startDistance, distance, width].every(Number.isFinite) || width <= 0 || startDistance <= 0 || distance <= 0) throw new RangeError('Invalid pinch');
  const next = zoomRange(initial, startMid / width, startDistance / distance, minimum, maximum);
  const offset = (startMid - currentMid) / width * (next.to - next.from);
  return range({ from: next.from + offset, to: next.to + offset });
}
