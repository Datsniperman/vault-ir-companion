#include "PluginHost.hpp"

#include <algorithm>
#include <cmath>
#include <filesystem>

namespace vault {

class PluginHost::EditorWindow final : public juce::DocumentWindow {
public:
    EditorWindow(const juce::String& title, juce::AudioProcessorEditor* editor)
        : juce::DocumentWindow(
              title,
              juce::Colour(0xff101013),
              juce::DocumentWindow::minimiseButton | juce::DocumentWindow::closeButton
          )
    {
        setUsingNativeTitleBar(true);
        setResizable(editor->isResizable(), false);
        setContentOwned(editor, true);
        centreWithSize(getWidth(), getHeight());
        setAlwaysOnTop(false);
        setVisible(true);
        toFront(true);
    }

    void closeButtonPressed() override {
        // Hide instead of destroying so user settings remain live and editor reopens instantaneously.
        setVisible(false);
    }
};

PluginHost::PluginHost() {
    juce::addDefaultFormatsToManager(formatManager_);
}

PluginHost::~PluginHost() {
    unloadPlugin();
}

const std::vector<juce::PluginDescription>* PluginHost::findOrScanBundleDescriptions(
    const std::string& path,
    std::string& formatOut,
    std::string& errorOut
) {
    const juce::File pluginFile(juce::String::fromUTF8(path.c_str()));
    if (!pluginFile.exists()) {
        errorOut = "Plugin path does not exist: " + path;
        return nullptr;
    }

    const std::string cacheKey = pluginFile.getFullPathName().replaceCharacter('\\', '/').toLowerCase().toStdString();
    auto cachedIt = bundleCache_.find(cacheKey);
    if (cachedIt != bundleCache_.end() && !cachedIt->second.second.empty()) {
        formatOut = cachedIt->second.first;
        return &cachedIt->second.second;
    }

    std::vector<juce::PluginDescription> descriptions;
    juce::String matchedFormat;

    for (auto* format : formatManager_.getFormats()) {
        if (format == nullptr) continue;
        if (format->fileMightContainThisPluginType(pluginFile.getFullPathName())) {
            juce::OwnedArray<juce::PluginDescription> tmp;
            format->findAllTypesForFile(tmp, pluginFile.getFullPathName());
            if (!tmp.isEmpty()) {
                matchedFormat = format->getName();
                descriptions.reserve(static_cast<std::size_t>(tmp.size()));
                for (auto* desc : tmp) {
                    descriptions.push_back(*desc);
                }
                break;
            }
        }
    }

    if (descriptions.empty()) {
        for (auto* format : formatManager_.getFormats()) {
            if (format == nullptr) continue;
            juce::OwnedArray<juce::PluginDescription> tmp;
            format->findAllTypesForFile(tmp, pluginFile.getFullPathName());
            if (!tmp.isEmpty()) {
                matchedFormat = format->getName();
                descriptions.reserve(static_cast<std::size_t>(tmp.size()));
                for (auto* desc : tmp) {
                    descriptions.push_back(*desc);
                }
                break;
            }
        }
    }

    if (descriptions.empty()) {
        errorOut = "No compatible VST3/AU plugin found at path: " + path;
        return nullptr;
    }

    formatOut = matchedFormat.toStdString();
    auto insertedIt = bundleCache_.insert_or_assign(
        cacheKey,
        std::make_pair(formatOut, std::move(descriptions))
    ).first;
    return &insertedIt->second.second;
}

ScanBundleResult PluginHost::scanBundle(const std::string& path) {
    ScanBundleResult result;
    result.path = path;

    // Force fresh scan if caller explicitly requests bundle expansion
    const juce::File pluginFile(juce::String::fromUTF8(path.c_str()));
    if (pluginFile.exists()) {
        const std::string cacheKey = pluginFile.getFullPathName().replaceCharacter('\\', '/').toLowerCase().toStdString();
        bundleCache_.erase(cacheKey);
    }

    std::string formatName;
    std::string err;
    const auto* descriptions = findOrScanBundleDescriptions(path, formatName, err);
    if (descriptions == nullptr) {
        result.error = err;
        return result;
    }

    result.ok = true;
    result.format = formatName;
    result.plugins.reserve(descriptions->size());

    for (const auto& desc : *descriptions) {
        ScannedPluginInfo item;
        item.name = desc.name.toStdString();
        item.vendor = desc.manufacturerName.toStdString();
        item.version = desc.version.toStdString();
        item.category = desc.category.toStdString();
        item.format = desc.pluginFormatName.isNotEmpty() ? desc.pluginFormatName.toStdString() : formatName;
        item.fileOrIdentifier = desc.fileOrIdentifier.toStdString();
        item.pluginUid = desc.createIdentifierString().toStdString();
        if (auto xml = desc.createXml()) {
            item.pluginXml = xml->toString(juce::XmlElement::TextFormat().singleLine()).toStdString();
        }
        item.uniqueId = desc.uniqueId;
        item.isInstrument = desc.isInstrument;
        result.plugins.push_back(std::move(item));
    }

    return result;
}

LoadedPluginInfo PluginHost::loadPlugin(
    const std::string& path,
    const std::string& pluginUid,
    const std::string& pluginName,
    const std::string& pluginXml
) {
    LoadedPluginInfo info;
    info.path = path;

    const juce::File pluginFile(juce::String::fromUTF8(path.c_str()));
    if (!pluginFile.exists()) {
        info.error = "Plugin path does not exist: " + path;
        return info;
    }

    unloadPlugin();

    // Fast path: if caller cached the exact serialized juce::PluginDescription XML
    // (from a prior WaveShell expansion), instantiate directly WITHOUT rescanning the entire shell!
    if (!pluginXml.empty()) {
        if (auto xml = juce::XmlDocument::parse(juce::String::fromUTF8(pluginXml.c_str()))) {
            juce::PluginDescription cachedDesc;
            if (cachedDesc.loadFromXml(*xml)) {
                juce::String fastErr;
                auto fastInstance = formatManager_.createPluginInstance(cachedDesc, 48000.0, 512, fastErr);
                if (fastInstance != nullptr) {
                    fastInstance->enableAllBuses();
                    fastInstance->prepareToPlay(48000.0, 512);
                    plugin_ = std::move(fastInstance);

                    info.ok = true;
                    info.name = cachedDesc.name.isNotEmpty()
                        ? cachedDesc.name.toStdString()
                        : plugin_->getName().toStdString();
                    info.vendor = cachedDesc.manufacturerName.toStdString();
                    info.path = pluginFile.getFullPathName().toStdString();
                    info.format = cachedDesc.pluginFormatName.toStdString();
                    info.version = cachedDesc.version.toStdString();
                    info.pluginUid = cachedDesc.createIdentifierString().toStdString();
                    info.uniqueId = cachedDesc.uniqueId;
                    info.latencySamples = std::max(0, plugin_->getLatencySamples());
                    info.numInputChannels = plugin_->getTotalNumInputChannels();
                    info.numOutputChannels = plugin_->getTotalNumOutputChannels();
                    info.hasEditor = plugin_->hasEditor();

                    currentInfo_ = info;
                    return info;
                }
            }
        }
    }

    std::string matchedFormat;
    std::string scanErr;
    const auto* descriptions = findOrScanBundleDescriptions(path, matchedFormat, scanErr);
    if (descriptions == nullptr || descriptions->empty()) {
        info.error = scanErr.empty()
            ? ("No compatible VST3/AU plugin found at path: " + path)
            : scanErr;
        return info;
    }

    const juce::PluginDescription* chosen = nullptr;

    // 1. Exact JUCE createIdentifierString() match (required for WaveShell sub-plugins)
    if (!pluginUid.empty()) {
        const juce::String targetUid = juce::String::fromUTF8(pluginUid.c_str());
        for (const auto& desc : *descriptions) {
            if (desc.createIdentifierString() == targetUid || juce::String(desc.uniqueId) == targetUid) {
                chosen = &desc;
                break;
            }
        }
    }

    // 2. Name match fallback (handles Waves updates where bundle UID may shift slightly)
    if (chosen == nullptr && !pluginName.empty()) {
        const juce::String targetName = juce::String::fromUTF8(pluginName.c_str());
        for (const auto& desc : *descriptions) {
            if (desc.name.equalsIgnoreCase(targetName)) {
                chosen = &desc;
                break;
            }
        }
    }

    // 3. Default to first non-instrument effect plugin for standard single-plugin bundles
    if (chosen == nullptr) {
        chosen = &(*descriptions)[0];
        for (const auto& desc : *descriptions) {
            if (!desc.isInstrument) {
                chosen = &desc;
                break;
            }
        }
    }

    juce::String loadError;
    auto instance = formatManager_.createPluginInstance(*chosen, 48000.0, 512, loadError);
    if (instance == nullptr) {
        info.error = "Failed to instantiate plugin: " + loadError.toStdString();
        return info;
    }

    instance->enableAllBuses();
    instance->prepareToPlay(48000.0, 512);

    plugin_ = std::move(instance);

    info.ok = true;
    info.name = chosen->name.isNotEmpty() ? chosen->name.toStdString() : plugin_->getName().toStdString();
    info.vendor = chosen->manufacturerName.toStdString();
    // Always preserve the real disk bundle path so caches & UI remain linked to the file.
    info.path = pluginFile.getFullPathName().toStdString();
    info.format = matchedFormat.empty() ? chosen->pluginFormatName.toStdString() : matchedFormat;
    info.version = chosen->version.toStdString();
    info.pluginUid = chosen->createIdentifierString().toStdString();
    info.uniqueId = chosen->uniqueId;
    info.latencySamples = std::max(0, plugin_->getLatencySamples());
    info.numInputChannels = plugin_->getTotalNumInputChannels();
    info.numOutputChannels = plugin_->getTotalNumOutputChannels();
    info.hasEditor = plugin_->hasEditor();

    currentInfo_ = info;
    return info;
}

bool PluginHost::openEditor(std::string& errorOut) {
    if (plugin_ == nullptr) {
        errorOut = "No plugin is currently loaded.";
        return false;
    }

    if (editorWindow_ != nullptr) {
        editorWindow_->setVisible(true);
        editorWindow_->toFront(true);
        return true;
    }

    if (!plugin_->hasEditor()) {
        errorOut = "This plugin does not provide a native GUI editor.";
        return false;
    }

    auto* editor = plugin_->createEditorIfNeeded();
    if (editor == nullptr) {
        errorOut = "Failed to create plugin editor window.";
        return false;
    }

    const juce::String title = juce::String::fromUTF8(currentInfo_.name.c_str()) + " — Vault IR Companion";
    editorWindow_ = std::make_unique<EditorWindow>(title, editor);
    return true;
}

void PluginHost::closeEditor() {
    if (editorWindow_ != nullptr) {
        if (plugin_ != nullptr) {
            plugin_->editorBeingDeleted(dynamic_cast<juce::AudioProcessorEditor*>(editorWindow_->getContentComponent()));
        }
        editorWindow_.reset();
    }
}

void PluginHost::unloadPlugin() {
    closeEditor();
    if (plugin_ != nullptr) {
        plugin_->releaseResources();
        plugin_.reset();
    }
    currentInfo_ = {};
}

bool PluginHost::configurePluginBuses(int inputChannels, int outputChannels) {
    if (plugin_ == nullptr) return false;

    juce::AudioProcessor::BusesLayout layout;
    layout.inputBuses.add(inputChannels == 1 ? juce::AudioChannelSet::mono() : juce::AudioChannelSet::stereo());
    layout.outputBuses.add(outputChannels == 1 ? juce::AudioChannelSet::mono() : juce::AudioChannelSet::stereo());

    if (plugin_->checkBusesLayoutSupported(layout)) {
        return plugin_->setBusesLayout(layout);
    }

    // Try stereo-in / stereo-out fallback (many reverb plugins require stereo buses)
    juce::AudioProcessor::BusesLayout stereoLayout;
    stereoLayout.inputBuses.add(juce::AudioChannelSet::stereo());
    stereoLayout.outputBuses.add(juce::AudioChannelSet::stereo());
    if (plugin_->checkBusesLayoutSupported(stereoLayout)) {
        return plugin_->setBusesLayout(stereoLayout);
    }

    return false;
}

CaptureResponse PluginHost::captureIr(
    const CaptureRequest& req,
    const std::function<void(const std::string& stage, double percent)>& onProgress
) {
    CaptureResponse resp;
    if (plugin_ == nullptr) {
        resp.error = "No plugin is loaded. Load a VST3 or AU reverb first.";
        return resp;
    }

    const double sr = (req.sampleRate == 44100.0 || req.sampleRate == 48000.0 || req.sampleRate == 96000.0)
        ? req.sampleRate
        : 48000.0;
    const int outChannels = (req.channels == 1) ? 1 : 2;
    const bool isMonoInput = (req.channelMode == "mono_to_stereo") || (outChannels == 1);
    const int requestedIn = isMonoInput ? 1 : 2;
    const int requestedOut = (outChannels == 1 && isMonoInput) ? 1 : 2;
    const bool useSweep = (req.method != "dirac");
    const double sweepSeconds = std::clamp(req.sweepSeconds, 1.0, 20.0);
    const double tailSeconds = std::clamp(req.tailSeconds, 1.0, 20.0);

    auto report = [&](const std::string& stage, double pct) {
        if (onProgress) onProgress(stage, pct);
    };

    report("Preparing plugin for offline capture", 5.0);

    // Save current editor visibility state; keep plugin instance state untouched
    const int blockSize = 512;
    plugin_->releaseResources();
    configurePluginBuses(requestedIn, requestedOut);
    plugin_->setNonRealtime(true);
    plugin_->setRateAndBufferSizeDetails(sr, blockSize);
    plugin_->prepareToPlay(sr, blockSize);
    plugin_->reset();

    const int procInChannels = std::max(1, plugin_->getTotalNumInputChannels());
    const int procOutChannels = std::max(1, plugin_->getTotalNumOutputChannels());
    const int latencySamples = std::max(0, plugin_->getLatencySamples());
    currentInfo_.latencySamples = latencySamples;

    // Build excitation signal
    dsp::SweepConfig sweepCfg;
    sweepCfg.sampleRate = sr;
    sweepCfg.durationSeconds = sweepSeconds;
    sweepCfg.fStart = 20.0;
    sweepCfg.fEnd = 20000.0;
    sweepCfg.amplitude = 0.7079457843841379; // -3 dBFS
    sweepCfg.fadeMs = 10.0;

    std::vector<double> excitation;
    std::vector<double> inverseFilter;
    double calibrationScale = 1.0;

    if (useSweep) {
        report("Generating Farina log sine sweep", 10.0);
        excitation = dsp::generateLogSineSweep(sweepCfg);
        inverseFilter = dsp::generateFarinaInverseFilter(sweepCfg);
        calibrationScale = dsp::computeSweepCalibrationScale(sweepCfg);
    } else {
        report("Generating Dirac impulse", 10.0);
        excitation = dsp::generateDiracImpulse(static_cast<std::size_t>(std::llround(sr * 0.01)), 0.9);
    }

    const std::size_t sweepSamples = excitation.size();
    const std::size_t tailSamples = static_cast<std::size_t>(std::llround(sr * tailSeconds));
    const std::size_t totalInputSamples = sweepSamples + tailSamples + static_cast<std::size_t>(latencySamples);

    // Pre-allocate recording buffers (stereo/mono according to plugin output)
    const int captureChCount = std::min(2, procOutChannels);
    std::vector<std::vector<double>> recorded(static_cast<std::size_t>(captureChCount));
    for (auto& ch : recorded) {
        ch.assign(totalInputSamples, 0.0);
    }

    // Offline render loop (faster than real-time)
    const int numBufChannels = std::max(procInChannels, procOutChannels);
    juce::AudioBuffer<float> blockBuffer(numBufChannels, blockSize);
    juce::MidiBuffer emptyMidi;

    std::size_t samplePos = 0;
    double lastReportedPct = 12.0;
    while (samplePos < totalInputSamples) {
        const int framesThisBlock = static_cast<int>(std::min<std::size_t>(blockSize, totalInputSamples - samplePos));
        blockBuffer.clear();

        // Populate input channels (mono feeds L only when true mono bus, or L=R identically on stereo bus)
        for (int ch = 0; ch < procInChannels; ++ch) {
            float* dst = blockBuffer.getWritePointer(ch);
            const bool driveChannel = (!isMonoInput) || (ch == 0) || (procInChannels == 2 && ch == 1);
            if (!driveChannel) continue;
            for (int i = 0; i < framesThisBlock; ++i) {
                const std::size_t idx = samplePos + static_cast<std::size_t>(i);
                dst[i] = (idx < sweepSamples) ? static_cast<float>(excitation[idx]) : 0.0f;
            }
        }

        plugin_->processBlock(blockBuffer, emptyMidi);

        for (int ch = 0; ch < captureChCount; ++ch) {
            const float* src = blockBuffer.getReadPointer(ch);
            auto& dst = recorded[static_cast<std::size_t>(ch)];
            for (int i = 0; i < framesThisBlock; ++i) {
                const double s = static_cast<double>(src[i]);
                // Guard against NaN/Inf from misbehaving plugins
                dst[samplePos + static_cast<std::size_t>(i)] = std::isfinite(s) ? s : 0.0;
            }
        }

        samplePos += static_cast<std::size_t>(framesThisBlock);
        const double pct = 12.0 + 48.0 * (static_cast<double>(samplePos) / static_cast<double>(totalInputSamples));
        if (pct - lastReportedPct >= 4.0) {
            report("Rendering plugin offline", pct);
            lastReportedPct = pct;
        }
    }

    plugin_->setNonRealtime(false);

    // Compensate plugin reported latency
    report("Compensating plugin latency", 62.0);
    dsp::compensateLatency(recorded, static_cast<std::size_t>(latencySamples));

    // Deconvolve or take direct Dirac response
    std::vector<std::vector<double>> rawIr;
    if (useSweep) {
        report("Running FFT deconvolution", 70.0);
        rawIr.reserve(recorded.size());
        for (const auto& ch : recorded) {
            rawIr.push_back(dsp::deconvolveSweep(ch, inverseFilter, sweepSamples, calibrationScale));
        }
    } else {
        rawIr = std::move(recorded);
    }

    // Channel conversion if user requested mono output file (1 channel) from stereo plugin
    std::vector<std::vector<double>> shapedIr;
    if (outChannels == 1 && rawIr.size() > 1) {
        const std::size_t len = rawIr[0].size();
        std::vector<double> mono(len, 0.0);
        for (std::size_t i = 0; i < len; ++i) {
            mono[i] = 0.5 * (rawIr[0][i] + rawIr[1][i]);
        }
        shapedIr.push_back(std::move(mono));
    } else if (outChannels == 2 && rawIr.size() == 1) {
        shapedIr.push_back(rawIr[0]);
        shapedIr.push_back(rawIr[0]);
    } else {
        shapedIr = std::move(rawIr);
    }

    report("Trimming tail, normalizing, and measuring RT60", 85.0);
    dsp::CapturePostProcessConfig postCfg;
    postCfg.sampleRate = sr;
    postCfg.onsetThresholdDb = -60.0;
    postCfg.tailThresholdDb = -80.0;
    postCfg.tailFadeMs = 30.0;
    postCfg.targetPeakDb = -0.3;
    postCfg.preRollSamples = 16;
    postCfg.waveformPeakBins = 240;

    auto processed = dsp::postProcessIr(shapedIr, postCfg);

    // Choose output path
    std::string wavPath = req.outputPath;
    if (wavPath.empty()) {
        const auto tempDir = juce::File::getSpecialLocation(juce::File::tempDirectory)
                                 .getChildFile("VaultIRCompanion");
        tempDir.createDirectory();
        const auto stamp = juce::String(juce::Time::currentTimeMillis());
        wavPath = tempDir.getChildFile("ir_" + stamp + ".wav").getFullPathName().toStdString();
    }

    report("Encoding 24-bit PCM WAV", 94.0);
    const auto wavResult = dsp::writeWav24BitPcm(wavPath, processed.channels, sr);
    if (!wavResult.ok) {
        resp.error = wavResult.error;
        return resp;
    }

    report("Complete", 100.0);

    resp.ok = true;
    resp.wavPath = wavPath;
    resp.rt60Seconds = processed.rt60.rt60Seconds;
    resp.rt60Method = processed.rt60.method;
    resp.durationSeconds = processed.durationSeconds;
    resp.peakDb = processed.peakDb;
    resp.waveformPeaks = std::move(processed.waveformPeaks);
    resp.sampleRate = static_cast<int>(sr);
    resp.channels = static_cast<int>(processed.channels.size());
    resp.fileSizeBytes = wavResult.fileSizeBytes;
    resp.latencyCompensatedSamples = latencySamples;
    return resp;
}

} // namespace vault
