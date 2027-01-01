#include "JsonRpc.hpp"
#include "PluginHost.hpp"

#include <juce_events/juce_events.h>
#include <juce_gui_basics/juce_gui_basics.h>

#include <atomic>
#include <iostream>
#include <string>
#include <thread>

namespace {

void handleCommand(vault::PluginHost& host, const juce::var& msg, std::atomic<bool>& shouldQuit) {
    const auto* obj = msg.getDynamicObject();
    if (obj == nullptr) {
        vault::rpc::sendError(juce::var(), "Expected JSON object", "PARSE_ERROR");
        return;
    }

    const juce::var id = obj->getProperty("id");
    const juce::String cmd = obj->getProperty("cmd").toString();

    if (cmd == "ping") {
        auto* res = new juce::DynamicObject();
        res->setProperty("status", "ready");
        res->setProperty("version", "0.1.0");
        res->setProperty("has_plugin", host.hasLoadedPlugin());
#if JUCE_MAC
        res->setProperty("platform", "macos");
        res->setProperty("supports_au", true);
#elif JUCE_WINDOWS
        res->setProperty("platform", "windows");
        res->setProperty("supports_au", false);
#else
        res->setProperty("platform", "linux");
        res->setProperty("supports_au", false);
#endif
        vault::rpc::sendResult(id, res);
        return;
    }

    if (cmd == "scan_bundle") {
        const juce::String path = obj->getProperty("path").toString();
        if (path.isEmpty()) {
            vault::rpc::sendError(id, "Missing 'path' parameter", "INVALID_ARGS");
            return;
        }

        const auto scan = host.scanBundle(path.toStdString());
        if (!scan.ok) {
            vault::rpc::sendError(id, juce::String::fromUTF8(scan.error.c_str()), "SCAN_FAILED");
            return;
        }

        juce::Array<juce::var> list;
        list.ensureStorageAllocated(static_cast<int>(scan.plugins.size()));
        for (const auto& p : scan.plugins) {
            auto* item = new juce::DynamicObject();
            item->setProperty("name", juce::String::fromUTF8(p.name.c_str()));
            item->setProperty("vendor", juce::String::fromUTF8(p.vendor.c_str()));
            item->setProperty("version", juce::String::fromUTF8(p.version.c_str()));
            item->setProperty("category", juce::String::fromUTF8(p.category.c_str()));
            item->setProperty("format", juce::String::fromUTF8(p.format.c_str()));
            item->setProperty("file_or_identifier", juce::String::fromUTF8(p.fileOrIdentifier.c_str()));
            item->setProperty("plugin_uid", juce::String::fromUTF8(p.pluginUid.c_str()));
            item->setProperty("plugin_xml", juce::String::fromUTF8(p.pluginXml.c_str()));
            item->setProperty("unique_id", p.uniqueId);
            item->setProperty("is_instrument", p.isInstrument);
            list.add(juce::var(item));
        }

        auto* res = new juce::DynamicObject();
        res->setProperty("path", juce::String::fromUTF8(scan.path.c_str()));
        res->setProperty("format", juce::String::fromUTF8(scan.format.c_str()));
        res->setProperty("plugins", list);
        vault::rpc::sendResult(id, res);
        return;
    }

    if (cmd == "load_plugin") {
        const juce::String path = obj->getProperty("path").toString();
        if (path.isEmpty()) {
            vault::rpc::sendError(id, "Missing 'path' parameter", "INVALID_ARGS");
            return;
        }
        const juce::String pluginUid = obj->hasProperty("plugin_uid")
            ? obj->getProperty("plugin_uid").toString()
            : juce::String();
        const juce::String pluginName = obj->hasProperty("plugin_name")
            ? obj->getProperty("plugin_name").toString()
            : juce::String();
        const juce::String pluginXml = obj->hasProperty("plugin_xml")
            ? obj->getProperty("plugin_xml").toString()
            : juce::String();

        const auto info = host.loadPlugin(
            path.toStdString(),
            pluginUid.toStdString(),
            pluginName.toStdString(),
            pluginXml.toStdString()
        );
        if (!info.ok) {
            vault::rpc::sendError(id, juce::String::fromUTF8(info.error.c_str()), "LOAD_FAILED");
            return;
        }

        auto* res = new juce::DynamicObject();
        res->setProperty("name", juce::String::fromUTF8(info.name.c_str()));
        res->setProperty("vendor", juce::String::fromUTF8(info.vendor.c_str()));
        res->setProperty("path", juce::String::fromUTF8(info.path.c_str()));
        res->setProperty("format", juce::String::fromUTF8(info.format.c_str()));
        res->setProperty("version", juce::String::fromUTF8(info.version.c_str()));
        res->setProperty("plugin_uid", juce::String::fromUTF8(info.pluginUid.c_str()));
        res->setProperty("unique_id", info.uniqueId);
        res->setProperty("latency_samples", info.latencySamples);
        res->setProperty("num_input_channels", info.numInputChannels);
        res->setProperty("num_output_channels", info.numOutputChannels);
        res->setProperty("has_editor", info.hasEditor);
        vault::rpc::sendResult(id, res);
        return;
    }

    if (cmd == "open_editor") {
        std::string err;
        if (!host.openEditor(err)) {
            vault::rpc::sendError(id, juce::String::fromUTF8(err.c_str()), "EDITOR_FAILED");
            return;
        }
        auto* res = new juce::DynamicObject();
        res->setProperty("opened", true);
        vault::rpc::sendResult(id, res);
        return;
    }

    if (cmd == "capture_ir") {
        vault::CaptureRequest req;
        if (obj->hasProperty("method")) req.method = obj->getProperty("method").toString().toStdString();
        if (obj->hasProperty("sweep_seconds")) req.sweepSeconds = static_cast<double>(obj->getProperty("sweep_seconds"));
        if (obj->hasProperty("tail_seconds")) req.tailSeconds = static_cast<double>(obj->getProperty("tail_seconds"));
        if (obj->hasProperty("sample_rate")) req.sampleRate = static_cast<double>(obj->getProperty("sample_rate"));
        if (obj->hasProperty("channels")) req.channels = static_cast<int>(obj->getProperty("channels"));
        if (obj->hasProperty("channel_mode")) req.channelMode = obj->getProperty("channel_mode").toString().toStdString();
        if (obj->hasProperty("output_path")) req.outputPath = obj->getProperty("output_path").toString().toStdString();

        const auto cap = host.captureIr(req, [id](const std::string& stage, double pct) {
            vault::rpc::sendProgress(id, juce::String::fromUTF8(stage.c_str()), pct);
        });

        if (!cap.ok) {
            vault::rpc::sendError(id, juce::String::fromUTF8(cap.error.c_str()), "CAPTURE_FAILED");
            return;
        }

        juce::Array<juce::var> peaksArray;
        peaksArray.ensureStorageAllocated(static_cast<int>(cap.waveformPeaks.size()));
        for (float p : cap.waveformPeaks) {
            peaksArray.add(static_cast<double>(p));
        }

        auto* res = new juce::DynamicObject();
        res->setProperty("wav_path", juce::String::fromUTF8(cap.wavPath.c_str()));
        res->setProperty("rt60_seconds", cap.rt60Seconds);
        res->setProperty("rt60_method", juce::String::fromUTF8(cap.rt60Method.c_str()));
        res->setProperty("duration_seconds", cap.durationSeconds);
        res->setProperty("peak_db", cap.peakDb);
        res->setProperty("waveform_peaks", peaksArray);
        res->setProperty("sample_rate", cap.sampleRate);
        res->setProperty("channels", cap.channels);
        res->setProperty("file_size_bytes", static_cast<juce::int64>(cap.fileSizeBytes));
        res->setProperty("latency_compensated_samples", cap.latencyCompensatedSamples);
        vault::rpc::sendResult(id, res);
        return;
    }

    if (cmd == "unload_plugin") {
        host.unloadPlugin();
        auto* res = new juce::DynamicObject();
        res->setProperty("unloaded", true);
        vault::rpc::sendResult(id, res);
        return;
    }

    if (cmd == "quit") {
        host.unloadPlugin();
        auto* res = new juce::DynamicObject();
        res->setProperty("quitting", true);
        vault::rpc::sendResult(id, res);
        shouldQuit.store(true);
        juce::MessageManager::getInstance()->stopDispatchLoop();
        return;
    }

    vault::rpc::sendError(id, "Unknown command: " + cmd, "UNKNOWN_CMD");
}

} // namespace

int main(int argc, char* argv[]) {
    juce::ScopedJuceInitialiser_GUI juceInit;

    // Isolated parallel worker mode: `--scan-only <bundle_path>`
    // Allows Rust to unwrap multiple WaveShells simultaneously in separate processes
    // without blocking the main sidecar or risking cross-shell crashes.
    if (argc >= 3 && std::string(argv[1]) == "--scan-only") {
        const std::string targetPath(argv[2]);
        vault::PluginHost scanHost;
        const auto scan = scanHost.scanBundle(targetPath);

        auto* root = new juce::DynamicObject();
        root->setProperty("ok", scan.ok);
        if (!scan.ok) {
            root->setProperty("error", juce::String::fromUTF8(scan.error.c_str()));
            vault::rpc::sendJsonLine(juce::var(root));
            return 1;
        }

        juce::Array<juce::var> list;
        list.ensureStorageAllocated(static_cast<int>(scan.plugins.size()));
        for (const auto& p : scan.plugins) {
            auto* item = new juce::DynamicObject();
            item->setProperty("name", juce::String::fromUTF8(p.name.c_str()));
            item->setProperty("vendor", juce::String::fromUTF8(p.vendor.c_str()));
            item->setProperty("version", juce::String::fromUTF8(p.version.c_str()));
            item->setProperty("category", juce::String::fromUTF8(p.category.c_str()));
            item->setProperty("format", juce::String::fromUTF8(p.format.c_str()));
            item->setProperty("file_or_identifier", juce::String::fromUTF8(p.fileOrIdentifier.c_str()));
            item->setProperty("plugin_uid", juce::String::fromUTF8(p.pluginUid.c_str()));
            item->setProperty("plugin_xml", juce::String::fromUTF8(p.pluginXml.c_str()));
            item->setProperty("unique_id", p.uniqueId);
            item->setProperty("is_instrument", p.isInstrument);
            list.add(juce::var(item));
        }

        root->setProperty("path", juce::String::fromUTF8(scan.path.c_str()));
        root->setProperty("format", juce::String::fromUTF8(scan.format.c_str()));
        root->setProperty("plugins", list);
        vault::rpc::sendJsonLine(juce::var(root));
        return 0;
    }

    vault::PluginHost host;
    std::atomic<bool> shouldQuit{ false };

    // Notify parent shell that sidecar is live and ready on stdout
    auto* readyData = new juce::DynamicObject();
    readyData->setProperty("version", "0.1.0");
    vault::rpc::sendEvent("ready", readyData);

    // Background stdin reader thread dispatches commands safely onto the GUI MessageManager thread
    // (required for macOS AU/Cocoa and Windows VST3 Win32 native plugin editor windows).
    std::thread readerThread([&]() {
        std::string line;
        while (!shouldQuit.load() && std::getline(std::cin, line)) {
            if (!line.empty() && line.back() == '\r') {
                line.pop_back();
            }
            if (line.empty()) continue;

            juce::var parsed;
            const auto parseResult = juce::JSON::parse(juce::String::fromUTF8(line.c_str()), parsed);
            if (parseResult.failed()) {
                vault::rpc::sendError(juce::var(), parseResult.getErrorMessage(), "PARSE_ERROR");
                continue;
            }

            juce::MessageManager::callAsync([&host, parsed, &shouldQuit]() {
                if (!shouldQuit.load()) {
                    handleCommand(host, parsed, shouldQuit);
                }
            });
        }

        if (!shouldQuit.load()) {
            shouldQuit.store(true);
            juce::MessageManager::callAsync([&host]() {
                host.unloadPlugin();
                juce::MessageManager::getInstance()->stopDispatchLoop();
            });
        }
    });

    juce::MessageManager::getInstance()->runDispatchLoop();

    shouldQuit.store(true);
    if (readerThread.joinable()) {
        // Parent closes stdin before exit; detach to avoid blocking shutdown if stdin is still open
        readerThread.detach();
    }

    return 0;
}
