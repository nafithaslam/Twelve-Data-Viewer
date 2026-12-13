# Canvas rendering contract

Phase 3 adds a browser renderer and public browser owner. The portable core is unchanged. `createChart(container, { symbol, timeframe })` creates a PulseChart that owns its engine and renderer. The container needs explicit height. Each instance has separate surfaces, subscriptions and frame queues. The demo imports only the public SDK entry.

## Drawing

The lower Canvas draws background, grid, UTC ticks, axes and OHLC candles. Green indicates up, rose indicates down. Provisional candles use outlined bodies and dashed wicks. The close guide and price tag refer to the last visible candle, which may be historical. The upper Canvas draws crosshair, cursor-price tag, timestamp and inspected OHLC. Inspection snaps within observed slots. Missing intervals show no candle. Pointer leave clears the overlay. Navigation and touch gesture controllers remain Phase 4.

Layout reserves 16 units on the left, 94 for the price axis, 42 above and 34 below. Plot dimensions are sent to the core. Candles are centered in their interval and clipped. Bodies have a maximum width of 18 units and minimum height of one backing pixel. Wick and grid centerlines align to device-pixel centers. Small layouts omit data drawing and empty views show a message.

Only engine.visible supplies data. Base redraws copy that visible slice. Pointer movement reuses the cached visible snapshot and binary-searches inspection targets. Raw history is never stored on DOM elements. Canvas text is not an accessible data table. The chart has an accessible description, but keyboard and nonvisual analysis support remains future work.

## DPI and lifecycle

Logical dimensions are separate from integer backing dimensions. Context transforms apply the pixel ratio, capped at four, 8192 backing pixels per dimension and approximately 16 million pixels per surface. Extreme sizes trade resolution for bounded allocation. ResizeObserver, window resize and a resolution media query detect layout and DPI changes. Temporal viewport bounds survive resizing. Zero-size hosts can recover when sized.

FrameScheduler coalesces dirty layers into one frame. Base updates also refresh the overlay. Pointer-only updates do not repaint candles. No continuous animation loop runs while idle. FrameClock is injectable for deterministic tests.

CanvasRenderer owns its root, canvases, resize observer, resolution listener, window listener, engine subscription and pending frame. InteractionController now owns pointer and keyboard input. Destroy removes owned resources and resets backing dimensions to zero. CanvasRenderer does not destroy an externally supplied engine. PulseChart destroys data session, input controller, renderer and then core. Repeated destruction is safe.

## Verification and limits

Run npm test, npm run typecheck, npm run build and npm run test:browser. Install browser assets with npx playwright install chromium. Unit tests check drawing geometry, clipping, provisional styling, gaps, dojis, visible-only work, axes, pixel alignment and scheduling. Playwright uses Chromium at desktop DPR 1 and mobile DPR 2, checks actual pixels and overlay clearing, coalesced updates, idle scheduling, resize anchoring, destruction and separate instances. Screenshots are saved under ignored test-results.

The demo starts with a clearly labeled synthetic fixture and can explicitly connect to the gateway. ES module/IIFE distributions and declarations are now provided in Phase 8. Phase 7 adds a timestamp-anchored range shade on the overlay. Dense views can overlap candles because grouping awaits profiling. These checks do not establish frame-rate or memory-leak benchmarks. Other browser engines have not been tested.
