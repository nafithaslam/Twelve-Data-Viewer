import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { gzipSync } from 'node:zlib';

const root = process.cwd(), npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Run package verification through npm run verify:package');
function run(executable, args, cwd = root) {
  const result = spawnSync(executable, args, { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) { console.error(result.stdout, result.stderr); throw new Error('Package verification command failed'); }
  return result.stdout;
}
mkdirSync('artifacts', { recursive: true });
const packed = JSON.parse(run(process.execPath, [npmCli, 'pack', '--ignore-scripts', '--json', '--pack-destination', 'artifacts']))[0];
const forbidden = packed.files.filter(file => /(^|\/)(\.env[^/]*|ai-transcripts|server|tests|test-results|\.git)(\/|$)|\.log$/.test(file.path));
if (forbidden.length) throw new Error('Package allowlist included private/development files');
const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
if (Object.keys(manifest.dependencies ?? {}).length !== 0) throw new Error('SDK has unexpected runtime dependencies');
if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const credential = process.env.TWELVE_DATA_API_KEY?.trim();
function walk(directory) { return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(join(directory, entry.name)) : [join(directory, entry.name)]); }
if (credential) for (const file of walk('dist/sdk')) if (readFileSync(file).includes(Buffer.from(credential))) throw new Error('Credential appeared in SDK output');
const consumer = resolve('artifacts', `consumer-${Date.now()}`); mkdirSync(consumer);
writeFileSync(join(consumer, 'package.json'), JSON.stringify({ private: true, type: 'module', dependencies: { pulsechart: `file:../${packed.filename}` } }, null, 2));
run(process.execPath, [npmCli, 'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'], consumer);
if (credential) for (const file of packed.files) if (readFileSync(join(consumer, 'node_modules', 'pulsechart', file.path)).includes(Buffer.from(credential))) throw new Error('Credential appeared in installed package');
writeFileSync(join(consumer, 'runtime.mjs'), `
import assert from 'node:assert/strict';
import { createChart, VERSION } from 'pulsechart';
import { ChartEngine } from 'pulsechart/core';
import { IntegrityLens, RangeIntelligence } from 'pulsechart/analytics';
import { DataError, DataSession } from 'pulsechart/data';
assert.equal(VERSION, ${JSON.stringify(manifest.version)});
assert.equal(typeof createChart, 'function'); assert.equal(typeof DataSession, 'function'); assert.equal(new DataError(429).code, 429);
assert.equal(typeof globalThis.document, 'undefined');
const bars = [100,80,110].map((close, i) => ({ time:i*60000,open:close,high:close+1,low:close-1,close,provisional:false,source:'history' }));
const engine = new ChartEngine('TEST'); engine.loadHistory(bars); assert.equal(engine.state().size,3);
const lens = new IntegrityLens(); lens.setSchedule({kind:'continuous'}); const bounds={from:0,to:180000};
const model = new RangeIntelligence(); model.select(bounds); const analysis=model.update(bars,{symbol:'TEST',timeframe:'1min',asOf:240000,integrity:lens.snapshot(bars,bounds,bounds,'1min',240000)});
assert.ok(Math.abs(analysis.metrics.maximumDrawdown.value-0.2)<1e-12);
engine.destroy(); model.destroy(); lens.destroy();
`);
run(process.execPath, ['runtime.mjs'], consumer);
writeFileSync(join(consumer, 'browser-consumer.ts'), `
import { createChart, type Candle, type RangeAnalysis, type HistoryContext } from 'pulsechart';
import { DataSession } from 'pulsechart/data';
export function example(host: HTMLElement, bars: readonly Candle[]): RangeAnalysis | null {
 const chart = createChart(host,{symbol:'TEST',timeframe:'1min',schedule:{kind:'continuous'}});
 const context: HistoryContext = {provider:'consumer-fixture',observedAt:240000};
 chart.loadHistory(bars,context); chart.selectRange({from:0,to:180000}); const result = chart.rangeAnalysis(); chart.destroy(); return result;
}
export const sessionType: typeof DataSession = DataSession;
// @ts-expect-error Unsupported intervals must remain a compile-time error.
createChart(document.body,{symbol:'TEST',timeframe:'2min'});
`);
writeFileSync(join(consumer, 'portable-consumer.ts'), `
import { ChartEngine, type Candle } from 'pulsechart/core';
import { IntegrityLens, RangeIntelligence, type RangeSummary } from 'pulsechart/analytics';
export const engine = new ChartEngine('TEST'); export const lens = new IntegrityLens(); export const ranges = new RangeIntelligence();
export type Summary = RangeSummary; export type Bar = Candle;
`);
for (const [file, libs] of [['browser-consumer.ts', ['ES2022', 'DOM']], ['portable-consumer.ts', ['ES2022']]]) {
  writeFileSync(join(consumer, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', lib: libs, types: [], strict: true, noEmit: true, skipLibCheck: false }, files: [file] }));
  run(process.execPath, [resolve('node_modules/typescript/bin/tsc'), '-p', 'tsconfig.json'], consumer);
}
function graph(entry) {
  const visited = new Set();
  function visit(file) { if (visited.has(file)) return; visited.add(file); const source = readFileSync(file, 'utf8'); for (const match of source.matchAll(/(?:from\s*|import\s*)['"](\.[^'"]+)['"]/g)) visit(resolve(dirname(file), match[1])); }
  visit(resolve('dist/sdk', entry)); const bytes = Buffer.concat([...visited].sort().map(file => readFileSync(file))); return { files: visited.size, bytes: bytes.length, gzipBytes: gzipSync(bytes).length };
}
const report = { checkedAt: new Date().toISOString(), package: packed.filename, packageBytes: packed.size, unpackedBytes: packed.unpackedSize, fileCount: packed.files.length, runtimeDependencies: 0, nodeImports: 'passed', nodeNextBrowserTypes: 'passed', domFreePortableTypes: 'passed', privateFileCheck: 'passed', credentialScan: credential ? 'passed' : 'not-configured', esmTransitive: graph('index.js'), coreTransitive: graph('core.js'), iife: { bytes: readFileSync('dist/sdk/pulsechart.iife.js').length, gzipBytes: gzipSync(readFileSync('dist/sdk/pulsechart.iife.js')).length } };
writeFileSync('docs/PHASE_8_PACKAGE_VERIFICATION.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
