# Tests

```
node coldfox/tests/run.mjs
```

Only Node is needed (tested with Node 26): no npm, no packages, no browser build. A word
after the command runs only the files with it in their name, for example
`node coldfox/tests/run.mjs sleep`.

Use `run.mjs`, not a bare `node --test`: it preloads `content/l10n.js` (`tests/lib/with-l10n.mjs`)
into every test window, as `main.xhtml` does, so `tr()` is there.

The tests run Cold Fox's own JavaScript with stand-ins for the engine:

- `coldfox/tests/lib/browser.mjs` opens pretend windows that run the real window scripts
  (`main.js`, `ui.js`, ...) on a shared profile folder and a clock the test moves. Session
  restore, pinned tabs, tab dragging and sleeping are tested this way.
- `coldfox/tests/lib/fake-dom.mjs` is the small DOM under it. It has no layout: a test says
  where things are on screen.

A green run does not show that the engine behaves as the stand-ins do. Anything that depends
on a Gecko interface still needs a check in the built browser (`coldfox/content/autotest.js`).
