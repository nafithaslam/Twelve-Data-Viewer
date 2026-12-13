# PulseChart migration handover

Prepared 13 December 2026 for migration from Codex to Google Antigravity. Cross-checked against the source, package configuration, official brief and retained validation evidence. Phases 0–8 are accepted within the limits below. Phase 9 has not started. This change adds documentation only; it does not transfer, deploy or publish the project.

## 1. Objectives and authoritative requirements

Build a lightweight reusable financial charting SDK from scratch for the Twelve Data hackathon. It must work in TypeScript, vanilla JavaScript and embedded browser contexts, support multiple independent instances and remain suitable for a future Dart/Flutter port. The demo is a consumer of the public SDK, not the deliverable by itself.

The official source of truth is [README.hackathon.md](README.hackathon.md), copied from the supplied README. The development instructions and the phase sequence below are additional user requirements; do not mistake transcript content or this handover for official hackathon rules. If records conflict with current code, inspect the code and report the difference rather than silently claiming completion.

The official brief requires:

- Historical data followed by approximately one live event/second/symbol without flicker, memory leaks or layout jumps.
- Scaling, pan/zoom, crosshair, hover inspection, timeframe changes and predictable duplicate, late-event, missing-interval and reconnect behavior.
- Separate state/data/time-scale math and rendering; explicit portable data structures and update rules.
- No third-party charting libraries or heavy frontend framework; a self-contained public init/history/update/resize/destroy API.
- Research into TradingView, Lightweight Charts, Highcharts Stock, amCharts, ECharts, uPlot and D3; at least two useful research-supported analytical/visual capabilities, with defensible product choices.
- Integration and cleanup across web contexts, touch/mobile support, private instance storage, visible-only rendering, and honesty about client-side data protection.

The supplied official brief does not prescribe a deployment host, submission deadline, license, transcript file format or numeric bundle/performance threshold. User instructions additionally require preserving task AI conversations for submission. Obtain any separate organizer submission/evaluation instructions before final delivery.

Read first: this file, [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md), [DECISIONS.md](DECISIONS.md), [RESEARCH.md](RESEARCH.md), [docs/SDK.md](docs/SDK.md), then the relevant source and tests. PHASE_2_REVIEW.md contains historical findings and subsequent implementation evidence, not an instruction to redo Phase 2.

## 2. Finalized stack

| Layer | Actual choice |
|---|---|
| Language | Strict TypeScript; ES modules; ES2022 portable contracts |
| Graphics | Custom HTML5 Canvas 2D, layered surfaces |
| UI | Vanilla TypeScript, HTML and CSS |
| Build | Vite; separate SDK, IIFE, examples, demo and Node gateway configurations |
| Backend | Native Node.js HTTP and fetch; ws for provider/backend WebSockets |
| Provider | Twelve Data REST time_series and WebSocket price stream |
| Checks | Vitest, Playwright Chromium desktop and emulated mobile DPR 2 |
| Distribution | ES module entries/shared chunks, self-contained IIFE, generated TypeScript declarations |

The SDK has zero runtime npm dependencies. ws is a development dependency for the repository gateway and tests, not part of the browser SDK dependency graph. No React, Vue, Angular, charting library, Python SDK or CommonJS build. Use package-lock.json and npm ci for exact versions; package.json ranges alone are not reproducible pins. README requires Node 22.12+; the recorded validation runtime was Node 26.13.0. Compatibility across the entire supported Node range has not been tested.

## 3. Architecture and ownership

```text
Host / demo / examples
          |
   src/index.ts public exports
          |
   PulseChart (src/chart.ts) owns lifecycle
      | core ChartEngine + private bounded SeriesStore
      | portable IntegrityLens + RangeIntelligence
      | CanvasRenderer + dirty FrameScheduler
      | InteractionController
      | optional browser DataSession
                         |
                 local HTTP / WebSocket
                         |
                 server/gateway.ts
                    | native fetch -> Twelve Data REST
                    | ws -> shared ProviderStream
```

Core and analytics compile without DOM types and have no direct network calls. Browser rendering/input/networking are host layers. Raw candle/tick evidence is kept in private instance fields. Public snapshots are frozen; no mutable internal state is exported. The IIFE exposes an API namespace named PulseChart, not series arrays. Host code can still expose data it supplies; browser-delivered market data cannot be made secret from its recipient.

The SDK owns session, renderer, controller, analytics and core disposal. Controllers own listeners/captures; rendering owns Canvas children/resize observation/frames; sessions own fetch cancellation, sockets, timers and stale-response generations. Server shutdown closes clients, provider resources and active REST requests. The demo imports only the public SDK entry.

## 4. Actual directory structure

```text
PulseChart/
  HANDOVER.md  README.md  README.hackathon.md
  IMPLEMENTATION_PLAN.md  DECISIONS.md  RESEARCH.md  PHASE_2_REVIEW.md
  package.json  package-lock.json  .gitignore  .env.example
  index.html
  src/
    index.ts  chart.ts
    core/
      index.ts  version.ts  types.ts  chart-engine.ts  chart-state.ts
      series-store.ts  candle-aggregator.ts  timeframe-engine.ts
      scales.ts  viewport.ts  event-emitter.ts
    analytics/index.ts  integrity-lens.ts  range-intelligence.ts
    rendering/canvas-renderer.ts  canvas-painter.ts
      chart-layout.ts  frame-scheduler.ts
    interaction/interaction-controller.ts  navigation.ts
    data/index.ts  contracts.ts  normalization.ts  data-session.ts
  server/main.ts  gateway.ts  rest-client.ts  provider-stream.ts
  demo/main.ts  style.css  env.d.ts
  examples/index.html  typescript.html  typescript.ts  vanilla.html
    multiple.html  embedded.html  embedded-chart.html  style.css
  tests/
    config.test.ts  core.test.ts  navigation.test.ts  rendering.test.ts
    rest-client.test.ts  provider-stream.test.ts  gateway.test.ts
    data-session.test.ts  data-normalization.test.ts  integrity.test.ts
    range-intelligence.test.ts  sdk-validation.test.ts
  browser-tests/
    canvas.spec.mjs  interactions.spec.mjs  data-integration.spec.mjs
    integrity.spec.mjs  range.spec.mjs  package-examples.spec.mjs
    public-sdk.spec.mjs  serve-examples.mjs
  scripts/check-api.mjs  verify-integration.mjs  verify-integrity.mjs
    verify-browser.mjs  verify-package.mjs  finalize-declarations.mjs
    copy-examples.mjs
  docs/
    SDK.md  CORE.md  RENDERING.md  INTERACTIONS.md
    DATA_INTEGRATION.md  INTEGRITY.md  RANGE_INTELLIGENCE.md
    PHASE_5_LIVE_VERIFICATION.json  PHASE_6_RECOVERY_VERIFICATION.json
    PHASE_8_PACKAGE_VERIFICATION.json  PHASE_8_FINAL_VALIDATION.json
    PHASE_5_LIVE_BROWSER.png  PHASE_6_SAMPLE_GAP.png
    PHASE_6_SAMPLE_RECOVERED.png  PHASE_7_RANGE_RECOVERY.png
  tsconfig.json  tsconfig.core.json  tsconfig.analytics.json
  tsconfig.sdk.json  tsconfig.examples.json
  vite.config.ts  vite.lib.config.ts  vite.iife.config.ts
  vite.examples.config.ts  vitest.config.ts  playwright.config.mjs
```

Ignored local paths also exist or are generated: .env.local, node_modules/, dist/{sdk,demo,examples,server}/, artifacts/ (tarball, installed consumers and logs), test-results/, and ai-transcripts/. They are not source distribution contents. The SDK tarball excludes server code, tests, secrets and transcripts. It is insufficient by itself for continuing full repository development.

## 5. Phases 0–8 and implemented feature map

| Phase | Actual status and implementation |
|---|---|
| 0 Research | Complete as a documented workflow comparison of all seven named products. RESEARCH.md explains sources and the two chosen innovations. No timed competitor benchmark or user study was performed. |
| 1 Initialization | Strict TypeScript/Vite/Vitest, credential isolation, backend provider probes. Initial missing-key status in historical records was superseded by successful live verification. |
| 2 Portable core | ChartEngine coordinates state/store/aggregator/viewport/events. Sorted, validated, bounded candles; binary-search queries; interval math, scales and immutable state. Source in src/core; contracts in docs/CORE.md. |
| 3 Rendering | Custom candles, axes, grid, labels, crosshair, provisional styling, clipped visible-series painting, DPI caps and coalesced dirty scheduling. src/rendering; docs/RENDERING.md. |
| 4 Interactions | Pan, cursor-anchored wheel zoom, inspection, timeframe transitions, touch/pinch, resize context and live/historical anchoring. src/interaction; core/viewport.ts; docs/INTERACTIONS.md. |
| 5 Integration | REST normalization, backend credential protection, shared provider stream, bounded retries/buffers, reconnect, subscription restore and REST reconciliation. src/data and server; docs/DATA_INTEGRATION.md. |
| 6 Integrity | Coverage, suspected/unexplained intervals, closures, provenance, scoped checks/recovery, immutable public snapshots and Canvas annotations. analytics/integrity-lens.ts, chart.ts, renderer/painter, demo; docs/INTEGRITY.md. |
| 7 Range intelligence | Stable selection, closed-observation statistics, quality warnings, one-prior-summary revisions and JSON export. analytics/range-intelligence.ts, controller, chart.ts, painter and demo; docs/RANGE_INTELLIGENCE.md. |
| 8 SDK packaging | Main/core/analytics/data ES entries, IIFE, declarations, TS/HTML/iframe/multiple-instance examples, offline installed-package verification. src/*/index.ts, Vite/TS configs, scripts/finalize-declarations.mjs, copy-examples.mjs, verify-package.mjs and examples. Accepted after final regression fixes. |

Complete means the implemented scope passed the recorded checks. It does not certify untested performance, every browser/device, production readiness or all remaining hackathon acceptance evidence.

## 6. Public SDK contracts

Entry points: pulsechart, pulsechart/core, pulsechart/analytics, pulsechart/data, pulsechart/iife and pulsechart/package.json. Version is 0.1.0; package is private and unpublished. Declaration directory imports are rewritten to explicit index.js paths for NodeNext. Preserve shared chunks alongside ES entries.

All candle/tick timestamps are safe-integer Unix milliseconds. Fixed intervals are 1min, 5min, 15min and 1h; UTC epoch-aligned buckets and ranges are half-open [from,to). Provider tick seconds are converted at the adapter boundary. A candle contains time, open, high, low, close, optional nonnegative volume, source (history/live/aggregate), boolean provisional and optional boolean incomplete. PriceEvent contains time, finite price, optional id and optional reliable integer sequence. Do not invent sequence numbers or tick volume.

ChartOptions requires symbol and optionally timeframe, capacity, correctionBuckets, ticksPerBucket, pricePadding, schedule and wheelZoom (modifier/always/off). Defaults: 1min, 10,000 candles, 32 correction buckets, 4,096 ticks/bucket, 0.05 price padding; wheel zoom requires Control/Command. Container needs explicit height. Invalid values throw; invalid wheel configuration rolls back constructor-owned surfaces.

| Public operation | Contract |
|---|---|
| createChart(container, options), new PulseChart(...) | Creates isolated core/rendering/input/analytics ownership. |
| loadHistory(candles, context?) | Validates/replaces history; clears selection. Closed authoritative history is aligned, source history, provisional false. |
| reconcile(candles, context?) | Merges authoritative closed history without overwriting unrelated provisional evidence or moving selected timestamps. |
| push(event, context?) | Returns aggregation result with status updated/duplicate/ambiguous/reconcile and applicable candle evidence. Event time controls OHLC. |
| seedProvisional(candle, observedAt) | Seeds an uncertain forming snapshot; it remains provisional/incomplete until authoritative reconciliation. |
| setTimeframe(frame, history, context?) | Replaces resolution with validated supplied history; retains inspection context, clears selection. With live data use the session's setTimeframe instead. |
| reset(symbol, timeframe?) | Valid reset clears incompatible data/evidence/selection and disconnects owned session; schedule becomes unknown. Invalid reset preserves current state/session. |
| state(), subscribe(listener) | Frozen state/size and core change metadata. subscribe returns unsubscribe. Reentrant core mutation during notifications is rejected. |
| setViewport(range), pan(milliseconds), zoom(factor) | Elapsed-time navigation; factors below 1 zoom in. Controller performs cursor anchoring. |
| followLive(enabled = true) | Follow latest bucket or keep historical inspection anchored; eviction can explicitly clamp an unavailable anchor. |
| resize(width,height,pixelRatio?), setInteractionMode(mode) | Logical/backing sizing; modes pan/inspect/range. Auto-resize normally observes the host. |
| setMarketSchedule(schedule), integrity(options?), provenanceAt(time) | Caller-supplied schedule and frozen integrity/provenance reads. Options can provide range/asOf. |
| subscribeIntegrity(listener), recoverIntegrityGap(range?) | Unsubscribe handle; recovery requires an owned session and requests explicit bounds or first visible gap. |
| selectRange(range), selectedRange(), clearRange() | Outward-snapped real intervals; false if no intersection, retaining prior selection. |
| rangeAnalysis(options?), subscribeRange(listener) | Quality-aware summary; notifications have an unsubscribe handle. |
| exportRangeJSON(options?) | Versioned JSON snapshot, requires selection; earlier strings remain unchanged. |
| connectData(options?) | Returns/owns an auto-started DataSession using a gateway URL, never provider credentials. |
| destroy() | Idempotent cleanup of session, listeners, captures, observers, frames, analytics and stored data. Do not reuse a destroyed chart. |

HistoryContext is exported at the root with optional provider and observedAt. DataSession exposes start(), state(), subscribe(), async setTimeframe(), retryHistory(), recoverRange() and destroy(). Its options include baseUrl, outputsize, injected fetch/socket/clock and bounded retry/buffering settings. Session state distinguishes phase, recovery, reason/code, lastRepair and droppedTicks. See source types and docs/SDK.md for exact inferred return types. Read metadata inside notifications; request fully applied analytical summaries after the mutation returns.

## 7. REST and WebSocket integration

Backend REST endpoint: https://api.twelvedata.com/time_series. server/rest-client.ts uses native fetch and Authorization header authentication. Requests specify symbol, interval, outputsize, timezone UTC and descending order; optional start_date/end_date implement half-open bounded recovery. Credentials are not forwarded to the browser. Normalization validates schema, OHLC, interval alignment, timestamp units and overlapping/descending history, separates closed bars from the current forming snapshot and sorts chronologically.

Backend streaming endpoint: wss://ws.twelvedata.com/v1/quotes/price. server/provider-stream.ts uses ws with X-TD-APIKEY header authentication. Subscribe/unsubscribe payloads use action plus params.symbols. It validates subscribe-status and price messages, shares one connection and reference-counted symbols, sends heartbeat plus ping, detects stale streams and restores desired subscriptions after reconnect. Authentication/subscription denial stops automatic retry. Price ticks feed the portable aggregator through normalized browser messages.

Local gateway routes are GET /api/health, GET /api/history?symbol=...&interval=...&outputsize=... with optional millisecond from/to, and WebSocket /api/stream?symbol=.... History returns symbol/timeframe/closed/forming/observedAt/windowLimited. Stream messages are tick, status or heartbeat. Errors are sanitized numeric codes with retryAfter where applicable. Browser clients do not send provider subscribe commands; their connection lifetime controls backend subscriptions.

DataSession buffers ticks while history loads, guards obsolete requests with generation/abort ownership, retries transient history failures, handles reconnect and overlaps REST repair with live evidence. Buffer overflow marks repair needed. Historical data is authoritative only for closed bars. Ambiguous unsequenced same-time prices request reconciliation rather than inventing an open/close order. No missing financial candle is synthesized.

## 8. Market Data Integrity Lens

Portable IntegrityLens accepts unknown, continuous or explicitly covered session schedules. Unknown or partially known schedules suppress misleading coverage percentages. It distinguishes observed record occupancy from authoritative closed-bar occupancy, excludes forming slots, shows suspected gaps/unexplained intervals/known closures/recovered records, and records bounded source/revision/check metadata.

Only actual returned authoritative records can heal a suspected slot. Empty, failed or partial recovery remains visible; disjoint checked windows do not certify intervening history. Coverage proves record occupancy, not complete trade delivery or exchange truth. Provenance is descriptive, not cryptographic certification. Metadata tracks retained candles; remembered gaps are bounded at 256 and checks at 32, with truncation warnings. Session schedules are supplied by the caller, not an exchange-calendar database.

The demo begins with explicitly synthetic candles and two deliberately withheld existing records. Repair sample gap restores those exact fixture records. This is distinct from real REST verification of an existing closed BTC/USD slot. Source and contracts: src/analytics/integrity-lens.ts and docs/INTEGRITY.md.

## 9. Smart Range Intelligence

Selection stores market-time bounds independently of screen pixels, so pan/zoom/resize/live append and reconciliation preserve context. Full replacement, instrument/interval changes clear incompatible analysis. Computation uses original-resolution eligible closed complete observations, not screen grouping.

- Return is last close / first close - 1 with positive eligible selected endpoints. Interior gaps produce warnings but may retain return; missing/evicted/excluded endpoints make it unavailable.
- Volatility is sample standard deviation of consecutive log-close changes, at least three closes, per interval without annualization.
- Maximum drawdown is the maximum of 1 - close/running close peak, at least two positive closes. It is close-based, not intrabar risk.
- Statistics include min low, max high, mean close, first/last close and counts. Past provisional/incomplete records and known closure observations are excluded and disclosed; the active forming bucket is excluded.
- Unknown schedules and unresolved paths suppress risk. Null results carry reasons. JSON contains schema/revision, instrument/interval, selected/sample bounds, quality, warnings, provenance counts and at most one prior summary.

Replay/reordering/read-only calls/forming-only changes do not create artificial revisions. Regression fixture 100, missing, 110 gives +10% return with risk unavailable; restoring the actual middle fixture close 80 gives 20% close drawdown, unchanged return and a revision comparison. Source and contracts: src/analytics/range-intelligence.ts and docs/RANGE_INTELLIGENCE.md.

## 10. Decisions and rejected alternatives

DECISIONS.md and RESEARCH.md contain rationale and primary sources. Preserve these choices unless new evidence justifies a recorded change:

- Sorted bounded arrays and binary search favor simple portable rules; trees are deferred until profiling establishes need. Historical insertion can still be linear.
- Separate authoritative reconciliation from full replacement; prefer event-time evidence to arrival order. Bounded correction evidence trades unlimited historical tick replay for explicit reconciliation requests.
- Linear elapsed UTC time preserves visible absences. Gapless compression could conceal interruptions and is not implemented.
- Two Canvas layers and dirty scheduling avoid repainting candles for every crosshair move; continuous animation is rejected without need.
- Modifier wheel and explicit touch/range modes reduce host-scroll and gesture conflicts. Arbitrary drawing suites, indicator catalogs and navigators were deferred.
- Integrity plus revision-aware range analysis are the two researched innovations. Research supports product hypotheses, not market-wide uniqueness or measured superiority.
- Risk uses closed underlying observations with explicit exclusions; annualization, inferred missing prices, fabricated volume and ambiguous ordering are rejected.
- Backend credentials with native fetch/ws avoid exposing the provider key. Direct authenticated browser-provider access and the Python SDK are excluded.
- ES/IIFE plus strict declarations serve current contexts; no frontend framework or CommonJS distribution. Flutter runtime/rendering implementation is future work.

## 11. Environment and credential handling

| Name | Use |
|---|---|
| TWELVE_DATA_API_KEY | Backend-only provider credential; required to start the repository gateway and real provider probes. |
| TWELVE_DATA_SYMBOL | Optional single-symbol smoke-check setting; template uses BTC/USD. |
| TWELVE_DATA_SYMBOLS | Comma-separated gateway allowlist; default BTC/USD. |
| TWELVE_DATA_REST_PER_MINUTE | Local per-process REST request budget; default 8. It does not change provider entitlement. |
| PULSE_GATEWAY_PORT | Local backend port; default 8787. |
| PULSE_PUBLIC_ | Vite public-variable prefix, not a credential variable. Never put secrets behind this prefix. |

The Node gateway loads .env.local from the project working directory with process.loadEnvFile. Recreate that file through a private channel or local editor after migration; no secret value belongs in this handover, screenshots, source, URLs, logs or transcripts. The credential appeared in an earlier conversation: retain redaction in conversation exports and consider rotation through the account owner as part of credential handoff. No rotation is performed here.

.gitignore verification on 13 December passed for .env.local/.env.production, node_modules, dist, artifacts, coverage, test-results, playwright-report and ai-transcripts. It also ignores *.log and *.zip. The deliberately empty .env.example is exempted and should be transferred. Ignores do not remove files already tracked; inspect git ls-files during migration before any publication.

## 12. API resource limits and local bounds

Separate provider policies, observed account metadata and application safeguards:

| Scope | Verified fact or implemented bound |
|---|---|
| Observed account | docs/PHASE_5_LIVE_VERIFICATION.json recorded planLimit 610 from api_usage on 13 December. This is historical numeric evidence, not a guaranteed future quota or named plan. Broader symbol entitlement was not verified. |
| Provider WebSocket policy | Official FAQ checked 13 December describes up to three connections, 100 outgoing subscribe/unsubscribe/reset events per minute, independent REST and concurrent-symbol subscription counters, and plan-dependent symbol allowance. Incoming prices are not capped by that control-event limit. |
| Provider heartbeat guidance | Official streaming guide advises approximately ten-second heartbeat messages. Application uses ten seconds by default. |
| Gateway REST | Default 8 requests per rolling minute/process, max 8 active requests, 15-second request timeout, 4,000,000 decoded response bytes. 429 respects bounded Retry-After cooldown. No cross-process shared budget. |
| Gateway access | Localhost bind, at most 8 configured symbols, 16 browser sockets, read-only browser stream, 4,096-byte inbound client payload cap, 1,048,576-byte buffered outbound guard. Origin allowance is local-host based, not production authentication. |
| Provider stream | One shared connection per gateway, conservative 80 outgoing control messages/minute, 1 MiB provider payload cap, 15-second handshake/acknowledgement, 45-second stale threshold, capped exponential reconnect base with jitter. |
| Browser session | Default 300 history records; request limit 5,000; default 10,000 buffered ticks, configurable up to 100,000; 18-second history timeout; at most three transient history retries; 15-second repair delay/watchdog polling; 60-second silence detection. |
| Storage | Default 10,000 candles, 32 correction buckets × 4,096 ticks; bounded integrity metadata and one prior analytical summary. Host-configured capacities still determine practical memory usage. |

Official sources: [WebSocket FAQ](https://support.twelvedata.com/en/articles/5194610-websocket-faq), [streaming guide](https://support.twelvedata.com/en/articles/5620516-how-to-stream-the-data), [API docs](https://twelvedata.com/docs), [AI-readable index](https://twelvedata.com/docs/llms.txt). Recheck provider/account terms before concurrent local, staging and deployed sessions. No daily REST allowance or full account-wide credit inventory has been established. Real verification commands consume credits; run sequentially and honor rate-limit responses.

## 13. Actual validation evidence

The final Phase 8 run on 13 December 2026 passed 198 Vitest tests in twelve files and 46 Playwright checks with zero failures. Browser projects were Chromium desktop and emulated touch/mobile DPR 2 only. These numbers are from the completed validation run, not a new run during this documentation task.

All commands recorded below exited zero:

```text
npm run test
npm run typecheck
npm run build
npm run test:browser
npm run verify:package
npm run check:api
npm run verify:integration
npm run verify:integrity
node scripts/verify-browser.mjs
```

Type validation covered strict source/server, DOM-free core/analytics, generated examples and installed NodeNext/browser and portable declarations. Build covered ES entries, IIFE, declarations, demo, examples and gateway (gateway build occurs inside integration verification). Package verification installed the real tarball offline into an isolated consumer, imported public/core/analytics/data in Node without DOM, checked expected unsupported-interval compilation errors, file allowlists and configured credential absence throughout installed package contents.

Real BTC/USD REST and price-stream checks passed. Targeted recovery returned exactly an existing requested closed timestamp; no outage was induced. The production browser received a live price through the gateway with zero direct provider requests and zero page errors.

Evidence: docs/PHASE_8_FINAL_VALIDATION.json, docs/PHASE_8_PACKAGE_VERIFICATION.json, docs/PHASE_5_LIVE_VERIFICATION.json, docs/PHASE_6_RECOVERY_VERIFICATION.json. Local raw logs are in artifacts/phase8-final, which is ignored. Package metadata records 63 files, 83,533 compressed tarball bytes, 279,372 unpacked bytes; ES main graph 72,150 bytes / 20,288 gzip, core graph 15,519 / 4,497, IIFE 54,910 / 17,308. These are artifact measurements, not runtime benchmarks. The final tarball SHA-256 is retained in the final validation JSON. Later packaging after documentation changes may differ; regenerate measurements rather than reusing old numbers.

Final Phase 8 defects fixed: nonboolean JavaScript incomplete metadata accepted, unsupported wheelZoom accepted, invalid reset disconnecting an existing session, and missing root HistoryContext export. Regressions are in tests/sdk-validation.test.ts and browser-tests/public-sdk.spec.mjs. Declaration finalization also fixed directory specifiers incompatible with installed NodeNext consumers.

## 14. Known limitations and technical debt

No unresolved failing test is recorded in the accepted Phase 8 run. This is not proof of absence of undiscovered bugs.

- Sustained update latency, heap trends, repeated lifecycle stability, burst behavior and comparative performance are not yet measured under the Phase 9 protocol.
- Firefox/WebKit, real mobile devices, browser minimum versions, broad embed/security configurations and the full stated Node range remain unverified.
- Recovery is bounded to 5,000 records/request without exhaustive pagination. Large outages can remain unresolved. Late ticks outside retained evidence request reconciliation.
- Same-second provider ticks lack reliable sequencing; forming REST cutoff is uncertain. Provisional/incomplete flags persist until closed authoritative reconciliation.
- Caller schedules and provenance are not independently certified. Coverage is record occupancy, not trade completeness. Negative/zero finite price inputs are accepted by core; positive-only analytics explicitly return unavailable when required.
- Temporal context can clamp when retained capacity evicts inspected history. Array insertion and copying need measurement before optimization.
- The gateway is a local demo service, not a deployed authenticated multi-user backend. No production TLS, deployment manifest, distributed quota enforcement or operating runbook is supplied.
- Full Agent-Ready API, dedicated Candle Provenance Inspector, Live Performance Diagnostics and API Resource Monitor are not implemented. Existing frozen APIs/provenance reads are foundations only.
- A dedicated Flutter portability guide/replay parity harness, wider accessibility/usability study and polished final submission materials remain outstanding. Range selection has button alternatives but no candle-by-candle nonvisual editor.
- No CommonJS, registry publication or chosen license. SDK has private preview status. Public distribution/data redistribution terms need review before release.
- All project source was uncommitted/untracked at final validation. During this handover cross-check, existing source files were staged and subsequently committed outside this preparation. The final recheck found source commit 765db62 dated 13 December 2026. HANDOVER.md is newly created and edits to IMPLEMENTATION_PLAN.md/DECISIONS.md still need inclusion. A Git-only migration must include these pending documentation changes as well as the source commit. No commit, push or remote transfer was performed by this preparation.
- Earlier phase records retain historical counts and statements; use the final Phase 8 record for current totals. RESEARCH.md's Phase 7–8 evidence paragraph predates the final additional regressions. The final validation JSON's commands field currently wraps its eight records under value/Count from PowerShell serialization; the nested records and raw logs remain readable. This is evidence-format debt, not a test result failure.

## 15. Installation, execution and verification

From the project root, with Node/npm installed (use npm.cmd/npx.cmd in restricted PowerShell):

```sh
npm ci
npx playwright install chromium
npm run typecheck
npm test
npm run build
npm run test:browser
npm run verify:package
```

No key is required for synthetic demo development, SDK builds, deterministic tests or package checks. npm run dev serves Vite, typically port 5173. Its /api proxy expects the local gateway on 8787. Playwright owns ports 4173 and 4180; keep them available. The browser-test command rebuilds SDK/examples and serves its own fixtures.

For real data, privately recreate .env.local using the variable names above. In a second terminal run npm run gateway; this builds dist/server/main.js and starts http://127.0.0.1:8787. After npm run build, that address serves the production demo and /examples/. Initial demo data is labeled synthetic; explicitly click Connect BTC/USD to use the provider. npm run build alone does not build the gateway.

Separate build commands are build:sdk, build:demo, build:examples and build:gateway. npm pack runs prepack for SDK/examples and creates a private local tarball; verify:package builds and verifies its tarball under artifacts. Package verification does not publish. To test real provider access use check:api, verify:integration, verify:integrity and scripts/verify-browser.mjs sequentially; read their source/credit cost first. Browser screenshot verification starts its own temporary production gateway and closes it afterward.

## 16. Mandatory evidence still unverified

| Official expectation | Evidence still needed |
|---|---|
| Real-time updates without leaks/flicker/layout jumps | Sustained one/four-instance runs, quantitative frame/latency and retained-memory evidence, prolonged reconnect/overflow scenarios. Existing short checks support only covered behavior. |
| Integration/touch/mobile/cleanup | Cross-engine, physical-device and broader embedded integration checks; repeated create/destroy baseline resource accounting. |
| Portability beyond browser | Dedicated Dart/Flutter mapping and shared deterministic replay design; a Flutter implementation is not explicitly required by the supplied brief. |
| Two useful innovations and friction-free UX | Features exist and research rationale is documented; observed user understanding/usability and comparative workflow evidence remain uncollected. |
| Data hygiene | Code/test and credential/package checks exist; sustained runtime inspection for raw-data/global/DOM exposure and retained references still needs the final hygiene gate. |
| Final evaluator-ready demonstration | Fresh-environment setup, reproducible demo script, final responsive/accessibility review, organizer-specific delivery instructions and complete redacted AI conversation archive. |

Deployment and transcript submission are user-directed remaining work. Do not attribute an unprovided hosting or submission rule to the official README.

## 17. Exact next steps and phase gates

The user revised the remaining sequence to Phases 9–13. This supersedes the earlier combined Phase 12 validation/submission plan. Do not begin Phase 9 until the user approves resumption after migration. At every boundary report files, actual checks, limitations and acceptance status; stop for review unless the user explicitly authorizes continuation.

Before implementation in Antigravity:

1. Transfer the complete source/config/lockfile/docs/tests/examples, including currently untracked files. Do not rely solely on the SDK tarball. Keep credentials and redacted transcripts in separate private channels; do not include node_modules, builds or logs in public source.
2. Read the official brief and current plan/decisions. Inspect git status/ls-files and exclusions. Preserve the current user constraints and these recorded limitations.
3. Recreate dependencies with npm ci and Chromium installation, then establish a fresh correctness/type/build/package baseline. Do not reuse this handover's counts as outcomes for the new machine. Supply a key only if intentionally running real integration checks.

| Phase | Concrete implementation/checks after approval | Exit evidence |
|---|---|---|
| 9 Testing, edge cases, performance | Follow IMPLEMENTATION_PLAN.md measurement protocol: deterministic 1k/10k/100k inputs with bounded capacity, 300 visible, warmup and three repeated ten-minute runs at one event/sec/symbol for one/four instances; bursts, reconnect while inspecting, resize/timeframe races, 100 create/destroy cycles. Record actual hardware/browser/DPR/build, median/p95 update-to-paint/frame times, retained heap/resource baselines, visible draw counts and raw-data hygiene. Expand browser/device coverage. Profile before changing structures; fix measured defects with regressions. | Raw results, reproducible harness, documented limits, corrected defects and all regression/type/build checks passing. No invented thresholds or superior-speed claims. |
| 10 Optional innovations | Only if mandatory gates are stable: define a bounded read-only Agent-Ready API; a dedicated UI for existing per-candle provenance; opt-in Live Performance Diagnostics; optionally backend API Resource Monitor separating measured REST use, subscription counts and unknown provider headroom. Keep credentials/private arrays out of APIs and account for monitoring overhead. | Documented contracts, tests for immutability/cleanup/overhead, clear unknown quota states; defer optional items that risk stability. |
| 11 Professional UI/docs/demo | Refine responsive layout, keyboard/nonvisual access, empty/loading/error/recovery states; document architecture/API/examples and Flutter portability; conduct the two research workflow checks and rehearse demo. Resolve license/distribution decisions with owner. | Usability observations, screenshots, runnable examples, complete docs and honest feature/limitation narrative. |
| 12 Production deployment | Select host and provider/data-use permissions with owner. Design secure TLS/WSS same-origin routing, backend secret injection, production authentication/access controls, shared quota policy if scaled, health/shutdown/restart and rollback. Prepare and review concrete deployment artifacts before external deployment. | Actual deployed URL only after authorized deployment, smoke/secret checks, operating/rollback notes, measured production behavior. No deployment currently exists. |
| 13 Final validation/submission | Clean-machine build/install and full regression; fresh live checks within account limits; final package/secret/hygiene audit, reproduce performance results, collect source/docs/demo/license as applicable, complete redacted task transcripts from both tools, confirm organizer format and submit only when authorized. | Traceable requirement-to-evidence checklist, final artifacts/checksums, reproducible instructions and actual submission receipt if submitted. |

## 18. Phase 9–13 completion status (Antigravity)

Phases 9–13 have been implemented and validated on branch `antigravity-development` (preserving `phase-8-complete` on `main`):

- **Phase 9:** Measured deterministic 1k/10k/100k fixtures, 1- and 4-instance runs, bursts, 100× create/destroy lifecycles, and browser DOM/global hygiene; optimized `SeriesStore`, `CandleAggregator`, `IntegrityLens`, and dense `CanvasPainter`.
- **Phase 10:** Implemented AI Agent-Ready API (`src/analytics/agent-context.ts`, `agentSnapshot()`, `exportAgentJSON()`), Candle Provenance Inspector (`inspected()`, `inspectAt()`, `stepInspection()`, `subscribeInspect()`), opt-in Live Performance Diagnostics (`diagnostics()`, `setDiagnostics()`, `subscribeDiagnostics()`), and gateway Resource Monitor (`GET /api/resources`).
- **Phase 10A:** Upgraded the structured agent snapshot to versioned, deeply frozen `MarketContext` (`metadata`, `marketState`, `chartContext`, `rangeIntelligence` with `absolutePriceChange` and calculation `definitions`, plus backward-compatible aliases) and added `getMarketContext()`, `exportMarketContextJSON()`, `getVisibleRange()`, `getChartState()`, `getDataIntegrity()`, `getRangeAnalytics()`, and `setInstrumentMetadata()` / `ChartOptions.instrument` on `PulseChart`.
- **TradingView-Style Workspace Upgrade:** Built full-screen workspace (`index.html`, `demo/style.css`, `demo/main.ts`) with top chart configuration toolbar (instrument search, timeframe, 7 chart types, indicator popover, undo/redo, settings popover), left vertical drawing rail (`crosshair`, `trendline`, `hline`, `vline`, `rectangle`, `fibonacci`, `measure`, `brush`, `text`, magnet/lock/hide/delete/clear), synchronized lower oscillator panes (`RSI`, `MACD`), compact Watchlist reusing shared gateway streams, and bottom quick-range & attribution toolbar; verified screenshots `docs/TV_WORKSPACE_DESKTOP.png` and `docs/TV_WORKSPACE_MOBILE.png`.
- **Phase 11 & Product Redesign:** Rebranded user-facing application to **Twelve Data Viewer** (*Real-time market visualization and intelligence*), implemented a centralized light-default / secondary-dark design system aligned with Twelve Data (`#1D1D1F`, `#2469F0`, `#F7F8FA`), added `ChartOptions.theme` / `PulseChart.setTheme()`, built the 5-region responsive chart-first workspace (`index.html`, `demo/style.css`, `demo/main.ts`) with collapsible analytics rail, keyboard candle stepping, JSON preview/copy, and Twelve Data attribution; added `docs/FLUTTER_PORTABILITY.md` and `docs/DEMO_SCRIPT.md`; updated `docs/SDK.md`, `README.md`, and `examples/*.html` while preserving `pulsechart` / `PulseChart` SDK API contracts. Visual verification screenshots retained in `docs/VIEWER_DESKTOP_LIGHT.png`, `docs/VIEWER_DESKTOP_DARK.png`, `docs/VIEWER_TABLET_LIGHT.png`, and `docs/VIEWER_MOBILE_LIGHT.png`.
- **Phase 12:** Added `Dockerfile`, `deploy/Caddyfile`, `docs/DEPLOYMENT.md`, and configurable `PULSE_GATEWAY_HOST` / `PULSE_ALLOWED_ORIGINS` + security headers on `server/gateway.ts`. External cloud hosting was not performed.
- **Phase 13:** Executed full offline + live validation (`typecheck`, `206` Vitest tests, `52` Playwright Chromium desktop/mobile-dpr2 checks, `verify:package` with `67` allowlisted files and `0` runtime dependencies, `check:api`, `verify:integration`, `verify:integrity`, `verify-browser.mjs`). See `docs/PHASE_13_FINAL_VALIDATION.json` and `docs/SUBMISSION_CHECKLIST.md`.

Remaining external items: installing/testing non-Chromium browser engines (Firefox/WebKit not installed locally) and physical mobile devices, choosing an open-source license when publishing, optional external deployment when organizer permissions are provided, and exporting the final Antigravity session transcript after the final reply.
