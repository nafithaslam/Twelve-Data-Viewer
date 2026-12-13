import { expect, it } from 'vitest';
import { SeriesStore, type Candle } from '../src/index';

it.each(['false', 0, null])('rejects invalid incomplete metadata from JavaScript (%j) before replacing history', incomplete => {
  const store = new SeriesStore();
  const valid: Candle = { time: 0, open: 10, high: 12, low: 8, close: 11, provisional: false, source: 'history' };
  store.load([valid]);
  const malformed = { ...valid, time: 60000, incomplete } as unknown as Candle;
  expect(() => store.load([malformed])).toThrow(RangeError);
  expect(store.snapshot()).toEqual([valid]);
});
