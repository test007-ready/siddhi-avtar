import { useCallback, useEffect, useState } from 'react';
import { System, type EnvironmentReport, type ModelProgress } from '../core/system';

interface Check {
  id: string;
  title: string;
  detail: string;
  pass: boolean;
  fix?: () => void;
  fixLabel?: string;
  fix2?: () => void;
  fix2Label?: string;
}

export function VerificationFlow({ onComplete }: { onComplete: () => void }) {
  const [report, setReport] = useState<EnvironmentReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<ModelProgress | null>(null);

  const runChecks = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      const r = await System.verifyEnvironment();
      setReport(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  }, []);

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
        void runChecks();
      }
    });
    return () => { void sub.then((s) => s.remove()); };
  }, [runChecks]);

  const downloadModel = async () => {
    setDownloading(true);
    setProgress({ percent: 0, bytes: 0, total: 0 });
    try {
      await System.downloadModel();
    } catch (e) {
      setDownloading(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const checks: Check[] = report ? [
    {
      id: 'accessibility', title: 'Accessibility service', detail: 'Rahu uses the native Android AccessibilityService (no root, no ADB, no Shizuku). Turn it on in Android Settings â†’ Accessibility â†’ Rahu.',
      pass: report.accessibilityEnabled, fix: () => void System.openAccessibilitySettings().then(runChecks).catch(() => runChecks()), fixLabel: 'Enable',
    },
    {
      id: 'model', title: 'Qwen 0.6 ready', detail: report.modelPresent
        ? `${(report.modelSizeBytes / 1e6).toFixed(0)} MB on device, fully offline.`
        : '~1.93 GB, downloaded once from Hugging Face. Use Wi-Fi for the first download.',
      pass: report.modelPresent, fix: () => void downloadModel(), fixLabel: 'Download',
    },
    {
      id: 'storage', title: 'Storage ready', detail: report.storageAvailableBytes != null
        ? `${((report.storageAvailableBytes) / 1e9).toFixed(1)} GB free â€” enough for the AI brain.`
        : 'Free at least 1.2 GB of storage for the AI model.',
      pass: report.storageSufficient !== false, fix: () => void runChecks(), fixLabel: 'Re-check',
    },
    {
      id: 'notifications', title: 'Notifications allowed', detail: 'The Conductor shows a silent persistent notification while on duty.',
      pass: report.notifications, fix: () => void System.requestNotificationPermission().then(runChecks), fixLabel: 'Allow',
    },
  ] : [];

  const allPass = checks.length > 0 && checks.every((c) => c.pass);

  return (
    <div className="relative z-10 mx-auto flex min-h-full w-full max-w-sm flex-col justify-center overflow-y-auto px-4 py-10">
      <div className="pop rahu-glass-panel max-h-[85dvh] overflow-y-auto overflow-x-hidden overscroll-contain rounded-3xl p-6">
        <div className="mb-1 text-lg font-semibold">Verify your device</div>
        <p className="mb-5 text-xs text-slate-400">
          Real checks, real results. Rahu only starts when every light is green.
        </p>

        {error && <div className="mb-4 rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-3 text-xs text-rose-300">{error}</div>}

        {!report && checking && (
          <div className="py-8 text-center text-sm text-slate-400">Running device checksâ€¦</div>
        )}

        <ol className="space-y-3">
          {checks.map((c) => (
            <li key={c.id} className="flex items-start gap-3">
              <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] ${
                c.pass ? 'border-cyan-400 bg-cyan-400/20 text-cyan-300' : 'border-slate-500 text-slate-400'
              }`}>
                {c.pass ? 'âœ“' : 'Â·'}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm text-slate-100">{c.title}</div>
                <div className="mt-0.5 text-xs text-slate-400">{c.detail}</div>
                {c.id === 'model' && downloading && (
                  <div className="mt-2">
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-700/50">
                      <div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400 transition-all" style={{ width: `${progress?.percent ?? 0}%` }} />
                    </div>
                    <div className="mt-1 text-[10px] text-slate-500">
                      {progress ? `${(progress.bytes / 1e6).toFixed(0)} / ${(progress.total / 1e6).toFixed(0)} MB Â· ${progress.percent.toFixed(0)}%` : 'Startingâ€¦'}
                    </div>
                  </div>
                )}
              </div>
              {!c.pass && c.fix && !downloading && (
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <button onClick={c.fix} className="rounded-full border border-cyan-400/40 px-3 py-1 text-[11px] text-cyan-300 hover:bg-cyan-400/10">
                    {c.fixLabel}
                  </button>
                  {c.fix2 && (
                    <button onClick={c.fix2} className="rounded-full border border-slate-500/40 px-3 py-1 text-[10px] text-slate-300 hover:bg-slate-500/10">
                      {c.fix2Label}
                    </button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ol>

        <div className="mt-6 flex gap-2">
          <button onClick={() => void runChecks()} disabled={checking} className="flex-1 rounded-xl border border-slate-500/40 px-4 py-2.5 text-sm text-slate-300 hover:bg-slate-500/10 disabled:opacity-40">
            {checking ? 'Checkingâ€¦' : 'Re-run checks'}
          </button>
          <button
            onClick={onComplete}
            disabled={!allPass}
            className="flex-1 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
          >
            Enter Rahu
          </button>
        </div>
      </div>
    </div>
  );
}
