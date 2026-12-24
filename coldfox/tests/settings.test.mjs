import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = name => readFileSync(new URL("../content/" + name, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// settings.js in a sandbox with just enough of the window around it
function load(prefs = {}) {
  let attrs = {}, style = {};
  let store = (name, def) => (name in prefs ? prefs[name] : def);
  let set = (name, v) => (prefs[name] = v);
  let ctx = vm.createContext({
    Services: { prefs: { getIntPref: store, getBoolPref: store, getStringPref: store, setIntPref: set, setBoolPref: set, setStringPref: set } },
    document: { documentElement: { setAttribute: (k, v) => (attrs[k] = v), style: { setProperty: (k, v) => (style[k] = v) } } },
    resolveInput: async text => "resolved:" + text,
  });
  vm.runInContext(read("settings.js"), ctx);
  return { ctx, prefs, attrs, style };
}

test("tracking protection level holds in private windows too", () => {
  for (let [level, cookies] of [["standard", 4], ["strict", 5], ["off", 0]]) {
    let { ctx, prefs } = load({ "coldfox.tracking": level });
    ctx.applySettings();
    assert.equal(prefs["network.cookie.cookieBehavior"], cookies);
    assert.equal(prefs["network.cookie.cookieBehavior.pbmode"], cookies);
    assert.equal(prefs["privacy.trackingprotection.pbmode.enabled"], level !== "off");
  }
});

test("an emptied home page is the default one, and a file path stays a path", async () => {
  let { ctx, prefs } = load();
  ctx.setSetting("homepage", "   ");
  assert.equal(prefs["coldfox.homepage"], "https://duckduckgo.com/");
  assert.equal(await ctx.homeAddress(), "resolved:https://duckduckgo.com/");
  ctx.setSetting("homepage", " C:\\pages\\start.html ");
  assert.equal(await ctx.homeAddress(), "C:\\pages\\start.html");
});

test("text size scales every text size in the window's style sheet", () => {
  let { ctx, style } = load({ "coldfox.textsize": 130 });
  ctx.applySettings();
  assert.equal(style["--ts"], "1.3");
  // only the window buttons' symbols and the root default may be fixed
  let fixed = read("main.css").split("\n").filter(l => /font(-size)?: *[\d.]+px/.test(l) && !l.includes("#winctl") && !l.startsWith("html {") && l.trim() !== "font-size: 14px;");
  assert.deepEqual(fixed, []);
});

test("a change in one window is watched in every window", () => {
  let main = read("main.js");
  assert.match(main, /initUI\(\);\n  watchSettings\(\);/);
  assert.match(main, /Services\.prefs\.addObserver\(b, observer\)/);
});
