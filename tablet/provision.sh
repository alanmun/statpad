#!/usr/bin/env bash
# Sets up a tablet (or the emulator) from the PC over USB: installs the kiosk
# app, makes it the home app and device owner, applies system settings, removes
# the navigation bar, disables unused apps and installs the root script.
# Safe to run again after any change.
#
# Usage: tablet/provision.sh [dashboard host address] [port] [adb serial]
#   tablet:   tablet/provision.sh
#             The tablet is its own host. The page and the code that fetches
#             its data are inside the app, and no other machine is needed.
#             The calendar link and the Google sign-in are copied over from
#             host/.env and host/data/google.json when those exist.
#   emulator: tablet/provision.sh 10.0.2.2 8787 emulator-5554
#             A host on another machine serves the dashboard.
set -euo pipefail

HOST_IP="${1:-}"
[ "$HOST_IP" = "local" ] && HOST_IP=""
HOST_PORT="${2:-8787}"
SERIAL="${3:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
APK="$HERE/../kiosk/app/build/outputs/apk/debug/app-debug.apk"
APP=dev.statpad.kiosk

adb_() { if [ -n "$SERIAL" ]; then adb -s "$SERIAL" "$@"; else adb "$@"; fi; }
sh_() { adb_ shell "$@"; }
step() { echo "== $*"; }

[ -f "$APK" ] || { echo "Build the app first: (cd kiosk && ./gradlew assembleDebug)" >&2; exit 1; }

step "Installing the kiosk app"
adb_ install -r "$APK" >/dev/null
sh_ pm grant "$APP" android.permission.CAMERA
# Brightness from the settings drawer.
sh_ appops set "$APP" WRITE_SETTINGS allow

step "Making it device owner (lets it turn the screen fully off and pin itself)"
# Only possible while the tablet has no accounts, which is the plan anyway.
sh_ dpm set-device-owner "$APP/.AdminReceiver" 2>&1 | grep -E "Success|already" || echo "   not set, see message above"

step "Making it the home app"
# As device owner the app also sets this itself, each time it comes to the front.
sh_ cmd package set-home-activity "$APP/.MainActivity" >/dev/null

step "System settings"
sh_ settings put system screen_brightness_mode 1      # adaptive brightness on
sh_ settings put system screen_off_timeout 30000      # fallback if the app cannot turn the screen off
sh_ settings put global stay_on_while_plugged_in 0
sh_ settings put secure lockscreen.disabled 1
sh_ locksettings set-disabled true >/dev/null 2>&1 || true
sh_ settings put secure doze_enabled 0 2>/dev/null || true
sh_ settings put system accelerometer_rotation 0
sh_ settings put global bluetooth_on 0

step "Removing the navigation bar"
# Pushes the bar off the bottom of the screen, so a swipe up from the bottom
# edge belongs to the dashboard alone. Android ties these offsets to the
# physical sides of the tablet, so the top gets the same one: that is the bottom
# when the tablet stands upside down. Undo with: adb shell wm overscan reset
WINDOWS="$(sh_ dumpsys window windows | tr -d '\r' || true)"
NAV="$(printf '%s\n' "$WINDOWS" | awk '/Window #.*NavigationBar/ {seen=1} seen && /mFrame=/ {print; seen=0}' | head -n 1 | sed -E 's/.*mFrame=\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\].*/\2 \4/' || true)"
NAV_PX=0
if [ -n "$NAV" ]; then
  set -- $NAV
  HEIGHT=$(( $2 - $1 ))
  if [ "$HEIGHT" -gt 0 ] && [ "$HEIGHT" -lt 200 ]; then
    sh_ wm overscan "0,-$HEIGHT,0,-$HEIGHT"
    NAV_PX="$HEIGHT"
    echo "   pushed $HEIGHT px off screen"
  fi
else
  # Already pushed off by an earlier run. Keep the height it used.
  NAV_PX="$(sh_ "dumpsys window displays" | tr -d '\r' | sed -n -E 's/.*mDisplayInfoOverscan=\[0,-([0-9]+)\].*/\1/p' | head -n 1)"
  NAV_PX="${NAV_PX:-0}"
  echo "   no navigation bar found, nothing to do (remembered height: $NAV_PX px)"
fi
# The root script brings the bar back while the dashboard is left with the
# volume keys, and pushes it off again afterwards. It gets the height below.

step "Disabling unused apps (disabled, never deleted)"
for pkg in \
  com.android.email com.android.gallery3d com.android.music com.android.browser \
  org.lineageos.jelly org.lineageos.eleven org.lineageos.snap org.lineageos.recorder \
  org.lineageos.audiofx com.android.calendar com.android.contacts com.android.dialer \
  com.android.messaging com.android.deskclock com.android.calculator2 \
  com.android.documentsui com.android.quicksearchbox org.lineageos.updater \
  com.android.camera2 com.android.printspooler com.android.bluetooth; do
  if sh_ pm list packages | tr -d '\r' | grep -qx "package:$pkg"; then
    sh_ pm disable-user --user 0 "$pkg" >/dev/null 2>&1 && echo "   disabled $pkg" || echo "   could not disable $pkg"
  fi
done

if [ -n "$HOST_IP" ]; then
  step "Pointing the app at the dashboard host"
  sh_ am broadcast -n "$APP/.ConfigReceiver" --es key dashboardUrl --es value "http://$HOST_IP:$HOST_PORT/" >/dev/null
else
  step "Making the tablet its own host"
  # The same settings the host on a PC reads from host/.env, as one small file
  # in the app's private storage. Secrets stay out of anything another app can read.
  ENV_FILE="$HERE/../host/.env"
  GOOGLE_FILE="$HERE/../host/data/google.json"
  JSON="$(mktemp)"
  python3 - "$ENV_FILE" >"$JSON" <<'PY'
import json, os, sys
out = {}
if os.path.exists(sys.argv[1]):
    for line in open(sys.argv[1]):
        line = line.strip()
        if line and not line.startswith('#') and '=' in line:
            key, value = line.split('=', 1)
            if key.startswith('STATPAD_') and value.strip():
                out[key.strip()] = value.strip().strip('"').strip("'")
# The PC's own address settings mean nothing on the tablet.
for key in ('STATPAD_BIND', 'STATPAD_DATA_DIR'):
    out.pop(key, None)
print(json.dumps(out))
PY
  # umask: only the app itself may read these.
  sh_ "run-as $APP sh -c 'umask 077; mkdir -p files/data && cat > files/data/config.json && chmod 700 files/data && chmod 600 files/data/config.json'" <"$JSON"
  if [ "$(sh_ "run-as $APP cat files/data/config.json" | tr -d '\r' | md5sum)" != "$(md5sum <"$JSON")" ]; then
    echo "   the settings did NOT arrive intact on the tablet. Stopping." >&2
    rm -f "$JSON"
    exit 1
  fi
  rm -f "$JSON"
  echo "   settings copied ($( [ -f "$ENV_FILE" ] && echo "from host/.env" || echo "none set, placeholders will show" ))"
  if [ -f "$GOOGLE_FILE" ]; then
    sh_ "run-as $APP sh -c 'umask 077; cat > files/data/google.json && chmod 600 files/data/google.json'" <"$GOOGLE_FILE"
    echo "   Google sign-in copied"
  fi
  sh_ am broadcast -n "$APP/.ConfigReceiver" --es key dashboardUrl --es value local >/dev/null
fi

step "Installing the root script"
CONF="$(mktemp)"
INSTALL="$(mktemp)"
sed -e "s/^HOST_IP=.*/HOST_IP=$HOST_IP/" -e "s/^HOST_PORT=.*/HOST_PORT=$HOST_PORT/" "$HERE/statpad.conf.example" >"$CONF"
echo "NAV_PX=$NAV_PX" >>"$CONF"
cat >"$INSTALL" <<'INSTALL'
mkdir -p /data/local/statpad
cp /data/local/tmp/statpad-root.sh /data/local/tmp/statpad.conf /data/local/statpad/
chmod 700 /data/local/statpad/statpad-root.sh
# The charge limit tool, for the real tablet only.
if [ -f /data/local/tmp/chargecap ]; then
  cp /data/local/tmp/chargecap /data/local/statpad/chargecap
  chmod 700 /data/local/statpad/chargecap
fi
# Magisk runs everything in this folder as root at every boot.
if [ -d /data/adb/service.d ]; then
  printf '#!/system/bin/sh\n/data/local/statpad/statpad-root.sh &\n' >/data/adb/service.d/statpad.sh
  chmod 755 /data/adb/service.d/statpad.sh
  echo "   installed, runs at every boot"
else
  echo "   installed at /data/local/statpad, but no boot hook was found."
  echo "   It will not start by itself after a reboot until one is added."
fi
pkill -f statpad-root.sh
nohup /data/local/statpad/statpad-root.sh >/dev/null 2>&1 &
echo "   started"
INSTALL
# Each file is checked after the copy. A copy that quietly failed once left an
# old script running while everything reported success.
push_checked() {
  adb_ push "$1" "$2" >/dev/null 2>&1 || true
  if [ "$(sh_ md5sum "$2" | cut -d' ' -f1)" != "$(md5sum "$1" | cut -d' ' -f1)" ]; then
    echo "   $2 did NOT arrive intact on the tablet. Stopping." >&2
    exit 1
  fi
}
push_checked "$HERE/statpad-root.sh" /data/local/tmp/statpad-root.sh
push_checked "$CONF" /data/local/tmp/statpad.conf
push_checked "$INSTALL" /data/local/tmp/statpad-install.sh
if [ -z "$HOST_IP" ] && [ -f "$HERE/chargecap/chargecap" ]; then
  push_checked "$HERE/chargecap/chargecap" /data/local/tmp/chargecap
fi
rm -f "$CONF" "$INSTALL"
# Two flavors of "su" exist: Magisk's takes -c, the plain Android one takes a user id.
if sh_ "su -c id" 2>/dev/null | grep -q "uid=0"; then
  sh_ "su -c 'sh /data/local/tmp/statpad-install.sh'"
elif sh_ "su 0 id" 2>/dev/null | grep -q "uid=0"; then
  sh_ "su 0 sh /data/local/tmp/statpad-install.sh"
else
  echo "   no root access on this device: firewall, CPU cap and self-healing are NOT active"
fi

step "Starting the dashboard"
# Ended first, so the app reads the settings and the host address again.
sh_ "su -c 'kill \$(pidof $APP)'" >/dev/null 2>&1 || true
sleep 2
sh_ am start -n "$APP/.MainActivity" >/dev/null
echo "Done."
