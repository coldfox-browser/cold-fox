/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs inside the page: passes the engine's full screen events to the window and
// finishes the change once the window is ready (see fullscreen.js).

export class ColdFoxFullscreenChild extends JSWindowActorChild {
  handleEvent(event) {
    switch (event.type) {
      case "MozDOMFullscreen:Request":
        this.sendAsyncMessage("request");
        break;
      case "MozDOMFullscreen:Exit":
        this.sendAsyncMessage("exit");
        break;
      case "MozDOMFullscreen:Entered":
      case "MozDOMFullscreen:Exited":
        if (this.around) {
          // This page only holds the frame that asked: pass the turn on.
          this.around = false;
          if (event.type === "MozDOMFullscreen:Entered") {
            this.sendAsyncMessage("entered");
          }
        } else if (!this.document?.fullscreenElement) {
          this.sendAsyncMessage("exit");
        }
        break;
      case "MozAfterPaint":
        this.sendAsyncMessage("painted");
        break;
    }
  }

  receiveMessage({ name, data }) {
    let utils = this.contentWindow?.windowUtils;
    if (name === "enter" && data.frame) {
      let frame = data.frame.embedderElement;
      if (utils && frame) {
        this.around = true;
        utils.remoteFrameFullscreenChanged(frame);
      } else {
        this.sendAsyncMessage("exit");
      }
    } else if (name === "enter") {
      if (utils && (utils.handleFullscreenRequests() || this.document.fullscreenElement)) {
        this.afterPaint();
      } else {
        this.sendAsyncMessage("exit");
      }
    } else if (name === "leave" && utils && this.document.fullscreenElement) {
      utils.exitFullscreen();
      this.afterPaint();
    }
  }

  // The window's fade waits until the page has drawn itself at the new size.
  afterPaint() {
    this.contentWindow.windowRoot.addEventListener("MozAfterPaint", this, { once: true });
  }
}
