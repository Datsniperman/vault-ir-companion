import { Settings2, ShieldCheck, ShieldOff } from 'lucide-react';
import type { SidecarStatus } from '../types';

interface HeaderBarProps {
  sidecarStatus: SidecarStatus;
  hasAuthToken: boolean;
  apiBaseUrl: string;
  onOpenSettings: () => void;
}

export function HeaderBar({
  sidecarStatus,
  hasAuthToken,
  apiBaseUrl,
  onOpenSettings,
}: HeaderBarProps) {
  const apiHost = (() => {
    try {
      return new URL(apiBaseUrl).host;
    } catch {
      return apiBaseUrl;
    }
  })();

  return (
    <header className="h-14 shrink-0 border-b border-vault-border bg-vault-surface/95 px-5 flex items-center justify-between">
      <div className="flex items-center gap-3.5">
        <div className="h-7 w-7 rounded border border-vault-border-strong bg-vault-bg flex items-center justify-center">
          <svg viewBox="0 0 24 24" className="h-4 w-4 text-vault-text" fill="none" stroke="currentColor" strokeWidth="1.75">
            <path d="M2 12h3l2.2-6 3 12 2.6-9 2.2 6 1.8-3H22" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <div className="flex items-baseline gap-2.5">
          <span className="font-serif text-[21px] leading-none tracking-tight text-vault-text">
            Vault IR
          </span>
          <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-vault-dim">
            Companion
          </span>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <div
          className="hidden sm:flex items-center gap-2 rounded-full border border-vault-border bg-vault-bg px-2.5 py-1 text-[11px] font-mono text-vault-muted"
          title={sidecarStatus.binary ?? 'JUCE sidecar binary not detected yet'}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              sidecarStatus.available ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
          />
          <span>{sidecarStatus.available ? 'ENGINE READY' : 'ENGINE OFFLINE'}</span>
        </div>

        <button
          onClick={onOpenSettings}
          className="flex items-center gap-2 rounded-full border border-vault-border bg-vault-bg px-2.5 py-1 text-[11px] font-mono text-vault-muted hover:border-vault-border-strong hover:text-vault-text transition-colors"
        >
          {hasAuthToken ? (
            <>
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              <span className="hidden md:inline">{apiHost}</span>
              <span className="md:hidden">LINKED</span>
            </>
          ) : (
            <>
              <ShieldOff className="h-3.5 w-3.5 text-vault-dim" />
              <span>SIGN IN</span>
            </>
          )}
        </button>

        <button
          onClick={onOpenSettings}
          className="h-8 w-8 rounded border border-vault-border bg-vault-bg flex items-center justify-center text-vault-muted hover:border-vault-border-strong hover:text-vault-text transition-colors"
          aria-label="Open Settings"
          title="Settings"
        >
          <Settings2 className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
