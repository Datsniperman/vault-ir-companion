import { useMemo, useState } from 'react';
import {
  ExternalLink,
  FolderPlus,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { fuzzyScorePlugin } from '../lib/dspMath';
import type { LoadedPluginInfo, PluginEntry } from '../types';

const REVERB_REGEX = /reverb|verb|plate|hall|room|chamber|spring|space|ambient|ir-?\d|conv|cathedral|echo/i;

interface PluginPickerProps {
  plugins: PluginEntry[];
  scanElapsedMs: number;
  loadingList: boolean;
  loadingId: string | null;
  expandingPath: string | null;
  expandingAll: boolean;
  shellProgress: { completed: number; total: number; current: string } | null;
  loadedPlugin: LoadedPluginInfo | null;
  isDragOver: boolean;
  onRefresh: () => void;
  onSelectPlugin: (plugin: PluginEntry) => void;
  onExpandAllShells: () => void;
  onOpenEditor: () => void;
  onUnloadPlugin: () => void;
}

export function PluginPicker({
  plugins,
  scanElapsedMs,
  loadingList,
  loadingId,
  expandingPath,
  expandingAll,
  shellProgress,
  loadedPlugin,
  isDragOver,
  onRefresh,
  onSelectPlugin,
  onExpandAllShells,
  onOpenEditor,
  onUnloadPlugin,
}: PluginPickerProps) {
  const [query, setQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<'ALL' | 'VST3' | 'AU'>('ALL');
  const [reverbsOnly, setReverbsOnly] = useState(false);

  const unexpandedShellCount = useMemo(
    () => plugins.filter((p) => p.is_shell && !p.shell_expanded).length,
    [plugins]
  );

  const filtered = useMemo(() => {
    const scored: { plugin: PluginEntry; score: number }[] = [];
    for (const plugin of plugins) {
      if (formatFilter !== 'ALL' && plugin.format.toUpperCase() !== formatFilter) {
        continue;
      }
      if (reverbsOnly && !plugin.is_shell && !REVERB_REGEX.test(plugin.name)) {
        continue;
      }
      const score = fuzzyScorePlugin(plugin, query);
      if (score >= 0) {
        scored.push({ plugin, score });
      }
    }
    if (query.trim()) {
      scored.sort((a, b) => b.score - a.score || a.plugin.name.localeCompare(b.plugin.name));
    }
    return scored.map((item) => item.plugin);
  }, [plugins, query, formatFilter, reverbsOnly]);

  return (
    <aside className="relative flex flex-col w-[320px] xl:w-[360px] shrink-0 border-r border-vault-border bg-vault-surface h-full overflow-hidden">
      {/* Drag-and-drop overlay */}
      {isDragOver && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center bg-vault-bg/90 border-2 border-dashed border-vault-text m-2 rounded-lg">
          <FolderPlus className="h-7 w-7 text-vault-text mb-2" />
          <p className="text-sm font-medium text-vault-text">Drop .vst3 or .component</p>
          <p className="text-xs text-vault-muted mt-1">Added immediately without rescanning</p>
        </div>
      )}

      {/* Loaded plugin card */}
      <div className="p-4 border-b border-vault-border bg-vault-panel/60">
        <div className="flex items-center justify-between mb-2">
          <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-vault-dim">
            Active Processor
          </span>
          {loadedPlugin && (
            <button
              onClick={onUnloadPlugin}
              className="text-[11px] font-mono text-vault-dim hover:text-vault-text transition-colors flex items-center gap-1"
            >
              <X className="h-3 w-3" />
              UNLOAD
            </button>
          )}
        </div>

        {loadedPlugin ? (
          <div>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-vault-text truncate">
                  {loadedPlugin.name}
                </p>
                <p className="text-xs text-vault-muted truncate">{loadedPlugin.vendor || 'Unknown Vendor'}</p>
              </div>
              <span className="shrink-0 rounded border border-vault-border-strong px-1.5 py-0.5 font-mono text-[10px] text-vault-muted">
                {loadedPlugin.format}
              </span>
            </div>

            <div className="mt-3 flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] text-vault-dim tabular-nums">
                {loadedPlugin.latency_samples} smp latency · {loadedPlugin.num_input_channels}→
                {loadedPlugin.num_output_channels}ch
              </span>
              <button
                onClick={onOpenEditor}
                disabled={!loadedPlugin.has_editor}
                className="flex items-center gap-1.5 rounded bg-vault-text px-2.5 py-1 text-[11px] font-medium text-vault-bg hover:bg-white disabled:opacity-40 transition-colors"
              >
                <ExternalLink className="h-3 w-3" />
                Open GUI
              </button>
            </div>
          </div>
        ) : (
          <div className="rounded border border-dashed border-vault-border px-3 py-3 text-xs text-vault-dim">
            Select a plugin below or drop a <span className="font-mono text-vault-muted">.vst3</span> /{' '}
            <span className="font-mono text-vault-muted">.component</span> bundle to lazy-load.
          </div>
        )}
      </div>

      {/* Search & format filter */}
      <div className="p-3.5 border-b border-vault-border space-y-2.5">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-vault-dim absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Fuzzy search plugins or vendors..."
            className="w-full rounded border border-vault-border bg-vault-bg pl-8 pr-8 py-1.5 text-xs text-vault-text placeholder:text-vault-dim focus:outline-none focus:border-vault-border-strong"
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-vault-dim hover:text-vault-text"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-1 rounded border border-vault-border bg-vault-bg p-0.5">
              {(['ALL', 'VST3', 'AU'] as const).map((fmt) => (
                <button
                  key={fmt}
                  onClick={() => setFormatFilter(fmt)}
                  className={`px-2 py-0.5 rounded-[3px] font-mono text-[10px] transition-colors ${
                    formatFilter === fmt
                      ? 'bg-vault-elevated text-vault-text'
                      : 'text-vault-dim hover:text-vault-muted'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>

            <button
              onClick={() => setReverbsOnly((v) => !v)}
              className={`rounded border px-2 py-0.5 font-mono text-[10px] transition-colors ${
                reverbsOnly
                  ? 'border-vault-text bg-vault-elevated text-vault-text'
                  : 'border-vault-border bg-vault-bg text-vault-dim hover:text-vault-muted'
              }`}
              title="Filter to reverb, plate, hall, room, chamber, and spring plugins"
            >
              VERBS
            </button>
          </div>

          <button
            onClick={onRefresh}
            className="flex items-center gap-1.5 text-[10px] font-mono text-vault-dim hover:text-vault-text transition-colors tabular-nums"
            title="Rescan filesystem metadata (no binary loading)"
          >
            <RefreshCw className={`h-3 w-3 ${loadingList ? 'animate-spin' : ''}`} />
            <span>{scanElapsedMs} ms</span>
          </button>
        </div>

        {(unexpandedShellCount > 0 || expandingAll) && (
          <div className="rounded border border-vault-border-strong bg-vault-panel px-2.5 py-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] text-vault-muted">
                {expandingAll && shellProgress
                  ? `UNWRAPPING ${shellProgress.completed}/${shellProgress.total}`
                  : `${unexpandedShellCount} SHELL${unexpandedShellCount === 1 ? '' : 'S'} FOUND`}
              </span>
              <button
                onClick={onExpandAllShells}
                disabled={expandingAll}
                className="flex items-center gap-1.5 rounded bg-vault-text px-2 py-0.5 font-mono text-[10px] font-semibold text-vault-bg hover:bg-white disabled:opacity-45 transition-colors"
              >
                {expandingAll ? (
                  <>
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    RUNNING
                  </>
                ) : (
                  <>
                    <Layers className="h-2.5 w-2.5" />
                    UNWRAP ALL ({unexpandedShellCount})
                  </>
                )}
              </button>
            </div>
            {expandingAll && (
              <div className="h-1 w-full rounded-full bg-vault-bg overflow-hidden">
                <div
                  className="h-full bg-vault-text transition-all duration-300"
                  style={{
                    width: `${
                      shellProgress && shellProgress.total > 0
                        ? Math.max(8, (shellProgress.completed / shellProgress.total) * 100)
                        : 8
                    }%`,
                  }}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Plugin list */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5">
        {filtered.length === 0 ? (
          <div className="px-3 py-8 text-center">
            <p className="text-xs text-vault-muted">No matching plugins found</p>
            <p className="text-[11px] text-vault-dim mt-1">
              Drop a <span className="font-mono">.vst3</span> or <span className="font-mono">.component</span> file onto this window.
            </p>
          </div>
        ) : (
          filtered.map((plugin) => {
            const isShell = Boolean(plugin.is_shell);
            const isExpanding = isShell && (expandingAll || expandingPath === plugin.path);
            const isLoading = !isShell && loadingId === plugin.id;
            const isLoaded =
              !isShell &&
              loadedPlugin !== null &&
              (plugin.plugin_uid && loadedPlugin.plugin_uid
                ? loadedPlugin.plugin_uid === plugin.plugin_uid
                : loadedPlugin.path.toLowerCase() === plugin.path.toLowerCase() &&
                  loadedPlugin.name.toLowerCase() === plugin.name.toLowerCase());

            return (
              <button
                key={plugin.id}
                onClick={() => onSelectPlugin(plugin)}
                disabled={isLoading || isExpanding}
                className={`w-full text-left rounded px-2.5 py-2 transition-colors border ${
                  isLoaded
                    ? 'bg-vault-elevated border-vault-border-strong'
                    : isShell && !plugin.shell_expanded
                      ? 'bg-vault-panel/70 border-vault-border hover:border-vault-border-strong'
                      : 'bg-transparent border-transparent hover:bg-vault-panel hover:border-vault-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-medium text-vault-text truncate flex items-center gap-1.5">
                    {isShell && <Layers className="h-3 w-3 shrink-0 text-vault-muted" />}
                    <span className="truncate">{plugin.name}</span>
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isLoading || isExpanding ? (
                      <Loader2 className="h-3 w-3 animate-spin text-vault-text" />
                    ) : plugin.cached ? (
                      <span
                        title="Metadata cached from previous load"
                        className="text-vault-muted"
                      >
                        <Sparkles className="h-2.5 w-2.5" />
                      </span>
                    ) : null}
                    {isShell ? (
                      <span className="font-mono text-[9.5px] text-vault-text border border-vault-border-strong rounded px-1 py-px">
                        {isExpanding
                          ? 'UNWRAPPING'
                          : plugin.shell_expanded
                            ? `RE-SCAN (${plugin.shell_plugin_count ?? 0})`
                            : 'EXPAND SHELL'}
                      </span>
                    ) : (
                      <span className="font-mono text-[9.5px] text-vault-dim border border-vault-border rounded px-1 py-px">
                        {plugin.format}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 mt-0.5">
                  <span className="text-[11px] text-vault-dim truncate">
                    {isShell && !plugin.shell_expanded
                      ? `${plugin.vendor} · Click to unwrap sub-plugins`
                      : isShell && plugin.shell_expanded
                        ? `${plugin.vendor} · Expanded into searchable list`
                        : plugin.vendor}
                  </span>
                  {!isShell && typeof plugin.latency_samples === 'number' && (
                    <span className="font-mono text-[10px] text-vault-dim tabular-nums shrink-0">
                      {plugin.latency_samples} smp
                    </span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Footer count */}
      <div className="px-4 py-2 border-t border-vault-border flex items-center justify-between font-mono text-[10px] text-vault-dim">
        <span>{filtered.length} PLUGINS</span>
        <span>LAZY LOAD</span>
      </div>
    </aside>
  );
}
