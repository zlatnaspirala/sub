import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Radiation, ShieldAlert, Skull, Terminal, X } from 'lucide-react';
import nuclearBunkerImg from '../assets/images/prank_nuclear_bunker_1797527197518.jpg';
import scaryEntityImg from '../assets/images/prank_scary_entity_1797527193978.jpg';

export type Cc0GifId =
  | 'nuclear-mushroom'
  | 'defcon-radar'
  | 'haunted-skull'
  | 'watching-eye'
  | 'dancing-skeleton'
  | 'static-glitch';

export interface Cc0GifAsset {
  id: Cc0GifId;
  label: string;
  category: 'nuclear' | 'scary' | 'retro';
  src: string;
  license: 'CC0 1.0 Public Domain';
}

export const CC0_GIF_LIBRARY: Cc0GifAsset[] = [
  {
    id: 'nuclear-mushroom',
    label: 'Atomic Blast',
    category: 'nuclear',
    src: '/pranks/nuclear-mushroom.gif',
    license: 'CC0 1.0 Public Domain',
  },
  {
    id: 'defcon-radar',
    label: 'ICBM Radar',
    category: 'nuclear',
    src: '/pranks/defcon-radar.gif',
    license: 'CC0 1.0 Public Domain',
  },
  {
    id: 'haunted-skull',
    label: 'Haunted Skull',
    category: 'scary',
    src: '/pranks/haunted-skull.gif',
    license: 'CC0 1.0 Public Domain',
  },
  {
    id: 'watching-eye',
    label: 'Watching Eye',
    category: 'scary',
    src: '/pranks/watching-eye.gif',
    license: 'CC0 1.0 Public Domain',
  },
  {
    id: 'static-glitch',
    label: 'CRT Ghost Static',
    category: 'scary',
    src: '/pranks/static-glitch.gif',
    license: 'CC0 1.0 Public Domain',
  },
  {
    id: 'dancing-skeleton',
    label: 'Spooky Skeleton',
    category: 'retro',
    src: '/pranks/dancing-skeleton.gif',
    license: 'CC0 1.0 Public Domain',
  },
];

export type ActivePrankScreen =
  | null
  | {
      kind: 'ww3';
      threatLevel: string;
      headline: string;
      countdownSec: number;
    }
  | {
      kind: 'scary';
      preset: 'entity' | 'cctv' | 'skull' | 'terminal';
      message: string;
    }
  | {
      kind: 'bsod';
      stopCode: string;
    }
  | {
      kind: 'matrix';
      message: string;
    }
  | {
      kind: 'win-update';
      percent: number;
    };

export interface FloatingCc0Gif {
  instanceId: string;
  gifId: Cc0GifId;
  xPct: number;
  yPct: number;
  vx: number;
  vy: number;
  sizePx: number;
}

interface PrankStageOverlayProps {
  screen: ActivePrankScreen;
  floatingGifs: FloatingCc0Gif[];
  onDismissAll: () => void;
  onRemoveGif: (instanceId: string) => void;
}

const NUCLEAR_SECTORS = [
  { name: 'NORTH ATLANTIC', code: 'TRAJ-01', impact: '03:12', yieldMt: '12.5 MT' },
  { name: 'CENTRAL EUROPE', code: 'TRAJ-04', impact: '04:08', yieldMt: '24.0 MT' },
  { name: 'PACIFIC RIM', code: 'TRAJ-09', impact: '04:49', yieldMt: '18.2 MT' },
];

export function PrankStageOverlay({
  screen,
  floatingGifs,
  onDismissAll,
  onRemoveGif,
}: PrankStageOverlayProps) {
  const [ww3Remaining, setWw3Remaining] = useState(299);
  const [bsodPercent, setBsodPercent] = useState(14);
  const [terminalTyped, setTerminalTyped] = useState('');
  const [gifPositions, setGifPositions] = useState<Record<string, { x: number; y: number }>>({});
  const stageRef = useRef<HTMLDivElement | null>(null);
  const radarCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const matrixCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const physicsRef = useRef<Map<string, { x: number; y: number; vx: number; vy: number; size: number }>>(new Map());

  // Esc key dismisses overlays immediately
  useEffect(() => {
    if (!screen && floatingGifs.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onDismissAll();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [floatingGifs.length, onDismissAll, screen]);

  // WW3 Countdown
  useEffect(() => {
    if (!screen || screen.kind !== 'ww3') return;
    setWw3Remaining(screen.countdownSec);
    const id = window.setInterval(() => {
      setWw3Remaining((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [screen]);

  // BSOD Dump Progress
  useEffect(() => {
    if (!screen || screen.kind !== 'bsod') return;
    setBsodPercent(0);
    const id = window.setInterval(() => {
      setBsodPercent((p) => (p < 100 ? Math.min(100, p + 4) : 100));
    }, 450);
    return () => window.clearInterval(id);
  }, [screen]);

  // Scary Terminal Typing Effect
  useEffect(() => {
    if (!screen || screen.kind !== 'scary' || screen.preset !== 'terminal') {
      setTerminalTyped('');
      return;
    }
    const script =
      `> SIGNAL OVERRIDE ESTABLISHED [0x00F8A]\n` +
      `> WEBCAM SHUTTER... UNLOCKED\n` +
      `> MICROPHONE STREAM... LISTENING\n` +
      `> ${screen.message || 'DO NOT TURN AROUND. SOMETHING IS BEHIND YOU.'}\n` +
      `> LOCKING WORKSTATION...`;
    let idx = 0;
    setTerminalTyped('');
    const id = window.setInterval(() => {
      idx += 2;
      setTerminalTyped(script.slice(0, idx));
      if (idx >= script.length) window.clearInterval(id);
    }, 28);
    return () => window.clearInterval(id);
  }, [screen]);

  // Live Ballistic Trajectory Radar Canvas for WW3 mode
  useEffect(() => {
    if (!screen || screen.kind !== 'ww3') return;
    const canvas = radarCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let start = performance.now();

    const arcs = [
      { sx: 0.14, sy: 0.42, ex: 0.56, ey: 0.34, speed: 0.22 },
      { sx: 0.22, sy: 0.28, ex: 0.78, ey: 0.44, speed: 0.18 },
      { sx: 0.74, sy: 0.31, ex: 0.19, ey: 0.39, speed: 0.26 },
      { sx: 0.62, sy: 0.25, ex: 0.36, ey: 0.58, speed: 0.2 },
      { sx: 0.84, sy: 0.52, ex: 0.48, ey: 0.3, speed: 0.24 },
    ];

    const render = (now: number) => {
      const t = (now - start) / 1000;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      // Subtle tactical crosshair grid
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.22)';
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y < h; y += 64) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Sweep circle
      const cx = w * 0.5;
      const cy = h * 0.5;
      const sweepAngle = t * 1.4;
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.35)';
      ctx.beginPath();
      ctx.arc(cx, cy, Math.min(w, h) * 0.38, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(sweepAngle) * w * 0.5, cy + Math.sin(sweepAngle) * h * 0.5);
      ctx.strokeStyle = 'rgba(252, 165, 165, 0.55)';
      ctx.stroke();

      // Animated ICBM trajectory arcs
      arcs.forEach((arc, idx) => {
        const prog = (t * arc.speed + idx * 0.19) % 1;
        const sx = arc.sx * w;
        const sy = arc.sy * h;
        const ex = arc.ex * w;
        const ey = arc.ey * h;
        const cpx = (sx + ex) * 0.5;
        const cpy = Math.min(sy, ey) - h * 0.24;

        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.55)';
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(cpx, cpy, ex, ey);
        ctx.stroke();
        ctx.setLineDash([]);

        // Missile warhead position along Bezier
        const u = prog;
        const inv = 1 - u;
        const mx = inv * inv * sx + 2 * inv * u * cpx + u * u * ex;
        const my = inv * inv * sy + 2 * inv * u * cpy + u * u * ey;

        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
        ctx.fill();

        // Target reticle pulse
        const ringR = 5 + ((t * 18 + idx * 6) % 18);
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
        ctx.beginPath();
        ctx.arc(ex, ey, ringR, 0, Math.PI * 2);
        ctx.stroke();
      });

      raf = window.requestAnimationFrame(render);
    };

    raf = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(raf);
  }, [screen]);

  // Matrix Digital Rain Canvas
  useEffect(() => {
    if (!screen || screen.kind !== 'matrix') return;
    const canvas = matrixCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cols = Math.floor(canvas.width / 16);
    const drops = Array.from({ length: cols }, () => Math.floor(Math.random() * 25));

    const timer = window.setInterval(() => {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.1)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#22c55e';
      ctx.font = '14px monospace';
      for (let i = 0; i < drops.length; i += 1) {
        const ch = String.fromCharCode(0x30a0 + Math.floor(Math.random() * 96));
        ctx.fillText(ch, i * 16, drops[i] * 16);
        if (drops[i] * 16 > canvas.height && Math.random() > 0.96) drops[i] = 0;
        drops[i] += 1;
      }
    }, 45);

    return () => window.clearInterval(timer);
  }, [screen]);

  // Floating Bouncing CC0 GIF Physics Loop
  useEffect(() => {
    const activeIds = new Set(floatingGifs.map((g) => g.instanceId));
    for (const existing of physicsRef.current.keys()) {
      if (!activeIds.has(existing)) physicsRef.current.delete(existing);
    }
    for (const item of floatingGifs) {
      if (!physicsRef.current.has(item.instanceId)) {
        physicsRef.current.set(item.instanceId, {
          x: item.xPct,
          y: item.yPct,
          vx: item.vx,
          vy: item.vy,
          size: item.sizePx,
        });
      }
    }

    if (floatingGifs.length === 0) {
      setGifPositions({});
      return;
    }

    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const stage = stageRef.current;
      const w = stage?.clientWidth || 800;
      const h = stage?.clientHeight || 460;
      const next: Record<string, { x: number; y: number }> = {};

      for (const [id, st] of physicsRef.current.entries()) {
        const maxX = Math.max(8, ((w - st.size) / w) * 100);
        const maxY = Math.max(8, ((h - st.size) / h) * 100);
        st.x += st.vx * dt;
        st.y += st.vy * dt;
        if (st.x <= 0) {
          st.x = 0;
          st.vx = Math.abs(st.vx);
        } else if (st.x >= maxX) {
          st.x = maxX;
          st.vx = -Math.abs(st.vx);
        }
        if (st.y <= 0) {
          st.y = 0;
          st.vy = Math.abs(st.vy);
        } else if (st.y >= maxY) {
          st.y = maxY;
          st.vy = -Math.abs(st.vy);
        }
        next[id] = { x: st.x, y: st.y };
      }

      setGifPositions(next);
      raf = window.requestAnimationFrame(step);
    };

    raf = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(raf);
  }, [floatingGifs]);

  if (!screen && floatingGifs.length === 0) return null;

  const formatTMinus = (s: number) => {
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `T-${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  return (
    <div
      ref={stageRef}
      className="absolute inset-0 z-20 overflow-hidden select-none"
      role="region"
      aria-label="Active Visual Prank Stage"
    >
      {/* 1. World War III Nuclear Defense Alert Screen */}
      {screen?.kind === 'ww3' && (
        <div className="relative flex h-full w-full flex-col justify-between bg-[#140202] text-rose-100">
          <img
            src={nuclearBunkerImg}
            alt="Strategic nuclear tactical bunker monitor"
            referrerPolicy="no-referrer"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-35"
          />
          <canvas
            ref={radarCanvasRef}
            width={960}
            height={540}
            className="pointer-events-none absolute inset-0 h-full w-full"
          />

          {/* Top Flashing Warning Bar */}
          <div className="relative z-10 flex items-center justify-between gap-2 border-b-2 border-rose-500 bg-rose-700/95 px-3 py-2 text-white">
            <div className="flex items-center gap-2 min-w-0">
              <Radiation className="h-5 w-5 shrink-0 animate-spin" />
              <span className="font-mono text-xs sm:text-sm font-bold tracking-wider truncate">
                {screen.threatLevel} · EMERGENCY ACTION MESSAGE
              </span>
            </div>
            <span className="font-mono text-xs font-bold tabular-nums bg-black/70 px-2 py-0.5 border border-rose-300 shrink-0">
              NORAD // AUTH 0x99F
            </span>
          </div>

          {/* Central Alert Readout */}
          <div className="relative z-10 flex flex-col items-center justify-center px-4 py-2 text-center gap-2">
            <div className="flex items-center gap-4">
              <img
                src="/pranks/defcon-radar.gif"
                alt="ICBM tactical radar"
                referrerPolicy="no-referrer"
                className="h-16 w-16 border border-rose-500/80 bg-black"
              />
              <div>
                <div className="font-mono text-[11px] uppercase tracking-widest text-amber-300">
                  Strategic Ballistic Early Warning
                </div>
                <div className="font-mono text-4xl sm:text-5xl font-black tabular-nums text-rose-400 drop-shadow-[0_0_16px_rgba(244,63,94,0.85)]">
                  {formatTMinus(ww3Remaining)}
                </div>
              </div>
              <img
                src="/pranks/nuclear-mushroom.gif"
                alt="Nuclear detonation simulation"
                referrerPolicy="no-referrer"
                className="h-16 w-16 border border-rose-500/80 bg-black"
              />
            </div>

            <div className="max-w-xl bg-black/85 border border-rose-500/80 px-3 py-2">
              <p className="font-mono text-xs sm:text-sm font-bold text-white">
                {screen.headline}
              </p>
              <p className="font-mono text-[11px] text-amber-200 mt-0.5">
                MULTIPLE ICBM TRAJECTORIES LOCKED · SEEK UNDERGROUND SHELTER IMMEDIATELY
              </p>
            </div>

            <div className="grid w-full max-w-2xl grid-cols-3 gap-2 text-left">
              {NUCLEAR_SECTORS.map((sec) => (
                <div key={sec.code} className="border border-rose-500/70 bg-black/85 px-2.5 py-1.5 font-mono">
                  <div className="text-[10px] text-rose-400">{sec.code} · {sec.yieldMt}</div>
                  <div className="text-xs font-bold text-white truncate">{sec.name}</div>
                  <div className="text-[10px] text-amber-300 tabular-nums">ETA {sec.impact}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="relative z-10 flex items-center justify-between border-t border-rose-700/70 bg-black/90 px-3 py-1 font-mono text-[10px] text-rose-300">
            <span>CIVIL DEFENSE SIREN PROTOCOL · SIMULATED PRANK SCREEN</span>
            <span>PRESS ESC OR CLICK DISMISS</span>
          </div>
        </div>
      )}

      {/* 2. Scary Horror / Jumpscare / CCTV Entity Modes */}
      {screen?.kind === 'scary' && (
        <div
          className={`relative flex h-full w-full flex-col justify-between bg-black text-rose-100 ${
            screen.preset === 'entity' ? 'sub7-scary-shake' : ''
          }`}
        >
          {(screen.preset === 'entity' || screen.preset === 'cctv') && (
            <img
              src={scaryEntityImg}
              alt="Dark hallway CCTV silhouette"
              referrerPolicy="no-referrer"
              className={`pointer-events-none absolute inset-0 h-full w-full object-cover ${
                screen.preset === 'entity' ? 'scale-105 contrast-125 brightness-95' : 'opacity-85 grayscale contrast-125'
              }`}
            />
          )}

          {screen.preset === 'skull' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black">
              <img
                src="/pranks/static-glitch.gif"
                alt="CRT glitch background"
                referrerPolicy="no-referrer"
                className="absolute inset-0 h-full w-full object-cover opacity-35"
              />
              <img
                src="/pranks/haunted-skull.gif"
                alt="Haunted crimson skull"
                referrerPolicy="no-referrer"
                className="relative z-10 h-56 w-56 sm:h-72 sm:w-72 border-2 border-rose-600/80 shadow-[0_0_60px_rgba(225,29,72,0.75)]"
              />
            </div>
          )}

          {screen.preset === 'terminal' && (
            <div className="relative z-10 flex h-full w-full flex-col justify-center bg-black/95 p-6 font-mono">
              <div className="mx-auto w-full max-w-xl border border-rose-600 bg-[#0d0204] p-4 shadow-[0_0_30px_rgba(225,29,72,0.45)]">
                <div className="flex items-center gap-2 border-b border-rose-800 pb-2 text-rose-400 text-xs">
                  <Terminal className="h-4 w-4" />
                  <span>ROOTKIT // CAM_HIJACK.EXE</span>
                </div>
                <pre className="mt-3 whitespace-pre-wrap font-mono text-xs sm:text-sm leading-relaxed text-rose-500">
                  {terminalTyped}
                  <span className="animate-pulse">_</span>
                </pre>
              </div>
            </div>
          )}

          {/* VHS / CCTV Scary Vignette HUD */}
          {screen.preset !== 'terminal' && (
            <>
              <div className="relative z-10 flex items-center justify-between px-3 py-2 bg-gradient-to-b from-black/85 to-transparent font-mono text-xs">
                <span className="inline-flex items-center gap-1.5 text-rose-400 font-bold">
                  <span className="h-2.5 w-2.5 bg-rose-500 animate-ping" />
                  REC · CAM-04 HALLWAY
                </span>
                <div className="flex items-center gap-2">
                  {screen.preset === 'cctv' && (
                    <img
                      src="/pranks/watching-eye.gif"
                      alt="Watching eye feed"
                      referrerPolicy="no-referrer"
                      className="h-9 w-9 border border-rose-500/70"
                    />
                  )}
                  <span className="text-zinc-300 tabular-nums">03:17:44 AM</span>
                </div>
              </div>

              <div className="relative z-10 flex flex-col items-center justify-center px-4 pb-6 bg-gradient-to-t from-black/95 via-black/45 to-transparent text-center">
                <div className="inline-flex items-center gap-2 text-rose-500 mb-1">
                  <Skull className="h-6 w-6" />
                </div>
                <div className="font-mono text-xl sm:text-3xl font-black tracking-widest text-rose-500 drop-shadow-[0_2px_12px_rgba(0,0,0,0.95)]">
                  {screen.message}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* 3. Classic Windows BSOD */}
      {screen?.kind === 'bsod' && (
        <div
          onClick={onDismissAll}
          className="flex h-full w-full flex-col justify-center bg-[#0078d7] px-8 sm:px-16 text-white cursor-pointer"
        >
          <div className="text-6xl sm:text-7xl font-light mb-4">:(</div>
          <p className="max-w-xl text-sm sm:text-base leading-relaxed">
            Your PC ran into a problem and needs to restart. We are just collecting some error info, and then we will restart for you.
          </p>
          <div className="mt-4 font-mono text-lg tabular-nums">{bsodPercent}% complete</div>
          <div className="mt-5 flex items-center gap-4">
            <div className="h-14 w-14 border-4 border-white/85 bg-white/15 grid grid-cols-3 gap-0.5 p-1">
              {Array.from({ length: 9 }).map((_, i) => (
                <span key={i} className={i % 2 === 0 ? 'bg-white' : 'bg-transparent'} />
              ))}
            </div>
            <div className="font-mono text-xs text-sky-100 space-y-1">
              <div>Stop code: {screen.stopCode || 'SUB7_COFFEE_OVERFLOW'}</div>
              <div>Click anywhere or press Esc to dismiss</div>
            </div>
          </div>
        </div>
      )}

      {/* 4. Matrix Breach Takeover */}
      {screen?.kind === 'matrix' && (
        <div className="relative flex h-full w-full items-center justify-center bg-black">
          <canvas
            ref={matrixCanvasRef}
            width={960}
            height={540}
            className="pointer-events-none absolute inset-0 h-full w-full"
          />
          <div className="relative z-10 border border-emerald-400 bg-black/85 px-6 py-4 text-center font-mono">
            <div className="text-xs uppercase tracking-widest text-emerald-300">Kernel Shell Active</div>
            <div className="mt-1 text-lg sm:text-2xl font-bold text-emerald-400">
              {screen.message || 'SYSTEM ACCESS GRANTED · DUMPING MEMORY'}
            </div>
          </div>
        </div>
      )}

      {/* 5. Fake Windows 11 Update */}
      {screen?.kind === 'win-update' && (
        <div
          onClick={onDismissAll}
          className="flex h-full w-full flex-col items-center justify-center bg-[#0067b8] px-6 text-center text-white cursor-pointer"
        >
          <div className="h-11 w-11 border-4 border-white/25 border-t-white rounded-full animate-spin mb-5" />
          <p className="text-base sm:text-xl font-normal">
            Working on updates &nbsp; {screen.percent}% complete.
          </p>
          <p className="mt-1 text-sm text-sky-100">Don&apos;t turn off your PC. This will take a while.</p>
          <p className="mt-6 font-mono text-[11px] text-sky-200/75">Click screen or press Esc to dismiss</p>
        </div>
      )}

      {/* 6. Bouncing CC0 Animated GIF Layer */}
      {floatingGifs.map((g) => {
        const asset = CC0_GIF_LIBRARY.find((a) => a.id === g.gifId);
        if (!asset) return null;
        const pos = gifPositions[g.instanceId] ?? { x: g.xPct, y: g.yPct };
        return (
          <div
            key={g.instanceId}
            style={{
              left: `${pos.x}%`,
              top: `${pos.y}%`,
              width: `${g.sizePx}px`,
              height: `${g.sizePx}px`,
            }}
            onClick={(e) => {
              e.stopPropagation();
              onRemoveGif(g.instanceId);
            }}
            title={`${asset.label} (${asset.license}) — click to pop`}
            className="absolute z-30 border border-[#38bdf8]/70 bg-black/75 shadow-[0_0_16px_rgba(0,0,0,0.85)] cursor-pointer group"
          >
            <img
              src={asset.src}
              alt={asset.label}
              referrerPolicy="no-referrer"
              className="h-full w-full object-contain"
            />
            <span className="pointer-events-none absolute bottom-0 inset-x-0 bg-black/80 px-1 py-0.5 font-mono text-[9px] text-[#7dd3fc] truncate opacity-0 group-hover:opacity-100">
              {asset.label} · click to pop
            </span>
          </div>
        );
      })}

      {/* Safe Escape Control */}
      <div className="absolute top-2.5 right-2.5 z-40 flex items-center gap-1.5">
        {screen?.kind === 'ww3' && (
          <span className="hidden sm:inline-flex items-center gap-1 border border-rose-400 bg-black/85 px-2 py-1 font-mono text-[10px] text-rose-200">
            <AlertTriangle className="h-3 w-3 text-amber-300" />
            <span>FAKE SCREEN</span>
          </span>
        )}
        {screen?.kind === 'scary' && (
          <span className="hidden sm:inline-flex items-center gap-1 border border-rose-500 bg-black/85 px-2 py-1 font-mono text-[10px] text-rose-300">
            <ShieldAlert className="h-3 w-3" />
            <span>SCARY FX</span>
          </span>
        )}
        <button
          type="button"
          onClick={onDismissAll}
          className="sub7-btn inline-flex items-center gap-1 border-[#38bdf8] bg-black/90 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-900 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
          <span>Dismiss Prank (Esc)</span>
        </button>
      </div>
    </div>
  );
}
