import { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Folder,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { decodeJwtPreview } from '../lib/dspMath';
import { getAppVersion, pickFolder } from '../lib/tauri';
import type { AppSettings } from '../types';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  waitingForBrowserAuth: boolean;
  onClose: () => void;
  onSave: (next: AppSettings) => Promise<void>;
  onSignInBrowser: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onCheckForUpdates: () => Promise<void>;
}

const API_PRESETS = [
  { label: 'Production', url: 'https://mixingvault.com' },
  { label: 'Beta', url: 'https://beta.mixingvault.com' },
  { label: 'Localhost', url: 'http://localhost:3000' },
];

export function SettingsModal({
  open,
  settings,
  waitingForBrowserAuth,
  onClose,
  onSave,
  onSignInBrowser,
  onSignOut,
  onCheckForUpdates,
}: SettingsModalProps) {
  const [apiBaseUrl, setApiBaseUrl] = useState(settings.api_base_url);
  const [authToken, setAuthToken] = useState(settings.auth_token ?? '');
  const [wavesDir, setWavesDir] = useState(settings.waves_ir_live_dir ?? '');
  const [updateFeedUrl, setUpdateFeedUrl] = useState(
    settings.update_feed_url ?? 'https://api.github.com/repos/Datsniperman/vault-ir-companion/releases/latest'
  );
  const [githubUpdateToken, setGithubUpdateToken] = useState(settings.github_update_token ?? '');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [appVersion, setAppVersion] = useState('1.0.0');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setApiBaseUrl(settings.api_base_url);
      setAuthToken(settings.auth_token ?? '');
      setWavesDir(settings.waves_ir_live_dir ?? '');
      setUpdateFeedUrl(
        settings.update_feed_url ?? 'https://api.github.com/repos/Datsniperman/vault-ir-companion/releases/latest'
      );
      setGithubUpdateToken(settings.github_update_token ?? '');
      setShowAdvanced(false);
      void getAppVersion().then(setAppVersion);
    }
  }, [open, settings]);

  if (!open) return null;

  const decoded = decodeJwtPreview(authToken || null);
  const isSignedIn = Boolean(authToken.trim());

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        api_base_url: apiBaseUrl.trim() || 'https://mixingvault.com',
        auth_token: authToken.trim() || null,
        waves_ir_live_dir: wavesDir.trim() || null,
        update_feed_url: updateFeedUrl.trim() || null,
        github_update_token: githubUpdateToken.trim() || null,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      await onCheckForUpdates();
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleBrowseWaves = async () => {
    const dir = await pickFolder('Select Waves IR Live Folder');
    if (dir) setWavesDir(dir);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-xl border border-vault-border-strong bg-vault-surface shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-vault-border shrink-0">
          <div>
            <h2 className="font-serif text-xl text-vault-text leading-none">Settings</h2>
            <p className="text-[11px] text-vault-dim mt-1">
              Account, export folder, and updates
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-vault-dim hover:text-vault-text transition-colors"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {/* Mixing Vault Account (Browser Sign-In / Magic Link) */}
          <div className="rounded-lg border border-vault-border bg-vault-bg p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-vault-text">The Mixing Vault Account</p>
                <p className="text-[11px] text-vault-dim mt-0.5">
                  {isSignedIn
                    ? 'Your desktop app is linked and ready to publish impulse responses.'
                    : 'Sign in with your browser to link your account automatically.'}
                </p>
              </div>
              {isSignedIn && (
                <span className="shrink-0 flex items-center gap-1.5 rounded-full border border-emerald-900/70 bg-emerald-950/40 px-2.5 py-0.5 text-[10.5px] font-medium text-emerald-300">
                  <ShieldCheck className="h-3 w-3" />
                  Connected
                </span>
              )}
            </div>

            {isSignedIn ? (
              <div className="flex items-center justify-between pt-2 border-t border-vault-border">
                <span className={`text-[11px] ${decoded?.isExpired ? 'text-red-400' : 'text-vault-dim'}`}>
                  {decoded?.exp
                    ? decoded.isExpired
                      ? 'Session expired — please sign in again.'
                      : `Session valid until ${new Date(decoded.exp * 1000).toLocaleDateString()}`
                    : 'Active session'}
                </span>
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="flex items-center gap-1.5 rounded border border-vault-border px-2.5 py-1 text-[11px] text-vault-muted hover:text-vault-text hover:border-vault-border-strong transition-colors"
                >
                  <LogOut className="h-3 w-3" />
                  Sign Out
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => void onSignInBrowser()}
                  disabled={waitingForBrowserAuth}
                  className="flex items-center gap-2 rounded bg-vault-text px-4 py-2 text-xs font-semibold text-vault-bg hover:bg-white disabled:opacity-60 transition-colors"
                >
                  {waitingForBrowserAuth ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Waiting for browser sign-in...
                    </>
                  ) : (
                    <>
                      <ExternalLink className="h-3.5 w-3.5" />
                      Sign in with Browser
                    </>
                  )}
                </button>
                {waitingForBrowserAuth && (
                  <span className="text-[11px] text-vault-dim">
                    Approve the link in your browser to finish.
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Waves IR Live folder */}
          <div className="space-y-2">
            <label className="block text-xs font-medium text-vault-text">
              Waves IR Live Folder
            </label>
            <p className="text-[11px] text-vault-dim">
              Optional folder for one-click export to Waves IR Live.
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={wavesDir}
                onChange={(e) => setWavesDir(e.target.value)}
                placeholder="Choose your Waves IR Live impulses folder"
                className="flex-1 rounded border border-vault-border bg-vault-bg px-3 py-2 font-mono text-[11px] text-vault-text placeholder:text-vault-dim focus:outline-none focus:border-vault-border-strong"
              />
              <button
                type="button"
                onClick={() => void handleBrowseWaves()}
                className="rounded border border-vault-border-strong bg-vault-bg px-3 py-2 text-xs text-vault-text hover:bg-vault-elevated transition-colors flex items-center gap-1.5"
              >
                <Folder className="h-3.5 w-3.5" />
                Browse
              </button>
            </div>
          </div>

          {/* Updates */}
          <div className="pt-4 border-t border-vault-border flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-vault-text">Vault IR Companion v{appVersion}</p>
              <p className="text-[11px] text-vault-dim mt-0.5">
                Updates are verified automatically before delivery.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCheckUpdate()}
              disabled={checkingUpdate}
              className="flex items-center gap-1.5 rounded border border-vault-border-strong bg-vault-bg px-3 py-1.5 text-xs text-vault-text hover:bg-vault-elevated disabled:opacity-40 transition-colors shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
              Check for Updates
            </button>
          </div>

          {/* Collapsed Advanced Section (dev/self-host options hidden cleanly from regular users) */}
          <div className="pt-3 border-t border-vault-border">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex items-center gap-1.5 text-[11px] font-medium text-vault-dim hover:text-vault-muted transition-colors"
            >
              {showAdvanced ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              Advanced
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-4 rounded-lg border border-vault-border bg-vault-bg p-3.5">
                <div className="space-y-2">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-vault-dim">
                    Server Environment
                  </label>
                  <div className="flex items-center gap-1.5">
                    {API_PRESETS.map((preset) => (
                      <button
                        key={preset.url}
                        type="button"
                        onClick={() => setApiBaseUrl(preset.url)}
                        className={`rounded border px-2.5 py-1 font-mono text-[10px] transition-colors ${
                          apiBaseUrl === preset.url
                            ? 'border-vault-text bg-vault-elevated text-vault-text'
                            : 'border-vault-border bg-vault-surface text-vault-dim hover:text-vault-muted'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <input
                    type="url"
                    value={apiBaseUrl}
                    onChange={(e) => setApiBaseUrl(e.target.value)}
                    placeholder="https://mixingvault.com"
                    className="w-full rounded border border-vault-border bg-vault-surface px-3 py-1.5 font-mono text-[11px] text-vault-text focus:outline-none focus:border-vault-border-strong"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-vault-dim">
                    Manual Session Token (fallback)
                  </label>
                  <textarea
                    rows={2}
                    value={authToken}
                    onChange={(e) => setAuthToken(e.target.value)}
                    placeholder="Paste a Mixing Vault desktop token if browser linking is unavailable..."
                    className="w-full rounded border border-vault-border bg-vault-surface px-3 py-1.5 font-mono text-[10.5px] text-vault-text placeholder:text-vault-dim focus:outline-none focus:border-vault-border-strong resize-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-vault-dim">
                    Custom Update Feed URL
                  </label>
                  <input
                    type="url"
                    value={updateFeedUrl}
                    onChange={(e) => setUpdateFeedUrl(e.target.value)}
                    className="w-full rounded border border-vault-border bg-vault-surface px-3 py-1.5 font-mono text-[10.5px] text-vault-text focus:outline-none focus:border-vault-border-strong"
                  />
                  <input
                    type="password"
                    value={githubUpdateToken}
                    onChange={(e) => setGithubUpdateToken(e.target.value)}
                    placeholder="Optional GitHub token (not required for public releases)"
                    className="w-full rounded border border-vault-border bg-vault-surface px-3 py-1.5 font-mono text-[10.5px] text-vault-text placeholder:text-vault-dim focus:outline-none focus:border-vault-border-strong"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-vault-border flex items-center justify-end gap-2 bg-vault-panel/50 shrink-0">
          <button
            onClick={onClose}
            className="rounded border border-vault-border px-3.5 py-1.5 text-xs text-vault-muted hover:text-vault-text transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={() => void handleSave()}
            disabled={saving}
            className="rounded bg-vault-text px-4 py-1.5 text-xs font-semibold text-vault-bg hover:bg-white disabled:opacity-40 transition-colors"
          >
            {saving ? 'Saving...' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
