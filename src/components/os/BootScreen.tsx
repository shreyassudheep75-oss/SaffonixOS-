import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Eye, EyeOff, Lock, RotateCw, ShieldCheck } from 'lucide-react';
import { WALLPAPER_URL } from '../../data/apps';
import { verifyPassword } from '../../lib/security';
import { PasswordConfig } from '../../types/os';

interface BootScreenProps {
  pauseAfterBoot: boolean;
  passwordConfig: PasswordConfig;
  initialMode?: 'boot' | 'lock';
  onComplete: () => void;
}

const BOOT_STEPS = [
  { at: 0, label: 'Calibrating display viewport' },
  { at: 28, label: 'Securing local session' },
  { at: 62, label: 'Restoring window workspace' },
  { at: 90, label: 'Workspace ready' },
];

export function BootScreen({
  pauseAfterBoot,
  passwordConfig,
  initialMode = 'boot',
  onComplete,
}: BootScreenProps) {
  const needsUnlock = Boolean(
    passwordConfig.enabled &&
      passwordConfig.hash &&
      passwordConfig.salt &&
      (passwordConfig.requireOnBoot || initialMode === 'lock')
  );

  const [progress, setProgress] = useState(initialMode === 'lock' ? 100 : 0);
  const [phase, setPhase] = useState<'booting' | 'unlock' | 'welcome'>(
    initialMode === 'lock' && needsUnlock ? 'unlock' : 'booting'
  );
  const [wallpaperFailed, setWallpaperFailed] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  const passwordInputRef = useRef<HTMLInputElement>(null);

  // Unlock form state
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  // If passwordConfig hydrates asynchronously while BootScreen is showing, lock immediately
  useEffect(() => {
    if (initialMode === 'lock' && needsUnlock && phase !== 'unlock') {
      setProgress(100);
      setPhase('unlock');
    }
  }, [initialMode, needsUnlock, phase]);

  useEffect(() => {
    const clockId = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(clockId);
  }, []);

  useEffect(() => {
    if (phase === 'unlock') {
      const id = window.setTimeout(() => {
        passwordInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(id);
    }
  }, [phase]);

  useEffect(() => {
    if (phase !== 'booting') return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      setProgress(100);
      if (needsUnlock) {
        setPhase('unlock');
      } else if (pauseAfterBoot) {
        setPhase('welcome');
      } else {
        onCompleteRef.current();
      }
      return;
    }

    const startTime = performance.now();
    const durationMs = 1350;
    let rafId = 0;
    let finishTimer = 0;

    const tick = (nowTime: number) => {
      const elapsed = nowTime - startTime;
      const pct = Math.min(100, Math.round((elapsed / durationMs) * 100));
      setProgress(pct);

      if (elapsed < durationMs) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setProgress(100);
        finishTimer = window.setTimeout(() => {
          if (needsUnlock) {
            setPhase('unlock');
          } else if (pauseAfterBoot) {
            setPhase('welcome');
          } else {
            onCompleteRef.current();
          }
        }, 120);
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (finishTimer) window.clearTimeout(finishTimer);
    };
  }, [phase, pauseAfterBoot, needsUnlock]);

  const handleUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput) {
      setUnlockError('Enter your password to unlock.');
      return;
    }
    setVerifying(true);
    setUnlockError(null);
    try {
      const ok = await verifyPassword(
        passwordInput,
        passwordConfig.salt,
        passwordConfig.hash
      );
      if (ok) {
        setPasswordInput('');
        onCompleteRef.current();
      } else {
        setUnlockError('Incorrect password. Please try again.');
      }
    } finally {
      setVerifying(false);
    }
  };

  const currentStep =
    [...BOOT_STEPS].reverse().find((s) => progress >= s.at)?.label ?? BOOT_STEPS[0].label;

  const formattedDate = now.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  const formattedTime = now.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });

  return (
    <div className="fixed inset-0 z-[90] bg-zinc-950 text-zinc-100 flex justify-center p-4 sm:p-6 overflow-y-auto select-none">
      {/* Subtle Architectural Backdrop */}
      {!wallpaperFailed && (
        <img
          src={WALLPAPER_URL}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setWallpaperFailed(true)}
          className="fixed inset-0 w-full h-full object-cover opacity-20 pointer-events-none"
        />
      )}
      <div className="fixed inset-0 bg-gradient-to-br from-zinc-950/92 via-zinc-950/85 to-zinc-950/95 pointer-events-none" />

      {/* Adaptive Boxy Bootup & Lock Console */}
      <div className="relative z-10 my-auto w-full max-w-2xl flex flex-col md:grid md:grid-cols-2 border border-zinc-800 bg-zinc-900/95 rounded-[2px] shadow-2xl overflow-hidden">
        {/* Brand & Emblem Panel */}
        <div className="p-6 sm:p-8 border-b md:border-b-0 md:border-r border-zinc-800 flex flex-col justify-between gap-6 bg-zinc-950/75">
          <div className="flex items-center md:items-start md:flex-col gap-4">
            <div className="relative w-12 h-12 bg-amber-500 flex items-center justify-center rounded-[2px] shrink-0 shadow-[0_0_24px_rgba(245,158,11,0.28)]">
              <div className="w-5 h-5 border-2 border-zinc-950 grid grid-cols-2 gap-0.5 p-0.5">
                <span className="bg-zinc-950 block" />
                <span className="bg-zinc-950/40 block" />
                <span className="bg-zinc-950/40 block" />
                <span className="bg-zinc-950 block" />
              </div>
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                Saffonixos
              </h1>
              <p className="text-xs text-zinc-400 mt-0.5">
                Adaptive Multi-Device Workspace
              </p>
              {needsUnlock && (
                <div className="mt-2.5 inline-flex items-center gap-1.5 px-2 py-0.5 border border-amber-500/40 bg-amber-500/10 text-amber-400 text-[11px] font-medium rounded-[2px]">
                  <ShieldCheck size={11} />
                  <span>Password Lock Armed</span>
                </div>
              )}
            </div>
          </div>

          <div className="pt-3 border-t border-zinc-800 flex items-center justify-between text-xs font-mono tabular-nums text-zinc-400">
            <span>{formattedDate}</span>
            <span>{formattedTime}</span>
          </div>
        </div>

        {/* Dynamic Startup / Password Unlock / Welcome Panel */}
        <div className="p-6 sm:p-8 flex flex-col justify-between gap-5">
          {phase === 'booting' && (
            <>
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-zinc-200">Starting Saffonixos</div>
                <p className="text-xs text-zinc-400 min-h-[1.25rem]">{currentStep}</p>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                  <span className="text-zinc-400">System Load</span>
                  <span className="text-amber-400 font-semibold">{progress}%</span>
                </div>
                <div className="h-2.5 w-full bg-zinc-950 border border-zinc-800 rounded-[2px] overflow-hidden p-0.5">
                  <div
                    className="h-full w-full bg-amber-500 origin-left gpu-120"
                    style={{ transform: `scaleX(${progress / 100})` }}
                  />
                </div>
                <div className="grid grid-cols-4 gap-1 pt-1">
                  {BOOT_STEPS.map((step) => (
                    <div
                      key={step.at}
                      className={`h-1 rounded-[1px] transition-colors ${
                        progress >= step.at ? 'bg-amber-500/80' : 'bg-zinc-800'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end pt-1">
                <button
                  type="button"
                  onClick={() => {
                    if (needsUnlock) {
                      setProgress(100);
                      setPhase('unlock');
                    } else {
                      onCompleteRef.current();
                    }
                  }}
                  className="h-9 px-3.5 text-xs font-medium border border-zinc-700 hover:border-amber-500 text-zinc-300 hover:text-white rounded-[2px] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {needsUnlock ? 'Unlock Now' : 'Skip'}
                  <ArrowRight size={12} />
                </button>
              </div>
            </>
          )}

          {phase === 'unlock' && (
            <form onSubmit={handleUnlockSubmit} className="space-y-4 select-text">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                  <Lock size={13} />
                  <span>Password Protected</span>
                </div>
                <h2 className="text-base font-bold tracking-tight text-white">
                  Unlock Workspace
                </h2>
              </div>

              <div className="space-y-2">
                <div className="flex items-center h-10 border border-zinc-700 focus-within:border-amber-500 bg-zinc-950 rounded-[2px] px-2.5">
                  <input
                    ref={passwordInputRef}
                    type={showPassword ? 'text' : 'password'}
                    value={passwordInput}
                    onChange={(e) => {
                      setPasswordInput(e.target.value);
                      if (unlockError) setUnlockError(null);
                    }}
                    enterKeyHint="go"
                    autoComplete="current-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    autoFocus
                    placeholder="Enter device password..."
                    className="flex-1 text-sm bg-transparent text-white focus:outline-none min-w-0 select-text"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="p-1.5 text-zinc-400 hover:text-white cursor-pointer"
                  >
                    {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>

                {passwordConfig.hint && (
                  <div className="text-[11px] text-zinc-400">
                    Hint: <span className="text-zinc-300">{passwordConfig.hint}</span>
                  </div>
                )}

                {unlockError && (
                  <div className="p-2 text-xs border border-red-500/40 bg-red-500/10 text-red-400 rounded-[2px]">
                    {unlockError}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setProgress(0);
                    setPhase('booting');
                  }}
                  className="h-10 px-3 text-xs font-medium border border-zinc-700 hover:border-zinc-500 text-zinc-300 rounded-[2px] flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                >
                  <RotateCw size={12} />
                  Boot
                </button>
                <button
                  type="submit"
                  disabled={verifying}
                  className="flex-1 h-10 px-4 bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-zinc-950 text-xs font-semibold rounded-[2px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {verifying ? 'Verifying...' : 'Unlock'}
                  <ArrowRight size={13} />
                </button>
              </div>
            </form>
          )}

          {phase === 'welcome' && (
            <>
              <div className="space-y-2">
                <div className="text-xs font-semibold text-amber-400">Workspace Ready</div>
                <h2 className="text-base font-bold tracking-tight text-white">
                  Resume Session
                </h2>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Private Browser, Files, Camera, Google Workspace, YouTube, Games, Calendar, Calculator, and Settings are ready.
                </p>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setProgress(0);
                    setPhase('booting');
                  }}
                  className="h-10 px-3 text-xs font-medium border border-zinc-700 hover:border-zinc-500 text-zinc-300 rounded-[2px] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RotateCw size={12} />
                  Replay
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (needsUnlock) {
                      setPhase('unlock');
                      return;
                    }
                    onCompleteRef.current();
                  }}
                  className="flex-1 h-10 px-4 bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold rounded-[2px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Enter Workspace
                  <ArrowRight size={13} />
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
