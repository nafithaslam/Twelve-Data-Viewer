import { type Candle, type Timeframe, timestamp, validateCandle } from './types';

const durations: Readonly<Record<Timeframe, number>> = Object.freeze({ '1min': 60000, '5min': 300000, '15min': 900000, '1h': 3600000 });
export class TimeframeEngine {
  static duration(frame: Timeframe): number {
    const value = durations[frame];
    if (value === undefined) throw new RangeError('Unsupported timeframe');
    return value;
  }
  static bucket(time: number, frame: Timeframe, origin = 0): number {
    timestamp(time); timestamp(origin);
    const d = this.duration(frame), offset = time - origin;
    timestamp(offset);
    const start = origin + Math.floor(offset / d) * d;
    timestamp(start); timestamp(start + d);
    return start;
  }
  static aggregate(input: readonly Candle[], source: Timeframe, target: Timeframe): readonly Candle[] {
    const small = this.duration(source), large = this.duration(target);
    if (large < small || large % small !== 0) throw new RangeError('Cannot derive finer history');
    const sorted = [...input].sort((a, b) => a.time - b.time);
    const groups = new Map<number, Candle[]>();
    sorted.forEach((c, i) => {
      validateCandle(c);
      if (c.time !== this.bucket(c.time, source) || sorted[i - 1]?.time === c.time) throw new RangeError('Unaligned or duplicate history');
      const start = this.bucket(c.time, target);
      const group = groups.get(start) ?? []; group.push(c); groups.set(start, group);
    });
    return Object.freeze([...groups].map(([time, bars]) => {
      const volume = bars.every(c => c.volume !== undefined) ? bars.reduce((sum, c) => sum + c.volume!, 0) : undefined;
      const c: Candle = { time, open: bars[0]!.open, close: bars.at(-1)!.close, high: Math.max(...bars.map(b => b.high)), low: Math.min(...bars.map(b => b.low)), provisional: bars.some(b => b.provisional), source: 'aggregate', incomplete: bars.length !== large / small || bars.some(b => b.incomplete === true), ...(volume === undefined ? {} : { volume }) };
      validateCandle(c); return Object.freeze(c);
    }));
  }
}
