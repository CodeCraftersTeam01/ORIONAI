import React, { useEffect, useRef } from 'react';

const COSMIC_COLORS = [
  [45, 212, 191],   // teal
  [56, 189, 248],   // cyan
  [59, 130, 246],   // cobalt blue
  [96, 165, 250],   // sky blue
  [186, 230, 253],  // pale ice
  [30, 64, 125],    // deep cosmic blue
];

function hashCell(col, row) {
  let h = (col * 374761393 + row * 668265263) ^ 0x5bf03635;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

const MaxPixelWaveOverlay = React.memo(function MaxPixelWaveOverlay({ triggerNonce = 0 }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!triggerNonce) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = parent.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const cell = 14;
    const gap = 2;
    const tile = cell - gap;
    const cols = Math.ceil(width / cell);
    const rows = Math.ceil(height / cell);
    const ox = width * 0.5;
    const oy = height - 46;
    const maxDist = Math.hypot(Math.max(ox, width - ox), oy) + 120;
    const bandWidth = 175;
    const durationMs = 1280;
    const start = performance.now();
    let rafId = 0;

    const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

    const draw = (now) => {
      const rawT = (now - start) / durationMs;
      if (rawT >= 1) {
        ctx.clearRect(0, 0, width, height);
        return;
      }

      ctx.clearRect(0, 0, width, height);
      const radius = easeOutCubic(rawT) * (maxDist + bandWidth);
      const innerR = Math.max(0, radius - bandWidth);
      const globalFade = rawT > 0.78 ? Math.max(0, 1 - (rawT - 0.78) / 0.22) : 1;

      // 1. Synchronized radial wave aura locked to [innerR, radius]
      if (radius > 4 && globalFade > 0.01) {
        const auraGrad = ctx.createRadialGradient(ox, oy, innerR, ox, oy, radius + 18);
        const auraPeak = (0.22 * globalFade).toFixed(3);
        const auraMid = (0.11 * globalFade).toFixed(3);
        auraGrad.addColorStop(0, 'rgba(37, 99, 235, 0)');
        auraGrad.addColorStop(0.55, `rgba(37, 99, 235, ${auraMid})`);
        auraGrad.addColorStop(0.88, `rgba(56, 189, 248, ${auraPeak})`);
        auraGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = auraGrad;
        ctx.beginPath();
        ctx.arc(ox, oy, radius + 18, 0, Math.PI * 2);
        ctx.fill();
      }

      // 2. Cosmic pixel mosaic locked strictly inside [innerR, radius]
      for (let r = 0; r < rows; r++) {
        const cy = r * cell + cell * 0.5;
        const dy = cy - oy;
        const dy2 = dy * dy;

        for (let c = 0; c < cols; c++) {
          const cx = c * cell + cell * 0.5;
          const dx = cx - ox;
          const dist = Math.sqrt(dx * dx + dy2);

          if (dist > radius || dist < innerR) continue;

          // 0 at trailing edge (fades back to original bg), 1 at leading edge
          const progressInBand = (dist - innerR) / bandWidth;
          const n = hashCell(c, r);

          // Sparse cosmic mosaic density: denser near leading edge, sparser in trail
          const threshold = 0.28 + (1 - progressInBand) * 0.42;
          if (n < threshold) {
            if (progressInBand > 0.35 && progressInBand < 0.92 && n > threshold - 0.14) {
              const gridAlpha = Math.sin(progressInBand * Math.PI) * 0.08 * globalFade;
              ctx.fillStyle = `rgba(148, 163, 184, ${gridAlpha.toFixed(3)})`;
              ctx.fillRect(c * cell, r * cell, tile, tile);
            }
            continue;
          }

          // Envelope: quick bright rise at leading edge, smooth decay back to 0
          const bell = Math.sin(progressInBand * Math.PI);
          const leadingBoost = progressInBand > 0.82 ? (progressInBand - 0.82) / 0.18 : 0;

          const colorIdx = Math.floor(hashCell(c + 31, r + 17) * COSMIC_COLORS.length) % COSMIC_COLORS.length;
          let [cr, cg, cb] = COSMIC_COLORS[colorIdx];
          if (leadingBoost > 0.45 && n > 0.68) {
            cr = 224;
            cg = 242;
            cb = 254;
          }

          const alpha = Math.min(0.88, (bell * 0.58 + leadingBoost * 0.42) * (0.55 + n * 0.55) * globalFade);
          if (alpha <= 0.015) continue;

          ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha.toFixed(3)})`;
          ctx.fillRect(c * cell, r * cell, tile, tile);
        }
      }

      // 3. Synchronized circular shockwave impact ring locked to the EXACT leading edge (ox, oy, radius)
      if (radius > 6 && globalFade > 0.01) {
        const ringAlpha = Math.min(1, rawT < 0.12 ? rawT / 0.12 : 1) * globalFade;

        ctx.save();
        // Outer soft cyan bloom
        ctx.beginPath();
        ctx.arc(ox, oy, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(56, 189, 248, ${(0.34 * ringAlpha).toFixed(3)})`;
        ctx.lineWidth = 10;
        ctx.stroke();

        // Crisp luminous shockwave crest
        ctx.beginPath();
        ctx.arc(ox, oy, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(186, 230, 253, ${(0.82 * ringAlpha).toFixed(3)})`;
        ctx.lineWidth = 2.2;
        ctx.stroke();

        // Subtle secondary ripple just behind the leading edge
        if (radius > 24) {
          ctx.beginPath();
          ctx.arc(ox, oy, radius - 14, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(45, 212, 191, ${(0.32 * ringAlpha).toFixed(3)})`;
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
        ctx.restore();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, width, height);
    };
  }, [triggerNonce]);

  return <canvas ref={canvasRef} className="max-pixel-wave-canvas" aria-hidden="true" />;
});

export default MaxPixelWaveOverlay;
