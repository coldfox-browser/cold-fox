/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Turning the AI agent link off must also drop connections that are already open.
// Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function server() {
  let listener;
  let socket = { port: 17890, init() {}, asyncListen: l => (listener = l), close() {} };
  let ctx = vm.createContext({
    Cc: new Proxy({}, { get: (_, id) => ({ createInstance: () => (id.includes("server-socket") ? socket : { setInputStream() {} }) }) }),
    Ci: {},
    Cr: { NS_BINDING_ABORTED: 1 },
    ChromeUtils: { importESModule: () => ({ setTimeout: f => f() }) },
    Services: { tm: {} },
    TextEncoder,
    TextDecoder,
  });
  let code = fs.readFileSync(new URL("../components/AgentServer.sys.mjs", import.meta.url), "utf8");
  let agent = vm.runInContext(code.replace("export const", "const") + "\nAgentServer;", ctx);
  agent.start({ port: 17890, token: "t", host: {} });
  return {
    agent,
    connect() {
      let t = {
        closed: false,
        openInputStream: () => ({ QueryInterface: () => ({ asyncWait() {}, close() {} }) }),
        openOutputStream: () => ({ close() {} }),
        close: () => (t.closed = true),
      };
      listener.onSocketAccepted(socket, t);
      return t;
    },
  };
}

test("turning the link off closes the connections that are still open", () => {
  let s = server();
  let held = [s.connect(), s.connect()];
  assert.deepEqual(held.map(t => t.closed), [false, false]);
  s.agent.stop();
  assert.deepEqual(held.map(t => t.closed), [true, true]);
});
