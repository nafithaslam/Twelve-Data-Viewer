# PulseChart competitive benchmark

13 December 2026 · Phase 0 · Official brief [local copy](README.hackathon.md)

## Development evidence

## Phase 7–8 evidence

Smart Range Intelligence now connects the earlier integrity hypothesis to selected-window statistics and immutable revision exports. The hand-calculated 100, absent, 110 example keeps +10% endpoint return and withholds path risk. Restoring the actual fixture middle close of 80 yields 20% close drawdown and a revision comparison, while the previous JSON remains unchanged. Tests cover calendar uncertainty, exclusions, overflow and stable selection across view changes. The reusable SDK is also exercised through actual ES/IIFE artifacts, iframe embedding, independent instances and an offline-installed tarball. Installed NodeNext compilation exposed a declaration-path defect that workspace compilation missed, and the corrected declarations passed. Final totals are 195 unit/integration tests and 40 browser checks, all passing. These are correctness and integration results, not evidence of market-wide uniqueness, user preference or superior rendering speed.

Packaging follows [Vite library mode](https://vite.dev/guide/build.html#library-mode), [TypeScript declaration-only emission](https://www.typescriptlang.org/tsconfig/emitDeclarationOnly.html) and [Node package entry points](https://nodejs.org/api/packages.html#package-entry-points). Explicit exports provide portable core/analytics consumption independently of Canvas and browser transports. Package verification records actual sizes and dependency/file isolation separately from future performance testing.

## Phase 6 evidence

The Integrity Lens now implements the research hypothesis with honest uncertainty. A hand-calculated two-of-three-slot fixture reports two observed slots and a suspected interval. Session closures are excluded, unknown schedules have no percentage, and empty retries remain unresolved. Partial repairs annotate only actual returned records. Tests also prevent unloaded windows and partial calendar coverage from inflating completeness. The implementation represents a ten-million-slot absence with one interval annotation. Chromium desktop/mobile checks verify visible warnings and gap repair through the public SDK. A separate real BTC/USD query verified an exact closed-slot REST window, without inducing or claiming repair of a provider outage. Final regression totals are 171 unit/integration tests and 24 browser checks, all passing. These are correctness checks, not comparative performance or user-research results.

## Phase 4–5 implementation evidence

Phase 4 interaction tests support modifier-wheel zoom and explicit touch inspection as usable integration choices without claiming superiority over competitors. Phase 5 tested the documented provider contracts through native-fetch/ws adapters and separately verified real BTC/USD data through a production browser. The [official time-series reference](https://twelvedata.com/docs/llms/market-data/time-series.md), [WebSocket reference](https://twelvedata.com/docs/websocket/websocket-getting-started) and [usage documentation](https://twelvedata.com/docs/advanced/batch-requests) inform endpoint, authentication, heartbeat and quota behavior. Uncertainty remains around forming-snapshot cutoff and unsequenced same-second ticks, supporting the planned Integrity Lens rather than hiding those limitations. Final evidence is 140 unit/integration tests and 18 Chromium browser checks, all passing. These checks establish deterministic behavior in covered cases, not a rendering-speed or prolonged-uptime benchmark. The live verification record contains only numeric quota and validation metadata, with no key.

## Phase 0 method

Compare documented workflows, not rendering speeds. For each product, look for a way to inspect a time window, handle a missing minute after reconnect, and explain a corrected result. Follow the primary links below and check the named operation. The middle column reports documented behavior. The last column gives our engineering judgment about remaining work. An undocumented combination is not evidence that a product cannot do it. No installations, user interviews, live feeds or timed comparisons were involved in Phase 0.

| Tool | What works | Where the workflow needs help and what to adopt |
|---|---|---|
| TradingView Supercharts | [Date and Price Range](https://www.tradingview.com/support/solutions/43000516996-date-and-price-range-drawing-tools/) measures movement, bars and duration. [CSV export](https://www.tradingview.com/support/solutions/43000537255-how-to-export-chart-data/) supports further analysis. | A drawn rectangle can use arbitrary prices. Reproducing close-based risk from a CSV requires defining endpoints and missing-data rules separately. Keep two-point selection and show the actual sampled closes. |
| TradingView Lightweight Charts | [ISeriesApi](https://tradingview.github.io/lightweight-charts/docs/api/interfaces/ISeriesApi) separates full replacement, latest update and slower historical edits. [Prepending guidance](https://github.com/tradingview/lightweight-charts/blob/master/.github/skills/lightweight-charts/SKILL.md) discusses preserving the visible range. | A caller must decide which correction wins and keep the view steady. Batch repairs and anchor to market time so prepends cannot move the inspected candle. |
| Highcharts Stock | [OHLC grouping](https://api.highcharts.com/highstock/plotOptions.stochastic.dataGrouping.approximation) preserves the group open, extremes and final close. | Group closes omit intermediate closes. A drawdown based on screen groups can change with zoom. Compute analytics on underlying bars and test zoom invariance. |
| amCharts 5 | [GaplessDateAxis](https://www.amcharts.com/docs/v5/charts/xy-chart/axes/gapless-date-axis/) removes empty periods, saving space during closures. | The same compression can conceal a feed interruption. Preserve elapsed time initially and distinguish closures from unexplained absences. Accept extra weekend whitespace. |
| Apache ECharts | The project's [scroll example](https://github.com/apache/echarts/blob/master/test/dataZoom-scroll.html) configures inside zoom and wheel behavior. | Wheel capture can interfere with scrolling an embedded page. Allow the host to disable wheel zoom and expose a reset control. |
| uPlot | The [project overview](https://github.com/leeoniya/uPlot) supports missing values and explicitly discusses drag selection versus pan ambiguity. | Giving both actions the same gesture risks changing the view during analysis. Default to pan and make range mode explicit, with a touch alternative. |
| D3.js | [UTC scales and inversion](https://d3js.org/d3-scale/time) and [horizontal brushing](https://d3js.org/api#d3-brush) compose well. | A pixel selection still needs financial boundary rules. Convert the selection once to bar times and keep that domain through resize. |

## Two workflows worth building

### 1. Market Data Integrity Lens

Can I trust the apparent quiet period? TradingView's separate [Advanced Charts datafeed guide](https://www.tradingview.com/charting-library-docs/latest/connecting_data/Datafeed-Issues/) explains why no trades can leave an empty interval. A [price gap detector](https://www.tradingview.com/script/9pUE93sv-Gap-Detector-Body-and-Candle/) answers a different question about prices on existing bars. Neither observation establishes a network outage.

Show a subtle band for an unexplained interval. On inspection show time bounds, feed status, source, last check and recovery outcome. Exclude known closures. With no reliable schedule show elapsed discontinuities and unknown coverage. With a known schedule show observed closed slots / eligible elapsed slots as occupancy, never as proof of feed delivery. Exclude the forming slot. Only claim missing records when supported by evidence. Retry bounded overlapping history after reconnect, retain unresolved status on empty replies, and mark healed slots only when real records arrive. Keep annotations out of OHLC storage.

### 2. Smart Range Intelligence

Did the correction change my conclusion? TradingView already offers [fixed-range analysis](https://www.tradingview.com/support/solutions/43000707985-fixed-range-volume-profile-drawing-tool/) and [strategy drawdowns](https://www.tradingview.com/pine-script-docs/en/v5/concepts/Strategies.html/). The opportunity is to tie a price selection to its evidence. The reviewed workflows do not document one action that returns range risk, unresolved intervals and a revision comparison together.

Snap endpoints to bars. Show return, worst close drawdown, volatility, extremes, mean close and counts. Show warnings beside affected results. Export a versioned JSON snapshot with instrument, interval, UTC bounds, sample policy, source counts, exclusions, warnings and revision. When a repair intersects the selection, retain the prior summary and show changed values without moving the selection or silently rewriting an earlier export. Keep only one prior summary. No account, strategy or trade assumptions.

## Reproducible acceptance example

Synthetic test specification only. Assume a continuously scheduled three-minute window [10:00,10:03) UTC. Closed minute starts 10:00 and 10:02 have closes 100 and 110. Occupancy is 2/3. Show +10% endpoint return with a warning. Suppress full-window risk because the path is incomplete. An empty retry changes nothing. If history supplies 10:01 at 80, occupancy becomes 3/3, return stays +10%, worst close drawdown becomes 20% and the revision explains why. Replaying that response must not create another revision. Repeat across zoom, prepend, resize, known closure and unknown schedule.

## Phase 3 implementation evidence

The layered Canvas approach was tested with command-recording unit tests and real Chromium desktop/DPR-2 mobile runs. Pointer movement left base Canvas pixels unchanged, while synchronous bursts coalesced to one frame and idle periods scheduled none. This supports separating crosshair updates from candle painting. It does not establish a comparative speed advantage over competitors. Saved screenshots exposed a last-visible-price label colliding with a regular axis label, so nearby tick labels are suppressed. Final results are 76 passing unit tests and six passing browser tests. Synthetic fixtures were explicitly labeled and did not replace missing market data.

## Phase 1 provider references and subsequent verification

Live verification succeeded for BTC/USD. REST returned UTC minute bars and WebSocket delivered a price event with a UNIX-seconds timestamp. Broader instrument permissions remain unverified. Later phases added normalization and deterministic correction tests.

The [WebSocket documentation](https://twelvedata.com/docs/websocket/websocket-getting-started) supports authentication by X-TD-APIKEY header. The [streaming guide](https://support.twelvedata.com/en/articles/5620516-how-to-stream-the-data) specifies subscription messages and ten-second heartbeats. The [timezone guide](https://support.twelvedata.com/en/articles/5745849-timezones) supports explicit UTC REST requests. The development probe checks UTC minute strings and OHLC bounds and expects UNIX seconds on price events. Credential access was initially pending and subsequently passed with the supplied local key. Do not infer interval volume from cumulative daily volume or infer exchange ordering from arrival order.

## Validation still needed

These are research-supported product hypotheses. In a later usability check, ask observers to explain the gap, identify the revised metric and export the same window on desktop and touch. Record errors and time to completion against simple measurement plus separate export. No claim of market-wide uniqueness or measured advantage.
