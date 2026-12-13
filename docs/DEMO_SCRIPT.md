# Twelve Data Viewer Demo Script (Evaluator Walkthrough)

## Offline / Synthetic Demo (`npm run dev` or `npm run preview`)

1. **Architecture & Twelve Data Brand Theme (`index.html`, `src/index.ts`):**
   - Point out the **Twelve Data Viewer** chart-first workspace (`#1D1D1F` Graphite, `#2469F0` Ocean Blue, `#F7F8FA` Silver, `#16A34A` / `#DC3545` candles) and synthetic fixture indicator (`Synthetic fixture`), with dual-layer Canvas 2D rendering.
   - Toggle the header **Dark / Light** theme button (`#theme-toggle`) to confirm Canvas and UI re-theme instantaneously without resetting data, viewport, or selections.
   - Move the pointer across candles: show crosshair tracking without base canvas repaints, and watch the **Candle Provenance Inspector** update UTC time, OHLC, `synthetic / manual`, and revision.
   - Click **Prev candle** / **Next candle** for keyboard-accessible per-candle provenance stepping.
2. **Market Data Integrity Lens:**
   - Observe `2 suspected slots` and amber bands on the chart where two minute bars were deliberately withheld from the synthetic fixture.
   - Switch **Trading schedule** to `Unknown`: coverage percentages switch to `Unavailable` and labels change to `Unexplained interval` (no misleading percentages).
   - Switch back to `Continuous` and click **Repair sample gap**: exact withheld fixture candles are reconciled (`No interval gaps detected`, `100.0%` coverage, green recovered marker on Canvas).
3. **Smart Range Intelligence & Revision Tracking:**
   - Before repairing (or after reloading), click **Sample range**: endpoint return is `+...%`, while path risk (`volatility` / `maximumDrawdown`) is `Unavailable · Range has unresolved data`.
   - Click **Export JSON** to capture Revision 1.
   - Click **Repair sample gap**: watch drawdown and volatility compute immediately (`Revision 2 compared with 1`) while endpoint return remains unchanged and the previously downloaded JSON stays untouched.
4. **Diagnostics & AI Agent-Ready API:**
   - Click **Diagnostics** to toggle opt-in telemetry (`Frames`, `Median`, `P95`, `Update→Paint`, `Drawn / visible`).
   - Click **Export Agent JSON** to inspect the bounded, read-only `AgentChartSnapshot` (`schemaVersion: 1`, actionable hints, zero raw full-series arrays).
5. **Multi-Context SDK Examples (`/examples/`):**
   - Open `/examples/` to show TypeScript (`typescript.html`), native ES module (`vanilla.html`), classic IIFE multi-instance isolation (`multiple.html`), and responsive iframe embedding (`embedded.html`).

## Live Twelve Data Gateway Flow (`npm run build && npm run gateway`)

1. Start the Node gateway (`npm run gateway` with `.env.local` containing `TWELVE_DATA_API_KEY`).
2. Open `http://127.0.0.1:8787` and click **Connect BTC/USD**.
3. Verify network tab: browser talks only to `/api/history` and `/api/stream` on `127.0.0.1:8787` — zero provider credentials or direct `api.twelvedata.com` calls in the browser.
4. Click **Check Gateway Quota** to inspect the local process REST budget (`used / budget`), active WebSocket stream status, and explicit `Provider headroom: unknown`.
5. Switch timeframes (`1m` → `5m` → `15m`) while panned away to show historical inspection anchor preservation.
