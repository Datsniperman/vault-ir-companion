#pragma once

#include <juce_core/juce_core.h>

#include <iostream>
#include <mutex>

namespace vault::rpc {

inline std::mutex& stdoutMutex() {
    static std::mutex m;
    return m;
}

inline void sendJsonLine(const juce::var& payload) {
    const auto text = juce::JSON::toString(payload, /*allOnOneLine=*/true);
    std::lock_guard<std::mutex> lock(stdoutMutex());
    std::cout << text.toStdString() << '\n' << std::flush;
}

inline void sendResult(const juce::var& id, const juce::DynamicObject::Ptr& resultObj) {
    auto* root = new juce::DynamicObject();
    if (!id.isVoid()) root->setProperty("id", id);
    root->setProperty("ok", true);
    root->setProperty("result", juce::var(resultObj.get()));
    sendJsonLine(juce::var(root));
}

inline void sendError(const juce::var& id, const juce::String& message, const juce::String& code = "ENGINE_ERROR") {
    auto* root = new juce::DynamicObject();
    if (!id.isVoid()) root->setProperty("id", id);
    root->setProperty("ok", false);

    auto* err = new juce::DynamicObject();
    err->setProperty("code", code);
    err->setProperty("message", message);
    root->setProperty("error", juce::var(err));
    sendJsonLine(juce::var(root));
}

inline void sendProgress(const juce::var& id, const juce::String& stage, double percent) {
    auto* root = new juce::DynamicObject();
    root->setProperty("event", "progress");
    if (!id.isVoid()) root->setProperty("id", id);
    root->setProperty("stage", stage);
    root->setProperty("percent", juce::jlimit(0.0, 100.0, percent));
    sendJsonLine(juce::var(root));
}

inline void sendEvent(const juce::String& name, const juce::DynamicObject::Ptr& data = nullptr) {
    auto* root = new juce::DynamicObject();
    root->setProperty("event", name);
    if (data != nullptr) {
        root->setProperty("data", juce::var(data.get()));
    }
    sendJsonLine(juce::var(root));
}

inline void logStderr(const juce::String& msg) {
    std::cerr << "[vault-ir-engine] " << msg.toStdString() << '\n' << std::flush;
}

} // namespace vault::rpc
