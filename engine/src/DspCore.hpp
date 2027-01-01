#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace vault::dsp {

enum class CaptureMethod {
    LogSineSweep,
    DiracImpulse
};

struct SweepConfig {
    double sampleRate = 48000.0;
    double durationSeconds = 5.0;
    double fStart = 20.0;
    double fEnd = 20000.0;
    double amplitude = 0.7079457843841379; // -3 dBFS headroom during excitation
    double fadeMs = 10.0;
};

struct CapturePostProcessConfig {
    double sampleRate = 48000.0;
    double onsetThresholdDb = -60.0;
    double tailThresholdDb = -80.0;
    double tailFadeMs = 30.0;
    double targetPeakDb = -0.3;
    int preRollSamples = 16;
    std::size_t waveformPeakBins = 240;
};

struct Rt60Result {
    double rt60Seconds = 0.0;
    std::string method = "T30"; // "T30", "T20", "T10", or "fallback"
    double rSquared = 0.0;
};

struct ProcessedIrResult {
    std::vector<std::vector<double>> channels; // trimmed & normalized
    double sampleRate = 48000.0;
    double durationSeconds = 0.0;
    double peakDb = -0.3;
    Rt60Result rt60;
    std::vector<float> waveformPeaks; // [0..1] normalized peak envelope
    std::size_t trimmedStartSamples = 0;
    std::size_t trimmedEndSamples = 0;
};

struct WavWriteResult {
    std::uint64_t fileSizeBytes = 0;
    bool ok = false;
    std::string error;
};

// Pure C++20 radix-2 FFT (double precision)
std::size_t nextPowerOfTwo(std::size_t n);
void fftInPlace(std::vector<double>& real, std::vector<double>& imag, bool inverse);

// Farina log sine sweep excitation and matched inverse filter.
// CRITICAL: Inverse amplitude envelope increases at +6 dB/oct along the forward sweep via:
//   env(t) = exp((t / T - 1.0) * ln(f2 / f1))
// Weight the forward sweep x(t) * env(t) FIRST, then time-reverse into inverse[N - 1 - i].
double farinaInverseEnvelope(double t, double T, double f1, double f2);
std::vector<double> generateLogSineSweep(const SweepConfig& cfg);
std::vector<double> generateFarinaInverseFilter(const SweepConfig& cfg);
std::vector<double> generateDiracImpulse(std::size_t lengthSamples, double amplitude = 0.9);

// Linear FFT convolution (double precision)
std::vector<double> convolveLinear(const std::vector<double>& a, const std::vector<double>& b);

// Deconvolve a recorded sweep response with the Farina inverse filter.
// Returns the causal impulse response starting at index 0 (corresponding to linear conv index N_sweep - 1).
std::vector<double> deconvolveSweep(
    const std::vector<double>& recorded,
    const std::vector<double>& inverseFilter,
    std::size_t sweepLengthSamples,
    double calibrationScale = 1.0
);

// Calibration factor so deconvolveSweep(sweep, inverse, sweep.size(), cal) has unit peak (1.0).
double computeSweepCalibrationScale(const SweepConfig& cfg);

// Latency compensation: drop `latencySamples` from the start of each recorded channel.
void compensateLatency(std::vector<std::vector<double>>& channels, std::size_t latencySamples);

// Schroeder backward integration RT60 estimator (T30 -> T20 -> T10 fallback).
Rt60Result estimateSchroederRt60(const std::vector<std::vector<double>>& irChannels, double sampleRate);

// Full post-processing pipeline: auto-trim onset, trim tail below -80 dBFS + 30ms exp fade-out,
// peak normalize to -0.3 dBFS, compute Schroeder RT60, extract waveform peaks.
ProcessedIrResult postProcessIr(
    const std::vector<std::vector<double>>& rawIrChannels,
    const CapturePostProcessConfig& cfg
);

// Write 24-bit uncompressed PCM RIFF/WAVE file (little-endian).
WavWriteResult writeWav24BitPcm(
    const std::string& path,
    const std::vector<std::vector<double>>& channels,
    double sampleRate
);

// dB helpers
double linearToDb(double linear);
double dbToLinear(double db);

} // namespace vault::dsp
