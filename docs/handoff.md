# Wall dashboard tablet: agent handoff

Dec 15, 2026 · @Alan

## Summary

An old Samsung tablet is becoming an always-on shelf dashboard that shows calendar and weather. This doc records every decision so far, so an agent with USB access to the tablet from Alan's PC can build it.

- Owner: Alan. He rents, prefers reusing hardware over buying new, and wants nothing he has to maintain by hand.
- Current state (2026-12-22): the tablet is flashed (LineageOS 16.0, TWRP, Magisk) and runs the dashboard by itself, with no other machine involved. It keeps its original battery (see Battery and power). See [findings.md](findings.md) for what has been checked.
- Status labels: **Decided** means settled with Alan. **Proposed** means recommended but not confirmed by him. **Open** means unknown.
- Companion files Alan holds: the UI spec v1.0 text and three rough mockups (`01-sketch-hourly-expanded.png`, `02-pixel-theme.png`, `03-state-exploration.png`). Ask him for them. Where this doc and the spec differ, this doc is newer.
- The agent builds custom software. No paid kiosk app is used.

## Device

The tablet is a 2012 Samsung Galaxy Note 10.1, wifi model, read off the back label and confirmed working.

| Item | Value |
| --- | --- |
| Model | GT-N8013EA, FCC ID A3LGTN8013A. ROM builds named n8010 cover it. |
| Storage and memory | 16 GB storage, 2 GB RAM, quad-core Exynos |
| Screen | 10.1 in LCD, 1280 x 800, 16:10, about 149 ppi, glossy, no burn-in risk |
| Cameras | Front 1.9 MP on the top edge in landscape. Rear 5 MP. |
| Sensors | Ambient light sensor, accelerometer, microphone |
| Charging | Samsung 30-pin port, bottom centre in landscape. Rated 5 V 2 A. |
| Battery | 7000 mAh, part number SP3676B1A |
| Size | 597 g, 8.9 mm thick |
| Buttons | Power and volume only. Download mode is power + volume down from off. |

Confirmed state:

- Unused from about 2014 until December 2026, stored uncharged.
- Powered on fine on 13 December 2026 with the original battery, charger and cable.
- No visible swelling.
- Stock Android version not yet checked. The newest stock release for this model is 4.4.

## Battery and power

The tablet runs unattended on its original battery (Alan, 2026-12-23). The battery sat fully drained for about 12 years, which can damage a lithium cell internally even when it still charges and looks normal, so it is watched, not trusted blindly. What the decision rests on: no swelling, and about 16 hours on the charger at 100% with the battery between 25.7 and 31.9 °C and Android reporting its health as good. This replaces the earlier rule that it must be replaced first and charged only with someone in the room.

Decided:

- Keep it on a surface that cannot burn. Unplug it and replace the battery if it gets hot, bulges, hisses or smells, or if the screen starts to lift.
- No new battery is bought while the old one behaves. If it is ever needed: the part is SP3676B1A. Alan's earlier pick was the NewPower99 GT-N8013 kit, about $40, with tools and a one-year guarantee. Generic packs run $15 to $25.
- Do not buy packs sold as genuine Samsung OEM. They are old stock with the same age problem.
- The tablet runs on mains power from a wall outlet. Reuse the original 30-pin cable and 2 A charger if they stay cool.
- Hold the charge at about 80% instead of sitting at 100% (Alan, 2026-12-23: "try it"). The root script tells the charger chip to charge to 4.00 V instead of 4.20 V, through the `chargecap` tool, because the kernel has no switch for it. See findings for what is proven and what still needs days to show. If it does not hold up, the decision is to drop the limit and run at 100% with the swelling check, not to add a smart plug.
- If the pack is ever swapped, recycle the old one at a battery or e-waste drop-off. Never bin it.
- Check for swelling every couple of months: lay the tablet face down on a flat table and see if it rocks.

Power draw estimates, not measured: 3 to 4 W with the screen on, 1 to 1.5 W with the screen off and the camera watching, 0.1 to 0.2 W fully asleep.

## OS and flashing

The tablet gets LineageOS 16.0 (Android 9) in place of stock Android, because the stock browser is too old to render a modern page and cannot be updated.

Decided:

- ROM: the unofficial html6405 build, file `lineage-16.0-20220109-HTML6405-n8010.zip`, from the XDA LineageOS 16.0 thread. It is marked final. Its patches stop at January 2022 and the kernel dates from 2012.
- The LineageOS 20 (Android 13) build for this tablet is beta and was rejected. Stability matters more than version.
- Method: flash TWRP recovery with Odin on Windows, or Heimdall, then install the ROM from TWRP. Read the thread for the required TWRP version before starting.
- No Google apps and no Google account on the tablet, ever.
- The agent can drive the flash from the PC. Alan holds the button combo to enter download mode when asked.

Before flashing, on stock Android:

- [ ] Note the Android version in Settings.
- [ ] Confirm wifi connects and the front camera opens.
- [ ] Confirm download mode appears with power + volume down.
- [ ] Charge to full while supervised, then unplug with the screen on and note how fast it drains.

After flashing, confirm each of these works on the new ROM:

- [ ] Wifi
- [ ] Front camera
- [ ] Light sensor. Cover the top bezel and the screen should dim.
- [ ] Accelerometer
- [ ] Microphone
- [ ] Clock sync from a time server
- [ ] Whether the kernel exposes a charging on/off switch

## Root and system setup

Root is used, but only through USB debugging and one startup script. The kiosk app itself runs as a normal unprivileged app, so the part that touches the network has the least power.

Decided:

- One root startup script owns the privileged work: charge limiting, firewall rules, direct screen on/off, CPU cap, and self-healing.
- USB debugging stays on while building. Network debugging (adb over wifi) is turned off for good.
- Disable unused system apps such as email, gallery, music and the stock browser. Disable, never delete, so a mistake cannot cause a boot loop. Flashing already removes the Samsung bloat.
- Bluetooth off.
- Cap the processor's top speed and let unused cores switch off, to cut heat. Set a cap and test. Do not pin it to the lowest speed, or camera processing may lag.
- Never let the processor run above 1.4 GHz, the speed Samsung shipped. The LineageOS kernel offers 1.6 GHz by default and 1.8 GHz at most, and the tablet crashed at random at 1.8 GHz (see findings). The root script holds it at 1.4 GHz with the screen on and 0.8 GHz with it off.
- Self-healing: boot when power is connected, restart the kiosk app if it dies, come back correctly after a reboot, recover when wifi drops.
- Remove the Android system navigation bar entirely, so the bottom-edge swipe in the UI does not fight the system gesture.
- A way out for changing Android settings by hand (Alan, 2026-12-22): volume up and volume down pressed together leave the dashboard for Android's own home screen, with the navigation bar back (the root script does that part, an app is not allowed to). Tapping statpad there returns. Turning the screen off or restarting the tablet also returns, so it cannot be left out by accident.
- A full reboot once a week at 4 am, only while the screen is off, on top of the nightly app restart (Alan confirmed it, 2026-12-22).

Limits to keep in mind: root cannot fix a flaky camera driver and cannot patch the 2012 kernel. Samsung download mode allows a reflash from almost any broken state.

## Network and security

The tablet works by itself. It needs wifi and nothing else: no PC, no server (Alan, 2026-12-22: "this should work independently of a PC"). This replaces the earlier plan, where a host on another machine fetched the data and the tablet was firewalled down to that one address.

Decided:

- The tablet fetches its own weather, alerts and calendar. The code that does it runs inside the kiosk app.
- The app itself only ever contacts a fixed list of addresses: Open-Meteo (weather and place search), the US National Weather Service, Google (calendar changes) and the address of the calendar link. The dashboard page still makes no network requests of its own. It asks the app.
- Firewall rules on the tablet, set by the root script: out, only name lookups, HTTPS, the time server and wifi setup. In, nothing. Other machines on the wifi cannot connect to the tablet.
- The firewall allows HTTPS for the whole tablet, not for the app alone. A rule limited to the app was tried and dropped during a run of crashes. It was probably not the cause (see findings), but Alan does not want that extra lock-down, so it stays out.
- Time sync must stay allowed. Without it the clock drifts and the nightly restart time slides.
- The calendar link and the Google sign-in are secrets. They never go in git. They live in `host/.env` and `host/data/google.json` on the PC, and `tablet/provision.sh` copies them into the app's private storage on the tablet.
- The Google sign-in itself is done on a PC (it needs a browser and a local address to return to), then copied over. Nobody signs in to Google on the tablet, and it has no Google apps.
- Only statpad and stock LineageOS are on the tablet. No general browsing, no other apps.

Alan accepts the remaining risk: the tablet holds a calendar link and one Google token that can read and change his calendar, on a device that cannot be patched. He does not consider theft or a targeted attack realistic. Do not add isolation that costs convenience without asking him.

A host on another machine is still supported, for the emulator and for working on the page: give `tablet/provision.sh` an address and the app loads the page from there, and the firewall then allows only that address.

## Software architecture

There are three pieces: a small custom Android kiosk app on the tablet, a dashboard web page it displays, and the host code that fetches the data and answers the page. On the tablet all three are inside the app.

Host inside the app, decided (2026-12-22):

- The host code in `host/lib/` is the same on the tablet and on a PC. For the tablet it is built into one file (`npm run bundle`, done by the app's build) and runs in a second, never shown web view inside the app.
- The app stands in for what Node provides: files (the app's private storage), the network (the app makes every request, from the fixed list above) and timing (the app calls it once a minute, and again when wifi comes up).
- The page reaches it through the app, not over the network. Nothing on the tablet listens on a port.
- Chosen over rewriting the host in Kotlin, which would mean two copies of the calendar and weather logic to keep in step.

Kiosk app, decided:

- One custom Android app, built by the agent and pushed over USB. Alan chose this over buying Fully Kiosk Browser.
- A fullscreen web view showing the dashboard, set as the home app so the tablet boots straight into it.
- A foreground service runs the camera and sensors. Android 9 blocks camera and microphone use by background apps, so a plain background task will work in testing and die later.
- Owns the wake logic, the hold timer, the tap guard, the watchdog and the log file.
- Must run unattended for months. Crash recovery, wifi recovery and reboot survival are requirements from the start, not polish.

Dashboard page, decided:

- Written fresh as one page. Not based on Glance, which is built around rotating slides, or MagicMirror, which needs a heavier server.
- Weather from Open-Meteo, which is free and needs no key.
- Calendar from Alan's private .ics link, read-only.
- Severe weather alerts from the US National Weather Service alerts feed. Confirm the endpoint and terms when building.
- Brightness follows Android's adaptive brightness by default. The settings drawer has a slider and an Auto tick box (Alan, 2026-12-22). With Auto on, moving the slider corrects the automatic level, which keeps following the room, as on a phone. With Auto off, the slider sets a fixed level. This replaces the earlier rule that nothing may set a brightness.
- Slider moves made with Auto on are remembered for good (Alan, 2026-12-22: he does not want to keep re-teaching it). Android forgets such a correction after a while, and its built-in curve is far too dim for this tablet: about 23% backlight in a lit room. The app saves each correction with the room light at that moment, and gives it to Android again whenever Android's level drifts away from it. A few corrections in different light make the curve Alan's. Chosen over replacing Android's built-in curve, which needs a system overlay installed through Magisk.

Open:

- Weather location.

Proposed:

- Install the free trial of Fully Kiosk Browser once, for five minutes, only to confirm camera motion detection works on this ROM before writing the custom version.

## Wake and sleep behavior

The screen is off by default, wakes when someone is present, and stays on for 30 minutes after the last sign of presence. The target is about three wake-ups a day, because Alan finds a screen that keeps snapping on and off distracting.

Decided:

- Screen off means truly off, not a black screen with the backlight on.
- Camera motion wakes the screen.
- A bump wakes the screen, read from the accelerometer. This covers tapping a screen that is off, since touch does not register then. Unverified on this tablet.
- Hold time is 30 minutes. Any motion resets it. It is a setting, and 60 to 90 minutes is the next step if it still wakes too often.
- No sleep schedule by default. Alan does not want a schedule to maintain. A schedule exists only as an optional setting, off by default.
- Night needs no rule. The camera cannot see motion in a dark room, so the tablet stays asleep.
- Tap guard after waking: taps are ignored for 800 ms, counted from when the screen is actually lit. A tap inside the guard is swallowed and ends the guard. The whole gesture is swallowed until the finger lifts, so a swallowed tap cannot become a scroll. The 800 ms is a setting, and swallowed taps are logged.
- Brightness tracks the room live through the light sensor and dims when the lights go out.
- A top-tier severe weather warning overrides the dark rule and wakes the screen at night.

Optional, not in the MVP:

- Microphone wake on conversation-level sound. If built, it needs a darkness gate: sound is ignored when the light sensor reads a dark room. Alan does not mind occasional false wakes.

Known quirk: if the screen is on when the lights go off, its own glow can let the camera keep seeing motion. Auto-dimming mostly handles it, and it shuts off after 30 still minutes at worst.

## Camera motion detection and logging

The MVP samples the front camera slowly instead of streaming it, with a watchdog to recover when the camera stalls. Old cameras on unofficial ROMs are the biggest technical risk in this build.

MVP, decided:

- Grab one small low-resolution frame every one to two seconds and compare it with the previous frame. Enough change counts as motion.
- Motion wakes the screen and resets the 30 minute hold.
- Watchdog, in three steps: if frames stop arriving, restart the camera. If that fails, restart the app. If that fails, the root script restarts Android's camera service.
- Restart the app every night at 4:00 am. The restart is silent: the screen stays off and it returns to watching for motion.
- Write a log file with every watchdog restart, the battery temperature every few minutes, each wake with a timestamp, and each swallowed tap.

Test on the real device: whether this camera is more stable held open at a slow rate, or opened and closed for each sample. Old drivers fail in both ways.

Deferred until a week of logs shows a need:

- Slower sampling, every 10 to 30 seconds, while the screen is already on.
- A heat guard that pauses the camera and dims the screen when battery temperature climbs.
- A fallback mode with no camera at all: screen on when the light sensor says the room is lit, off when dark.

How to read the log after a week: many watchdog restarts means the camera needs gentler handling. Rising temperatures mean the heat guard is needed. The wake count shows whether 30 minutes is the right hold.

## UI design

The look is a dark, hand-drawn, game-inspired dashboard, with the clock and calendar on the left 40% and weather on the right 60%. Alan's UI spec v1.0 is the base document. This section summarises it, and the next section lists changes made after it.

A light look was added on 26 December 2026 (Alan: "a light mode too that works during the day", as an option Auto/Light/Dark). Light is dark ink on warm paper, with deeper versions of the pastels. Auto, the default, is light while the sun is up at the weather location and dark otherwise. The choice is in the settings drawer under "Look".

Art direction, decided:

- Inspiration is the game OMORI. Borrow the feel only. No characters, sprites, game assets or the game's custom font.
- Main look: white hand-drawn line art on an empty black background, sparse and quiet. Call it "inverted white space". Do not call it "black space", which is the name of the game's horror area and will be misread.
- A second candidate, "headspace": soft pastels (lavender, pink, mint, pale yellow) on a deep indigo base so the screen stays dark. Kept separate for now and may be combined later.
- The game's unsettling red style is reserved for emergencies only.
- The screen is low resolution and read from across a room: big type, few elements, no thin small text.

Spec v1.0 summary:

- Layout: 1280 x 800 landscape, pure black background, thin vertical separator. The weather side is about 70% selected-day weather and 30% daily forecast strip at rest. Calendar, daily weather and hourly weather scroll independently.
- Hierarchy: time, date and selected-day weather first. Other weather days second. Calendar events third. Decorations last, and they never compete with information.
- Colors: black is background, white is information, muted pastels are illustrations, lavender is selection and ordinary emphasis, red is urgency.
- Themes: hand-drawn is primary, pixel art is the alternate. Themes change rendering, never behavior.
- Buttons have shallow depth. Pressed and toggled-on buttons sink into their base. Color alone must not signal a pressed button.
- Clock: large time with the date under it, fixed while events scroll.
- Agenda: only days with events appear, grouped under one date heading per day in the form DD DayOfWeek. Each event shows time and title. The next event gets lavender emphasis. No add button, no scrollbar or arrows.
- Weather advisory: an illustrated button that gives actionable advice, such as an umbrella for rain or sunscreen for high UV. Tapping it shows timing and practical advice.
- Temperature: large, and a toggle that opens the hourly graph.
- Conditions shown: humidity, feels-like temperature, wind.
- Daily timeline: today is expanded by default with about six other days in the strip. Tapping a day expands it into the top area and the previous one returns to its place in order. The expanded day never also appears in the strip. Dragging sideways reveals past and further future days.
- Hourly graph: contiguous vertical bars, one per hour, showing two past hours, the current hour in lavender, and eight upcoming. It sits between the conditions row and the daily strip, which stays visible.
- Critical mode: an event starting within 30 minutes gets a red time and outline, with the rest of the screen unchanged. Severe weather gets red advisory styling, an explicit warning and safety instructions.
- Settings: hidden at rest. Swipe up from the very bottom edge to open a drawer, swipe down to close. No cog or handle.
- Still pending in the spec: empty, loading, error and offline states.

## UI changes made after the spec

These points were settled or raised after spec v1.0 was written and take priority over it.

Decided:

- Decorations match the current weather and season instead of being fixed petals. Priority order: falling precipitation first (snowflakes for snow, droplets for rain), then wind (blowing leaves, or bare twigs in winter), then sky (stars and a moon on a clear night), then the season as the fallback.
- For a cold December day with no snow: frost crystals, icicles, bare branches, pine sprigs and pinecones, mittens, a puff of breath.
- Boil animation is on. Every icon, decoration and piece of text flickers between two or three slightly different drawings, like hand-drawn animation.
- Boil runs all the time with no settle timer. Alan judged it too subtle to be distracting.
- Tap guard of 800 ms after wake, as described under wake behavior. The spec did not cover waking.

How to build the boil:

- Pre-draw the two or three frames and swap between them. Do not use live distortion filters, which are heavy on this chip.
- One shared clock, so everything changes on the same tick. Two to three swaps per second at most.
- Clock and temperature digits: draw 0 to 9 three times each.
- Other text: three copies of the handwriting font with slightly nudged letter shapes, swapped per tick. Letter widths must be identical across the three or lines will shift sideways.
- Keep movement to about one pixel. Speed is a setting and includes off.

Decided by Alan on 2026-12-16: the time must be readable from a distance, so it takes the full width of its column at rest (digits 200 px tall). The date line sits above it. Scrolling the agenda shrinks the time to give events the room, and it grows back at the top.

Proposed, not yet confirmed by Alan:

- To make room for the large clock, AM/PM and the sun or moon sit on the date line, and the month is shortened ("Dec") so they fit.
- Decoration rules: drive the season by temperature as well as month, use no red, keep them in the corners at three or four items, and change them only when conditions change. Start with six sets: snow, rain, wind, clear night, cold and dry, and a mild default.
- The sparkle beside the clock becomes a sun or moon.
- Faster, harsher boil in critical mode, as a second urgency signal besides red.
- Show a countdown such as "(26m)" on an imminent event.
- A past day shows high, low and precipitation instead of humidity, feels-like and wind.
- Today's events need no date heading, since the date already sits under the clock.
- Severe weather: only real warnings trigger it (tornado, flash flood, severe thunderstorm tier), never watches or advisories. Full-screen red only for take-shelter warnings, weather panel only for the rest. The red style goes on the frame. The message stays large and plain. No flashing.
- Hourly bars need a sensible baseline. In the mockup, 40 degrees falling to 30 looks like the temperature halved.
- Keep animations to simple slides and fades, and test them on the real tablet early. The spec's "fluid and physical" transitions are the heaviest load for this hardware.
- Pixel theme: draw on one true pixel grid. A 320 x 200 canvas scales exactly 4x to 1280 x 800.
- Build one theme completely before starting the other. Two themes means every icon and decoration is drawn twice.
- Fix the illustration palette. The spec says muted pastels, the mockup legend shows cyan, and the mockups use lavender clouds with blue rain.
- The tablet's pen could be used to hand-draw the icon set on the device itself.

## Physical setup

The tablet sits on a black bookshelf, propped on a small stand, plugged into the nearest wall outlet. It is not wall mounted.

Decided:

- Landscape, with the front camera having a clear view of the room.
- It must also work upside down, so the charging cable can leave from the top and clear whatever is below (Alan, 2026-12-16). The app turns the picture by itself, between the two landscapes only. Upside down, the camera is on the bottom edge, so nothing in front of or under the tablet may cover it.
- Cable, charger and any smart plug are hidden behind the furniture.
- Leave space behind and above the tablet for heat. Do not wedge it between books.
- Use a stand so it is upright and stable, not leaning loose.

Check when placing it: a low or deeply recessed shelf narrows what the camera sees and makes motion wake less reliable.

## Rejected options

These were considered and dropped. Do not bring them back without asking Alan.

| Option | Why it was dropped |
| --- | --- |
| A dashboard host on another machine, for the real tablet | Alan wants the tablet to work with no PC or server. Kept only for the emulator and development. |
| Fully Kiosk Browser paid license | Alan prefers a custom app built over USB. |
| Glance as the dashboard | Built around rotating slides. Alan wants one static screen. |
| MagicMirror as the codebase | Needs a heavier server than this page warrants. |
| LineageOS 20 (Android 13) | Beta build. Stability matters more. |
| Debloating stock Android | Its browser is too old and cannot be updated. |
| Hidden battery pack | A 20,000 mAh pack lasts about two days. |
| Solar power | Indoor light yields too little. It would need a large panel in a sunny window. |
| Wall mount, door mount, cord covers | Replaced by the bookshelf. A door also jolts the tablet and flexes the cable. |
| In-wall cable kit | Alan rents. |
| Sleep schedule as the default | Alan does not want a schedule to maintain. Optional only. |
| Fake-off black screensaver | The backlight still glows at night. |
| Camera for brightness sensing | The dedicated light sensor does this already. Open again since 26 December 2026: in the basement the sensor reads zero in dim daylight, the same as at night (see findings). Ask Alan before building it. |
| Running with no battery | The tablet will not boot without one. |
| Jump-starting the old cell from another power source | Unsafe on a deeply drained cell. |
| Game assets, characters or the game's font | Style inspiration only. |

## Open questions

These need an answer from Alan or a test on the device before the related work starts. The unconfirmed proposals are listed in the sections above under "Proposed".

For Alan:

- [ ] Which theme is built first: hand-drawn or pixel art?
- [x] Is the event editor cut from v1? No. It is built: the host holds the Google login and the tablet only requests specific edits. See the README.
- [ ] Hosting: a local always-on machine, or a cloud host?
- [ ] Router model, and whether it supports per-device firewall rules.
- [ ] Weather location.
- [ ] Is the microphone wake wanted after the MVP?
- [ ] Are the proposed decoration rules and severe weather rules accepted?
- [ ] How "inverted white space" and "headspace" combine, if at all. One parked idea: the light sensor picks the theme, headspace in a bright room and inverted white space in a dim one.

For the agent to test on the device:

- [ ] Stock Android version.
- [ ] TWRP version the ROM needs.
- [ ] Whether the camera, light sensor, accelerometer and microphone work on the ROM.
- [x] Whether the kernel exposes a charging switch. It does not. The charger chip is set directly instead.
- [ ] Whether bump wake works with the screen fully off.
- [ ] Camera held open versus opened per sample.
- [ ] Whether the bottom-edge swipe is clean once the system navigation bar is removed.
- [ ] Whether the planned animations run smoothly with the CPU capped.

## Build order and costs

Build in this order. The battery is bought only after the tablet has been flashed and has run the dashboard, so no money is spent on a device that might not work.

1. Run the pre-flash checks on stock Android.
2. Flash TWRP and LineageOS 16.0.
3. Run the post-flash checklist for wifi, camera and sensors.
4. Write the root startup script: firewall, charge limit if available, CPU cap, disabled apps, navigation bar removed.
5. Build a first dashboard page: static, read-only, clock, agenda and weather in the agreed layout.
6. Build the kiosk app MVP: web view as home app, camera sampling, 30 minute hold, bump wake, tap guard, watchdog, 4:00 am restart, log file.
7. Run it for an hour with someone in the room, on the old battery. Done, and then some: see the battery section.
8. ~~Buy and fit the new battery.~~ Dropped on 2026-12-23 unless the old one misbehaves.
9. Place it on the shelf and run for a week. Read the log and tune.
10. Build the full UI from the spec and the changes above: interactions, theme, boil, decorations, critical mode.
11. Later, if wanted: microphone wake, second theme.

Steps only Alan can do:

- Hold the button combo for download mode.
- Swap the battery, if it ever comes to that.
- Place the tablet and route the cable.
- Change router settings.
- Buy parts.

Expected spend is now nothing. The smart plug is not needed, and the $40 battery is only bought if the old one misbehaves. Software costs nothing.
