import { useEffect, useRef } from 'react';

interface GridWalker {
  gx: number;
  gy: number;
  dir: number; // 0: right, 1: down, 2: left, 3: up
  life: number;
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
    let lastStep = 0;

    // Deterministic pseudo-random per discrete cell (x, y)
    const hashCell = (x: number, y: number): number => {
      let n = (x * 374761393 + y * 668265263) ^ 0x5bf03635;
      n = (n ^ (n >>> 13)) * 1274126177;
      return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
    };

    let walkers: GridWalker[] = [];

    const initWalkers = () => {
      const count = Math.max(6, Math.min(18, Math.floor((cols * rows) / 45)));
      walkers = Array.from({ length: count }, (_, i) => ({
        gx: Math.floor(hashCell(i, 19) * Math.max(1, cols)),
        gy: Math.floor(hashCell(31, i) * Math.max(1, rows)),
        dir: i % 4,
        life: 14 + Math.floor(hashCell(i, i + 7) * 28),
        trail: [],
      }));
    };

    const drawStaticDiscreteLayer = () => {
      ctx.fillStyle = '#050507';
      ctx.fillRect(0, 0, width, height);

      // Subtle radial vignette so edges recede cleanly
      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.35,
        Math.min(width, height) * 0.1,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.85,
      );
      grad.addColorStop(0, 'rgba(24, 24, 27, 0.28)');
      grad.addColorStop(1, 'rgba(5, 5, 7, 0.92)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Discrete Truchet / orthogonal circuit lattice & cellular glyph blocks
      ctx.lineWidth = 1;
      for (let r = 0; r <= rows; r++) {
        for (let c = 0; c <= cols; c++) {
          const x = c * CELL;
          const y = r * CELL;
          const h = hashCell(c, r);

          // Discrete Truchet diagonal or orthogonal segment
          ctx.strokeStyle = 'rgba(161, 161, 170, 0.065)';
          ctx.beginPath();
          if (h < 0.32) {
            ctx.moveTo(x, y);
            ctx.lineTo(x + CELL, y + CELL);
          } else if (h < 0.64) {
            ctx.moveTo(x + CELL, y);
            ctx.lineTo(x, y + CELL);
          } else if (h < 0.82) {
            ctx.moveTo(x + CELL * 0.5, y);
            ctx.lineTo(x + CELL * 0.5, y + CELL);
          } else {
            ctx.moveTo(x, y + CELL * 0.5);
            ctx.lineTo(x + CELL, y + CELL * 0.5);
          }
          ctx.stroke();

          // Sparse cellular pixel glyphs
          if (h > 0.78) {
            ctx.fillStyle = h > 0.94 ? 'rgba(74, 222, 128, 0.09)' : 'rgba(244, 244, 245, 0.04)';
            ctx.fillRect(x + 6, y + 6, 4, 4);
            ctx.fillRect(x + 12, y + 6, 4, 4);
            if (h > 0.88) {
              ctx.fillRect(x + 6, y + 12, 4, 4);
            }
          }

          // Crisp intersection crosshairs on every 2nd lattice point
          if ((c + r) % 2 === 0 && h > 0.35) {
            ctx.strokeStyle = 'rgba(113, 113, 122, 0.14)';
            ctx.beginPath();
            ctx.moveTo(x - 3, y);
            ctx.lineTo(x + 3, y);
            ctx.moveTo(x, y - 3);
            ctx.lineTo(x, y + 3);
            ctx.stroke();
          }
        }
      }
    };

    const stepWalkers = () => {
      for (const w of walkers) {
        w.trail.push({ gx: w.gx, gy: w.gy });
        if (w.trail.length > 7) w.trail.shift();

        if (w.dir === 0) w.gx += 1;
        else if (w.dir === 1) w.gy += 1;
        else if (w.dir === 2) w.gx -= 1;
        else w.gy -= 1;

        w.life -= 1;
        if (w.life % 4 === 0) {
          w.dir = (w.dir + (Math.random() > 0.5 ? 1 : 3)) % 4;
        }

        if (w.life <= 0 || w.gx < 0 || w.gy < 0 || w.gx > cols || w.gy > rows) {
          w.gx = Math.floor(Math.random() * Math.max(1, cols));
          w.gy = Math.floor(Math.random() * Math.max(1, rows));
          w.dir = Math.floor(Math.random() * 4);
          w.life = 16 + Math.floor(Math.random() * 26);
          w.trail = [];
        }
      }
    };

    const renderFrame = (now: number) => {
      if (!prefersReducedMotion && now - lastStep > 140) {
        lastStep = now;
        stepWalkers();
        drawStaticDiscreteLayer();

        // Draw discrete quantized grid signal traces
        for (const w of walkers) {
          if (w.trail.length > 1) {
            ctx.strokeStyle = 'rgba(74, 222, 128, 0.14)';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            for (let i = 0; i < w.trail.length; i++) {
              const px = w.trail[i].gx * CELL;
              const py = w.trail[i].gy * CELL;
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.lineTo(w.gx * CELL, w.gy * CELL);
            ctx.stroke();
          }

          // Quantized 5x5 node marker at head
          ctx.fillStyle = 'rgba(74, 222, 128, 0.34)';
          ctx.fillRect(w.gx * CELL - 2.5, w.gy * CELL - 2.5, 5, 5);
        }
      }

      if (!prefersReducedMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const resize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      width = window.innerWidth;
      height = window.innerHeight;
      cols = Math.ceil(width / CELL);
      rows = Math.ceil(height / CELL);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      initWalkers();
      drawStaticDiscreteLayer();
    };

    resize();
    window.addEventListener('resize', resize);
    if (!prefersReducedMotion) {
      rafId = window.requestAnimationFrame(renderFrame);
    }

    return () => {
      window.removeEventListener('resize', resize);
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
