#!/usr/bin/env bash
# Boots the "statpad" virtual tablet with no window, no sound and no access to the
# PC's camera or microphone, then waits until Android has finished booting.
# Stop it with: adb -s emulator-5554 emu kill
#
# SLOW=1 starves the emulator of processor time, so everything runs several
# times slower, roughly like the tablet's 2012 chip. It is a stress test for
# "is this obviously too heavy", not a prediction of the real frame rate.
# SLOW_QUOTA sets how much of one PC core it gets in total (default 40%).
set -euo pipefail

export ANDROID_AVD_HOME="${ANDROID_AVD_HOME:-$HOME/.android/avd}"
SDK="${ANDROID_HOME:-$HOME/Android/Sdk}"
LOG="${1:-/tmp/statpad-emulator.log}"

# No core dumps: a crashing emulator must not raise a crash popup on the desktop.
ulimit -c 0

if adb devices | grep -q "^emulator-5554"; then
  echo "Emulator already running."
else
  THROTTLE=()
  if [ "${SLOW:-0}" = "1" ]; then
    THROTTLE=(systemd-run --user --scope --quiet -p "CPUQuota=${SLOW_QUOTA:-40%}")
    echo "Slow mode: limited to ${SLOW_QUOTA:-40%} of one core."
  fi
  nohup "${THROTTLE[@]}" "$SDK/emulator/emulator" -avd statpad \
    -no-window -no-audio -no-boot-anim -no-snapshot \
    -camera-front emulated -camera-back emulated \
    -gpu swangle_indirect \
    >"$LOG" 2>&1 &
  EMU_PID=$!
  echo "Emulator starting, log at $LOG"
  sleep 5
  if ! kill -0 "$EMU_PID" 2>/dev/null; then
    echo "Emulator exited early:" >&2
    tail -5 "$LOG" >&2
    exit 1
  fi
fi

adb -s emulator-5554 wait-for-device
until [ "$(adb -s emulator-5554 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do
  sleep 2
done
echo "Booted: Android $(adb -s emulator-5554 shell getprop ro.build.version.release | tr -d '\r')"
