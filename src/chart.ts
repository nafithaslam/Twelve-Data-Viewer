import { ChartEngine } from './core/chart-engine';
import type { CoreConfig } from './core/chart-state';
import { timestamp, type Candle, type PriceEvent, type Range, type Timeframe } from './core/types';
import { CanvasRenderer, type InspectEvent, type RenderDiagnostics } from './rendering/canvas-renderer';
import type { ChartThemeMode } from './rendering/canvas-painter';
import { InteractionController, type InteractionMode, type InteractionOptions } from './interaction/interaction-controller';
import type { EngineChange } from './core/chart-engine';
import { DataSession, type DataSessionOptions } from './data/data-session';
import { IntegrityLens, type IntegritySnapshot, type MarketSchedule, type ObservationContext } from './analytics/integrity-lens';
import { EventEmitter } from './core/event-emitter';
import { TimeframeEngine } from './core/timeframe-engine';
import type { HistoryBatch, HistoryRequest } from './data/contracts';
import { RangeIntelligence, snapRangeSelection } from './analytics/range-intelligence';
import { buildAgentSnapshot, type AgentChartSnapshot } from './analytics/agent-context';

export type InspectedCandle = InspectEvent;
export interface ChartOptions extends Partial<CoreConfig>, InteractionOptions { readonly symbol: string; readonly timeframe?: Timeframe; readonly schedule?: MarketSchedule; readonly diagnostics?: boolean; readonly theme?: ChartThemeMode }
export interface HistoryContext { readonly provider?: string; readonly observedAt?: number }
/** Browser SDK owner. Core-only consumers can use ChartEngine independently. */
export class PulseChart {
  #engine: ChartEngine;
  #renderer: CanvasRenderer;
  #interaction: InteractionController;
  #session: DataSession | null = null;
  #lens: IntegrityLens;
  #integrityEvents = new EventEmitter<void>();
  #unsubscribeIntegrity: () => void;
  #destroyed = false;
  #ranges = new RangeIntelligence();
  #rangeEvents = new EventEmitter<void>();
  #inspectEvents = new EventEmitter<InspectedCandle>();
  #inspected: InspectedCandle | null = null;
  constructor(container: HTMLElement, options: ChartOptions) {
    const { symbol, timeframe = '1min', wheelZoom, schedule, diagnostics, theme, ...config } = options;
    this.#engine = new ChartEngine(symbol, timeframe, config);
    this.#lens = new IntegrityLens(config.capacity); if (schedule) this.#lens.setSchedule(schedule);
    try {
      this.#renderer = new CanvasRenderer(container, this.#engine, {
        ...(diagnostics === undefined ? {} : { diagnostics }),
        ...(theme === undefined ? {} : { theme }),
        integrity: () => this.integrity(),
        selection: () => this.#ranges.selection(),
        onInspect: event => {
          this.#inspected = event.candle || event.annotation ? event : null;
          if (!this.#destroyed) this.#inspectEvents.emit(event);
        },
      });
    }
    catch (error) { this.#engine.destroy(); throw error; }
    try { this.#interaction = new InteractionController(this.#engine, this.#renderer, wheelZoom === undefined ? {} : { wheelZoom }, bounds => { if (!bounds || !this.selectRange(bounds)) this.clearRange(); }); }
    catch (error) { this.#renderer.destroy(); this.#engine.destroy(); throw error; }
    this.#unsubscribeIntegrity = this.#engine.subscribe(event => { if (event.kind === 'reset') this.clearRange(); if (event.evicted > 0) this.#lens.prune(this.#engine.seriesBounds(), true); this.#notifyIntegrity(); });
  }
  #notifyIntegrity(): void { if (!this.#destroyed) { this.#renderer.invalidateIntegrity(); this.#integrityEvents.emit(); if (this.#ranges.selection()) this.#rangeEvents.emit(); } }
  #context(context: HistoryContext, transport: ObservationContext['transport']): ObservationContext {
    const observedAt = context.observedAt ?? Date.now(), provider = context.provider ?? 'application';
    timestamp(observedAt); if (typeof provider !== 'string' || provider.length === 0 || provider.length > 64) throw new RangeError('Invalid provider');
    return { observedAt, provider, transport };
  }
  #record(candles: readonly Candle[], context: ObservationContext): void { this.#lens.record(candles, context, this.#engine.seriesBounds()); this.#notifyIntegrity(); }
  loadHistory(candles: readonly Candle[], context: HistoryContext = {}): void {
    const source = this.#context(context, 'manual'); this.#engine.loadHistory(candles); this.clearRange(); this.#lens.reset(); this.#record(candles, source);
  }
  reconcile(candles: readonly Candle[], context: HistoryContext = {}): void { const source = this.#context(context, 'manual'); this.#engine.reconcile(candles); this.#record(candles, source); }
  seedProvisional(candle: Candle, observedAt: number): void { this.#engine.seedProvisional(candle, observedAt); this.#record(this.#engine.candlesInRange({ from: candle.time, to: candle.time + TimeframeEngine.duration(this.state().timeframe) }), { observedAt, provider: 'application', transport: 'manual' }); }
  push(event: PriceEvent, context: HistoryContext = {}) { const source = this.#context(context, 'manual'); const result = this.#engine.push(event); if (result.candle) this.#record([result.candle], source); return result; }
  setViewport(range: Range): void { this.#engine.setViewport(range); }
  setTimeframe(timeframe: Timeframe, history: readonly Candle[], context: HistoryContext = {}): void { const source = this.#context(context, 'derived'); this.#engine.setTimeframe(timeframe, history); this.#lens.reset(); this.#record(history, source); }
  reset(symbol: string, timeframe: Timeframe = this.#engine.state().timeframe): void { this.#engine.reset(symbol, timeframe); this.#session?.destroy(); this.#session = null; this.#lens.reset(); this.#lens.setSchedule({ kind: 'unknown' }); this.#notifyIntegrity(); }
  #checkScope(request: HistoryRequest, at: number, batch?: HistoryBatch): Range | null {
    const from = request.from ?? batch?.closed[0]?.time;
    const to = request.to ?? TimeframeEngine.bucket(at, request.timeframe);
    return from !== undefined && to > from ? Object.freeze({ from, to }) : null;
  }
  connectData(options: DataSessionOptions = {}): DataSession {
    this.#session?.destroy();
    const session = new DataSession(this.#engine, options, {
      historyRequested: (request, at) => { this.#lens.recordCheck(this.#checkScope(request, at), at, 'pending'); this.#notifyIntegrity(); },
      historyApplied: (batch, request, initial) => {
        if (initial) this.#lens.reset();
        const retained = this.#engine.seriesBounds();
        this.#lens.record(batch.closed, { provider: 'Twelve Data', transport: 'rest', observedAt: batch.observedAt }, retained);
        if (batch.forming) this.#lens.record(this.#engine.candlesInRange({ from: batch.forming.time, to: batch.forming.time + TimeframeEngine.duration(batch.timeframe) }), { provider: 'Twelve Data', transport: 'rest', observedAt: batch.observedAt }, retained);
        this.#lens.recordCheck(this.#checkScope(request, batch.observedAt, batch), batch.observedAt, batch.closed.length === 0 ? 'empty' : 'checked'); this.#notifyIntegrity();
      },
      historyFailed: (request, at) => { this.#lens.recordCheck(this.#checkScope(request, at), at, 'failed'); this.#notifyIntegrity(); },
      tickApplied: (candle, at) => this.#record([candle], { provider: 'Twelve Data', transport: 'websocket', observedAt: at }),
      stateChanged: state => { if (this.#lens.setConnection(state.phase, state.recovery)) this.#notifyIntegrity(); },
    });
    this.#session = session; session.start(); return session;
  }
  integrity(options: { readonly range?: Range; readonly asOf?: number } = {}): IntegritySnapshot {
    const state = this.#engine.state(), bounds = options.range ?? state.viewport.time;
    return this.#lens.snapshot(this.#engine.candlesInRange(bounds), bounds, this.#engine.seriesBounds(), state.timeframe, options.asOf ?? Date.now());
  }
  provenanceAt(time: number) { return this.#lens.provenanceAt(time); }
  selectRange(requested: Range): boolean {
    if (this.#destroyed) throw new Error('Chart destroyed');
    const frame = this.state().timeframe, duration = TimeframeEngine.duration(frame);
    const from = TimeframeEngine.bucket(Math.floor(requested.from), frame), to = TimeframeEngine.bucket(Math.ceil(requested.to) - 1, frame) + duration;
    const selection = snapRangeSelection(this.#engine.candlesInRange({ from, to }), requested, frame);
    if (!selection) return false;
    this.#ranges.select(selection); this.#renderer.invalidateOverlay(); this.#rangeEvents.emit(); return true;
  }
  selectedRange(): Range | null { return this.#ranges.selection(); }
  rangeAnalysis(options: { readonly asOf?: number } = {}) {
    const selection = this.#ranges.selection(); if (!selection) return null;
    const state = this.state(), asOf = options.asOf ?? Date.now();
    return this.#ranges.update(this.#engine.candlesInRange(selection), { symbol: state.symbol, timeframe: state.timeframe, asOf, integrity: this.integrity({ range: selection, asOf }) });
  }
  exportRangeJSON(options: { readonly asOf?: number } = {}): string { this.rangeAnalysis(options); return this.#ranges.exportJSON(); }
  clearRange(): void { this.#ranges.clear(); if (!this.#destroyed) { this.#renderer.invalidateOverlay(); this.#rangeEvents.emit(); } }
  subscribeRange(listener: () => void): () => void { return this.#rangeEvents.subscribe(listener); }
  setMarketSchedule(schedule: MarketSchedule): void { if (this.#destroyed) throw new Error('Chart destroyed'); this.#lens.setSchedule(schedule); this.#notifyIntegrity(); }
  subscribeIntegrity(listener: () => void): () => void { return this.#integrityEvents.subscribe(listener); }
  async recoverIntegrityGap(bounds?: Range): Promise<void> {
    if (!this.#session) throw new Error('Gap recovery requires a connected DataSession');
    const gap = bounds ?? this.integrity().annotations.find(item => item.kind === 'suspected-gap' || item.kind === 'unexplained-interval');
    if (gap) await this.#session.recoverRange(gap);
  }
  inspected(): InspectedCandle | null { return this.#inspected; }
  subscribeInspect(listener: (event: InspectedCandle) => void): () => void { return this.#inspectEvents.subscribe(listener); }
  inspectAt(time: number | null): void {
    if (this.#destroyed) throw new Error('Chart destroyed');
    if (time !== null) timestamp(time);
    this.#renderer.setCrosshairAtTime(time);
  }
  stepInspection(direction: -1 | 1): InspectedCandle | null {
    if (this.#destroyed) throw new Error('Chart destroyed');
    const bars = this.#engine.visible();
    if (bars.length === 0) { this.inspectAt(null); return null; }
    const current = this.#inspected?.candle?.time;
    let index = current === undefined ? (direction > 0 ? 0 : bars.length - 1) : bars.findIndex(b => b.time === current) + direction;
    if (index < 0) index = 0;
    if (index >= bars.length) index = bars.length - 1;
    const candle = bars[index]!;
    this.inspectAt(candle.time);
    const snapshot = this.integrity();
    const provenance = this.#lens.provenanceAt(candle.time);
    const event: InspectedCandle = Object.freeze({ candle, provenance, annotation: snapshot.annotations.find(a => candle.time >= a.from && candle.time < a.to && a.kind !== 'recovered') ?? null, at: candle.time });
    this.#inspected = event;
    this.#inspectEvents.emit(event);
    return event;
  }
  theme(): ChartThemeMode { return this.#renderer.theme(); }
  setTheme(mode: ChartThemeMode): void { if (this.#destroyed) throw new Error('Chart destroyed'); this.#renderer.setTheme(mode); }
  diagnostics(): RenderDiagnostics { return this.#renderer.diagnostics(); }
  setDiagnostics(enabled: boolean): void { if (this.#destroyed) throw new Error('Chart destroyed'); this.#renderer.setDiagnostics(enabled); }
  subscribeDiagnostics(listener: (stats: RenderDiagnostics) => void): () => void { return this.#renderer.subscribeDiagnostics(listener); }
  agentSnapshot(options: { readonly asOf?: number } = {}): AgentChartSnapshot {
    const asOf = options.asOf ?? Date.now();
    timestamp(asOf);
    const state = this.state();
    return buildAgentSnapshot({
      symbol: state.symbol,
      timeframe: state.timeframe,
      size: state.size,
      retainedBounds: this.#engine.seriesBounds(),
      viewport: state.viewport,
      visibleBars: this.#engine.visible(),
      integrity: this.integrity({ asOf }),
      range: this.rangeAnalysis({ asOf }),
      asOf,
    });
  }
  exportAgentJSON(options: { readonly asOf?: number } = {}): string { return JSON.stringify(this.agentSnapshot(options), null, 2); }
  zoom(factor: number): void { this.#interaction.zoom(factor); }
  pan(milliseconds: number): void { this.#engine.pan(milliseconds); }
  followLive(enabled = true): void { this.#engine.followLive(enabled); }
  setInteractionMode(mode: InteractionMode): void { this.#interaction.setMode(mode); }
  subscribe(listener: (event: Readonly<EngineChange>) => void): () => void { return this.#engine.subscribe(listener); }
  state() { return this.#engine.state(); }
  resize(width: number, height: number, pixelRatio?: number): void { this.#renderer.resize(width, height, pixelRatio); }
  destroy(): void { if (this.#destroyed) return; this.#destroyed = true; this.#session?.destroy(); this.#session = null; this.#unsubscribeIntegrity(); this.#integrityEvents.destroy(); this.#rangeEvents.destroy(); this.#inspectEvents.destroy(); this.#inspected = null; this.#ranges.destroy(); this.#lens.destroy(); this.#interaction.destroy(); this.#renderer.destroy(); this.#engine.destroy(); }
}
export function createChart(container: HTMLElement, options: ChartOptions): PulseChart { return new PulseChart(container, options); }
