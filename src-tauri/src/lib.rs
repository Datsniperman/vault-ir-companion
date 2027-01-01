mod api;
mod discovery;
mod models;
mod settings;
mod sidecar;
mod updater;

use crate::models::{
    AppSettings, CachedPluginMetadata, CaptureRequest, CaptureResult, DiscoveryResult,
    LoadedPluginInfo, PluginEntry, PublishIrRequest, PublishIrResponse, UpdateInfo,
};
use crate::sidecar::SidecarManager;
use std::fs;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_deep_link::DeepLinkExt;
use url::Url;

fn parse_auth_token_from_url(raw: &str) -> Option<String> {
    let parsed = Url::parse(raw).ok()?;
    if parsed.scheme().eq_ignore_ascii_case("mixingvault")
        && parsed.host_str().map(|h| h.eq_ignore_ascii_case("auth")).unwrap_or(false)
    {
        for (k, v) in parsed.query_pairs() {
            if k == "token" && !v.trim().is_empty() {
                return Some(v.to_string());
            }
        }
    }
    None
}

fn handle_deep_link_urls(app: &AppHandle, urls: Vec<String>) {
    for raw in urls {
        if let Some(token) = parse_auth_token_from_url(&raw) {
            if settings::save_auth_token(app, Some(token.clone())).is_ok() {
                let _ = app.emit("vault://auth-token", token);
            }
        }
    }
}

#[tauri::command]
fn discover_plugins(app: AppHandle) -> DiscoveryResult {
    discovery::discover_plugins(&app)
}

#[tauri::command]
fn add_custom_plugin(app: AppHandle, path: String) -> Result<PluginEntry, String> {
    discovery::add_custom_plugin_path(&app, &path)
}

#[tauri::command]
fn get_sidecar_status(sidecar: State<'_, SidecarManager>) -> serde_json::Value {
    let bin = sidecar.binary_available();
    serde_json::json!({
        "available": bin.is_some(),
        "binary": bin
    })
}

#[tauri::command]
async fn expand_plugin_shell(
    app: AppHandle,
    sidecar: State<'_, SidecarManager>,
    path: String,
) -> Result<DiscoveryResult, String> {
    let scan = sidecar.scan_bundle_isolated(path.clone()).await?;
    let effect_count = scan.plugins.iter().filter(|p| !p.is_instrument).count();
    if effect_count == 0 {
        return Err(format!(
            "No hostable VST3/AU effects found inside {} (ARA-only shells cannot be loaded as standard effects).",
            std::path::Path::new(&path)
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or(path)
        ));
    }
    discovery::save_shell_bundle_plugins(&app, &path, &scan.format, scan.plugins)?;
    Ok(discovery::discover_plugins(&app))
}

#[tauri::command]
async fn expand_all_shells(
    app: AppHandle,
    sidecar: State<'_, SidecarManager>,
    paths: Vec<String>,
) -> Result<DiscoveryResult, String> {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use tokio::sync::{Mutex, Semaphore};

    let total = paths.len();
    if total == 0 {
        return Ok(discovery::discover_plugins(&app));
    }

    let mgr = sidecar.inner().clone();
    let sem = Arc::new(Semaphore::new(4));
    let completed = Arc::new(AtomicUsize::new(0));
    let errors: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let mut handles = Vec::with_capacity(total);

    for path in paths {
        let permit_sem = Arc::clone(&sem);
        let worker_mgr = mgr.clone();
        let app_clone = app.clone();
        let done_count = Arc::clone(&completed);
        let errs = Arc::clone(&errors);

        handles.push(tokio::spawn(async move {
            let _permit = permit_sem.acquire_owned().await.ok();
            let label = std::path::Path::new(&path)
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| path.clone());

            match worker_mgr.scan_bundle_isolated(path.clone()).await {
                Ok(scan) => {
                    let effect_count = scan.plugins.iter().filter(|p| !p.is_instrument).count();
                    if effect_count > 0 {
                        if let Err(e) = discovery::save_shell_bundle_plugins(&app_clone, &path, &scan.format, scan.plugins) {
                            errs.lock().await.push(format!("{label}: {e}"));
                        } else {
                            // Stream newly unwrapped plugins into the live UI immediately!
                            let updated = discovery::discover_plugins(&app_clone);
                            let _ = app_clone.emit("shell://updated", updated);
                        }
                    } else {
                        errs.lock().await.push(format!("{label}: no hostable effects (ARA-only shell)"));
                    }
                }
                Err(e) => {
                    errs.lock().await.push(format!("{label}: {e}"));
                }
            }

            let finished = done_count.fetch_add(1, Ordering::Relaxed) + 1;
            let _ = app_clone.emit(
                "shell://progress",
                serde_json::json!({
                    "completed": finished,
                    "total": total,
                    "current": label
                }),
            );
        }));
    }

    for h in handles {
        let _ = h.await;
    }

    let final_list = discovery::discover_plugins(&app);
    let err_list = errors.lock().await;
    if !err_list.is_empty() && final_list.plugins.iter().all(|p| p.is_shell || !p.from_shell) {
        return Err(err_list.join(" · "));
    }
    Ok(final_list)
}

#[tauri::command]
async fn load_plugin(
    app: AppHandle,
    sidecar: State<'_, SidecarManager>,
    path: String,
    plugin_uid: Option<String>,
    plugin_name: Option<String>,
    plugin_xml: Option<String>,
) -> Result<LoadedPluginInfo, String> {
    let info = sidecar
        .load_plugin(&app, path, plugin_uid, plugin_name, plugin_xml)
        .await?;
    // Persist successfully loaded plugin metadata in local cache JSON
    let _ = discovery::upsert_metadata_cache(
        &app,
        CachedPluginMetadata {
            name: info.name.clone(),
            vendor: info.vendor.clone(),
            path: info.path.clone(),
            format: info.format.clone(),
            version: if info.version.is_empty() { None } else { Some(info.version.clone()) },
            plugin_uid: info.plugin_uid.clone(),
            latency_samples: info.latency_samples,
            last_loaded_ms: 0,
        },
    );
    Ok(info)
}

#[tauri::command]
async fn open_plugin_editor(
    app: AppHandle,
    sidecar: State<'_, SidecarManager>,
) -> Result<(), String> {
    sidecar.open_editor(&app).await
}

#[tauri::command]
async fn capture_ir(
    app: AppHandle,
    sidecar: State<'_, SidecarManager>,
    request: CaptureRequest,
) -> Result<CaptureResult, String> {
    sidecar.capture_ir(&app, request).await
}

#[tauri::command]
async fn unload_plugin(
    app: AppHandle,
    sidecar: State<'_, SidecarManager>,
) -> Result<(), String> {
    sidecar.unload_plugin(&app).await
}

#[tauri::command]
fn read_file_bytes(path: String) -> Result<tauri::ipc::Response, String> {
    let bytes = fs::read(&path).map_err(|e| format!("Failed reading audio file {path}: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn copy_wav_to_destination(source_path: String, dest_path: String) -> Result<u64, String> {
    if let Some(parent) = std::path::Path::new(&dest_path).parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating target folder: {e}"))?;
    }
    fs::copy(&source_path, &dest_path).map_err(|e| format!("Failed saving WAV file: {e}"))
}

#[tauri::command]
fn get_settings(app: AppHandle) -> AppSettings {
    settings::load_settings(&app)
}

#[tauri::command]
fn update_settings(app: AppHandle, new_settings: AppSettings) -> Result<AppSettings, String> {
    settings::save_settings(&app, &new_settings)?;
    Ok(new_settings)
}

#[tauri::command]
async fn publish_ir(app: AppHandle, request: PublishIrRequest) -> Result<PublishIrResponse, String> {
    let cfg = settings::load_settings(&app);
    let token = cfg.auth_token.unwrap_or_default();
    api::publish_ir_to_vault(&cfg.api_base_url, &token, request).await
}

#[tauri::command]
async fn check_for_updates(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    let cfg = settings::load_settings(&app);
    updater::check_for_update(&cfg).await
}

#[tauri::command]
async fn install_update(app: AppHandle, info: UpdateInfo) -> Result<String, String> {
    let cfg = settings::load_settings(&app);
    let launched = updater::download_and_launch_update(&app, &cfg, info).await?;
    // Close app shortly after launching installer so Windows NSIS can replace the running .exe
    #[cfg(target_os = "windows")]
    {
        let app_handle = app.clone();
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(650)).await;
            app_handle.exit(0);
        });
    }
    Ok(launched)
}

#[tauri::command]
fn get_app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let parsed = Url::parse(url.trim()).map_err(|e| format!("Invalid URL: {e}"))?;
    let scheme = parsed.scheme();
    let host = parsed.host_str().unwrap_or("");
    let allowed = scheme == "https"
        || (scheme == "http" && (host == "localhost" || host == "127.0.0.1"));
    if !allowed {
        return Err("Only https:// or http://localhost URLs can be opened.".to_string());
    }
    let clean = parsed.to_string();

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &clean])
            .spawn()
            .map_err(|e| format!("Failed opening browser: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&clean)
            .spawn()
            .map_err(|e| format!("Failed opening browser: {e}"))?;
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&clean)
            .spawn()
            .map_err(|e| format!("Failed opening browser: {e}"))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sidecar_mgr = SidecarManager::default();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            handle_deep_link_urls(app, argv);
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_shell::init())
        .manage(sidecar_mgr.clone())
        .setup(|app| {
            #[cfg(any(target_os = "windows", target_os = "linux"))]
            {
                let _ = app.deep_link().register_all();
            }

            let handle = app.handle().clone();
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                let raw: Vec<String> = urls.into_iter().map(|u| u.to_string()).collect();
                handle_deep_link_urls(&handle, raw);
            }

            let handle_for_event = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                let raw: Vec<String> = event.urls().into_iter().map(|u| u.to_string()).collect();
                handle_deep_link_urls(&handle_for_event, raw);
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            discover_plugins,
            add_custom_plugin,
            expand_plugin_shell,
            expand_all_shells,
            get_sidecar_status,
            load_plugin,
            open_plugin_editor,
            capture_ir,
            unload_plugin,
            read_file_bytes,
            copy_wav_to_destination,
            get_settings,
            update_settings,
            publish_ir,
            check_for_updates,
            install_update,
            get_app_version,
            open_external_url,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Vault IR Companion")
        .run(move |_app, event| {
            if matches!(event, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
                let mgr = sidecar_mgr.clone();
                tauri::async_runtime::block_on(async move {
                    mgr.shutdown().await;
                });
            }
        });
}
