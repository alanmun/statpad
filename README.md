# statpad

An always-on shelf dashboard (calendar and weather) for a 2012 Samsung Galaxy Note 10.1 (GT-N8013).

- [docs/handoff.md](docs/handoff.md): every decision, the open questions and the build order. Start here.
- [docs/findings.md](docs/findings.md): what has been learned and verified so far, and what still needs the real tablet.

## What is in here

| Folder | What it is |
| --- | --- |
| `host/` | Small Node server. Serves the dashboard page and fetches weather, calendar and alerts for it, so the tablet never contacts a third party. |
| `host/public/` | The dashboard page itself. Plain HTML, CSS and JavaScript, no build step. |
| `kiosk/` | The Android app. Shows the page full screen, wakes the screen on camera motion or a bump, recovers from faults, writes the log. |
| `tablet/` | `provision.sh` sets a tablet up over USB. `statpad-root.sh` is the root script: firewall, CPU cap, self-healing. |
| `emulator/` | Scripts for a headless Android 9 virtual tablet to develop against. |
| `tools/` | Layout self-check and the boil font builder. |

## Running it

Host and page:

```sh
cd host
npm install
cp .env.example .env    # then fill in, or leave as is for sample data
npm start               # page at http://localhost:8787
npm test
```

Virtual tablet (no window ever opens):

```sh
emulator/create-avd.sh
emulator/run-headless.sh
(cd kiosk && ./gradlew assembleDebug testDebugUnitTest)
tablet/provision.sh 10.0.2.2 8787 emulator-5554
```

Real tablet, once flashed and plugged in over USB:

```sh
tablet/provision.sh <address of the machine running the host>
```

Read the log, which records every wake, sleep, watchdog step, swallowed tap, battery temperature and touch frame rate:

```sh
adb shell cat /sdcard/Android/data/dev.statpad.kiosk/files/statpad.log
```

Change a setting from the PC:

```sh
adb shell am broadcast -n dev.statpad.kiosk/.ConfigReceiver --es key holdMinutes --es value 60
```

Settings: `holdMinutes`, `tapGuardMs`, `sampleMs`, `cameraHeldOpen`, `cameraEnabled`, `bumpEnabled`, `quietStartMin`, `quietEndMin`, `restartHour`, `dashboardUrl`.

Check the page layout at the tablet's resolution without looking at it:

```sh
tools/selftest.sh
```

## Placeholders

These stand in for decisions Alan has not made yet. Each is easy to swap.

| Placeholder | Where to change it |
| --- | --- |
| Weather location: Chicago, until one is picked | Swipe up from the bottom edge of the dashboard and search. The last ten picks are remembered in `host/data/locations.json`. |
| Calendar: sample events | `STATPAD_ICS_URL` in `host/.env` |
| Hosting: this PC | Run `host/` on whichever machine is chosen |
| Theme: hand-drawn first | The page as built |
| Icons and decorations: simple line art drawn in code | `host/public/icons.js` |
| Handwriting font: Patrick Hand (open license), renamed | `tools/make-boil-fonts.py` rebuilds the three boil copies from any font |
| Time server: Cloudflare, by address | `tablet/statpad.conf.example` |
| CPU cap: 800 MHz while the screen is off | `tablet/statpad.conf.example` |
| Proposed UI ideas (countdown, past-day stats, sun or moon by the clock, faster boil when urgent) | `PROPOSED` at the top of `host/public/app.js` |
| Proposed weekly reboot | `WEEKLY_REBOOT` in `tablet/statpad.conf.example` |
| Event editor: left out | Not built |
| Microphone wake: left out | Not built. The app does not ask for the microphone. |
