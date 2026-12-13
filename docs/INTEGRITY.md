# Market Data Integrity Lens

Phase 6 adds portable integrity calculations, visible annotations, provenance and targeted historical checks. It does not create absent financial records. The browser owner composes IntegrityLens with the core and data session. The analytics module itself has no browser, network or implicit clock APIs.

## Coverage definitions

All timestamps use Unix milliseconds and all windows are half-open. The caller supplies asOf. The forming time slot is excluded from coverage denominators. Analysis is limited to retained observations and successful, explicitly scoped historical checks. Unloaded time between separate checked windows is excluded and warned about. Failed requests do not turn unloaded time into a checked dataset.

Observed coverage is the number of eligible elapsed slots with a candle divided by the number of eligible elapsed slots. A past slot with a provisional candle is observed. Authoritative coverage counts only candles marked closed and complete with a non-live source. A manual historical source is caller-supplied authority, not exchange verification. Neither ratio proves that every trade or tick arrived.

The default schedule is unknown, so percentages are unavailable and absent elapsed intervals are unexplained. A continuous schedule treats every elapsed slot as eligible. A supplied session calendar needs an explicit coverage window and up to 256 non-overlapping session windows. Whole slots inside sessions are eligible. Known closures are excluded. Outside calendar coverage, percentages are unavailable. Observations outside supplied sessions are still drawn and produce a warning. Schedules are copied and frozen. The demo explicitly uses continuous schedules for its minute fixture and BTC/USD connection, and lets the user choose Unknown.

An empty or forming-only dataset has no percentage. A checked empty closed window can have zero observed coverage and a suspected interval. This is evidence of absent records in that response, not a confirmed feed failure or proof that trades occurred.

## Annotations and repair

Amber bands indicate suspected gaps under a known schedule or unexplained intervals under an unknown schedule. Gray bands indicate known closures. Green markers indicate authoritative records received after a gap had been detected. Inspection shows the interval's status and check time, or a candle's source, transport and revision. Missing records never become placeholder candles.

The service remembers first detection, scoped checks, pending/checked/empty/failed outcomes and recovery evidence. A completed check does not imply successful repair. An empty reply leaves the interval absent. A partial response heals only the returned authoritative slots. Provisional ticks can improve observed coverage but do not create authoritative recovery markers. Record revisions advance only when candle contents or their provisional/incomplete/source flags change. Repeated history is idempotent. A newer provenance observation is protected against an older one.

recoverIntegrityGap targets the first visible suspected/unexplained interval by default or an explicit supplied range. DataSession.recoverRange sends aligned from/to bounds through the gateway. The gateway translates the exclusive to bound into the provider's inclusive end_date second. Responses are validated against the requested bounds. Existing backoff, quota, cancellation, buffer and generation limits apply. Recovery leaves the historical viewport anchored.

## Public API

Construct createChart with an optional schedule. setMarketSchedule updates it. integrity accepts an optional range and asOf and returns a frozen snapshot with coverage counts, warnings, annotations, connection/recovery state and visible provenance. subscribeIntegrity returns an unsubscribe function for metadata changes. provenanceAt returns one frozen metadata record without exposing OHLC storage. loadHistory, reconcile and setTimeframe accept optional provider and observedAt context for caller-supplied observations. DataSession hooks supply Twelve Data REST/WebSocket provenance automatically. reset clears series evidence and returns the schedule to Unknown. Standalone IntegrityLens users supply normalized bars, retained bounds and observation context explicitly.

The renderer reads only visible bars and their metadata. The demo adds a text panel with the analyzed window, source counts, coverage, warnings, schedule choice and recovery action. Only six annotations are listed at once. The initial synthetic fixture deliberately withholds two existing fixture records. Repair sample gap restores those exact fixture records and retains that correction across interval changes. It never fabricates market data or replaces failed provider history with sample values.

## Bounds and ownership

Provenance capacity matches candle capacity. It retains metadata and a private comparison signature, not a second public series. Gap detection works with intervals rather than enumerating absent slots. Remembered detections are capped at 256, with a truncation warning. Historical checks are capped at 32. Eviction prunes provenance, gap evidence and checked scopes. Snapshots are bounded by retained observations and finite schedule/check limits. Destroy clears evidence, subscriptions, queues and renderer references. The demo cancels its own pending panel animation frame on page disposal.

## Evidence and limitations

Tests cover the hand-calculated two-of-three-slot example, session closures, unknown and partial calendar coverage, forming/provisional/incomplete bars, empty and partial repair, revision idempotence, scoped checks, unloaded windows, eviction, immutable snapshots and isolation. A ten-million-slot absence is represented as one annotation. Chromium desktop and DPR-2 mobile browser tests verify visible bands, panel behavior, actual SDK metadata and mocked REST repair without moving the view.

The real targeted REST check queried one already-existing BTC/USD closed minute slot and received exactly that slot. [Verification metadata](PHASE_6_RECOVERY_VERIFICATION.json) records the result. No actual provider outage was induced and no real absent candle was claimed healed. The retained [sample screenshot](PHASE_6_SAMPLE_GAP.png) and [recovered sample screenshot](PHASE_6_SAMPLE_RECOVERED.png) use labeled synthetic data.

Session calendars are host-supplied and their correctness is not independently certified. Completeness is record occupancy, not tick delivery or market truth. Forming snapshot cutoff and equal-second tick ambiguity remain provisional until authoritative reconciliation. Only the bounded history window is recovered per request, with no exhaustive pagination. Older bounded evidence may be discarded. Browser validation remains Chromium-only. No duration, frame-rate or heap-leak benchmark is claimed. Range risk analytics belongs to Phase 7 and has not started.
