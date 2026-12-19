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

## Open questions
- Base branch: current `main` or an ESR/release branch. ESR is steadier, `main` is newer.
- Where to host builds and updates.
- Cost of the frosted glass effect on weak GPUs (needs a "reduced effects" switch).
