import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import { normalizeToArrayBuffer } from './dspMath';
import type {
  AppSettings,
  CaptureRequest,
  CaptureResult,
  DiscoveryResult,
  LoadedPluginInfo,
  PluginEntry,
  ProgressPayload,
  PublishIrRequest,
  PublishIrResponse,
  SidecarStatus,
  UpdateInfo,
} from '../types';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

const BROWSER_MOCK_PLUGINS: PluginEntry[] = [
  {
    id: 'mock-valhalla-vintageverb',
    name: 'ValhallaVintageVerb',
    vendor: 'Valhalla DSP',
    path: 'C:\\Program Files\\Common Files\\VST3\\ValhallaVintageVerb.vst3',
    format: 'VST3',
    version: '4.0.5',
    latency_samples: 0,
    cached: true,
    custom_path: false,
  },
  {
    id: 'mock-seventh-heaven',
    name: 'Seventh Heaven Professional',
    vendor: 'LiquidSonics',
    path: 'C:\\Program Files\\Common Files\\VST3\\Seventh Heaven.vst3',
    format: 'VST3',
    version: '1.5.2',
    latency_samples: 64,
    cached: true,
    custom_path: false,
  },
  {
    id: 'mock-pro-r2',
    name: 'FabFilter Pro-R 2',
    vendor: 'FabFilter',
    path: 'C:\\Program Files\\Common Files\\VST3\\FabFilter Pro-R 2.vst3',
    format: 'VST3',
    version: '2.0.3',
    latency_samples: null,
    cached: false,
    custom_path: false,
  },
  {
    id: 'mock-lx480',
    name: 'LX480 Essentials',
    vendor: 'Relab Development',
    path: '/Library/Audio/Plug-Ins/Components/LX480.component',
    format: 'AU',
    version: '2.1.0',
    latency_samples: 32,
    cached: false,
    custom_path: false,
  },
];

export async function discoverPlugins(): Promise<DiscoveryResult> {
  if (!isTauriRuntime()) {
    return {
      plugins: BROWSER_MOCK_PLUGINS,
      scanned_dirs: ['Browser preview mode'],
      elapsed_ms: 4,
    };
  }
  return invoke<DiscoveryResult>('discover_plugins');
}

export async function addCustomPlugin(path: string): Promise<PluginEntry> {
  if (!isTauriRuntime()) {
    throw new Error('Adding local plugins requires the desktop Tauri shell.');
  }
  return invoke<PluginEntry>('add_custom_plugin', { path });
}

export async function getSidecarStatus(): Promise<SidecarStatus> {
  if (!isTauriRuntime()) {
    return { available: false, binary: null };
  }
  return invoke<SidecarStatus>('get_sidecar_status');
}

export async function expandPluginShell(path: string): Promise<DiscoveryResult> {
  if (!isTauriRuntime()) {
    throw new Error('Expanding WaveShell bundles requires the desktop Tauri + JUCE app.');
  }
  return invoke<DiscoveryResult>('expand_plugin_shell', { path });
}

export async function expandAllShells(paths: string[]): Promise<DiscoveryResult> {
  if (!isTauriRuntime()) {
    throw new Error('Expanding WaveShell bundles requires the desktop Tauri + JUCE app.');
  }
  return invoke<DiscoveryResult>('expand_all_shells', { paths });
}

export async function listenShellUpdated(cb: (res: DiscoveryResult) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<DiscoveryResult>('shell://updated', (e) => cb(e.payload));
}

export async function listenShellProgress(
  cb: (p: { completed: number; total: number; current: string }) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ completed: number; total: number; current: string }>('shell://progress', (e) =>
    cb(e.payload)
  );
}

export async function loadPlugin(
  path: string,
  pluginUid?: string | null,
  pluginName?: string | null,
  pluginXml?: string | null
): Promise<LoadedPluginInfo> {
  if (!isTauriRuntime()) {
    const match = BROWSER_MOCK_PLUGINS.find((p) => p.path === path);
    if (!match) throw new Error('Run inside Tauri to load native VST3/AU binaries.');
    return {
      name: match.name,
      vendor: match.vendor,
      path: match.path,
      format: match.format,
      version: match.version ?? '1.0.0',
      plugin_uid: pluginUid ?? null,
      latency_samples: match.latency_samples ?? 0,
      num_input_channels: 2,
      num_output_channels: 2,
      has_editor: true,
    };
  }
  return invoke<LoadedPluginInfo>('load_plugin', {
    path,
    pluginUid: pluginUid ?? null,
    pluginName: pluginName ?? null,
    pluginXml: pluginXml ?? null,
  });
}

export async function openPluginEditor(): Promise<void> {
  if (!isTauriRuntime()) {
    throw new Error('Native plugin editor windows require the Tauri + JUCE desktop app.');
  }
  return invoke('open_plugin_editor');
}

export async function unloadPlugin(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke('unload_plugin');
}

export async function captureIr(request: CaptureRequest): Promise<CaptureResult> {
  if (!isTauriRuntime()) {
    throw new Error('Offline IR capture runs in the native JUCE C++ sidecar.');
  }
  return invoke<CaptureResult>('capture_ir', { request });
}

export async function readFileBytes(path: string): Promise<ArrayBuffer> {
  const res = await invoke<unknown>('read_file_bytes', { path });
  return normalizeToArrayBuffer(res);
}

export async function checkForUpdates(): Promise<UpdateInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<UpdateInfo | null>('check_for_updates');
}

export async function installUpdate(info: UpdateInfo): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error('Installing updates requires the desktop Tauri app.');
  }
  return invoke<string>('install_update', { info });
}

export async function getAppVersion(): Promise<string> {
  if (!isTauriRuntime()) return '1.0.0';
  return invoke<string>('get_app_version');
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  return invoke('open_external_url', { url });
}

export async function listenUpdateProgress(cb: (p: ProgressPayload) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<ProgressPayload>('updater://progress', (e) => cb(e.payload));
}

export async function copyWavToDestination(sourcePath: string, destPath: string): Promise<number> {
  return invoke<number>('copy_wav_to_destination', { sourcePath, destPath });
}

export async function getSettings(): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      api_base_url: 'https://mixingvault.com',
      auth_token: localStorage.getItem('vault_pat'),
      waves_ir_live_dir: null,
    };
  }
  return invoke<AppSettings>('get_settings');
}

export async function updateSettings(newSettings: AppSettings): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    if (newSettings.auth_token) localStorage.setItem('vault_pat', newSettings.auth_token);
    else localStorage.removeItem('vault_pat');
    return newSettings;
  }
  return invoke<AppSettings>('update_settings', { newSettings });
}

export async function publishIr(request: PublishIrRequest): Promise<PublishIrResponse> {
  if (!isTauriRuntime()) {
    throw new Error('Publishing from desktop requires the Tauri backend.');
  }
  return invoke<PublishIrResponse>('publish_ir', { request });
}

export async function pickSaveWavPath(defaultFilename: string, defaultDir?: string | null): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const base = defaultDir ? `${defaultDir.replace(/[\\/]+$/, '')}/${defaultFilename}` : defaultFilename;
  const result = await save({
    title: 'Save 24-bit PCM Impulse Response',
    defaultPath: base,
    filters: [{ name: 'WAV Audio', extensions: ['wav'] }],
  });
  return result ?? null;
}

export async function pickFolder(title: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const result = await open({ directory: true, multiple: false, title });
  return typeof result === 'string' ? result : null;
}

export async function pickLocalWav(title = 'Select Dry Test Loop (.wav)'): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const result = await open({
    directory: false,
    multiple: false,
    title,
    filters: [{ name: 'WAV Audio', extensions: ['wav'] }],
  });
  return typeof result === 'string' ? result : null;
}

export async function listenProgress(cb: (p: ProgressPayload) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<ProgressPayload>('sidecar://progress', (e) => cb(e.payload));
}

export async function listenAuthToken(cb: (token: string) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>('vault://auth-token', (e) => cb(e.payload));
}

export async function listenSidecarStatus(cb: (s: { status: string; binary?: string }) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ status: string; binary?: string }>('sidecar://status', (e) => cb(e.payload));
}
