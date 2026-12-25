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

**Tabs and windows**
- Vertical tabs on the left (or a strip on top) that you can drag wider or narrower, or fold to a rail with one letter per tab, ice-glass look, Auto / Dark / Light / Liquid glass themes.
- Drag tabs to reorder them, pin them, mute a tab that plays sound, reopen closed ones. A page with unsaved changes asks before it closes.
- A tab whose page process crashes keeps its address and history and offers to reload, while the other tabs go on. A page stuck in a script gets a bar with Stop and Wait (it appears about ten seconds after you click or type on it). Nothing is reported anywhere.
- Tab search (Ctrl+Shift+A): open tabs of all windows and recently closed ones in one list. Private and normal windows keep theirs apart.
- Private windows (Ctrl+Shift+P): no history, and cookies and cache are dropped when the last private window closes. Downloaded files stay on disk.
- Optional tab sleeping, off by default. A tab that plays sound or video, is pinned or holds text you typed does not fall asleep by itself, and a woken tab gets its back and forward list, zoom and scroll position back.

**Pages**
- Padlock by the address with a certificate card. A site with a bad certificate is not opened, and there is no button to go past it.
- Location, camera, microphone and notifications are asked for first; remembered answers are listed in Settings.
- Reader view (F9) for articles: clean text, font and size, light and dark (the engine's own reader page).
- Right-click menu, find in page, zoom, full screen video, save page (Ctrl+S), print with a preview, to a printer or a PDF file (Ctrl+P).
- Screenshots (Ctrl+Shift+S or the right-click menu): drag over a part, or take the visible area or the full page, then save it as PNG or copy it. Nothing is written until you choose.
- Picture in picture: right-click a video, or press Ctrl+Shift+] (the engine's own floating player).
- Spell checking in text boxes, suggestions on right-click. American English ships; a Hunspell dictionary (two files, such as `pl.aff` and `pl.dic`) put in the `dictionaries` folder (Settings, General, Spelling) adds a language. Without a Polish dictionary, text that reads as Polish is not underlined.
- Downloads panel; files are saved to your Downloads folder without a dialog.

**Your things**
- Bookmarks in folders, reordered by dragging. The address bar suggests open tabs ("Switch to tab"), bookmarks and history, the pages you use most and last first.
- History (Ctrl+H, or from the bookmarks panel): the last 50,000 pages by day, with search. Open in a new tab, or delete one page, a whole site or a stretch of time, by mouse or keyboard.
- Saved passwords, and lists under form fields with saved logins and what you typed before. Settings lets you search, show, copy, change and remove them (after your Windows sign-in), and import or export them as CSV.
- Import of bookmarks and history from about 30 browsers. From Firefox-based ones the sign-in cookies are copied too. Saved passwords are not copied from other browsers; export them there as CSV and import that file.
- Own start page with widgets, real Settings page with search, first-run setup wizard.

**Privacy and add-ons**
- Built-in ad and tracker blocking (EasyList and EasyPrivacy), pop-up blocking, DuckDuckGo by default, no telemetry.
- Site isolation (a separate process per site) and a content sandbox at Firefox's Windows level.
- Firefox WebExtensions from addons.mozilla.org, signed ones only, with toolbar buttons, popups, sidebars and a memory limit per extension. They are updated once a day; an update that asks for more permissions waits until you accept it in Settings.
- AI agent link: connect an agent such as Claude (MCP) so it can read your open pages. Read-only, local, off by default. It never sees private windows, and pages with a password field stay hidden unless you allow them.
- Own installer (Rust, `installer/`) in 8 languages.
- Interface in English and Polish, following Windows or your choice (see [`docs/localization.md`](docs/localization.md)).
- Settings > About shows a button when a newer Cold Fox has been released. You install it yourself, and the check can be switched off.

**Not there yet**
- No automatic updates of the browser itself.
- No phishing or malware warnings in a build without a Google Safe Browsing key (see [`docs/setup-windows.md`](docs/setup-windows.md)).
- No full developer tools: F12 opens a small console and an element outline. Picking an element
  there shows its style rules with their source and what is overridden, computed values and the
  box model, and highlights it on the page. Nothing can be edited.
- Windows only for now. The print panel, reader view controls and a few other parts drawn by the engine are English only.

## Memory

Measured on 19 December 2026 with 20 real sites on Windows 11, on an earlier build: about 500 MB with at most 3 tabs awake, about 190 MB with all but one asleep. It has not been measured again. Tab sleeping is now off by default and every site gets its own process, so today's default settings use more.

## Download

Windows installer: [latest release](https://github.com/coldfox-browser/cold-fox/releases/latest). Website: https://coldfox.pages.dev. Vexocode Discord: https://dsc.gg/vexocode

## Connections Cold Fox makes by itself

No telemetry and no account. This is what it still connects to without you opening a page:

| When | Where | What for |
| --- | --- | --- |
| First start, then about once a day | `firefox.settings.services.mozilla.com`, `firefox-settings-attachments.cdn.mozilla.net`, `content-signature-2.cdn.mozilla.net` (all Mozilla) | Data the engine uses, such as tracking protection lists, search engines with their icons, revoked certificates, intermediate certificates and blocked extensions, and the signatures proving it comes from Mozilla |
| About once a day, if you have extensions | `versioncheck-bg.addons.mozilla.org`, `addons.mozilla.org` (Mozilla) | Whether your extensions have a new version, and downloading it. Mozilla is sent each extension's id and version, the engine version, the operating system and language. The request names Firefox as the application, because the service answers no other |
| First start, then now and then | `location.services.mozilla.com` (Mozilla) | Which country you are in, for regional defaults. Mozilla sees your IP address |
| First start, then weekly, and "Update filter lists" | `easylist.to` | The EasyList and EasyPrivacy ad blocking lists |
| When you finish the setup wizard | `coldfox.pages.dev` | Opens a thank-you page in a tab |
| Weather widget, after you enter a city | `geocoding-api.open-meteo.com`, `api.open-meteo.com` | The city name is looked up once, then its coordinates are sent for the forecast |
| About once a day, unless switched off in Settings > About | `api.github.com` (GitHub) | The number of the latest Cold Fox release. GitHub sees your IP address. No cookies are sent |
| After your network changes | `firefox-portal-detection.com`, DNS lookups of `example.org` and `cloudflare-dns.com` | The engine checks whether IPv4, IPv6 and DNS work |
| Opening some HTTPS sites | The site's certificate authority | The engine asks whether the certificate was revoked (OCSP) |

The extensions row and the last two rows come from reading the engine's code and settings, the others were recorded on a fresh
profile. The start page asks no site for anything: quick link icons are saved while you have the page open. Extensions you install make their own connections.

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
| `website/` | Website (`site/build.py` writes the pages) |

Tests of the app's own logic run with Node, no build needed: `node coldfox/tests/run.mjs` (see [`docs/testing.md`](docs/testing.md)).

## Building

1. Follow [`docs/setup-windows.md`](docs/setup-windows.md) (Visual Studio Build Tools, MozillaBuild).
2. Clone `mozilla-central` into `firefox/`.
3. Run `scripts\apply-patches.ps1`, then build with `mozconfig\coldfox-app.mozconfig`.

## License

MPL 2.0, see [`LICENSE`](LICENSE). Gecko and its libraries keep their own licenses.
"Firefox" and the Firefox logo are Mozilla trademarks and are not used by Cold Fox.
