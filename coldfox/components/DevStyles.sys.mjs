/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The styles of one element, for the developer panel. Runs in the page's process, called by
// the ColdFoxContext actor. It only reads: the page is seen through Xray wrappers, so no
// getter or function the page defined is run, and the highlight is anonymous content the
// page can neither see nor style. What leaves here is plain text and numbers; the words a
// person reads around them are written by the window.

const SIDES = ["top", "right", "bottom", "left"];
const MAX_RULES = 300;
const MAX_TEXT = 500;
// Listed under "Computed" even when no rule sets them.
const ALWAYS = new Set(["display", "position", "width", "height", "color", "background-color", "font-family", "font-size", "font-weight", "line-height"]);

const clip = text => (text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "\u2026" : text);
const round = n => Math.round(n * 100) / 100;

const describeElement = element => {
  let id = element.id ? "#" + element.id : "";
  let classes = (element.getAttribute("class") || "").split(/\s+/).filter(Boolean).slice(0, 4).map(c => "." + c).join("");
  return clip(element.localName + id + classes);
};

// "a: 1; b: url(';') !important" into its declarations.
export function splitDeclarations(css) {
  let out = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  let colon = -1;
  let take = end => {
    if (colon >= 0) {
      let value = css.slice(colon + 1, end).trim();
      let important = /\s*!\s*important$/i.exec(value);
      if (important) {
        value = value.slice(0, important.index);
      }
      out.push({ name: css.slice(start, colon).trim(), value, important: !!important });
    }
    start = end + 1;
    colon = -1;
  };
  for (let i = 0; i < css.length; i++) {
    let c = css[i];
    if (c === "\\") {
      i++;
    } else if (quote) {
      if (c === quote) {
        quote = "";
      }
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "/" && css[i + 1] === "*") {
      let end = css.indexOf("*/", i + 2);
      i = end < 0 ? css.length : end + 1;
    } else if (c === "(" || c === "[" || c === "{") {
      depth++;
    } else if (c === ")" || c === "]" || c === "}") {
      depth--;
    } else if (c === ":" && colon < 0 && !depth) {
      colon = i;
    } else if (c === ";" && !depth) {
      take(i);
    }
  }
  take(css.length);
  return out;
}

// The physical property a logical one stands for: margin-inline-start and margin-left
// override each other.
export function physical(property, writingMode = "horizontal-tb", direction = "ltr") {
  if (!/(inline|block|-(start|end)-)/.test(property)) {
    return property;
  }
  let vertical = !writingMode.startsWith("horizontal");
  let blockStart = !vertical ? "top" : writingMode.endsWith("lr") ? "left" : "right";
  let inlineStart = vertical ? "top" : "left";
  if (writingMode === "sideways-lr") {
    inlineStart = "bottom";
  }
  if (direction === "rtl") {
    inlineStart = { top: "bottom", bottom: "top", left: "right" }[inlineStart];
  }
  const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" };
  const side = (axis, end) => {
    let from = axis === "block" ? blockStart : inlineStart;
    return end === "end" ? opposite[from] : from;
  };
  let size = /^(min-|max-|contain-intrinsic-)?(inline|block)-size$/.exec(property);
  if (size) {
    return (size[1] || "") + ((size[2] === "inline") !== vertical ? "width" : "height");
  }
  let corner = /^border-(start|end)-(start|end)-radius$/.exec(property);
  if (corner) {
    let two = [side("block", corner[1]), side("inline", corner[2])];
    let [a, b] = two[0] === "top" || two[0] === "bottom" ? two : two.reverse();
    return "border-" + a + "-" + b + "-radius";
  }
  let edge = /^(margin|padding|scroll-margin|scroll-padding|border|inset)-(inline|block)-(start|end)(-width|-style|-color)?$/.exec(property);
  if (edge) {
    let [, what, axis, end, rest = ""] = edge;
    return (what === "inset" ? "" : what + "-") + side(axis, end) + rest;
  }
  let overflow = /^(overflow|overscroll-behavior)-(inline|block)$/.exec(property);
  if (overflow) {
    return overflow[1] + ((overflow[2] === "inline") !== vertical ? "-x" : "-y");
  }
  return property;
}

// Where a rule sits: the selectors and at-rules around it, outermost first.
function contextOf(rule) {
  let context = [];
  for (let p = rule.parentRule; p; p = p.parentRule) {
    let kind = ChromeUtils.getClassName(p);
    if (kind === "CSSStyleRule") {
      context.unshift(clip(p.selectorText));
    } else if (kind === "CSSLayerBlockRule") {
      context.unshift(clip(("@layer " + p.name).trim()));
    } else if (kind === "CSSStartingStyleRule") {
      context.unshift("@starting-style");
    } else if (kind === "CSSScopeRule") {
      context.unshift(clip("@scope" + (p.start ? " (" + p.start + ")" : "") + (p.end ? " to (" + p.end + ")" : "")));
    } else if (typeof p.conditionText === "string") {
      context.unshift(clip("@" + kind.slice(3, -4).toLowerCase() + " " + p.conditionText));
    }
  }
  return context;
}

// The cascade layer a rule is in, as a key: "" outside every layer.
function layerOf(rule, anonymous) {
  let name = (owner, given) => {
    if (given) {
      return given;
    }
    if (!anonymous.has(owner)) {
      anonymous.set(owner, "#" + anonymous.size);
    }
    return anonymous.get(owner);
  };
  let path = [];
  for (let r = rule; r; ) {
    let parent = r.parentRule;
    if (parent) {
      if (ChromeUtils.getClassName(parent) === "CSSLayerBlockRule") {
        path.unshift(name(parent, parent.name));
      }
      r = parent;
    } else {
      r = r.parentStyleSheet?.ownerRule;
      if (r && typeof r.layerName === "string") {
        path.unshift(name(r, r.layerName));
      }
    }
  }
  return path.join(".");
}

function sourceOf(rule) {
  let sheet = rule.parentStyleSheet;
  if (!sheet) {
    return { kind: "constructed" };
  }
  if (sheet.href) {
    return { kind: "file", href: clip(sheet.href), line: InspectorUtils.getRelativeRuleLine(rule) };
  }
  if (sheet.constructed) {
    return { kind: "constructed" };
  }
  // <style> in the page: the line in the document, not in the sheet
  return { kind: "inline", line: InspectorUtils.getRuleLine(rule) };
}

const ORIGINS = { "style-attribute": "attribute", "pres-hints": "hint", "user-agent": "ua" };

const longhandsOf = name => {
  if (name.startsWith("--")) {
    return [name];
  }
  try {
    let list = InspectorUtils.getSubpropertiesForCSSProperty(name);
    return list.length ? list : [name];
  } catch (e) {
    return [name];
  }
};

// Every block of declarations that matches, lowest priority first, as the engine lists them.
function matching(element) {
  let anonymous = new Map(); // unnamed layers
  return InspectorUtils.getMatchingCSSRules(element).map((entry, index) => {
    let block = { index, origin: "author", layer: "", selector: "", context: [], source: null };
    if (entry.declarationOrigin) {
      block.origin = ORIGINS[entry.declarationOrigin] || entry.declarationOrigin;
    } else {
      let mode = entry.parentStyleSheet?.parsingMode;
      block.origin = mode === "agent" ? "ua" : mode === "user" ? "user" : "author";
      let selector = entry.selectorText;
      for (let p = entry.parentRule; !selector && p; p = p.parentRule) {
        selector = p.selectorText; // bare declarations inside a nested rule
      }
      block.selector = clip(selector || "");
      block.context = contextOf(entry);
      block.source = sourceOf(entry);
      block.layer = layerOf(entry, anonymous);
    }
    block.decls = splitDeclarations(entry.style.cssText);
    return block;
  });
}

// Does declaration a beat b? Both are { tier, group, index }; a later one in one block wins.
function beats(a, b) {
  return a.tier !== b.tier ? a.tier > b.tier : a.group !== b.group ? a.group < b.group : a.index >= b.index;
}

function rank(block, important, layers) {
  if (block.origin === "transitions") {
    return { tier: 5, group: 0, index: block.index };
  }
  if (!important) {
    return { tier: block.origin === "animations" ? 1 : 0, group: 0, index: block.index };
  }
  if (block.origin === "ua" || block.origin === "user") {
    return { tier: block.origin === "ua" ? 4 : 3, group: 0, index: block.index };
  }
  // !important turns the order of layers round: the earliest layer wins, and the style
  // attribute stays in front of all of them.
  return { tier: 2, group: block.origin === "attribute" ? -1 : layers.indexOf(block.layer), index: block.index };
}

// The element's rules and the ones it inherits from, each declaration marked as overridden
// when another one wins; and the names of the properties the page itself sets.
function cascade(element) {
  let doc = element.ownerDocument;
  let view = doc.defaultView;
  let rules = [];
  let taken = new Set(); // properties a closer element already decides
  let set = new Set();
  let cut = false;
  let inherited = new Map();
  let isInherited = name => {
    if (!inherited.has(name)) {
      inherited.set(name, InspectorUtils.isInheritedProperty(doc, name));
    }
    return inherited.get(name);
  };
  for (let node = element, depth = 0; node?.nodeType === 1 && depth < 60; node = node.flattenedTreeParentNode, depth++) {
    let blocks = matching(node);
    let style = view.getComputedStyle(node);
    let mode = style.getPropertyValue("writing-mode");
    let direction = style.getPropertyValue("direction");
    // in the order the engine sorted them; the browser's own rules, listed first, have no
    // layer and must not count as the place of the page's unlayered ones
    let layers = [...new Set(blocks.filter(b => b.origin === "author").map(b => b.layer))];
    let winners = new Map(); // property -> { rank, decl, origin }
    for (let block of blocks) {
      block.decls = block.decls.map(decl => {
        let names = longhandsOf(decl.name);
        if (depth) {
          names = names.filter(isInherited);
        }
        return { ...decl, names, keys: names.map(n => physical(n, mode, direction)) };
      }).filter(decl => decl.names.length);
      for (let decl of block.decls) {
        let mine = rank(block, decl.important, layers);
        for (let key of decl.keys) {
          let best = winners.get(key);
          if (!best || beats(mine, best.rank)) {
            winners.set(key, { rank: mine, decl, origin: block.origin });
          }
        }
      }
    }
    let from = depth ? describeElement(node) : null;
    for (let block of blocks.reverse()) {
      if (!block.decls.length) {
        continue;
      }
      if (rules.length >= MAX_RULES) {
        cut = true;
        break;
      }
      rules.push({
        from,
        depth,
        origin: block.origin,
        selector: block.selector,
        context: block.context,
        source: block.source,
        decls: block.decls.map(decl => {
          let lost = decl.names.filter((n, i) => taken.has(decl.keys[i]) || winners.get(decl.keys[i]).decl !== decl);
          let over = lost.length === decl.names.length;
          return { name: clip(decl.name), value: clip(decl.value), important: decl.important, over, partly: over ? [] : lost.slice(0, 12) };
        }),
      });
    }
    for (let [key, winner] of winners) {
      if (!taken.has(key) && winner.origin !== "ua") {
        set.add(key);
      }
      taken.add(key);
    }
  }
  return { rules, set, cut };
}

// The element's box in viewport pixels, or null when it draws none.
function boxOf(element) {
  if (!element.getClientRects().length) {
    return null;
  }
  let style = element.ownerDocument.defaultView.getComputedStyle(element);
  let px = name => parseFloat(style.getPropertyValue(name)) || 0;
  let rect = element.getBoundingClientRect();
  let margin = SIDES.map(s => px("margin-" + s));
  let border = SIDES.map(s => px("border-" + s + "-width"));
  let padding = SIDES.map(s => px("padding-" + s));
  // offsetWidth is the size before transforms; SVG elements have none
  let width = element.offsetWidth ?? rect.width;
  let height = element.offsetHeight ?? rect.height;
  return {
    x: rect.x, y: rect.y, width: rect.width, height: rect.height,
    margin: margin.map(round), border: border.map(round), padding: padding.map(round),
    content: [width - border[1] - border[3] - padding[1] - padding[3], height - border[0] - border[2] - padding[0] - padding[2]].map(n => round(Math.max(0, n))),
    position: style.getPropertyValue("position"),
    sizing: style.getPropertyValue("box-sizing"),
  };
}

function describe(element) {
  let { rules, set, cut } = cascade(element);
  let style = element.ownerDocument.defaultView.getComputedStyle(element);
  let computed = [];
  for (let i = 0; i < style.length && computed.length < 1500; i++) {
    let name = style.item(i);
    computed.push([clip(name), clip(style.getPropertyValue(name)), set.has(name) || ALWAYS.has(name)]);
  }
  computed.sort((a, b) => a[0].startsWith("-") - b[0].startsWith("-") || (a[0] < b[0] ? -1 : 1));
  return { label: describeElement(element), rules, cut, computed, box: boxOf(element) };
}

// ---------- the highlight ----------
// margin, border, padding, content
const COLOURS = ["rgba(246,178,107,.6)", "rgba(255,217,102,.75)", "rgba(147,196,125,.65)", "rgba(111,168,220,.6)"];
const BASE = "position:fixed;display:block;box-sizing:border-box;margin:0;padding:0;border:0 solid;pointer-events:none;visibility:visible;opacity:1;";
const LABEL = BASE + "padding:2px 6px;max-width:96vw;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;background:#0b1b33;color:#fff;font:12px/16px Consolas,monospace;letter-spacing:normal;text-transform:none;text-indent:0;text-shadow:none;direction:ltr;";

function place(node, left, top, width, height, edges) {
  for (let [name, value] of [["left", left], ["top", top], ["width", Math.max(0, width)], ["height", Math.max(0, height)]]) {
    node.style.setProperty(name, value + "px");
  }
  if (edges) {
    node.style.setProperty("border-width", edges.map(n => Math.max(0, n) + "px").join(" "));
  }
}

function draw(mark) {
  let element = mark.element.get();
  let box = element?.isConnected ? boxOf(element) : null;
  for (let node of [...mark.layers, mark.label]) {
    node.style.setProperty("display", box ? "block" : "none");
  }
  if (!box) {
    return;
  }
  let m = box.margin.map(n => Math.max(0, n));
  let { border: b, padding: p, x, y, width: w, height: h } = box;
  let inner = [x + b[3], y + b[0], w - b[1] - b[3], h - b[0] - b[2]];
  place(mark.layers[0], x - m[3], y - m[0], w + m[1] + m[3], h + m[0] + m[2], m);
  place(mark.layers[1], x, y, w, h, b);
  place(mark.layers[2], ...inner, p);
  place(mark.layers[3], inner[0] + p[3], inner[1] + p[0], inner[2] - p[1] - p[3], inner[3] - p[0] - p[2]);
  let view = element.ownerDocument.defaultView;
  mark.label.textContent = describeElement(element) + "  " + round(w) + " \u00d7 " + round(h);
  let above = y - m[0] - 22;
  let top = above >= 0 ? above : Math.min(Math.max(0, y + h + m[2] + 2), view.innerHeight - 20);
  mark.label.style.setProperty("left", Math.max(0, Math.min(x, view.innerWidth - 220)) + "px");
  mark.label.style.setProperty("top", top + "px");
}

function unmark(actor) {
  let mark = actor.mark;
  if (!mark) {
    return;
  }
  actor.mark = null;
  try {
    for (let type of ["scroll", "resize"]) {
      mark.view.removeEventListener(type, mark.redraw, mark.options);
    }
    mark.view.removeEventListener("pagehide", mark.gone, mark.options);
    mark.document.removeAnonymousContent(mark.content);
  } catch (e) {
    // the page went away, and the highlight with it
  }
}

function markElement(actor, element) {
  let doc = element.ownerDocument;
  if (!actor.mark) {
    let view = doc.defaultView;
    let content = doc.insertAnonymousContent();
    let add = css => {
      let node = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
      node.style.cssText = css;
      content.root.appendChild(node);
      return node;
    };
    let mark = {
      document: doc,
      view,
      content,
      // drawn as rings, so that the colours do not mix
      layers: COLOURS.map((colour, i) => add(BASE + (i < 3 ? "border-color:" + colour : "background:" + colour))),
      label: add(LABEL),
      options: { capture: true, passive: true, mozSystemGroup: true },
    };
    mark.redraw = () => draw(mark);
    mark.gone = event => {
      if (event.target === doc) {
        unmark(actor);
      }
    };
    for (let type of ["scroll", "resize"]) {
      view.addEventListener(type, mark.redraw, mark.options);
    }
    view.addEventListener("pagehide", mark.gone, mark.options);
    actor.mark = mark;
  }
  actor.mark.element = Cu.getWeakReference(element);
  draw(actor.mark);
}

export const DevStyles = {
  // line is a line of the outline ContextChild built last (actor.outline).
  receive(actor, { op, line }) {
    if (op === "unmark" || op === "clear") {
      unmark(actor);
      if (op === "clear") {
        actor.outline = null;
      }
      return null;
    }
    let element = actor.outline?.[line]?.get();
    if (!element?.isConnected) {
      unmark(actor);
      return { gone: true };
    }
    markElement(actor, element);
    return op === "pick" ? describe(element) : null;
  },
};
