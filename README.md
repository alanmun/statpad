# statpad

An always-on shelf dashboard (calendar and weather) running on a 2012 Samsung Galaxy Note 10.1 (GT-N8013).

Three pieces, none built yet:

- **Kiosk app**: a small custom Android app on the tablet. Fullscreen web view, camera motion wake, watchdog.
- **Dashboard page**: the single page the tablet displays.
- **Host**: serves the page and fetches weather and calendar data, so the tablet never calls third parties.

## Docs

- [docs/handoff.md](docs/handoff.md): every decision so far, the open questions, and the build order. Start here.
- `docs/mockups/`: the UI spec v1.0 and the three mockups go here once Alan supplies them.
