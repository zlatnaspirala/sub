import { useEffect, useRef } from 'react';

interface GridWalker {
  prevGx: number;
  prevGy: number;
  gx: number;
  gy: number;
  dir: number; // 0: right, 1: down, 2: left, 3: up
  progress: number; // 0..1 interpolation along current cell edge
  speed: number; // cells per second (slow & smooth)
  life: number;
  maxLife: number;
  trail: Array<{ gx: number; gy: number }>;
}

export function DiscreteArtBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const CELL = 48;
    let width = 0;
    let height = 0;
    let cols = 0;
    let rows = 0;
    let dpr = 1;
    let rafId = 0;
    let lastTime = 0;

    // Offscreen cache for the static circuit lattice so 60fps dot translation stays lightweight
    const staticCanvas = document.createElement('canvas');
    const staticCtx = staticCanvas.getContext('2d');

    // Deterministic pseudo-random per discrete cell (x, y)
    const hashCell = (x: number, y: number): number => {
      let n = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
      n = (n ^ (n >>> 13)) * 1274126177;
      return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
    };

    const nextTarget = (gx: number, gy: number, dir: number) => {
      if (dir === 0) return { gx: gx + 1, gy };
      if (dir === 1) return { gx, gy: gy + 1 };
      if (dir === 2) return { gx: gx - 1, gy };
      return { gx, gy: gy - 1 };
    };

    let walkers: GridWalker[] = [];

    const spawnWalker = (seedIndex?: number): GridWalker => {
      const startX =
        seedIndex !== undefined
          ? Math.floor(hashCell(seedIndex, 19) * Math.max(1, cols))
          : Math.floor(Math.random() * Math.max(1, cols));
      const startY =
        seedIndex !== undefined
          ? Math.floor(hashCell(31, seedIndex) * Math.max(1, rows))
          : Math.floor(Math.random() * Math.max(1, rows));
      const dir =
        seedIndex !== undefined ? seedIndex % 4 : Math.floor(Math.random() * 4);
      const next = nextTarget(startX, startY, dir);
      const maxLife = 18 + Math.floor(Math.random() * 24);
      const speed = 0.32 + Math.random() * 0.26; // ~15–28 px/sec (slow, smooth glide)

      return {
        prevGx: startX,
        prevGy: startY,
        gx: next.gx,
        gy: next.gy,
        dir,
        progress: seedIndex !== undefined ? hashCell(seedIndex, 97) : 0,
        speed,
        life: maxLife,
        maxLife,
        trail: [{ gx: startX, gy: startY }],
      };
    };

    const initWalkers = () => {
      const count = Math.max(6, Math.min(18, Math.floor((cols * rows) / 45)));
      walkers = Array.from({ length: count }, (_, i) => spawnWalker(i));
    };

    const renderStaticLayer = () => {
      if (
        !staticCtx ||
        width <= 0 ||
        height <= 0 ||
        staticCanvas.width <= 0 ||
        staticCanvas.height <= 0
      ) {
        return;
      }

      staticCtx.fillStyle = '#000000';
      staticCtx.fillRect(0, 0, width, height);

      // Subtle deep cobalt radial ambiance matching Sub7 2.1.5
      const grad = staticCtx.createRadialGradient(
        width * 0.5,
        height * 0.3,
        Math.min(width, height) * 0.08,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.85,
      );
      grad.addColorStop(0, 'rgba(6, 64, 122, 0.16)');
      grad.addColorStop(0.5, 'rgba(115, 125, 255, 0.05)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0.96)');
      staticCtx.fillStyle = grad;
      staticCtx.fillRect(0, 0, width, height);

      // Discrete Truchet / orthogonal circuit lattice in Sub7 cyan-blue
      staticCtx.lineWidth = 1;
      for (let r = 0; r <= rows; r++) {
        for (let c = 0; c <= cols; c++) {
          const x = c * CELL;
          const y = r * CELL;
          const h = hashCell(c, r);

          staticCtx.strokeStyle = 'rgba(2, 132, 199, 0.075)';
          staticCtx.beginPath();
          if (h < 0.32) {
            staticCtx.moveTo(x, y);
            staticCtx.lineTo(x + CELL, y + CELL);
          } else if (h < 0.64) {
            staticCtx.moveTo(x + CELL, y);
            staticCtx.lineTo(x, y + CELL);
          } else if (h < 0.82) {
            staticCtx.moveTo(x + CELL * 0.5, y);
            staticCtx.lineTo(x + CELL * 0.5, y + CELL);
          } else {
            staticCtx.moveTo(x, y + CELL * 0.5);
            staticCtx.lineTo(x + CELL, y + CELL * 0.5);
          }
          staticCtx.stroke();

          // Sparse cellular pixel glyphs in Sub7 cobalt & periwinkle
          if (h > 0.78) {
            staticCtx.fillStyle =
              h > 0.93 ? 'rgba(115, 125, 255, 0.14)' : 'rgba(56, 189, 248, 0.06)';
            staticCtx.fillRect(x + 6, y + 6, 4, 4);
            staticCtx.fillRect(x + 12, y + 6, 4, 4);
            if (h > 0.88) {
              staticCtx.fillRect(x + 6, y + 12, 4, 4);
            }
          }

          // Crisp intersection crosshairs on every 2nd lattice point
          if ((c + r) % 2 === 0 && h > 0.35) {
            staticCtx.strokeStyle = 'rgba(127, 135, 148, 0.12)';
            staticCtx.beginPath();
            staticCtx.moveTo(x - 3, y);
            staticCtx.lineTo(x + 3, y);
            staticCtx.moveTo(x, y - 3);
            staticCtx.lineTo(x, y + 3);
            staticCtx.stroke();
          }
        }
      }
    };

    const advanceWalkers = (dtSec: number) => {
      for (let idx = 0; idx < walkers.length; idx++) {
        const w = walkers[idx];
        w.progress += dtSec * w.speed;

        while (w.progress >= 1) {
          w.progress -= 1;
          w.trail.push({ gx: w.gx, gy: w.gy });
          if (w.trail.length > 8) w.trail.shift();

          w.life -= 1;
          if (w.life % 4 === 0) {
            w.dir = (w.dir + (Math.random() > 0.5 ? 1 : 3)) % 4;
          }

          if (w.life <= 0 || w.gx < 0 || w.gy < 0 || w.gx > cols || w.gy > rows) {
            walkers[idx] = spawnWalker();
            break;
          }

          w.prevGx = w.gx;
          w.prevGy = w.gy;
          const next = nextTarget(w.gx, w.gy, w.dir);
          w.gx = next.gx;
          w.gy = next.gy;
        }
      }
    };

    const drawFrame = () => {
      if (
        width <= 0 ||
        height <= 0 ||
        canvas.width <= 0 ||
        canvas.height <= 0 ||
        staticCanvas.width <= 0 ||
        staticCanvas.height <= 0
      ) {
        return;
      }
      ctx.drawImage(staticCanvas, 0, 0, width, height);

      for (const w of walkers) {
        const curX = (w.prevGx + (w.gx - w.prevGx) * w.progress) * CELL;
        const curY = (w.prevGy + (w.gy - w.prevGy) * w.progress) * CELL;

        // Smooth fade-in and fade-out at start/end of walker lifespan
        const age = w.maxLife - w.life + w.progress;
        const remaining = w.life - w.progress;
        const fade = Math.min(1, age / 2.5, remaining / 2.5);
        if (fade <= 0.01) continue;

        if (w.trail.length > 0) {
          ctx.strokeStyle = `rgba(115, 125, 255, ${(0.22 * fade).toFixed(3)})`;
          ctx.lineWidth = 1.25;
          ctx.beginPath();

          if (w.trail.length >= 8) {
            const tailX = (w.trail[0].gx + (w.trail[1].gx - w.trail[0].gx) * w.progress) * CELL;
            const tailY = (w.trail[0].gy + (w.trail[1].gy - w.trail[0].gy) * w.progress) * CELL;
            ctx.moveTo(tailX, tailY);
            for (let i = 1; i < w.trail.length; i++) {
              ctx.lineTo(w.trail[i].gx * CELL, w.trail[i].gy * CELL);
            }
          } else {
            ctx.moveTo(w.trail[0].gx * CELL, w.trail[0].gy * CELL);
            for (let i = 1; i < w.trail.length; i++) {
              ctx.lineTo(w.trail[i].gx * CELL, w.trail[i].gy * CELL);
            }
          }

          ctx.lineTo(curX, curY);
          ctx.stroke();
        }

        // Smoothly translating Sub7 cyan dot marker
        ctx.fillStyle = `rgba(56, 189, 248, ${(0.16 * fade).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(curX, curY, 5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(56, 189, 248, ${(0.55 * fade).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(curX, curY, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      const nextWidth = Math.floor(window.innerWidth || document.documentElement.clientWidth || 0);
      const nextHeight = Math.floor(window.innerHeight || document.documentElement.clientHeight || 0);
      if (nextWidth <= 0 || nextHeight <= 0) {
        width = 0;
        height = 0;
        return;
      }
      width = nextWidth;
      height = nextHeight;
      cols = Math.ceil(width / CELL);
      rows = Math.ceil(height / CELL);

      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      staticCanvas.width = Math.max(1, Math.floor(width * dpr));
      staticCanvas.height = Math.max(1, Math.floor(height * dpr));
      if (staticCtx) {
        staticCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      initWalkers();
      renderStaticLayer();
      drawFrame();
    };

    const renderFrame = (now: number) => {
      if (!lastTime) lastTime = now;
      const dtSec = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      if (width <= 0 || height <= 0) {
        resize();
      }

      if (!prefersReducedMotion) {
        if (width > 0 && height > 0) {
          advanceWalkers(dtSec);
          drawFrame();
        }
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    resize();
    window.addEventListener('resize', resize);
    const ro =
      typeof ResizeObserver !== 'undefined' && document.documentElement
        ? new ResizeObserver(() => resize())
        : null;
    ro?.observe(document.documentElement);

    if (!prefersReducedMotion) {
      rafId = window.requestAnimationFrame(renderFrame);
    }

    return () => {
      window.removeEventListener('resize', resize);
      ro?.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-0"
    />
  );
}
