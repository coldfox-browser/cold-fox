/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Just enough of a DOM for Cold Fox's own window scripts: a tree of elements with
// classes, attributes and listeners. No layout: a test says where things are.

export class Target {
  listeners = new Map();

  addEventListener(type, fn, options) {
    let list = this.listeners.get(type) || [];
    list.push({ fn, once: !!options?.once });
    this.listeners.set(type, list);
  }

  removeEventListener(type, fn) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter(l => l.fn !== fn));
  }

  // Calls the listeners; what async ones return is handed back to be awaited.
  emit(type, event = {}) {
    event.type = type;
    event.target ||= this;
    event.preventDefault ||= () => (event.defaultPrevented = true);
    event.stopPropagation ||= () => {};
    let results = [];
    for (let l of [...(this.listeners.get(type) || [])]) {
      if (l.once) {
        this.removeEventListener(type, l.fn);
      }
      results.push(l.fn.call(this, event));
    }
    return results;
  }
}

export class Element extends Target {
  parentNode = null;
  children = [];
  attributes = new Map();
  dataset = {};
  style = {
    setProperty(name, value) {
      this[name] = value;
    },
  };
  hidden = false;
  disabled = false;
  value = "";
  title = "";
  text = "";
  // Elements written in main.xhtml: a part asked of them that no script made is there.
  fromMarkup = false;

  constructor(tag, document) {
    super();
    this.tagName = tag;
    this.ownerDocument = document;
    let classes = () => new Set((this.attributes.get("class") || "").split(" ").filter(Boolean));
    let change = fn => {
      let set = classes();
      fn(set);
      this.attributes.set("class", [...set].join(" "));
    };
    this.classList = {
      add: (...names) => change(set => names.forEach(n => set.add(n))),
      remove: (...names) => change(set => names.forEach(n => set.delete(n))),
      contains: name => classes().has(name),
    };
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name.startsWith("data-")) {
      this.dataset[name.slice(5)] = String(value);
    }
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  toggleAttribute(name, on = !this.hasAttribute(name)) {
    if (on) {
      this.attributes.set(name, "");
    } else {
      this.attributes.delete(name);
    }
    return on;
  }

  get textContent() {
    return this.text + this.children.map(c => c.textContent).join("");
  }
  set textContent(value) {
    this.replaceChildren();
    this.text = String(value);
  }

  get firstChild() {
    return this.children[0] || null;
  }

  get isConnected() {
    let node = this;
    while (node.parentNode) {
      node = node.parentNode;
    }
    return node === this.ownerDocument.documentElement;
  }

  append(...nodes) {
    for (let n of nodes) {
      if (typeof n === "string") {
        this.text += n;
      } else {
        this.insertBefore(n, null);
      }
    }
  }
  insertBefore(node, before) {
    node.remove();
    let i = before ? this.children.indexOf(before) : -1;
    this.children.splice(i < 0 ? this.children.length : i, 0, node);
    node.parentNode = this;
    return node;
  }
  replaceChildren(...nodes) {
    this.children.forEach(c => (c.parentNode = null));
    this.children = [];
    this.text = "";
    this.append(...nodes);
  }
  remove() {
    if (this.parentNode) {
      this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
      this.parentNode = null;
    }
  }

  // "#id", ".class", "tag", or several of them with commas.
  matches(selector) {
    return selector.split(",").some(part => {
      let s = part.trim();
      if (s.startsWith("#")) {
        return this.getAttribute("id") === s.slice(1);
      }
      return s.startsWith(".") ? this.classList.contains(s.slice(1)) : this.tagName === s;
    });
  }
  closest(selector) {
    let node = this;
    while (node && !node.matches(selector)) {
      node = node.parentNode;
    }
    return node;
  }
  contains(node) {
    while (node && node !== this) {
      node = node.parentNode;
    }
    return !!node;
  }
  querySelectorAll(selector) {
    return this.children.flatMap(c => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  querySelector(selector) {
    let found = this.querySelectorAll(selector)[0] || null;
    if (!found && this.fromMarkup) {
      found = new Element(selector.startsWith(".") ? "div" : selector, this.ownerDocument);
      found.fromMarkup = true;
      if (selector.startsWith(".")) {
        found.classList.add(selector.slice(1));
      }
      this.append(found);
    }
    return found;
  }

  getBoundingClientRect() {
    return this.rect?.() || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
  click() {
    return this.emit("click", { target: this });
  }
  hidePopup() {}
  focus() {}
  blur() {}
  select() {}
  scrollIntoView() {}
}

export class Document extends Target {
  byId = new Map();
  hidden = false;
  title = "";
  activeElement = null;

  constructor() {
    super();
    this.documentElement = new Element("html", this);
  }

  createElement(tag) {
    return new Element(tag, this);
  }

  // Every id main.xhtml has exists; here each is made the first time it is asked for.
  getElementById(id) {
    let node = this.byId.get(id);
    if (!node) {
      node = new Element("div", this);
      node.fromMarkup = true;
      node.setAttribute("id", id);
      this.byId.set(id, node);
      this.documentElement.append(node);
    }
    return node;
  }

  querySelector(selector) {
    return this.documentElement.querySelectorAll(selector)[0] || null;
  }
}
