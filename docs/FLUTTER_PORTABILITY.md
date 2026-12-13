# Flutter & Dart Portability Guide

PulseChart keeps all financial state, series storage, scale math, integrity tracking, range analytics, and agent context generation in pure, DOM-free ES2022 modules (`src/core` and `src/analytics`), compiled independently under `tsconfig.core.json` and `tsconfig.analytics.json` with `"lib": ["ES2022"], "types": []`.

## 1. Layer Mapping (TypeScript → Dart / Flutter)

| PulseChart Module | Responsibility | Flutter / Dart Target |
|---|---|---|
| `src/core/types.ts` | Safe integer UTC ms timestamps, `Candle`, `PriceEvent`, `Range`, `Timeframe` | Immutable Dart `@immutable` / `const` classes with `int` epoch-ms and `final` fields |
| `src/core/timeframe-engine.ts` | Half-open UTC bucket math (`1min`, `5min`, `15min`, `1h`) and lower-to-higher aggregation | Pure Dart utility class using `~/ duration` integer division (`floor` equivalent) |
| `src/core/series-store.ts` | Bounded sorted candle store, `O(log n)` binary search, `O(1)` amortized front eviction | Dart `List<Candle>` + head index (`_head`) + `List.unmodifiable(...)` |
| `src/core/candle-aggregator.ts` | Event-time tick ordering, sequence tie-breaking, duplicate/ambiguous detection, forming seeds | Pure Dart `Map<int, List<PriceEvent>>` + `Map<String, PriceEvent>` ID index |
| `src/core/scales.ts` & `viewport.ts` | Linear `TimeScale`, auto-padded `PriceScale`, anchor-preserving `ViewportManager` | Pure Dart double math feeding `CustomPainter` layout sizes |
| `src/core/chart-engine.ts` | State machine coordinator, frozen snapshots, `EventEmitter` listener isolation | Dart `ChangeNotifier` or `StreamController` wrapper over the pure state engine |
| `src/analytics/*` | `IntegrityLens`, `RangeIntelligence`, `buildAgentSnapshot` | Pure Dart analytics package with injected `DateTime.now().millisecondsSinceEpoch` |
| `src/rendering/*` | `CanvasRenderer`, `CanvasPainter`, `FrameScheduler`, `chartLayout` | Flutter `CustomPainter` (`shouldRepaint`) + `RenderObject` / `Ticker` coalescing |
| `src/interaction/*` | `InteractionController`, `dragRange`, `pinchRange`, `zoomRange` | Flutter `GestureDetector` / `ScaleGestureRecognizer` + `Focus` / `Shortcuts` |
| `src/data/*` | `DataSession` HTTP/WebSocket adapter | Dart `http` + `web_socket_channel` calling the same backend gateway |

## 2. Deterministic Replay Parity Contract

To verify a future Flutter port against this TypeScript core without guesswork:

1. Feed identical UTC millisecond `loadHistory` arrays, `PriceEvent` sequences (including out-of-order, duplicate, and unsequenced tie events), `seedProvisional`, `reconcile`, and `setTimeframe` calls.
2. Assert identical `Candle` outputs (`time`, `open`, `high`, `low`, `close`, `provisional`, `source`, `incomplete`), identical `TickResult.status` (`updated`, `duplicate`, `ambiguous`, `reconcile`), and identical `ViewportSnapshot` bounds across `pan`, `zoom`, `resize`, and `eviction`.
3. Assert identical `IntegritySnapshot` coverage counts, annotation intervals, and `RangeSummary` metrics/null reasons using the shared research fixture (`[100, absent, 110]` → return `+10%`, risk `null`; then `[100, 80, 110]` → close drawdown `20%`, revision `2`).
