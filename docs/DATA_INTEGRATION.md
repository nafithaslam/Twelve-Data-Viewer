# Twelve Data integration

The Node gateway owns provider credentials and networking. The browser DataSession communicates only with that gateway and applies normalized data through public core operations. The core still has no network APIs or runtime dependencies.

## Running locally

Keep TWELVE_DATA_API_KEY in ignored .env.local. Run npm run gateway to build and start the gateway on 127.0.0.1:8787. After npm run build, that gateway also serves the production demo. For Vite development, npm run dev proxies /api to the same gateway. Connect BTC/USD in the demo explicitly switches from the labeled synthetic fixture to provider data. Errors stay visible and no sample candles are substituted into the market series. Return to sample deliberately disconnects the session.

TWELVE_DATA_SYMBOLS defaults to BTC/USD. Only configured symbols are accepted, with at most eight configured symbols and sixteen browser streams. PULSE_GATEWAY_PORT changes the listen port. TWELVE_DATA_REST_PER_MINUTE defaults to eight across the gateway process. The real verification reported an account limit of 610, but the application default remains conservative. The limiter does not account for other applications using the same key. Provider 429 responses still govern access.

## Provider contracts

The official [time-series reference](https://twelvedata.com/docs/llms/market-data/time-series.md) documents symbol, interval, outputsize, timezone, ordering and date filters. Requests use native fetch, UTC, descending order and header authentication. The [authentication guide](https://twelvedata.com/docs/llms/introduction.md) documents the Authorization apikey header. URLs never contain credentials. A request accepts at most 5000 records. The gateway bounds response bodies at four MB and concurrent REST work at eight requests. Records are validated, deduplicated and sorted before delivery. Conflicting duplicate historical buckets fail validation. Null volume stays unknown.

The [WebSocket reference](https://twelvedata.com/docs/websocket/websocket-getting-started) documents the quotes/price endpoint, X-TD-APIKEY header, subscribe/unsubscribe messages, acknowledgement arrays and ten-second heartbeat. ProviderStream uses ws and shares one provider socket across browser consumers. A symbol remains subscribed while consumers exist. Acknowledgements are checked per symbol. Normalization converts price timestamps from Unix seconds into core Unix milliseconds and omits cumulative day volume. No sequence numbers are invented.

The [WebSocket FAQ](https://support.twelvedata.com/en/articles/5194610-websocket-faq) distinguishes client control-message limits from incoming price events and separates REST and subscription credits. The gateway caps control traffic at 80 messages per rolling minute, below the documented 100-per-minute limit, including heartbeats conservatively. It uses bounded exponential retry with jitter, acknowledgement timeouts, application heartbeat and protocol ping/pong checks. Permanent subscription or authentication denial is surfaced without repeated reconnect attempts. Transient provider errors reconnect. Account entitlements remain authoritative.

## Overlap and recovery

REST records whose intervals were already closed when the request began can be authoritative. A bar crossing its boundary during an in-flight request is withheld from closed history and coverage is marked unresolved. Forming bars remain provisional. A forming REST snapshot has an observation time, not an exact exchange tick cutoff. The core retains its open and extrema, accepts retained ticks into extrema, and only lets ticks later than the observation time replace its close. These combined candles are explicitly incomplete until closed-history reconciliation. Price ticks never imply volume.

DataSession subscribes while fetching history and buffers at most 10000 ticks by default. Exceeding that cap drops oldest pending ticks and exposes droppedTicks and partial coverage. Duplicate and out-of-order handling uses the existing aggregator. Different prices with the same unsequenced timestamp request reconciliation. During buffered replay, buckets covered by authoritative closed history are skipped. A later historical response cannot overwrite a newer unrelated provisional bucket.

After reconnect, an overlapping REST request starts two intervals before the last pre-disconnection tick or earliest unresolved event. Recovery is debounced by fifteen seconds by default. A new candle interval also schedules reconciliation of prior provisional bars. Work is bounded to 5000 requested records in one response. Larger interruptions remain partial and need additional application-directed history work. Empty or discontinuous responses do not claim complete coverage. Without an exchange schedule, interval absence remains unresolved rather than proof of lost trades.

History requests have abort signals, timeouts and generation checks. A later timeframe request wins even if an older transport ignores abort. Strict transport failures retry at most three times, respecting Retry-After and local cooldown. Authentication, permission and invalid-request errors do not automatically retry history. retryHistory provides an explicit retry. Stream reconnection and data-quality recovery are separate states, so an acknowledgement alone does not claim a live price was received.

Phase 6 adds recoverRange with explicit half-open bounds and scoped request/check hooks for the integrity layer. The gateway accepts optional from/to millisecond parameters and converts them into start_date/end_date. It validates returned records against the requested range. UI recovery targets a suspected interval while preserving the viewport. Empty replies stay unresolved. See [integrity contracts](INTEGRITY.md).

## Ownership and limits

PulseChart.connectData creates an owned DataSession. Chart destruction also destroys the session. Standalone DataSession users must destroy it explicitly before destroying their target engine. Destroy aborts requests, clears retry/recovery/watchdog/timeout work, clears queues, unsubscribes listeners and detaches/closes the browser socket. ProviderStream stops heartbeats and retries when its last consumer leaves. Gateway shutdown aborts REST work and closes provider and browser sockets.

This gateway is a localhost development/demo service with configured-symbol and origin checks. Public deployment, gateway user authentication, shared-key fairness, persistent history storage, exhaustive multi-page recovery and session-calendar interpretation are outside this phase. UTC epoch-aligned intraday bars are currently required. Other instruments, physical mobile devices and browser engines beyond Chromium need separate entitlement and compatibility checks. A successful snapshot does not establish long-duration reliability or a latency benchmark.

## Evidence

Deterministic tests cover provider acknowledgements, heartbeat, reconnect/resubscribe, missing acknowledgements, malformed messages, permanent denial, reference counting, normalization, timestamp units, duplicates, late events, forming overlap, stale responses, buffer limits, empty/gapped recovery, 429 cooldown, denied history and cleanup. Browser tests use explicitly mocked gateway data, while scripts/verify-integration.mjs and scripts/verify-browser.mjs separately check actual BTC/USD access. The numeric account/verification record is in [PHASE_5_LIVE_VERIFICATION.json](PHASE_5_LIVE_VERIFICATION.json), and the [production browser screenshot](PHASE_5_LIVE_BROWSER.png) contains real provider observations.
