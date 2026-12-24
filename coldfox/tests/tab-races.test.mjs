import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = name => fs.readFileSync(new URL("../content/" + name, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// Puts a tab to sleep by hand while `meanwhile` happens before the page has answered.
async function sleepByHand(meanwhile) {
  let main = read("main.js");
  let start = main.indexOf("async function sleepByHand(");
  let [a, b, c] = [{ browser: {} }, { browser: {} }, { browser: {} }];
  let ctx = vm.createContext({
    tabs: [a, b, c],
    selected: b,
    showToast: () => {},
    sleep: tab => (tab.sleeping = true),
  });
  ctx.pageState = async () => meanwhile(ctx.tabs, c);
  ctx.selectTab = tab => (ctx.selected = tab);
  vm.runInContext(main.slice(start, main.indexOf("\n}", start) + 2), ctx);
  await ctx.sleepByHand(b, c);
  return { ctx, a, b, c };
}

test("a neighbour closed while the page answers is not selected again", async () => {
  let { ctx, a, b } = await sleepByHand((tabs, c) => tabs.splice(tabs.indexOf(c), 1));
  assert.equal(ctx.selected, a);
  assert.equal(b.sleeping, true);
});

test("the last tab left stays awake and on screen", async () => {
  let { ctx, b } = await sleepByHand(tabs => tabs.splice(0, tabs.length, tabs[1]));
  assert.equal(ctx.selected, b);
  assert.ok(!b.sleeping);
});

test("the start page shows no tile for a bookmarked file or data: page", () => {
  let home = read("home.js");
  let start = home.indexOf("  topSites() {");
  let ctx = vm.createContext({
    URL,
    ColdFoxStore: {
      bookmarks: [{ url: "file:///C:/notes.html" }, { url: "data:text/html,hi" }],
      history: [{ url: "https://www.example.com/a" }],
    },
  });
  vm.runInContext("var Home = {\n" + home.slice(start, home.indexOf("\n  },", start)) + "\n  },\n};", ctx);
  assert.deepEqual([...ctx.Home.topSites().map(s => s.host)], ["example.com"]);
});

test("an alert() from a tab that is already gone opens no window", async () => {
  let source = fs.readFileSync(new URL("../components/ColdFoxPromptParent.sys.mjs", import.meta.url), "utf8")
    .replace("export class PromptParent", "PromptParent = class");
  let opened = 0;
  let ctx = vm.createContext({
    ChromeUtils: { defineESModuleGetters: lazy => (lazy.PromptUtils = { objectToPropBag: d => d, propBagToObject: () => {} }) },
    Services: { prompt: { MODAL_TYPE_WINDOW: 3 }, ww: { openWindow: () => opened++ } },
    JSWindowActorParent: class {},
    PromptParent: null,
  });
  vm.runInContext(source, ctx);
  for (let browser of [null, { isConnected: false }]) {
    let actor = new ctx.PromptParent();
    actor.browsingContext = { isContent: true, top: { embedderElement: browser } };
    await actor.receiveMessage({ name: "Prompt:Open", data: { promptType: "alert" } });
  }
  assert.equal(opened, 0);
});

test("the Settings address typed by hand opens Settings, not an error page", () => {
  let main = read("main.js");
  let start = main.indexOf("function load(tab, url, principal");
  let opened = 0;
  let ctx = vm.createContext({
    SYSTEM_PRINCIPAL: "system",
    SETTINGS_URL: "coldfox://settings",
    openSettings: () => opened++,
  });
  vm.runInContext(main.slice(start, main.indexOf("\n}", start) + 2), ctx);
  let tab = { url: "https://example.com/", browser: {} };
  ctx.load(tab, "coldfox://settings");
  assert.equal(opened, 1);
  assert.equal(tab.url, "https://example.com/");
});
