"use client";

import { useEffect, useRef, useState } from 'react';
import './ShapeWaves.css';

const rgba = (hex, alpha = 1) => {
  const h = String(hex || '#ffffff').replace('#', '');
  const n = Number.parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h.slice(0, 6), 16);
  if (!Number.isFinite(n)) return `rgba(255,255,255,${alpha})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
};

export default function ShapeWaves({
  text = '',
  fontFamily = 'Geist, "Geist Sans", system-ui, sans-serif',
  fontWeight = 500,
  textSize = 0.6,
  shapes = 'mixed',
  cellSize = 10,
  dotSize = 0.75,
  color = '#929292',
  hoverColor = '#ffffff',
  backgroundColor = '#000000',
  speed = 1,
  scale = 1,
  contrast = 1,
  brightness = 0.4,
  flow = 0,
  direction = 0,
  fade = 0.25,
  interactive = true,
  splashRadius = 40,
  splashStrength = 0.4,
  glow = 0.35,
  intro = true,
  introDuration = 1.6,
  paused = false
}) {
  const canvasRef = useRef(null);
  const pointerRef = useRef({ x: -9999, y: -9999, downAt: 0 });
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const host = canvas.parentElement;
    if (!host) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    let width = 1;
    let height = 1;
    let dpr = 1;
    let frame = 0;
    let started = performance.now();
    let stopped = false;
    let ro;

    const resize = () => {
      const rect = host.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      setReady(true);
    };

    const onMove = event => {
      if (!interactive) return;
      const r = host.getBoundingClientRect();
      pointerRef.current.x = event.clientX - r.left;
      pointerRef.current.y = event.clientY - r.top;
    };
    const onLeave = () => { pointerRef.current.x = -9999; pointerRef.current.y = -9999; };
    const onDown = event => {
      if (!interactive) return;
      onMove(event);
      pointerRef.current.downAt = performance.now();
    };

    host.addEventListener('pointermove', onMove);
    host.addEventListener('pointerleave', onLeave);
    host.addEventListener('pointerdown', onDown);
    ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    const draw = now => {
      if (stopped) return;
      frame = requestAnimationFrame(draw);
      if (paused) return;
      const t = ((now - started) / 1000) * speed;
      ctx.fillStyle = backgroundColor;
      ctx.fillRect(0, 0, width, height);

      const step = Math.max(8, cellSize * Math.max(0.65, scale));
      const dirX = Math.cos(direction);
      const dirY = Math.sin(direction);
      const introMix = intro ? Math.min(1, (now - started) / Math.max(1, introDuration * 1000)) : 1;
      const px = pointerRef.current.x;
      const py = pointerRef.current.y;
      const splashAge = Math.max(0, now - pointerRef.current.downAt);
      const splash = splashAge < 700 ? 1 - splashAge / 700 : 0;

      for (let y = -step; y < height + step; y += step) {
        for (let x = -step; x < width + step; x += step) {
          const nx = x / Math.max(1, width);
          const ny = y / Math.max(1, height);
          const wave = Math.sin((nx * 12 + ny * 8 + t * 1.55 + flow * 2 + (x * dirX + y * dirY) * .004) * Math.PI);
          const cross = Math.cos((nx * 5 - ny * 9 - t * .7) * Math.PI);
          let energy = ((wave * .62 + cross * .38) * .5 + .5) * brightness * contrast;
          const distance = Math.hypot(x - px, y - py);
          if (interactive && distance < splashRadius * 3) {
            const pointerBoost = Math.max(0, 1 - distance / (splashRadius * 3));
            energy += pointerBoost * .7;
            if (splash > 0) {
              const ringDistance = Math.abs(distance - (1 - splash) * splashRadius * 4);
              energy += Math.max(0, 1 - ringDistance / Math.max(4, splashRadius * .55)) * splashStrength * splash;
            }
          }
          energy = Math.max(0, Math.min(1, energy * introMix));
          const alpha = Math.max(0.025, Math.min(.72, (1 - fade) * (.11 + energy * .55)));
          const size = Math.max(.45, dotSize * (1.1 + energy * 2.1));
          const useHover = distance < splashRadius * 1.65;
          ctx.fillStyle = rgba(useHover ? hoverColor : color, alpha);
          if (glow > 0 && energy > .72) {
            ctx.shadowBlur = 12 * glow * energy;
            ctx.shadowColor = rgba(hoverColor, .3 * energy);
          } else {
            ctx.shadowBlur = 0;
          }

          const mode = shapes === 'mixed' ? ((Math.floor(x / step) + Math.floor(y / step)) % 3) : shapes === 'triangles' ? 2 : shapes === 'squares' ? 1 : 0;
          if (mode === 1) ctx.fillRect(x - size, y - size, size * 2, size * 2);
          else if (mode === 2) {
            ctx.beginPath();
            ctx.moveTo(x, y - size * 1.35);
            ctx.lineTo(x + size * 1.2, y + size);
            ctx.lineTo(x - size * 1.2, y + size);
            ctx.closePath();
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.arc(x, y, size, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      if (text) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `${fontWeight} ${Math.max(42, Math.min(width, height) * textSize)}px ${fontFamily}`;
        ctx.globalAlpha = .82;
        ctx.fillText(text, width / 2, height / 2);
        ctx.restore();
      }
    };

    frame = requestAnimationFrame(draw);
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      ro?.disconnect();
      host.removeEventListener('pointermove', onMove);
      host.removeEventListener('pointerleave', onLeave);
      host.removeEventListener('pointerdown', onDown);
    };
  }, [backgroundColor, brightness, cellSize, color, contrast, direction, dotSize, fade, flow, fontFamily, fontWeight, glow, hoverColor, interactive, intro, introDuration, paused, scale, shapes, speed, splashRadius, splashStrength, text, textSize]);

  return <div className="shape-waves" data-ready={ready ? 'true' : 'false'}><canvas ref={canvasRef} className="shape-waves__canvas"/></div>;
}
