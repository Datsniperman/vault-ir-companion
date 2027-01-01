use crate::models::{
    FinalizeIrRequest, PresignRequest, PresignResponse, PublishIrRequest, PublishIrResponse,
};
use reqwest::Client;
use std::fs;
use std::path::Path;
use std::time::Duration;

const MAX_IR_BYTES: u64 = 26_214_400; // 25 MiB exact Mixing Vault API limit

fn normalize_base_url(base: &str) -> String {
    let trimmed = base.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        "https://mixingvault.com".to_string()
    } else {
        trimmed.to_string()
    }
}

fn ensure_wav_filename(name: &str) -> String {
    let cleaned: String = name
        .trim()
        .chars()
        .map(|c| match c {
            'a'..='z' | 'A'..='Z' | '0'..='9' | '-' | '_' | '.' | ' ' => c,
            _ => '-',
        })
        .collect();
    if cleaned.to_lowercase().ends_with(".wav") {
        cleaned
    } else {
        format!("{cleaned}.wav")
    }
}

pub async fn publish_ir_to_vault(
    base_url: &str,
    auth_token: &str,
    req: PublishIrRequest,
) -> Result<PublishIrResponse, String> {
    if auth_token.trim().is_empty() {
        return Err("Sign in to The Mixing Vault before publishing your impulse response.".to_string());
    }
    if !(req.sample_rate == 44100 || req.sample_rate == 48000 || req.sample_rate == 96000) {
        return Err("Sample rate must be 44100, 48000, or 96000 Hz.".to_string());
    }
    if !(req.channels == 1 || req.channels == 2) {
        return Err("Channels must be 1 (mono) or 2 (stereo).".to_string());
    }

    let wav_path = Path::new(&req.wav_path);
    if !wav_path.exists() {
        return Err(format!("Captured WAV file not found: {}", req.wav_path));
    }

    let wav_bytes = fs::read(wav_path)
        .map_err(|e| format!("Failed reading captured WAV file: {e}"))?;
    let file_size_bytes = wav_bytes.len() as u64;
    if file_size_bytes == 0 {
        return Err("Captured WAV file is empty.".to_string());
    }
    if file_size_bytes > MAX_IR_BYTES {
        return Err(format!(
            "WAV file ({:.2} MiB) exceeds the 25 MiB Mixing Vault upload limit. Try a shorter tail or lower sample rate.",
            file_size_bytes as f64 / (1024.0 * 1024.0)
        ));
    }

    let base = normalize_base_url(base_url);
    let filename = ensure_wav_filename(&req.filename);
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("Failed initializing upload client: {e}"))?;

    // Step 1 — Request Presigned Upload URL
    let presign_payload = PresignRequest {
        filename,
        sample_rate: req.sample_rate,
        channels: req.channels,
        file_size_bytes,
    };

    let presign_resp = client
        .post(format!("{base}/api/irs/presign"))
        .bearer_auth(auth_token.trim())
        .json(&presign_payload)
        .send()
        .await
        .map_err(|e| format!("Could not reach The Mixing Vault: {e}"))?;

    if presign_resp.status().as_u16() == 401 || presign_resp.status().as_u16() == 403 {
        return Err("Your Mixing Vault session expired. Please sign in again in Settings.".to_string());
    }
    if !presign_resp.status().is_success() {
        let status = presign_resp.status();
        let body = presign_resp.text().await.unwrap_or_default();
        return Err(format!("Upload preparation failed (HTTP {status}): {body}"));
    }

    let presign: PresignResponse = presign_resp
        .json()
        .await
        .map_err(|e| format!("Invalid presign response JSON: {e}"))?;

    // Step 2 — Upload raw 24-bit PCM WAV to Cloudflare R2
    let upload_resp = client
        .put(&presign.upload_url)
        .header("Content-Type", "audio/wav")
        .body(wav_bytes)
        .send()
        .await
        .map_err(|e| format!("R2 upload failed: {e}"))?;

    if !upload_resp.status().is_success() {
        let status = upload_resp.status();
        let body = upload_resp.text().await.unwrap_or_default();
        return Err(format!("Audio upload failed (HTTP {status}): {body}"));
    }

    // Step 3 — Finalize Metadata Record
    let finalize_payload = FinalizeIrRequest {
        id: presign.ir_id.clone(),
        name: req.name.trim().to_string(),
        source_plugin: req.source_plugin.trim().to_string(),
        description: req.description.trim().to_string(),
        rt60_seconds: req.rt60_seconds,
        sample_rate: req.sample_rate,
        channels: req.channels,
        r2_key: presign.r2_key.clone(),
        file_size_bytes,
        tags: req
            .tags
            .into_iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect(),
    };

    let finalize_resp = client
        .post(format!("{base}/api/irs"))
        .bearer_auth(auth_token.trim())
        .json(&finalize_payload)
        .send()
        .await
        .map_err(|e| format!("Could not save impulse response details: {e}"))?;

    if finalize_resp.status().as_u16() == 401 || finalize_resp.status().as_u16() == 403 {
        return Err("Your Mixing Vault session expired. Please sign in again in Settings.".to_string());
    }
    if !finalize_resp.status().is_success() {
        let status = finalize_resp.status();
        let body = finalize_resp.text().await.unwrap_or_default();
        return Err(format!("Saving impulse response failed (HTTP {status}): {body}"));
    }

    Ok(PublishIrResponse {
        ir_id: presign.ir_id,
        r2_key: presign.r2_key,
        api_base_url: base,
    })
}
