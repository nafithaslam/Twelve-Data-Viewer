# Navigation and input

InteractionController owns mouse, pointer, wheel, keyboard and touch handling separately from drawing. One pointer drags the time window horizontally. Two pointers change span and midpoint using pure navigation math. Inspect mode keeps the window fixed while showing crosshair information. Resizing, switching intervals, cancellation, blur and destroy release active captures.

Wheel zoom defaults to Control or Command plus wheel. Ordinary wheel events remain available for host scrolling. SDK integrations can choose wheelZoom always or off at construction. Touch uses pan-y so vertical page scrolling remains possible. Native pointer cancellation ends a gesture cleanly. Zoom spans are limited to 2–10000 active candle intervals. No momentum or vertical price-axis dragging is implemented.

The focusable chart supports ArrowLeft/ArrowRight to pan, plus/minus to zoom, End to follow the latest interval and Escape to dismiss inspection and range selection. Demo buttons provide timeframe, zoom, Inspect, Range and Follow latest controls. Inspection mode gives touch users a direct alternative to dragging. Range mode supports timestamp selection by mouse/touch drag, with Analyze view as a keyboard-accessible alternative. Keyboard navigation does not yet provide a nonvisual candle-by-candle data readout.

SDK calls include pan(milliseconds), zoom(spanMultiplier), followLive(enabled), setInteractionMode(pan or inspect), subscribe(changeListener) and setTimeframe(timeframe, authoritativeHistory). The latter validates all history before replacing series and retains the inspected time window and layout. With a DataSession, use session.setTimeframe to request the provider interval instead of supplying manual history. Do not mix manual series replacement with an attached session.

Touch and mouse delivery were exercised through Chromium desktop/mobile Playwright projects. Physical-device behavior and other browser engines remain unverified. Resource ownership is described in the rendering and data integration documents.
