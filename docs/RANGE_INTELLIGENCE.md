# Smart Range Intelligence

Phase 7 combines a timestamp selection with financial statistics, integrity warnings and a prior-revision comparison. Its mathematical module is portable TypeScript with no browser, network or implicit-clock access. The SDK supplies private, original-resolution observations through a bounded read-only query. Zoom and pixel grouping do not change the calculation.

## Selection and sampling

Range mode supports horizontal mouse and touch dragging. Analyze view supplies a keyboard-accessible alternative, while Sample range demonstrates the deliberately incomplete synthetic fixture. Selection bounds snap outward to actual candle intervals intersecting the requested half-open range. Selecting an empty region returns false through the public API and creates no fabricated endpoints. Interactive selection pauses follow mode. Pan, zoom, resize, live append and reconciliation preserve selected timestamps. Symbol/timeframe changes and explicit full-history replacement clear the selection, preventing comparisons between incompatible datasets. Retention eviction preserves the selection but warns when selected history is no longer loaded.

Analysis uses closed, complete observations. The forming time slot, provisional candles, incomplete candles and observations in known closures are excluded. The result states both selected and actually sampled windows and all exclusion counts. A past provisional/incomplete endpoint is not silently replaced by a different endpoint for return. No-observation and single-observation cases return unavailable metrics with reasons. Price statistics describe only eligible observed bars and remain labeled as such when gaps exist.

## Calculations

Endpoint return is last close / first close minus one. Both endpoints must be positive and at least two observations are needed. Missing interior records do not prevent a labeled endpoint return, but missing/evicted endpoints or excluded elapsed endpoints do.

Volatility is the sample standard deviation of consecutive eligible log-close differences. At least three closes provide two returns. It is reported per observation interval, without annualization. Known scheduled closures permit consecutive eligible observations across the closure, including their overnight/session-to-session price movement. Unknown schedules or unresolved path gaps suppress volatility. No return is fabricated across an unexplained absent record.

Maximum drawdown is the maximum of 1 - close / running maximum close. It uses closes, not intrabar lows, and needs at least two positive closes and a sufficiently known path. Unknown schedules, missing elapsed records and incomplete/provisional elapsed data suppress path-dependent risk. Nonpositive closes suppress log-return and close-drawdown risk. Output reasons distinguish unavailable data, insufficient observations, unknown schedules, excluded endpoints and numerical overflow.

Price statistics include minimum low, maximum high, arithmetic mean close, first close and last close. The mean uses an online update with an overflow-safe weighted fallback. Log differences avoid overflowing a price ratio, and Welford accumulation computes sample variance. Nonfinite outputs become null with an explicit reason. Return and drawdown are fractions, prices are in the instrument's units and volatility uses the documented log-return unit.

## Revisions and JSON

Every selection starts at revision one. Changed selected observations or analytical quality produce a new revision with one prior summary and changed metric names. Replaying identical history, changing input order or rereading the analysis does not create a revision. Forming-only price changes do not revise closed-only statistics. The service keeps one comparison signature and at most two summaries. Prior comparisons are not nested recursively.

exportRangeJSON returns versioned JSON without initiating a download. The demo's Export JSON button downloads that string and releases its object URL. Exports include symbol, interval, selection and sampled UTC millisecond bounds, units, sampling/exclusions, source counts, integrity warnings, metrics, reasons and revision comparison. Earlier exported strings and frozen summaries retain their original values after repair. No raw candle array or provider credential is included.

## Evidence and limits

The research fixture starts with closes 100 and 110 around an absent record. Return is +10%, while path risk is unavailable. Adding the actual fixture close of 80 leaves return unchanged and produces a 20% maximum close drawdown. Two log returns have sample deviation equal to their absolute difference divided by the square root of two. Tests cover that oracle, flat/downward paths, known closures, unknown schedules, overflow, exclusions, eviction, revision replay and JSON immutability. Browser tests exercise mouse/touch selection, downloadable revisions, repair comparison and view-independent calculations.

The feature does not infer trades, strategies, execution costs, risk-free rates, annualization factors or exchange calendars. Integrity/provenance describes supplied records rather than certifying market truth. Direct standalone callers must provide matching integrity evidence and an explicit asOf clock for the same selection. Broader performance and device/browser coverage remain in later phases.
