use crate::models::{
    CaptureRequest, CaptureResult, LoadedPluginInfo, ProgressPayload, ScanBundleResult,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{oneshot, Mutex};

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

type PendingMap = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

struct SidecarProcess {
    stdin: ChildStdin,
    _child: Child,
}

#[derive(Clone)]
pub struct SidecarManager {
    process: Arc<Mutex<Option<SidecarProcess>>>,
    pending: PendingMap,
    next_id: Arc<AtomicU64>,
}

impl Default for SidecarManager {
    fn default() -> Self {
        Self {
            process: Arc::new(Mutex::new(None)),
            pending: Arc::new(Mutex::new(HashMap::new())),
            next_id: Arc::new(AtomicU64::new(1)),
        }
    }
}

fn resolve_sidecar_binary() -> Option<PathBuf> {
    let exe_name = if cfg!(target_os = "windows") {
        "vault-ir-engine.exe"
    } else {
        "vault-ir-engine"
    };

    let triple_name = if cfg!(target_os = "windows") {
        "vault-ir-engine-x86_64-pc-windows-msvc.exe"
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "vault-ir-engine-aarch64-apple-darwin"
    } else if cfg!(target_os = "macos") {
        "vault-ir-engine-x86_64-apple-darwin"
    } else {
        "vault-ir-engine-x86_64-unknown-linux-gnu"
    };

    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(current_exe) = std::env::current_exe() {
        if let Some(dir) = current_exe.parent() {
            candidates.push(dir.join(exe_name));
            candidates.push(dir.join(triple_name));
            candidates.push(dir.join("binaries").join(triple_name));
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("src-tauri").join("binaries").join(triple_name));
        candidates.push(cwd.join("binaries").join(triple_name));
        candidates.push(cwd.join("engine").join("build").join("Release").join(exe_name));
        candidates.push(cwd.join("engine").join("build").join("Debug").join(exe_name));
        candidates.push(cwd.join("engine").join("build").join(exe_name));
        candidates.push(cwd.join("engine").join("build").join("vault-ir-engine_artefacts").join("Release").join(exe_name));
        candidates.push(cwd.join("engine").join("build").join("vault-ir-engine_artefacts").join(exe_name));
        candidates.push(cwd.join("..").join("engine").join("build").join("Release").join(exe_name));
        candidates.push(cwd.join("..").join("engine").join("build").join(exe_name));
    }

    candidates.into_iter().find(|p| p.exists())
}

impl SidecarManager {
    pub fn binary_available(&self) -> Option<String> {
        resolve_sidecar_binary().map(|p| p.to_string_lossy().to_string())
    }

    pub async fn ensure_started(&self, app: &AppHandle) -> Result<(), String> {
        let mut proc_guard = self.process.lock().await;
        if proc_guard.is_some() {
            return Ok(());
        }

        let bin = resolve_sidecar_binary().ok_or_else(|| {
            "JUCE sidecar binary (vault-ir-engine) not found. Build engine/ with CMake first (see README).".to_string()
        })?;

        let mut cmd = Command::new(&bin);
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn JUCE sidecar at {}: {e}", bin.display()))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to attach sidecar stdin".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to attach sidecar stdout".to_string())?;

        if let Some(stderr) = child.stderr.take() {
            tokio::spawn(async move {
                let mut reader = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    eprintln!("[sidecar stderr] {line}");
                }
            });
        }

        let pending = Arc::clone(&self.pending);
        let process_ref = Arc::clone(&self.process);
        let app_clone = app.clone();

        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                if line.trim().is_empty() {
                    continue;
                }
                let Ok(val) = serde_json::from_str::<Value>(&line) else {
                    eprintln!("[sidecar] non-JSON stdout line: {line}");
                    continue;
                };

                if let Some(event) = val.get("event").and_then(|v| v.as_str()) {
                    if event == "progress" {
                        let stage = val
                            .get("stage")
                            .and_then(|v| v.as_str())
                            .unwrap_or("Processing")
                            .to_string();
                        let percent = val
                            .get("percent")
                            .and_then(|v| v.as_f64())
                            .unwrap_or(0.0);
                        let _ = app_clone.emit("sidecar://progress", ProgressPayload { stage, percent });
                    } else if event == "ready" {
                        let _ = app_clone.emit("sidecar://status", json!({ "status": "ready" }));
                    }
                    continue;
                }

                if let Some(id) = val.get("id").and_then(|v| v.as_u64()) {
                    let ok = val.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
                    let tx_opt = pending.lock().await.remove(&id);
                    if let Some(tx) = tx_opt {
                        if ok {
                            let result = val.get("result").cloned().unwrap_or(Value::Null);
                            let _ = tx.send(Ok(result));
                        } else {
                            let msg = val
                                .get("error")
                                .and_then(|e| e.get("message"))
                                .and_then(|m| m.as_str())
                                .unwrap_or("Unknown sidecar error")
                                .to_string();
                            let _ = tx.send(Err(msg));
                        }
                    }
                }
            }

            // Sidecar exited: fail any pending calls and clear process handle
            let mut map = pending.lock().await;
            for (_, tx) in map.drain() {
                let _ = tx.send(Err("JUCE sidecar process exited unexpectedly".to_string()));
            }
            drop(map);
            *process_ref.lock().await = None;
            let _ = app_clone.emit("sidecar://status", json!({ "status": "stopped" }));
        });

        *proc_guard = Some(SidecarProcess { stdin, _child: child });
        let _ = app.emit("sidecar://status", json!({ "status": "ready", "binary": bin.to_string_lossy() }));
        Ok(())
    }

    pub async fn send_command(
        &self,
        app: &AppHandle,
        mut payload: Value,
        timeout_secs: u64,
    ) -> Result<Value, String> {
        self.ensure_started(app).await?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        payload["id"] = json!(id);

        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);

        let line = format!("{}\n", payload);
        {
            let mut guard = self.process.lock().await;
            let proc = guard
                .as_mut()
                .ok_or_else(|| "Sidecar is not running".to_string())?;
            if let Err(e) = proc.stdin.write_all(line.as_bytes()).await {
                self.pending.lock().await.remove(&id);
                return Err(format!("Failed writing to sidecar stdin: {e}"));
            }
            let _ = proc.stdin.flush().await;
        }

        match tokio::time::timeout(Duration::from_secs(timeout_secs), rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err("Sidecar response channel closed".to_string()),
            Err(_) => {
                self.pending.lock().await.remove(&id);
                Err(format!("Sidecar command timed out after {timeout_secs}s"))
            }
        }
    }

    pub async fn scan_bundle(&self, app: &AppHandle, path: String) -> Result<ScanBundleResult, String> {
        let res = self
            .send_command(app, json!({ "cmd": "scan_bundle", "path": path }), 600)
            .await?;
        serde_json::from_value(res).map_err(|e| format!("Invalid scan_bundle response: {e}"))
    }

    /// Runs an isolated `--scan-only <path>` worker process so multiple WaveShells can unwrap
    /// in parallel without blocking the main sidecar or risking cross-shell hangs/crashes.
    pub async fn scan_bundle_isolated(&self, path: String) -> Result<ScanBundleResult, String> {
        let bin = resolve_sidecar_binary().ok_or_else(|| {
            "JUCE sidecar binary (vault-ir-engine) not found. Build engine/ with CMake first.".to_string()
        })?;

        let mut cmd = Command::new(&bin);
        cmd.arg("--scan-only")
            .arg(&path)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let output = tokio::time::timeout(Duration::from_secs(600), cmd.output())
            .await
            .map_err(|_| format!("Scanning {path} timed out after 10 minutes."))?
            .map_err(|e| format!("Failed launching scan worker for {path}: {e}"))?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        // Find the last JSON line (guards against stray Waves console chatter on stdout)
        let json_line = stdout
            .lines()
            .rev()
            .find(|line| line.trim_start().starts_with('{'))
            .ok_or_else(|| {
                let stderr = String::from_utf8_lossy(&output.stderr);
                format!(
                    "Scan worker exited without JSON output (status {}): {}",
                    output.status,
                    stderr.trim()
                )
            })?;

        let val: Value = serde_json::from_str(json_line)
            .map_err(|e| format!("Invalid JSON from scan worker: {e}"))?;

        let ok = val.get("ok").and_then(|v| v.as_bool()).unwrap_or(false);
        if !ok {
            let msg = val
                .get("error")
                .and_then(|v| v.as_str())
                .unwrap_or("Unknown bundle scan error");
            return Err(msg.to_string());
        }

        serde_json::from_value(val).map_err(|e| format!("Invalid scan worker payload: {e}"))
    }

    pub async fn load_plugin(
        &self,
        app: &AppHandle,
        path: String,
        plugin_uid: Option<String>,
        plugin_name: Option<String>,
        plugin_xml: Option<String>,
    ) -> Result<LoadedPluginInfo, String> {
        let mut payload = json!({ "cmd": "load_plugin", "path": path });
        if let Some(uid) = plugin_uid.filter(|s| !s.trim().is_empty()) {
            payload["plugin_uid"] = json!(uid);
        }
        if let Some(name) = plugin_name.filter(|s| !s.trim().is_empty()) {
            payload["plugin_name"] = json!(name);
        }
        if let Some(xml) = plugin_xml.filter(|s| !s.trim().is_empty()) {
            payload["plugin_xml"] = json!(xml);
        }
        let res = self.send_command(app, payload, 120).await?;
        serde_json::from_value(res).map_err(|e| format!("Invalid load_plugin response: {e}"))
    }

    pub async fn open_editor(&self, app: &AppHandle) -> Result<(), String> {
        let _ = self
            .send_command(app, json!({ "cmd": "open_editor" }), 15)
            .await?;
        Ok(())
    }

    pub async fn capture_ir(&self, app: &AppHandle, req: CaptureRequest) -> Result<CaptureResult, String> {
        let payload = json!({
            "cmd": "capture_ir",
            "method": req.method,
            "sweep_seconds": req.sweep_seconds,
            "tail_seconds": req.tail_seconds,
            "sample_rate": req.sample_rate,
            "channels": req.channels,
            "channel_mode": req.channel_mode,
            "output_path": req.output_path.unwrap_or_default(),
        });
        let res = self.send_command(app, payload, 180).await?;
        serde_json::from_value(res).map_err(|e| format!("Invalid capture_ir response: {e}"))
    }

    pub async fn unload_plugin(&self, app: &AppHandle) -> Result<(), String> {
        if self.process.lock().await.is_none() {
            return Ok(());
        }
        let _ = self
            .send_command(app, json!({ "cmd": "unload_plugin" }), 10)
            .await?;
        Ok(())
    }

    pub async fn shutdown(&self) {
        let mut guard = self.process.lock().await;
        if let Some(mut proc) = guard.take() {
            let quit_line = b"{\"cmd\":\"quit\"}\n";
            let _ = proc.stdin.write_all(quit_line).await;
            let _ = proc.stdin.flush().await;
        }
    }
}
