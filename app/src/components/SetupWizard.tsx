import { useCallback, useEffect, useState } from 'react';
import { System, type EnvironmentReport, type ModelProgress } from '../core/system';
import { LiquidButton } from './LiquidButton';

type SetupStep =
  | 'welcome'
  | 'enable-accessibility'
  | 'download-model'
  | 'ready';

const STEP_LABELS: Record<SetupStep, string> = {
  welcome: 'Welcome',
  'enable-accessibility': 'Accessibility',
  'download-model': 'AI Brain',
  ready: 'Ready',
};

const STEP_ICONS: Record<SetupStep, string> = {
  welcome: 'ðŸ¤',
  'enable-accessibility': 'â™¿',
  'download-model': 'ðŸ§ ',
  ready: 'âœ¨',
};

const STEP_TITLES: Record<SetupStep, string> = {
  welcome: 'Welcome to Rahu',
  'enable-accessibility': 'Enable Accessibility Service',
  'download-model': 'Downloading AI Brain',
  ready: 'All set!',
};

const STEP_SUBS: Record<SetupStep, string> = {
  welcome: 'Your personal phone assistant. Private, local, and always asks before acting.',
  'enable-accessibility': 'Rahu uses Android AccessibilityService to read your screen and act â€” no root, no ADB, no extra apps.',
  'download-model': 'Your AI brain (Qwen3 0.6B abliterated, ~397 MB) downloads once and stays on your phone. Use Wi-Fi.',
  ready: 'Rahu is ready to help â€” everything runs on your phone.',
};

const STEP_TIMES: Record<SetupStep, string> = {
  welcome: '',
  'enable-accessibility': '~30 seconds',
  'download-model': '~3-5 minutes on Wi-Fi',
  ready: '',
};

export function SetupWizard({ onComplete }: { onComplete: () => void }) {
  const [step, setStep] = useState<SetupStep>('welcome');
  const [report, setReport] = useState<EnvironmentReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<ModelProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stepIndex: Record<SetupStep, number> = {
    welcome: 0,
    'enable-accessibility': 1,
    'download-model': 2,
    ready: 3,
  };

  const currentIdx = stepIndex[step];
  const total = 4;

  const runChecks = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      const r = await System.verifyEnvironment();
      setReport(r);
      // Auto-advance if accessibility is enabled
      if (step === 'enable-accessibility' && r.accessibilityEnabled) {
        setStep('download-model');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  }, [step]);

  useEffect(() => {
    void runChecks();
  }, [runChecks]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void runChecks();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [runChecks]);

  useEffect(() => {
    const sub = System.addListener('modelProgress', (p) => {
      setProgress(p);
      if (p.percent >= 100) {
        setDownloading(false);
        setStep('ready');
        void runChecks();
      }
    });
    return () => { void sub.then((s) => s.remove()); };
  }, [runChecks]);

  // Auto-poll accessibility status when on this step
  useEffect(() => {
    if (step !== 'enable-accessibility') return;
    const interval = setInterval(() => {
      void runChecks();
    }, 3000);
    return () => clearInterval(interval);
  }, [step, runChecks]);

  // Auto-advance when conditions are met
  useEffect(() => {
    if (!report) return;
    if (step === 'enable-accessibility' && report.accessibilityEnabled) {
      setStep('download-model');
    }
    if (step === 'download-model' && report.modelPresent) {
      setStep('ready');
    }
  }, [report, step, downloading]);

  const downloadModel = async () => {
    setDownloading(true);
    setProgress({ percent: 0, bytes: 0, total: 0 });
    setError(null);
    try {
      await System.downloadModel();
    } catch (e) {
      setDownloading(false);
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    // The plugin only resolves after the file is on disk and passes validation â€”
    // re-check and advance instead of waiting for the 100% progress event.
    setDownloading(false);
    await runChecks();
  };

  const goNext = async () => {
    setError(null);
    switch (step) {
      case 'welcome':
        setStep('enable-accessibility');
        break;
      case 'enable-accessibility':
        setChecking(true);
        await System.openAccessibilitySettings().catch(() => {});
        // Start polling after opening settings
        setTimeout(() => {
          setChecking(false);
          void runChecks();
        }, 1500);
        break;
      case 'download-model':
        await downloadModel();
        break;
      case 'ready':
        setTimeout(onComplete, 600);
        break;
    }
  };

  const showSkip = step !== 'welcome' && step !== 'ready';

  return (
    <div className="relative z-10 mx-auto flex min-h-full w-full flex-col items-center justify-center overflow-y-auto px-4">
      {/* Bubbly background */}
      <div className="absolute inset-0 -z-10">
        <div className="absolute top-[-10%] left-[-10%] w-[60vmax] h-[60vmax] bg-red-500/10 rounded-full blur-[100px]" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[50vmax] h-[50vmax] bg-cyan-500/10 rounded-full blur-[100px]" />
      </div>

      {/* Error banner */}
      {error && (
        <div className="w-full max-w-sm mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-5 py-3 text-sm break-words text-rose-200">
          {error}
        </div>
      )}

      <div className="rahu-glass-panel max-h-[88dvh] w-full max-w-sm overflow-y-auto overflow-x-hidden overscroll-contain rounded-[2.5rem] p-6 shadow-[0_25px_50px_rgba(0,0,0,0.5)] border border-white/10 sm:p-8">
        {/* Step header */}
        <div className="flex items-center justify-center mb-8">
          <div className={`w-20 h-20 rounded-full flex items-center justify-center text-3xl flex-col items-center gap-1 ${
            step === 'ready'
              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shadow-[0_0_40px_rgba(16,185,129,0.2)]'
              : 'bg-red-500/20 text-red-400 border border-red-500/30 shadow-[0_0_40px_rgba(239,68,68,0.2)]'
          }`}>
            <span>{STEP_ICONS[step]}</span>
            <span className="text-[10px] uppercase tracking-widest text-slate-500 font-medium">{STEP_LABELS[step]}</span>
          </div>
        </div>

        {/* Stepper */}
        <div className="flex items-center justify-between px-2 mb-8">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex flex-col items-center gap-1">
              <div className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold transition-all ${
                i < currentIdx ? 'bg-cyan-500 text-white' : i === currentIdx ? 'bg-red-500 text-white scale-110' : 'bg-slate-800 text-slate-500'
              }`}>
                {i + 1}
              </div>
              <span className="text-[10px] uppercase tracking-wider text-slate-500">{i === currentIdx ? STEP_LABELS[step as SetupStep] : ''}</span>
            </div>
          ))}
        </div>

        <h2 className="text-xl font-bold text-slate-100 text-center tracking-tight mb-3">{STEP_TITLES[step]}</h2>
        <p className="text-sm text-slate-400 text-center leading-relaxed mb-2">{STEP_SUBS[step]}</p>
        {STEP_TIMES[step] && (
          <p className="text-[10px] text-slate-500 text-center mb-8">{STEP_TIMES[step]}</p>
        )}

        {/* Welcome step */}
        {step === 'welcome' && (
          <div className="mt-4 space-y-4 text-center">
            <div className="flex items-center justify-center gap-2 text-xs text-slate-500 uppercase tracking-wider font-medium">
              <span className="w-2 h-2 rounded-full bg-red-400 animate-pulse" />
              <span>Tap to begin setup</span>
            </div>
            <LiquidButton
              variant="primary"
              size="lg"
              onClickHandler={goNext}
              fullWidth
            >
              Set up Rahu
            </LiquidButton>
            <p className="mt-2 text-[10px] text-slate-500 leading-relaxed">
              Setup happens once. After this, Rahu opens directly to chat.
            </p>
          </div>
        )}

        {/* Enable Accessibility */}
        {step === 'enable-accessibility' && (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 p-5">
              <p className="text-xs text-slate-400 text-center leading-relaxed">
                Rahu uses Android's built-in AccessibilityService to read your screen and act on your behalf.
                <span className="text-slate-200 font-medium">No root, no ADB, no Shizuku, no extra helper apps needed.</span>
              </p>
              <div className="mt-4 p-3 rounded-lg bg-slate-800/30 border border-slate-700/40">
                <div className="flex items-center gap-2 mb-2">
                  <span className="w-2 h-2 rounded-full bg-cyan-400" />
                  <span className="text-[10px] text-cyan-300">Step 1: Open Accessibility settings below</span>
                </div>
                <div className="flex items-center gap-2 mt-2">
                  <span className="w-2 h-2 rounded-full bg-amber-400" />
                  <span className="text-[10px] text-amber-300">Step 2: Find &ldquo;Rahu&rdquo; and toggle it ON</span>
                </div>
                <div className="flex items-center gap-2 mt-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span className="text-[10px] text-emerald-300">Step 3: Return here â€” Rahu will detect it automatically</span>
                </div>
              </div>
            </div>
            <div className="flex flex-col gap-3">
              <LiquidButton
                variant="primary"
                size="lg"
                onClickHandler={goNext}
                disabled={checking}
                fullWidth
                loading={checking}
              >
                {checking ? 'Opening Settingsâ€¦' : 'Open Accessibility Settings'}
              </LiquidButton>
              <LiquidButton
                variant="secondary"
                size="lg"
                onClickHandler={async () => {
                  setChecking(true);
                  await runChecks();
                  setChecking(false);
                }}
                disabled={checking || report?.accessibilityEnabled}
                fullWidth
                loading={checking}
              >
                {report?.accessibilityEnabled
                  ? <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-emerald-400 animate-pulse" />Enabled â€” Continue</span>
                  : <span>I've Enabled It â€” Check Status</span>}
              </LiquidButton>
              {report?.accessibilityEnabled && (
                <div className="mt-3 flex items-center gap-2 text-[10px] text-emerald-400">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span>Accessibility service is active! Tap Continue.</span>
                </div>
              )}
              {!report?.accessibilityEnabled && !checking && (
                <div className="mt-3 flex items-center gap-2 text-[10px] text-slate-500">
                  <span className="w-2 h-2 rounded-full bg-slate-700" />
                  <span>Waiting for you to enable Rahu in Accessibility settings...</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Download Model */}
        {step === 'download-model' && (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 p-5">
              <p className="text-xs text-slate-400 text-center leading-relaxed">
                This happens once. Qwen 0.6 stays on the phone and works completely offline.
              </p>
            </div>
            {downloading && progress && (
              <div className="space-y-3">
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-700/50">
                  <div className="h-full rounded-full bg-gradient-to-r from-red-500 to-cyan-400 transition-all duration-300" style={{ width: `${progress.percent}%` }} />
                </div>
                <div className="text-[10px] text-slate-400 text-center">
                  {`${(progress.bytes / 1e6).toFixed(0)} / ${(progress.total / 1e6).toFixed(0)} MB Â· ${progress.percent.toFixed(0)}%`}
                </div>
                <div className="text-[10px] text-slate-500 text-center">
                  Keep Rahu open â€” do not close the app during download
                </div>
              </div>
            )}
            {!downloading && (
              <LiquidButton
                variant="primary"
                size="lg"
                onClickHandler={goNext}
                disabled={checking}
                fullWidth
                loading={checking}
              >
                Download AI Brain (~1.93 GB Â· Wi-Fi)
              </LiquidButton>
            )}
          </div>
        )}

        {/* Ready */}
        {step === 'ready' && (
          <div className="mt-4 text-center space-y-4">
            <div className="flex items-center justify-center gap-2 text-emerald-400 font-bold text-sm">
              âœ… Everything is ready
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Rahu is ready to help. Everything runs on your phone â€” nothing leaves your device.
            </p>
            <LiquidButton
              variant="primary"
              size="lg"
              onClickHandler={goNext}
              fullWidth
            >
              Start using Rahu
            </LiquidButton>
          </div>
        )}

        {/* Skip */}
        {showSkip && (
          <button
            onClick={() => {
              const nextIdx = Math.min(currentIdx + 1, total - 1);
              const nextStep = Object.keys(stepIndex).find((k) => stepIndex[k as SetupStep] === nextIdx) as SetupStep;
              setStep(nextStep);
            }}
            className="mt-6 text-[10px] text-slate-500 hover:text-slate-300 uppercase tracking-widest font-medium transition-colors"
          >
            Skip setup
          </button>
        )}
      </div>
    </div>
  );
}


