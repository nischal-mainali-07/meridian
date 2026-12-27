"use client";

import { memo, useEffect, useRef } from "react";
import type { DriftTheme } from "@/shared/utils/types";

interface DriftCanvasProps {
  theme: DriftTheme;
  enabled: boolean;
}

interface Particle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
  phase: number;
}

/**
 * High-performance 60fps HTML5 canvas ambient drift layer.
 * Zero CSS blur filters, pauses automatically when off-screen or hidden.
 */
export const DriftCanvas = memo(function DriftCanvas({
  theme,
  enabled,
}: DriftCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !enabled || theme === "calm") return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const prefersReduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    if (prefersReduced) return;

    let width = 0;
    let height = 0;
    let rafId = 0;
    let visible = true;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      width = parent.clientWidth;
      height = parent.clientHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const count = theme === "snow" ? 48 : theme === "desert" ? 42 : 22;
    const particles: Particle[] = Array.from({ length: count }, (_, i) => {
      const seed = (i + 1) * 9301;
      const rand = (offset: number) =>
        Math.abs(Math.sin(seed + offset * 49.37)) % 1;

      if (theme === "water") {
        return {
          x: rand(1) * width,
          y: rand(2) * height,
          r: 8 + rand(3) * 38,
          vx: (rand(4) - 0.5) * 0.25,
          vy: -0.25 - rand(5) * 0.35,
          alpha: 0.16 + rand(6) * 0.24,
          phase: rand(7) * Math.PI * 2,
        };
      }
      if (theme === "desert") {
        return {
          x: rand(1) * width,
          y: rand(2) * height,
          r: 1.5 + rand(3) * 3.8,
          vx: 0.9 + rand(4) * 1.6,
          vy: 0.18 + rand(5) * 0.45,
          alpha: 0.22 + rand(6) * 0.38,
          phase: rand(7) * Math.PI * 2,
        };
      }
      // Snow
      return {
        x: rand(1) * width,
        y: rand(2) * height,
        r: 1.4 + rand(3) * 3.2,
        vx: (rand(4) - 0.5) * 0.35,
        vy: 0.45 + rand(5) * 0.9,
        alpha: 0.35 + rand(6) * 0.5,
        phase: rand(7) * Math.PI * 2,
      };
    });

    let tick = 0;
    const draw = () => {
      if (!visible) return;
      tick += 0.016;
      ctx.clearRect(0, 0, width, height);

      for (const p of particles) {
        if (theme === "water") {
          p.x += p.vx + Math.sin(tick + p.phase) * 0.18;
          p.y += p.vy;
          p.r += 0.12;
          if (p.r > 58 || p.y < -60) {
            p.r = 8;
            p.y = height + 30;
            p.x = Math.random() * width;
          }
          const fade = Math.max(0, 1 - p.r / 62) * p.alpha;
          ctx.beginPath();
          ctx.strokeStyle = `rgba(125, 200, 255, ${fade.toFixed(3)})`;
          ctx.lineWidth = 1.4;
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.stroke();

          ctx.beginPath();
          ctx.fillStyle = `rgba(165, 220, 255, ${(fade * 0.45).toFixed(3)})`;
          ctx.arc(p.x, p.y, Math.max(1.8, p.r * 0.12), 0, Math.PI * 2);
          ctx.fill();
        } else if (theme === "desert") {
          p.x += p.vx;
          p.y += p.vy + Math.sin(tick * 1.4 + p.phase) * 0.35;
          if (p.x > width + 40) p.x = -20;
          if (p.y > height + 20) p.y = -10;

          ctx.beginPath();
          ctx.fillStyle = `rgba(246, 198, 126, ${p.alpha.toFixed(3)})`;
          ctx.ellipse(p.x, p.y, p.r * 2.4, p.r * 0.85, 0.18, 0, Math.PI * 2);
          ctx.fill();
        } else {
          p.x += p.vx + Math.sin(tick * 1.2 + p.phase) * 0.4;
          p.y += p.vy;
          if (p.y > height + 10) {
            p.y = -10;
            p.x = Math.random() * width;
          }
          if (p.x < -10) p.x = width + 10;
          if (p.x > width + 10) p.x = -10;

          ctx.beginPath();
          ctx.fillStyle = `rgba(235, 245, 255, ${p.alpha.toFixed(3)})`;
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      rafId = window.requestAnimationFrame(draw);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        const isOnScreen = entries[0]?.isIntersecting ?? true;
        if (isOnScreen && !visible) {
          visible = true;
          rafId = window.requestAnimationFrame(draw);
        } else if (!isOnScreen) {
          visible = false;
          window.cancelAnimationFrame(rafId);
        }
      },
      { threshold: 0.05 }
    );
    observer.observe(canvas);

    window.addEventListener("resize", resize);
    rafId = window.requestAnimationFrame(draw);

    return () => {
      visible = false;
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [theme, enabled]);

  if (!enabled || theme === "calm") return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
});
