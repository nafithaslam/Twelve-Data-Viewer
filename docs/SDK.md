# PulseChart SDK

PulseChart 0.1.0 is a reusable financial charting library with a private preview package. No registry publication is performed. The official brief is preserved in README.hackathon.md. The SDK has zero runtime package dependencies. ws is a development dependency used only by the repository's optional Node gateway.

## Distributions and installation

Run npm ci and npm run build. dist/sdk contains ES module entry points and their shared chunks, a self-contained pulsechart.iife.js, and TypeScript declarations under types. Keep ES entry points and chunks together. No stylesheet or frontend framework is required by the chart itself. Give the container an explicit height.

The package exports pulsechart for the browser SDK, pulsechart/core for the portable core, pulsechart/analytics for integrity/range computation, pulsechart/data for normalized transport, and pulsechart/iife for the classic-script artifact. The package uses ES modules and explicit exports. A CommonJS distribution is not supplied. Declaration imports have explicit .js specifiers for NodeNext TypeScript consumers, and the portable core/analytics declarations compile without browser types.

Run npm pack to create a local tarball. The package allowlist includes SDK artifacts, built examples, source examples and selected documentation. It excludes credentials, raw AI transcripts, server code, tests, development logs and verification screenshots. The gateway is a separate repository tool and is not imported by the browser SDK. Public publication and license selection remain user decisions.

### TypeScript or bundled ES module use

```ts
import { createChart, type Candle } from 'pulsechart';

const chart = createChart(document.querySelector<HTMLElement>('#chart')!, {
  symbol: 'BTC/USD', timeframe: '1min', capacity: 10000,
  schedule: { kind: 'continuous' },
});
// Explicit synthetic fixture, not market observations
const history: readonly Candle[] = [100, 80, 110].map((close, index) => ({
  time: index * 60000, open: close, high: close + 2, low: close - 2,
  close, source: 'history', provisional: false,
}));
chart.loadHistory(history);
chart.setViewport({ from: history[0]!.time, to: history.at(-1)!.time + 60000 });
// Later, on host disposal
chart.destroy();
```

For provider observations, connect the local gateway with chart.connectData instead. See the complete executable examples in examples and dist/examples.

### Plain HTML

```html
<div id="chart" style="height:340px"></div>
<script type="module">
  import { createChart } from './sdk/index.js';
  const chart = createChart(document.querySelector('#chart'), { symbol: 'BTC/USD' });
  window.addEventListener('pagehide', () => chart.destroy(), { once: true });
</script>
```

For a classic script, load sdk/pulsechart.iife.js and call PulseChart.createChart. Only the public API namespace is global. Keep chart handles and arrays in host closures. Never place a provider API key in either browser integration.

## Public operations

| Export / Import / Theme | Behavior |
|---|---|
| createChart(container, options) | Owns an independent core, Canvas renderer, interaction controller and analytics services. Options include symbol, timeframe, storage/correction limits, padding, schedule, diagnostics and `theme` (`'light'` default or `'dark'`). |
| loadHistory(candles, context?) | Replaces history after validation and clears the prior range selection. Closed candles need aligned Unix millisecond starts, valid OHLC, source history and provisional false. |
| reconcile(candles, context?) | Merges authoritative closed bars, retaining unrelated provisional bars and selected timestamps. |
| push(priceEvent, context?) | Applies an event-time-aware live price and returns updated, duplicate, ambiguous or reconcile. No volume is inferred. |
| seedProvisional(candle, observedAt) | Supplies a forming snapshot with an explicit observation cutoff. It stays provisional/incomplete. |
| setTimeframe(frame, history, context?) | Atomically replaces the resolution while preserving the inspection window. Clears range analysis. With a connected session use session.setTimeframe to fetch provider history. |
| reset(symbol, timeframe?) | Disposes the owned session, clears data/evidence/selection and resets the schedule to Unknown. |
| state() | Returns a frozen symbol, interval, configuration, viewport and size snapshot. |
| setViewport(range), pan(milliseconds), zoom(factor) | Navigates in elapsed time. Zoom factors below one zoom in. |
| followLive(enabled?) | Aligns to the latest interval when enabled. Historical inspection otherwise remains fixed. |
| resize(width, height, pixelRatio?) | Sizes logical and backing surfaces without changing selected timestamps or historical time bounds. Auto-resize normally handles the container. |
| setInteractionMode(mode) | Chooses pan, inspect or range. Wheel zoom defaults to Control/Command modifier. |
| subscribe(listener) | Subscribes to core change metadata and returns an unsubscribe function. |
| setMarketSchedule(schedule) | Supplies Unknown, Continuous or explicit session windows with a coverage window. |
| integrity(options?), provenanceAt(time) | Reads frozen coverage, annotations and per-candle metadata. |
| subscribeIntegrity(listener) | Notifies integrity changes. The listener can request a current snapshot. |
| recoverIntegrityGap(range?) | Requests the first visible gap or an explicit range through an owned DataSession. Empty replies remain unresolved. |
| selectRange(range) | Snaps to real candle intervals. Returns false without changing selection when no candles intersect. |
| selectedRange(), rangeAnalysis(options?) | Reads fixed selected bounds and a quality-aware statistical summary. |
| subscribeRange(listener), clearRange() | Observes or clears selection/analysis. |
| exportRangeJSON(options?) | Returns a versioned immutable-in-time JSON string. Requires a selection. |
| inspected(), inspectAt(time), stepInspection(dir), subscribeInspect(listener) | Reads, moves, steps (-1/1), or observes per-candle/annotation provenance inspection. |
| theme(), setTheme(mode) | Reads or switches Canvas rendering theme (`'light'` or `'dark'`) without resetting history, connections, viewport, or selection. |
| chartType(), setChartType(type) | Switches presentation (`'candlestick' \| 'hollow' \| 'ohlc' \| 'line' \| 'area' \| 'baseline' \| 'heikin-ashi'`) without refetching or mutating stored market series. |
| indicators(), computedIndicators(), setIndicators(configs) | Configures deterministic zero-look-ahead technical indicators (`sma`, `ema`, `bollinger`, feed-dependent `volume`, synchronized `rsi` / `macd` panes). |
| renderSettings(), setRenderSettings(partial) | Controls grid, crosshair, price line, axis labels, and custom bullish/bearish candle colors without resetting chart state. |
| setDrawingTool(), addDrawing(), removeDrawing(), removeSelectedDrawing(), clearDrawings(), undoDrawing(), redoDrawing(), setDrawingsMagnet(), setDrawingsLocked(), setDrawingsHidden(), drawingsState(), subscribeDrawings() | Manages symbol-scoped domain-coordinate (`{ time, price }`) annotations with bounded undo/redo history and hit-testing. |
| diagnostics(), setDiagnostics(enabled), subscribeDiagnostics(listener) | Opt-in render telemetry (frame counts, median/p95 frame ms, update-to-paint ms, drawn vs visible counts). |
| getMarketContext(options?), exportMarketContextJSON(options?) | Primary structured, immutable `MarketContext` (`metadata`, `marketState`, `chartContext`, `rangeIntelligence`, `integrity`, `recentProvenance`, `actions`) without raw full-series arrays or credentials. (`agentSnapshot` / `exportAgentJSON` are aliases.) |
| getVisibleRange(), getChartState(), getDataIntegrity(), getRangeAnalytics(), setInstrumentMetadata() | Read-only convenience getters and optional caller-supplied instrument metadata (`name`, `assetCategory`, `exchange`, `currency`). |
| connectData(options?) | Owns a browser gateway session. It accepts a gateway URL, not provider credentials. |
| destroy() | Idempotently disposes session, input, renderer, analytics, subscriptions, captures, frames and data. |

Observation context identifies an optional provider label and observedAt timestamp for host-supplied data. REST/WebSocket metadata is supplied automatically by the gateway session. Metadata is descriptive and does not certify third-party correctness. Reentrant core mutation during notifications is rejected. Read state during callbacks, and calculate rich summaries after the mutating operation completes so all observation metadata is applied.

Import the HistoryContext type from the package root to type observation context. JavaScript callers receive runtime validation for candle completeness flags and wheel zoom modes. An invalid reset leaves the current instrument, data and owned gateway session intact.

## Examples and portability

After npm run build, run npm run gateway and open /examples/ on localhost port 8787. The TypeScript example consumes generated declarations and the built SDK. The vanilla HTML example imports distributed ES modules directly. The classic-script example tests multiple independent IIFE instances. The embedded example uses an iframe, resize observation and explicit disposal. All examples use clearly labeled synthetic observations and require no provider access. The repository gateway still needs its configured backend key to start, while the separate static example test server does not read credentials.

Host frameworks may mount an ordinary element, call createChart and destroy it on unmount. No framework state or hooks are assumed. CanvasRenderer owns only its child root and leaves the host element in place. The core and analytics use explicit DTOs, maps, ordered arrays, bounded evidence and numeric functions suitable for a Dart port. Canvas/input/network implementations are replaceable host layers.

## Validation and limits

Run npm test, npm run typecheck, npm run build, npm run test:browser and npm run verify:package. Package verification installs the actual tarball offline in a separate consumer directory, checks runtime imports and versions, compiles NodeNext browser declarations and DOM-free portable declarations, checks allowed package files and scans artifacts for the configured credential without logging its value.

Chromium desktop/DPR-2 emulation is the tested browser scope. Other engines, physical devices, sustained performance and long-duration leak checks remain in Phase 9 or later. SDK internals cannot hide data that a host deliberately supplies to its own browser. Source arrays remain in private instance storage and all public snapshots are frozen. Package readiness here does not claim completion of the remaining validation and submission phases.
