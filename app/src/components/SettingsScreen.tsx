import { useCallback, useEffect, useState } from 'react';
import { System } from '../core/system';
import { Speech } from '../core/speech';
import { Contacts } from '../core/contacts';
import { persistStatus, snapshotAll, clearSnapshot } from '../core/persist';
import { LiquidButton } from './LiquidButton';
import type { ApprovalMode } from '../core/types';

export function SettingsScreen({
  mode,
  onModeChange,
  onClose,
}: {
  mode: ApprovalMode;
  onModeChange: (m: ApprovalMode) => void;
  onClose: () => void;
}) {
  const [report, setReport] = useState<any>(null);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<{ percent: number; bytes: number; total: number } | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      const r = await System.verifyEnvironment();
      setReport(r);
    } catch (e) {
      // Never fail silently â€” the user needs to know why checks are unavailable
      setDownloadError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const downloadModel = async () => {
    setDownloading(true);
    setDownloadError(null);
    setProgress({ percent: 0, bytes: 0, total: 0 });
    try {
      await System.downloadModel();
    } catch (e) {
      setDownloading(false);
      setDownloadError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    const sub = System.addListener('modelProgress', (p) => {
      setProgress(p);
      if (p.percent >= 100) {
        setDownloading(false);
        void refresh();
      }
    });
    return () => { void sub.then((s) => s.remove()); };
  }, [refresh]);

  const removeModel = async () => {
    try {
      await System.deleteModel();
      await refresh();
    } catch (e) {
      setDownloadError(e instanceof Error ? e.message : String(e));
    }
  };

  const [hotwordOn, setHotwordOn] = useState(false);
  useEffect(() => {
    System.alwaysOnMicEnabled().then(({ enabled }) => setHotwordOn(enabled)).catch(() => setHotwordOn(false));
  }, []);
  const toggleHotword = async () => {
    try {
      if (hotwordOn) {
        await System.stopAlwaysOnMic();
        setHotwordOn(false);
        return;
      }
      const res = await System.startAlwaysOnMic();
      if (res.started) {
        setHotwordOn(true);
        return;
      }
      // Permission was likely just asked â€” poll for a few seconds so the
      // service starts automatically once the user taps Allow.
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 500));
        try {
          const retry = await System.startAlwaysOnMic();
          if (retry.started) {
            setHotwordOn(true);
            return;
          }
        } catch (_) { /* keep polling */ }
      }
    } catch (_) { /* leave the toggle in sync with truth on failure */ }
  };

  const [converseOn, setConverseOn] = useState(() => localStorage.getItem('rahu.autoListen') !== 'false');
  const toggleConverse = () => {
    setConverseOn((v) => {
      const next = !v;
      localStorage.setItem('rahu.autoListen', String(next));
      return next;
    });
  };
  const [neuralOn, setNeuralOn] = useState(false);
  useEffect(() => {
    Speech.neuralVoiceEnabled().then(({ enabled }) => setNeuralOn(enabled)).catch(() => setNeuralOn(false));
  }, []);
  const toggleNeural = async () => {
    try {
      const res = await Speech.setNeuralVoice({ enabled: !neuralOn });
      setNeuralOn(res.enabled);
    } catch {
      setNeuralOn(false);
    }
  };

  const openAccessibility = async () => {
    setPairing(true);
    try {
      await System.openAccessibilitySettings();
      await refresh();
    } catch (_) {} finally {
      setPairing(false);
    }
  };

  const [snapState, setSnapState] = useState<{ hasSnapshot: boolean; snapshotBytes: number; hasRag: boolean } | null>(null);
  const [snapBusy, setSnapBusy] = useState(false);
  const [snapMsg, setSnapMsg] = useState<string | null>(null);
  useEffect(() => {
    persistStatus().then(setSnapState).catch(() => setSnapState(null));
  }, []);
  const runBackup = async () => {
    setSnapBusy(true);
    setSnapMsg(null);
    try {
      await snapshotAll();
      const s = await persistStatus();
      setSnapState(s);
      setSnapMsg(s.hasSnapshot ? `Backed up — ${(s.snapshotBytes / 1024).toFixed(0)} KB in Download/Rahu` : 'Backup failed');
    } catch (e) {
      setSnapMsg(`Backup failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSnapBusy(false);
    }
  };
  const wipeSnapshot = async () => {
    setSnapBusy(true);
    try {
      await clearSnapshot();
      setSnapState({ hasSnapshot: false, snapshotBytes: 0, hasRag: false });
      setSnapMsg('Download/Rahu snapshot deleted.');
    } finally {
      setSnapBusy(false);
    }
  };

  const MODES: { id: ApprovalMode; name: string; desc: string; color: string }[] = [
    { id: 'manual', name: 'Ask me first', desc: 'Every action waits for your OK', color: 'cyan' },
    { id: 'auto', name: 'Smart drafts', desc: 'Drafts alone, asks before sending', color: 'indigo' },
    { id: 'full', name: 'Full access', desc: 'No gates â€” safety blocklist still on', color: 'amber' },
  ];

  const [pairing, setPairing] = useState(false);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto p-4 bg-slate-950/90" onClick={onClose}>
      <div className="relative z-10 w-full max-w-sm" onClick={(e: React.MouseEvent) => e.stopPropagation()}>
        <div className="max-h-[88dvh] overflow-y-auto overflow-x-hidden overscroll-contain rounded-[2.5rem] bg-[#0f1117] p-6 md:p-8 shadow-[0_25px_50px_rgba(0,0,0,0.6)] border border-slate-800/80">
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-cyan-500 via-indigo-500 to-purple-500" />

          <div className="flex items-center justify-between mb-8">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-red-500 to-red-900 flex items-center justify-center text-lg shadow-lg shadow-red-900/30">
                ðŸ¤
              </div>
              <h2 className="text-xl font-bold text-slate-100 tracking-tight">Settings</h2>
            </div>
            <button
              onClick={onClose}
              className="w-8 h-8 rounded-lg bg-slate-800/60 text-slate-400 hover:bg-slate-600 hover:text-white transition-all flex items-center justify-center"
            >
              âœ•
            </button>
          </div>

          {/* Approval mode */}
          <div className="mb-8">
            <div className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-4">Approval mode</div>
            <div className="space-y-2">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  onClick={() => onModeChange(m.id)}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 rounded-xl border transition-all duration-300 ${
                    mode === m.id
                      ? `bg-${m.color}-500/10 border-${m.color}-500/30 text-${m.color}-300 shadow-[0_0_20px_rgba(239,68,68,0.15)]`
                      : 'border-slate-700/40 bg-slate-900/40 text-slate-300 hover:border-slate-600/60 hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="w-2 h-2 rounded-full
                      {mode === m.id ? `bg-${m.color}-400` : 'bg-slate-700'} shadow-sm" />
                    <div>
                      <div className="text-sm font-medium">{m.name}</div>
                      <div className="text-[10px] text-slate-400">{m.desc}</div>
                    </div>
                  </div>
                  <span className={`w-2 h-2 shrink-0 rounded-full ${mode === m.id ? `bg-${m.color}-400` : 'bg-transparent'}`} />
                </button>
              ))}
            </div>
          </div>

          {/* Accessibility service */}
          <div className="mb-8">
            <div className="flex items-center justify-between mb-4">
              <div className="text-xs font-semibold uppercase tracking-widest text-slate-500">Accessibility service</div>
              <button
                onClick={refresh}
                disabled={checking}
                className="text-[10px] text-cyan-400 hover:text-cyan-300 transition-colors"
              >
                {checking ? 'Checkingâ€¦' : 'Re-check'}
              </button>
            </div>
            <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 p-4">
              {report ? (
                <>
                  <div className="flex items-center justify-between text-xs text-slate-400 mb-4">
                    <span>Rahu accessibility</span>
                    <span className={`text-xs font-medium ${report.accessibilityEnabled ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {report.accessibilityEnabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                  {!report.accessibilityEnabled && (
                    <LiquidButton
                      variant="primary"
                      size="sm"
                      onClickHandler={openAccessibility}
                      disabled={checking || pairing}
                      fullWidth
                      loading={pairing}
                    >
                      Open Accessibility settings â†’ enable Rahu
                    </LiquidButton>
                  )}
                  {report.accessibilityEnabled && (
                    <div className="flex items-center gap-2 text-[10px] text-emerald-400">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      <span>System accessibility active</span>
                    </div>
                  )}
                </>
              ) : (
                <div className="text-[10px] text-slate-500 text-center">Checking statusâ€¦</div>
              )}
            </div>
          </div>

          {/* Voice assistant */}
          <div className="mb-8">
            <div className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-4">Voice assistant</div>
            <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 p-4 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">Assistant on the lock screen</div>
                  <div className="text-[10px] text-slate-500 leading-relaxed">Set Rahu as your Digital Assistant â€” hold the power button anywhere, even locked, then say â€œcheck notificationsâ€.</div>
                </div>
                <button
                  onClick={() => { void System.openAssistantSettings().catch(() => {}); }}
                  className="shrink-0 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-[10px] font-semibold text-cyan-300 hover:bg-cyan-500/20 transition-colors"
                >
                  Open assistant settings
                </button>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">Always-on â€œHey Rahuâ€</div>
                  <div className="text-[10px] text-slate-500 leading-relaxed">Mic stays on with a persistent notification. Say â€œhey rahuâ€ once and a live conversation opens over the lock screen â€” it only ends when <b>you</b> say â€œsleepâ€. Uses battery; on-device only. Experimental.</div>
                </div>
                <button
                  onClick={() => { void toggleHotword(); }}
                  className={`shrink-0 rounded-lg border px-3 py-2 text-[10px] font-semibold transition-colors ${
                    hotwordOn
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                      : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                  }`}
                >
                  {hotwordOn ? 'Stop listening' : 'Start listening'}
                </button>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">Neural voice <span className="ml-1 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[8px] font-bold uppercase text-emerald-400">default</span></div>
                  <div className="text-[10px] text-slate-500 leading-relaxed">Piper VITS — northern_english_male, bundled (the dark deep male). On by default; if the engine fails on this phone Rahu switches to the Android dark voice automatically and never retries the broken engine.</div>
                </div>
                <button
                  onClick={() => { void toggleNeural(); }}
                  className={`shrink-0 rounded-lg border px-3 py-2 text-[10px] font-semibold transition-colors ${
                    neuralOn
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                      : 'border-slate-600/60 bg-slate-800/40 text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  {neuralOn ? 'On' : 'Off'}
                </button>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">Conversational mode</div>
                  <div className="text-[10px] text-slate-500 leading-relaxed">After Rahu answers, the mic re-opens automatically â€” keep talking like a phone call. Say nothing to drop back to idle, or tap the mic to stop.</div>
                </div>
                <button
                  onClick={toggleConverse}
                  className={`shrink-0 rounded-lg border px-3 py-2 text-[10px] font-semibold transition-colors ${
                    converseOn
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                      : 'border-slate-600/60 bg-slate-800/40 text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  {converseOn ? 'On' : 'Off'}
                </button>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">Contacts access</div>
                  <div className="text-[10px] text-slate-500 leading-relaxed">Lets Rahu find people by name to message them. Everything stays on your phone.</div>
                </div>
                <button
                  onClick={() => { void Contacts.requestContactsPermission().catch(() => {}); }}
                  className="shrink-0 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-2 text-[10px] font-semibold text-indigo-300 hover:bg-indigo-500/20 transition-colors"
                >
                  Allow contacts
                </button>
              </div>
            </div>
          </div>

          {/* Memory backup — survives uninstall */}
          <div className="mb-8">
            <div className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-4">Memory backup</div>
            <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 p-4">
              <p className="text-[10px] text-slate-500 leading-relaxed mb-3">
                Rahu mirrors everything — conversations, memory, settings — into <span className="text-slate-300">Download/Rahu/</span> on this phone (no cloud, no permission). After a reinstall, open Rahu once and your life is back.
              </p>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">Backup status</div>
                  <div className="text-[10px] text-slate-500 leading-relaxed">
                    {snapState
                      ? snapState.hasSnapshot
                        ? `Snapshot present · ${(snapState.snapshotBytes / 1024).toFixed(0)} KB · RAG ${snapState.hasRag ? 'backed up' : 'pending'}`
                        : 'No snapshot yet — tap Back up now'
                      : 'Checking…'}
                  </div>
                </div>
                <button
                  onClick={() => { void runBackup(); }}
                  disabled={snapBusy}
                  className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors disabled:opacity-50"
                >
                  {snapBusy ? 'Working…' : 'Back up now'}
                </button>
              </div>
              {snapMsg && <div className="mt-2 text-[10px] text-cyan-300">{snapMsg}</div>}
              <div className="mt-3 flex items-center justify-between gap-3 border-t border-slate-800 pt-3">
                <div className="min-w-0 text-[10px] text-slate-500 leading-relaxed">Forgetting everything on purpose?</div>
                <button
                  onClick={() => { void wipeSnapshot(); }}
                  className="shrink-0 rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/15 transition-colors"
                >
                  Erase backup
                </button>
              </div>
            </div>
          </div>

          {/* Keep Rahu alive in background */}
          <div className="mb-8">
            <div className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-4">Background — always on</div>
            <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 p-4 space-y-4">
              <p className="text-[10px] text-slate-500 leading-relaxed">
                Oppo/ColorOS kills background apps by default. These two one-tap steps keep Rahu's ears (Hey Rahu),
                eyes (background watcher rules) and hands alive with the screen off.
              </p>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">Ignore battery optimizations</div>
                  <div className="text-[10px] text-slate-500 leading-relaxed">Lets Rahu run in the background indefinitely.</div>
                </div>
                <button
                  onClick={() => { void System.requestBackgroundExemption().catch(() => {}); }}
                  className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors"
                >
                  Allow always
                </button>
              </div>
              <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-200">Auto-launch on Oppo/ColorOS</div>
                  <div className="text-[10px] text-slate-500 leading-relaxed">Opens the system screen — find <b>Rahu</b> and turn it on, plus "Allow background activity" / no restrictions.</div>
                </div>
                <button
                  onClick={() => { void System.openAutoStartSettings().catch(() => {}); }}
                  className="shrink-0 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-[10px] font-semibold text-cyan-300 hover:bg-cyan-500/20 transition-colors"
                >
                  Open auto-launch
                </button>
              </div>
              <div className="border-t border-slate-800 pt-3 text-[10px] text-slate-500 leading-relaxed">
                Continuous watcher: <span className="text-slate-300">"watch whatsapp messages from Jerry"</span> — Rahu reads them aloud the moment they arrive, even when the app is closed. Say <span className="text-slate-300">"list my watch rules"</span> to see them, <span className="text-slate-300">"stop watching everything"</span> to clear.
              </div>
            </div>
          </div>

          {/* Model status */}
          <div className="mb-8">
            <div className="flex items-center justify-between mb-4">
              <div className="text-xs font-semibold uppercase tracking-widest text-slate-500">AI brain (model)</div>
              <button
                onClick={refresh}
                disabled={checking}
                className="text-[10px] text-cyan-400 hover:text-cyan-300 transition-colors"
              >
                {checking ? 'Checkingâ€¦' : 'Re-check'}
              </button>
            </div>
            <div className="rounded-xl border border-slate-700/50 bg-slate-900/40 p-4">
              <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                <span>Status</span>
                <span className={`text-xs font-medium ${report?.modelPresent ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {report?.modelPresent ? 'Ready on device' : 'Not downloaded'}
                </span>
              </div>
              {report && (
                <div className="text-[10px] text-slate-500 mb-3">
                  {`${(report.modelSizeBytes / 1e6).toFixed(0)} MB Â· stored on device, works offline`}
                </div>
              )}
              {downloading && progress && (
                <div className="space-y-2">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-700/50">
                    <div className="h-full rounded-full bg-gradient-to-r from-red-500 to-cyan-400 transition-all" style={{ width: `${Math.min(progress.percent, 100)}%` }} />
                  </div>
                  <div className="text-[10px] text-slate-400 text-center">
                    {`${(progress.bytes / 1e6).toFixed(0)} / ${(progress.total / 1e6).toFixed(0)} MB Â· ${progress.percent.toFixed(0)}%`}
                  </div>
                </div>
              )}
              {downloadError && (
                <div className="mb-2 rounded-xl border border-rose-400/30 bg-rose-400/10 px-4 py-2 text-[10px] text-rose-300">{downloadError}</div>
              )}
              {!downloading && !report?.modelPresent && (
                <LiquidButton
                  variant="primary"
                  size="sm"
                  onClickHandler={downloadModel}
                  disabled={downloading}
                  fullWidth
                  loading={downloading}
                >
                  Download AI brain (~397 MB Â· Wi-Fi)
                </LiquidButton>
              )}
              {report?.modelPresent && (
                <>
                  <LiquidButton
                    variant="ghost"
                    size="sm"
                    disabled
                    fullWidth
                  >
                    Model ready on device
                  </LiquidButton>
                  <button
                    onClick={removeModel}
                    className="mt-2 w-full text-center text-[10px] text-slate-600 hover:text-rose-400 transition-colors"
                  >
                    Remove model & download again
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Offline-first notice */}
          <div className="mb-8 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
            <div className="flex items-start gap-2">
              <span className="mt-0.5 text-emerald-400">ðŸ“±</span>
              <div className="flex-1">
                <div className="text-xs font-medium text-emerald-200 mb-1">Works offline after setup</div>
                <div className="text-[10px] text-emerald-100/80 leading-relaxed">
                  The model, screen reading, and all actions run on your phone. No cloud calls. No data leaves your device.
                </div>
              </div>
            </div>
          </div>

          {/* App info */}
          <div className="pt-6 border-t border-slate-700/30">
            <div className="flex justify-between text-[10px] text-slate-500">
              <span>Rahu v1.3 Â· in.kalki.rahu</span>
              <span>Android 11+ Â· arm64-v8a</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-1">by Kalki Intelligence, Indore</div>
          </div>
        </div>
      </div>
    </div>
  );
}


