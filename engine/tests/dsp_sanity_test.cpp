#include "DspCore.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <numbers>
#include <string>
#include <vector>

namespace {

int failures = 0;

void check(bool condition, const std::string& label, const std::string& detail = "") {
    if (condition) {
        std::cout << "[PASS] " << label;
        if (!detail.empty()) std::cout << " (" << detail << ")";
        std::cout << '\n';
    } else {
        ++failures;
        std::cerr << "[FAIL] " << label;
        if (!detail.empty()) std::cerr << " (" << detail << ")";
        std::cerr << '\n';
    }
}

std::vector<double> synthesizeExponentialReverbIr(double sampleRate, double targetRt60Sec, double durationSec) {
    const std::size_t n = static_cast<std::size_t>(std::llround(sampleRate * durationSec));
    std::vector<double> ir(n, 0.0);
    // Direct sound spike at index 0
    ir[0] = 1.0;

    // Deterministic pseudo-random velvet-like noise tail with exact exponential -60 dB decay at targetRt60Sec
    const double alpha = std::log(1000.0) / targetRt60Sec; // e^(-alpha * RT60) = 1/1000 (-60 dB)
    std::uint64_t state = 0x517cc1b727220a95ULL;
    for (std::size_t i = 1; i < n; ++i) {
        state = state * 6364136223846793005ULL + 1442695040888963407ULL;
        const double uniform = (static_cast<double>((state >> 11) & 0x1FFFFFFFFFFFFFULL) / static_cast<double>(1ULL << 53)) * 2.0 - 1.0;
        const double t = static_cast<double>(i) / sampleRate;
        ir[i] = 0.25 * uniform * std::exp(-alpha * t);
    }
    return ir;
}

} // namespace

int main() {
    std::cout << "=== Vault IR Companion C++ DSP Sanity Test ===\n";

    // 1. Verify Farina inverse filter envelope sign (+6 dB/oct increasing over time)
    {
        const double T = 5.0;
        const double f1 = 20.0;
        const double f2 = 20000.0;
        const double envStart = vault::dsp::farinaInverseEnvelope(0.0, T, f1, f2);
        const double envMid = vault::dsp::farinaInverseEnvelope(T * 0.5, T, f1, f2);
        const double envEnd = vault::dsp::farinaInverseEnvelope(T, T, f1, f2);

        check(std::abs(envStart - (f1 / f2)) < 1e-9, "Farina envelope at t=0 equals f1/f2 (-60 dB)",
              "env=" + std::to_string(envStart));
        check(std::abs(envEnd - 1.0) < 1e-9, "Farina envelope at t=T equals 1.0 (0 dB)",
              "env=" + std::to_string(envEnd));
        check(envStart < envMid && envMid < envEnd, "Farina envelope increases monotonically (+6 dB/oct)",
              "start=" + std::to_string(envStart) + ", mid=" + std::to_string(envMid) + ", end=" + std::to_string(envEnd));
    }

    // 2. Round-trip Farina sweep deconvolution + latency compensation + RT60 accuracy
    {
        const double sr = 48000.0;
        const double targetRt60 = 1.80;
        const int simulatedLatency = 256;

        vault::dsp::SweepConfig cfg;
        cfg.sampleRate = sr;
        cfg.durationSeconds = 2.0; // Fast CI sweep; identical math to 5s/10s
        cfg.fStart = 20.0;
        cfg.fEnd = 20000.0;
        cfg.amplitude = 0.7079457843841379;
        cfg.fadeMs = 10.0;

        const auto sweep = vault::dsp::generateLogSineSweep(cfg);
        const auto inv = vault::dsp::generateFarinaInverseFilter(cfg);
        const double cal = vault::dsp::computeSweepCalibrationScale(cfg);
        const auto synthIr = synthesizeExponentialReverbIr(sr, targetRt60, 2.5);

        // Convolve sweep with synthetic reverb IR (simulating plugin processing)
        auto wet = vault::dsp::convolveLinear(sweep, synthIr);

        // Prepend simulated plugin latency
        wet.insert(wet.begin(), simulatedLatency, 0.0);

        // Compensate latency
        std::vector<std::vector<double>> stereo = { wet, wet };
        vault::dsp::compensateLatency(stereo, static_cast<std::size_t>(simulatedLatency));

        // Deconvolve
        std::vector<std::vector<double>> rawIr = {
            vault::dsp::deconvolveSweep(stereo[0], inv, sweep.size(), cal),
            vault::dsp::deconvolveSweep(stereo[1], inv, sweep.size(), cal)
        };

        // Check direct spike landed near index 0 and sidelobe flatness
        const double peakAt0 = std::abs(rawIr[0][0]);
        check(peakAt0 > 0.85 && peakAt0 < 1.15, "Deconvolved direct impulse aligned at sample 0",
              "peak[0]=" + std::to_string(peakAt0));

        // Post-process (auto-trim onset/tail, -80 dB fade, -0.3 dBFS norm, Schroeder RT60)
        vault::dsp::CapturePostProcessConfig postCfg;
        postCfg.sampleRate = sr;
        postCfg.targetPeakDb = -0.3;
        postCfg.tailFadeMs = 30.0;
        postCfg.tailThresholdDb = -80.0;
        postCfg.waveformPeakBins = 128;

        const auto processed = vault::dsp::postProcessIr(rawIr, postCfg);
        const double rt60ErrorPct = std::abs(processed.rt60.rt60Seconds - targetRt60) / targetRt60 * 100.0;

        check(std::abs(processed.peakDb - (-0.3)) < 0.05, "Peak normalized to -0.3 dBFS",
              "peakDb=" + std::to_string(processed.peakDb));
        check(rt60ErrorPct < 5.0, "Schroeder RT60 accurate within 5%",
              "measured=" + std::to_string(processed.rt60.rt60Seconds) + "s (" + processed.rt60.method +
              "), target=" + std::to_string(targetRt60) + "s, err=" + std::to_string(rt60ErrorPct) + "%");
        check(processed.waveformPeaks.size() == 128, "Waveform peak envelope extracted (128 bins)");

        // 3. Verify 24-bit PCM WAV writer header & size
        const auto tmpPath = (std::filesystem::temp_directory_path() / "vault_dsp_sanity.wav").string();
        const auto wavRes = vault::dsp::writeWav24BitPcm(tmpPath, processed.channels, sr);
        const std::uint64_t expectedBytes = 44u + static_cast<std::uint64_t>(processed.channels[0].size()) * 2u * 3u;
        check(wavRes.ok && wavRes.fileSizeBytes == expectedBytes, "24-bit PCM WAV written with exact byte count",
              "bytes=" + std::to_string(wavRes.fileSizeBytes));

        std::ifstream in(tmpPath, std::ios::binary);
        char riff[4] = {};
        in.read(riff, 4);
        in.seekg(34);
        std::uint16_t bps = 0;
        in.read(reinterpret_cast<char*>(&bps), 2);
        in.close();
        check(std::string(riff, 4) == "RIFF" && bps == 24, "WAV header specifies RIFF and 24 bits/sample");

        std::error_code ec;
        std::filesystem::remove(tmpPath, ec);
    }

    // 4. Flatness sanity: deconvolving sweep with itself gives flat magnitude across spectrum
    {
        const double sr = 48000.0;
        vault::dsp::SweepConfig cfg;
        cfg.sampleRate = sr;
        cfg.durationSeconds = 1.0;
        const auto sweep = vault::dsp::generateLogSineSweep(cfg);
        const auto inv = vault::dsp::generateFarinaInverseFilter(cfg);
        const double cal = vault::dsp::computeSweepCalibrationScale(cfg);
        const auto ir = vault::dsp::deconvolveSweep(sweep, inv, sweep.size(), cal);

        const std::size_t nFft = vault::dsp::nextPowerOfTwo(std::min<std::size_t>(ir.size(), 8192));
        std::vector<double> re(nFft, 0.0), im(nFft, 0.0);
        for (std::size_t i = 0; i < std::min(ir.size(), nFft); ++i) re[i] = ir[i];
        vault::dsp::fftInPlace(re, im, false);

        auto magDbAt = [&](double hz) {
            const std::size_t bin = static_cast<std::size_t>(std::llround(hz * nFft / sr));
            const double mag = std::hypot(re[bin], im[bin]);
            return vault::dsp::linearToDb(mag);
        };
        const double db100 = magDbAt(100.0);
        const double db1k = magDbAt(1000.0);
        const double db10k = magDbAt(10000.0);
        const double spreadDb = std::max({ std::abs(db100 - db1k), std::abs(db10k - db1k) });
        check(spreadDb < 2.0, "Farina self-deconvolution frequency response is flat (< 2 dB from 100 Hz to 10 kHz)",
              "100Hz=" + std::to_string(db100) + "dB, 1kHz=" + std::to_string(db1k) + "dB, 10kHz=" + std::to_string(db10k) + "dB");
    }

    std::cout << (failures == 0 ? "\nALL DSP TESTS PASSED\n" : "\nDSP TESTS FAILED\n");
    return failures == 0 ? 0 : 1;
}
