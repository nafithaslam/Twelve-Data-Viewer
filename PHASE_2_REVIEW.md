# Phase 2 readiness review

Phase 2 is implemented. Contracts and known limitations are documented in [docs/CORE.md](docs/CORE.md). The earlier readiness findings below are retained as design context and are addressed by explicit behavior and behavioral tests.

## Validation result

Supersedes the earlier review-only validation. ChartEngine, ChartState, SeriesStore, CandleAggregator, TimeframeEngine, TimeScale, PriceScale, ViewportManager and EventEmitter now exist. Final validation results are recorded in IMPLEMENTATION_PLAN.md. Acceptance is based on behavioral tests as well as compilation. Phase 3 implementation remains unstarted.

Final evidence is 53 passing tests, zero failures, successful strict TypeScript checks for the application and core without browser types, and successful production demo build. The new tests include architecture import checks, all six permutations of a sequenced aggregation fixture and sustained insertion across 1000 buckets with capacity eight. Phase 2 acceptance passed with the limitations documented in docs/CORE.md and IMPLEMENTATION_PLAN.md.

## Findings and required implementation decisions

1. The original bucket expression calculated an index without explicitly deriving a timestamp. DECISIONS.md now distinguishes index from start. Test nonzero origins, exact boundaries and timestamps before the origin.
2. Sorting ticks alone cannot support arbitrary late corrections under bounded memory. Define a bounded correction window with event-time ordering and retained evidence. Older ambiguous events should request reconciliation instead of silently changing open or close. Cap retained ticks and duplicate identities as well as bars. A cap overflow must surface uncertainty.
3. Arrival order is insufficient to establish open and close for different prices at the same timestamp without a reliable sequence. Define a deterministic ambiguity policy. Exact replays must be idempotent. Do not claim permutation invariance where the provider supplies insufficient ordering information.
4. Historical bars and ticks cannot be combined without an ownership rule. Core operations should distinguish replacing authoritative bars from applying provisional ticks. A historical refresh must not erase a newer provisional observation. Adapter request generations belong in Phase 5, while normalized merge behavior needs unit tests in Phase 2.
5. Empty views, zero-sized layouts, a single timestamp, flat prices and nonfinite inputs need explicit results. Reject malformed inputs before mutation. Define scale inversion only for valid nonzero domains and ranges. Price padding must stay finite at extreme magnitudes.
6. Bounded retention can evict an inspected candle. Preserve the historical time anchor while available, then emit an explicit eviction result and clamp to a documented position. Never silently switch into follow-live mode. Test insertion before the viewport and append while panned away.
7. TypeScript without DOM types is useful but does not prohibit imports of browser modules or network globals provided elsewhere. Inspect the full core import graph. Core tests should run in Node without browser shims. Avoid importing ws, Vite, timers or network APIs into the core.
8. Event delivery and ownership need contracts. Define behavior for unsubscribe during dispatch, subscribe during dispatch, listener exceptions, reentrant mutations and destroy during notification. Repeated destroy and unsubscribe must be safe. Exposed records and snapshots must resist caller mutation.

## Phase 2 exit evidence

Behavioral tests cover invalid OHLC bounds and negative volume, sorted unique timestamps, duplicate replay, out-of-order events, tie ambiguity, authoritative overlap, interval boundaries, missing buckets without synthetic candles, storage and correction limits, immutable snapshots, independent instances, visible-range queries, valid coordinate round trips, empty and flat scales, anchored viewport updates and disposal. Hand-calculated fixtures and all six permutations of a sequenced three-event fixture verify aggregation results.
