use crate::models::{AppSettings, UpdateInfo};
use reqwest::Client;
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::Command;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Deserialize)]
struct CustomManifest {
    version: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    pub_date: Option<String>,
    #[serde(default)]
    ci_verified: bool,
    platforms: HashMap<String, CustomPlatformAsset>,
}

#[derive(Debug, Deserialize)]
struct CustomPlatformAsset {
    url: String,
    #[serde(default)]
    filename: Option<String>,
    #[serde(default)]
    sha256: Option<String>,
    #[serde(default)]
    size_bytes: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct GhRelease {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    assets: Vec<GhReleaseAsset>,
}

#[derive(Debug, Deserialize)]
struct GhReleaseAsset {
    name: String,
    size: u64,
    url: String,
    browser_download_url: String,
}

fn current_platform_key() -> &'static str {
    if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        "windows-x86_64"
    } else if cfg!(all(target_os = "windows", target_arch = "aarch64")) {
        "windows-aarch64"
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "darwin-aarch64"
    } else if cfg!(target_os = "macos") {
        "darwin-x86_64"
    } else {
        "linux-x86_64"
    }
}

fn parse_semver(v: &str) -> (u64, u64, u64) {
    let clean = v.trim().trim_start_matches(['v', 'V']);
    let core = clean.split('-').next().unwrap_or(clean);
    let mut parts = core.split('.').map(|s| s.parse::<u64>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

fn is_newer(latest: &str, current: &str) -> bool {
    parse_semver(latest) > parse_semver(current)
}

fn build_client(timeout_secs: u64) -> Result<Client, String> {
    Client::builder()
        .user_agent("VaultIRCompanion/1.0")
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| format!("Failed creating HTTP client: {e}"))
}

fn pick_matching_gh_asset<'a>(assets: &'a [GhReleaseAsset], platform_key: &str) -> Option<&'a GhReleaseAsset> {
    match platform_key {
        "windows-x86_64" | "windows-aarch64" => assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with("-setup.exe"))
            .or_else(|| assets.iter().find(|a| a.name.to_lowercase().ends_with(".exe")))
            .or_else(|| assets.iter().find(|a| a.name.to_lowercase().ends_with(".msi"))),
        "darwin-aarch64" => assets
            .iter()
            .find(|a| a.name.to_lowercase().contains("aarch64") && a.name.to_lowercase().ends_with(".dmg"))
            .or_else(|| assets.iter().find(|a| a.name.to_lowercase().ends_with(".dmg"))),
        "darwin-x86_64" => assets
            .iter()
            .find(|a| a.name.to_lowercase().contains("x64") && a.name.to_lowercase().ends_with(".dmg"))
            .or_else(|| assets.iter().find(|a| a.name.to_lowercase().ends_with(".dmg"))),
        _ => assets
            .iter()
            .find(|a| a.name.to_lowercase().ends_with(".appimage")),
    }
}

pub async fn check_for_update(settings: &AppSettings) -> Result<Option<UpdateInfo>, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let feed_url = settings
        .update_feed_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("https://api.github.com/repos/Datsniperman/vault-ir-companion/releases/latest");
    let platform_key = current_platform_key().to_string();

    let client = build_client(20)?;
    let mut req = client.get(feed_url).header("Accept", "application/json");
    let is_github_api = feed_url.contains("api.github.com");

    if let Some(tok) = settings
        .github_update_token
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if is_github_api {
            req = req.bearer_auth(tok);
        }
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Update check failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Update server returned HTTP {}", resp.status()));
    }

    let body = resp
        .text()
        .await
        .map_err(|e| format!("Failed reading update feed: {e}"))?;

    // Format 1: CI-generated latest.json manifest (preferred — includes SHA-256 & ci_verified flag)
    if let Ok(manifest) = serde_json::from_str::<CustomManifest>(&body) {
        if !is_newer(&manifest.version, &current_version) {
            return Ok(None);
        }
        if let Some(asset) = manifest.platforms.get(&platform_key) {
            let filename = asset.filename.clone().unwrap_or_else(|| {
                asset
                    .url
                    .split('/')
                    .last()
                    .unwrap_or("VaultIRCompanion-update")
                    .to_string()
            });
            return Ok(Some(UpdateInfo {
                current_version,
                latest_version: manifest.version,
                download_url: asset.url.clone(),
                filename,
                sha256: asset.sha256.clone(),
                size_bytes: asset.size_bytes,
                notes: manifest.notes,
                published_at: manifest.pub_date,
                ci_verified: manifest.ci_verified,
                platform_key,
                requires_auth_header: false,
            }));
        }
        return Ok(None);
    }

    // Format 2: GitHub Releases API `/releases/latest`
    if let Ok(release) = serde_json::from_str::<GhRelease>(&body) {
        let latest = release.tag_name.trim_start_matches(['v', 'V']).to_string();
        if !is_newer(&latest, &current_version) {
            return Ok(None);
        }

        // If the release contains a CI-generated latest.json asset, read it for SHA-256 & notes
        let mut sha256_override: Option<String> = None;
        let mut ci_verified = false;
        if let Some(latest_json_asset) = release.assets.iter().find(|a| a.name == "latest.json") {
            let mut mreq = client
                .get(&latest_json_asset.url)
                .header("Accept", "application/octet-stream");
            if let Some(tok) = settings
                .github_update_token
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                mreq = mreq.bearer_auth(tok);
            }
            if let Ok(mresp) = mreq.send().await {
                if mresp.status().is_success() {
                    if let Ok(m) = mresp.json::<CustomManifest>().await {
                        ci_verified = m.ci_verified;
                        if let Some(p) = m.platforms.get(&platform_key) {
                            sha256_override = p.sha256.clone();
                        }
                    }
                }
            }
        }

        let Some(asset) = pick_matching_gh_asset(&release.assets, &platform_key) else {
            return Ok(None);
        };

        let use_api_asset = settings
            .github_update_token
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);

        return Ok(Some(UpdateInfo {
            current_version,
            latest_version: latest,
            download_url: if use_api_asset {
                asset.url.clone()
            } else {
                asset.browser_download_url.clone()
            },
            filename: asset.name.clone(),
            sha256: sha256_override,
            size_bytes: Some(asset.size),
            notes: release.body.unwrap_or_default(),
            published_at: release.published_at,
            ci_verified,
            platform_key,
            requires_auth_header: use_api_asset,
        }));
    }

    Err("Unrecognized update manifest format.".to_string())
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub async fn download_and_launch_update(
    app: &AppHandle,
    settings: &AppSettings,
    info: UpdateInfo,
) -> Result<String, String> {
    let client = build_client(300)?;
    let mut req = client.get(&info.download_url);
    if info.requires_auth_header {
        req = req.header("Accept", "application/octet-stream");
        if let Some(tok) = settings
            .github_update_token
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            req = req.bearer_auth(tok);
        }
    }

    let _ = app.emit(
        "updater://progress",
        json!({ "stage": "Downloading installer", "percent": 10 }),
    );

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Failed downloading update: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Download failed (HTTP {})", resp.status()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading downloaded installer: {e}"))?;

    let _ = app.emit(
        "updater://progress",
        json!({ "stage": "Verifying checksum", "percent": 75 }),
    );

    if let Some(expected_sha) = info.sha256.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let mut hasher = Sha256::new();
        hasher.update(&bytes);
        let actual = hex_encode(&hasher.finalize());
        if !actual.eq_ignore_ascii_case(expected_sha) {
            return Err(format!(
                "Update checksum mismatch! Expected {expected_sha}, got {actual}. Aborting install."
            ));
        }
    }

    let mut target_path: PathBuf = std::env::temp_dir();
    target_path.push("VaultIRCompanionUpdates");
    fs::create_dir_all(&target_path)
        .map_err(|e| format!("Failed creating update temp dir: {e}"))?;
    let unique_name = format!(
        "{}_{}_{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0),
        &info.filename
    );
    target_path.push(unique_name);

    {
        let mut file = fs::File::create(&target_path)
            .map_err(|e| format!("Failed creating installer file: {e}"))?;
        file.write_all(&bytes)
            .map_err(|e| format!("Failed writing installer file: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("Failed syncing installer file: {e}"))?;
        // File handle is explicitly dropped here so Windows releases the lock before spawn()
    }

    let _ = app.emit(
        "updater://progress",
        json!({ "stage": "Launching installer", "percent": 100 }),
    );

    let path_str = target_path.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    {
        // Brief retry loop in case Windows Defender SmartScreen briefly locks a freshly written .exe
        let mut last_err = String::new();
        let mut launched = false;
        for attempt in 0..10 {
            let res = if path_str.to_lowercase().ends_with(".msi") {
                Command::new("msiexec").arg("/i").arg(&target_path).spawn()
            } else {
                Command::new(&target_path).spawn()
            };
            match res {
                Ok(_) => {
                    launched = true;
                    break;
                }
                Err(e) => {
                    last_err = e.to_string();
                    if attempt < 9 {
                        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                    }
                }
            }
        }
        if !launched {
            return Err(format!("Failed launching installer: {last_err}"));
        }
    }

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&target_path)
            .spawn()
            .map_err(|e| format!("Failed opening DMG update: {e}"))?;
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&target_path)
            .spawn()
            .map_err(|e| format!("Failed opening update package: {e}"))?;
    }

    Ok(path_str)
}
