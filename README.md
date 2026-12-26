# statpad

An always-on shelf dashboard (calendar and weather) for a 2012 Samsung Galaxy Note 10.1 (GT-N8013).

- [docs/handoff.md](docs/handoff.md): every decision, the open questions and the build order. Start here.
- [docs/findings.md](docs/findings.md): what has been learned and verified so far, and what still needs the real tablet.

## What is in here

| Folder | What it is |
| --- | --- |
| `host/` | Fetches weather, calendar and alerts and answers the page. On the tablet this code runs inside the app (`host/tablet/` adapts it). On a PC it is a small Node server, for the emulator and for working on the page. |
| `host/public/` | The dashboard page itself. Plain HTML, CSS and JavaScript, no build step. |
| `kiosk/` | The Android app. Shows the page full screen, wakes the screen on camera motion or a bump, recovers from faults, writes the log. |
| `tablet/` | `provision.sh` sets a tablet up over USB. `statpad-root.sh` is the root script: firewall, CPU cap, self-healing, navigation bar, charge limit. `chargecap/` is the small tool the charge limit uses to talk to the charger chip. Its built program is committed, and `chargecap/build.sh` rebuilds it. |
| `emulator/` | Scripts for a headless Android 9 virtual tablet to develop against. |
| `tools/` | Layout self-check, the boil and emoji font builders, and installers for the Android SDK and the Google Cloud CLI. |

## Running it

Host and page:

```sh
cd host
npm install
cp .env.example .env    # then fill in, or leave as is for sample data
npm start               # page at http://localhost:8787
npm test
```

The app and the virtual tablet need JDK 17 and the Android SDK. `tools/install-android-sdk.sh` puts both in the home folder if they are missing.

Virtual tablet (no window ever opens):

```sh
emulator/create-avd.sh
emulator/run-headless.sh
(cd kiosk && ./gradlew assembleDebug testDebugUnitTest)
tablet/provision.sh 10.0.2.2 8787 emulator-5554
```

Real tablet, once flashed and plugged in over USB:

```sh
(cd host && npm install)
(cd kiosk && ./gradlew assembleDebug)
tablet/provision.sh
```

After that the tablet needs only wifi. The page and the host code are inside the app, and no PC is involved. `provision.sh` copies the settings in `host/.env` (calendar link, units, time zone) and the Google sign-in in `host/data/google.json` to the tablet when they exist. Run it again after changing either.

Read the log, which records every wake, sleep, watchdog step, swallowed tap, battery temperature and touch frame rate:

```sh
adb shell cat /sdcard/Android/data/dev.statpad.kiosk/files/statpad.log
```

Change a setting from the PC:

```sh
adb shell am broadcast -n dev.statpad.kiosk/.ConfigReceiver --es key holdMinutes --es value 60
```

Leave the dashboard to change something in Android by hand: press volume up and volume down together. Android's own home screen shows, with its navigation bar. Tap statpad there to go back. Turning the screen off also goes back.

Settings: `holdMinutes`, `tapGuardMs`, `sampleMs`, `cameraHeldOpen`, `cameraEnabled`, `bumpEnabled`, `quietStartMin`, `quietEndMin`, `restartHour`, `dashboardUrl` (`local` for the host inside the app, or the address of a host on another machine).

The settings drawer on the dashboard has the brightness slider and, at the very bottom, the battery level. Slider moves made with Auto on are kept in the app's private file `brightness-points.json` and never forgotten. Delete that file to start over.

Check the page layout at the tablet's resolution without looking at it:

```sh
tools/selftest.sh
```

## Changing events from the dashboard

Optional. Without it the calendar is read-only, from the private link.

1. A Google Cloud project with the Calendar API on (project `statpad-7ebdfa`), a published consent screen, and a "Desktop app" sign-in client. `tools/install-gcloud.sh` installs `gcloud`, which can create the project and switch the API on. It is only needed for that, never to run the host.
2. The client ID and secret go in `host/.env` as `STATPAD_GOOGLE_CLIENT_ID` and `STATPAD_GOOGLE_CLIENT_SECRET`. Restart the host.
3. On the host machine itself, open `http://127.0.0.1:8787/api/google/connect` once and allow access. The sign-in is saved in `host/data/google.json`. Delete that file to disconnect.

Once connected, the dashboard shows every calendar ticked in Google Calendar and the private link is no longer used. Tapping an event on a calendar the account may change opens an editor (title, day, times, all day, reminders, where, delete), and "+ New event" sits at the end of the list. On a repeating event, Save and Delete open into three choices: just this one, this and future, or all. The tablet holds no Google login: it asks the host for one change at a time, and the host only accepts changes to events it is currently showing.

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
| Charge limit: 4.00 V, which settled at 80% | `tablet/statpad.conf.example` |
| Proposed UI ideas (countdown, sun or moon by the clock, faster boil when urgent) | `PROPOSED` at the top of `host/public/app.js` |
| Microphone wake: left out | Not built. The app does not ask for the microphone. |

## License

MIT, see [LICENSE](LICENSE). The fonts in `host/public/fonts` keep their own licenses, in `OFL.txt` and `TWEMOJI-LICENSE.txt` in that folder.
