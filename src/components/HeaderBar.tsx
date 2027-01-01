import { Settings2 } from 'lucide-react';
import type { SidecarStatus } from '../types';

interface HeaderBarProps {
  sidecarStatus: SidecarStatus;
  hasAuthToken: boolean;
  onOpenSettings: () => void;
  onSignIn: () => void;
}

export function HeaderBar({
  sidecarStatus,
  hasAuthToken,
  onOpenSettings,
  onSignIn,
}: HeaderBarProps) {
  return (
    <header className="h-14 shrink-0 border-b border-vault-border bg-vault-surface/95 px-5 flex items-center justify-between">
      <div className="flex items-center gap-3">
        <div className="h-7 w-7 rounded border border-vault-border-strong bg-vault-bg flex items-center justify-center">
          <svg viewBox="0 0 24 24" className="h-4 w-4 text-vault-text" fill="none" stroke="currentColor" strokeWidth="1.75">
            <path d="M2 12h3l2.2-6 3 12 2.6-9 2.2 6 1.8-3H22" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="font-serif text-[21px] leading-none tracking-tight text-vault-text">
            Vault IR
          </span>
          <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-vault-dim">
            Companion
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2.5">
        {!sidecarStatus.available && (
          <div
            className="hidden sm:flex items-center gap-1.5 rounded-full border border-amber-900/70 bg-amber-950/30 px-2.5 py-1 text-[11px] font-medium text-amber-300"
            title="Audio engine unavailable — reinstall Vault IR Companion if this persists"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            <span>Audio Engine Offline</span>
          </div>
        )}

        {hasAuthToken ? (
          <button
            onClick={onOpenSettings}
            className="flex items-center gap-2 rounded-full border border-vault-border bg-vault-bg px-3 py-1 text-[11px] font-medium text-vault-muted hover:border-vault-border-strong hover:text-vault-text transition-colors"
            title="Manage your Mixing Vault account"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span>Connected</span>
          </button>
        ) : (
          <button
            onClick={onSignIn}
            className="rounded-full bg-vault-text px-3.5 py-1 text-[11px] font-semibold text-vault-bg hover:bg-white transition-colors"
          >
            Sign in
          </button>
        )}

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
