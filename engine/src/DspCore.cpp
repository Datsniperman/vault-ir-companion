#include "DspCore.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <limits>
#include <numbers>

namespace vault::dsp {

namespace {
constexpr double kTwoPi = 2.0 * std::numbers::pi_v<double>;
constexpr double kMinEnergy = 1e-30;
constexpr double kMinAmp = 1e-12;

void writeLeU16(std::ofstream& out, std::uint16_t v) {
    char b[2] = {
        static_cast<char>(v & 0xFF),
        static_cast<char>((v >> 8) & 0xFF)
    };
    out.write(b, 2);
}

void writeLeU32(std::ofstream& out, std::uint32_t v) {
    char b[4] = {
        static_cast<char>(v & 0xFF),
        static_cast<char>((v >> 8) & 0xFF),
        static_cast<char>((v >> 16) & 0xFF),
        static_cast<char>((v >> 24) & 0xFF)
    };
    out.write(b, 4);
}

struct RegressionResult {
    bool valid = false;
    double slope = 0.0;
    double rSquared = 0.0;
};

RegressionResult fitEdcSegment(
    const std::vector<double>& edcDb,
    double sampleRate,
    double topDb,
    double bottomDb
) {
    std::size_t startIdx = edcDb.size();
    std::size_t endIdx = edcDb.size();

    for (std::size_t i = 0; i < edcDb.size(); ++i) {
        if (startIdx == edcDb.size() && edcDb[i] <= topDb) {
            startIdx = i;
        }
        if (startIdx != edcDb.size() && edcDb[i] <= bottomDb) {
            endIdx = i;
            break;
        }
    }

    if (startIdx >= endIdx || (endIdx - startIdx) < 16) {
        return {};
    }

    const double n = static_cast<double>(endIdx - startIdx);
    double sumX = 0.0;
    double sumY = 0.0;
    double sumXX = 0.0;
    double sumXY = 0.0;

    for (std::size_t i = startIdx; i < endIdx; ++i) {
        const double x = static_cast<double>(i - startIdx) / sampleRate;
        const double y = edcDb[i];
        sumX += x;
        sumY += y;
        sumXX += x * x;
        sumXY += x * y;
    }

    const double denom = n * sumXX - sumX * sumX;
    if (std::abs(denom) < 1e-18) {
        return {};
    }

    const double slope = (n * sumXY - sumX * sumY) / denom;
    if (slope >= -1e-6) {
        return {}; // Decay must have a negative slope
    }

    const double meanY = sumY / n;
    const double intercept = (sumY - slope * sumX) / n;
    double ssTot = 0.0;
    double ssRes = 0.0;
    for (std::size_t i = startIdx; i < endIdx; ++i) {
        const double x = static_cast<double>(i - startIdx) / sampleRate;
        const double y = edcDb[i];
        const double yHat = slope * x + intercept;
        ssTot += (y - meanY) * (y - meanY);
        ssRes += (y - yHat) * (y - yHat);
    }

    const double r2 = ssTot > 1e-18 ? std::clamp(1.0 - (ssRes / ssTot), 0.0, 1.0) : 0.0;
    return { true, slope, r2 };
}

} // namespace

double linearToDb(double linear) {
    return 20.0 * std::log10(std::max(std::abs(linear), kMinAmp));
}

double dbToLinear(double db) {
    return std::pow(10.0, db / 20.0);
}

std::size_t nextPowerOfTwo(std::size_t n) {
    if (n <= 1) return 1;
    std::size_t p = 1;
    while (p < n) {
        p <<= 1;
    }
    return p;
}

void fftInPlace(std::vector<double>& real, std::vector<double>& imag, bool inverse) {
    const std::size_t n = real.size();
    if (n <= 1 || imag.size() != n) return;

    // Bit-reversal permutation
    for (std::size_t i = 1, j = 0; i < n; ++i) {
        std::size_t bit = n >> 1;
        for (; j & bit; bit >>= 1) {
            j ^= bit;
        }
        j ^= bit;
        if (i < j) {
            std::swap(real[i], real[j]);
            std::swap(imag[i], imag[j]);
        }
    }

    // Iterative Cooley-Tukey butterflies
    for (std::size_t len = 2; len <= n; len <<= 1) {
        const double angle = (inverse ? 1.0 : -1.0) * kTwoPi / static_cast<double>(len);
        const double wLenR = std::cos(angle);
        const double wLenI = std::sin(angle);

        for (std::size_t i = 0; i < n; i += len) {
            double wR = 1.0;
            double wI = 0.0;
            const std::size_t half = len >> 1;
            for (std::size_t j = 0; j < half; ++j) {
                const std::size_t uIdx = i + j;
                const std::size_t vIdx = uIdx + half;
                const double uR = real[uIdx];
                const double uI = imag[uIdx];
                const double vR = real[vIdx] * wR - imag[vIdx] * wI;
                const double vI = real[vIdx] * wI + imag[vIdx] * wR;

                real[uIdx] = uR + vR;
                imag[uIdx] = uI + vI;
                real[vIdx] = uR - vR;
                imag[vIdx] = uI - vI;

                const double nextWR = wR * wLenR - wI * wLenI;
                wI = wR * wLenI + wI * wLenR;
                wR = nextWR;
            }
        }
    }

    if (inverse) {
        const double invN = 1.0 / static_cast<double>(n);
        for (std::size_t i = 0; i < n; ++i) {
            real[i] *= invN;
            imag[i] *= invN;
        }
    }
}

double farinaInverseEnvelope(double t, double T, double f1, double f2) {
    // Amplitude envelope increases at +6 dB/oct along the forward sweep from f1/f2 (at t=0, f1)
    // to 1.0 (at t=T, f2). DO NOT invert the sign: (t / T - 1.0) * ln(f2 / f1).
    return std::exp((t / T - 1.0) * std::log(f2 / f1));
}

std::vector<double> generateLogSineSweep(const SweepConfig& cfg) {
    const std::size_t numSamples = static_cast<std::size_t>(std::llround(cfg.sampleRate * cfg.durationSeconds));
    if (numSamples == 0) return {};

    const double f1 = std::max(1.0, cfg.fStart);
    const double nyquistSafe = 0.48 * cfg.sampleRate;
    const double f2 = std::min(cfg.fEnd, nyquistSafe);
    const double T = static_cast<double>(numSamples) / cfg.sampleRate;
    const double R = std::log(f2 / f1);
    const std::size_t fadeSamples = std::min(
        numSamples / 4,
        static_cast<std::size_t>(std::llround(cfg.fadeMs * 0.001 * cfg.sampleRate))
    );

    std::vector<double> sweep(numSamples, 0.0);
    for (std::size_t i = 0; i < numSamples; ++i) {
        const double t = static_cast<double>(i) / cfg.sampleRate;
        const double phase = (kTwoPi * f1 * T / R) * (std::exp((t / T) * R) - 1.0);
        double sample = cfg.amplitude * std::sin(phase);

        if (fadeSamples > 0) {
            if (i < fadeSamples) {
                const double u = static_cast<double>(i) / static_cast<double>(fadeSamples);
                sample *= 0.5 * (1.0 - std::cos(std::numbers::pi_v<double> * u));
            } else if (i >= numSamples - fadeSamples) {
                const double u = static_cast<double>(numSamples - 1 - i) / static_cast<double>(fadeSamples);
                sample *= 0.5 * (1.0 - std::cos(std::numbers::pi_v<double> * u));
            }
        }
        sweep[i] = sample;
    }

    return sweep;
}

std::vector<double> generateFarinaInverseFilter(const SweepConfig& cfg) {
    const auto sweep = generateLogSineSweep(cfg);
    const std::size_t numSamples = sweep.size();
    if (numSamples == 0) return {};

    const double f1 = std::max(1.0, cfg.fStart);
    const double nyquistSafe = 0.48 * cfg.sampleRate;
    const double f2 = std::min(cfg.fEnd, nyquistSafe);
    const double T = static_cast<double>(numSamples) / cfg.sampleRate;

    std::vector<double> inverse(numSamples, 0.0);
    for (std::size_t i = 0; i < numSamples; ++i) {
        const double t = static_cast<double>(i) / cfg.sampleRate;
        const double env = farinaInverseEnvelope(t, T, f1, f2);
        // Weight the forward sweep at +6 dB/oct (f1 attenuated by f1/f2, f2 at 0 dB), THEN time-reverse.
        inverse[numSamples - 1 - i] = sweep[i] * env;
    }

    return inverse;
}

std::vector<double> generateDiracImpulse(std::size_t lengthSamples, double amplitude) {
    std::vector<double> impulse(lengthSamples, 0.0);
    if (!impulse.empty()) {
        impulse[0] = amplitude;
    }
    return impulse;
}

std::vector<double> convolveLinear(const std::vector<double>& a, const std::vector<double>& b) {
    if (a.empty() || b.empty()) return {};
    const std::size_t outLen = a.size() + b.size() - 1;
    const std::size_t fftSize = nextPowerOfTwo(outLen);

    std::vector<double> aR(fftSize, 0.0), aI(fftSize, 0.0);
    std::vector<double> bR(fftSize, 0.0), bI(fftSize, 0.0);
    std::copy(a.begin(), a.end(), aR.begin());
    std::copy(b.begin(), b.end(), bR.begin());

    fftInPlace(aR, aI, false);
    fftInPlace(bR, bI, false);

    for (std::size_t i = 0; i < fftSize; ++i) {
        const double r = aR[i] * bR[i] - aI[i] * bI[i];
        const double im = aR[i] * bI[i] + aI[i] * bR[i];
        aR[i] = r;
        aI[i] = im;
    }

    fftInPlace(aR, aI, true);
    aR.resize(outLen);
    return aR;
}

std::vector<double> deconvolveSweep(
    const std::vector<double>& recorded,
    const std::vector<double>& inverseFilter,
    std::size_t sweepLengthSamples,
    double calibrationScale
) {
    if (recorded.empty() || inverseFilter.empty() || sweepLengthSamples == 0) {
        return {};
    }

    auto full = convolveLinear(recorded, inverseFilter);
    const std::size_t directIdx = sweepLengthSamples - 1;
    if (directIdx >= full.size()) {
        return {};
    }

    std::vector<double> ir(full.size() - directIdx);
    for (std::size_t i = 0; i < ir.size(); ++i) {
        ir[i] = full[directIdx + i] * calibrationScale;
    }
    return ir;
}

double computeSweepCalibrationScale(const SweepConfig& cfg) {
    const auto sweep = generateLogSineSweep(cfg);
    const auto inv = generateFarinaInverseFilter(cfg);
    if (sweep.empty() || inv.empty()) return 1.0;

    const auto selfConv = convolveLinear(sweep, inv);
    const std::size_t peakIdx = sweep.size() - 1;
    if (peakIdx >= selfConv.size()) return 1.0;

    const double peak = std::abs(selfConv[peakIdx]);
    return peak > kMinAmp ? (1.0 / peak) : 1.0;
}

void compensateLatency(std::vector<std::vector<double>>& channels, std::size_t latencySamples) {
    if (latencySamples == 0) return;
    for (auto& ch : channels) {
        if (latencySamples >= ch.size()) {
            ch.clear();
        } else {
            ch.erase(ch.begin(), ch.begin() + static_cast<std::ptrdiff_t>(latencySamples));
        }
    }
}

Rt60Result estimateSchroederRt60(const std::vector<std::vector<double>>& irChannels, double sampleRate) {
    if (irChannels.empty() || irChannels[0].empty() || sampleRate <= 0.0) {
        return { 0.0, "fallback", 0.0 };
    }

    std::size_t length = 0;
    for (const auto& ch : irChannels) {
        length = std::max(length, ch.size());
    }
    if (length < 32) {
        return { 0.0, "fallback", 0.0 };
    }

    // Sum energy across all channels for a robust stereo/mono Schroeder curve
    std::vector<double> energy(length, 0.0);
    for (const auto& ch : irChannels) {
        for (std::size_t i = 0; i < ch.size(); ++i) {
            energy[i] += ch[i] * ch[i];
        }
    }

    // Backward cumulative integration
    std::vector<double> edc(length, 0.0);
    double running = 0.0;
    for (std::size_t i = length; i-- > 0;) {
        running += energy[i];
        edc[i] = running;
    }

    const double totalEnergy = std::max(edc[0], kMinEnergy);
    std::vector<double> edcDb(length, 0.0);
    for (std::size_t i = 0; i < length; ++i) {
        edcDb[i] = 10.0 * std::log10(std::max(edc[i], kMinEnergy) / totalEnergy);
    }

    // Standard ISO 3382 precedence: T30 (-5..-35 dB) -> T20 (-5..-25 dB) -> T10 (-5..-15 dB)
    const auto t30 = fitEdcSegment(edcDb, sampleRate, -5.0, -35.0);
    if (t30.valid && t30.rSquared >= 0.85) {
        return { -60.0 / t30.slope, "T30", t30.rSquared };
    }

    const auto t20 = fitEdcSegment(edcDb, sampleRate, -5.0, -25.0);
    if (t20.valid && t20.rSquared >= 0.80) {
        return { -60.0 / t20.slope, "T20", t20.rSquared };
    }

    const auto t10 = fitEdcSegment(edcDb, sampleRate, -5.0, -15.0);
    if (t10.valid) {
        return { -60.0 / t10.slope, "T10", t10.rSquared };
    }

    if (t30.valid) return { -60.0 / t30.slope, "T30", t30.rSquared };
    if (t20.valid) return { -60.0 / t20.slope, "T20", t20.rSquared };

    return { static_cast<double>(length) / sampleRate, "fallback", 0.0 };
}

ProcessedIrResult postProcessIr(
    const std::vector<std::vector<double>>& rawIrChannels,
    const CapturePostProcessConfig& cfg
) {
    ProcessedIrResult result;
    result.sampleRate = cfg.sampleRate;

    if (rawIrChannels.empty()) return result;

    std::size_t maxLen = 0;
    double rawPeak = 0.0;
    for (const auto& ch : rawIrChannels) {
        maxLen = std::max(maxLen, ch.size());
        for (double s : ch) {
            rawPeak = std::max(rawPeak, std::abs(s));
        }
    }

    if (maxLen == 0 || rawPeak < kMinAmp) {
        result.channels.assign(rawIrChannels.size(), std::vector<double>(64, 0.0));
        result.peakDb = -120.0;
        result.waveformPeaks.assign(cfg.waveformPeakBins, 0.0f);
        return result;
    }

    // Measure thresholds relative to peak so quiet captures still trim cleanly.
    const double onsetLinear = rawPeak * dbToLinear(cfg.onsetThresholdDb);
    const double tailLinear = rawPeak * dbToLinear(cfg.tailThresholdDb);

    auto maxAbsAt = [&](std::size_t idx) {
        double m = 0.0;
        for (const auto& ch : rawIrChannels) {
            if (idx < ch.size()) {
                m = std::max(m, std::abs(ch[idx]));
            }
        }
        return m;
    };

    // Auto-trim leading silence / onset
    std::size_t startIdx = 0;
    while (startIdx < maxLen && maxAbsAt(startIdx) < onsetLinear) {
        ++startIdx;
    }
    if (startIdx >= maxLen) startIdx = 0;
    const std::size_t preRoll = std::min(startIdx, static_cast<std::size_t>(std::max(0, cfg.preRollSamples)));
    startIdx -= preRoll;

    // Trim trailing silence below -80 dBFS
    std::size_t endIdx = maxLen;
    while (endIdx > startIdx + 1 && maxAbsAt(endIdx - 1) < tailLinear) {
        --endIdx;
    }

    const std::size_t fadeSamples = static_cast<std::size_t>(
        std::llround(cfg.tailFadeMs * 0.001 * cfg.sampleRate)
    );
    // Allow brief tail room for the 30ms fade-out if available in original capture
    endIdx = std::min(maxLen, endIdx + fadeSamples / 4);
    const std::size_t trimmedLen = std::max<std::size_t>(1, endIdx - startIdx);

    result.trimmedStartSamples = startIdx;
    result.trimmedEndSamples = maxLen - endIdx;

    // Peak normalize target (-0.3 dBFS)
    const double targetPeakLinear = dbToLinear(cfg.targetPeakDb);
    const double gain = targetPeakLinear / rawPeak;

    result.channels.resize(rawIrChannels.size());
    double finalPeak = 0.0;
    const std::size_t appliedFade = std::min(fadeSamples, trimmedLen);
    // Exponential fade-out reaches -80 dB (1e-4) over the 30 ms window, clamped to 0 at last sample
    const double expRate = std::log(1e-4); // -9.21034

    for (std::size_t c = 0; c < rawIrChannels.size(); ++c) {
        result.channels[c].resize(trimmedLen, 0.0);
        const auto& src = rawIrChannels[c];
        for (std::size_t i = 0; i < trimmedLen; ++i) {
            const std::size_t srcIdx = startIdx + i;
            double sample = (srcIdx < src.size() ? src[srcIdx] : 0.0) * gain;

            if (appliedFade > 1 && i >= trimmedLen - appliedFade) {
                const std::size_t fadePos = i - (trimmedLen - appliedFade);
                const double u = static_cast<double>(fadePos) / static_cast<double>(appliedFade - 1);
                // Smooth exponential tail ending cleanly at exact 0.0
                const double fadeGain = (fadePos == appliedFade - 1) ? 0.0 : std::exp(expRate * u);
                sample *= fadeGain;
            }

            result.channels[c][i] = sample;
            finalPeak = std::max(finalPeak, std::abs(sample));
        }
    }

    result.durationSeconds = static_cast<double>(trimmedLen) / cfg.sampleRate;
    result.peakDb = linearToDb(finalPeak);
    result.rt60 = estimateSchroederRt60(result.channels, cfg.sampleRate);

    // Extract normalized waveform peak bins for monochrome canvas visualization
    const std::size_t bins = std::max<std::size_t>(1, cfg.waveformPeakBins);
    result.waveformPeaks.assign(bins, 0.0f);
    for (std::size_t b = 0; b < bins; ++b) {
        const std::size_t bStart = (b * trimmedLen) / bins;
        const std::size_t bEnd = std::max(bStart + 1, ((b + 1) * trimmedLen) / bins);
        double binPeak = 0.0;
        for (std::size_t i = bStart; i < bEnd && i < trimmedLen; ++i) {
            for (const auto& ch : result.channels) {
                binPeak = std::max(binPeak, std::abs(ch[i]));
            }
        }
        result.waveformPeaks[b] = static_cast<float>(finalPeak > kMinAmp ? (binPeak / finalPeak) : 0.0);
    }

    return result;
}

WavWriteResult writeWav24BitPcm(
    const std::string& path,
    const std::vector<std::vector<double>>& channels,
    double sampleRate
) {
    if (channels.empty()) {
        return { 0, false, "No audio channels to write" };
    }

    const std::uint16_t numChannels = static_cast<std::uint16_t>(channels.size());
    const std::uint32_t sr = static_cast<std::uint32_t>(std::llround(sampleRate));
    std::size_t numFrames = 0;
    for (const auto& ch : channels) {
        numFrames = std::max(numFrames, ch.size());
    }

    const std::uint16_t bitsPerSample = 24;
    const std::uint16_t bytesPerSample = 3;
    const std::uint16_t blockAlign = static_cast<std::uint16_t>(numChannels * bytesPerSample);
    const std::uint32_t byteRate = sr * blockAlign;
    const std::uint64_t dataSize64 = static_cast<std::uint64_t>(numFrames) * blockAlign;

    if (dataSize64 > std::numeric_limits<std::uint32_t>::max() - 36u) {
        return { 0, false, "WAV exceeds 4 GiB RIFF limit" };
    }
    const std::uint32_t dataSize = static_cast<std::uint32_t>(dataSize64);
    const std::uint32_t riffChunkSize = 36u + dataSize;

    std::ofstream out(path, std::ios::binary | std::ios::trunc);
    if (!out.is_open()) {
        return { 0, false, "Failed to open output WAV path: " + path };
    }

    // RIFF header
    out.write("RIFF", 4);
    writeLeU32(out, riffChunkSize);
    out.write("WAVE", 4);

    // fmt chunk (PCM = 1)
    out.write("fmt ", 4);
    writeLeU32(out, 16u);
    writeLeU16(out, 1u);
    writeLeU16(out, numChannels);
    writeLeU32(out, sr);
    writeLeU32(out, byteRate);
    writeLeU16(out, blockAlign);
    writeLeU16(out, bitsPerSample);

    // data chunk
    out.write("data", 4);
    writeLeU32(out, dataSize);

    constexpr double kScale24 = 8388607.0;
    std::vector<char> frameBuf;
    frameBuf.reserve(std::min<std::size_t>(numFrames, 4096) * blockAlign);

    std::size_t framesBuffered = 0;
    for (std::size_t i = 0; i < numFrames; ++i) {
        for (std::uint16_t c = 0; c < numChannels; ++c) {
            const double s = (i < channels[c].size()) ? channels[c][i] : 0.0;
            const double clamped = std::clamp(s, -1.0, 1.0);
            std::int32_t pcm = static_cast<std::int32_t>(std::llround(clamped * kScale24));
            pcm = std::clamp(pcm, -8388608, 8388607);
            frameBuf.push_back(static_cast<char>(pcm & 0xFF));
            frameBuf.push_back(static_cast<char>((pcm >> 8) & 0xFF));
            frameBuf.push_back(static_cast<char>((pcm >> 16) & 0xFF));
        }
        ++framesBuffered;
        if (framesBuffered == 4096) {
            out.write(frameBuf.data(), static_cast<std::streamsize>(frameBuf.size()));
            frameBuf.clear();
            framesBuffered = 0;
        }
    }

    if (!frameBuf.empty()) {
        out.write(frameBuf.data(), static_cast<std::streamsize>(frameBuf.size()));
    }

    out.flush();
    if (!out.good()) {
        return { 0, false, "I/O error while writing WAV file" };
    }

    return { 44u + dataSize64, true, "" };
}

} // namespace vault::dsp
