# Gecko patches

Cold Fox is a separate application on top of Gecko, so almost everything is new code in
[`coldfox/`](../coldfox/), not patches to Firefox. `scripts\apply-patches.ps1` applies the patch
below and copies `coldfox/` into the Gecko tree.

`patches/0001-gecko-integration.patch` changes a few build files:

| File | Why |
| --- | --- |
| `build/moz.configure/toolchain.configure` | Accept `coldfox` as a build project, like `browser` |
| `services/settings/dumps/`, `services/settings/static-dumps/` | Package the engine's bundled settings data for `coldfox` too |
| `toolkit/library/moz.build` | Link `propsys` on Windows, needed for UI Automation text support |

## Where each feature lives

| Feature | Code |
| --- | --- |
| Window, tabs, address bar, sleeping | `coldfox/content/main.js`, `ui.js` |
| Ad and tracker blocking | `coldfox/components/AdBlock*.sys.mjs` |
| Extensions and their memory limit | `coldfox/components/Ext*.sys.mjs`, `coldfox/content/ext-coldfox*` |
| Settings and first-run setup | `coldfox/content/prefs.js`, `settings.js` |
| Private windows, permissions, padlock, reader view | `coldfox/content/private.js`, `permissions.js`, `security.js`, `reader.js` |
| Passwords and form lists | `coldfox/content/passwords.js`, `formpopup.js` |
| AI agent link | `coldfox/content/agent.js`, `coldfox/components/Agent*.sys.mjs` |
| Default preferences | `coldfox/app/profile/coldfox.js` |
| Branding | `coldfox/branding/` |
| Installer | `installer/` |

## Rules

- Put new code in `coldfox/`; keep edits to upstream files minimal so they survive a new Gecko version.
- Prefer prefs and build flags over code changes when they are enough.
- Every performance claim needs a measurement (see [`roadmap.md`](roadmap.md)).
