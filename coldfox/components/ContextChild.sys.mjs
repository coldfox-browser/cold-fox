/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const COMMANDS = { cmd_copy: "copy", cmd_cut: "cut", cmd_paste: "paste", cmd_selectAll: "selectAll", cmd_undo: "undo", cmd_redo: "redo", cmd_delete: "delete" };
// The ones a text field's menu greys out when there is nothing for them to do.
const EDIT_COMMANDS = ["cmd_undo", "cmd_redo", "cmd_cut", "cmd_copy", "cmd_paste", "cmd_delete"];

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  InlineSpellChecker: "resource://gre/modules/InlineSpellChecker.sys.mjs",
});
ChromeUtils.defineLazyGetter(lazy, "Spell", () => ChromeUtils.importESModule("resource:///modules/SpellCheck.sys.mjs"));

// Runs inside the page: describes what was right-clicked, and looks after spell checking.
export class ColdFoxContextChild extends JSWindowActorChild {
  // Fields the user typed into or changed, so a tab holding them is not put to sleep.
  touched = new Set();

  handleEvent(event) {
    if (event.type === "input" || event.type === "focusin") {
      if (event.type === "input") {
        this.touched.add(event.composedTarget);
      }
      this.queueSpelling(event.composedTarget, event.type === "input" ? 250 : 0);
      return;
    }
    // Middle click, or Ctrl / Shift + click, on a link opens it in a new tab.
    if ((event.type === "auxclick" && event.button === 1) || (event.type === "click" && event.button === 0 && (event.ctrlKey || event.shiftKey || event.metaKey))) {
      if (event.defaultPrevented || (!event.isTrusted && !Services.env.exists("COLDFOX_AUTOTEST"))) {
        return;
      }
      let a = event.composedTarget?.closest?.("a[href]");
      if (a && /^https?:/i.test(a.href)) {
        event.preventDefault();
        this.sendAsyncMessage("openlink", { url: a.href, foreground: event.type === "click" && event.shiftKey && !event.ctrlKey });
      }
      return;
    }
    if (event.type !== "contextmenu" || event.defaultPrevented) {
      return;
    }
    let t = event.composedTarget;
    let win = this.contentWindow;
    if (!t || !win) {
      return;
    }
    let link = t.closest?.("a[href]");
    let img = t.closest?.("img");
    let tag = t.localName;
    // A click on a player's built-in controls lands inside the video's own shadow tree.
    let media = t;
    while (media && media.localName !== "video" && media.localName !== "audio") {
      media = media.parentNode || media.host;
    }
    // What the menu's commands will act on.
    this.target = t;
    this.element = media || img;
    let editable = !!(t.isContentEditable || tag === "textarea" || (tag === "input" && !/^(button|checkbox|radio|submit|reset|image|range|color|file)$/.test(t.type)));
    let info = {
      frame: this.browsingContext.id,
      screenX: event.screenX,
      screenY: event.screenY,
      linkURL: link?.href || "",
      linkText: (link?.textContent || "").trim().slice(0, 120),
      imageURL: img?.currentSrc || img?.src || "",
      editable,
      password: tag === "input" && t.type === "password",
      selection: (win.getSelection()?.toString() || "").trim().slice(0, 500),
      imageReady: !!(img?.complete && img.naturalWidth),
      media: media && {
        kind: media.localName,
        url: /^(https?|data|file):/i.test(media.currentSrc) ? media.currentSrc : "",
        paused: media.paused,
        muted: media.muted,
        loop: media.loop,
        pip: !!media.isCloningElementVisually,
        ready: media.videoWidth > 0,
      },
      can: editable ? Object.fromEntries(EDIT_COMMANDS.map(c => [c, this.docShell.isCommandEnabled(c)])) : null,
    };
    let spelling = editable && this.spellingAt(t, event);
    if (spelling) {
      spelling.then(found => this.sendAsyncMessage("menu", { ...info, spelling: found }));
    } else {
      this.sendAsyncMessage("menu", info);
    }
  }

  // The editor behind a field whose spelling can be checked, or null.
  editorFor(field) {
    try {
      if (!field?.isConnected || !field.spellcheck) {
        return null;
      }
      if (field.localName === "textarea" || field.localName === "input") {
        return field.type === "password" || field.readOnly ? null : field.editor;
      }
      let win = this.contentWindow;
      return field.isContentEditable ? win.docShell.editingSession.getEditorForWindow(win) : null;
    } catch (e) {
      return null;
    }
  }

  // Typing does not push the check back: a fast typist gets it too.
  queueSpelling(field, delay) {
    this.spellField = field;
    if (!this.spellQueued) {
      this.spellQueued = true;
      this.contentWindow?.setTimeout(() => {
        this.spellQueued = false;
        this.tendSpelling(this.spellField).catch(Cu.reportError);
      }, delay);
    }
  }

  // Turns checking on or off for this field, and gives it the chosen languages.
  async tendSpelling(field, tries = 0) {
    // In an editable page area the whole of it says which language is being written.
    while (field?.isContentEditable && field.parentElement?.isContentEditable) {
      field = field.parentElement;
    }
    let editor = this.manager && this.editorFor(field);
    if (!editor) {
      return;
    }
    // Asked of the browser: a page process is not shown string prefs the person has set.
    let languages = await this.sendQuery("spelling");
    if (!languages.length || !field.isConnected) {
      return;
    }
    let { PREF_LEVEL, PREF_POLISH_USER } = lazy.Spell;
    let wanted = !!Services.prefs.getIntPref(PREF_LEVEL, 1) && (lazy.Spell.hasPolish(languages) || lazy.Spell.shouldCheck({
      text: field.value ?? field.innerText,
      pageLang: field.closest("[lang]")?.getAttribute("lang"),
      polishUser: Services.prefs.getBoolPref(PREF_POLISH_USER, false),
    }));
    // Only fields the page lets be checked get this far (see editorFor), so forcing the
    // engine on never overrules a page's spellcheck="false".
    if (!wanted) {
      editor.setSpellcheckUserOverride(false);
      return;
    }
    if (!editor.getInlineSpellChecker(false)?.enableRealTimeSpell) {
      editor.setSpellcheckUserOverride(true);
    }
    let inline = editor.getInlineSpellChecker(true);
    if (!inline) {
      return;
    }
    let checker = inline.spellChecker;
    if (!checker || inline.spellCheckPending) {
      // still starting up
      if (tries < 20) {
        this.contentWindow.setTimeout(() => this.tendSpelling(field, tries + 1).catch(Cu.reportError), 200);
      }
      return;
    }
    let current = checker.getCurrentDictionaries();
    if (current.length !== languages.length || !languages.every(code => current.includes(code))) {
      await checker.setCurrentDictionaries(languages);
      this.sendAsyncMessage("spelling-set"); // the engine just noted this site
      inline.spellCheckRange(null);
    }
  }

  // What the menu needs about spelling: the wrong word under the pointer and what it
  // could have been. null in fields that are never checked.
  spellingAt(field, event) {
    this.spell = null;
    let editor = this.editorFor(field);
    if (!editor) {
      return null;
    }
    let word = "";
    try {
      this.spell = new lazy.InlineSpellChecker(editor);
      // the event is only good until this handler returns
      this.spell.initFromEvent(event.rangeParent, event.rangeOffset);
      if (this.spell.overMisspelling) {
        word = this.spell.mMisspelling;
      }
    } catch (e) {
      Cu.reportError(e);
    }
    return (async () => {
      let suggestions = [];
      if (word) {
        try {
          suggestions = await this.spell.mInlineSpellChecker.spellChecker.suggest(word, 5);
        } catch (e) {
          Cu.reportError(e);
        }
      }
      return { word, suggestions };
    })();
  }

  // Does this field still hold something the user put there?
  holdsEdit(field) {
    if (!field.isConnected) {
      return false;
    }
    switch (field.localName) {
      case "textarea":
        return field.value !== "";
      case "select":
        return [...field.options].some(o => o.selected !== o.defaultSelected);
      case "input":
        if (field.type === "checkbox" || field.type === "radio") {
          return field.checked !== field.defaultChecked;
        }
        // Sliders and colour pickers are player and page controls, not form text.
        return !["range", "color", "button", "submit", "reset", "image"].includes(field.type) && field.value !== "";
      default:
        return field.textContent.trim() !== "";
    }
  }

  receiveMessage({ name, data }) {
    if (name === "state") {
      let win = this.contentWindow;
      return {
        edited: [...this.touched].some(f => this.holdsEdit(f)),
        scroll: [win.scrollX, win.scrollY],
      };
    }
    if (name === "pageSize") {
      // For a screenshot of the whole page, in the page's own pixels.
      let win = this.contentWindow;
      let doc = this.document;
      let root = (doc.compatMode === "BackCompat" && doc.body) || doc.documentElement;
      return {
        x: win.scrollMinX,
        y: win.scrollMinY,
        width: (root?.clientWidth || win.innerWidth) + win.scrollMaxX - win.scrollMinX,
        height: (root?.clientHeight || win.innerHeight) + win.scrollMaxY - win.scrollMinY,
      };
    }
    if (name === "scroll") {
      this.contentWindow.scrollTo({ left: data[0], top: data[1], behavior: "instant" });
      return undefined;
    }
    if (name === "spell") {
      if (data.replace !== undefined) {
        this.spell?.replaceMisspelling(data.replace);
      } else {
        // a word was learned or a choice changed
        this.tendSpelling(this.target)
          .then(() => {
            let inline = this.editorFor(this.target)?.getInlineSpellChecker(false);
            if (inline?.spellChecker) {
              inline.spellCheckRange(null);
            }
          })
          .catch(Cu.reportError);
      }
      return undefined;
    }
    if (name === "cmd" && COMMANDS[data]) {
      this.document.execCommand(COMMANDS[data]);
    } else if (name === "cmd") {
      this.elementCommand(data);
    } else if (name === "eval") {
      return this.evalCode(data);
    } else if (name === "dom") {
      return this.domOutline(data);
    } else if (name === "styles") {
      return ChromeUtils.importESModule("resource:///modules/DevStyles.sys.mjs").DevStyles.receive(this, data);
    }
    return undefined;
  }

  // Commands for the picture, video or audio that was right-clicked.
  elementCommand(command) {
    let e = this.element;
    if (!e?.isConnected) {
      return;
    }
    if (command === "copyImage" && e.localName === "img") {
      this.docShell.docViewer.QueryInterface(Ci.nsIDocumentViewerEdit).setCommandNode(e);
      this.docShell.doCommand("cmd_copyImageContents");
    } else if (command === "play") {
      // The click happened in our menu, so tell the page's autoplay rules a person asked.
      let input = this.contentWindow.windowUtils.setHandlingUserInput(true);
      try {
        e.play()?.catch(() => {});
      } finally {
        input.destruct();
      }
    } else if (command === "pause") {
      e.pause();
    } else if (command === "mute" || command === "unmute") {
      e.muted = command === "mute";
    } else if (command === "loop" || command === "unloop") {
      e.loop = command === "loop";
    } else if (command === "pip" && e.localName === "video") {
      // What Firefox's own menu sends to the engine's player; on a video already in it, it closes it.
      let win = this.contentWindow;
      win.windowUtils.dispatchEventToChromeOnly(e, new win.CustomEvent("MozTogglePictureInPicture", { bubbles: true, detail: { reason: "ContextMenu" } }));
    }
  }

  // Developer panel console: runs code with the page's globals, outside the page's CSP.
  evalCode(code) {
    let win = this.contentWindow;
    let logs = [];
    let fmt = v => {
      if (typeof v === "string") {
        return v;
      }
      if (v === undefined || typeof v === "function" || typeof v === "symbol") {
        return String(v);
      }
      try {
        let t = JSON.stringify(v, null, 1);
        return (t ?? String(v)).slice(0, 4000);
      } catch (e) {
        return String(v);
      }
    };
    try {
      let sb = Cu.Sandbox(win, { sandboxPrototype: win, wantXrays: false });
      let con = {};
      for (let level of ["log", "info", "warn", "error"]) {
        con[level] = (...a) => logs.push({ level, text: a.map(fmt).join(" ") });
      }
      sb.console = Cu.cloneInto(con, sb, { cloneFunctions: true });
      let r = Cu.evalInSandbox(code, sb, "latest");
      return { ok: true, text: fmt(r), logs };
    } catch (e) {
      return { ok: false, text: String(e), logs };
    }
  }

  // A plain indented outline of the page's elements. With markTarget it also says which
  // line is the right-clicked element, and never cuts the way down to it. The element of
  // each line is remembered for the styles pane (DevStyles.sys.mjs).
  domOutline(markTarget) {
    let out = [];
    this.outline = [];
    let mark = -1;
    let target = markTarget ? this.target : null;
    // The outline does not look into shadow trees: mark the element that holds one.
    while (target && target.getRootNode() !== this.document) {
      target = target.getRootNode().host;
    }
    let path = new Set();
    for (let n = target; n; n = n.parentElement) {
      path.add(n);
    }
    let walk = (node, depth) => {
      if ((out.length > 800 || depth > 14) && !path.has(node)) {
        return;
      }
      if (node === target) {
        mark = out.length;
      }
      let id = node.id ? "#" + node.id : "";
      let cls = typeof node.className === "string" && node.className.trim() ? "." + node.className.trim().split(/\s+/).join(".") : "";
      let own = [...node.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(" ").replace(/\s+/g, " ").slice(0, 60);
      let line = "<" + node.localName + id + cls + ">" + (own ? " " + own : "");
      this.outline[out.length] = Cu.getWeakReference(node);
      // one line each: the lines are counted to find the element again
      out.push("  ".repeat(depth) + line.replace(/[\r\n]+/g, " "));
      for (let c of node.children) {
        walk(c, depth + 1);
      }
    };
    if (this.document.documentElement) {
      walk(this.document.documentElement, 0);
    }
    return markTarget ? { text: out.join("\n"), mark } : out.join("\n");
  }
}
