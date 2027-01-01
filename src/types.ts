export type PluginFormat = 'VST3' | 'AU';
export type CaptureMethod = 'sweep' | 'dirac';
export type SampleRate = 44100 | 48000 | 96000;
export type ChannelMode = 'stereo' | 'mono_to_stereo';
export type DryLoopId = 'vocal' | 'snare' | 'guitar' | 'custom';

export const MAX_IR_FILE_BYTES = 26_214_400; // 25 MiB

export interface PluginEntry {
  id: string;
  name: string;
  vendor: string;
  path: string;
  format: string;
  version?: string | null;
  latency_samples?: number | null;
  cached: boolean;
  custom_path: boolean;
  plugin_uid?: string | null;
  plugin_xml?: string | null;
  is_shell?: boolean;
  shell_expanded?: boolean;
  shell_plugin_count?: number | null;
  from_shell?: boolean;
}

export interface DiscoveryResult {
  plugins: PluginEntry[];
  scanned_dirs: string[];
  elapsed_ms: number;
}

export interface LoadedPluginInfo {
  name: string;
  vendor: string;
  path: string;
  format: string;
  version: string;
  plugin_uid?: string | null;
  unique_id?: number | null;
  latency_samples: number;
  num_input_channels: number;
  num_output_channels: number;
  has_editor: boolean;
}

export interface CaptureRequest {
  method: CaptureMethod;
  sweep_seconds: 5 | 10;
  tail_seconds: number;
  sample_rate: SampleRate;
  channels: 1 | 2;
  channel_mode: ChannelMode;
  output_path?: string | null;
}

export interface CaptureResult {
  wav_path: string;
  rt60_seconds: number;
  rt60_method: string;
  duration_seconds: number;
  peak_db: number;
  waveform_peaks: number[];
  sample_rate: SampleRate;
  channels: 1 | 2;
  file_size_bytes: number;
  latency_compensated_samples: number;
}

export interface AppSettings {
  api_base_url: string;
  auth_token: string | null;
  waves_ir_live_dir: string | null;
  update_feed_url?: string | null;
  github_update_token?: string | null;
}

export interface UpdateInfo {
  current_version: string;
  latest_version: string;
  download_url: string;
  filename: string;
  sha256?: string | null;
  size_bytes?: number | null;
  notes: string;
  published_at?: string | null;
  ci_verified: boolean;
  platform_key: string;
  requires_auth_header: boolean;
}

export interface PublishIrRequest {
  wav_path: string;
  filename: string;
  name: string;
  source_plugin: string;
  description: string;
  rt60_seconds: number;
  sample_rate: SampleRate;
  channels: 1 | 2;
  tags: string[];
}

export interface PublishIrResponse {
  ir_id: string;
  r2_key: string;
  api_base_url: string;
}

export interface SidecarStatus {
  available: boolean;
  binary: string | null;
}

export interface ProgressPayload {
  stage: string;
  percent: number;
}
