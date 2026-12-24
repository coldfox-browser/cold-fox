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
- Reader view (F9) for articles: clean text, font and size, light and dark (the engine's own reader page).
- Optional tab sleeping to save memory, off by default (about 500 MB for 20 real sites awake, about 180 MB asleep).
- Built-in ad and tracker blocking, DuckDuckGo by default, no telemetry.
- Own start page with widgets, real Settings page, first-run setup wizard.
- Bookmarks in folders, reordered by dragging.
- Import of bookmarks, history and logins from about 40 browsers.
- Firefox WebExtensions: install from addons.mozilla.org, toolbar buttons with popups, per-extension memory limit.
- AI agent link: connect an agent such as Claude (MCP) so it can read your open pages. Read-only, local, off by default.
- Own installer (Rust, `installer/`).

## Connections Cold Fox makes by itself

No telemetry and no account. This is what it still connects to without you opening a page:

| When | Where | What for |
| --- | --- | --- |
| First start, then about once a day | `firefox.settings.services.mozilla.com`, `firefox-settings-attachments.cdn.mozilla.net`, `content-signature-2.cdn.mozilla.net` (all Mozilla) | Data the engine uses, such as tracking protection lists and search engines with their icons, and the signatures proving it comes from Mozilla |
| First start, then now and then | `location.services.mozilla.com` (Mozilla) | Which country you are in, for regional defaults. Mozilla sees your IP address |
| First start, and "Update filter lists" | `easylist.to` | The EasyList and EasyPrivacy ad blocking lists |
| When you finish the setup wizard | `coldfox.pages.dev` | Opens a thank-you page in a tab |
| Start page with quick links | Sites you bookmarked or visited (up to 10) | Their icons |
| Weather widget, after you enter a city | `geocoding-api.open-meteo.com`, `api.open-meteo.com` | The city name is looked up once, then its coordinates are sent for the forecast |
| After your network changes | `firefox-portal-detection.com`, DNS lookups of `example.org` and `cloudflare-dns.com` | The engine checks whether IPv4, IPv6 and DNS work |
| Opening some HTTPS sites | The site's certificate authority | The engine asks whether the certificate was revoked (OCSP) |

The last two rows come from reading the engine's code and settings, the others were recorded on a fresh
profile. Extensions you install make their own connections. Cold Fox does not yet check for new versions
of itself or of installed extensions; the plan is in [`docs/roadmap.md`](docs/roadmap.md#updates).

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
