/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// The vertical tab list (Settings > Tab bar > Side): it can be folded to a narrow rail
// with one letter per tab, and dragged wider or narrower by its edge. The tabs in it are
// the same elements as ever, so clicks, menus, dragging and keys work as they do there.

// widths in pixels; dragging the edge under SNAP folds the list to the rail
const SideWidth = { RAIL: 56, SNAP: 130, MIN: 180, MAX: 420, STEP: 16 };

const clampSideWidth = w => Math.max(SideWidth.MIN, Math.min(SideWidth.MAX, Math.round(w)));

// What the settings ask for. The strip on top is never folded or resized.
function sideState() {
  return {
    side: getSetting("layout") !== "top",
    collapsed: getSetting("sidebarCollapsed"),
    width: clampSideWidth(getSetting("sidebarWidth")),
  };
}

// Shows the list as `state` says; while the edge is dragged the state is not saved yet.
function paintSidebar(state = sideState()) {
  let root = document.documentElement;
  let rail = state.side && state.collapsed;
  let changed = root.hasAttribute("data-collapsed") !== rail;
  root.toggleAttribute("data-collapsed", rail);
  root.style.setProperty("--side-w", state.width + "px");
  $("tabs").setAttribute("aria-orientation", state.side ? "vertical" : "horizontal");

  let button = $("collapse");
  button.title = rail ? "Expand tab list" : "Collapse tab list";
  button.setAttribute("aria-label", button.title);
  button.setAttribute("aria-expanded", String(!rail));
  button.textContent = rail ? "\uE76C" : "\uE76B";

  let edge = $("side-resize");
  edge.setAttribute("aria-valuemin", String(SideWidth.RAIL));
  edge.setAttribute("aria-valuemax", String(SideWidth.MAX));
  edge.setAttribute("aria-valuenow", String(rail ? SideWidth.RAIL : state.width));
  edge.setAttribute("aria-valuetext", rail ? "Collapsed" : tr("{n} pixels", { n: state.width }));

  // in the rail every tab shows a letter and needs its title as a tooltip
  if (changed) {
    for (let t of tabs) {
      paintPin(t);
    }
  }
}

// Saves what was chosen; every window hears of it (see watchSettings).
function setSidebar(collapsed, width = getSetting("sidebarWidth")) {
  width = clampSideWidth(width);
  if (width !== getSetting("sidebarWidth")) {
    setSetting("sidebarWidth", width);
  }
  if (collapsed !== getSetting("sidebarCollapsed")) {
    setSetting("sidebarCollapsed", collapsed);
  }
  paintSidebar();
}

// The edge from the keyboard: arrows change the width, Enter folds and unfolds.
function sideKey(e) {
  if (e.ctrlKey || e.altKey || e.metaKey) {
    return;
  }
  let { collapsed, width } = sideState();
  if (e.key === "ArrowLeft") {
    if (!collapsed) {
      setSidebar(width <= SideWidth.MIN, width - SideWidth.STEP);
    }
  } else if (e.key === "ArrowRight") {
    setSidebar(false, collapsed ? width : width + SideWidth.STEP);
  } else if (e.key === "Home") {
    setSidebar(false, SideWidth.MIN);
  } else if (e.key === "End") {
    setSidebar(false, SideWidth.MAX);
  } else if (e.key === "Enter" || e.key === " ") {
    setSidebar(!collapsed);
  } else {
    return;
  }
  e.preventDefault();
}

function initSidebar() {
  let edge = $("side-resize");
  let drag = null;
  const stop = () => {
    if (!drag) {
      return;
    }
    let { state } = drag;
    drag = null;
    document.documentElement.removeAttribute("data-resizing");
    setSidebar(state.collapsed, state.width);
  };
  edge.addEventListener("mousedown", e => {
    if (e.button !== 0) {
      return;
    }
    e.preventDefault(); // no text selection, and the page keeps its focus
    let state = sideState();
    // how wide the list is on screen: CSS keeps it narrower in a small window
    let from = $("sidebar").getBoundingClientRect().width || (state.collapsed ? SideWidth.RAIL : state.width);
    drag = { x: e.clientX, from, state, kept: state.width };
    document.documentElement.setAttribute("data-resizing", "");
  });
  window.addEventListener("mousemove", e => {
    if (!drag) {
      return;
    }
    // the button may have been released where we could not see it
    if (!(e.buttons & 1)) {
      stop();
      return;
    }
    if (e.clientX === drag.x && !drag.moved) {
      return;
    }
    drag.moved = true;
    let w = drag.from + e.clientX - drag.x;
    let collapsed = w < SideWidth.SNAP;
    // a folded list keeps the width it had before the drag, for when it is unfolded again
    drag.state = { side: true, collapsed, width: collapsed ? drag.kept : clampSideWidth(w) };
    paintSidebar(drag.state);
  });
  window.addEventListener("mouseup", stop);
  window.addEventListener("blur", stop);
  edge.addEventListener("keydown", sideKey);
  edge.addEventListener("dblclick", () => setSidebar(false, SettingsPrefs.sidebarWidth[1]));
  $("collapse").addEventListener("click", () => setSidebar(!getSetting("sidebarCollapsed")));
  paintSidebar();
}
