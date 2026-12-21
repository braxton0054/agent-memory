import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LogIn, Moon, Sun } from 'lucide-react';
import type { MemoryRecord, WorkspaceView } from '../types';
import { OfflineIndicator } from './OfflineIndicator';
import { PWAInstallButton } from './PWAInstallButton';
import brainRealLightUrl from '../assets/images/brain_real_light.webp';
import brainRealDarkUrl from '../assets/images/brain_real_dark.webp';
import heartClosedLightUrl from '../assets/images/heart_closed_light.webp';
import heartClosedDarkUrl from '../assets/images/heart_closed_dark.webp';
import heartOpenLightUrl from '../assets/images/heart_open_light.webp';
import heartOpenDarkUrl from '../assets/images/heart_open_dark.webp';

interface HomeScreenProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onEnter: (targetView?: WorkspaceView) => void;
  recentMemories?: MemoryRecord[];
}

interface Point {
  x: number;
  y: number;
}

interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

type NodeId = 'tl' | 'tr' | 'bl' | 'br';

interface BrainSlot {
  id: NodeId;
  leftPct: number;
  topPct: number;
  flipForLight: boolean;
  flipForDark: boolean;
  pulseDelay: string;
  pulseSec: string;
  // Exact normalized (0..1) ports inside the trimmed heart PNG
  heartArteryPort: Point;
  heartVeinPort: Point;
  // Exit tangent vectors (px-scaled) so vessels emerge cleanly OUT of each heart tube mouth
  arteryOutDir: Point;
  veinOutDir: Point;
  // Label offset placement relative to brain
  labelPos: 'top' | 'bottom';
}

const DEFAULT_DOMAINS: Array<{
  label: string;
  sub: string;
  preview: string;
  targetView: WorkspaceView;
}> = [
  {
    label: 'Recent Memory',
    sub: 'Live indexed notes',
    preview: 'Browse your latest saved memories in order',
    targetView: 'timeline',
  },
  {
    label: 'Deep Recall',
    sub: 'Meaning-based links',
    preview: 'Search by meaning with ranked excerpts',
    targetView: 'search',
  },
  {
    label: 'Knowledge Vault',
    sub: 'Documents & files',
    preview: 'Open your indexed documents and notes',
    targetView: 'library',
  },
  {
    label: 'All Memories',
    sub: 'Browse & read',
    preview: 'Browse all saved memories or read them in the book',
    targetView: 'graph',
  },
];

// Anchors mapped directly to the real tube openings measured on heart_closed_light/dark.png
const BRAIN_SLOTS: BrainSlot[] = [
  {
    id: 'tl',
    leftPct: 19,
    topPct: 24,
    flipForLight: false,
    flipForDark: true,
    pulseDelay: '0s',
    pulseSec: '2.1s',
    heartArteryPort: { x: 0.40, y: 0.04 }, // Left aortic arch branch opening
    heartVeinPort: { x: 0.22, y: 0.05 }, // Superior vena cava opening
    arteryOutDir: { x: -35, y: -95 },
    veinOutDir: { x: -55, y: -88 },
    labelPos: 'top',
  },
  {
    id: 'tr',
    leftPct: 81,
    topPct: 24,
    flipForLight: true,
    flipForDark: false,
    pulseDelay: '0.32s',
    pulseSec: '2.25s',
    heartArteryPort: { x: 0.65, y: 0.06 }, // Right aortic arch branch opening
    heartVeinPort: { x: 0.87, y: 0.22 }, // Upper-right pulmonary opening
    arteryOutDir: { x: 40, y: -95 },
    veinOutDir: { x: 96, y: -38 },
    labelPos: 'top',
  },
  {
    id: 'bl',
    leftPct: 19,
    topPct: 74,
    flipForLight: false,
    flipForDark: true,
    pulseDelay: '0.68s',
    pulseSec: '2.35s',
    heartArteryPort: { x: 0.14, y: 0.50 }, // Left auricle coronary root
    heartVeinPort: { x: 0.20, y: 0.66 }, // Left ventricular venous junction
    arteryOutDir: { x: -95, y: 26 },
    veinOutDir: { x: -86, y: 58 },
    labelPos: 'bottom',
  },
  {
    id: 'br',
    leftPct: 81,
    topPct: 74,
    flipForLight: true,
    flipForDark: false,
    pulseDelay: '0.96s',
    pulseSec: '2.15s',
    heartArteryPort: { x: 0.94, y: 0.34 }, // Lower-right upper pulmonary mouth
    heartVeinPort: { x: 0.95, y: 0.44 }, // Lower-right pulmonary mouth
    arteryOutDir: { x: 96, y: 22 },
    veinOutDir: { x: 92, y: 58 },
    labelPos: 'bottom',
  },
];

// Delicate arterial & venous flow lines coursing inside the brain's cortical folds
const BRAIN_CORTEX_FLOWS = [
  {
    id: 'c1',
    d: 'M 48 118 C 50 92, 50 74, 38 56 C 28 40, 42 22, 66 20',
    kind: 'artery' as const,
    delay: '0s',
  },
  {
    id: 'c2',
    d: 'M 48 118 C 58 88, 80 76, 92 54 C 100 38, 86 22, 64 24',
    kind: 'artery' as const,
    delay: '0.4s',
  },
  {
    id: 'c3',
    d: 'M 42 24 C 24 34, 22 54, 34 72 C 42 84, 48 96, 48 116',
    kind: 'vein' as const,
    delay: '0.7s',
  },
  {
    id: 'c4',
    d: 'M 88 28 C 108 42, 108 66, 90 80 C 76 90, 58 96, 52 116',
    kind: 'vein' as const,
    delay: '1.0s',
  },
];

// Intra-cardiac circulation tracks curving across the standalone heart
const HEART_INTERNAL_FLOWS = [
  { id: 'h-aorta', d: 'M 102 146 C 104 114, 96 86, 100 56 C 104 36, 114 28, 120 12', kind: 'artery' as const, dur: '1.38s', delay: '0s' },
  { id: 'h-cor-l', d: 'M 106 86 C 92 98, 74 112, 62 136 C 54 156, 66 176, 86 188', kind: 'artery' as const, dur: '1.38s', delay: '0.22s' },
  { id: 'h-cor-r', d: 'M 108 86 C 122 104, 136 126, 138 150 C 140 168, 126 184, 106 192', kind: 'artery' as const, dur: '1.38s', delay: '0.35s' },
  { id: 'h-svc', d: 'M 52 14 C 52 44, 56 68, 66 90 C 74 106, 82 122, 92 138', kind: 'vein' as const, dur: '1.8s', delay: '0.1s' },
  { id: 'h-ivc', d: 'M 122 188 C 132 164, 126 138, 118 116 C 110 98, 104 78, 108 58', kind: 'vein' as const, dur: '2.0s', delay: '0.55s' },
];

interface StageGeometry {
  stageW: number;
  stageH: number;
  heart: RectBox;
  brains: Partial<Record<NodeId, RectBox>>;
}

function buildOrganicCurve(
  start: Point,
  end: Point,
  outDir: Point,
  endDir: Point,
): string {
  const c1x = start.x + outDir.x;
  const c1y = start.y + outDir.y;
  const c2x = end.x + endDir.x;
  const c2y = end.y + endDir.y;
  return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
}

// Compute a gentle capillary fork off a cubic Bézier at t=0.45 / 0.65
function evalCubic(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const mt = 1 - t;
  return {
    x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
    y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
  };
}

export function HomeScreen({
  theme,
  onToggleTheme,
  onEnter,
  recentMemories = [],
}: HomeScreenProps) {
  const [phase, setPhase] = useState<'idle' | 'splitting' | 'entering'>('idle');
  const [hoveredBrain, setHoveredBrain] = useState<NodeId | null>(null);
  const timersRef = useRef<number[]>([]);
  const stageRef = useRef<HTMLElement | null>(null);
  const heartBoxRef = useRef<HTMLDivElement | null>(null);
  const brainBoxRefs = useRef<Partial<Record<NodeId, HTMLDivElement | null>>>({});
  const [geometry, setGeometry] = useState<StageGeometry | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const isLight = theme === 'light';
  const brainUrl = isLight ? brainRealLightUrl : brainRealDarkUrl;
  const heartClosedUrl = isLight ? heartClosedLightUrl : heartClosedDarkUrl;
  const heartOpenUrl = isLight ? heartOpenLightUrl : heartOpenDarkUrl;

  const measureStage = useCallback(() => {
    const stageEl = stageRef.current;
    const heartEl = heartBoxRef.current;
    if (!stageEl || !heartEl) return;

    const sRect = stageEl.getBoundingClientRect();
    const hRect = heartEl.getBoundingClientRect();
    const layoutW = stageEl.offsetWidth || sRect.width;
    const layoutH = stageEl.offsetHeight || sRect.height;
    if (layoutW === 0 || layoutH === 0) return;

    const sx = sRect.width / layoutW || 1;
    const sy = sRect.height / layoutH || 1;

    const brains: Partial<Record<NodeId, RectBox>> = {};
    for (const slot of BRAIN_SLOTS) {
      const bEl = brainBoxRefs.current[slot.id];
      if (!bEl) continue;
      const bRect = bEl.getBoundingClientRect();
      brains[slot.id] = {
        x: (bRect.left - sRect.left) / sx,
        y: (bRect.top - sRect.top) / sy,
        w: bRect.width / sx,
        h: bRect.height / sy,
      };
    }

    setGeometry({
      stageW: layoutW,
      stageH: layoutH,
      heart: {
        x: (hRect.left - sRect.left) / sx,
        y: (hRect.top - sRect.top) / sy,
        w: hRect.width / sx,
        h: hRect.height / sy,
      },
      brains,
    });
  }, []);

  useLayoutEffect(() => {
    measureStage();
    const stageEl = stageRef.current;
    if (!stageEl || typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measureStage);
      return () => window.removeEventListener('resize', measureStage);
    }
    const ro = new ResizeObserver(() => measureStage());
    ro.observe(stageEl);
    window.addEventListener('resize', measureStage);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measureStage);
    };
  }, [measureStage, theme]);

  useEffect(() => {
    return () => {
      for (const id of timersRef.current) {
        window.clearTimeout(id);
      }
    };
  }, []);

  const brainNodes = useMemo(() => {
    return BRAIN_SLOTS.map((slot, idx) => {
      const domain = DEFAULT_DOMAINS[idx];
      return {
        ...slot,
        label: domain.label,
        sub: domain.sub,
        preview: domain.preview,
        targetView: domain.targetView,
      };
    });
  }, []);

  // Precompute exact 1:1 pixel paths connecting every real heart opening to every brainstem tip
  const renderedVessels = useMemo(() => {
    if (!geometry) return [];
    const { heart } = geometry;
    const isNarrow = geometry.stageW < 640;
    const dirScale = isNarrow ? 0.55 : geometry.stageW < 1024 ? 0.8 : 1.05;

    return brainNodes.map((node) => {
      const brain = geometry.brains[node.id];
      if (!brain) return null;

      const shouldFlip = isLight ? node.flipForLight : node.flipForDark;
      // Measured exact brainstem tip on brain_real_light/dark.png (tucked slightly inside so ends blend seamlessly)
      const stemBaseX = shouldFlip ? 0.62 : 0.38;
      const stemY = brain.y + brain.h * 0.90;
      const artEnd: Point = {
        x: brain.x + brain.w * (stemBaseX + (shouldFlip ? -0.02 : 0.02)),
        y: stemY,
      };
      const veinEnd: Point = {
        x: brain.x + brain.w * (stemBaseX + (shouldFlip ? 0.03 : -0.03)),
        y: stemY - brain.h * 0.01,
      };

      const artStart: Point = {
        x: heart.x + heart.w * node.heartArteryPort.x,
        y: heart.y + heart.h * (node.heartArteryPort.y + 0.012),
      };
      const veinStart: Point = {
        x: heart.x + heart.w * node.heartVeinPort.x,
        y: heart.y + heart.h * (node.heartVeinPort.y + 0.012),
      };

      const artOut: Point = {
        x: node.arteryOutDir.x * dirScale,
        y: node.arteryOutDir.y * dirScale,
      };
      const veinOut: Point = {
        x: node.veinOutDir.x * dirScale,
        y: node.veinOutDir.y * dirScale,
      };

      const stemDrop = isNarrow ? 42 : 68;
      const artEndDir: Point = {
        x: (artStart.x < artEnd.x ? -1 : 1) * (isNarrow ? 12 : 24),
        y: stemDrop,
      };
      const veinEndDir: Point = {
        x: (veinStart.x < veinEnd.x ? -1 : 1) * (isNarrow ? 16 : 30),
        y: stemDrop + 10,
      };

      const artC1 = { x: artStart.x + artOut.x, y: artStart.y + artOut.y };
      const artC2 = { x: artEnd.x + artEndDir.x, y: artEnd.y + artEndDir.y };
      const veinC1 = { x: veinStart.x + veinOut.x, y: veinStart.y + veinOut.y };
      const veinC2 = { x: veinEnd.x + veinEndDir.x, y: veinEnd.y + veinEndDir.y };

      // Organic branching capillaries sprouting straight off the live vessels
      const aMid1 = evalCubic(artStart, artC1, artC2, artEnd, 0.36);
      const aMid2 = evalCubic(artStart, artC1, artC2, artEnd, 0.68);
      const vMid1 = evalCubic(veinStart, veinC1, veinC2, veinEnd, 0.44);
      const sideSign = node.id === 'tl' || node.id === 'bl' ? -1 : 1;
      const vertSign = node.id === 'tl' || node.id === 'tr' ? -1 : 1;

      const capillaries = [
        {
          d: `M ${aMid1.x.toFixed(1)} ${aMid1.y.toFixed(1)} Q ${(aMid1.x + sideSign * 26).toFixed(1)} ${(aMid1.y + vertSign * 34).toFixed(1)}, ${(aMid1.x + sideSign * 52).toFixed(1)} ${(aMid1.y + vertSign * 44).toFixed(1)}`,
          kind: 'artery' as const,
          width: isNarrow ? 1.4 : 2.1,
        },
        {
          d: `M ${aMid2.x.toFixed(1)} ${aMid2.y.toFixed(1)} Q ${(aMid2.x - sideSign * 14).toFixed(1)} ${(aMid2.y - vertSign * 26).toFixed(1)}, ${(aMid2.x - sideSign * 36).toFixed(1)} ${(aMid2.y - vertSign * 38).toFixed(1)}`,
          kind: 'artery' as const,
          width: isNarrow ? 1.2 : 1.7,
        },
        {
          d: `M ${vMid1.x.toFixed(1)} ${vMid1.y.toFixed(1)} Q ${(vMid1.x + sideSign * 22).toFixed(1)} ${(vMid1.y - vertSign * 28).toFixed(1)}, ${(vMid1.x + sideSign * 48).toFixed(1)} ${(vMid1.y - vertSign * 38).toFixed(1)}`,
          kind: 'vein' as const,
          width: isNarrow ? 1.3 : 1.9,
        },
      ];

      return {
        node,
        artStart,
        veinStart,
        artEnd,
        veinEnd,
        arteryD: buildOrganicCurve(artStart, artEnd, artOut, artEndDir),
        veinD: buildOrganicCurve(veinStart, veinEnd, veinOut, veinEndDir),
        capillaries,
        vesselWidth: isNarrow ? 6.5 : 9.5,
      };
    }).filter((item): item is NonNullable<typeof item> => item !== null);
  }, [geometry, brainNodes, isLight]);

  const handleHeartClick = (targetView?: WorkspaceView) => {
    if (phase !== 'idle') return;
    setPhase('splitting');
    const prefersReduced = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;

    if (prefersReduced) {
      onEnter(targetView);
      return;
    }

    const t1 = window.setTimeout(() => setPhase('entering'), 500);
    const t2 = window.setTimeout(() => onEnter(targetView), 850);
    timersRef.current.push(t1, t2);
  };

  return (
    <div className="ambient-canvas-bg relative flex h-[100dvh] w-full flex-col overflow-hidden text-slate-900 dark:text-slate-100">
      {/* Subtle Ambient Glows */}
      <div
        aria-hidden="true"
        className="animate-aurora-1 pointer-events-none absolute left-1/4 top-1/4 h-[440px] w-[440px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-rose-400/18 blur-[125px] dark:bg-rose-600/12"
      />
      <div
        aria-hidden="true"
        className="animate-aurora-2 pointer-events-none absolute bottom-1/4 right-1/4 h-[460px] w-[460px] translate-x-1/2 translate-y-1/2 rounded-full bg-blue-400/18 blur-[130px] dark:bg-blue-700/12"
      />

      {/* Top Header — Brand + Install + Sign in + Theme Toggle */}
      <header className="relative z-40 flex items-center justify-between gap-2 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 sm:px-10 sm:py-5">
        <span className="font-display truncate text-base font-semibold tracking-tight text-slate-900 dark:text-slate-50 sm:text-xl">
          Memory Atlas
        </span>
        <div className="flex shrink-0 items-center gap-2">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={() => onEnter()}
            className="btn-primary-glow inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold sm:h-10 sm:px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign in</span>
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
            className="glass-btn inline-flex h-9 items-center gap-2 rounded-xl px-2.5 text-xs font-medium text-slate-800 dark:text-slate-100 sm:h-10 sm:px-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="h-4 w-4 text-amber-300" aria-hidden="true" />
                <span className="hidden sm:inline">Light</span>
              </>
            ) : (
              <>
                <Moon className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                <span className="hidden sm:inline">Dark</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Main Anatomical Stage — heart, veins, and brains beat together in lockstep */}
      <main
        ref={stageRef}
        className={`relative flex flex-1 items-center justify-center transition-all duration-500 ${
          phase === 'entering'
            ? 'scale-[1.45] opacity-0 blur-[6px]'
            : phase === 'idle'
              ? 'animate-vascular-beat opacity-100'
              : 'scale-100 opacity-100'
        }`}
      >
        {/* Orbiting Standalone Transparent Realistic Human Brains (interactive buttons leading to matching sections) */}
        {brainNodes.map((node, idx) => {
          const shouldFlip = isLight ? node.flipForLight : node.flipForDark;
          const isHovered = hoveredBrain === node.id;
          const labelNode = (
            <div
              className={`glass-surface rounded-xl px-2 py-1 text-center backdrop-blur-lg transition-all duration-200 sm:px-3 sm:py-1.5 ${
                isHovered
                  ? 'border-rose-500/40 shadow-[0_8px_24px_rgba(244,63,94,0.18)] dark:border-rose-400/40'
                  : ''
              } ${node.labelPos === 'top' ? 'mb-1.5 sm:mb-2' : 'mt-1.5 sm:mt-2'}`}
            >
              <p className="max-w-[104px] truncate text-[11px] font-semibold text-slate-900 dark:text-slate-100 sm:max-w-[144px] sm:text-xs">
                {node.label}
              </p>
              <p className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                {node.sub}
              </p>
            </div>
          );

          return (
            <button
              key={node.id}
              type="button"
              onClick={() => handleHeartClick(node.targetView)}
              onMouseEnter={() => setHoveredBrain(node.id)}
              onMouseLeave={() => setHoveredBrain((cur) => (cur === node.id ? null : cur))}
              onFocus={() => setHoveredBrain(node.id)}
              onBlur={() => setHoveredBrain((cur) => (cur === node.id ? null : cur))}
              aria-label={`Open ${node.label}: ${node.preview}`}
              style={{
                left: `${node.leftPct}%`,
                top: `${node.topPct}%`,
              }}
              className={`group absolute z-10 -translate-x-1/2 -translate-y-1/2 flex cursor-pointer flex-col items-center border-0 bg-transparent p-1 transition-all duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/70 focus-visible:rounded-2xl ${
                phase !== 'idle'
                  ? 'pointer-events-none scale-90 opacity-0'
                  : 'scale-100 opacity-100 hover:scale-[1.04] active:scale-95'
              }`}
            >
              {node.labelPos === 'top' && labelNode}

              {/* Exact aspect-ratio wrapper measured live so veins plug straight into brainstem tip */}
              <div
                ref={(el) => {
                  brainBoxRefs.current[node.id] = el;
                }}
                className={`relative w-[74px] sm:w-32 lg:w-36 ${
                  isLight ? 'aspect-[471/408]' : 'aspect-[547/491]'
                }`}
              >
                {/* Oxygenated cortex glow pulsing softly inside each brain */}
                <div
                  aria-hidden="true"
                  className="animate-cortex-glow pointer-events-none absolute inset-2 rounded-full bg-gradient-to-tr from-rose-500/40 via-transparent to-blue-400/35 blur-xl"
                  style={{ animationDelay: `${idx * 0.45}s` }}
                />
                <img
                  src={brainUrl}
                  alt=""
                  onLoad={measureStage}
                  draggable={false}
                  className={`relative h-full w-full select-none object-contain ${
                    shouldFlip ? '-scale-x-100' : ''
                  } drop-shadow-[0_14px_24px_rgba(0,0,0,0.28)]`}
                />
                {/* Live cortical blood / memory flow traveling through each brain */}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 128 128"
                  className={`pointer-events-none absolute inset-0 h-full w-full ${
                    shouldFlip ? '-scale-x-100' : ''
                  }`}
                >
                  {BRAIN_CORTEX_FLOWS.map((flow) => (
                    <g key={`${node.id}-${flow.id}`}>
                      <path
                        id={`bflow-${node.id}-${flow.id}`}
                        d={flow.d}
                        fill="none"
                        stroke={flow.kind === 'artery' ? '#FF5C75' : '#63AEFF'}
                        strokeWidth="1.9"
                        strokeLinecap="round"
                        strokeDasharray="18 102"
                        opacity={isLight ? 0.62 : 0.78}
                        className="animate-cortical-flow"
                        style={{ animationDelay: `${idx * 0.35 + parseFloat(flow.delay)}s` }}
                      />
                      {!reducedMotion && (
                        <circle
                          r="2.2"
                          fill={flow.kind === 'artery' ? '#FFD6DC' : '#C2E0FF'}
                          opacity="0.88"
                        >
                          <animateMotion
                            dur={flow.kind === 'artery' ? '2.2s' : '2.6s'}
                            begin={`${idx * 0.35 + parseFloat(flow.delay)}s`}
                            repeatCount="indefinite"
                          >
                            <mpath href={`#bflow-${node.id}-${flow.id}`} />
                          </animateMotion>
                        </circle>
                      )}
                    </g>
                  ))}
                </svg>
              </div>

              {node.labelPos === 'bottom' && labelNode}
            </button>
          );
        })}

        {/* Interactive Centerpiece: Standalone Transparent Beating Human Heart */}
        <div className="relative z-20 flex flex-col items-center">
          <button
            type="button"
            onClick={() => handleHeartClick()}
            aria-label="Tap the heart to enter"
            className="group relative flex h-[205px] sm:h-[310px] lg:h-[365px] cursor-pointer items-center justify-center bg-transparent border-0 p-0 transition-transform duration-150 active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/60 focus-visible:rounded-full"
          >
            {/* Pulsing Cardiac Aura behind standalone heart */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute -inset-6 rounded-full blur-[55px] transition-all duration-500 ${
                phase !== 'idle'
                  ? 'scale-125 bg-gradient-to-tr from-rose-500/55 via-red-500/45 to-blue-500/50 opacity-95'
                  : 'animate-cardiac-glow bg-gradient-to-tr from-rose-600/36 via-rose-400/22 to-blue-500/20 group-hover:scale-110 group-hover:opacity-90'
              }`}
            />

            {/* Soft Expanding Systolic Pressure Ring on every heartbeat */}
            {phase === 'idle' && (
              <div
                aria-hidden="true"
                className="animate-cardiac-ring pointer-events-none absolute -inset-4 rounded-full border border-rose-500/30 dark:border-rose-400/35"
              />
            )}

            {/* Open Cutaway Internal Heart Organs (revealed cleanly underneath on split) */}
            <img
              src={heartOpenUrl}
              alt=""
              draggable={false}
              className={`pointer-events-none absolute inset-0 h-full w-full select-none object-contain drop-shadow-[0_18px_36px_rgba(120,16,36,0.45)] ${
                phase === 'idle' ? 'scale-90 opacity-0' : 'animate-organ-reveal'
              }`}
            />

            {/* Razor-thin glowing light flash down the vertical split seam */}
            {phase !== 'idle' && (
              <div
                aria-hidden="true"
                className="animate-seam-flash pointer-events-none absolute inset-y-8 left-1/2 w-2 -translate-x-1/2 rounded-full bg-gradient-to-b from-transparent via-rose-200 to-transparent blur-[6px]"
              />
            )}

            {/* Outer Closed Heart — exact aspect box measured live for pixel-locked vessel ports */}
            <div
              ref={heartBoxRef}
              className={`relative h-full ${
                isLight ? 'aspect-[371/584]' : 'aspect-[405/635]'
              }`}
            >
              {phase === 'idle' ? (
                <div className="relative h-full w-full transition-transform duration-300 group-hover:scale-[1.03]">
                  <img
                    src={heartClosedUrl}
                    alt="Living human heart"
                    onLoad={measureStage}
                    draggable={false}
                    className="h-full w-full select-none object-contain drop-shadow-[0_22px_38px_rgba(120,16,36,0.34)] dark:drop-shadow-[0_22px_42px_rgba(0,0,0,0.65)]"
                  />
                  {/* Live Intra-Cardiac Blood & Memory Flow racing inside the beating heart */}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 210 210"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                  >
                    {HEART_INTERNAL_FLOWS.map((flow) => (
                      <g key={flow.id}>
                        <path
                          id={`hf-${flow.id}`}
                          d={flow.d}
                          fill="none"
                          stroke={flow.kind === 'artery' ? '#FF5E78' : '#64B2FF'}
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          strokeDasharray="24 96"
                          opacity={isLight ? 0.58 : 0.72}
                          className="animate-blood-out"
                          style={{ animationDelay: flow.delay }}
                        />
                        {!reducedMotion && (
                          <circle
                            r={flow.kind === 'artery' ? 3.2 : 2.6}
                            fill={flow.kind === 'artery' ? '#FFE0E5' : '#C9E4FF'}
                            opacity="0.92"
                          >
                            <animateMotion
                              dur={flow.dur}
                              begin={flow.delay}
                              repeatCount="indefinite"
                            >
                              <mpath href={`#hf-${flow.id}`} />
                            </animateMotion>
                          </circle>
                        )}
                      </g>
                    ))}
                  </svg>
                </div>
              ) : (
                <>
                  <img
                    src={heartClosedUrl}
                    alt=""
                    draggable={false}
                    style={{ clipPath: 'inset(0 50% 0 0)' }}
                    className="animate-split-left pointer-events-none absolute inset-0 h-full w-full select-none object-contain drop-shadow-[0_18px_32px_rgba(120,16,36,0.34)]"
                  />
                  <img
                    src={heartClosedUrl}
                    alt=""
                    draggable={false}
                    style={{ clipPath: 'inset(0 0 0 50%)' }}
                    className="animate-split-right pointer-events-none absolute inset-0 h-full w-full select-none object-contain drop-shadow-[0_18px_32px_rgba(120,16,36,0.34)]"
                  />
                </>
              )}
            </div>
          </button>

          {/* Subtle hint below the heart — kept mounted (hidden on split) so heart doesn't shift vertically */}
          <button
            type="button"
            onClick={() => handleHeartClick()}
            tabIndex={phase === 'idle' ? 0 : -1}
            aria-hidden={phase !== 'idle'}
            className={`glass-surface mt-5 max-w-[260px] cursor-pointer rounded-full px-3.5 py-1.5 text-center text-[11px] font-medium text-slate-700 transition-all hover:border-rose-500/40 hover:text-slate-950 dark:text-slate-200 dark:hover:border-rose-400/40 dark:hover:text-white sm:mt-6 sm:max-w-none sm:text-xs ${
              phase !== 'idle' ? 'invisible pointer-events-none' : ''
            }`}
          >
            {hoveredBrain
              ? brainNodes.find((b) => b.id === hoveredBrain)?.preview ??
                'Tap the heart to enter'
              : 'Tap the heart to enter'}
          </button>
        </div>

        {/* REAL CONNECTED Arteries & Veins Layer (z-30 IN FRONT of heart openings & brainstems!) */}
        {geometry && (
          <svg
            aria-hidden="true"
            viewBox={`0 0 ${geometry.stageW} ${geometry.stageH}`}
            className={`pointer-events-none absolute inset-0 z-30 h-full w-full transition-opacity duration-300 ${
              phase !== 'idle' ? 'opacity-0' : 'opacity-100'
            }`}
          >
            <defs>
              <linearGradient id="real-artery-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={isLight ? '#991B2E' : '#BA1F36'} />
                <stop offset="48%" stopColor={isLight ? '#D42E45' : '#EB3A54'} />
                <stop offset="100%" stopColor={isLight ? '#871425' : '#96172B'} />
              </linearGradient>

              <linearGradient id="real-vein-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={isLight ? '#23427A' : '#2C5194'} />
                <stop offset="50%" stopColor={isLight ? '#3669B8' : '#4A82D9'} />
                <stop offset="100%" stopColor={isLight ? '#1C3663' : '#244278'} />
              </linearGradient>

              <filter id="real-vessel-shadow" x="-15%" y="-15%" width="130%" height="130%">
                <feDropShadow
                  dx="0"
                  dy="3"
                  stdDeviation="3"
                  floodColor={isLight ? '#2B0912' : '#000000'}
                  floodOpacity={isLight ? '0.28' : '0.62'}
                />
              </filter>

              <filter id="real-pulse-glow" x="-80%" y="-80%" width="260%" height="260%">
                <feGaussianBlur stdDeviation="2.4" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {renderedVessels.map((v) => (
              <g key={v.node.id} filter="url(#real-vessel-shadow)">
                {/* Branching organic capillaries sprouting off each connected vessel */}
                {v.capillaries.map((cap, cIdx) => {
                  const baseColor =
                    cap.kind === 'artery'
                      ? isLight ? '#B52238' : '#D93450'
                      : isLight ? '#285296' : '#3E72C4';
                  const pulseColor = cap.kind === 'artery' ? '#FF98A8' : '#96C6FF';
                  return (
                    <g key={`${v.node.id}-cap-${cIdx}`}>
                      <path
                        d={cap.d}
                        fill="none"
                        stroke={cap.kind === 'artery' ? '#4A0A14' : '#0D1E38'}
                        strokeWidth={cap.width + 1.4}
                        strokeLinecap="round"
                        opacity={isLight ? 0.35 : 0.6}
                      />
                      <path
                        d={cap.d}
                        fill="none"
                        stroke={baseColor}
                        strokeWidth={cap.width}
                        strokeLinecap="round"
                        opacity={isLight ? 0.85 : 0.9}
                      />
                      <path
                        d={cap.d}
                        fill="none"
                        stroke={pulseColor}
                        strokeWidth={Math.max(1, cap.width * 0.52)}
                        strokeLinecap="round"
                        strokeDasharray="12 88"
                        opacity="0.8"
                        className={cap.kind === 'artery' ? 'animate-blood-out' : 'animate-blood-in'}
                        style={{ animationDelay: `${0.2 * cIdx}s` }}
                      />
                    </g>
                  );
                })}

                {/* ── DEOXYGENATED VEIN (smooth organic seamless connection, beats with heart) ── */}
                <path
                  id={`real-vein-${v.node.id}`}
                  d={v.veinD}
                  fill="none"
                  stroke={isLight ? '#0F2344' : '#081326'}
                  strokeWidth={v.vesselWidth + 2.6}
                  strokeLinecap="butt"
                  opacity={isLight ? 0.56 : 0.88}
                >
                  {!reducedMotion && (
                    <animate
                      attributeName="stroke-width"
                      values={`${v.vesselWidth + 2.2};${v.vesselWidth + 4.4};${v.vesselWidth + 2.6};${v.vesselWidth + 3.8};${v.vesselWidth + 2.2};${v.vesselWidth + 2.2}`}
                      keyTimes="0;0.18;0.30;0.42;0.62;1"
                      dur="1.38s"
                      repeatCount="indefinite"
                    />
                  )}
                </path>
                <path
                  d={v.veinD}
                  fill="none"
                  stroke="url(#real-vein-grad)"
                  strokeWidth={v.vesselWidth - 1.2}
                  strokeLinecap="butt"
                  className="animate-vessel-pulse"
                >
                  {!reducedMotion && (
                    <animate
                      attributeName="stroke-width"
                      values={`${v.vesselWidth - 1.4};${v.vesselWidth + 1.0};${v.vesselWidth - 0.8};${v.vesselWidth + 0.3};${v.vesselWidth - 1.4};${v.vesselWidth - 1.4}`}
                      keyTimes="0;0.18;0.30;0.42;0.62;1"
                      dur="1.38s"
                      repeatCount="indefinite"
                    />
                  )}
                </path>
                {/* Glossy tubular highlight along the wet vein */}
                <path
                  d={v.veinD}
                  fill="none"
                  stroke="#9AC2FF"
                  strokeWidth={1.6}
                  strokeLinecap="butt"
                  opacity={isLight ? 0.32 : 0.36}
                  style={{ transform: 'translate(-1px, -1px)' }}
                />
                {/* Flowing venous return wave (Brain → Heart) */}
                <path
                  d={v.veinD}
                  fill="none"
                  stroke={isLight ? '#B5D6FF' : '#7EC0FF'}
                  strokeWidth={3.2}
                  strokeLinecap="round"
                  strokeDasharray="24 66"
                  opacity="0.9"
                  className="animate-blood-in"
                  style={{ animationDelay: v.node.pulseDelay }}
                />

                {/* ── OXYGENATED ARTERY (smooth organic seamless connection, beats strongly with heart) ── */}
                <path
                  id={`real-artery-${v.node.id}`}
                  d={v.arteryD}
                  fill="none"
                  stroke={isLight ? '#4A0A14' : '#2C040B'}
                  strokeWidth={v.vesselWidth + 3.8}
                  strokeLinecap="butt"
                  opacity={isLight ? 0.54 : 0.88}
                >
                  {!reducedMotion && (
                    <animate
                      attributeName="stroke-width"
                      values={`${v.vesselWidth + 3.2};${v.vesselWidth + 6.4};${v.vesselWidth + 3.8};${v.vesselWidth + 5.4};${v.vesselWidth + 3.2};${v.vesselWidth + 3.2}`}
                      keyTimes="0;0.12;0.24;0.36;0.54;1"
                      dur="1.38s"
                      repeatCount="indefinite"
                    />
                  )}
                </path>
                <path
                  d={v.arteryD}
                  fill="none"
                  stroke="url(#real-artery-grad)"
                  strokeWidth={v.vesselWidth}
                  strokeLinecap="butt"
                  className="animate-vessel-pulse"
                >
                  {!reducedMotion && (
                    <animate
                      attributeName="stroke-width"
                      values={`${v.vesselWidth - 0.4};${v.vesselWidth + 2.8};${v.vesselWidth + 0.2};${v.vesselWidth + 1.8};${v.vesselWidth - 0.4};${v.vesselWidth - 0.4}`}
                      keyTimes="0;0.12;0.24;0.36;0.54;1"
                      dur="1.38s"
                      repeatCount="indefinite"
                    />
                  )}
                </path>
                {/* Glossy wet arterial sheen */}
                <path
                  d={v.arteryD}
                  fill="none"
                  stroke="#FFC7CF"
                  strokeWidth={1.8}
                  strokeLinecap="butt"
                  opacity={isLight ? 0.38 : 0.4}
                  style={{ transform: 'translate(-1px, -1px)' }}
                />
                {/* Flowing systolic blood/memory wave (Heart → Brain) */}
                <path
                  d={v.arteryD}
                  fill="none"
                  stroke={isLight ? '#FFA8B7' : '#FF6E84'}
                  strokeWidth={3.8}
                  strokeLinecap="round"
                  strokeDasharray="28 62"
                  opacity="0.95"
                  className="animate-blood-out"
                  style={{ animationDelay: v.node.pulseDelay }}
                />

                {/* Staggered glowing oxygenated memory corpuscles traveling Heart → Brain */}
                {!reducedMotion &&
                  [0, 0.72, 1.44].map((offset) => (
                    <circle
                      key={`${v.node.id}-art-cell-${offset}`}
                      r={offset === 0 ? 4.2 : 3.0}
                      fill="#FFE0E5"
                      filter="url(#real-pulse-glow)"
                      opacity={offset === 0 ? 0.98 : 0.85}
                    >
                      <animateMotion
                        dur={v.node.pulseSec}
                        begin={`${parseFloat(v.node.pulseDelay) + offset}s`}
                        repeatCount="indefinite"
                      >
                        <mpath href={`#real-artery-${v.node.id}`} />
                      </animateMotion>
                    </circle>
                  ))}

                {/* Staggered glowing venous return corpuscles traveling Brain → Heart */}
                {!reducedMotion &&
                  [0.25, 1.05, 1.85].map((offset) => (
                    <circle
                      key={`${v.node.id}-vein-cell-${offset}`}
                      r={offset === 0.25 ? 3.8 : 2.8}
                      fill="#C4E2FF"
                      filter="url(#real-pulse-glow)"
                      opacity={offset === 0.25 ? 0.94 : 0.78}
                    >
                      <animateMotion
                        dur="2.45s"
                        begin={`${parseFloat(v.node.pulseDelay) + offset}s`}
                        keyPoints="1;0"
                        keyTimes="0;1"
                        calcMode="linear"
                        repeatCount="indefinite"
                      >
                        <mpath href={`#real-vein-${v.node.id}`} />
                      </animateMotion>
                    </circle>
                  ))}
              </g>
            ))}
          </svg>
        )}
      </main>
      <OfflineIndicator />
    </div>
  );
}
