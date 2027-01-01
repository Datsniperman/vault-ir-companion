#pragma once

#include "DspCore.hpp"

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_basics/juce_gui_basics.h>

#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace vault {

struct ScannedPluginInfo {
    std::string name;
    std::string vendor;
    std::string version;
    std::string category;
    std::string format;
    std::string fileOrIdentifier;
    std::string pluginUid; // createIdentifierString() — unique per sub-plugin inside shells
    std::string pluginXml; // serialized juce::PluginDescription XML for instant load without rescanning
    int uniqueId = 0;
    bool isInstrument = false;
};

struct ScanBundleResult {
    bool ok = false;
    std::string path;
    std::string format;
    std::vector<ScannedPluginInfo> plugins;
    std::string error;
};

struct LoadedPluginInfo {
    bool ok = false;
    std::string name;
    std::string vendor;
    std::string path;
    std::string format;
    std::string version;
    std::string pluginUid;
    int uniqueId = 0;
    int latencySamples = 0;
    int numInputChannels = 0;
    int numOutputChannels = 0;
    bool hasEditor = false;
    std::string error;
};

struct CaptureRequest {
    std::string method = "sweep"; // "sweep" | "dirac"
    double sweepSeconds = 5.0;
    double tailSeconds = 4.0;
    double sampleRate = 48000.0;
    int channels = 2; // 1 | 2
    std::string channelMode = "stereo"; // "stereo" | "mono_to_stereo"
    std::string outputPath; // optional; auto-creates temp .wav if empty
};

struct CaptureResponse {
    bool ok = false;
    std::string wavPath;
    double rt60Seconds = 0.0;
    std::string rt60Method = "T30";
    double durationSeconds = 0.0;
    double peakDb = -0.3;
    std::vector<float> waveformPeaks;
    int sampleRate = 48000;
    int channels = 2;
    std::uint64_t fileSizeBytes = 0;
    int latencyCompensatedSamples = 0;
    std::string error;
};

class PluginHost {
public:
    PluginHost();
    ~PluginHost();

    PluginHost(const PluginHost&) = delete;
    PluginHost& operator=(const PluginHost&) = delete;

    // Must be called on the JUCE message thread.
    // Enumerates all sub-plugins inside a bundle (e.g. Waves WaveShell) without instantiating editors.
    ScanBundleResult scanBundle(const std::string& path);

    // Instantiates a plugin (or a specific sub-plugin inside a shell using pluginXml / pluginUid / pluginName).
    LoadedPluginInfo loadPlugin(
        const std::string& path,
        const std::string& pluginUid = "",
        const std::string& pluginName = "",
        const std::string& pluginXml = ""
    );
    bool openEditor(std::string& errorOut);
    void closeEditor();
    void unloadPlugin();

    // Runs offline capture & deconvolution; emits progress callbacks (0..100).
    // Safe to call from message thread or coordinated worker.
    CaptureResponse captureIr(
        const CaptureRequest& req,
        const std::function<void(const std::string& stage, double percent)>& onProgress
    );

    bool hasLoadedPlugin() const noexcept { return plugin_ != nullptr; }
    LoadedPluginInfo currentInfo() const { return currentInfo_; }

private:
    class EditorWindow;

    bool configurePluginBuses(int inputChannels, int outputChannels);
    const std::vector<juce::PluginDescription>* findOrScanBundleDescriptions(
        const std::string& path,
        std::string& formatOut,
        std::string& errorOut
    );

    juce::AudioPluginFormatManager formatManager_;
    std::map<std::string, std::pair<std::string, std::vector<juce::PluginDescription>>> bundleCache_;
    std::unique_ptr<juce::AudioPluginInstance> plugin_;
    std::unique_ptr<EditorWindow> editorWindow_;
    LoadedPluginInfo currentInfo_;
};

} // namespace vault
