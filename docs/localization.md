# Interface languages

English is written in the code and is the fallback. A language is one catalogue,
`coldfox/content/lang/<code>.js`. The interface follows the Windows display language until
one is chosen in Settings, General, or on the first page of the setup. A change applies to
every open window at once. Under the engine's autotest and benchmark it stays English.

## How text is translated

1. **Text that stands as it is** (markup, button labels, tooltips, accessible names) is not
   touched in the code. `content/l10n.js` watches the window and replaces a whole text or
   attribute when the catalogue has exactly that English as a key. New UI written the usual
   way needs only a catalogue entry.
2. **Text put together from parts, and text that never reaches the window** (system dialogs,
   file names, the text of `Services.prompt`) goes through `tr()`:

   ```js
   showToast(tr("Saved: {name}", { name }));
   ```

   Plural forms are chosen by `vars.n` with `Intl.PluralRules`. In English the code keeps
   its own singular (`n === 1 ? tr("1 page") : tr("{n} pages", { n })`).
3. Dates and numbers use `ColdFoxL10n.locale`.

### Why not `tr()` around every string, or Fluent

- A call around every string would change hundreds of lines that other work also changes.
  Matching the whole English text changes none of them.
- There are no patterns or partial matches, so the window pass cannot take a sentence apart.
- Fluent (`.ftl`) needs an id for every string in markup and code, and a second source of
  English. It can be adopted later: the catalogue is already a list of all the strings.

The cost: the same English text has one translation wherever it appears, and a text that is
a person's own (a tab title, a bookmark, a file name) must not be matched. Those elements
are listed in `ColdFoxL10n.USER`. **New UI that shows names from pages, extensions or the
person must be added there** (or marked `data-raw`).

## Adding a language

1. Copy `content/lang/pl.js` to `content/lang/<code>.js` and translate the values. Give the
   plural entries the forms `Intl.PluralRules` knows for the language.
2. Add `["<code>", "<its own name>"]` to `ColdFoxL10n.LANGUAGES` in `content/l10n.js`.

`jar.mn` ships the whole `lang/` folder, and `tests/l10n.test.mjs` checks the new catalogue
by itself.

## The test

`node coldfox/tests/run.mjs l10n` fails when a text in `main.xhtml` or in the scripts has no
entry, when an entry loses a `{placeholder}` or a plural form, or a key is written twice. It
finds texts by reading string literals (`tests/lib/ui-strings.mjs`): sentences, capitalised
words, and whatever is handed to a place that shows it. It can miss a single lowercase word
built in an unusual way, so look at the screen too. A literal nobody sees goes in that file's
list.

## Writing Polish

Short, natural and gender-neutral: no past-tense forms that name the reader's gender ("Nie
udało się", "Zapisano", not "zapisałeś"). "karta" is a tab, "odnośnik" a link, "witryna" a
site.

## Not translated

Parts the engine draws with its own English files stay English: the print panel, the reader
view's controls, the picture-in-picture player, the HTTPS-only warning, the text of the
engine's own prompts (their OK and Cancel buttons are translated). Also the command line
help, what the AI agent link sends to agents, and errors meant for extension authors.
Translating the engine's parts needs a Polish language pack in the build.
