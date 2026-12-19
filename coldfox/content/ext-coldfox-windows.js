/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// A compact windows API: Cold Fox has a single browser window.

/* globals ExtensionAPI, EventManager, windowTracker */

this.windows = class extends ExtensionAPI {
  getAPI(context) {
    let { windowManager } = context.extension;
    let inert = name =>
      new EventManager({ context, module: "windows", event: name, register: () => () => {} }).api();

    return {
      windows: {
        WINDOW_ID_NONE: -1,
        WINDOW_ID_CURRENT: -2,
        onCreated: inert("onCreated"),
        onRemoved: inert("onRemoved"),
        onFocusChanged: inert("onFocusChanged"),

        get(windowId, getInfo) {
          return Promise.resolve(windowManager.get(windowId, context).convert(getInfo));
        },

        getCurrent(getInfo) {
          let w = windowTracker.getCurrentWindow(context);
          return Promise.resolve(windowManager.getWrapper(w).convert(getInfo));
        },

        getLastFocused(getInfo) {
          let w = windowTracker.getTopWindow(context);
          return Promise.resolve(windowManager.getWrapper(w).convert(getInfo));
        },

        getAll(getInfo) {
          return Promise.resolve(Array.from(windowManager.getAll(context), w => w.convert(getInfo)));
        },

        async update(windowId) {
          let w = windowTracker.getWindow(windowId, context);
          w.focus();
          return windowManager.getWrapper(w).convert();
        },
      },
    };
  }
};
