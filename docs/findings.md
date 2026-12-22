# Findings so far

Things learned while building without the tablet. Dated 15 December 2026.

## The kernel has no switch to stop charging

Read from the ROM author's kernel source (`html6405/android_kernel_samsung_smdk4412`, branch `lineage-16.0`, config `lineageos_n8013_defconfig`). The tablet uses the battery driver `drivers/power/sec_battery_px.c` with the charger chip driver `drivers/battery/smb347_charger.c`.

- The driver exposes no on/off control for charging.
- The only charging-related controls it accepts are `batt_current_now` and `siop_activated`. Both only choose between two charge speeds (about 450 mA and full speed). Neither stops charging.
- So the 40% to 80% hold cannot be done by the root script on this kernel. The fallback in the handoff doc applies: a smart plug.

This comes from reading source, not from the device. Confirm on the tablet after flashing by listing `/sys/class/power_supply/battery/`.

A consequence to plan for: the firewall lets the tablet talk to the dashboard host only. So the host has to be the one that switches the plug, using the battery level the tablet reports to it. Nothing for that is built yet.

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
