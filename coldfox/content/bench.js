/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Memory benchmark, only when COLDFOX_BENCH=<dir> is set (see bench.ps1).
// main.js loads this file into the main window and calls bench(dir).

async function bench(dir) {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const mark = name => IOUtils.writeUTF8(PathUtils.join(dir, "marks.txt"), name + "\n", { mode: "appendOrCreate" });
  const urls = [
    "https://en.wikipedia.org/wiki/Firefox", "https://en.wikipedia.org/wiki/Rust_(programming_language)",
    "https://en.wikipedia.org/wiki/Winter", "https://en.wikipedia.org/wiki/Fox", "https://developer.mozilla.org/en-US/docs/Web/JavaScript",
    "https://developer.mozilla.org/en-US/docs/Web/CSS", "https://news.ycombinator.com/", "https://example.com/", "https://example.org/",
    "https://duckduckgo.com/", "https://www.python.org/", "https://www.rust-lang.org/", "https://github.com/mozilla/gecko-dev",
    "https://www.bbc.com/news", "https://www.npmjs.com/", "https://archive.org/", "https://stackoverflow.com/questions",
    "https://www.wikipedia.org/", "https://lite.cnn.com/", "https://www.reddit.com/r/programming/",
  ];
  await wait(10000);
  await mark("idle");
  await wait(4000);
  let profiling = false;
  try {
    profiling = true;
  } catch (e) {
    await IOUtils.writeUTF8(PathUtils.join(dir, "profile-error.txt"), String(e));
  }
  for (let u of urls) {
    let t = newTab(u);
    await wait(300);
  }
  selectTab(tabs[0]);
  await wait(25000);
  await mark("awake");
  if (profiling) {
    try {
      let tsnap = async () => {
        let info = await ChromeUtils.requestProcInfo();
        let m = new Map();
        let add = (pi, label) => pi.threads.forEach(t => m.set(label + ":" + pi.pid + ":" + t.tid, { name: label + " " + t.name, ns: t.cpuTime }));
        add(info, "parent");
        info.children.forEach(c => add(c, c.type));
        return m;
      };
      let t0 = await tsnap();
      Services.profiler.StartProfiler(20000000, 1, ["js", "stackwalk"], ["GeckoMain"]);
      await wait(10000);
      let t1 = await tsnap();
      await IOUtils.writeUTF8(PathUtils.join(dir, "threads-awake.txt"), [...t1].map(([k, t]) => ({ name: t.name, ms: Math.round((t.ns - (t0.get(k)?.ns || t.ns)) / 1e6) })).filter(r => r.ms > 0).sort((x, y) => y.ms - x.ms).slice(0, 25).map(r => r.ms + " ms / 10 s  " + r.name).join("\n"));
      let prof = await Services.profiler.getProfileDataAsync();
      Services.profiler.StopProfiler();
      let strs = prof.shared?.stringArray;
      let out = [];
      for (let th of prof.threads) {
        if (!/GeckoMain/.test(th.name) || th.processType !== "default") {
          continue;
        }
        let st = th.stringTable;
        let self = new Map(), incl = new Map();
        let sS = th.samples.schema, tS = th.stackTable.schema, fS = th.frameTable.schema;
        let frameName = fr => String(st[th.frameTable.data[fr][fS.location]]).replace(/file:\/\/\/[^ )]*\//g, "").slice(0, 110);
        let n = th.samples.data.length;
        for (let row of th.samples.data) {
          let stack = row[sS.stack];
          if (stack == null) {
            continue;
          }
          let k = frameName(th.stackTable.data[stack][tS.frame]);
          self.set(k, (self.get(k) || 0) + 1);
          let seen = new Set();
          for (let sx = stack; sx != null; sx = th.stackTable.data[sx][tS.prefix]) {
            let fk = frameName(th.stackTable.data[sx][tS.frame]);
            if (!seen.has(fk)) {
              seen.add(fk);
              incl.set(fk, (incl.get(fk) || 0) + 1);
            }
          }
        }
        let fmt = m => [...m].sort((x, y) => y[1] - x[1]).slice(0, 600).map(([k, v]) => v + "  " + k).join("\n");
        out.push("thread " + th.name + " samples=" + n + "\n--- self\n" + fmt(self) + "\n--- inclusive\n" + fmt(incl));
      }
      await IOUtils.writeUTF8(PathUtils.join(dir, "profile.txt"), out.join("\n\n"));
    } catch (e) {
      await IOUtils.writeUTF8(PathUtils.join(dir, "profile-error.txt"), String(e) + "\n" + e.stack);
    }
  }
  await wait(8000);
  for (let t of tabs) {
    t.lastActive = 0;
  }
  sleepSweep();
  await wait(15000);
  await mark("asleep");
  {
    // Which threads of the main process use CPU while every tab sleeps?
    let snap = async () => {
      let info = await ChromeUtils.requestProcInfo();
      return new Map(info.threads.map(t => [t.tid, { name: t.name, ns: t.cpuTime }]));
    };
    let a0 = await snap();
    await wait(10000);
    let a1 = await snap();
    let rows = [...a1].map(([tid, t]) => ({ name: t.name, ms: Math.round((t.ns - (a0.get(tid)?.ns || t.ns)) / 1e6) })).filter(r => r.ms > 0).sort((x, y) => y.ms - x.ms).slice(0, 12);
    await IOUtils.writeUTF8(PathUtils.join(dir, "threads.txt"), rows.map(r => r.ms + " ms / 10 s  " + r.name).join("\n"));
  }
  await wait(6000);
  // What is the main process spending memory on?
  let sums = new Map();
  await new Promise(res => Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager).getReports(
    { callback(proc, path, kind, units, amount) {
      if (proc === "" || /^Main/.test(proc)) {
        let key = path.split("/").slice(0, 3).join("/").replace(/\(.*$/, "");
        sums.set(key, (sums.get(key) || 0) + amount);
      }
    } }, null, { callback: res }, null, false));
  let top = [...sums].filter(([k]) => k.startsWith("explicit/")).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => Math.round(v / 1048576) + " MB  " + k);
  await IOUtils.writeUTF8(PathUtils.join(dir, "parent-top.txt"), top.join("\n"));
  Services.obs.notifyObservers(null, "memory-pressure", "heap-minimize");
  await wait(8000);
  await mark("minimized");
  await wait(6000);
  for (let t of [...tabs]) {
    closeTab(t);
  }
  await wait(8000);
  await mark("home");
  await wait(6000);
  await mark("done");
  Services.startup.quit(Ci.nsIAppStartup.eForceQuit);
}
