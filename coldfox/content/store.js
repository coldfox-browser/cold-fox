/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Bookmarks and history live in a module shared by every window (components/Store.sys.mjs).
const { ColdFoxStore } = ChromeUtils.importESModule("resource:///modules/Store.sys.mjs");
// The other files in the profile go through this, so none is written over unread.
const { SafeFile } = ChromeUtils.importESModule("resource:///modules/SafeFile.sys.mjs");
