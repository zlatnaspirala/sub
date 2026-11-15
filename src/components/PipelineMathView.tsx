import { useMemo, useState } from 'react';

type StrategyId = 'raw-rgba' | 'jpeg-full' | 'dirty-tiles' | 'webcodecs-h264';

interface StrategySpec {
  id: StrategyId;
  label: string;
  description: string;
  baseRatio: number;
  decodeMsBase: number;
  scalesWithActivity: boolean;
}

const STRATEGIES: StrategySpec[] = [
  {
    id: 'raw-rgba',
    label: 'Raw Uncompressed RGBA',
    description: '4 bytes per pixel sent directly via binary WebSocket (zlib optional). Unusable above tiny viewports.',
    baseRatio: 1.0,
    decodeMsBase: 4.5,
    scalesWithActivity: false,
  },
  {
    id: 'jpeg-full',
    label: 'Full-Frame JPEG / WebP',
    description: 'Each frame compressed independently (~25:1). Simple to implement in Node.js sharp + Client createImageBitmap().',
    baseRatio: 0.04,
    decodeMsBase: 2.8,
    scalesWithActivity: false,
  },
  {
    id: 'dirty-tiles',
    label: '64×64 Dirty-Tile Diff + WebP',
    description: 'Host hashes 64×64 blocks in JS/Wasm and sends only changed tiles. Huge savings for coding & desktop apps.',
    baseRatio: 0.042,
    decodeMsBase: 1.6,
    scalesWithActivity: true,
  },
  {
    id: 'webcodecs-h264',
    label: 'Inter-Frame H.264 / VP9 (WebCodecs)',
    description: 'Motion vectors & P-frames via hardware encoder + Client JS VideoDecoder API. Lowest bandwidth for video/gaming.',
    baseRatio: 0.0085,
    decodeMsBase: 0.9,
    scalesWithActivity: true,
  },
];

const RESOLUTIONS = [
  { label: '1280 × 720 (720p)', width: 1280, height: 720 },
  { label: '1920 × 1080 (1080p)', width: 1920, height: 1080 },
  { label: '2560 × 1440 (1440p)', width: 2560, height: 1440 },
  { label: '3840 × 2160 (4K)', width: 3840, height: 2160 },
];

export function PipelineMathView() {
  const [resIndex, setResIndex] = useState(1);
  const [fps, setFps] = useState(24);
  const [strategyId, setStrategyId] = useState<StrategyId>('dirty-tiles');
  const [activityPct, setActivityPct] = useState(18);
  const [mobileTab, setMobileTab] = useState<'metrics' | 'rules'>('metrics');

  const resolution = RESOLUTIONS[resIndex];
  const strategy = STRATEGIES.find((s) => s.id === strategyId) ?? STRATEGIES[2];

  const stats = useMemo(() => {
    const pixels = resolution.width * resolution.height;
    const rawFrameBytes = pixels * 4;
    const rawMbps = (rawFrameBytes * 8 * fps) / 1_000_000;

    const activityFactor = strategy.scalesWithActivity ? Math.max(0.05, activityPct / 100) : 1;
    const effectiveRatio =
      strategy.id === 'webcodecs-h264'
        ? strategy.baseRatio * (0.35 + 0.65 * activityFactor)
        : strategy.baseRatio * activityFactor;

    const encodedFrameBytes = Math.max(1024, Math.round(rawFrameBytes * effectiveRatio));
    const binaryMbps = (encodedFrameBytes * 8 * fps) / 1_000_000;
    const base64Mbps = binaryMbps * 1.3333;

    const pixelScale = pixels / (1920 * 1080);
    const decodeMs = strategy.decodeMsBase * pixelScale * (strategy.scalesWithActivity ? 0.35 + 0.65 * activityFactor : 1);
    const frameBudgetMs = 1000 / fps;

    return {
      rawFrameMB: rawFrameBytes / (1024 * 1024),
      rawMbps,
      encodedFrameKB: encodedFrameBytes / 1024,
      binaryMbps,
      base64Mbps,
      decodeMs,
      frameBudgetMs,
      withinBudget: decodeMs < frameBudgetMs * 0.6,
    };
  }, [resolution, fps, strategy, activityPct]);

  return (
    <div className="space-y-3 md:space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-white md:text-xl">
          Pipeline Math
        </h1>
        <p className="md:hidden mt-0.5 text-xs text-zinc-400">
          Resolution, FPS &amp; codec &rarr; live WebSocket bitrate.
        </p>
        <p className="hidden md:block mt-0.5 text-xs text-zinc-400">
          Model why raw Node.js buffers saturate TCP and when dirty-tile diffing or WebCodecs becomes necessary in Client JS.
        </p>
      </div>

      {/* Controls Grid */}
      <div className="sub7-panel grid gap-3 p-3 md:p-4 md:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <label htmlFor="res-select" className="block text-xs font-medium text-zinc-400">
            Resolution
          </label>
          <select
            id="res-select"
            value={resIndex}
            onChange={(e) => setResIndex(Number(e.target.value))}
            className="sub7-well w-full min-h-[40px] px-3 py-2 text-xs md:text-sm text-white focus:border-[#737dff] focus:outline-none"
          >
            {RESOLUTIONS.map((r, i) => (
              <option key={r.label} value={i} className="bg-black text-white">
                {r.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="fps-range" className="font-medium text-zinc-400">
              Target FPS
            </label>
            <span className="font-mono text-[#38bdf8] tabular-nums">{fps} fps</span>
          </div>
          <input
            id="fps-range"
            type="range"
            min={5}
            max={60}
            step={1}
            value={fps}
            onChange={(e) => setFps(Number(e.target.value))}
            className="w-full h-2 accent-[#737dff] cursor-pointer"
          />
          <div className="flex justify-between text-[11px] font-mono text-zinc-500 tabular-nums">
            <span>5 fps</span>
            <span>30 fps</span>
            <span>60 fps</span>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="strategy-select" className="block text-xs font-medium text-zinc-400">
            Encoding
          </label>
          <select
            id="strategy-select"
            value={strategyId}
            onChange={(e) => setStrategyId(e.target.value as StrategyId)}
            className="sub7-well w-full min-h-[40px] px-3 py-2 text-xs md:text-sm text-white focus:border-[#737dff] focus:outline-none"
          >
            {STRATEGIES.map((s) => (
              <option key={s.id} value={s.id} className="bg-black text-white">
                {s.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="activity-range" className="font-medium text-zinc-400">
              Changed Screen Area
            </label>
            <span className="font-mono text-[#38bdf8] tabular-nums">{activityPct}%</span>
          </div>
          <input
            id="activity-range"
            type="range"
            min={5}
            max={100}
            step={1}
            value={activityPct}
            disabled={!strategy.scalesWithActivity}
            onChange={(e) => setActivityPct(Number(e.target.value))}
            className="w-full h-2 accent-[#737dff] disabled:opacity-40 cursor-pointer"
          />
          <div className="flex justify-between text-[11px] text-zinc-500">
            <span>5% Typing</span>
            <span>45% Scroll</span>
            <span>100% Video</span>
          </div>
        </div>
      </div>

      {/* Desktop Strategy Summary */}
      <div className="hidden md:block sub7-well px-3 py-2 text-xs text-zinc-300">
        <span className="font-semibold text-[#38bdf8]">{strategy.label}:</span> {strategy.description}
      </div>

      {/* Mobile Tab Switcher: Metrics vs Key Rules */}
      <div className="md:hidden grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => setMobileTab('metrics')}
          className={`min-h-[40px] px-3 py-1.5 text-xs font-semibold cursor-pointer ${
            mobileTab === 'metrics' ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
          }`}
        >
          Live Bitrate
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('rules')}
          className={`min-h-[40px] px-3 py-1.5 text-xs font-semibold cursor-pointer ${
            mobileTab === 'rules' ? 'sub7-nav-btn-active' : 'sub7-nav-btn'
          }`}
        >
          Key Rules
        </button>
      </div>

      {/* Output Metrics Strip */}
      <div
        className={`sub7-panel grid-cols-2 gap-px overflow-hidden bg-[#0284c7] sm:grid-cols-2 lg:grid-cols-4 ${
          mobileTab === 'metrics' ? 'grid' : 'hidden md:grid'
        }`}
      >
        <div className="bg-black p-3 md:p-3.5">
          <div className="text-[11px] md:text-xs text-zinc-400">Raw Frame</div>
          <div className="mt-1 font-mono text-lg md:text-xl font-semibold text-white tabular-nums">
            {stats.rawFrameMB.toFixed(2)} MB
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-zinc-500 tabular-nums">
            {stats.rawMbps.toFixed(0)} Mbps @ {fps} fps
          </div>
        </div>

        <div className="bg-[#06407a] p-3 md:p-3.5">
          <div className="text-[11px] md:text-xs text-zinc-200">Encoded / Frame</div>
          <div className="mt-1 font-mono text-lg md:text-xl font-semibold text-white tabular-nums">
            {stats.encodedFrameKB >= 1024
              ? `${(stats.encodedFrameKB / 1024).toFixed(2)} MB`
              : `${stats.encodedFrameKB.toFixed(1)} KB`}
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-[#7dd3fc] tabular-nums">
            +13 B header / packet
          </div>
        </div>

        <div className="bg-black p-3 md:p-3.5">
          <div className="text-[11px] md:text-xs text-zinc-400">Binary WS Bitrate</div>
          <div className="mt-1 font-mono text-lg md:text-xl font-semibold text-white tabular-nums">
            {stats.binaryMbps.toFixed(2)} Mbps
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-amber-300 tabular-nums">
            {stats.base64Mbps.toFixed(2)} Mbps Base64
          </div>
        </div>

        <div className="bg-black p-3 md:p-3.5">
          <div className="text-[11px] md:text-xs text-zinc-400">Client Decode</div>
          <div
            className={`mt-1 font-mono text-lg md:text-xl font-semibold tabular-nums ${
              stats.withinBudget ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {stats.decodeMs.toFixed(1)} ms
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-zinc-500 tabular-nums">
            Budget {stats.frameBudgetMs.toFixed(1)} ms ({stats.withinBudget ? 'OK' : 'Drops'})
          </div>
        </div>
      </div>

      {/* Mobile Compact Rules */}
      {mobileTab === 'rules' && (
        <div className="md:hidden sub7-panel divide-y divide-[#0284c7]/50 bg-black text-xs">
          <div className="p-2.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[#38bdf8]">ArrayBuffer</span>
            <span className="text-zinc-300">Binary WS frames (no Base64 JSON)</span>
          </div>
          <div className="p-2.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[#38bdf8]">createImageBitmap()</span>
            <span className="text-zinc-300">Off-main-thread WebP decode</span>
          </div>
          <div className="p-2.5 flex items-center justify-between gap-2">
            <span className="font-mono text-[#38bdf8]">ws.bufferedAmount</span>
            <span className="text-zinc-300">Drop frames above 1–2 MB</span>
          </div>
        </div>
      )}

      {/* Desktop Engineering Advice */}
      <section className="hidden md:block sub7-panel overflow-hidden">
        <div className="sub7-titlebar px-4 py-2">
          <h2 className="text-sm font-semibold text-white">Engineering Takeaways for Node.js + Client JS</h2>
        </div>
        <div className="bg-black p-4">
          <ul className="space-y-1.5 text-xs text-zinc-300 list-disc pl-4">
            <li>
              Always send frames as <strong className="text-white">binary WebSocket frames</strong> (
              <code className="text-[#38bdf8]">ws.binaryType = &apos;arraybuffer&apos;</code>), never Base64 strings inside JSON.
              Base64 adds 33% bandwidth and forces main-thread UTF-16 string allocation before decoding.
            </li>
            <li>
              Use <code className="text-[#38bdf8]">createImageBitmap(new Blob([payload], &#123; type: &apos;image/webp&apos; &#125;))</code>{' '}
              on the client instead of <code className="text-zinc-200">new Image()</code> + Data URLs. It decodes asynchronously
              off the main JS thread.
            </li>
            <li>
              When running Node.js + <code className="text-[#38bdf8]">ws</code> (TCP), implement{' '}
              <strong className="text-white">frame dropping on backpressure</strong>: skip sending a new frame whenever{' '}
              <code className="text-zinc-200">ws.bufferedAmount</code> exceeds ~1–2 MB, preventing latency from spiraling into seconds.
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}
