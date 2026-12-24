# Roadmap

## Stage 0: Decisions (done)
Gecko fork, C++, Windows first. Feature list, palette, fonts and tagline are in `branding/`.


## Stage 1: Toolchain
- Visual Studio 2022 Build Tools with the C++ workload and Windows SDK.
- MozillaBuild, then `mach bootstrap`. Details: [`setup-windows.md`](setup-windows.md).
- Done when `./mach build` finishes on an unmodified tree.

## Stage 2: Rebrand build
- Branding directory `coldfox`, name and placeholder icons, mozconfig.
- Remove Firefox name and logo everywhere user-visible ([`trademark.md`](trademark.md)).
- Telemetry off, DuckDuckGo default (patches 01 to 03).
- Done when a Cold Fox named build runs and about pages show no Firefox branding.

## Stage 3: Memory and speed core
- Tab sleeping with timeouts and levels, frozen icon (patch 04).
- Startup profiling and trimming (patch 08).
- Baseline measurements recorded before and after.
- Done when 20 idle tabs use clearly less RAM than the upstream build.

## Stage 4: Look
- Final logo (low-poly ice fox) and assets in `branding/`.
- Vertical tabs with ice glass, dark and light themes (patch 05).

## Stage 5: Blocking and extensions
- Native ad and tracker blocking with filter lists (patch 06).
- Per-extension memory limit and usage list (patch 07).

## Stage 6: Installer and first run
- Windows installer and first-run wizard (patch 09).
- Own update channel (patch 10).

## Stage 7: Measure and release
- Benchmarks: cold start time, RAM with 10 and 50 tabs, Speedometer, page load set.
- First public release on GitHub, then Linux and macOS ports.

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

## Open questions
- Base branch: current `main` or an ESR/release branch. ESR is steadier, `main` is newer.
- Where to host builds and updates.
- Cost of the frosted glass effect on weak GPUs (needs a "reduced effects" switch).
