import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CloudUpload, Download, ExternalLink, Loader2, Tag, X } from 'lucide-react';
import { slugifyFilename, validateIrUpload } from '../lib/dspMath';
import { copyWavToDestination, openExternalUrl, pickSaveWavPath, publishIr } from '../lib/tauri';
import type { AppSettings, CaptureResult, LoadedPluginInfo, PublishIrResponse } from '../types';

interface ExportPublishPanelProps {
  capture: CaptureResult | null;
  loadedPlugin: LoadedPluginInfo | null;
  settings: AppSettings;
  onRequireAuth: () => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

const SUGGESTED_TAGS = ['plate', 'hall', 'room', 'chamber', 'spring', 'vocal', 'drums'];

export function ExportPublishPanel({
  capture,
  loadedPlugin,
  settings,
  onRequireAuth,
  onSuccess,
  onError,
}: ExportPublishPanelProps) {
  const [name, setName] = useState('');
  const [sourcePlugin, setSourcePlugin] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState<PublishIrResponse | null>(null);
  const lastAutoNameRef = useRef<string>('');

  // Auto-update the title when switching plugins unless the user typed a custom title
  useEffect(() => {
    if (!loadedPlugin?.name) return;
    setSourcePlugin(loadedPlugin.name);
    const nextAuto = `${loadedPlugin.name} IR`;
    setName((prev) => {
      if (!prev || prev === lastAutoNameRef.current) {
        lastAutoNameRef.current = nextAuto;
        return nextAuto;
      }
      return prev;
    });
  }, [loadedPlugin?.name]);

  useEffect(() => {
    setPublished(null);
  }, [capture?.wav_path]);

  const addTag = (raw?: string) => {
    const clean = (raw ?? tagInput).trim().toLowerCase().replace(/^#/, '');
    if (!clean) return;
    if (!tags.includes(clean)) {
      setTags((prev) => [...prev, clean]);
    }
    if (raw === undefined) setTagInput('');
  };

  const handleSaveLocal = async (useWavesFolder: boolean) => {
    if (!capture) return;
    const filename = slugifyFilename(name || sourcePlugin || 'vault-ir');
    try {
      setSaving(true);
      let dest: string | null;
      if (useWavesFolder && settings.waves_ir_live_dir) {
        dest = `${settings.waves_ir_live_dir.replace(/[\\/]+$/, '')}/${filename}`;
      } else {
        dest = await pickSaveWavPath(filename, useWavesFolder ? settings.waves_ir_live_dir : null);
      }
      if (!dest) return;
      await copyWavToDestination(capture.wav_path, dest);
      onSuccess(
        useWavesFolder
          ? `Saved ${filename} to your Waves IR Live folder.`
          : `Saved ${filename}.`
      );
    } catch (err) {
      onError(`Save failed: ${String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!capture) return;
    if (!settings.auth_token) {
      onRequireAuth();
      return;
    }
    const filename = slugifyFilename(name || sourcePlugin || 'vault-ir');
    const validationErr = validateIrUpload(
      capture.file_size_bytes,
      capture.sample_rate,
      capture.channels,
      filename
    );
    if (validationErr) {
      onError(validationErr);
      return;
    }
    if (!name.trim()) {
      onError('Give your impulse response a name before publishing.');
      return;
    }

    try {
      setPublishing(true);
      setPublished(null);
      const res = await publishIr({
        wav_path: capture.wav_path,
        filename,
        name: name.trim(),
        source_plugin: sourcePlugin.trim() || 'Unknown Plugin',
        description: description.trim(),
        rt60_seconds: Number(capture.rt60_seconds.toFixed(3)),
        sample_rate: capture.sample_rate,
        channels: capture.channels,
        tags,
      });
      setPublished(res);
      onSuccess(`Published "${name.trim()}" to The Mixing Vault.`);
    } catch (err) {
      onError(String(err));
    } finally {
      setPublishing(false);
    }
  };

  return (
    <section className="rounded-lg border border-vault-border bg-vault-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-xs font-semibold tracking-wide text-vault-text">
            Save &amp; Publish
          </h2>
          <p className="text-xs text-vault-dim mt-0.5">
            Save a 24-bit WAV for your DAW or Waves IR Live, or share it directly to The Mixing Vault.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => void handleSaveLocal(false)}
            disabled={!capture || saving}
            className="flex items-center gap-1.5 rounded border border-vault-border-strong bg-vault-bg px-3 py-1.5 text-xs font-medium text-vault-text hover:bg-vault-elevated disabled:opacity-35 transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            Save WAV
          </button>

          {settings.waves_ir_live_dir && (
            <button
              onClick={() => void handleSaveLocal(true)}
              disabled={!capture || saving}
              className="flex items-center gap-1.5 rounded border border-vault-border bg-vault-bg px-3 py-1.5 text-xs text-vault-muted hover:border-vault-border-strong hover:text-vault-text disabled:opacity-35 transition-colors"
              title={`Save directly to ${settings.waves_ir_live_dir}`}
            >
              Send to Waves IR-L
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label className="block text-[11px] font-medium text-vault-muted">
            Name
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Dark Vocal Plate 2.1s"
            className="w-full rounded border border-vault-border bg-vault-bg px-3 py-2 text-xs text-vault-text placeholder:text-vault-dim focus:outline-none focus:border-vault-border-strong"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-[11px] font-medium text-vault-muted">
            Source Plugin
          </label>
          <input
            type="text"
            value={sourcePlugin}
            onChange={(e) => setSourcePlugin(e.target.value)}
            placeholder="Auto-filled from your loaded plugin"
            className="w-full rounded border border-vault-border bg-vault-bg px-3 py-2 text-xs text-vault-text placeholder:text-vault-dim focus:outline-none focus:border-vault-border-strong"
          />
        </div>

        <div className="md:col-span-2 space-y-1.5">
          <label className="block text-[11px] font-medium text-vault-muted">
            Notes
          </label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional notes (pre-delay, high cut, modulation, what it sounds great on)..."
            className="w-full rounded border border-vault-border bg-vault-bg px-3 py-2 text-xs text-vault-text placeholder:text-vault-dim focus:outline-none focus:border-vault-border-strong resize-none"
          />
        </div>

        <div className="md:col-span-2 space-y-2">
          <label className="block text-[11px] font-medium text-vault-muted">
            Tags
          </label>
          <div className="flex flex-wrap items-center gap-1.5 rounded border border-vault-border bg-vault-bg px-2.5 py-1.5">
            {tags.map((tag) => (
              <span
                key={tag}
                className="flex items-center gap-1 rounded bg-vault-elevated border border-vault-border px-2 py-0.5 font-mono text-[10.5px] text-vault-text"
              >
                <Tag className="h-2.5 w-2.5 text-vault-dim" />
                {tag}
                <button
                  onClick={() => setTags(tags.filter((t) => t !== tag))}
                  className="text-vault-dim hover:text-vault-text ml-0.5"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
            <input
              type="text"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault();
                  addTag();
                }
              }}
              onBlur={() => addTag()}
              placeholder="Add tag & press Enter..."
              className="flex-1 min-w-[140px] bg-transparent text-xs text-vault-text placeholder:text-vault-dim focus:outline-none py-0.5"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {SUGGESTED_TAGS.filter((t) => !tags.includes(t)).map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => addTag(tag)}
                className="rounded-full border border-vault-border px-2 py-0.5 font-mono text-[10px] text-vault-dim hover:border-vault-border-strong hover:text-vault-muted transition-colors"
              >
                + {tag}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 pt-4 border-t border-vault-border flex flex-wrap items-center justify-between gap-3">
        <p className="text-[11px] text-vault-dim">
          {settings.auth_token
            ? 'Ready to publish directly to your Mixing Vault library.'
            : 'Sign in with your Mixing Vault account to publish.'}
        </p>

        <button
          onClick={() => void handlePublish()}
          disabled={!capture || publishing}
          className="flex items-center gap-2 rounded bg-vault-text px-4 py-2 text-xs font-semibold text-vault-bg hover:bg-white disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
        >
          {publishing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Publishing...
            </>
          ) : (
            <>
              <CloudUpload className="h-3.5 w-3.5" />
              {settings.auth_token ? 'Publish to Mixing Vault' : 'Sign in & Publish'}
            </>
          )}
        </button>
      </div>

      {published && (
        <div className="mt-3 rounded border border-emerald-900/70 bg-emerald-950/30 px-3 py-2 flex items-center justify-between gap-3 text-xs text-emerald-300">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span className="truncate">Live on The Mixing Vault!</span>
          </div>
          <button
            type="button"
            onClick={() => void openExternalUrl(`${published.api_base_url.replace(/\/$/, '')}/irs/${published.ir_id}`)}
            className="shrink-0 flex items-center gap-1 rounded border border-emerald-800/80 px-2.5 py-1 text-[11px] font-medium hover:bg-emerald-900/40 transition-colors"
          >
            View
            <ExternalLink className="h-3 w-3" />
          </button>
        </div>
      )}
    </section>
  );
}
