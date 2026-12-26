# Findings so far

Things learned while building without the tablet. Dated 15 December 2026.

## The kernel has no switch to stop charging

Read from the ROM author's kernel source (`html6405/android_kernel_samsung_smdk4412`, branch `lineage-16.0`, config `lineageos_n8013_defconfig`). The tablet uses the battery driver `drivers/power/sec_battery_px.c` with the charger chip driver `drivers/battery/smb347_charger.c`.

- The driver exposes no on/off control for charging.
- The only charging-related controls it accepts are `batt_current_now` and `siop_activated`. Both only choose between two charge speeds (about 450 mA and full speed). Neither stops charging.
- So the kernel's own controls cannot hold the charge below full. The first conclusion was a smart plug. On 23 December a way around the kernel was found: see "Charge limit through the charger chip" below.

This came from reading source. It was confirmed on the tablet on 22 December 2026.

The smart plug plan, and the question of what would switch it, is dropped unless the chip route fails.

## What the emulator proved

Run on a headless Android 9 emulator (1280 x 800, 160 dpi, no Google apps), whose built-in browser engine is from 2018 and older than the one the tablet will have.

| Checked | Result |
| --- | --- |
| Page renders and loads data in the old browser engine | Works, at the full 1280 x 800 |
| App is the home app and comes back after a reboot | Works, pinned as the only app |
| Camera motion wakes the screen | Works |
| Screen turns truly off when the hold runs out | Works (display state off, not a black picture) |
| Bump wakes the screen while it is fully off | Works with simulated accelerometer input |
| Tap guard swallows a tap right after waking, lets the next through | Works |
| Camera service killed: app recovers by itself | Works. Watchdog steps 1 and 2 seen for real, step 3 covered by unit tests only |
| Nightly restart is silent | Works, screen stays off |
| Firewall | Host reachable. Other addresses, other ports on the host, ping and name lookups all blocked |
| Swipe up from the bottom edge opens settings | Works once the navigation bar is pushed off screen |
| Upside down: picture, touch, keyboard, bump wake, hidden navigation bar, turning while asleep, cold boot | Works with simulated accelerometer input. Held in portrait or laid flat, it keeps the last landscape |
| Page makes no third-party requests | Enforced twice: the page's security policy and the app both refuse them |

## What only the real tablet can answer

- Whether the front camera driver is stable, and whether held open or opened per sample suits it better. Both modes are built. Switch with the `cameraHeldOpen` setting.
- Whether bump wake works on the real accelerometer with the screen off.
- Whether turning upside down works on the real accelerometer. If the ROM gets it wrong, `screenOrientation` in the app's manifest can be fixed to `reverseLandscape`.
- Frame rate. The emulator holds 60 frames a second at full speed. Starved to roughly a quarter of that speed it dropped to 30 to 45 during scrolling, but its graphics are drawn in software, so this says little about the tablet. The app logs real frame timings (`perf` lines) every time the screen is touched.
- The CPU cap value. 800 MHz while the screen is off is a placeholder.
- Light sensor dimming, heat, power draw.
- Boot when power is connected. This needs a change to the tablet's offline charging mode and cannot be done from a script that only runs after boot.

## Not settled

- **TWRP version.** Settled on 21 December 2026. The ROM thread's download section links the official builds at twrp.me, which the ROM's author maintains. "TWRP 3.3.0" in the thread is the minimum, from 2020. The plan is 3.7.0_9-0 for the n8010, with 3.6.2_9-0 as the fallback. Both are smaller than the tablet's 8 MB recovery partition.
- **Install steps.** Read on 21 December 2026 from the author's page, `https://www.mhs-solutions.com/instructions/`. There is no repartition step. Flash TWRP from download mode with `heimdall flash --RECOVERY <file>.img`. Then hold power and volume up until it restarts, let go of power at once and keep volume up held until TWRP shows. In TWRP: Wipe, factory reset, then Advanced Wipe on System, then install the ROM zip, then restart to system.
- **Root method.** Magisk, decided by Alan on 21 December 2026. It has a boot folder to start the root script, which LineageOS's own root add-on lacks, and the ROM's author assumes it.
- **A newer ROM exists.** The same author now publishes LineageOS 23.2 (Android 16) for this tablet, marked alpha. The handoff doc rejected the Android 13 beta for stability, so this is noted and not acted on.

## Read from the real tablet on stock Android

Read over USB on 21 December 2026, before flashing.

| Item | Value |
| --- | --- |
| Model | GT-N8013, device name `p4notewifi` |
| Android | 4.1.2, build JZO54K.N8013UEUCOI1 |
| Bootloader | N8013UEUCOI1 |
| USB serial | 410741c049d42195 |
| Battery | 35%, 3.807 V, 25.1 °C, health reported good |
| Storage | 15.4 GB chip. System partition 1.4 GB, data 11.9 GB |

- On a PC USB port the tablet reports "discharging". The port gives too little current to charge it with the screen on, so it has to be on the wall charger to gain charge.

## Flashed on 22 December 2026

The tablet now runs LineageOS 16.0 (`16.0-20220109-HTML6405-n8010`, Android 9, kernel 3.0.101, security patch 2021-12-05), with TWRP 3.7.0_9-0 as recovery and Magisk 31.1 for root. Its built-in browser engine is version 96.

How it went, for the next time:

- Stock Android puts its own recovery back at every boot (`/system/etc/install-recovery.sh`). The first try booted Android by mistake and lost TWRP. After flashing TWRP, the tablet has to go straight into recovery: hold power and volume up, let go of power at the "Samsung Galaxy Note 10.1" logo, keep volume up held until TWRP shows.
- From a running Android with USB debugging on, `adb reboot download` and `adb reboot recovery` work, so the buttons are only needed for that one step.
- TWRP can be driven from the PC: `adb shell twrp wipe data`, `twrp wipe system`, `twrp install /sdcard/<file>.zip`.
- Before wiping, the EFS and PARAM partitions were copied to the PC and checked against the tablet. They are in `~/Downloads/statpad-flash/backup/`, next to the ROM, TWRP and Magisk files used.
- Magisk installed from TWRP boots but asks to be installed again from inside its app ("Recovery mode cannot get correct device info"). Home, Install, "Direct install", then restart, fixes it.
- Magisk 31.1 has no root popup any more. Root is given ahead of time in the app: Superuser tab, "Grant Superuser", pick the app. Shell was given root this way. A root request from an app that is not on the list is refused at once and silently.
- The Magisk app only grants root while the screen is on and unlocked. The lock screen is turned off (`locksettings set-disabled true`).

Checked on the new system:

| Checked | Result |
| --- | --- |
| Charging switch | None, as the source said. `/sys/class/power_supply/battery/` has only `batt_current_now` and `siop_activated` to write. A smart plug looked necessary, until the chip route below. |
| Sensors present | Accelerometer (LSM330DLC), gyroscope, compass, light sensor (AL3201). None is a wake-up sensor, so bump wake with the screen off depends on the app keeping the CPU awake. Not yet tested. |
| Cameras present | Two, back and front. Not yet opened. |
| CPU speeds | 100 MHz to 1800 MHz in steps of 100. Governor `pegasusq`, which switches unused cores off by itself. |
| Magisk boot folder | `/data/adb/service.d` exists, so `tablet/provision.sh` can install the root script. |

Still to check: wifi, front camera, light sensor dimming, microphone, clock sync.

## First run of the dashboard on the tablet, 22 December 2026

`tablet/provision.sh 192.168.1.8` ran clean, with the host on Alan's PC and the tablet on wifi.

| Checked | Result |
| --- | --- |
| Wifi | Works |
| App as device owner and home app | Set |
| Page loads | Yes, at 1280 x 800, sample calendar |
| Frame rate while touched | 43 to 60 frames a second, worst single frame 167 ms, with no CPU cap while the screen is on |
| Front camera | Opened by the app in held-open mode. Not yet watched over time |
| Firewall | Host reachable. Another address on port 80 is refused |
| Root script | Running, and started from Magisk's boot folder. Not yet checked across a reboot |
| Navigation bar | Pushed 48 px off screen |

Still to check: motion wake, bump wake, true screen off, light sensor dimming, clock sync, surviving a reboot, upside down, the hour-long supervised run.

## The tablet as its own host, 22 December 2026

The host now runs inside the app (see the handoff doc). `tablet/provision.sh` with no address sets this up.

| Checked | Result |
| --- | --- |
| Host starts inside the app | Yes: "host ready" in the log about three seconds after the app starts |
| Tablet fetches its own weather | Yes, with the PC out of the picture |
| Motion wake on the real camera | Works |
| Volume up and down together | Leaves to Android's home screen, lock released, navigation bar back within a second. Tested with simulated key presses, not yet by hand |
| Returning by starting statpad | Locked again, home app set back, navigation bar pushed off |
| Restart with nothing plugged into a PC's host | Comes up by itself: root script about 15 seconds after power-on, app and data about a minute after |

Still to check by hand or over time: the brightness slider and Auto, the battery line in settings, bump wake, true screen off, light sensor dimming, clock sync, upside down, the hour-long supervised run.

### The crashes: the processor was overclocked

In this mode the tablet kept crashing: three restarts in a row about a minute after boot, one frozen screen (the app and the system interface both stuck waiting for the display service, until Android's watchdog killed the system process), and one more restart 214 seconds after a boot. The kernel's crash records (`/proc/last_kmsg`) showed a processor core jumping to a nonsense address while idle. In the last one the address differed from the correct one by two flipped bits, which is what hardware pushed past its limits looks like, not a software bug.

Cause, most likely: the root script lifted the speed cap to "the highest the kernel offers" whenever the screen was on. On this kernel that is 1.8 GHz, on a chip Samsung ran at 1.4 GHz. The speed log showed the processor spending most of its time there. LineageOS by itself starts at 1.6 GHz, also above stock.

Fix: the root script now holds the top speed at 1.4 GHz with the screen on (`CPU_FULL_KHZ`). After that it restarted cleanly, came up by itself with data, and ran 12 minutes without trouble, never above 1.4 GHz. That is encouraging but not proof: it once ran 13 minutes at the higher speed too. The hour-long supervised run is the real test.

Two things were blamed before this was found, on timing alone, and are probably innocent:

- A firewall rule limited to the kiosk app (`iptables -m owner --uid-owner`). It was removed during the crash loop and the tablet then stayed up for 13 minutes, but it had also been active for four minutes without a crash. It stays out because Alan does not want that lock-down, not because it is proven harmful.
- The second, hidden web view, for the frozen screen.

If crashes come back at 1.4 GHz, look next at the 12-year-old battery sagging under load.

### Smaller lessons

- A crash while the app was being installed made Android forget the app entirely. Running `provision.sh` again restored it.
- `provision.sh` once reported success while its copy of the root script had quietly failed, leaving the old script running. It now checks every file it copies and stops if one differs.
- The root script used to set the adb network port on every start, which restarts adb and looks like the cable being pulled. It now only sets it when it differs.
- An app cannot run `wm overscan`, even with the secure-settings permission granted. Only the root script can move the navigation bar.
- Magisk 31.1 no longer asks on screen when something requests root. Access is granted ahead of time in its Superuser tab.
- After power-on the root script starts about 15 seconds after power-on and the app about a minute after.
- The first data fetch after a boot fails, because the app starts before wifi is up. The host retries a failed source at the next tick, and the app ticks when the network appears.

## Brightness, 22 December 2026

- The light sensor reads Alan's lit room as about 90 to 115 lux. Android's built-in curve (16 steps, readable by the app) gives 59 of 255 for that, which Alan found far too dim. He wants full brightness in that light.
- Writing the brightness setting while adaptive brightness is on works as a correction on this ROM: Android then holds that level for that light. The slider uses this.
- The app's brightness memory works: with "91 lux means 255" saved, the level was knocked down to 80 over USB and the app put it back within 15 seconds.
- The saved point for a lit room was put in over USB, not with the slider. Dragging the slider by hand, and how the evening looks with only this one point saved, are still to be seen.
- Checked by Alan by hand the same day: his real Google calendar shows, volume up and down together leaves and returns, upside down works, and the slider works but was hard to grab. The slider was then made taller with a bigger handle, and any touch along it now moves the handle to the finger.
- 99 minutes up without a crash after the processor was held at 1.4 GHz, against random crashes within minutes before.

### What the slider and Auto taught, same day

- Letting go of the slider dropped the screen back to dim for about nine seconds. While the slider shows its live preview, Android's adaptive brightness is switched off and throws a correction away. The level is now saved 0.4 seconds after the preview is taken off. Not yet confirmed by Alan.
- Switching Auto on, or the screen lighting up, started dim for about a second: Android starts again from its own curve. The app now checks five times a second for the first five seconds. Not yet confirmed by Alan.
- A hand on the slider shades the light sensor. Two drags to full made in the lit room were saved as "5 lux" and "3 lux". With "3 lux means full" saved, a dark room went wrong: the sensor hops between 0 and 7 lux there, so the screen jumped between about 50 and 255 every five seconds (seen in the log from 15:46 and from 17:12), and it did not dim for the dark. Alan's report: "it didn't react to me in very dark conditions".
- Fixed two ways. A correction is now saved with the light from three seconds before the finger touched the slider. And the level is worked out from a steadied light reading, which only moves once the light has stayed clearly different (beyond 30% and 5 lux) for four seconds. The wrong point was deleted from the tablet over USB, leaving "91 lux means 255".
- After the fix, in the dark room: the screen settled at 53 of 255 and stayed there for the 90 seconds it was watched, with no further correction in the log.
- Motion wake in a dark room is not expected to work. The camera cannot see there, which is the decided way the tablet stays asleep at night (see the handoff doc). A bump still wakes it. If Alan meant the screen did not wake, that is this, not a fault.
- Still to see by hand: a slider drag with the new build, and whether 53 of 255 is the right level for the dark.

## Overnight on the charger, 23 December 2026

Read over USB at 01:38 after about 16 hours plugged in:

- Up 12 hours 52 minutes with no crash and no app restart since the last install at 17:16.
- Battery at 100%, health reported as good, 4.109 V, 28.6 °C. Over the whole log the battery stayed between 25.7 and 31.9 °C.
- On this, Alan decided to keep the original battery and run unattended (see the handoff doc).

### How worn the battery is

The fuel gauge chip keeps its own estimate, readable as root from `/sys/class/power_supply/battery/fg_capacity`. On 23 December it read `0x2eee 0x315e 0x3154 0x2e90`. Taking the first value as the chip's learned full capacity in half-milliamp-hours (the usual reading for this chip; the field order is from memory of the kernel source, not checked): 6007 mAh, about 86% of the 7000 mAh it was sold with. The second and third values come out higher (about 6300 mAh), so the chip has not settled yet. It refines the number over full charge and discharge cycles and has had very few since 2014. Read it as "roughly 85 to 90%", not as a measurement.

Also seen: on a PC's USB port the battery was draining slightly (about 90 mA) with the screen on. A PC port gives too little current. The wall charger is what it should live on.

## Charge limit through the charger chip, 23 December 2026

The charger chip (Summit SMB347, I2C bus 13, address 0x06) can be reached as root through `/dev/i2c-13`, past the kernel driver. The driver's source shows it sets the chip's "float voltage", the voltage the battery is charged to, to 4.20 V every time it starts charging (register 0x03, value 0x63). Lowering that register makes the chip stop at a lower voltage. `tablet/chargecap` is a small tool that does only this, and the root script uses it (`CHARGE_MAX_MV`, set to 4000).

Why the voltage, not "stop at 80% and start at 70%": the chip keeps powering the tablet from the cable while it holds the battery at the set voltage, so the battery is not cycled up and down all day.

Seen on the tablet, on a PC's USB port with the screen on:

| Checked | Result |
| --- | --- |
| The chip's registers | Match the driver's source exactly, so the source is the right one for this kernel |
| Writing 4.00 V | Accepted. Within a minute the chip reported that it had stopped charging (the battery was at 4.10 V, above the new target) |
| The tablet's power with charging stopped | Still fed from the cable: the battery gave up only about 100 mA, the same as before the change. A PC port is too weak for the screen, with or without the limit |
| The kernel driver's reaction | None in the six minutes watched. It still says "charging", "not full", and left the register alone |
| The root script | With the chip put back to 4.20 V by hand, the script set it to 4.00 V again within seconds of starting, and logged it. It looks every ten seconds |
| The tool's guard | Refuses anything outside 3.90 to 4.20 V |

Not yet known, because it takes hours and a wall charger:

- Which battery percentage 4.00 V turns out to be. About 80% is expected. The battery line in settings will show it.
- That the battery then sits still at that level, with next to no current in or out.
- What the chip's "error" flag does. While the battery is above the target the chip reports a battery-too-high fault (status 0x3d reads 0x61). It should clear once the battery has come down to 4.00 V. The driver ignores the flag.
- How long the battery takes to come down. On a wall charger the tablet runs from the cable, so a full battery only drifts down slowly. Unplugging it for an hour or two once gets it there.
- How the kernel driver behaves over days. It will sometimes restart charging and put 4.20 V back. The script corrects that within ten seconds, and `root.log` gains a "charge voltage was 4200 mV" line each time. Many of those lines a day would be worth a look.

A restart of the tablet, or pulling the cable, puts the chip back to 4.20 V until the root script runs again, about 15 seconds after boot.

### The first night with the limit, read at 10:49 on 23 December

Nine hours on a PC's USB port, the PC switched off (the port kept giving power: the app logged "plugged" all night).

- The chip still held 4.00 V. The root log has only the one "charge voltage" line from when the limit was first set, so the kernel driver never put 4.20 V back.
- The battery went from 100% to 98% in the first hour, with the screen still on, and then stayed at 98% for eight hours with the screen off. So with charging stopped the tablet does run from the cable and leaves the battery alone, as hoped.
- That also means the battery will not come down to the 4.00 V target by itself. It read 4.08 V, and the chip's battery-too-high flag was still set. It needs to run unplugged once, for an hour or two.
- Up 22 hours with no crash. The app's 4:00 am restart ran. Battery between 25.9 and 29.6 °C.

## 26 December 2026: four days on the shelf

Read over USB after 3 days 23 hours up without a crash or restart.

### The charge limit holds at 80%

- Alan ran the battery down and plugged it into a charger on 25 December at 17:00. It charged from 46% to 80% by 02:00 and then sat at 80% for the ten hours until it was read: 3.96 V, no current in or out, and the chip's battery-too-high flag cleared.
- The kernel driver put 4.20 V back only when the cable went in (twice), and the root script corrected it within ten seconds each time.
- A gap was found and closed. On 24 and 25 December, on a PC's weak USB port, the battery fell from 98% to 46% while plugged in and was never charged again until the cable was pulled and put back. Cause: the chip does not start a new charge by itself once one has finished, and the driver only starts one for a battery it believes is full. The root script now starts a new charge when the cable is in, no current is going in and the battery is more than 0.1 V under the target, at most once in ten minutes (`chargecap restart`). The restart was tried by hand: the chip went back to charging and kept the 4.00 V limit. The automatic trigger has not fired yet, because the battery has not sagged since.

### One freeze

Alan found the dashboard frozen and it came back with the settings drawer open. The log has one matching moment: 25 December 17:01:07, a single frame that took 1950 ms as the drawer opened, 36 seconds after the screen woke and about 30 seconds after the charger was plugged in. It is the only frame over one second in 246 measured touches since 22 December. Android's own logs had rolled over, so the cause is not known. The volume keys were not registered during it.

So that the next one names its cause, the app now writes a `stall` line when its main thread stops answering for 1.5 seconds, with what it was doing, and when a call the page waits on takes over 0.3 seconds. The page writes `page stuck` when its one-second timer comes back more than three seconds late.

### The light sensor reads zero in the basement

Alan: the brightness is "consistently slightly too dark", and "the next day it goes back to making the same mistake".

- Where the tablet now sits, the light sensor's raw value is a flat 0 at noon. Alan describes the room then as dim daylight, enough to move about and type by. Handled near a lamp on 25 December it read 95 to 103, so the sensor works. Its bottom end is simply too coarse for this room.
- The sensor reports that zero as -1. The app took a negative value as "no reading yet", so with the sensor at zero it made no corrections and saved nothing from the slider. That was the bug: 0 corrections on 26 December and two slider moves not saved. Fixed, a negative reading now counts as zero.
- Saved points were then set over USB to "0 lux means 107" (the 64% Alan had just chosen for this light) and "91 lux means 255". His older "6 lux means 255" point was dropped, since it would have made the screen jump between the two on sensor noise. After the app restarted the level went to 107 and stayed.
- What this cannot fix: dim daylight and night both read zero here, so the screen will be as bright at night as in the day. Telling them apart needs another signal. The camera, which the app already reads every 1.5 seconds, is the obvious one. That option was rejected earlier because the light sensor was thought enough. Alan has been asked.

### Light look

Added, see the handoff doc. Checked by the page's self-test only (the "look" step taps each choice and checks that light is dark ink on a pale page and dark the reverse; all 13 steps pass). Text contrast against the paper, worked out from the colors: ink 15.5, dim text 5.1, lavender 6.1, red 4.7, heading blue 4.6. Not yet looked at by a person on the tablet.
