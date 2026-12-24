/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// A tiny local MCP server (JSON-RPC over HTTP) so an AI agent such as Claude can look
// at the open pages. It listens on 127.0.0.1 only, needs a secret key, refuses requests
// that come from web pages, and only offers read-only tools. It is off unless the user
// turns it on.

const TOOLS = [
  {
    name: "list_tabs",
    description: "List the open tabs in Cold Fox (id, title, address, which one is active).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "read_page",
    description: "Read the text, headings and links of a tab. Without tab_id it reads the active tab. Read-only.",
    inputSchema: { type: "object", properties: { tab_id: { type: "number", description: "Tab id from list_tabs" } }, additionalProperties: false },
  },
  {
    name: "screenshot",
    description: "Screenshot of what the active tab shows right now (JPEG).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

const { setTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
const enc = new TextEncoder();
const dec = new TextDecoder();

function concat(a, b) {
  let out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

export const AgentServer = {
  socket: null,
  port: 0,
  token: "",
  host: null,
  lastUse: 0,
  onUse: null,
  // Connections that are still open, so stop() can drop them.
  clients: new Set(),

  get running() {
    return !!this.socket;
  },

  start({ port, token, host }) {
    this.stop();
    this.token = token;
    this.host = host;
    let tries = 0;
    for (;;) {
      try {
        let s = Cc["@mozilla.org/network/server-socket;1"].createInstance(Ci.nsIServerSocket);
        s.init(port + tries, true, -1); // loopback only
        s.asyncListen({
          onSocketAccepted: (srv, transport) => this._accept(transport),
          onStopListening() {},
        });
        this.socket = s;
        this.port = s.port;
        return this.port;
      } catch (e) {
        if (++tries > 20) {
          throw e;
        }
      }
    }
  },

  stop() {
    try {
      this.socket?.close();
    } catch (e) {}
    this.socket = null;
    this.port = 0;
    // A request still on its way must not be answered once the link is off.
    for (let transport of this.clients) {
      try { transport.close(Cr.NS_BINDING_ABORTED); } catch (e) {}
    }
    this.clients.clear();
  },

  _accept(transport) {
    let input, output;
    try {
      input = transport.openInputStream(0, 0, 0).QueryInterface(Ci.nsIAsyncInputStream);
      output = transport.openOutputStream(0, 0, 0);
    } catch (e) {
      return;
    }
    this.clients.add(transport);
    let bin = Cc["@mozilla.org/binaryinputstream;1"].createInstance(Ci.nsIBinaryInputStream);
    bin.setInputStream(input);
    let buf = new Uint8Array(0);
    let done = false;
    const finish = () => {
      done = true;
      try { input.close(); } catch (e) {}
      try { output.close(); } catch (e) {}
      // Close the socket a little later so the last bytes are not cut off.
      setTimeout(() => {
        this.clients.delete(transport);
        try { transport.close(0); } catch (e) {}
      }, 1500);
    };
    const reply = (status, body, type = "application/json") => {
      let payload = typeof body === "string" ? enc.encode(body) : body;
      let head = enc.encode(`HTTP/1.1 ${status}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Length: ${payload.length}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n`);
      let data = concat(head, payload);
      try {
        let stream = Cc["@mozilla.org/io/arraybuffer-input-stream;1"].createInstance(Ci.nsIArrayBufferInputStream);
        stream.setData(data.buffer, 0, data.length);
        ChromeUtils.importESModule("resource://gre/modules/NetUtil.sys.mjs").NetUtil.asyncCopy(stream, output, finish);
      } catch (e) {
        finish();
      }
    };
    const check = () => {
      let end = -1;
      for (let i = 0; i + 3 < buf.length; i++) {
        if (buf[i] === 13 && buf[i + 1] === 10 && buf[i + 2] === 13 && buf[i + 3] === 10) {
          end = i;
          break;
        }
      }
      if (end < 0) {
        if (buf.length <= 65536) {
          return false;
        }
        reply("431 Too Large", "{}");
        return true; // answered: stop reading
      }
      let head = dec.decode(buf.slice(0, end));
      let lines = head.split("\r\n");
      let [method, path] = lines[0].split(" ");
      let headers = {};
      for (let l of lines.slice(1)) {
        let i = l.indexOf(":");
        if (i > 0) {
          headers[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim();
        }
      }
      let len = parseInt(headers["content-length"] || "0", 10) || 0;
      if (len > 1048576) {
        reply("413 Too Large", "{}");
        return true;
      }
      if (buf.length < end + 4 + len) {
        return false;
      }
      let body = dec.decode(buf.slice(end + 4, end + 4 + len));
      this._handle(method, path, headers, body).then(r => reply(r.status, r.body)).catch(() => reply("500 Error", "{}"));
      return true;
    };
    const wait = () => {
      if (done) {
        return;
      }
      input.asyncWait({
        onInputStreamReady: stream => {
          try {
            let n = stream.available();
            if (n > 0) {
              buf = concat(buf, new Uint8Array(bin.readByteArray(n)));
            }
          } catch (e) {
            finish();
            return;
          }
          if (!check()) {
            wait();
          }
        },
      }, 0, 0, Services.tm.mainThread);
    };
    wait();
  },

  async _handle(method, path, headers, body) {
    const json = (status, obj) => ({ status, body: JSON.stringify(obj) });
    // Only the local machine, never a web page (stops DNS rebinding and cross-site calls).
    let hostHeader = (headers.host || "").toLowerCase();
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(hostHeader) || headers.origin) {
      return json("403 Forbidden", { error: "forbidden" });
    }
    if (path.split("?")[0] !== "/mcp") {
      return json("404 Not Found", { error: "not found" });
    }
    if (headers.authorization !== "Bearer " + this.token) {
      return json("401 Unauthorized", { error: "missing or wrong access key" });
    }
    if (method !== "POST") {
      return json("405 Method Not Allowed", { error: "use POST" });
    }
    let msg;
    try {
      msg = JSON.parse(body);
    } catch (e) {
      return json("400 Bad Request", { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    }
    this.lastUse = Date.now();
    this.onUse?.();
    if (Array.isArray(msg)) {
      let outs = [];
      for (let m of msg) {
        let r = await this._rpc(m);
        if (r) {
          outs.push(r);
        }
      }
      return outs.length ? json("200 OK", outs) : { status: "202 Accepted", body: "" };
    }
    let r = await this._rpc(msg);
    return r ? json("200 OK", r) : { status: "202 Accepted", body: "" };
  },

  async _rpc(m) {
    const ok = result => ({ jsonrpc: "2.0", id: m.id, result });
    const err = (code, message) => ({ jsonrpc: "2.0", id: m.id, error: { code, message } });
    if (m.id === undefined) {
      return null; // notification
    }
    switch (m.method) {
      case "initialize":
        return ok({
          protocolVersion: m.params?.protocolVersion || "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "cold-fox", version: Services.appinfo.version },
          instructions: "Read-only view of the pages open in the user's Cold Fox browser.",
        });
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools: TOOLS });
      case "tools/call": {
        try {
          let content = await this._tool(m.params?.name, m.params?.arguments || {});
          return ok({ content });
        } catch (e) {
          return ok({ content: [{ type: "text", text: "Error: " + (e?.message || e) }], isError: true });
        }
      }
      default:
        return err(-32601, "method not found");
    }
  },

  async _tool(name, args) {
    const text = t => [{ type: "text", text: typeof t === "string" ? t : JSON.stringify(t, null, 1) }];
    let h = this.host;
    if (name === "list_tabs") {
      return text(h.listTabs());
    }
    if (name === "read_page") {
      return text(await h.readTab(args.tab_id));
    }
    if (name === "screenshot") {
      let data = await h.screenshot();
      return [{ type: "image", data, mimeType: "image/jpeg" }];
    }
    throw new Error("unknown tool " + name);
  },
};
