/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { ColdFoxPermissions } from "resource:///modules/Permissions.sys.mjs";

export class ColdFoxPermissionsParent extends JSWindowActorParent {
  receiveMessage({ name, data }) {
    if (name !== "media") {
      return false;
    }
    // The origin shown comes from the frame itself (this.manager), not from the message.
    return ColdFoxPermissions.requestMedia(this.manager, this.browsingContext.top.embedderElement, data);
  }
}
