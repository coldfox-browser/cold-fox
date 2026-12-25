/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs the tests with Node alone: no npm, no packages, no build.
//   node coldfox/tests/run.mjs               every test
//   node coldfox/tests/run.mjs sleep pinned  only the files with these words in the name
// Options that start with "-" go to "node --test", for example
// --test-name-pattern=pinned

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const words = args.filter(a => !a.startsWith("-"));
const files = fs.readdirSync(dir)
  .filter(name => name.endsWith(".test.mjs") && (!words.length || words.some(w => name.includes(w))))
  .sort()
  .map(name => path.join(dir, name));

if (!files.length) {
  console.error("No test file matches: " + words.join(" "));
  process.exit(1);
}
const options = args.filter(a => a.startsWith("-"));
const l10n = new URL("lib/with-l10n.mjs", import.meta.url).href;
const run = spawnSync(process.execPath, ["--import", l10n, "--test", ...options, ...files], { stdio: "inherit", windowsHide: true });
process.exit(run.status ?? 1);
