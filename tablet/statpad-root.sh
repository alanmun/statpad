#!/system/bin/sh
# statpad root script. Runs once at boot as root and then stays running.
#
# It owns everything that needs root, so the kiosk app itself can stay an
# ordinary app:
#   - firewall: nothing may connect to the tablet. Going out, only https,
#     name lookups and the time server are allowed. With a dashboard host on
#     another machine (HOST_IP set), the tablet may reach that host and
#     nothing else.
#   - processor speed cap while the screen is off
#   - self-healing: restart the app if it dies, restart Android's camera
#     service when the app asks, bounce wifi when it has dropped
#   - optional weekly reboot
#   - the navigation bar: off screen normally, back while the dashboard is left
#
#   - charge limit: the charger chip is told to charge the battery to a lower
#     voltage than full. The kernel has no switch for this, so the small
#     chargecap tool talks to the chip (see tablet/chargecap, docs/findings.md)
#
# Usage: statpad-root.sh          run forever (how it runs at boot)
#        statpad-root.sh once     apply firewall and settings, then exit
#        statpad-root.sh unblock  remove the firewall rules

DIR=/data/local/statpad
CONF=$DIR/statpad.conf
LOG=$DIR/root.log
APP=dev.statpad.kiosk
APP_FILES=/data/media/0/Android/data/$APP/files

HOST_IP=
HOST_PORT=8787
NTP_IP=162.159.200.1
CPU_CAP_KHZ=800000
CPU_FULL_KHZ=1400000
WEEKLY_REBOOT=1
CHARGE_MAX_MV=0
NAV_PX=0
[ -f "$CONF" ] && . "$CONF"

IS_EMULATOR=0
[ "$(getprop ro.kernel.qemu)" = "1" ] && IS_EMULATOR=1

log() {
  if [ -f "$LOG" ] && [ "$(wc -c <"$LOG")" -gt 500000 ]; then mv "$LOG" "$LOG.1"; fi
  echo "$(date '+%Y-%m-%d %H:%M:%S') $*" >>"$LOG"
}

# ---------- firewall ----------

firewall_clear() {
  for t in iptables ip6tables; do
    $t -D OUTPUT -j STATPAD_OUT 2>/dev/null
    $t -D INPUT -j STATPAD_IN 2>/dev/null
    $t -F STATPAD_OUT 2>/dev/null; $t -X STATPAD_OUT 2>/dev/null
    $t -F STATPAD_IN 2>/dev/null; $t -X STATPAD_IN 2>/dev/null
  done
}

firewall_apply() {
  firewall_clear

  iptables -N STATPAD_OUT
  iptables -A STATPAD_OUT -o lo -j ACCEPT
  iptables -A STATPAD_OUT -m state --state ESTABLISHED,RELATED -j ACCEPT
  if [ -n "$HOST_IP" ]; then
    iptables -A STATPAD_OUT -p tcp -d "$HOST_IP" --dport "$HOST_PORT" -j ACCEPT
    iptables -A STATPAD_OUT -p icmp -d "$HOST_IP" -j ACCEPT
  else
    # The tablet is its own host. The app fetches weather, calendar and alerts
    # itself, so https and name lookups may go out.
    #
    # Not narrowed to the app with "-m owner --uid-owner". That was tried on
    # 2026-12-22 during a run of crashes and dropped. The crashes were more
    # likely the processor overclock (see docs/findings.md), so the rule was
    # never proven guilty, but Alan does not want the extra lock-down anyway.
    iptables -A STATPAD_OUT -p udp --dport 53 -j ACCEPT
    iptables -A STATPAD_OUT -p tcp --dport 53 -j ACCEPT
    iptables -A STATPAD_OUT -p tcp --dport 443 -j ACCEPT
  fi
  iptables -A STATPAD_OUT -p udp -d "$NTP_IP" --dport 123 -j ACCEPT
  # Getting an address from the router.
  iptables -A STATPAD_OUT -p udp --dport 67:68 -j ACCEPT
  # Refuse, rather than silently drop, so blocked attempts fail at once.
  iptables -A STATPAD_OUT -j REJECT

  iptables -N STATPAD_IN
  iptables -A STATPAD_IN -i lo -j ACCEPT
  iptables -A STATPAD_IN -m state --state ESTABLISHED,RELATED -j ACCEPT
  iptables -A STATPAD_IN -p udp --sport 67:68 -j ACCEPT
  # The emulator's debug link arrives over its virtual network. A real tablet
  # is debugged over the USB cable, which the firewall never sees.
  [ "$IS_EMULATOR" = "1" ] && iptables -A STATPAD_IN -p tcp --dport 5555 -j ACCEPT
  iptables -A STATPAD_IN -j DROP

  iptables -I OUTPUT 1 -j STATPAD_OUT
  iptables -I INPUT 1 -j STATPAD_IN

  # Nothing at all over IPv6.
  ip6tables -N STATPAD_OUT
  ip6tables -A STATPAD_OUT -o lo -j ACCEPT
  ip6tables -A STATPAD_OUT -j REJECT
  ip6tables -N STATPAD_IN
  ip6tables -A STATPAD_IN -i lo -j ACCEPT
  ip6tables -A STATPAD_IN -j DROP
  ip6tables -I OUTPUT 1 -j STATPAD_OUT
  ip6tables -I INPUT 1 -j STATPAD_IN

  log "firewall applied host=${HOST_IP:-none, https out} ntp=$NTP_IP"
}

# ---------- one-time system settings ----------

system_settings() {
  # Debugging over the network is turned off for good. USB debugging stays.
  if [ "$IS_EMULATOR" = "0" ]; then
    # Setting it restarts adb, which looks like the cable being pulled. Only when needed.
    [ "$(getprop service.adb.tcp.port)" = "-1" ] || setprop service.adb.tcp.port -1
    settings put global adb_wifi_enabled 0
  fi
  settings put global ntp_server "$NTP_IP"
  settings put global auto_time 1
  # No background check-ins with third parties.
  settings put global captive_portal_mode 0
  settings put global private_dns_mode off
  settings put global bluetooth_on 0
  svc bluetooth disable 2>/dev/null
}

# ---------- processor cap ----------

screen_is_on() {
  dumpsys power 2>/dev/null | grep -q "mWakefulness=Awake"
}

CPU_STATE=""
cpu_apply() {
  local want="$1" f max
  [ "$want" = "$CPU_STATE" ] && return
  for f in /sys/devices/system/cpu/cpu[0-9]*/cpufreq/scaling_max_freq; do
    [ -f "$f" ] || continue
    if [ "$want" = "capped" ]; then
      echo "$CPU_CAP_KHZ" >"$f" 2>/dev/null
    else
      # Never the kernel's own top step: on the Note 10.1 that is 1.8 GHz, an
      # overclock of a 1.4 GHz chip, and the tablet crashed at random on it.
      max="$(cat "${f%scaling_max_freq}cpuinfo_max_freq" 2>/dev/null)"
      [ -n "$max" ] && [ "$max" -lt "$CPU_FULL_KHZ" ] && echo "$max" >"$f" 2>/dev/null || echo "$CPU_FULL_KHZ" >"$f" 2>/dev/null
    fi
  done
  CPU_STATE="$want"
}

# ---------- navigation bar ----------

# The bar is pushed off the screen edge so a swipe up from the bottom belongs
# to the dashboard. While the dashboard is left with the volume keys, the app
# leaves a "maintenance" file and the bar has to come back. The app asks
# Android for this itself. This is the backstop in case that did not work.
NAV_STATE=""
nav_apply() {
  [ "$NAV_PX" -gt 0 ] 2>/dev/null || return
  local want=hidden
  [ -f "$APP_FILES/maintenance" ] && want=shown
  [ "$want" = "$NAV_STATE" ] && return
  if [ "$want" = "shown" ]; then
    wm overscan reset
  else
    wm overscan "0,-$NAV_PX,0,-$NAV_PX"
  fi
  NAV_STATE="$want"
  log "navigation bar $want"
}

# ---------- self-healing ----------

HEARTBEAT_MISSES=0
heal_app() {
  local beat now age
  beat="$(cat "$APP_FILES/heartbeat" 2>/dev/null)"
  now="$(date +%s)"
  age=$((now - ${beat:-0}))
  if [ "$age" -lt 120 ]; then
    HEARTBEAT_MISSES=0
    return
  fi
  HEARTBEAT_MISSES=$((HEARTBEAT_MISSES + 1))
  if [ "$HEARTBEAT_MISSES" -ge 3 ]; then
    log "app heartbeat is ${age}s old, killing and starting it"
    # Android refuses to force-stop a device owner app, so end its process.
    kill -9 $(pidof "$APP") 2>/dev/null
    HEARTBEAT_MISSES=0
  else
    log "app heartbeat is ${age}s old, starting the service"
  fi
  am start-foreground-service -n "$APP/.KioskService" >/dev/null 2>&1
}

heal_camera() {
  [ -f "$APP_FILES/request-restart-camera-service" ] || return
  rm -f "$APP_FILES/request-restart-camera-service"
  log "app asked for a camera service restart"
  # Android starts it again by itself.
  killall cameraserver 2>/dev/null || killall mediaserver 2>/dev/null
}

PING_FAILS=0
heal_wifi() {
  # With a host on another machine, wifi is working when that host answers.
  # Otherwise it is working when the tablet holds an address on the network.
  if [ -n "$HOST_IP" ]; then
    ping -c 1 -W 3 "$HOST_IP" >/dev/null 2>&1 && { PING_FAILS=0; return; }
  else
    ip -4 addr show wlan0 2>/dev/null | grep -q "inet " && { PING_FAILS=0; return; }
  fi
  PING_FAILS=$((PING_FAILS + 1))
  # Four misses in a row is two minutes. Then again every ten minutes.
  if [ "$PING_FAILS" -eq 4 ] || [ $((PING_FAILS % 20)) -eq 0 ]; then
    log "wifi looks down, $PING_FAILS checks in a row, switching it off and on"
    svc wifi disable
    sleep 5
    svc wifi enable
  fi
}

weekly_reboot() {
  [ "$WEEKLY_REBOOT" = "1" ] || return
  local up
  up="$(cut -d. -f1 /proc/uptime)"
  [ "$up" -gt 604800 ] || return
  [ "$(date +%H)" = "04" ] || return
  screen_is_on && return
  log "up for more than a week, rebooting"
  reboot
}

# The kernel's driver puts the charger chip back to 4.20 V (a full battery)
# every time it starts charging afresh: at boot, when the cable goes in, and
# when it tops up. So the lower voltage is looked at every ten seconds and
# set again when it has gone.
charge_cap() {
  [ "$IS_EMULATOR" = "0" ] || return
  [ "$CHARGE_MAX_MV" -ge 3900 ] 2>/dev/null && [ "$CHARGE_MAX_MV" -lt 4200 ] || return
  [ -x "$DIR/chargecap" ] || return
  local now
  now="$("$DIR/chargecap" float 2>/dev/null)"
  # Whole steps of 20 mV: the chip may hold a little less than was asked.
  if [ -z "$now" ] || [ "$now" -gt "$CHARGE_MAX_MV" ]; then
    log "charge voltage was ${now:-unreadable} mV, now $("$DIR/chargecap" float "$CHARGE_MAX_MV" 2>&1) mV"
    return
  fi
  charge_restart
}

# Once the chip has finished a charge it never starts another by itself, and
# the kernel's driver only starts one for a battery it believes is full, which
# a battery held at 80% never is. Seen on 24 and 25 December: on a weak USB
# port the battery fell from 98% to 46% while plugged in and was not charged
# again until the cable was pulled and put back. So when the battery has
# sagged well under the target, the cable is in and no current is going in, a
# new charge is started here. At most once in ten minutes.
CHARGE_RESTARTED=0
charge_restart() {
  local supply=/sys/class/power_supply mv up
  [ "$(cat $supply/ac/online 2>/dev/null)" = "1" ] || [ "$(cat $supply/usb/online 2>/dev/null)" = "1" ] || return
  mv=$(($(cat $supply/battery/voltage_now 2>/dev/null || echo 0) / 1000))
  [ "$mv" -gt 0 ] && [ "$mv" -lt $((CHARGE_MAX_MV - 100)) ] || return
  [ "$("$DIR/chargecap" charging 2>/dev/null)" = "0" ] || return
  up="$(cut -d. -f1 /proc/uptime)"
  [ $((up - CHARGE_RESTARTED)) -ge 600 ] || return
  CHARGE_RESTARTED=$up
  "$DIR/chargecap" restart
  log "battery at ${mv} mV and not charging, started a new charge"
}

# ---------- main ----------

mkdir -p "$DIR"

case "$1" in
  unblock)
    firewall_clear
    log "firewall removed by hand"
    exit 0
    ;;
esac

log "start emulator=$IS_EMULATOR cpu_max_found=$(cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_max_freq 2>/dev/null)"
firewall_apply
system_settings
[ "$1" = "once" ] && exit 0

TICK=0
while true; do
  # Every 2 seconds: only a look for one file, so leaving the dashboard with
  # the volume keys brings the navigation bar back quickly.
  nav_apply
  if [ $((TICK % 5)) -eq 0 ]; then
    if screen_is_on; then cpu_apply full; else cpu_apply capped; fi
    # Rules can be wiped when the network restarts. Put them back if missing.
    iptables -C OUTPUT -j STATPAD_OUT 2>/dev/null || firewall_apply
    charge_cap
  fi
  if [ $((TICK % 15)) -eq 0 ]; then
    heal_app
    heal_camera
    heal_wifi
    weekly_reboot
  fi
  TICK=$((TICK + 1))
  sleep 2
done
