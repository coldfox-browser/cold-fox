/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// The commands API. The engine reads the manifest and remembers changes; instead of
// Firefox's XUL keys, the Cold Fox window matches the key presses (see extmenus.js),
// after its own shortcuts, so an extension can never take one of those over.

/* globals ExtensionAPIPersistent, EventManager, tabTracker */

var { ExtBridge } = ChromeUtils.importESModule("resource:///modules/ExtBridge.sys.mjs");
var { ExtensionShortcuts } = ChromeUtils.importESModule("resource://gre/modules/ExtensionShortcuts.sys.mjs");

class CFShortcuts extends ExtensionShortcuts {
  // Called at the start and after every commands.update() or reset().
  registerKeys(commands) {
    if (!this.extension.hasShutdown) {
      ExtBridge.commands.set(this.extension.id, {
        commands,
        manifestVersion: this.extension.manifestVersion,
        run: this.onCommand,
      });
    }
  }

  async register() {
    this.registerKeys(await this.commands);
  }

  unregister() {
    ExtBridge.commands.delete(this.extension.id);
  }

  async openShortcutSettings() {
    ExtBridge.host?.openExtensionSettings?.();
  }
}

this.commands = class extends ExtensionAPIPersistent {
  PERSISTENT_EVENTS = {
    onCommand({ fire }) {
      let { extension } = this;
      let listener = (eventName, name) => {
        let nativeTab = tabTracker.activeTab;
        if (nativeTab) {
          extension.tabManager.addActiveTabPermission(nativeTab);
        }
        fire.async(name, nativeTab && extension.tabManager.convert(nativeTab));
      };
      this.on("command", listener);
      return {
        unregister: () => this.off("command", listener),
        convert(_fire) {
          fire = _fire;
        },
      };
    },
    onChanged({ fire }) {
      let listener = (eventName, changeInfo) => fire.async(changeInfo);
      this.on("shortcutChanged", listener);
      return {
        unregister: () => this.off("shortcutChanged", listener),
        convert(_fire) {
          fire = _fire;
        },
      };
    },
  };

  static onUninstall(extensionId) {
    return ExtensionShortcuts.removeCommandsFromStorage(extensionId);
  }

  async onManifestEntry() {
    let shortcuts = new CFShortcuts({
      extension: this.extension,
      onCommand: name => this.emit("command", name),
      onShortcutChanged: changeInfo => this.emit("shortcutChanged", changeInfo),
    });
    this.extension.shortcuts = shortcuts;
    shortcuts.loadCommands();
    await shortcuts.register();
  }

  onShutdown() {
    this.extension.shortcuts?.unregister();
  }

  getAPI(context) {
    return {
      commands: {
        getAll: () => this.extension.shortcuts.allCommands(),
        update: details => this.extension.shortcuts.updateCommand(details),
        reset: name => this.extension.shortcuts.resetCommand(name),
        openShortcutSettings: () => this.extension.shortcuts.openShortcutSettings(),
        onCommand: new EventManager({ context, module: "commands", event: "onCommand", inputHandling: true, extensionApi: this }).api(),
        onChanged: new EventManager({ context, module: "commands", event: "onChanged", extensionApi: this }).api(),
      },
    };
  }
};
