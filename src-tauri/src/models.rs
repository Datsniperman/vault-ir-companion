use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginEntry {
    pub id: String,
    pub name: String,
    pub vendor: String,
    pub path: String,
    pub format: String, // "VST3" | "AU"
    pub version: Option<String>,
    pub latency_samples: Option<i32>,
    pub cached: bool,
    pub custom_path: bool,
    #[serde(default)]
    pub plugin_uid: Option<String>,
    #[serde(default)]
    pub plugin_xml: Option<String>,
    #[serde(default)]
    pub is_shell: bool,
    #[serde(default)]
    pub shell_expanded: bool,
    #[serde(default)]
    pub shell_plugin_count: Option<usize>,
    #[serde(default)]
    pub from_shell: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiscoveryResult {
    pub plugins: Vec<PluginEntry>,
    pub scanned_dirs: Vec<String>,
    pub elapsed_ms: u128,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedPluginMetadata {
    pub name: String,
    pub vendor: String,
    pub path: String,
    pub format: String,
    pub version: Option<String>,
    #[serde(default)]
    pub plugin_uid: Option<String>,
    pub latency_samples: i32,
    pub last_loaded_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScannedBundlePlugin {
    pub name: String,
    pub vendor: String,
    pub version: String,
    pub category: String,
    pub format: String,
    pub file_or_identifier: String,
    pub plugin_uid: String,
    #[serde(default)]
    pub plugin_xml: Option<String>,
    pub unique_id: i32,
    pub is_instrument: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScanBundleResult {
    pub path: String,
    pub format: String,
    pub plugins: Vec<ScannedBundlePlugin>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedShellBundle {
    pub path: String,
    pub format: String,
    pub modified_ms: u64,
    pub file_size: u64,
    pub plugins: Vec<ScannedBundlePlugin>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoadedPluginInfo {
    pub name: String,
    pub vendor: String,
    pub path: String,
    pub format: String,
    pub version: String,
    #[serde(default)]
    pub plugin_uid: Option<String>,
    #[serde(default)]
    pub unique_id: Option<i32>,
    pub latency_samples: i32,
    pub num_input_channels: i32,
    pub num_output_channels: i32,
    pub has_editor: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaptureRequest {
    pub method: String,        // "sweep" | "dirac"
    pub sweep_seconds: f64,    // 5 | 10
    pub tail_seconds: f64,     // 2..15
    pub sample_rate: u32,      // 44100 | 48000 | 96000
    pub channels: u16,         // 1 | 2
    pub channel_mode: String,  // "stereo" | "mono_to_stereo"
    pub output_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CaptureResult {
    pub wav_path: String,
    pub rt60_seconds: f64,
    pub rt60_method: String,
    pub duration_seconds: f64,
    pub peak_db: f64,
    pub waveform_peaks: Vec<f32>,
    pub sample_rate: u32,
    pub channels: u16,
    pub file_size_bytes: u64,
    pub latency_compensated_samples: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub api_base_url: String,
    pub auth_token: Option<String>,
    pub waves_ir_live_dir: Option<String>,
    #[serde(default = "default_update_feed_url")]
    pub update_feed_url: Option<String>,
    #[serde(default)]
    pub github_update_token: Option<String>,
}

pub fn default_update_feed_url() -> Option<String> {
    Some("https://api.github.com/repos/Datsniperman/vault-ir-companion/releases/latest".to_string())
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            api_base_url: "https://mixingvault.com".to_string(),
            auth_token: None,
            waves_ir_live_dir: default_waves_ir_live_dir(),
            update_feed_url: default_update_feed_url(),
            github_update_token: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub download_url: String,
    pub filename: String,
    pub sha256: Option<String>,
    pub size_bytes: Option<u64>,
    pub notes: String,
    pub published_at: Option<String>,
    pub ci_verified: bool,
    pub platform_key: String,
    pub requires_auth_header: bool,
}

pub fn default_waves_ir_live_dir() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        let pub_docs = std::path::PathBuf::from(r"C:\Users\Public\Waves Audio\IR-L Impulse Responses");
        if pub_docs.exists() {
            return Some(pub_docs.to_string_lossy().to_string());
        }
        return dirs::document_dir().map(|d| d.join("Waves IR Live").to_string_lossy().to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let waves = std::path::PathBuf::from("/Applications/Waves/Plug-Ins V15/IR-L.bundle/Contents/Resources/Impulses");
        if waves.exists() {
            return Some(waves.to_string_lossy().to_string());
        }
        return dirs::document_dir().map(|d| d.join("Waves IR Live").to_string_lossy().to_string());
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        dirs::document_dir().map(|d| d.join("Waves IR Live").to_string_lossy().to_string())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublishIrRequest {
    pub wav_path: String,
    pub filename: String,
    pub name: String,
    pub source_plugin: String,
    pub description: String,
    pub rt60_seconds: f64,
    pub sample_rate: u32,
    pub channels: u16,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PresignRequest {
    pub filename: String,
    pub sample_rate: u32,
    pub channels: u16,
    pub file_size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PresignResponse {
    pub ir_id: String,
    pub upload_url: String,
    pub r2_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FinalizeIrRequest {
    pub id: String,
    pub name: String,
    pub source_plugin: String,
    pub description: String,
    pub rt60_seconds: f64,
    pub sample_rate: u32,
    pub channels: u16,
    pub r2_key: String,
    pub file_size_bytes: u64,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PublishIrResponse {
    pub ir_id: String,
    pub r2_key: String,
    pub api_base_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProgressPayload {
    pub stage: String,
    pub percent: f64,
}
