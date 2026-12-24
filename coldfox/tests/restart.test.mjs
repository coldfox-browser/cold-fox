import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const main = fs.readFileSync(new URL("../content/main.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");

function mainFunction(name) {
  let start = main.search(new RegExp("(async )?function " + name + "\\("));
  return main.slice(start, main.indexOf("\n}", start) + 2);
}

function context(window, ExtBridge) {
  let ctx = vm.createContext({
    window,
    ExtBridge,
    PRIVATE: false,
    getSetting: () => "restore",
    readSession: async () => [["saved"]],
    openNewWindow: () => {},
  });
  vm.runInContext(mainFunction("startupUrls"), ctx);
  return ctx;
}

test("a window opened after every normal one was closed brings the saved tabs back, once", async () => {
  let ExtBridge = { allClosed: true, restoreQueue: [] };
  let first = context({ coldfoxLaterWindow: true }, ExtBridge);
  assert.deepEqual([...(await first.startupUrls())], ["saved"]);
  assert.deepEqual([...(await first.startupUrls())], []);
});

test("an ordinary second window starts empty", async () => {
  let ctx = context({ coldfoxLaterWindow: true }, { restoreQueue: [] });
  assert.deepEqual([...(await ctx.startupUrls())], []);
});
