import type { PrankSoundId } from '../types/protocol.ts';

let sharedAudioCtx: AudioContext | null = null;
const activeStopHandles = new Set<() => void>();

function ensureAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

export function stopLocalPrankAudio(): void {
  for (const fn of activeStopHandles) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
  activeStopHandles.clear();
}

export function playLocalPrankSound(soundId: PrankSoundId): void {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.38, now);
  master.connect(ctx.destination);

  const timers: number[] = [];
  const oscs: AudioNode[] = [];
  const cleanup = () => {
    for (const id of timers) window.clearTimeout(id);
    for (const node of oscs) {
      try {
        if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
          (node as OscillatorNode).stop();
        }
        node.disconnect();
      } catch {
        // ignore already stopped
      }
    }
    try {
      master.disconnect();
    } catch {
      // ignore
    }
    activeStopHandles.delete(cleanup);
  };
  activeStopHandles.add(cleanup);

  let durationMs = 1800;

  if (soundId === 'nuke-eas') {
    durationMs = 3400;
    // Classic SAME 853Hz + 960Hz Emergency Alert System dual-tone + low nuclear klaxon sweep
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const g = ctx.createGain();
    o1.type = 'sawtooth';
    o2.type = 'square';
    o1.frequency.setValueAtTime(853, now);
    o2.frequency.setValueAtTime(960, now);
    g.gain.setValueAtTime(0.28, now);
    g.gain.setValueAtTime(0.02, now + 0.55);
    g.gain.setValueAtTime(0.28, now + 0.7);
    g.gain.setValueAtTime(0.02, now + 1.25);
    g.gain.setValueAtTime(0.3, now + 1.4);
    o1.frequency.linearRampToValueAtTime(360, now + 2.5);
    o2.frequency.linearRampToValueAtTime(720, now + 3.2);
    g.gain.exponentialRampToValueAtTime(0.001, now + 3.35);
    o1.connect(g);
    o2.connect(g);
    g.connect(master);
    o1.start(now);
    o2.start(now);
    o1.stop(now + 3.35);
    o2.stop(now + 3.35);
    oscs.push(o1, o2, g);
  } else if (soundId === 'horror-screech') {
    durationMs = 2100;
    // Sudden sub-bass slam + screeching dissonant metallic shimmer
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(32, now + 1.4);
    subGain.gain.setValueAtTime(0.95, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 1.8);
    sub.connect(subGain);
    subGain.connect(master);
    sub.start(now);
    sub.stop(now + 1.8);

    const freqs = [412, 439, 987, 1480];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = idx % 2 === 0 ? 'sawtooth' : 'square';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.linearRampToValueAtTime(f * (idx % 2 === 0 ? 1.45 : 0.72), now + 1.5);
      g.gain.setValueAtTime(0.24, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.9);
      osc.connect(g);
      g.connect(master);
      osc.start(now);
      osc.stop(now + 1.9);
      oscs.push(osc, g);
    });
    oscs.push(sub, subGain);
  } else if (soundId === 'geiger') {
    durationMs = 2400;
    // Rapid Geiger-Muller radiation counter bursts
    for (let i = 0; i < 36; i += 1) {
      const t = now + i * 0.055 + (i % 3 === 0 ? 0.015 : 0);
      const click = ctx.createOscillator();
      const g = ctx.createGain();
      click.type = 'triangle';
      click.frequency.setValueAtTime(2200 + (i % 5) * 320, t);
      g.gain.setValueAtTime(0.45, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.018);
      click.connect(g);
      g.connect(master);
      click.start(t);
      click.stop(t + 0.02);
      oscs.push(click, g);
    }
  } else if (soundId === 'siren') {
    durationMs = 2400;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.linearRampToValueAtTime(920, now + 0.6);
    osc.frequency.linearRampToValueAtTime(420, now + 1.2);
    osc.frequency.linearRampToValueAtTime(920, now + 1.8);
    osc.frequency.linearRampToValueAtTime(380, now + 2.3);
    g.gain.setValueAtTime(0.4, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.35);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + 2.35);
    oscs.push(osc, g);
  } else if (soundId === 'fanfare') {
    durationMs = 1400;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n, now + idx * 0.14);
      g.gain.setValueAtTime(0.45, now + idx * 0.14);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.55);
      osc.connect(g);
      g.connect(master);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.56);
      oscs.push(osc, g);
    });
  } else if (soundId === 'trombone') {
    durationMs = 1900;
    const notes = [311.13, 293.66, 277.18, 261.63];
    notes.forEach((n, idx) => {
      const start = now + idx * 0.36;
      const len = idx === 3 ? 0.72 : 0.32;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(n, start);
      if (idx === 3) osc.frequency.linearRampToValueAtTime(220, start + len);
      g.gain.setValueAtTime(0.32, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + len);
      osc.connect(g);
      g.connect(master);
      osc.start(start);
      osc.stop(start + len + 0.02);
      oscs.push(osc, g);
    });
  } else if (soundId === 'modem') {
    durationMs = 1700;
    const hops = [1200, 2400, 980, 1650, 2100, 820, 1900, 1450];
    hops.forEach((f, idx) => {
      const start = now + idx * 0.18;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(f, start);
      g.gain.setValueAtTime(0.22, start);
      g.gain.exponentialRampToValueAtTime(0.001, start + 0.17);
      osc.connect(g);
      g.connect(master);
      osc.start(start);
      osc.stop(start + 0.18);
      oscs.push(osc, g);
    });
  } else {
    durationMs = 800;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(440, now);
    osc.frequency.setValueAtTime(349.23, now + 0.16);
    g.gain.setValueAtTime(0.35, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
    osc.connect(g);
    g.connect(master);
    osc.start(now);
    osc.stop(now + 0.55);
    oscs.push(osc, g);
  }

  const tid = window.setTimeout(cleanup, durationMs);
  timers.push(tid);
}
