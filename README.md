**English · [Polski](README.pl.md)**

# Cold Fox

> Leave tracks in snow, not on the web.

Cold Fox is a fast, low-memory desktop browser. It uses the Gecko engine from Mozilla's source
tree, and **everything you see** (window, tabs, address bar, start page, settings, setup
wizard, installer) is our own code in [`coldfox/`](coldfox/). Nothing from Firefox's `browser/`
UI is used. Windows first, Linux and macOS later.

Cold Fox × Vexocode: a hobby project made together with Vexocode. No company, no revenue.

## Built with AI

We use AI to help build Cold Fox. Much of the code is written with the help of an AI assistant (Claude by Anthropic and ChatGPT by OpenAI), while the ideas, decisions, design and testing come from the people behind the project.

## What it does today

- Vertical tabs on the left, ice-glass look, Dark / Light / Liquid glass themes.
- Optional tab sleeping to save memory, off by default (about 500 MB for 20 real sites awake, about 180 MB asleep).
- Built-in ad and tracker blocking, DuckDuckGo by default, no telemetry.
- Own start page with widgets, real Settings page, first-run setup wizard.
- Import of bookmarks, history and logins from about 40 browsers.
- Firefox WebExtensions: install from addons.mozilla.org, toolbar buttons with popups, per-extension memory limit.
- AI agent link: connect an agent such as Claude (MCP) so it can read your open pages. Read-only, local, off by default.
- Own installer (Rust, `installer/`).

## Layout

| Path | Purpose |
| --- | --- |
| `coldfox/` | The application: UI, modules, branding, default prefs |
| `patches/` | Small changes to Gecko build files |
| `installer/` | Windows installer (Rust, egui) |
| `branding/` | Logo, colors, fonts |
| `mozconfig/` | Build configurations |
| `scripts/` | PowerShell helpers |
| `docs/` | Setup, roadmap, patch list, trademark notes |
| `website/` | Website drafts |

Tests of the app's own logic run with Node, no build needed: `node --test coldfox/tests/`.

## Building

1. Follow [`docs/setup-windows.md`](docs/setup-windows.md) (Visual Studio Build Tools, MozillaBuild).
2. Clone `mozilla-central` into `firefox/`.
3. Run `scripts\apply-patches.ps1`, then build with `mozconfig\coldfox-app.mozconfig`.

## License

MPL 2.0, see [`LICENSE`](LICENSE). Gecko and its libraries keep their own licenses.
"Firefox" and the Firefox logo are Mozilla trademarks and are not used by Cold Fox.
