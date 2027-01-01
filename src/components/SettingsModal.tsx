import { useEffect, useState } from 'react';
import { Folder, KeyRound, Link2, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { decodeJwtPreview } from '../lib/dspMath';
import { getAppVersion, pickFolder } from '../lib/tauri';
import type { AppSettings } from '../types';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => Promise<void>;
  onCheckForUpdates: () => Promise<void>;
}

const API_PRESETS = [
  { label: 'Production', url: 'https://mixingvault.com' },
  { label: 'Beta', url: 'https://beta.mixingvault.com' },
  { label: 'Localhost', url: 'http://localhost:3000' },
];

export function SettingsModal({ open, settings, onClose, onSave, onCheckForUpdates }: SettingsModalProps) {
  const [apiBaseUrl, setApiBaseUrl] = useState(settings.api_base_url);
  const [authToken, setAuthToken] = useState(settings.auth_token ?? '');
  const [wavesDir, setWavesDir] = useState(settings.waves_ir_live_dir ?? '');
  const [updateFeedUrl, setUpdateFeedUrl] = useState(
    settings.update_feed_url ?? 'https://api.github.com/repos/Datsniperman/vault-ir-companion/releases/latest'
  );
  const [githubUpdateToken, setGithubUpdateToken] = useState(settings.github_update_token ?? '');
  const [appVersion, setAppVersion] = useState('0.1.2');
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
      void getAppVersion().then(setAppVersion);
    }
  }, [open, settings]);

  if (!open) return null;

  const decoded = decodeJwtPreview(authToken || null);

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
      <div className="w-full max-w-lg rounded-lg border border-vault-border-strong bg-vault-surface shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-vault-border">
          <div>
            <h2 className="font-serif text-xl text-vault-text leading-none">Settings</h2>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-vault-dim mt-1">
              API Endpoint · Authentication · Export Path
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

        <div className="p-5 space-y-5">
          {/* API Base URL */}
          <div className="space-y-2">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-vault-dim">
              Mixing Vault API Base URL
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
                      : 'border-vault-border bg-vault-bg text-vault-dim hover:text-vault-muted'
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
              className="w-full rounded border border-vault-border bg-vault-bg px-3 py-2 font-mono text-xs text-vault-text focus:outline-none focus:border-vault-border-strong"
            />
          </div>

          {/* Auth Token / Deep Link */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-vault-dim">
                <KeyRound className="h-3 w-3" />
                Desktop PAT (30-day JWT)
              </label>
              <span className="flex items-center gap-1 font-mono text-[10px] text-vault-dim">
                <Link2 className="h-3 w-3" />
                mixingvault://auth
              </span>
            </div>

            <textarea
              rows={3}
              value={authToken}
              onChange={(e) => setAuthToken(e.target.value)}
              placeholder="Connect via Mixing Vault web Settings deep link or paste your desktop_pat JWT here..."
              className="w-full rounded border border-vault-border bg-vault-bg px-3 py-2 font-mono text-[11px] text-vault-text placeholder:text-vault-dim focus:outline-none focus:border-vault-border-strong resize-none"
            />

            {decoded && (
              <div className="rounded border border-vault-border bg-vault-bg px-3 py-2 flex items-center justify-between font-mono text-[10px]">
                <span className="flex items-center gap-1.5 text-emerald-400">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {decoded.token_type ?? 'jwt'} · {decoded.scope ?? 'desktop:ir'}
                </span>
                <span className={decoded.isExpired ? 'text-red-400' : 'text-vault-dim'}>
                  {decoded.exp
                    ? decoded.isExpired
                      ? 'EXPIRED'
                      : `EXP ${new Date(decoded.exp * 1000).toLocaleDateString()}`
                    : 'VALID'}
                </span>
              </div>
            )}
          </div>

          {/* Waves IR Live folder */}
          <div className="space-y-2">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-vault-dim">
              Waves IR Live Quick-Save Folder
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={wavesDir}
                onChange={(e) => setWavesDir(e.target.value)}
                placeholder="Optional default folder for one-click IR export"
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

          {/* OTA Updates */}
          <div className="pt-4 border-t border-vault-border space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="block font-mono text-[10px] uppercase tracking-wider text-vault-dim">
                OTA Updates · Current v{appVersion}
              </label>
              <button
                type="button"
                onClick={() => void handleCheckUpdate()}
                disabled={checkingUpdate}
                className="flex items-center gap-1.5 rounded border border-vault-border-strong bg-vault-bg px-2.5 py-1 font-mono text-[10px] text-vault-text hover:bg-vault-elevated disabled:opacity-40 transition-colors"
              >
                <RefreshCw className={`h-3 w-3 ${checkingUpdate ? 'animate-spin' : ''}`} />
                Check Now
              </button>
            </div>
            <input
              type="url"
              value={updateFeedUrl}
              onChange={(e) => setUpdateFeedUrl(e.target.value)}
              placeholder="https://api.github.com/repos/Datsniperman/vault-ir-companion/releases/latest"
              className="w-full rounded border border-vault-border bg-vault-bg px-3 py-1.5 font-mono text-[11px] text-vault-text placeholder:text-vault-dim focus:outline-none focus:border-vault-border-strong"
            />
            <input
              type="password"
              value={githubUpdateToken}
              onChange={(e) => setGithubUpdateToken(e.target.value)}
              placeholder="Optional GitHub read-only token (needed only for private repo releases)"
              className="w-full rounded border border-vault-border bg-vault-bg px-3 py-1.5 font-mono text-[11px] text-vault-text placeholder:text-vault-dim focus:outline-none focus:border-vault-border-strong"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-vault-border flex items-center justify-end gap-2 bg-vault-panel/50">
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
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>
    </div>
  );
}
