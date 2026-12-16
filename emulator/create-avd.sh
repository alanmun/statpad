#!/usr/bin/env bash
# Creates the "statpad" virtual tablet: plain Android 9 (API 28), no Google apps,
# 1280x800 at 160 dpi, 2 GB RAM. Mirrors the Galaxy Note 10.1 as closely as an
# emulator can. Safe to re-run; it recreates the device from scratch.
set -euo pipefail

# avdmanager and the emulator disagree on the default folder, so pin it.
export ANDROID_AVD_HOME="${ANDROID_AVD_HOME:-$HOME/.android/avd}"
mkdir -p "$ANDROID_AVD_HOME"

IMAGE="system-images;android-28;default;x86_64"
NAME="statpad"

(yes || true) | sdkmanager "emulator" "$IMAGE" >/dev/null
echo no | avdmanager create avd -n "$NAME" -k "$IMAGE" -d "10.1in WXGA (Tablet)" --force >/dev/null

AVD_DIR="$ANDROID_AVD_HOME/$NAME.avd"
CONFIG="$AVD_DIR/config.ini"

set_key() {
  if grep -q "^$1=" "$CONFIG"; then
    sed -i "s|^$1=.*|$1=$2|" "$CONFIG"
  else
    echo "$1=$2" >>"$CONFIG"
  fi
}

set_key hw.lcd.width 1280
set_key hw.lcd.height 800
set_key hw.lcd.density 160
set_key hw.initialOrientation landscape
set_key hw.ramSize 2048
set_key hw.cpu.ncore 4
set_key hw.keyboard yes
set_key hw.mainKeys no
set_key hw.gps no
# Synthetic cameras only. Never "webcam0": that would open the PC's real camera.
set_key hw.camera.front emulated
set_key hw.camera.back emulated
# The PC's microphone and speakers are never attached.
set_key hw.audioInput no
set_key hw.audioOutput no
set_key hw.sensors.light yes
set_key hw.accelerometer yes
set_key disk.dataPartition.size 4G

echo "Created $NAME at $AVD_DIR"
