/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

/* globals extensions */

extensions.registerModules({
  // Firefox's own child half of menus: ids and the onclick property.
  menusInternal: {
    url: "chrome://coldfox/content/ext-coldfox-child-menus.js",
    scopes: ["addon_child"],
    paths: [["contextMenus"], ["menus"]],
  },
  tabs: {
    url: "chrome://coldfox/content/ext-coldfox-child-tabs.js",
    scopes: ["addon_child"],
    paths: [["tabs"]],
  },
});
