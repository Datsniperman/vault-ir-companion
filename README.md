# Vault IR Companion

Capture studio-grade 24-bit impulse responses from any **VST3** (Windows / macOS) or **AU** (macOS) reverb plugin — faster than real-time — and save them for **Waves IR Live** / your DAW or publish directly to **The Mixing Vault** (`mixingvault.com`).

[**Download Latest Release (Windows & macOS)**](https://github.com/Datsniperman/vault-ir-companion/releases/latest)

---

## Highlights

- **Instant Plugin Browser:** Opens in milliseconds with zero DAW startup scanning. Drag and drop custom `.vst3` / `.component` bundles anytime, filter with **`REVERBS`**, and fuzzy-search by plugin or vendor.
- **Native WaveShell Unwrapping:** Automatically detects Waves `WaveShell*` bundles and unwraps all sub-plugins in parallel isolated workers with live streaming progress and cached direct loading (`H-Reverb`, `Abbey Road Plates`, `RVerb`, `TrueVerb`, and more).
- **Native Plugin GUI Hosting:** Click any plugin to open its native editor window and dial in your exact preset before capturing.
- **Offline Faster-Than-Real-Time Capture:** Farina logarithmic sine sweep (`20 Hz–20 kHz`) or Dirac impulse, automatic latency compensation, `-80 dBFS` tail trim with a `30 ms` exponential fade-out, `-0.3 dBFS` peak normalization, and Schroeder RT60 (`T30` / `T20` / `T10`).
- **Instant Audition:** Built-in Web Audio `ConvolverNode` with dry Vocal, Snare, and Guitar test loops (plus local `.wav` override) and an equal-power Wet/Dry slider.
- **One-Click Mixing Vault Sign-In:** Browser-based sign-in via `mixingvault://auth` deep link (manual token fallback tucked cleanly under *Settings → Advanced*).
- **Verified In-App Updates:** Automatic startup check with a fullscreen **Update Now / Not Now** prompt, SHA-256 checksum verification, and CI-gated release publishing.

---

## First Launch Notes

Current releases are unsigned:
- **Windows:** If SmartScreen prompts, click **More info → Run anyway**.
- **macOS (Apple Silicon):** Move `Vault IR Companion.app` into `/Applications`, then right-click → **Open** (or run `xattr -cr "/Applications/Vault IR Companion.app"`).

---

## Building from Source

### Prerequisites
- **Node.js** 20+
- **Rust** stable (`rustup`)
- **CMake** 3.22+
- **Windows:** Visual Studio 2022 Build Tools (Desktop C++) + WebView2
- **macOS:** Xcode Command Line Tools

### Steps
```bash
# 1. Build the C++20 JUCE 8 sidecar & run DSP round-trip sanity tests
cmake -S engine -B engine/build -DCMAKE_BUILD_TYPE=Release -DVAULT_COPY_TO_TAURI_BINARIES=ON
cmake --build engine/build --config Release --parallel
ctest --test-dir engine/build -C Release --output-on-failure

# 2. Verify frontend & launch/build Tauri v2 desktop app
npm install
npm run typecheck
npm test
npm run build
npm run tauri:dev      # or: npm run tauri:build
```

### Architecture
- `src/` — React 18 + TypeScript + Tailwind CSS desktop interface & Web Audio auditioner
- `src-tauri/` — Tauri v2 (Rust) shell, instant filesystem discovery, WaveShell worker pool, OTA updater, and Mixing Vault API client
- `engine/` — Standalone C++20 / CMake JUCE 8 sidecar (`DspCore`, `PluginHost`, JSON-RPC over `stdin`/`stdout`, and `dsp_sanity_test`)
- `.github/workflows/build.yml` — Cross-platform Windows x64 + macOS arm64 builds, tests, and CI-gated OTA release publishing with SHA-256 `latest.json`
