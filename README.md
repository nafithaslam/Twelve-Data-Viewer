# Twelve Data Viewer

Real-time market visualization and intelligence — an independent Twelve Data hackathon project built on the portable `pulsechart` TypeScript and HTML5 Canvas 2D SDK. Official hackathon requirements are in [README.hackathon.md](README.hackathon.md). See [core contracts](docs/CORE.md) and [rendering contracts](docs/RENDERING.md) for operations and limits. The initial demonstration loads an explicitly labeled synthetic fixture.

Requires Node.js 22.12+ and npm. Validated with Node.js 26.13.0.

## Development

Run `npm ci`, `npm run dev`, `npm test` and `npm run build`. On PowerShell with script execution restricted, use `npm.cmd`. The development server binds to localhost. `npm run typecheck` also checks the portable core and analytics without DOM types. Build emits the reusable `pulsechart` SDK, declarations, Twelve Data Viewer demo and examples. The Node gateway is built separately by `npm run build:gateway` or `npm run gateway`.

Run `npx playwright install chromium` once and `npm run test:browser` for browser rendering checks. Browser integrations can call `createChart(container, { symbol: 'BTC/USD', timeframe: '1min', theme: 'light' })`, then `loadHistory`, `push`, `setViewport`, `setTheme`, `resize` and `destroy`. Give the container explicit height. Supply normalized data through these methods. The browser SDK does not accept provider credentials.

## Private provider verification

Create `.env.local` in this directory with `TWELVE_DATA_API_KEY=your_key`. Optionally set `TWELVE_DATA_SYMBOL=BTC/USD`. Do not use a public environment prefix for credentials. Run `npm run check:api` to request three minute bars and open one bounded WebSocket subscription. This consumes provider credits and requires the relevant plan permissions. The script reports only validation outcomes, closes the socket and clears timers. A successful subscription without a price is an incomplete result.

The key and raw transcript folder are ignored by Git. Node gateway and verification scripts read the private environment. Vite exposes variables prefixed `PULSE_PUBLIC_`, so never use that prefix for a secret. The reusable SDK has zero runtime dependencies. SDK builds and package checks do not require a provider key.

Run `npm run gateway` to build and start the backend at http://127.0.0.1:8787. After `npm run build`, the same address serves the production Twelve Data Viewer web app. The initial view is synthetic. Click **Connect BTC/USD** (or choose `BTC/USD` in the instrument selector) for the provider feed. Vite development proxies `/api` to this gateway. See [data integration](docs/DATA_INTEGRATION.md) for recovery, limits and lifecycle, and [interactions](docs/INTERACTIONS.md) for navigation. `npm run verify:integration` performs real REST/WebSocket checks and consumes provider credits.

The [Market Data Integrity Lens](docs/INTEGRITY.md) shows record coverage, suspected/unexplained intervals, session closures, provenance and recovery. Its sample fixture deliberately omits two known records so **Repair sample gap** can demonstrate exact restoration. Unknown schedules suppress coverage percentages. `npm run verify:integrity` verifies a targeted BTC/USD REST window and consumes two provider credits.

## Layer ownership

`src/core` holds portable computation, `src/analytics` owns integrity, range calculations, structured market context, chart type transformations (`chart-types.ts`), technical indicators (`indicators.ts`), and domain-coordinate drawings (`drawings.ts`), `src/rendering` owns dual-Canvas rendering, light/dark themes, and scheduling, `src/interaction` owns pan/zoom/range/drawing input, `src/data` owns normalized contracts and browser transport, and `server` owns private provider networking. `src/chart.ts` owns browser lifecycle and `src/index.ts` is the public entry. The Twelve Data Viewer UI imports only that public entry. Verification scripts run separately from the SDK.

## Workspace features, range analysis & SDK distribution

The TradingView-inspired **Twelve Data Viewer** workspace provides chart-type switching (`Candles`, `Hollow candles`, `OHLC bars`, `Line`, `Area`, `Baseline`, and synthetic `Heikin-Ashi`), modular indicators (`SMA`, `EMA`, `Bollinger Bands`, feed-dependent `Volume`, `RSI`, `MACD`), a left vertical domain-coordinate drawing toolbar (`Trendline`, `Horizontal Line`, `Vertical Line`, `Rectangle`, `Fibonacci`, `Price & Time Measure`, `Brush`, `Text`, Magnet, Lock, Hide, Undo/Redo), a compact multi-symbol Watchlist reusing shared gateway connections without fabricating missing quotes, quick time-range buttons, and chart visual settings.

Use **Range** mode, **Analyze view** or **Sample range** to inspect return, volatility, close drawdown, prices and data-quality warnings. Repairing the sample gap demonstrates changed analytics with one prior summary. **Export JSON** preserves the original revision. See [range contracts](docs/RANGE_INTELLIGENCE.md).

The [SDK guide](docs/SDK.md) documents init, data, navigation, analysis, theming, connection, structured context, diagnostics and disposal. See [Flutter portability](docs/FLUTTER_PORTABILITY.md), [demo script](docs/DEMO_SCRIPT.md), and [deployment guide](docs/DEPLOYMENT.md) for cross-platform mapping, walkthrough steps, and production gateway configuration. ES modules, portable subpaths, the classic IIFE and declarations are in `dist/sdk`. Run `npm run verify:package` to pack and install the actual tarball offline and validate imports and NodeNext declarations. The package remains private and is not published. After `npm run build` and starting the gateway, visit http://127.0.0.1:8787/examples/ for TypeScript, native HTML, IIFE/multiple-instance and iframe examples. All examples use labeled synthetic data and no provider connection.
