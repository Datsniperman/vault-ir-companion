cmake_minimum_required(VERSION 3.22)

project(VaultIREngine VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Always allow standalone DSP sanity test without requiring GUI/JUCE download
option(VAULT_BUILD_TESTS "Build standalone C++ DSP sanity tests" ON)
option(VAULT_BUILD_SIDECAR "Build JUCE VST3/AU hosting sidecar binary" ON)
option(VAULT_COPY_TO_TAURI_BINARIES "Copy built sidecar into src-tauri/binaries/ with Tauri target triple" OFF)

# Pure C++20 DSP static library (zero JUCE dependency for fast, deterministic testing)
add_library(vault_dsp STATIC
    src/DspCore.cpp
    src/DspCore.hpp
)
target_include_directories(vault_dsp PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/src)
if (MSVC)
    target_compile_options(vault_dsp PRIVATE /W4 /O2 /utf-8)
else()
    target_compile_options(vault_dsp PRIVATE -Wall -Wextra -Wpedantic -O2)
endif()

if (VAULT_BUILD_TESTS)
    enable_testing()
    add_executable(dsp_sanity_test tests/dsp_sanity_test.cpp)
    target_link_libraries(dsp_sanity_test PRIVATE vault_dsp)
    add_test(NAME dsp_sanity_test COMMAND dsp_sanity_test)
endif()

if (VAULT_BUILD_SIDECAR)
    set(JUCE_PATH "" CACHE PATH "Optional path to a local JUCE checkout")
    set(JUCE_GIT_TAG "8.0.12" CACHE STRING "JUCE git tag to fetch when JUCE_PATH is not set")

    if (JUCE_PATH AND EXISTS "${JUCE_PATH}/CMakeLists.txt")
        message(STATUS "Using local JUCE at ${JUCE_PATH}")
        add_subdirectory("${JUCE_PATH}" "${CMAKE_BINARY_DIR}/juce_build" EXCLUDE_FROM_ALL)
    else()
        include(FetchContent)
        FetchContent_Declare(
            JUCE
            GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
            GIT_TAG        ${JUCE_GIT_TAG}
            GIT_SHALLOW    TRUE
        )
        FetchContent_MakeAvailable(JUCE)
    endif()

    juce_add_console_app(vault-ir-engine
        COMPANY_NAME "The Mixing Vault"
        PRODUCT_NAME "Vault IR Engine"
        BUNDLE_ID "com.mixingvault.ir-engine"
        VERSION "0.1.0"
        NEEDS_CURL FALSE
        NEEDS_WEB_BROWSER FALSE
    )

    target_sources(vault-ir-engine PRIVATE
        src/main.cpp
        src/PluginHost.hpp
        src/PluginHost.cpp
        src/JsonRpc.hpp
    )

    target_include_directories(vault-ir-engine PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src)

    # Enable VST3 hosting everywhere and AU hosting on macOS
    target_compile_definitions(vault-ir-engine PRIVATE
        JUCE_PLUGINHOST_VST3=1
        JUCE_PLUGINHOST_AU=$<IF:$<PLATFORM_ID:Darwin>,1,0>
        JUCE_PLUGINHOST_LADSPA=0
        JUCE_PLUGINHOST_LV2=0
        JUCE_WEB_BROWSER=0
        JUCE_USE_CURL=0
        JUCE_APPLICATION_NAME_STRING="$<TARGET_PROPERTY:vault-ir-engine,JUCE_PRODUCT_NAME>"
        JUCE_APPLICATION_VERSION_STRING="$<TARGET_PROPERTY:vault-ir-engine,JUCE_VERSION>"
        JUCE_MODAL_LOOPS_PERMITTED=1
    )

    target_link_libraries(vault-ir-engine PRIVATE
        vault_dsp
        juce::juce_audio_processors
        juce::juce_audio_formats
        juce::juce_audio_basics
        juce::juce_dsp
        juce::juce_gui_basics
        juce::juce_gui_extra
        juce::juce_events
        juce::juce_core
        juce::juce_data_structures
        juce::juce_graphics
    PUBLIC
        juce::juce_recommended_config_flags
        juce::juce_recommended_lto_flags
        juce::juce_recommended_warning_flags
    )

    if (WIN32)
        target_compile_definitions(vault-ir-engine PRIVATE _CONSOLE)
    endif()

    if (APPLE)
        set_target_properties(vault-ir-engine PROPERTIES
            MACOSX_BUNDLE FALSE
            OSX_ARCHITECTURES "${CMAKE_OSX_ARCHITECTURES}"
        )
        # JUCE AU hosting references AUGenericView in CoreAudioKit.framework
        target_link_libraries(vault-ir-engine PRIVATE
            "-framework CoreAudioKit"
            "-framework AudioUnit"
            "-framework CoreAudio"
            "-framework AudioToolbox"
            "-framework Cocoa"
        )
    endif()

    if (VAULT_COPY_TO_TAURI_BINARIES)
        # Determine Tauri target triple
        if (WIN32)
            set(TAURI_TRIPLE "x86_64-pc-windows-msvc")
            set(BIN_EXT ".exe")
        elseif (APPLE)
            if (CMAKE_SYSTEM_PROCESSOR MATCHES "arm64|aarch64")
                set(TAURI_TRIPLE "aarch64-apple-darwin")
            else()
                set(TAURI_TRIPLE "x86_64-apple-darwin")
            endif()
            set(BIN_EXT "")
        else()
            set(TAURI_TRIPLE "x86_64-unknown-linux-gnu")
            set(BIN_EXT "")
        endif()

        set(TAURI_BIN_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../src-tauri/binaries")
        add_custom_command(TARGET vault-ir-engine POST_BUILD
            COMMAND ${CMAKE_COMMAND} -E make_directory "${TAURI_BIN_DIR}"
            COMMAND ${CMAKE_COMMAND} -E copy_if_different
                "$<TARGET_FILE:vault-ir-engine>"
                "${TAURI_BIN_DIR}/vault-ir-engine-${TAURI_TRIPLE}${BIN_EXT}"
            COMMENT "Copying sidecar binary to ${TAURI_BIN_DIR}/vault-ir-engine-${TAURI_TRIPLE}${BIN_EXT}"
        )
    endif()
endif()
