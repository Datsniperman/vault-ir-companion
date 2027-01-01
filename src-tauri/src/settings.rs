use crate::models::AppSettings;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

pub fn app_data_path(app: &AppHandle, filename: &str) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create app data dir: {e}"))?;
    Ok(dir.join(filename))
}

pub fn load_settings(app: &AppHandle) -> AppSettings {
    let Ok(path) = app_data_path(app, "settings.json") else {
        return AppSettings::default();
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return AppSettings::default();
    };
    serde_json::from_str::<AppSettings>(&raw).unwrap_or_default()
}

pub fn save_settings(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let path = app_data_path(app, "settings.json")?;
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| format!("Failed to write settings temp file: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Failed to commit settings file: {e}"))?;
    Ok(())
}

pub fn save_auth_token(app: &AppHandle, token: Option<String>) -> Result<AppSettings, String> {
    let mut settings = load_settings(app);
    settings.auth_token = token
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty());
    save_settings(app, &settings)?;
    Ok(settings)
}
