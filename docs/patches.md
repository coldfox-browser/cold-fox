# Planned Gecko patches

Each feature lives in its own patch series under `patches/<id>-<name>/`. Before writing any
of them, check the current Gecko source: several of these features already exist partly
upstream and we should extend them rather than duplicate them.

| ID | Feature | Approach | Upstream starting point (verify in source) |
| --- | --- | --- | --- |
| 01 | Branding | Own `browser/branding/coldfox/` (name, icons, about page, installer strings), remove Firefox name and logo | `browser/branding/unofficial`, `--with-branding` |
| 02 | Telemetry off | Build flags and prefs: no telemetry, no studies, no Pocket, no sponsored tiles, no crash upload by default | `MOZ_TELEMETRY_REPORTING`, `toolkit/components/telemetry`, `browser/app/profile/firefox.js` |
| 03 | Default search | DuckDuckGo default, other engines offered on first run | `toolkit/components/search`, search config |
| 04 | Tab sleeping | Time-based discard of inactive tabs (levels: aggressive / balanced / gentle), frozen tab icon with ice effect, thaw on click, never discard playing audio, pinned or in-use tabs | `browser/components/tabbrowser/TabUnloader*`, `browser.tabs.unloadOnLowMemory`, tab discard API |
| 05 | Vertical tabs, ice glass | Left tab strip, translucent "frosted" background tuned to cost little GPU and RAM, light and dark themes | Firefox's vertical tabs sidebar, `browser/themes`, `-moz-appearance` / backdrop effects |
| 06 | Ad and tracker blocking | Native filter engine inside the network layer (C++), bundled filter lists, per-site toggle | URL classifier and Enhanced Tracking Protection (`toolkit/components/url-classifier`), `nsIContentPolicy` / channel blocking |
| 07 | Extension memory limit | Per-extension process memory budget, user-visible usage list, extensions sleep together with their tab where possible | `toolkit/components/extensions`, extension process (`extension` content process type), process memory reporters |
| 08 | Fast startup | Profile startup, lazy-load UI modules, trim `omni.ja`, defer session restore and first-run work, prelaunch the content process | `browser/components/BrowserGlue`, startup cache, `about:startup` and the Gecko profiler |
| 09 | First-run installer | Windows installer (NSIS/WiX) plus first-run wizard: import from Firefox/Chrome, theme, sleep level, default browser | `browser/installer/windows`, `browser/components/migration`, `browser/components/shell` |
| 10 | Updates | Own update server and channel, signed builds | `toolkit/mozapps/update`, release automation |

## Rules

- One feature per series, small commits, each patch builds on its own.
- Keep patches rebase-friendly: put new code in new files where possible, keep edits to
  upstream files minimal.
- Prefer prefs and build flags over code changes when they are enough.
- Every performance claim needs a measurement (see `docs/roadmap.md`, stage 7).
