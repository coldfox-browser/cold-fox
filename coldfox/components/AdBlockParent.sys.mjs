/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { AdBlock } from "resource:///modules/AdBlock.sys.mjs";

export class ColdFoxAdBlockParent extends JSWindowActorParent {
  async receiveMessage({ name, data }) {
    if (name === "css") {
      return AdBlock.enabled ? AdBlock.cssForHost(data) : "";
    }
    return null;
  }

  // Used by the self test: reads the computed display of an element in the page.
  probe(selector) {
    return this.sendQuery("probe", selector);
  }
}
