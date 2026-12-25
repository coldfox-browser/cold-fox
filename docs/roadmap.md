# Roadmap

## Done

- Gecko fork with Cold Fox's own front end in `coldfox/`, built as its own application (Windows).
- Own name, logo and colours, no Firefox branding; telemetry off, DuckDuckGo by default.
- Vertical or top tabs: dragging, pinning, muting, optional sleeping.
- Private windows, padlock and certificate card, site permissions, pop-up and ad blocking.
- Reader view, save page, printing with a preview, downloads, passwords, form suggestions, bookmarks in folders.
- WebExtensions with toolbar buttons, popups and a memory limit; AI agent link.
- Content sandbox level 9, site isolation, Mozilla-signed extensions only.
- Windows installer and first-run setup.

## Next

- Updates (below).
- Phishing and malware warnings: needs a Safe Browsing key and a warning page
  ([`setup-windows.md`](setup-windows.md#phishing-and-malware-protection-optional)).
- Measure again: memory with today's defaults, cold start time, 10 and 50 tabs, Speedometer, a page load set.
- Faster startup.
- Translations of the browser's own interface.
- Linux and macOS.

## Updates

Today nothing updates by itself: the engine's updater is left out of the build, and a new version means
downloading the installer and running it over the old one. Planned, in this order:

1. Extension updates: set the addons.mozilla.org update addresses (`extensions.update.url` and
   `extensions.update.background.url`), so installed extensions update again.
2. Certificate revocation data: start the engine's `RemoteSecuritySettings` (Firefox does it in its own
   front end), so the revocation lists are downloaded and kept current.
3. Own version number for every release, separate from the engine's.
4. "New version" notice: once a day ask the GitHub releases API for the latest version and show a button
   in Settings > About. Can be switched off, and gets its row in the README's list of connections.
5. One-click update: download the installer, verify its signature against a key built into Cold Fox, run it.
6. Engine security fixes: build from a Firefox release branch instead of `mozilla-central`, and publish a
   release after each Firefox security release.

Steps 3 and 4 are done: the number is in `coldfox/components/Updates.sys.mjs` (see
[`installer/README.md`](../installer/README.md) for a release) and the notice is in Settings > About.

## Open questions
- Base branch: current `main` or an ESR/release branch. ESR is steadier, `main` is newer.
- Where to host builds and updates.
- Cost of the frosted glass effect on weak GPUs (needs a "reduced effects" switch).
