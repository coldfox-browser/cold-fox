/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Take screenshot (Ctrl+Shift+S, or the page's right-click menu): a part you drag over, the
// visible area or the whole page, then saved as PNG or copied. The picture stays in memory
// until you choose one of the two: nothing is written by itself, in any window.

// The largest canvas the engine can hold, and the piece of a page drawn in one go.
const SHOT_MAX_SIDE = 32766;
const SHOT_MAX_AREA = 124925329;
const SHOT_TILE = 1024;

// How much of a page of this size (CSS pixels) fits in one picture at this scale.
// The top of a very long page is kept.
function shotFit(width, height, scale) {
  let w = Math.min(Math.ceil(width), Math.floor(SHOT_MAX_SIDE / scale));
  let h = Math.min(Math.ceil(height), Math.floor(SHOT_MAX_SIDE / scale), Math.floor(SHOT_MAX_AREA / (w * scale) / scale));
  return { width: w, height: h, cut: w < Math.ceil(width) || h < Math.ceil(height) };
}

// The dragged part of a picture: from two points on the screen to pixels of the picture.
// box is where the picture is drawn. null for a click rather than a drag.
function shotRegion(from, to, box, pixelWidth, pixelHeight) {
  const within = (v, max) => Math.max(0, Math.min(max, v));
  let x1 = within(Math.min(from.x, to.x) - box.left, box.width);
  let x2 = within(Math.max(from.x, to.x) - box.left, box.width);
  let y1 = within(Math.min(from.y, to.y) - box.top, box.height);
  let y2 = within(Math.max(from.y, to.y) - box.top, box.height);
  if (x2 - x1 < 4 || y2 - y1 < 4) {
    return null;
  }
  let kx = pixelWidth / box.width, ky = pixelHeight / box.height;
  let x = Math.round(x1 * kx), y = Math.round(y1 * ky);
  return { x, y, width: Math.round(x2 * kx) - x, height: Math.round(y2 * ky) - y };
}

function shotFileName(date) {
  let two = n => String(n).padStart(2, "0");
  return tr("Screenshot") + " " + date.getFullYear() + "-" + two(date.getMonth() + 1) + "-" + two(date.getDate()) +
    " " + two(date.getHours()) + two(date.getMinutes()) + two(date.getSeconds());
}

// var: ui.js and main.js call it as globalThis.ColdFoxScreenshot?.
var ColdFoxScreenshot = {
  panel: null, // the overlay, while it is open
  browser: null, // the tab it is of
  visible: null, // what was on screen, to drag over
  picture: null, // what Save and Copy take; null while choosing
  busy: false,

  // How many picture pixels a CSS pixel of the page gets: as sharp as the screen shows it.
  scaleOf(browser) {
    return window.devicePixelRatio * browser.fullZoom;
  },

  canvas(width, height) {
    let c = el("canvas");
    c.width = width;
    c.height = height;
    return c;
  },

  // What the tab shows right now.
  async captureVisible(browser) {
    let bitmap = await browser.browsingContext.currentWindowGlobal.drawSnapshot(null, this.scaleOf(browser), "rgb(255,255,255)");
    let canvas = this.canvas(bitmap.width, bitmap.height);
    canvas.getContext("2d").drawImage(bitmap, 0, 0);
    bitmap.close();
    return canvas;
  },

  // The whole page, drawn in pieces.
  async captureFull(browser) {
    let page = browser.browsingContext.currentWindowGlobal;
    let size = await page.getActor("ColdFoxContext").sendQuery("pageSize");
    // the page's process says how big the page is: take numbers only
    if (![size?.x, size?.y, size?.width, size?.height].every(Number.isFinite) || size.width < 1 || size.height < 1) {
      throw new Error("no page size");
    }
    let scale = this.scaleOf(browser);
    let fit = shotFit(size.width, size.height, scale);
    let canvas = this.canvas(Math.floor(fit.width * scale), Math.floor(fit.height * scale));
    let draw = canvas.getContext("2d");
    // stops when the screenshot is put away half way
    for (let y = 0; y < fit.height && this.browser === browser; y += SHOT_TILE) {
      for (let x = 0; x < fit.width; x += SHOT_TILE) {
        // two pixels over, so no seam shows between the pieces
        let rect = new DOMRect(size.x + x, size.y + y, Math.min(SHOT_TILE + 2, fit.width - x), Math.min(SHOT_TILE + 2, fit.height - y));
        let bitmap = await page.drawSnapshot(rect, scale, "rgb(255,255,255)");
        draw.drawImage(bitmap, Math.floor(x * scale), Math.floor(y * scale));
        bitmap.close();
      }
    }
    return { canvas, cut: fit.cut };
  },

  // Ctrl+Shift+S. Pressed again, it puts the screenshot away.
  async start() {
    if (this.panel) {
      this.close();
      return;
    }
    let browser = selected?.browser;
    if (this.busy) {
      return;
    }
    if (!browser?.browsingContext?.currentWindowGlobal || $("content").hidden) {
      showToast("Open a web page to take a screenshot of it");
      return;
    }
    if (globalThis.ColdFoxPrint?.has(browser)) {
      showToast("Close the print preview first");
      return;
    }
    this.busy = true;
    try {
      // first the picture, so a video in full screen is taken as you saw it
      let visible = await this.captureVisible(browser);
      if (selected?.browser !== browser) {
        return;
      }
      leaveFullScreen();
      closeMenu();
      this.browser = browser;
      this.url = browser.currentURI.spec;
      this.visible = visible;
      this.build();
      this.choose();
    } catch (e) {
      console.error(e);
      showToast("Could not take a screenshot");
    } finally {
      this.busy = false;
    }
  },

  build() {
    let panel = el("div", { id: "shot", role: "dialog", "aria-label": "Screenshot" });
    // focusable, so the keyboard can scroll a long picture
    panel.append(el("div", { class: "shot-view", tabindex: "0", "aria-label": "Preview" }), el("div", { class: "shot-bar" }));
    panel.addEventListener("contextmenu", e => e.preventDefault());
    this.panel = panel;
    $("content").append(panel);
    this.onResize = () => this.fit();
    window.addEventListener("resize", this.onResize);
    globalThis.ColdFoxA11y?.opened(panel);
  },

  // Fills the bar. buttons: [label, action, primary]
  bar(hint, buttons) {
    let bar = this.panel.querySelector(".shot-bar");
    let nodes = buttons.map(([label, action, primary]) => {
      let b = el("button", { type: "button", class: primary ? "action primary" : "action", text: label });
      b.addEventListener("click", action);
      return b;
    });
    let text = el("span", { class: "shot-hint", role: "status", text: hint });
    bar.replaceChildren(text, ...nodes);
    nodes[0].focus();
  },

  show(canvas, mode) {
    let view = this.panel.querySelector(".shot-view");
    let stage = el("div", { class: "shot-stage" });
    stage.append(canvas);
    view.replaceChildren(stage);
    this.panel.setAttribute("data-mode", mode);
    this.shown = canvas;
    this.fit();
    return stage;
  },

  // While choosing, the whole visible area fits; a finished picture fits in width and scrolls.
  fit() {
    let canvas = this.shown;
    let view = this.panel?.querySelector(".shot-view");
    if (!view?.clientWidth || !canvas) {
      return;
    }
    let real = canvas.width / window.devicePixelRatio;
    let choosing = this.panel.getAttribute("data-mode") === "choose";
    // a finished picture has 16px of air on each side, see main.css
    let k = Math.min(1, (view.clientWidth - (choosing ? 0 : 32)) / real);
    if (choosing) {
      k = Math.min(k, view.clientHeight / (canvas.height / window.devicePixelRatio));
    }
    canvas.style.width = Math.floor(real * k) + "px";
    canvas.style.height = Math.floor(canvas.height / window.devicePixelRatio * k) + "px";
  },

  choose() {
    this.picture = null;
    let stage = this.show(this.visible, "choose");
    this.dragging(stage, this.visible);
    this.bar("Drag over the page to pick a part", [
      ["Visible area", () => this.done(this.visible)],
      ["Full page", () => this.full()],
      ["Cancel", () => this.close()],
    ]);
  },

  dragging(stage, canvas) {
    let selection = el("div", { class: "shot-sel" });
    selection.hidden = true;
    stage.append(selection);
    let from = null;
    let point = e => ({ x: e.clientX, y: e.clientY });
    let region = e => shotRegion(from, point(e), canvas.getBoundingClientRect(), canvas.width, canvas.height);
    let stop = () => {
      from = null;
      selection.hidden = true;
      this.panel?.removeAttribute("data-dragging");
    };
    stage.addEventListener("pointerdown", e => {
      if (e.button === 0) {
        e.preventDefault();
        from = point(e);
        stage.setPointerCapture?.(e.pointerId);
      }
    });
    stage.addEventListener("pointermove", e => {
      if (!from) {
        return;
      }
      this.panel.setAttribute("data-dragging", "");
      let r = region(e);
      selection.hidden = !r;
      if (r) {
        let box = canvas.getBoundingClientRect();
        let kx = box.width / canvas.width, ky = box.height / canvas.height;
        Object.assign(selection.style, { left: r.x * kx + "px", top: r.y * ky + "px", width: r.width * kx + "px", height: r.height * ky + "px" });
      }
    });
    stage.addEventListener("pointerup", e => {
      if (!from) {
        return;
      }
      let r = region(e);
      stop();
      if (r) {
        let part = this.canvas(r.width, r.height);
        part.getContext("2d").drawImage(canvas, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
        this.done(part);
      }
    });
    stage.addEventListener("pointercancel", stop);
  },

  async full() {
    let panel = this.panel;
    this.bar("Drawing the page\u2026", [["Cancel", () => this.close()]]);
    try {
      let { canvas, cut } = await this.captureFull(this.browser);
      if (this.panel === panel) {
        this.done(canvas, cut);
      }
    } catch (e) {
      console.error(e);
      if (this.panel === panel) {
        this.choose();
        showToast("Could not draw the full page");
      }
    }
  },

  // The picture is ready: now you say where it goes.
  done(canvas, cut) {
    this.picture = canvas;
    this.show(canvas, "done");
    let size = canvas.width + " \u00d7 " + canvas.height;
    this.bar(cut ? size + ". " + tr("The page is too long: only its top is here.") : size, [
      ["Save as PNG", () => this.save(), true],
      ["Copy", () => this.copy()],
      ["Back", () => this.choose()],
      ["Cancel", () => this.close()],
    ]);
  },

  async png(canvas) {
    let blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!blob) {
      throw new Error("no picture");
    }
    return new Uint8Array(await blob.arrayBuffer());
  },

  // Into the Downloads folder.
  async save() {
    let canvas = this.picture;
    if (!canvas) {
      return null;
    }
    let file = null;
    try {
      let bytes = await this.png(canvas);
      file = await ColdFoxPageTools.targetFile(".png", shotFileName(new Date()));
      await IOUtils.write(file.path, bytes);
    } catch (e) {
      console.error(e);
      try {
        file?.remove(false); // the empty file that reserved the name
      } catch (gone) {
        // nothing to remove
      }
      showToast("Could not save the screenshot");
      return null;
    }
    this.close();
    showToast(tr("Saved: {name}", { name: PathUtils.filename(file.path) }));
    return file.path;
  },

  // A clipboard item holding the picture. From a private window it is marked private, so
  // Windows keeps it out of the clipboard history and the cloud clipboard.
  clipboardItem(bytes) {
    let tools = Cc["@mozilla.org/image/tools;1"].getService(Ci.imgITools);
    let image = tools.decodeImageFromArrayBuffer(bytes.buffer, "image/png");
    let item = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
    item.init(window.docShell.QueryInterface(Ci.nsILoadContext));
    item.addDataFlavor("application/x-moz-nativeimage");
    item.setTransferData("application/x-moz-nativeimage", image);
    return item;
  },

  setClipboard(item) {
    Services.clipboard.setData(item, null, Services.clipboard.kGlobalClipboard);
  },

  async copy() {
    let canvas = this.picture;
    if (!canvas) {
      return false;
    }
    try {
      this.setClipboard(this.clipboardItem(await this.png(canvas)));
    } catch (e) {
      console.error(e);
      showToast("Could not copy the screenshot");
      return false;
    }
    this.close();
    showToast("Screenshot copied");
    return true;
  },

  close() {
    let panel = this.panel;
    if (!panel) {
      return;
    }
    window.removeEventListener("resize", this.onResize);
    this.panel = null;
    globalThis.ColdFoxA11y?.closing(panel);
    panel.remove();
    this.browser = this.visible = this.picture = this.shown = this.url = null;
  },
};
