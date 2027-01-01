import { ArrowRight, Download, Loader2, ShieldCheck } from 'lucide-react';
import { formatBytes } from '../lib/dspMath';
import type { ProgressPayload, UpdateInfo } from '../types';

interface UpdateGateModalProps {
  update: UpdateInfo;
  installing: boolean;
  progress: ProgressPayload | null;
  error: string | null;
  onAccept: () => void;
  onSkip: () => void;
}

/**
 * Fullscreen pre-entry OTA update gate.
 * Shown immediately on launch when a CI-verified newer release is available,
 * giving the engineer a crisp Update Now / Not Now choice before entering the studio.
 */
export function UpdateGateModal({
  update,
  installing,
  progress,
  error,
  onAccept,
  onSkip,
}: UpdateGateModalProps) {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-vault-bg p-6">
      <div className="w-full max-w-xl rounded-xl border border-vault-border-strong bg-vault-surface p-8 shadow-2xl">
        {/* Top brand + CI badge */}
        <div className="flex items-center justify-between gap-4 mb-6">
          <div className="flex items-center gap-2.5">
            <div className="h-7 w-7 rounded border border-vault-border-strong bg-vault-bg flex items-center justify-center">
              <svg viewBox="0 0 24 24" className="h-4 w-4 text-vault-text" fill="none" stroke="currentColor" strokeWidth="1.75">
                <path d="M2 12h3l2.2-6 3 12 2.6-9 2.2 6 1.8-3H22" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <span className="font-mono text-[10px] uppercase tracking-[0.22em] text-vault-dim">
              Vault IR Companion · Update
            </span>
          </div>

          <span className="flex items-center gap-1.5 rounded-full border border-emerald-900/70 bg-emerald-950/40 px-2.5 py-0.5 font-mono text-[10px] text-emerald-300">
            <ShieldCheck className="h-3 w-3" />
            {update.ci_verified ? 'VERIFIED RELEASE' : 'UPDATE AVAILABLE'}
          </span>
        </div>

        {/* Version transition headline */}
        <h1 className="font-serif text-4xl leading-tight text-vault-text">
          A new version is ready
        </h1>

        <div className="mt-3 flex items-center gap-3 font-mono text-sm">
          <span className="text-vault-dim tabular-nums">v{update.current_version}</span>
          <ArrowRight className="h-4 w-4 text-vault-dim" />
          <span className="text-vault-text font-semibold tabular-nums">v{update.latest_version}</span>
          {typeof update.size_bytes === 'number' && update.size_bytes > 0 && (
            <span className="ml-auto text-[11px] text-vault-dim tabular-nums">
              {formatBytes(update.size_bytes)} · {update.platform_key}
            </span>
          )}
        </div>

        {/* Release notes */}
        <div className="mt-5 max-h-52 overflow-y-auto rounded-lg border border-vault-border bg-vault-bg p-4">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-vault-dim mb-2">
            What&apos;s New
          </p>
          <p className="whitespace-pre-wrap text-xs leading-relaxed text-vault-muted">
            {update.notes.trim() || 'Performance improvements, bug fixes, and verified Windows & macOS builds.'}
          </p>
        </div>

        {/* Checksum badge */}
        {update.sha256 && (
          <p className="mt-3 font-mono text-[10px] text-vault-dim truncate">
            SHA-256: {update.sha256}
          </p>
        )}

        {/* Error banner */}
        {error && (
          <div className="mt-4 rounded border border-red-900 bg-red-950/70 px-3 py-2 text-xs text-red-200">
            {error}
          </div>
        )}

        {/* Download progress */}
        {installing && (
          <div className="mt-5">
            <div className="flex items-center justify-between font-mono text-[11px] mb-1.5">
              <span className="text-vault-muted">{progress?.stage ?? 'Preparing download...'}</span>
              <span className="text-vault-text tabular-nums">{Math.round(progress?.percent ?? 0)}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-vault-bg overflow-hidden">
              <div
                className="h-full bg-vault-text transition-all duration-200"
                style={{ width: `${Math.max(6, progress?.percent ?? 6)}%` }}
              />
            </div>
          </div>
        )}

        {/* Do / Don't actions */}
        <div className="mt-7 flex items-center justify-end gap-3">
          <button
            onClick={onSkip}
            disabled={installing}
            className="rounded border border-vault-border-strong bg-vault-bg px-5 py-2.5 text-xs font-medium text-vault-muted hover:text-vault-text hover:border-vault-text/50 disabled:opacity-35 transition-colors"
          >
            Not Now
          </button>

          <button
            onClick={onAccept}
            disabled={installing}
            className="flex items-center gap-2 rounded bg-vault-text px-5 py-2.5 text-xs font-semibold text-vault-bg hover:bg-white disabled:opacity-40 transition-colors"
          >
            {installing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Installing...
              </>
            ) : (
              <>
                <Download className="h-3.5 w-3.5" />
                Update Now
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
