import { useCallback, useEffect, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { AuditionBar } from './components/AuditionBar';
import { CapturePanel } from './components/CapturePanel';
import { ExportPublishPanel } from './components/ExportPublishPanel';
import { HeaderBar } from './components/HeaderBar';
import { PluginPicker } from './components/PluginPicker';
import { SettingsModal } from './components/SettingsModal';
import { UpdateGateModal } from './components/UpdateGateModal';
import { WaveformViewer } from './components/WaveformViewer';
import {
  addCustomPlugin,
  captureIr,
  checkForUpdates,
  discoverPlugins,
  expandAllShells,
  expandPluginShell,
  getSettings,
  getSidecarStatus,
  installUpdate,
  isTauriRuntime,
  listenAuthToken,
  listenProgress,
  listenShellProgress,
  listenShellUpdated,
  listenSidecarStatus,
  listenUpdateProgress,
  loadPlugin,
  openExternalUrl,
  openPluginEditor,
  unloadPlugin,
  updateSettings,
} from './lib/tauri';
import type {
  AppSettings,
  CaptureMethod,
  CaptureResult,
  ChannelMode,
  LoadedPluginInfo,
  PluginEntry,
  ProgressPayload,
  SampleRate,
  SidecarStatus,
  UpdateInfo,
} from './types';

interface Toast {
  kind: 'error' | 'success';
  message: string;
}

export default function App() {
  const [plugins, setPlugins] = useState<PluginEntry[]>([]);
  const [scanElapsedMs, setScanElapsedMs] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [expandingPath, setExpandingPath] = useState<string | null>(null);
  const [expandingAll, setExpandingAll] = useState(false);
  const [shellProgress, setShellProgress] = useState<{
    completed: number;
    total: number;
    current: string;
  } | null>(null);
  const [loadedPlugin, setLoadedPlugin] = useState<LoadedPluginInfo | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const [sidecarStatus, setSidecarStatus] = useState<SidecarStatus>({ available: false, binary: null });
  const [settings, setSettings] = useState<AppSettings>({
    api_base_url: 'https://mixingvault.com',
    auth_token: null,
    waves_ir_live_dir: null,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [waitingForBrowserAuth, setWaitingForBrowserAuth] = useState(false);

  // Capture parameters
  const [method, setMethod] = useState<CaptureMethod>('sweep');
  const [sweepSeconds, setSweepSeconds] = useState<5 | 10>(5);
  const [tailSeconds, setTailSeconds] = useState(5);
  const [sampleRate, setSampleRate] = useState<SampleRate>(48000);
  const [channelMode, setChannelMode] = useState<ChannelMode>('stereo');
  const [outputChannels, setOutputChannels] = useState<1 | 2>(2);

  const [capturing, setCapturing] = useState(false);
  const [progress, setProgress] = useState<ProgressPayload | null>(null);
  const [captureResult, setCaptureResult] = useState<CaptureResult | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  // Fullscreen pre-entry OTA update gate state
  const [pendingUpdate, setPendingUpdate] = useState<UpdateInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<ProgressPayload | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const showError = useCallback((message: string) => setToast({ kind: 'error', message }), []);
  const showSuccess = useCallback((message: string) => setToast({ kind: 'success', message }), []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const refreshPlugins = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await discoverPlugins();
      setPlugins(res.plugins);
      setScanElapsedMs(res.elapsed_ms);
    } catch (err) {
      showError(`Plugin discovery failed: ${String(err)}`);
    } finally {
      setLoadingList(false);
    }
  }, [showError]);

  useEffect(() => {
    void refreshPlugins();
    void getSettings().then(setSettings);
    void getSidecarStatus().then(setSidecarStatus);

    // Non-blocking launch OTA check (shows fullscreen Update Gate only when a newer build exists)
    if (isTauriRuntime()) {
      void checkForUpdates()
        .then((info) => {
          if (info) setPendingUpdate(info);
        })
        .catch(() => {
          // Silently ignore offline / unauthenticated private-repo update checks at startup
        });
    }

    const unlisteners: (() => void)[] = [];
    void listenProgress(setProgress).then((u) => unlisteners.push(u));
    void listenUpdateProgress(setUpdateProgress).then((u) => unlisteners.push(u));
    void listenShellUpdated((res) => {
      setPlugins(res.plugins);
      setScanElapsedMs(res.elapsed_ms);
    }).then((u) => unlisteners.push(u));
    void listenShellProgress(setShellProgress).then((u) => unlisteners.push(u));
    void listenAuthToken((token) => {
      setSettings((prev) => ({ ...prev, auth_token: token }));
      setWaitingForBrowserAuth(false);
      setSettingsOpen(false);
      showSuccess('Signed in to The Mixing Vault.');
    }).then((u) => unlisteners.push(u));
    void listenSidecarStatus((s) => {
      setSidecarStatus((prev) => ({
        available: s.status === 'ready' || prev.available,
        binary: s.binary ?? prev.binary,
      }));
    }).then((u) => unlisteners.push(u));

    if (isTauriRuntime()) {
      void getCurrentWebview()
        .onDragDropEvent(async (event) => {
          if (event.payload.type === 'enter' || event.payload.type === 'over') {
            setIsDragOver(true);
          } else if (event.payload.type === 'leave') {
            setIsDragOver(false);
          } else if (event.payload.type === 'drop') {
            setIsDragOver(false);
            for (const droppedPath of event.payload.paths) {
              try {
                const entry = await addCustomPlugin(droppedPath);
                showSuccess(`Added ${entry.name} (${entry.format})`);
                await refreshPlugins();
              } catch (err) {
                showError(String(err));
              }
            }
          }
        })
        .then((u) => unlisteners.push(u));
    }

    return () => {
      unlisteners.forEach((u) => u());
    };
  }, [refreshPlugins, showError, showSuccess]);

  const handleSelectPlugin = async (plugin: PluginEntry) => {
    // Clicking a WaveShell / container bundle unwraps its internal sub-plugins into the searchable list.
    if (plugin.is_shell) {
      setExpandingPath(plugin.path);
      try {
        const res = await expandPluginShell(plugin.path);
        const beforeCount = plugins.filter((p) => !p.is_shell).length;
        const afterCount = res.plugins.filter((p) => !p.is_shell).length;
        const added = Math.max(0, afterCount - beforeCount);
        setPlugins(res.plugins);
        setScanElapsedMs(res.elapsed_ms);
        showSuccess(
          added > 0
            ? `Unwrapped ${plugin.name} — added ${added} plugins (search by name above).`
            : `Re-scanned ${plugin.name} (${afterCount} plugins indexed).`
        );
      } catch (err) {
        showError(String(err));
      } finally {
        setExpandingPath(null);
      }
      return;
    }

    setLoadingId(plugin.id);
    try {
      const info = await loadPlugin(plugin.path, plugin.plugin_uid, plugin.name, plugin.plugin_xml);
      setLoadedPlugin(info);
      // Immediately open the native plugin editor window so user can dial settings
      if (info.has_editor && isTauriRuntime()) {
        await openPluginEditor();
      }
      // Refresh list so cached latency metadata reflects immediately
      await refreshPlugins();
    } catch (err) {
      showError(String(err));
    } finally {
      setLoadingId(null);
    }
  };

  const handleExpandAllShells = async () => {
    const shellPaths = plugins
      .filter((p) => p.is_shell && !p.shell_expanded)
      .map((p) => p.path);
    const targets = shellPaths.length > 0 ? shellPaths : plugins.filter((p) => p.is_shell).map((p) => p.path);
    if (targets.length === 0) return;

    setExpandingAll(true);
    setShellProgress({ completed: 0, total: targets.length, current: '' });
    try {
      const beforeCount = plugins.filter((p) => !p.is_shell).length;
      const res = await expandAllShells(targets);
      const afterCount = res.plugins.filter((p) => !p.is_shell).length;
      setPlugins(res.plugins);
      setScanElapsedMs(res.elapsed_ms);
      showSuccess(
        `Finished unwrapping ${targets.length} shells — ${Math.max(0, afterCount - beforeCount)} plugins added.`
      );
    } catch (err) {
      showError(String(err));
    } finally {
      setExpandingAll(false);
      setShellProgress(null);
    }
  };

  const handleOpenEditor = async () => {
    try {
      await openPluginEditor();
    } catch (err) {
      showError(String(err));
    }
  };

  const handleUnloadPlugin = async () => {
    try {
      await unloadPlugin();
      setLoadedPlugin(null);
    } catch (err) {
      showError(String(err));
    }
  };

  const handleCapture = async () => {
    if (!loadedPlugin) return;
    setCapturing(true);
    setProgress({ stage: 'Starting offline capture', percent: 2 });
    try {
      const result = await captureIr({
        method,
        sweep_seconds: sweepSeconds,
        tail_seconds: tailSeconds,
        sample_rate: sampleRate,
        channels: outputChannels,
        channel_mode: channelMode,
      });
      setCaptureResult(result);
      showSuccess(`Captured ${result.duration_seconds.toFixed(2)}s IR · RT60 ${result.rt60_seconds.toFixed(2)}s`);
    } catch (err) {
      showError(String(err));
    } finally {
      setCapturing(false);
      setProgress(null);
    }
  };

  const handleSaveSettings = async (next: AppSettings) => {
    const saved = await updateSettings(next);
    setSettings(saved);
    showSuccess('Settings saved.');
  };

  const handleSignInBrowser = async () => {
    const base = (settings.api_base_url || 'https://mixingvault.com').replace(/\/+$/, '');
    const loginUrl = `${base}/settings?connect=desktop&callback=${encodeURIComponent('mixingvault://auth')}`;
    try {
      setWaitingForBrowserAuth(true);
      await openExternalUrl(loginUrl);
      showSuccess('Browser opened — finish signing in to link your account.');
    } catch (err) {
      setWaitingForBrowserAuth(false);
      showError(`Could not open browser: ${String(err)}`);
    }
  };

  const handleSignOut = async () => {
    const saved = await updateSettings({ ...settings, auth_token: null });
    setSettings(saved);
    setWaitingForBrowserAuth(false);
    showSuccess('Signed out of The Mixing Vault.');
  };

  const handleManualUpdateCheck = async () => {
    try {
      const info = await checkForUpdates();
      if (info) {
        setUpdateError(null);
        setUpdateDismissed(false);
        setPendingUpdate(info);
        setSettingsOpen(false);
      } else {
        showSuccess('You are already running the latest verified version.');
      }
    } catch (err) {
      showError(String(err));
    }
  };

  const handleAcceptUpdate = async () => {
    if (!pendingUpdate) return;
    setInstallingUpdate(true);
    setUpdateError(null);
    setUpdateProgress({ stage: 'Starting download...', percent: 5 });
    try {
      await installUpdate(pendingUpdate);
    } catch (err) {
      setUpdateError(String(err));
      setInstallingUpdate(false);
      setUpdateProgress(null);
    }
  };

  // Fullscreen pre-entry update gate (Do or Don't before entering the studio)
  if (pendingUpdate && !updateDismissed) {
    return (
      <UpdateGateModal
        update={pendingUpdate}
        installing={installingUpdate}
        progress={updateProgress}
        error={updateError}
        onAccept={() => void handleAcceptUpdate()}
        onSkip={() => setUpdateDismissed(true)}
      />
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-vault-bg text-vault-text overflow-hidden">
      <HeaderBar
        sidecarStatus={sidecarStatus}
        hasAuthToken={Boolean(settings.auth_token)}
        onOpenSettings={() => setSettingsOpen(true)}
        onSignIn={() => {
          setSettingsOpen(true);
          void handleSignInBrowser();
        }}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <PluginPicker
          plugins={plugins}
          scanElapsedMs={scanElapsedMs}
          loadingList={loadingList}
          loadingId={loadingId}
          expandingPath={expandingPath}
          expandingAll={expandingAll}
          shellProgress={shellProgress}
          loadedPlugin={loadedPlugin}
          isDragOver={isDragOver}
          onRefresh={() => void refreshPlugins()}
          onSelectPlugin={(p) => void handleSelectPlugin(p)}
          onExpandAllShells={() => void handleExpandAllShells()}
          onOpenEditor={() => void handleOpenEditor()}
          onUnloadPlugin={() => void handleUnloadPlugin()}
        />

        <main className="flex-1 overflow-y-auto p-5 space-y-4">
          <CapturePanel
            method={method}
            sweepSeconds={sweepSeconds}
            tailSeconds={tailSeconds}
            sampleRate={sampleRate}
            channelMode={channelMode}
            outputChannels={outputChannels}
            capturing={capturing}
            progress={progress}
            hasLoadedPlugin={Boolean(loadedPlugin)}
            onChangeMethod={setMethod}
            onChangeSweepSeconds={setSweepSeconds}
            onChangeTailSeconds={setTailSeconds}
            onChangeSampleRate={setSampleRate}
            onChangeChannelMode={setChannelMode}
            onChangeOutputChannels={setOutputChannels}
            onCapture={() => void handleCapture()}
          />

          <WaveformViewer capture={captureResult} />

          <AuditionBar
            capturedWavPath={captureResult?.wav_path ?? null}
            onError={showError}
          />

          <ExportPublishPanel
            capture={captureResult}
            loadedPlugin={loadedPlugin}
            settings={settings}
            onRequireAuth={() => {
              setSettingsOpen(true);
              void handleSignInBrowser();
            }}
            onSuccess={showSuccess}
            onError={showError}
          />
        </main>
      </div>

      {/* Toast notification */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 max-w-md rounded border px-3.5 py-2.5 text-xs flex items-center gap-2.5 shadow-xl ${
            toast.kind === 'error'
              ? 'border-red-900 bg-red-950/95 text-red-200'
              : 'border-vault-border-strong bg-vault-elevated text-vault-text'
          }`}
        >
          {toast.kind === 'error' ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          )}
          <span className="break-words">{toast.message}</span>
          <button
            onClick={() => setToast(null)}
            className="text-vault-dim hover:text-vault-text ml-1 shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        waitingForBrowserAuth={waitingForBrowserAuth}
        onClose={() => {
          setSettingsOpen(false);
          setWaitingForBrowserAuth(false);
        }}
        onSave={handleSaveSettings}
        onSignInBrowser={handleSignInBrowser}
        onSignOut={handleSignOut}
        onCheckForUpdates={handleManualUpdateCheck}
      />
    </div>
  );
}
