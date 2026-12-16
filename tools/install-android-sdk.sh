#!/usr/bin/env bash
set -euo pipefail

# User-level Android toolchain: Temurin JDK 17 in ~/.local/share/jdks/temurin-17 and the
# Android SDK in ~/Android/Sdk (command-line tools, platform-tools, accepted licenses).
# No sudo. Fedora 45 has no JDK 17 package, and Gradle needs that version.
# The shell has to set JAVA_HOME and ANDROID_HOME to these folders, and put
# platform-tools and cmdline-tools/latest/bin on PATH.

CMDLINE_TOOLS_ZIP="commandlinetools-linux-13114758_latest.zip"
JDK_DIR="$HOME/.local/share/jdks/temurin-17"
SDK_DIR="$HOME/Android/Sdk"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

if [ ! -x "$JDK_DIR/bin/java" ]; then
  echo "android-sdk: installing Temurin JDK 17 to $JDK_DIR"
  curl -fsSL -o "$tmp/jdk.tar.gz" \
    "https://api.adoptium.net/v3/binary/latest/17/ga/linux/x64/jdk/hotspot/normal/eclipse"
  mkdir -p "$JDK_DIR"
  tar -xzf "$tmp/jdk.tar.gz" -C "$JDK_DIR" --strip-components=1
fi
export JAVA_HOME="$JDK_DIR"

if [ ! -x "$SDK_DIR/cmdline-tools/latest/bin/sdkmanager" ]; then
  echo "android-sdk: installing command-line tools to $SDK_DIR"
  curl -fsSL -o "$tmp/cmdline.zip" "https://dl.google.com/android/repository/$CMDLINE_TOOLS_ZIP"
  unzip -q "$tmp/cmdline.zip" -d "$tmp"
  mkdir -p "$SDK_DIR/cmdline-tools"
  rm -rf "$SDK_DIR/cmdline-tools/latest"
  mv "$tmp/cmdline-tools" "$SDK_DIR/cmdline-tools/latest"
fi

sdkmanager="$SDK_DIR/cmdline-tools/latest/bin/sdkmanager"
# Accepting the licenses lets the Android Gradle plugin download the platform, build-tools
# and NDK versions a project asks for on its first build.
set +o pipefail
yes | "$sdkmanager" --sdk_root="$SDK_DIR" --licenses >/dev/null
set -o pipefail
"$sdkmanager" --sdk_root="$SDK_DIR" --install "platform-tools" >/dev/null
echo "android-sdk: $("$SDK_DIR/platform-tools/adb" version | head -1)"
