/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// getUserMedia in the page's process. The engine waits for an observer to answer;
// without one the page's promise never settles.

function respond(callID, devices) {
  if (!devices) {
    Services.obs.notifyObservers(null, "getUserMedia:response:deny", callID);
    return;
  }
  let allowed = Cc["@mozilla.org/array;1"].createInstance(Ci.nsIMutableArray);
  devices.forEach(d => allowed.appendElement(d));
  Services.obs.notifyObservers(allowed, "getUserMedia:response:allow", callID);
}

export class ColdFoxMediaRequestChild extends JSProcessActorChild {
  observe(request) {
    try {
      let win = Services.wm.getOuterWindowWithId(request.windowID);
      win.windowGlobalChild.getActor("ColdFoxPermissions").askForMedia(request, win);
    } catch (e) {
      console.error(e);
      respond(request.callID, null);
    }
  }
}

export class ColdFoxPermissionsChild extends JSWindowActorChild {
  async askForMedia(request, win) {
    let callID = request.callID;
    let chosen = null;
    try {
      let devices = [...request.devices].map(d => d.QueryInterface(Ci.nsIMediaDevice));
      // Screen and audio sharing and speaker selection have no prompt: refused.
      if (request.type === "getusermedia" && devices.every(d => d.mediaSource === "camera" || d.mediaSource === "microphone")) {
        // The engine lists the best match for the page's constraints first.
        let camera = devices.find(d => d.type === "videoinput");
        let microphone = devices.find(d => d.type === "audioinput");
        let types = [camera && "camera", microphone && "microphone"].filter(Boolean);
        if (types.length) {
          let unsafeDelegation = win.document.permDelegateHandler
            .QueryInterface(Ci.nsIPermissionDelegateHandler)
            .maybeUnsafePermissionDelegate(types);
          if (await this.sendQuery("media", { types, unsafeDelegation })) {
            chosen = [camera, microphone].filter(Boolean);
          }
        }
      }
    } catch (e) {
      // the page was closed while the person was being asked
    }
    respond(callID, chosen);
  }
}
