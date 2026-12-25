/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Preloaded by run.mjs. In the browser content/l10n.js is loaded before every other window
// script, so every test context gets it too: the real tr(), with no language chosen (English).

import fs from "node:fs";
import vm from "node:vm";

// "let window" hides the stand-in window from the script, so it does not set itself up in it
// (no observers a test did not ask for); tr() and ColdFoxL10n become globals all the same.
const source = fs.readFileSync(new URL("../../content/l10n.js", import.meta.url), "utf8");
const l10n = new vm.Script("{ let window; " + source + "\n}", { filename: "l10n.js" });
const createContext = vm.createContext;

const withL10n = make => (...args) => {
  let context = make(...args);
  l10n.runInContext(context);
  return context;
};
vm.createContext = withL10n(createContext);

// runInNewContext makes its context inside: make it here, with l10n, and run in that.
vm.runInNewContext = (code, object = {}, options) =>
  vm.runInContext(code, vm.createContext(object), options);
