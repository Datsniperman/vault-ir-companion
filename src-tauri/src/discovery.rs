use crate::models::{
    CachedPluginMetadata, CachedShellBundle, DiscoveryResult, PluginEntry, ScannedBundlePlugin,
};
use crate::settings::app_data_path;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;
use walkdir::WalkDir;

const CACHE_FILE: &str = "plugin_cache.json";
const SHELL_CACHE_FILE: &str = "shell_cache.json";
const CUSTOM_PATHS_FILE: &str = "custom_plugins.json";

#[derive(Debug, Deserialize)]
struct Vst3ModuleInfo {
    #[serde(rename = "Name")]
    name: Option<String>,
    #[serde(rename = "Factory Info")]
    factory_info: Option<Vst3FactoryInfo>,
    #[serde(rename = "Classes")]
    classes: Option<Vec<Vst3ClassInfo>>,
}

#[derive(Debug, Deserialize)]
struct Vst3FactoryInfo {
    #[serde(rename = "Vendor")]
    vendor: Option<String>,
}

#[derive(Debug, Deserialize)]
struct Vst3ClassInfo {
    #[serde(rename = "Name")]
    name: Option<String>,
    #[serde(rename = "Vendor")]
    vendor: Option<String>,
    #[serde(rename = "Version")]
    version: Option<String>,
    #[serde(rename = "Category")]
    category: Option<String>,
}

pub fn standard_plugin_dirs() -> Vec<(PathBuf, &'static str)> {
    let mut dirs = Vec::new();

    #[cfg(target_os = "windows")]
    {
        dirs.push((PathBuf::from(r"C:\Program Files\Common Files\VST3"), "VST3"));
        if let Some(local) = dirs::data_local_dir() {
            dirs.push((local.join("Programs").join("Common").join("VST3"), "VST3"));
        }
    }

    #[cfg(target_os = "macos")]
    {
        dirs.push((PathBuf::from("/Library/Audio/Plug-Ins/VST3"), "VST3"));
        dirs.push((PathBuf::from("/Library/Audio/Plug-Ins/Components"), "AU"));
        if let Some(home) = dirs::home_dir() {
            dirs.push((home.join("Library/Audio/Plug-Ins/VST3"), "VST3"));
            dirs.push((home.join("Library/Audio/Plug-Ins/Components"), "AU"));
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        dirs.push((PathBuf::from("/usr/lib/vst3"), "VST3"));
        dirs.push((PathBuf::from("/usr/local/lib/vst3"), "VST3"));
        if let Some(home) = dirs::home_dir() {
            dirs.push((home.join(".vst3"), "VST3"));
        }
    }

    dirs
}

fn cache_entry_key(path: &str, plugin_uid: Option<&str>) -> String {
    if let Some(uid) = plugin_uid.filter(|u| !u.trim().is_empty()) {
        format!("{}::{}", normalize_key(path), uid.trim())
    } else {
        normalize_key(path)
    }
}

pub fn load_metadata_cache(app: &AppHandle) -> HashMap<String, CachedPluginMetadata> {
    let Ok(path) = app_data_path(app, CACHE_FILE) else {
        return HashMap::new();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn upsert_metadata_cache(app: &AppHandle, mut entry: CachedPluginMetadata) -> Result<(), String> {
    let mut cache = load_metadata_cache(app);
    entry.last_loaded_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let key = cache_entry_key(&entry.path, entry.plugin_uid.as_deref());
    cache.insert(key, entry);
    let path = app_data_path(app, CACHE_FILE)?;
    let json = serde_json::to_string_pretty(&cache)
        .map_err(|e| format!("Failed to serialize plugin cache: {e}"))?;
    fs::write(path, json).map_err(|e| format!("Failed to write plugin cache: {e}"))
}

pub fn load_shell_cache(app: &AppHandle) -> HashMap<String, CachedShellBundle> {
    let Ok(path) = app_data_path(app, SHELL_CACHE_FILE) else {
        return HashMap::new();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return HashMap::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn bundle_fingerprint(path: &Path) -> (u64, u64) {
    let Ok(meta) = fs::metadata(path) else {
        return (0, 0);
    };
    let modified_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    (modified_ms, meta.len())
}

pub fn save_shell_bundle_plugins(
    app: &AppHandle,
    bundle_path: &str,
    format: &str,
    plugins: Vec<ScannedBundlePlugin>,
) -> Result<(), String> {
    let mut cache = load_shell_cache(app);
    let (modified_ms, file_size) = bundle_fingerprint(Path::new(bundle_path));
    cache.insert(
        normalize_key(bundle_path),
        CachedShellBundle {
            path: bundle_path.to_string(),
            format: format.to_string(),
            modified_ms,
            file_size,
            plugins,
        },
    );
    let file = app_data_path(app, SHELL_CACHE_FILE)?;
    let json = serde_json::to_string_pretty(&cache)
        .map_err(|e| format!("Failed to serialize shell cache: {e}"))?;
    fs::write(file, json).map_err(|e| format!("Failed to write shell cache: {e}"))
}

fn load_custom_paths(app: &AppHandle) -> Vec<String> {
    let Ok(path) = app_data_path(app, CUSTOM_PATHS_FILE) else {
        return Vec::new();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn add_custom_plugin_path(app: &AppHandle, raw_path: &str) -> Result<PluginEntry, String> {
    let path = PathBuf::from(raw_path.trim());
    if !path.exists() {
        return Err(format!("Plugin path does not exist: {}", path.display()));
    }

    let format = detect_plugin_format(&path)
        .ok_or_else(|| "Unsupported bundle. Drop a .vst3 or .component plugin.".to_string())?;

    let mut custom = load_custom_paths(app);
    let norm = normalize_key(raw_path);
    if !custom.iter().any(|p| normalize_key(p) == norm) {
        custom.push(path.to_string_lossy().to_string());
        let file = app_data_path(app, CUSTOM_PATHS_FILE)?;
        let json = serde_json::to_string_pretty(&custom)
            .map_err(|e| format!("Failed to save custom plugin paths: {e}"))?;
        fs::write(file, json).map_err(|e| format!("Failed to write custom paths: {e}"))?;
    }

    let cache = load_metadata_cache(app);
    Ok(build_entry(&path, format, &cache, true))
}

fn normalize_key(path: &str) -> String {
    path.replace('\\', "/").to_lowercase()
}

fn is_waveshell_path(path: &Path) -> bool {
    let stem = path
        .file_name()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    stem.contains("waveshell")
}

fn detect_plugin_format(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    match ext.as_str() {
        "vst3" => Some("VST3"),
        "component" => Some("AU"),
        _ => None,
    }
}

fn read_vst3_moduleinfo(bundle_path: &Path) -> (Option<String>, Option<String>, Option<String>) {
    let candidates = [
        bundle_path.join("Contents").join("Resources").join("moduleinfo.json"),
        bundle_path.join("Contents").join("moduleinfo.json"),
        bundle_path.join("moduleinfo.json"),
    ];

    for info_path in candidates {
        if let Ok(raw) = fs::read_to_string(&info_path) {
            if let Ok(info) = serde_json::from_str::<Vst3ModuleInfo>(&raw) {
                let vendor_fallback = info.factory_info.and_then(|f| f.vendor);
                if let Some(classes) = info.classes {
                    let chosen = classes
                        .iter()
                        .find(|c| {
                            c.category
                                .as_deref()
                                .map(|cat| cat.eq_ignore_ascii_case("Audio Module Class"))
                                .unwrap_or(false)
                        })
                        .or_else(|| classes.first());
                    if let Some(c) = chosen {
                        return (
                            c.name.clone().or(info.name),
                            c.vendor.clone().or(vendor_fallback),
                            c.version.clone(),
                        );
                    }
                }
                return (info.name, vendor_fallback, None);
            }
        }
    }

    (None, None, None)
}

fn extract_plist_string(xml: &str, key: &str) -> Option<String> {
    let needle = format!("<key>{key}</key>");
    let start = xml.find(&needle)? + needle.len();
    let rest = &xml[start..];
    let s_open = rest.find("<string>")? + "<string>".len();
    let s_rest = &rest[s_open..];
    let s_close = s_rest.find("</string>")?;
    let val = s_rest[..s_close].trim();
    if val.is_empty() { None } else { Some(val.to_string()) }
}

fn read_au_info_plist(bundle_path: &Path) -> (Option<String>, Option<String>, Option<String>) {
    let plist_path = bundle_path.join("Contents").join("Info.plist");
    let Ok(xml) = fs::read_to_string(plist_path) else {
        return (None, None, None);
    };
    let name = extract_plist_string(&xml, "CFBundleDisplayName")
        .or_else(|| extract_plist_string(&xml, "CFBundleName"));
    let version = extract_plist_string(&xml, "CFBundleShortVersionString")
        .or_else(|| extract_plist_string(&xml, "CFBundleVersion"));
    let vendor = extract_plist_string(&xml, "CFBundleIdentifier")
        .and_then(|id| id.split('.').nth(1).map(|s| s.to_string()));
    (name, vendor, version)
}

fn build_shell_child_entries(
    bundle_path: &Path,
    format: &str,
    cached_shell: &CachedShellBundle,
    meta_cache: &HashMap<String, CachedPluginMetadata>,
    custom_path: bool,
) -> Vec<PluginEntry> {
    let path_str = bundle_path.to_string_lossy().to_string();
    let mut entries = Vec::new();

    for sub in &cached_shell.plugins {
        if sub.is_instrument {
            continue;
        }
        let mkey = cache_entry_key(&path_str, Some(&sub.plugin_uid));
        let cached_meta = meta_cache.get(&mkey);
        entries.push(PluginEntry {
            id: mkey,
            name: cached_meta
                .map(|m| m.name.clone())
                .unwrap_or_else(|| sub.name.clone()),
            vendor: cached_meta
                .map(|m| m.vendor.clone())
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| {
                    if !sub.vendor.is_empty() {
                        sub.vendor.clone()
                    } else {
                        "Waves".to_string()
                    }
                }),
            path: path_str.clone(),
            format: if !sub.format.is_empty() {
                sub.format.clone()
            } else {
                format.to_string()
            },
            version: if !sub.version.is_empty() {
                Some(sub.version.clone())
            } else {
                None
            },
            latency_samples: cached_meta.map(|m| m.latency_samples),
            cached: cached_meta.is_some(),
            custom_path,
            plugin_uid: Some(sub.plugin_uid.clone()),
            plugin_xml: sub.plugin_xml.clone(),
            is_shell: false,
            shell_expanded: false,
            shell_plugin_count: None,
            from_shell: true,
        });
    }

    entries
}

fn build_entry(
    path: &Path,
    format: &str,
    cache: &HashMap<String, CachedPluginMetadata>,
    custom_path: bool,
) -> PluginEntry {
    let path_str = path.to_string_lossy().to_string();
    let key = normalize_key(&path_str);
    let fallback_name = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| path_str.clone());
    let is_shell = is_waveshell_path(path);

    if !is_shell {
        if let Some(c) = cache.get(&key) {
            return PluginEntry {
                id: key,
                name: c.name.clone(),
                vendor: c.vendor.clone(),
                path: path_str,
                format: if c.format.is_empty() {
                    format.to_string()
                } else {
                    c.format.clone()
                },
                version: c.version.clone(),
                latency_samples: Some(c.latency_samples),
                cached: true,
                custom_path,
                plugin_uid: c.plugin_uid.clone(),
                plugin_xml: None,
                is_shell: false,
                shell_expanded: false,
                shell_plugin_count: None,
                from_shell: false,
            };
        }
    }

    let (meta_name, meta_vendor, meta_version) = match format {
        "VST3" if path.is_dir() => read_vst3_moduleinfo(path),
        "AU" if path.is_dir() => read_au_info_plist(path),
        _ => (None, None, None),
    };

    let vendor = if is_shell {
        "Waves".to_string()
    } else {
        meta_vendor.unwrap_or_else(|| "Unknown Vendor".to_string())
    };

    PluginEntry {
        id: key,
        name: meta_name.unwrap_or(fallback_name),
        vendor,
        path: path_str,
        format: format.to_string(),
        version: meta_version,
        latency_samples: None,
        cached: false,
        custom_path,
        plugin_uid: None,
        plugin_xml: None,
        is_shell,
        shell_expanded: false,
        shell_plugin_count: None,
        from_shell: false,
    }
}

fn push_bundle(
    path: &Path,
    format: &str,
    meta_cache: &HashMap<String, CachedPluginMetadata>,
    shell_cache: &HashMap<String, CachedShellBundle>,
    custom_path: bool,
    out: &mut Vec<PluginEntry>,
) {
    let norm = normalize_key(&path.to_string_lossy());
    if let Some(cached_shell) = shell_cache.get(&norm) {
        let (mtime, size) = bundle_fingerprint(path);
        // Reuse expanded shell plugins if the bundle file hasn't changed on disk
        if cached_shell.modified_ms == mtime && cached_shell.file_size == size {
            let children = build_shell_child_entries(path, format, cached_shell, meta_cache, custom_path);
            let effect_count = children.len();
            out.extend(children);

            let mut shell_row = build_entry(path, format, meta_cache, custom_path);
            shell_row.is_shell = true;
            shell_row.shell_expanded = true;
            shell_row.shell_plugin_count = Some(effect_count);
            out.push(shell_row);
            return;
        }
    }

    out.push(build_entry(path, format, meta_cache, custom_path));
}

/// Instant filesystem + moduleinfo.json + cached WaveShell discovery (<200ms).
/// NEVER instantiates or validates plugin binaries.
pub fn discover_plugins(app: &AppHandle) -> DiscoveryResult {
    let started = Instant::now();
    let meta_cache = load_metadata_cache(app);
    let shell_cache = load_shell_cache(app);
    let mut seen: HashSet<String> = HashSet::new();
    let mut plugins: Vec<PluginEntry> = Vec::new();
    let mut scanned_dirs: Vec<String> = Vec::new();

    for (dir, _format) in standard_plugin_dirs() {
        if !dir.exists() {
            continue;
        }
        scanned_dirs.push(dir.to_string_lossy().to_string());

        let mut it = WalkDir::new(&dir).max_depth(4).follow_links(false).into_iter();
        while let Some(Ok(entry)) = it.next() {
            let path = entry.path();
            if path == dir {
                continue;
            }
            if let Some(detected) = detect_plugin_format(path) {
                let norm = normalize_key(&path.to_string_lossy());
                if seen.insert(norm) {
                    push_bundle(path, detected, &meta_cache, &shell_cache, false, &mut plugins);
                }
                if entry.file_type().is_dir() {
                    it.skip_current_dir();
                }
            }
        }
    }

    for custom in load_custom_paths(app) {
        let path = PathBuf::from(&custom);
        if !path.exists() {
            continue;
        }
        if let Some(fmt) = detect_plugin_format(&path) {
            let norm = normalize_key(&custom);
            if seen.insert(norm) {
                push_bundle(&path, fmt, &meta_cache, &shell_cache, true, &mut plugins);
            }
        }
    }

    // Show unexpanded shells at the top so users spot them immediately, then alphabetical plugins.
    plugins.sort_by(|a, b| {
        let a_rank = if a.is_shell && !a.shell_expanded { 0 } else if a.is_shell { 2 } else { 1 };
        let b_rank = if b.is_shell && !b.shell_expanded { 0 } else if b.is_shell { 2 } else { 1 };
        a_rank
            .cmp(&b_rank)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    DiscoveryResult {
        plugins,
        scanned_dirs,
        elapsed_ms: started.elapsed().as_millis(),
    }
}
