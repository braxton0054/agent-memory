import { useEffect, useRef } from 'react';
import brainLightUrl from '../assets/images/brain_neural_light_1797689954144.webp';
import brainDarkUrl from '../assets/images/brain_neural_dark_1797689956215.webp';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
  phase: number;
  tint: 'teal' | 'blue' | 'indigo';
}

interface PulseEdge {
  a: number;
  b: number;
  progress: number;
  speed: number;
}

interface AmbientFieldProps {
  theme: 'light' | 'dark';
}

/**
 * Animated brain neural centerpiece paired with a live constellation &
 * synapse pulse overlay behind the sign-in screen. Adapts smoothly to
 * both light and dark modes. Contains zero mock memory data.
 */
export function AmbientField({ theme }: AmbientFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const brainRef = useRef<HTMLImageElement | null>(null);
  const themeRef = useRef<'light' | 'dark'>(theme);
  const drawOnceRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    themeRef.current = theme;
    drawOnceRef.current?.();
  }, [theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    let width = 0;
    let height = 0;
    let rafId = 0;
    let particles: Particle[] = [];
    let pulses: PulseEdge[] = [];
    const pointer = { x: 0, y: 0, targetX: 0, targetY: 0 };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = rect.width;
      height = rect.height;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (width <= 1 || height <= 1) {
        particles = [];
        pulses = [];
        return;
      }

      const count = Math.min(
        82,
        Math.max(36, Math.floor((width * height) / 17500)),
      );
      particles = Array.from({ length: count }, (_, i) => ({
        x: (((Math.sin(i * 12.9898) * 43758.5453) % 1) + 1) % 1 * width,
        y: (((Math.sin(i * 78.233) * 43758.5453) % 1) + 1) % 1 * height,
        vx: Math.cos(i * 4.13) * 0.42,
        vy: Math.sin(i * 6.71) * 0.36,
        r: 1.5 + (i % 3) * 0.9,
        alpha: 0.36 + (i % 5) * 0.1,
        phase: i * 0.72,
        tint: i % 5 === 0 ? 'teal' : i % 3 === 0 ? 'blue' : 'indigo',
      }));

      pulses = Array.from({ length: 12 }, (_, i) => ({
        a: i % count,
        b: (i * 5 + 3) % count,
        progress: (i * 0.14) % 1,
        speed: 0.0085 + (i % 4) * 0.0028,
      }));
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (width <= 1 || height <= 1) return;
      pointer.targetX = (e.clientX / width - 0.5) * 42;
      pointer.targetY = (e.clientY / height - 0.5) * 32;
    };

    const drawFrame = (time: number) => {
      if (width <= 1 || height <= 1) {
        if (!reducedMotion) {
          window.cancelAnimationFrame(rafId);
          rafId = window.requestAnimationFrame(drawFrame);
        }
        return;
      }

      const isLight = themeRef.current === 'light';
      const t = time * 0.001;
      pointer.x += (pointer.targetX - pointer.x) * 0.06;
      pointer.y += (pointer.targetY - pointer.y) * 0.06;

      ctx.clearRect(0, 0, width, height);

      // Anchored neural aura softly behind the left editorial column on desktop
      const cx = width * (width >= 1024 ? 0.30 : 0.5) + pointer.x * 0.5;
      const cy = height * 0.5 + pointer.y * 0.5;
      const baseRadius = Math.max(1, Math.min(width, height) * 0.34);
      const auraBreath = reducedMotion ? 1 : 0.94 + Math.sin(t * 0.95) * 0.06;

      const coreGlow = ctx.createRadialGradient(
        cx,
        cy,
        0,
        cx,
        cy,
        Math.max(1, baseRadius * 1.45 * auraBreath),
      );
      if (isLight) {
        coreGlow.addColorStop(0, 'rgba(220, 38, 38, 0.08)');
        coreGlow.addColorStop(0.55, 'rgba(220, 38, 38, 0.03)');
        coreGlow.addColorStop(1, 'rgba(250, 247, 247, 0)');
      } else {
        coreGlow.addColorStop(0, 'rgba(220, 38, 38, 0.11)');
        coreGlow.addColorStop(0.55, 'rgba(248, 113, 113, 0.04)');
        coreGlow.addColorStop(1, 'rgba(16, 12, 13, 0)');
      }
      ctx.fillStyle = coreGlow;
      ctx.fillRect(0, 0, width, height);

      // Smoothly parallax, float, and breathe the brain illustration
      const brainEl = brainRef.current;
      if (brainEl) {
        const floatY = reducedMotion ? 0 : Math.sin(t * 0.62) * 8;
        const floatX = reducedMotion ? 0 : Math.cos(t * 0.41) * 4;
        const tilt = reducedMotion ? 0 : Math.sin(t * 0.36) * 1.1;
        const scale = reducedMotion ? 1 : 1 + Math.sin(t * 0.88) * 0.022;
        brainEl.style.transform = `translate(calc(-50% + ${(pointer.x * 0.45 + floatX).toFixed(1)}px), calc(-50% + ${(pointer.y * 0.45 + floatY).toFixed(1)}px)) rotate(${tilt.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
      }

      // Advance drifting particles
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!reducedMotion) {
          p.x += p.vx;
          p.y += p.vy;
          if (p.x < -14) p.x = width + 14;
          if (p.x > width + 14) p.x = -14;
          if (p.y < -14) p.y = height + 14;
          if (p.y > height + 14) p.y = -14;
        }
      }

      // Connect nearby constellation nodes
      const maxLinkDist = 165;
      for (let i = 0; i < particles.length; i++) {
        for (let j = i + 1; j < particles.length; j++) {
          const a = particles[i];
          const b = particles[j];
          const dist = Math.hypot(a.x - b.x, a.y - b.y);
          if (dist < maxLinkDist) {
            const opacity = (1 - dist / maxLinkDist) * (isLight ? 0.22 : 0.2);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = isLight
              ? `rgba(107, 88, 91, ${opacity.toFixed(3)})`
              : `rgba(181, 163, 166, ${opacity.toFixed(3)})`;
            ctx.lineWidth = 0.9;
            ctx.stroke();
          }
        }
      }

      // Flowing luminous synapse pulses
      if (!reducedMotion && particles.length > 4) {
        for (const pulse of pulses) {
          pulse.progress += pulse.speed;
          if (pulse.progress >= 1) {
            pulse.progress = 0;
            pulse.a = pulse.b;
            pulse.b = (pulse.b + 7) % particles.length;
          }
          const a = particles[pulse.a];
          const b = particles[pulse.b];
          const dist = Math.hypot(b.x - a.x, b.y - a.y);
          if (dist < 320) {
            const px = a.x + (b.x - a.x) * pulse.progress;
            const py = a.y + (b.y - a.y) * pulse.progress;
            const fade = Math.sin(pulse.progress * Math.PI);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = isLight
              ? `rgba(220, 38, 38, ${(fade * 0.34).toFixed(3)})`
              : `rgba(248, 113, 113, ${(fade * 0.32).toFixed(3)})`;
            ctx.lineWidth = 1.3;
            ctx.stroke();

            ctx.beginPath();
            ctx.arc(px, py, 2.8, 0, Math.PI * 2);
            ctx.fillStyle = isLight
              ? `rgba(220, 38, 38, ${(fade * 0.9).toFixed(3)})`
              : `rgba(252, 165, 165, ${(fade * 0.95).toFixed(3)})`;
            ctx.fill();
          }
        }
      }

      // Draw luminous particles
      for (const p of particles) {
        const shimmer = reducedMotion
          ? 1
          : 0.7 + 0.3 * Math.sin(t * 1.9 + p.phase);
        const r = Math.max(0.5, p.r);
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        if (p.tint === 'teal') {
          ctx.fillStyle = isLight
            ? `rgba(107, 88, 91, ${(p.alpha * shimmer * 0.72).toFixed(3)})`
            : `rgba(245, 238, 239, ${(p.alpha * shimmer * 0.65).toFixed(3)})`;
        } else if (p.tint === 'blue') {
          ctx.fillStyle = isLight
            ? `rgba(220, 38, 38, ${(p.alpha * shimmer).toFixed(3)})`
            : `rgba(252, 165, 165, ${(p.alpha * shimmer).toFixed(3)})`;
        } else {
          ctx.fillStyle = isLight
            ? `rgba(185, 28, 28, ${(p.alpha * shimmer * 0.72).toFixed(3)})`
            : `rgba(248, 113, 113, ${(p.alpha * shimmer * 0.75).toFixed(3)})`;
        }
        ctx.fill();
      }

      if (!reducedMotion) {
        window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    drawOnceRef.current = () => drawFrame(performance.now());
    resize();
    rafId = window.requestAnimationFrame(drawFrame);
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    return () => {
      drawOnceRef.current = null;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', handlePointerMove);
      observer.disconnect();
    };
  }, []);

  return (
    <div aria-hidden="true" className="relative h-full w-full overflow-hidden">
      <img
        ref={brainRef}
        src={theme === 'light' ? brainLightUrl : brainDarkUrl}
        alt=""
        draggable={false}
        style={{
          maskImage:
            'radial-gradient(ellipse 66% 62% at 50% 50%, black 42%, transparent 90%)',
          WebkitMaskImage:
            'radial-gradient(ellipse 66% 62% at 50% 50%, black 42%, transparent 90%)',
          transform: 'translate(-50%, -50%)',
        }}
        className={`pointer-events-none absolute left-1/2 top-1/2 aspect-square w-[min(70vw,360px)] max-w-none select-none object-contain transition-opacity duration-500 will-change-transform lg:left-[30%] lg:w-[min(36vw,430px)] ${
          theme === 'light'
            ? 'opacity-20 mix-blend-multiply lg:opacity-35'
            : 'opacity-22 mix-blend-screen lg:opacity-38'
        }`}
      />
      <canvas
        ref={canvasRef}
        className="relative block h-full w-full"
      />
    </div>
  );
}
