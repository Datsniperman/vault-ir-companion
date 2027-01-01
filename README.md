# Vault IR Companion

Cross-platform (**Windows / macOS**) VST3 & AU reverb impulse response capture companion for **The Mixing Vault** (`mixingvault.com`).

Load any installed reverb plugin lazily (no slow DAW startup scan), tweak its native GUI editor, capture an impulse response offline (faster than real-time), audition it immediately with Web Audio `ConvolverNode`, and either save a 24-bit PCM `.wav` for **Waves IR Live** or publish straight to The Mixing Vault via Cloudflare R2.

---

## Architecture

- **Frontend (`src/`):** React 18 + TypeScript + Tailwind CSS (dark monochrome editorial studio aesthetic)
- **Desktop Shell (`src-tauri/`):** Tauri v2 (Rust) — instant filesystem + `moduleinfo.json` / `Info.plist` discovery (`<200 ms`), metadata caching, drag-and-drop custom bundles, `mixingvault://` deep-link auth, and 3-step R2 publishing
- **Audio/DSP Engine (`engine/`):** Standalone C++20 / CMake binary built with **JUCE 8** (`FetchContent`) communicating with Tauri via newline-delimited JSON-RPC over `stdin`/`stdout`
- **DSP Core (`engine/src/DspCore.*`):** Pure C++20 radix-2 double-precision FFT, Farina log sine sweep (`+6 dB/oct` inverse envelope: `exp((t/T - 1.0) * ln(f2/f1))`), Dirac impulse, latency compensation, auto-trim onset/tail (`-80 dBFS` + 30 ms exponential fade-out), `-0.3 dBFS` peak normalization, Schroeder RT60 (`T30` / `T20` / `T10`), and 24-bit uncompressed PCM `.wav` writer

---

## Prerequisites (for local native build)

- **Node.js** 20+
- **Rust** stable (`rustup`)
- **CMake** 3.22+
- **Windows:** Visual Studio 2022 Build Tools (Desktop C++ workload) + WebView2
- **macOS:** Xcode Command Line Tools (`xcode-select --install`)

---

## Build & Verify

### 1. Standalone C++ DSP Sanity Test (No JUCE download required)
```bash
cmake -S engine -B engine/build-test -DVAULT_BUILD_TESTS=ON -DVAULT_BUILD_SIDECAR=OFF
cmake --build engine/build-test --config Release
ctest --test-dir engine/build-test -C Release --output-on-failure
```

### 2. Build JUCE Sidecar & Copy into Tauri Binaries
```bash
cmake -S engine -B engine/build -DCMAKE_BUILD_TYPE=Release -DVAULT_COPY_TO_TAURI_BINARIES=ON
cmake --build engine/build --config Release --parallel
ctest --test-dir engine/build -C Release --output-on-failure
```

*(Tip: Pass `-DJUCE_PATH=/path/to/JUCE` if you already have a local JUCE checkout.)*

### 3. Frontend Checks
```bash
npm install
npm run typecheck
npm test
npm run build
```

### 4. Tauri v2 Desktop App
```bash
npm run tauri:dev      # Development shell
npm run tauri:build    # Production installer/bundle
```

---

## Sidecar JSON-RPC Protocol

All messages are single-line JSON objects delimited by `\n` over `stdin` / `stdout` (diagnostics go to `stderr`).

| Command | Description |
| --- | --- |
| `{"id": 1, "cmd": "ping"}` | Health & platform check |
| `{"id": 2, "cmd": "load_plugin", "path": "..."}` | Lazy-load `.vst3` / `.component` in JUCE |
| `{"id": 3, "cmd": "open_editor"}` | Open/focus native `AudioProcessorEditor` window |
| `{"id": 4, "cmd": "capture_ir", "method": "sweep", "sweep_seconds": 5, "tail_seconds": 5, "sample_rate": 48000, "channels": 2, "channel_mode": "stereo"}` | Offline capture, deconvolution, RT60, 24-bit WAV output |
| `{"id": 5, "cmd": "unload_plugin"}` | Close editor and release plugin |
| `{"id": 6, "cmd": "quit"}` | Graceful shutdown |

---

## Mixing Vault API Contract

Configurable API Base URL in **Settings** (`https://mixingvault.com`, `https://beta.mixingvault.com`, `http://localhost:3000`).

1. **Auth:** Deep link `mixingvault://auth?token=<jwt>` (via `tauri-plugin-deep-link`) or manual paste of 30-day scoped PAT (`token_type: 'desktop_pat'`, `scope: 'desktop:ir'`). Sent as `Authorization: Bearer <token>`.
2. **Presign:** `POST /api/irs/presign` `{ filename, sample_rate, channels, file_size_bytes }` → `{ ir_id, upload_url, r2_key }` (max `26,214,400` bytes / 25 MiB).
3. **Upload:** `PUT <upload_url>` with raw 24-bit PCM `.wav` bytes and `Content-Type: audio/wav`.
4. **Finalize:** `POST /api/irs` `{ id, name, source_plugin, description, rt60_seconds, sample_rate, channels, r2_key, file_size_bytes, tags }`.

---

## Automated CI Builds

Every push triggers `.github/workflows/build.yml` on both **Windows x64** and **macOS arm64**, verifying:
- CMake JUCE sidecar compilation
- C++ `dsp_sanity_test` (Farina `+6 dB/oct` sign, flatness, latency comp, RT60 accuracy, 24-bit WAV writer)
- TypeScript typecheck, Vitest unit tests, and Vite production build
- Tauri v2 desktop compilation
