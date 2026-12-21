import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Compass,
  Eye,
  EyeOff,
  Heart,
  KeyRound,
  Lock,
  Moon,
  Search,
  Sun,
  User,
} from 'lucide-react';
import { AmbientField } from './AmbientField';
import { OfflineIndicator } from './OfflineIndicator';
import { PWAInstallButton } from './PWAInstallButton';

interface LoginScreenProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  isSubmitting: boolean;
  error: string | null;
  onLogin: (username: string, password: string) => void;
  onBackHome?: () => void;
  pendingViewLabel?: string | null;
}

export function LoginScreen({
  theme,
  onToggleTheme,
  isSubmitting,
  error,
  onLogin,
  onBackHome,
  pendingViewLabel,
}: LoginScreenProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [spotlight, setSpotlight] = useState<{ x: number; y: number; active: boolean }>({
    x: 50,
    y: 50,
    active: false,
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    onLogin(username.trim(), password);
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setSpotlight({
      x: ((e.clientX - rect.left) / rect.width) * 100,
      y: ((e.clientY - rect.top) / rect.height) * 100,
      active: true,
    });
  };

  return (
    <div className="ambient-canvas-bg relative flex min-h-[100dvh] w-full overflow-hidden text-slate-900 dark:text-slate-100">
      {/* Vivid drifting ambient aurora washes behind frosted glass */}
      <div
        aria-hidden="true"
        className="animate-aurora-1 pointer-events-none absolute -left-24 top-8 h-[480px] w-[480px] rounded-full bg-teal-400/35 blur-[110px] dark:bg-teal-400/20"
      />
      <div
        aria-hidden="true"
        className="animate-aurora-2 pointer-events-none absolute -right-24 bottom-6 h-[520px] w-[520px] rounded-full bg-blue-500/30 blur-[120px] dark:bg-blue-500/22"
      />
      <div
        aria-hidden="true"
        className="animate-aurora-1 pointer-events-none absolute left-1/3 -top-28 h-[360px] w-[360px] rounded-full bg-indigo-400/25 blur-[105px] dark:bg-indigo-500/18"
      />

      {/* Full-viewport live animated constellation & counter-rotating orbital reticle */}
      <div className="pointer-events-none absolute inset-0">
        <AmbientField theme={theme} />
      </div>

      {/* Return to Heart Portal (top-left) */}
      {onBackHome && (
        <div className="fixed left-4 top-[max(1rem,env(safe-area-inset-top))] z-30 sm:left-5">
          <button
            type="button"
            onClick={onBackHome}
            aria-label="Return to heart home"
            title="Return to heart home"
            className="glass-btn inline-flex h-10 items-center gap-2 rounded-xl px-3.5 text-xs font-medium text-slate-800 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <Heart className="h-3.5 w-3.5 text-rose-500 dark:text-rose-400" aria-hidden="true" />
            <span className="hidden sm:inline">Heart</span>
          </button>
        </div>
      )}

      {/* Install + Theme Toggle (top-right, immediately accessible) */}
      <div className="fixed right-4 top-[max(1rem,env(safe-area-inset-top))] z-30 flex items-center gap-2 sm:right-5">
        <PWAInstallButton compact />
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
          className="glass-btn inline-flex h-10 items-center gap-2 rounded-xl px-3.5 text-xs font-medium text-slate-800 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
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

      {/* Main Content Grid — calmer, centered composition on wide and narrow screens */}
      <div className="relative z-10 mx-auto flex min-h-[100dvh] w-full max-w-[1060px] flex-col justify-center px-5 py-20 sm:px-8 lg:flex-row lg:items-center lg:gap-12 lg:px-10 lg:py-8">
        {/* Left Editorial Hero with Animated Orbital Emblem & High-Contrast Typography */}
        <section className="hidden flex-1 flex-col justify-center lg:flex">
          <div className="relative max-w-md rounded-3xl bg-white/55 p-6 backdrop-blur-sm dark:bg-[#100C0D]/55">
            {/* Brand Emblem with continuously rotating orbital ring */}
            <div className="animate-fade-rise-1 flex items-center gap-3.5">
              <div className="relative flex h-11 w-11 shrink-0 items-center justify-center">
                <div
                  aria-hidden="true"
                  className="animate-orbit-spin absolute inset-0 rounded-full border border-dashed border-blue-500/60 dark:border-blue-400/55"
                >
                  <span className="absolute -top-1 left-1/2 h-2 w-2 -translate-x-1/2 rounded-full bg-teal-500 shadow-[0_0_10px_rgba(20,184,166,0.9)] dark:bg-teal-300" />
                </div>
                <div className="glass-card flex h-8 w-8 items-center justify-center rounded-full text-blue-600 dark:text-blue-300">
                  <Compass className="h-4 w-4" aria-hidden="true" />
                </div>
              </div>
              <span className="font-display text-2xl font-semibold tracking-tight text-slate-950 drop-shadow-[0_1px_12px_rgba(255,255,255,0.75)] dark:text-white dark:drop-shadow-[0_2px_14px_rgba(0,0,0,0.85)]">
                Memory Atlas
              </span>
            </div>

            <h1 className="animate-fade-rise-2 mt-6 text-4xl font-semibold leading-[1.09] tracking-tight text-slate-950 dark:text-white xl:text-[46px]">
              A living workspace for everything you remember
            </h1>

            <p className="animate-fade-rise-3 mt-4 text-[15px] leading-relaxed text-slate-700 dark:text-slate-200">
              Watch indexed notes and documents connect in motion, trace semantic
              recall across your graph, and manage agent access from one calm
              workspace.
            </p>
          </div>

          {/* Animated floating glass feature nodes connected by flowing SVG signal lines */}
          <div className="animate-fade-rise-3 relative mt-7 max-w-md">
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute -top-5 left-0 h-28 w-full overflow-visible"
              viewBox="0 0 540 110"
              fill="none"
            >
              <path
                id="login-link-a"
                d="M 85 72 Q 175 18 270 62"
                className="stroke-blue-500/35 dark:stroke-blue-400/35"
                strokeWidth="1.5"
                strokeDasharray="4 6"
              />
              <path
                id="login-link-b"
                d="M 270 62 Q 365 104 455 56"
                className="stroke-teal-500/35 dark:stroke-teal-300/35"
                strokeWidth="1.5"
                strokeDasharray="4 6"
              />
              <circle r="3.5" className="fill-blue-600 dark:fill-blue-300">
                <animateMotion dur="3.4s" repeatCount="indefinite">
                  <mpath href="#login-link-a" />
                </animateMotion>
              </circle>
              <circle r="3.5" className="fill-teal-600 dark:fill-teal-300">
                <animateMotion dur="3.8s" begin="0.7s" repeatCount="indefinite">
                  <mpath href="#login-link-b" />
                </animateMotion>
              </circle>
            </svg>

            <div className="relative grid grid-cols-3 gap-3.5">
              <div className="glass-surface animate-float-1 rounded-2xl p-4 transition-transform duration-200 hover:-translate-y-1">
                <BookOpen
                  className="mb-2.5 h-4 w-4 text-teal-600 dark:text-teal-300"
                  aria-hidden="true"
                />
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Memory book
                </p>
                <p className="mt-1 text-[11px] leading-snug text-slate-600 dark:text-slate-400">
                  Turn real pages and read chapter by chapter
                </p>
              </div>
              <div className="glass-surface animate-float-2 rounded-2xl p-4 transition-transform duration-200 hover:-translate-y-1">
                <Search
                  className="mb-2.5 h-4 w-4 text-blue-600 dark:text-blue-300"
                  aria-hidden="true"
                />
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Semantic recall
                </p>
                <p className="mt-1 text-[11px] leading-snug text-slate-600 dark:text-slate-400">
                  Search by meaning with ranked excerpts
                </p>
              </div>
              <div className="glass-surface animate-float-3 rounded-2xl p-4 transition-transform duration-200 hover:-translate-y-1">
                <KeyRound
                  className="mb-2.5 h-4 w-4 text-amber-600 dark:text-amber-300"
                  aria-hidden="true"
                />
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Key control
                </p>
                <p className="mt-1 text-[11px] leading-snug text-slate-600 dark:text-slate-400">
                  Create, rotate, and revoke agent keys
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Right Glassmorphism Sign-In Card with Specular Spotlight */}
        <section className="flex w-full items-center justify-center lg:w-[420px] lg:shrink-0">
          <div
            onPointerMove={handleCardPointerMove}
            onPointerLeave={() => setSpotlight((s) => ({ ...s, active: false }))}
            className="glass-card animate-modal-in relative w-full max-w-[416px] overflow-hidden rounded-3xl p-7 sm:p-9"
          >
            {/* Cursor-tracking soft specular light sheen */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 transition-opacity duration-300"
              style={{
                opacity: spotlight.active ? 1 : 0,
                background:
                  theme === 'dark'
                    ? `radial-gradient(280px circle at ${spotlight.x}% ${spotlight.y}%, rgba(248, 113, 113, 0.14), transparent 70%)`
                    : `radial-gradient(280px circle at ${spotlight.x}% ${spotlight.y}%, rgba(220, 38, 38, 0.10), transparent 70%)`,
              }}
            />

            {/* Specular light sweep across top rim */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] overflow-hidden"
            >
              <div className="animate-specular h-full w-1/2 bg-gradient-to-r from-transparent via-blue-400/75 to-transparent dark:via-white/60" />
            </div>

            <div className="relative mb-7 flex items-center gap-3 lg:hidden">
              <div className="relative flex h-10 w-10 items-center justify-center">
                <div
                  aria-hidden="true"
                  className="animate-orbit-spin absolute inset-0 rounded-full border border-dashed border-blue-500/60 dark:border-blue-400/55"
                >
                  <span className="absolute -top-0.5 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-teal-500 dark:bg-teal-300" />
                </div>
                <div className="glass-surface flex h-7 w-7 items-center justify-center rounded-full text-blue-600 dark:text-blue-300">
                  <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                </div>
              </div>
              <span className="font-display text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                Memory Atlas
              </span>
            </div>

            <div className="animate-fade-rise-1 relative">
              <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                Welcome back
              </h2>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                {pendingViewLabel
                  ? `Sign in to open ${pendingViewLabel}.`
                  : 'Sign in to open your private memory workspace.'}
              </p>
            </div>

            <form
              onSubmit={handleSubmit}
              className="animate-fade-rise-2 relative mt-7 space-y-4"
            >
              <div>
                <label
                  htmlFor="login-username"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Username
                </label>
                <div className="relative flex items-center">
                  <User
                    className="pointer-events-none absolute left-3.5 h-4 w-4 text-slate-500 dark:text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="login-username"
                    type="text"
                    autoComplete="username"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter username"
                    className="glass-input h-11 w-full rounded-xl pl-10 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Password
                </label>
                <div className="relative flex items-center">
                  <Lock
                    className="pointer-events-none absolute left-3.5 h-4 w-4 text-slate-500 dark:text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="glass-input h-11 w-full rounded-xl pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 dark:text-slate-100 dark:placeholder:text-slate-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-900/5 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="animate-fade-rise flex items-start gap-2 rounded-xl border border-red-500/35 border-l-4 border-l-red-700 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-900 backdrop-blur-md dark:border-red-400/35 dark:border-l-red-400 dark:bg-red-500/12 dark:text-red-100"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-700 dark:text-red-300" aria-hidden="true" />
                  <span><strong className="font-semibold">Error:</strong> {error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting || !username.trim() || !password}
                className="btn-primary-glow mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 focus-visible:ring-offset-[#FAF7F7] dark:focus-visible:ring-offset-[#100C0D]"
              >
                {isSubmitting ? 'Signing in…' : 'Sign in'}
                {!isSubmitting && (
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </form>
          </div>
        </section>
      </div>
      <OfflineIndicator />
    </div>
  );
}
