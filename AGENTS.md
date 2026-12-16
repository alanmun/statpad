# Agent instructions for statpad

## Commit and push

After every piece of work is done, commit it and push to `origin`, unless Alan says otherwise. Do not wait to be asked.

## Where things are

- [docs/handoff.md](docs/handoff.md) records every decision. Read it before changing behavior. Do not bring back a rejected option without asking Alan.
- [docs/findings.md](docs/findings.md) records what has been verified and what still needs the real tablet.
- [README.md](README.md) explains how to run each piece and lists the placeholders.

## Working rules learned the hard way

- The emulator must stay headless. Use `emulator/run-headless.sh`, which also keeps the PC's camera and microphone detached and prevents crash popups on the desktop.
- The page runs under a strict security policy: no inline styles or scripts, no third-party requests. Set styles from script, not in markup.
- The page must work in Chrome 66. No optional chaining, no `??`, no flex `gap`.
- After changing the page, run `tools/selftest.sh`. After changing the host, run `npm test` in `host/`. After changing the app, run `./gradlew testDebugUnitTest` in `kiosk/`.
