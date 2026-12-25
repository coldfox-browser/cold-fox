/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Password manager. The engine finds login forms, fills them and tells us when a
// form was submitted. This file replaces the Firefox doorhanger with our own bar.

const { PrivateBrowsingUtils } = ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs");
const { registerPasswordPrompter } = ChromeUtils.importESModule("resource:///modules/PasswordPrompter.sys.mjs");

const ColdFoxPasswords = {
  bar: null,

  init() {
    this.bar = document.getElementById("pwbar");
    window.coldfoxPasswords = this;
    registerPasswordPrompter();
    this.bar.querySelector(".pw-no").addEventListener("click", () => this.hide());
  },

  hide() {
    globalThis.ColdFoxA11y?.closing(this.bar);
    this.bar.hidden = true;
    this.pending = null;
    this.clearAccounts();
  },

  clearAccounts() {
    this.choice = null;
    this.bar.querySelectorAll(".pw-account").forEach(b => b.remove());
  },

  // Shows the bar. oldLogin set = update an existing login.
  ask(browser, login, oldLogin, dismissed) {
    if (dismissed || PrivateBrowsingUtils?.isBrowserPrivate?.(browser) || !login.password) {
      return { dismiss() {} };
    }
    let host = login.origin.replace(/^https?:\/\//, "");
    let update = !!oldLogin;
    let who = { user: login.username, site: host };
    this.bar.querySelector(".pw-text").textContent = update
      ? tr(login.username ? "Update the saved password for {user} on {site}?" : "Update the saved password for this account on {site}?", who)
      : tr(login.username ? "Save the password for {user} on {site}?" : "Save the password for this account on {site}?", who);
    let yes = this.bar.querySelector(".pw-yes");
    let never = this.bar.querySelector(".pw-never");
    yes.textContent = update ? "Update" : "Save";
    yes.hidden = false;
    never.hidden = update;
    const apply = async target => {
      try {
        if (update) {
          let n = login.clone();
          // A form without a username field must not erase the saved one.
          n.username ||= target.username;
          n.usernameField ||= target.usernameField;
          await Services.logins.modifyLoginAsync(target, n);
        } else {
          await Services.logins.addLoginAsync(login);
        }
        showToast(update ? "Password updated." : "Password saved.");
        sfx?.("bookmark");
      } catch (e) {
        console.error(e);
        showToast("Could not save the password.");
      }
      this.hide();
    };
    yes.onclick = () => apply(oldLogin);
    this.clearAccounts();
    // Without a username in the form the engine cannot always tell which account
    // changed its password, and oldLogin is then only a guess.
    if (update && !login.username) {
      yes.hidden = true;
      this.pickAccount(login, host, apply).catch(e => {
        console.error(e);
        this.hide();
      });
    }
    never.onclick = () => {
      Services.logins.setLoginSavingEnabled(login.origin, false);
      showToast(tr("Cold Fox will not ask again for {site}.", { site: host }));
      this.hide();
    };
    this.pending = browser;
    this.bar.hidden = false;
    globalThis.ColdFoxA11y?.announce(tr("{question} Press F6 to answer.", { question: this.bar.querySelector(".pw-text").textContent }));
    return { dismiss: () => this.hide() };
  },

  // Offers "Update" for the only saved account, or one button per account.
  async pickAccount(login, host, apply) {
    let choice = (this.choice = {});
    const { LoginManagerParent } = ChromeUtils.importESModule("resource://gre/modules/LoginManagerParent.sys.mjs");
    let accounts = await LoginManagerParent.searchAndDedupeLogins(login.origin, { formActionOrigin: login.formActionOrigin });
    if (this.choice !== choice) {
      return; // the bar was closed or shows another question by now
    }
    let yes = this.bar.querySelector(".pw-yes");
    if (accounts.length == 1) {
      yes.onclick = () => apply(accounts[0]);
      yes.hidden = false;
      return;
    }
    if (!accounts.length) {
      this.hide();
      return;
    }
    this.bar.querySelector(".pw-text").textContent = tr("Which account on {site} should get the new password?", { site: host });
    for (let account of accounts) {
      let button = el("button", { type: "button", class: "pw-account", text: account.username || tr("(no username)") });
      button.onclick = () => apply(account);
      this.bar.querySelector(".pw-never").before(button);
    }
  },

  list() {
    return Services.logins.getAllLogins();
  },
};

// ---------- Settings > Passwords ----------
// The saved passwords: search, show, copy, change, remove, and CSV export and import.
// Showing, copying, changing and exporting ask for the Windows sign-in first, with the
// engine's own prompt; as in Firefox it then holds for five minutes, except for export.
// Nothing here may write a password or a username to the console.

const SIGN_IN_HOLDS_MS = 5 * 60 * 1000;

const EXPORT_WARNING = "The file will hold every saved password as readable text. Anyone, and any program, that can open it can sign in as you. Keep it only as long as you need it, then delete it.";

const IMPORT_ERRORS = {
  FILE_FORMAT_ERROR: "That file is not a password list. It needs the columns url, username and password.",
  CONFLICTING_VALUES_ERROR: "That file names the same column twice, so nothing was imported.",
  FILE_PERMISSIONS_ERROR: "That file could not be read.",
};

var ColdFoxPasswordPage = {
  unlockedUntil: 0,

  async verify(reason, again = false) {
    if (!again && Date.now() < this.unlockedUntil) {
      return true;
    }
    const { OSKeyStore } = ChromeUtils.importESModule("resource://gre/modules/OSKeyStore.sys.mjs");
    // false: only ask, do not put a key into the Windows credential store.
    let { authenticated } = await OSKeyStore.ensureLoggedIn(tr(reason), "Cold Fox", window, false);
    if (authenticated) {
      this.unlockedUntil = Date.now() + SIGN_IN_HOLDS_MS;
    }
    return authenticated;
  },

  // Resolves to the chosen path, or null when the person cancels.
  pickFile(save, title) {
    let picker = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
    picker.init(window.browsingContext, tr(title), save ? Ci.nsIFilePicker.modeSave : Ci.nsIFilePicker.modeOpen);
    picker.appendFilter(tr("CSV files (*.csv)"), "*.csv");
    if (save) {
      picker.defaultString = "passwords.csv";
      picker.defaultExtension = "csv";
    }
    return new Promise(done => picker.open(r => done(r === Ci.nsIFilePicker.returnCancel ? null : picker.file.path)));
  },

  // Excluded from the clipboard history and cloud clipboard of Windows.
  copy(text) {
    Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper)
      .copyString(text, null, Ci.nsIClipboardHelper.Sensitive);
  },

  // One list for the Settings page: { node, refresh }.
  build() {
    let logins = [];
    let shown = new Set(); // guids of the passwords on screen
    let edit = null; // the row being changed: { guid, username, password, error }
    let removing = null; // guid of the row asked "really?"

    const idOf = l => l.QueryInterface(Ci.nsILoginMetaInfo).guid;
    const hostOf = l => l.origin.replace(/^https?:\/\//, "");
    const button = (text, onClick, attrs = {}) => {
      let b = el("button", { type: "button", class: "pbtn", text, ...attrs });
      b.addEventListener("click", () => run(onClick));
      return b;
    };
    // The error itself is not logged: it could carry what was being saved.
    const run = async fn => {
      try {
        await fn();
      } catch (e) {
        console.error("Saved passwords: " + (e?.name || "error"));
        note.textContent = "That did not work.";
      }
    };

    let search = el("input", { type: "search", class: "pinput pwsearch", placeholder: "Search by site or username", "aria-label": "Search saved passwords", spellcheck: "false" });
    let list = el("div", { class: "pwlist" });
    let note = el("span", { class: "pwnote", role: "status" });

    const draw = () => {
      let query = search.value.trim().toLowerCase();
      let found = logins.filter(l => (hostOf(l) + "\n" + l.username).toLowerCase().includes(query));
      let restore = ColdFoxA11y.keepFocus(list);
      list.replaceChildren(...found.map(row));
      if (!found.length) {
        list.append(el("span", { class: "pwnote", text: logins.length ? "No saved password matches." : "No saved passwords yet." }));
      }
      search.hidden = !logins.length;
      exporting.disabled = !logins.length;
      restore();
    };

    const reload = async () => {
      let all = await Services.logins.getAllLogins();
      logins = all.sort((a, b) => hostOf(a).localeCompare(hostOf(b)) || a.username.localeCompare(b.username));
      draw();
    };

    const row = l => {
      let guid = idOf(l);
      if (edit?.guid === guid) {
        return editRow(l);
      }
      let account = tr("{user} on {site}", { user: l.username || tr("no username"), site: hostOf(l) });
      let action = (key, text, label, fn) => button(text, () => {
        if (key !== "remove") {
          removing = null;
        }
        note.textContent = "";
        return fn();
      }, { class: "pbtn pwbtn", "data-key": guid + ":" + key, "aria-label": label });
      let visible = shown.has(guid);
      let asked = removing === guid;
      return el("div", { class: "pwrow" },
        el("div", { class: "pwwho" },
          el("b", { text: hostOf(l) }),
          el("span", { text: l.username || tr("(no username)") }),
          ...(visible ? [el("code", { class: "pwsecret", text: l.password })] : [])),
        el("div", { class: "pwact" },
          action("show", visible ? "Hide" : "Show", tr(visible ? "Hide the password for {account}" : "Show the password for {account}", { account }), async () => {
            if (!shown.delete(guid)) {
              if (!await this.verify("To show a saved password, Cold Fox needs your Windows sign-in.")) {
                return;
              }
              shown.add(guid);
            }
            draw();
          }),
          action("copy", "Copy", tr("Copy the password for {account}", { account }), async () => {
            if (await this.verify("To copy a saved password, Cold Fox needs your Windows sign-in.")) {
              this.copy(l.password);
              note.textContent = "Password copied.";
            }
          }),
          action("edit", "Edit", tr("Change the password for {account}", { account }), async () => {
            if (await this.verify("To change a saved password, Cold Fox needs your Windows sign-in.")) {
              edit = { guid, username: l.username, password: l.password, error: "" };
              draw();
              list.querySelector(".pwname")?.focus();
            }
          }),
          action("remove", asked ? "Really remove?" : "Remove", tr(asked ? "Confirm removing the password for {account}" : "Remove the password for {account}", { account }), async () => {
            if (!asked) {
              removing = guid;
              draw();
              return;
            }
            removing = null;
            shown.delete(guid);
            await Services.logins.removeLoginAsync(l);
            note.textContent = "Password removed.";
            await reload();
          })));
    };

    const editRow = l => {
      let field = (key, label, cls) => {
        let input = el("input", { type: "text", class: "pinput " + cls, "aria-label": label, spellcheck: "false", autocomplete: "off", "data-key": edit.guid + ":" + key });
        input.value = edit[key];
        input.addEventListener("input", () => (edit[key] = input.value));
        input.addEventListener("keydown", e => {
          if ((e.key === "Enter" && !e.isComposing) || e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            run(e.key === "Enter" ? save : cancel);
          }
        });
        return input;
      };
      const cancel = () => {
        edit = null;
        draw();
      };
      const save = async () => {
        if (!edit.password) {
          edit.error = "The password cannot be empty.";
          draw();
          return;
        }
        let changed = l.clone();
        changed.username = edit.username;
        changed.password = edit.password;
        try {
          await Services.logins.modifyLoginAsync(l, changed);
        } catch (e) {
          edit.error = /already exists/.test(e.message) ? "Another password for this site has that username." : "Could not save the change.";
          draw();
          return;
        }
        edit = null;
        note.textContent = "Password updated.";
        await reload();
      };
      return el("div", { class: "pwrow pwedit" },
        el("b", { text: hostOf(l) }),
        el("div", { class: "pwfields" },
          field("username", tr("Username for {site}", { site: hostOf(l) }), "pwname"),
          field("password", tr("Password for {site}", { site: hostOf(l) }), "pwpass"),
          button("Save", save, { class: "pbtn primary pwbtn pwsave", "data-key": edit.guid + ":save" }),
          button("Cancel", cancel, { class: "pbtn pwbtn pwcancel", "data-key": edit.guid + ":cancel" })),
        ...(edit.error ? [el("span", { class: "pwerror", role: "alert", text: edit.error })] : []));
    };

    // Export: the warning first, then the Windows sign-in, then where to save.
    let warning;
    let exporting = button("Export to CSV...", () => {
      note.textContent = "";
      warning.hidden = false;
      warning.querySelector(".pwexportgo").focus();
    }, { class: "pbtn pwexport" });
    warning = el("div", { class: "pwwarn", role: "group", "aria-label": "Export passwords" },
      el("p", { text: EXPORT_WARNING }),
      el("div", { class: "prow-inline" },
        button("Save the file...", async () => {
          if (!await this.verify("To export your passwords, Cold Fox needs your Windows sign-in.", true)) {
            return;
          }
          let path = await this.pickFile(true, "Export passwords");
          if (!path) {
            return;
          }
          warning.hidden = true;
          const { LoginExport } = ChromeUtils.importESModule("resource://gre/modules/LoginExport.sys.mjs");
          try {
            await LoginExport.exportAsCSV(path);
          } catch (e) {
            note.textContent = "Could not write that file.";
            return;
          }
          note.textContent = "Passwords exported. Delete the file when you no longer need it.";
        }, { class: "pbtn primary pwexportgo" }),
        button("Cancel", () => (warning.hidden = true), { class: "pbtn pwexportno" })));
    warning.hidden = true;

    // Import: the engine reads the CSV files of Chrome, Edge and Firefox.
    let importing = button("Import from CSV...", async () => {
      warning.hidden = true;
      let path = await this.pickFile(false, "Import passwords");
      if (!path) {
        return;
      }
      note.textContent = "Importing...";
      importing.disabled = true;
      const { LoginCSVImport } = ChromeUtils.importESModule("resource://gre/modules/LoginCSVImport.sys.mjs");
      try {
        let report = await LoginCSVImport.importFromCSV(path);
        let count = result => report.filter(r => r.result === result).length;
        let added = count("added"), updated = count("modified"), same = count("no_change");
        note.textContent = tr("Imported: {added} added, {updated} updated, {same} kept as they were, {skipped} skipped. The file still holds the passwords as readable text.",
          { added, updated, same, skipped: report.length - added - updated - same });
      } catch (e) {
        note.textContent = IMPORT_ERRORS[e.errorType] || "Could not import that file.";
      } finally {
        LoginCSVImport.lastImportReport = null; // the engine keeps the passwords it read there
        importing.disabled = false;
      }
      await reload();
    }, { class: "pbtn pwimport" });

    search.addEventListener("input", () => {
      removing = null;
      draw();
    });

    let node = el("div", { class: "pwbox" }, search, list,
      el("div", { class: "pwtools" }, importing, exporting), warning, note);
    return {
      node,
      // Also when the person comes back to Settings: what was on screen is hidden again.
      refresh() {
        shown.clear();
        removing = null;
        // An open edit holds its password in a field: it stays only while the sign-in holds.
        if (Date.now() >= ColdFoxPasswordPage.unlockedUntil) {
          edit = null;
        }
        return reload();
      },
    };
  },
};
