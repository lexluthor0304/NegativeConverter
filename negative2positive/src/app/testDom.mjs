// A small document for tests: elements, classes, attributes, events that bubble, focus, and the
// selectors the app's modules use. It has no layout: a test that needs a box sets `el.box`.
//
//   const dom = createDom();            // { document, window, make(tag, attributes, ...children) }
//   const restore = dom.install();      // puts document and window on globalThis; call restore()

const camel = name => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
const kebab = name => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
// Attributes that are properties too: written on either side, read from both.
const FLAGS = ['hidden', 'disabled', 'open', 'inert', 'draggable'];
const TEXTS = ['id', 'title', 'type', 'name', 'src', 'href', 'alt', 'htmlFor'];

/** One compound selector, such as button.a[data-x="1"]:not([hidden]), as a test of an element. */
function compound(text) {
  const tests = [];
  let rest = text;
  while (rest) {
    let match;
    if ((match = /^\*/.exec(rest))) { /* any element */ }
    else if ((match = /^[a-zA-Z][\w-]*/.exec(rest))) { const tag = match[0].toUpperCase(); tests.push(el => el.tagName === tag); }
    else if ((match = /^\.([\w-]+)/.exec(rest))) { const name = match[1]; tests.push(el => el.classList.contains(name)); }
    else if ((match = /^#([\w-]+)/.exec(rest))) { const id = match[1]; tests.push(el => el.id === id); }
    else if ((match = /^\[([\w-]+)(?:([~^$*]?=)"?([^"\]]*)"?)?\]/.exec(rest))) {
      const [, name, how, value] = match;
      tests.push(el => {
        const held = el.getAttribute(name);
        if (held === null) return false;
        if (!how) return true;
        return how === '=' ? held === value : how === '^=' ? held.startsWith(value) : how === '$=' ? held.endsWith(value)
          : how === '~=' ? held.split(/\s+/).includes(value) : held.includes(value);
      });
    } else if ((match = /^:(not|is)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/.exec(rest))) {
      const [, kind, inner] = match;
      tests.push(kind === 'is' ? el => matches(el, inner) : el => !matches(el, inner));
    } else if ((match = /^:(checked|disabled|first-child|last-child|focus-visible|focus)/.exec(rest))) {
      const kind = match[1];
      // The focus shows unless the pointer put it there: a test says so with document.byPointer.
      const focused = el => el.ownerDocument.activeElement === el && !(kind === 'focus-visible' && el.ownerDocument.byPointer);
      tests.push(el => (kind === 'checked' ? el.checked : kind === 'disabled' ? el.disabled : kind.startsWith('focus') ? focused(el)
        : el.parentElement?.children.at(kind === 'first-child' ? 0 : -1) === el));
    } else throw new Error(`testDom: selector not supported: ${text}`);
    rest = rest.slice(match[0].length);
  }
  return el => tests.every(test => test(el));
}

function splitOutside(text, separator) {
  const parts = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    if ('(['.includes(text[i])) depth++;
    else if (')]'.includes(text[i])) depth--;
    else if (!depth && separator.test(text[i])) { parts.push(text.slice(from, i)); from = i + 1; }
  }
  parts.push(text.slice(from));
  return parts.map(part => part.trim()).filter(Boolean);
}

function matches(el, selector) {
  return splitOutside(selector, /,/).some(one => {
    const steps = splitOutside(one.replace(/\s*>\s*/g, ' > '), /\s/);
    const from = (node, i) => {
      if (!compound(steps[i])(node)) return false;
      if (i === 0) return true;
      if (steps[i - 1] === '>') return Boolean(node.parentElement) && from(node.parentElement, i - 2);
      for (let up = node.parentElement; up; up = up.parentElement) if (from(up, i - 1)) return true;
      return false;
    };
    return from(el, steps.length - 1);
  });
}

class Events {
  #listeners = new Map();
  addEventListener(type, listener, options) {
    if (!listener) return;
    const list = this.#listeners.get(type) || [];
    if (list.some(entry => entry.listener === listener)) return;
    const entry = { listener, once: Boolean(options?.once), capture: options === true || Boolean(options?.capture) };
    list.push(entry);
    this.#listeners.set(type, list);
    options?.signal?.addEventListener('abort', () => this.removeEventListener(type, listener));
  }
  removeEventListener(type, listener) {
    this.#listeners.set(type, (this.#listeners.get(type) || []).filter(entry => entry.listener !== listener));
  }
  hears(type) { return (this.#listeners.get(type) || []).length; }
  run(event, capture) {
    for (const entry of [...(this.#listeners.get(event.type) || [])]) {
      if (entry.capture !== capture) continue;
      if (entry.once) this.removeEventListener(event.type, entry.listener);
      event.currentTarget = this;
      (entry.listener.handleEvent || entry.listener).call(this, event);
      if (event.stopped === 'at once') return;
    }
  }
}

/** Sends an event as a browser does: down the path, then up it unless it does not bubble. */
function send(target, event) {
  const path = [target];
  for (let up = target.parentElement ?? null; up; up = up.parentElement) path.push(up);
  const { ownerDocument } = target;
  if (ownerDocument && ownerDocument !== target) path.push(ownerDocument, ownerDocument.defaultView);
  Object.defineProperty(event, 'target', { value: target, configurable: true });
  event.composedPath = () => path;
  for (const node of [...path].reverse()) { if (event.stopped) break; node.run(event, true); }
  for (const node of path) {
    if (event.stopped || (node !== target && event.bubbles === false)) break;
    node.run(event, false);
  }
  return !event.defaultPrevented;
}

export function makeEvent(type, fields = {}) {
  return {
    type, bubbles: true, defaultPrevented: false, stopped: false, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped ||= 'here'; },
    stopImmediatePropagation() { this.stopped = 'at once'; },
    ...fields,
  };
}

export function createDom() {
  const document = new Events();
  const window = new Events();
  // What a test counts: elements made, `src` writes, focus moves.
  const counts = { made: 0, src: [], focused: [] };

  class Element extends Events {
    constructor(tag) {
      super();
      counts.made++;
      this.tagName = tag.toUpperCase();
      this.nodeType = 1;
      this.ownerDocument = document;
      this.children = [];
      this.parentElement = null;
      this.attributes = new Map();
      this.text = '';
      this.value = '';
      this.checked = false;
      this.tabIndex = tag === 'button' || tag === 'input' ? 0 : -1;
      this.scrollTop = this.scrollLeft = this.clientTop = this.clientLeft = 0;
      this.box = { left: 0, top: 0, width: 0, height: 0 };
      const held = this.attributes;
      this.dataset = new Proxy({}, {
        get: (_, name) => (typeof name === 'string' ? held.get(`data-${kebab(name)}`) : undefined),
        set: (_, name, value) => { held.set(`data-${kebab(name)}`, String(value)); return true; },
        has: (_, name) => held.has(`data-${kebab(name)}`),
        deleteProperty: (_, name) => { held.delete(`data-${kebab(name)}`); return true; },
        ownKeys: () => [...held.keys()].filter(name => name.startsWith('data-')).map(name => camel(name.slice(5))),
        getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
      });
      const style = {};
      this.style = new Proxy(style, {
        get: (_, name) => ({
          setProperty: (key, value) => { style[key] = String(value); },
          getPropertyValue: key => style[key] ?? '',
          removeProperty: key => { delete style[key]; },
        })[name] ?? style[name] ?? '',
        set: (_, name, value) => { style[name] = String(value); return true; },
      });
      const names = () => (held.get('class') || '').split(/\s+/).filter(Boolean);
      const write = list => held.set('class', list.join(' '));
      this.classList = {
        contains: name => names().includes(name),
        add: (...added) => write([...new Set([...names(), ...added])]),
        remove: (...removed) => write(names().filter(name => !removed.includes(name))),
        toggle: (name, on = !names().includes(name)) => { this.classList[on ? 'add' : 'remove'](name); return Boolean(on); },
        [Symbol.iterator]: () => names()[Symbol.iterator](),
      };
    }
    get className() { return this.attributes.get('class') || ''; }
    set className(value) { this.attributes.set('class', String(value)); }
    get isConnected() { let up = this; while (up.parentElement) up = up.parentElement; return up === document.documentElement; }
    get childNodes() { return this.children; }
    get parentNode() { return this.parentElement; }
    get firstElementChild() { return this.children[0] || null; }
    get firstChild() { return this.firstElementChild; }
    get lastElementChild() { return this.children.at(-1) || null; }
    get childElementCount() { return this.children.length; }
    get nextElementSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this) + 1] || null; }
    get previousElementSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this) - 1] || null; }
    get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
    set textContent(value) { this.replaceChildren(); this.text = value === null ? '' : String(value); }
    get innerText() { return this.textContent; }
    get offsetWidth() { return this.box.width; }
    get offsetHeight() { return this.box.height; }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    hasAttribute(name) { return this.attributes.has(name); }
    removeAttribute(name) { this.attributes.delete(name); }
    toggleAttribute(name, on = !this.attributes.has(name)) { if (on) this.attributes.set(name, ''); else this.attributes.delete(name); return on; }
    contains(node) { for (let up = node; up; up = up.parentElement) if (up === this) return true; return false; }
    closest(selector) { for (let up = this; up; up = up.parentElement) if (matches(up, selector)) return up; return null; }
    matches(selector) { return matches(this, selector); }
    querySelectorAll(selector) {
      return this.children.flatMap(child => [...(matches(child, selector) ? [child] : []), ...child.querySelectorAll(selector)]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    remove() {
      if (!this.parentElement) return;
      // Taking an element out of the page takes the focus from it, also when it is only moved.
      if (this.contains(document.activeElement)) document.activeElement = document.body;
      const { children } = this.parentElement;
      children.splice(children.indexOf(this), 1);
      this.parentElement = null;
    }
    insertBefore(node, before = null) {
      if (node === before) return node;
      node.remove();
      const at = before === null ? this.children.length : this.children.indexOf(before);
      if (at < 0) throw new Error('insertBefore: the reference is not a child');
      this.children.splice(at, 0, node);
      node.parentElement = this;
      return node;
    }
    append(...nodes) {
      for (const node of nodes) {
        if (typeof node === 'string') { const text = new Element('#text'); text.text = node; this.insertBefore(text); }
        else if (node.tagName === '#FRAGMENT') for (const child of [...node.children]) this.insertBefore(child);
        else this.insertBefore(node);
      }
    }
    appendChild(node) { this.append(node); return node; }
    prepend(...nodes) { const first = this.firstElementChild; for (const node of nodes) this.insertBefore(node, first); }
    before(...nodes) { for (const node of nodes) this.parentElement.insertBefore(node, this); }
    after(...nodes) { const next = this.nextElementSibling; for (const node of nodes) this.parentElement.insertBefore(node, next); }
    replaceWith(node) { this.parentElement.insertBefore(node, this); this.remove(); }
    replaceChildren(...nodes) { for (const child of [...this.children]) child.remove(); this.text = ''; this.append(...nodes); }
    dispatchEvent(event) { return send(this, event); }
    /** Sends an event with these fields; returns it. */
    fire(type, fields) { const event = makeEvent(type, fields); send(this, event); return event; }
    click(fields) {
      if (this.disabled) return makeEvent('click');
      const box = this.type === 'checkbox' || this.type === 'radio';
      if (box) this.checked = this.type === 'radio' || !this.checked;
      const event = this.fire('click', { button: 0, detail: 1, ...fields });
      if (box && event.defaultPrevented) this.checked = !this.checked;
      else if (box) { this.fire('input'); this.fire('change'); }
      return event;
    }
    focus(options) {
      if (this.disabled || document.activeElement === this) return;
      counts.focused.push([this, options]);
      document.activeElement = this;
      this.fire('focus', { bubbles: false });
      this.fire('focusin');
    }
    blur() { if (document.activeElement === this) { document.activeElement = document.body; this.fire('blur', { bubbles: false }); } }
    select() { this.selected = true; }
    showModal() { this.open = true; }
    close(value) { if (!this.open) return; this.open = false; if (value !== undefined) this.returnValue = value; this.fire('close', { bubbles: false }); }
    getBoundingClientRect() {
      const { left, top, width, height } = this.box;
      return { left, top, width, height, x: left, y: top, right: left + width, bottom: top + height };
    }
    scrollIntoView(options) { this.shown = options ?? true; }
    scrollTo({ top = this.scrollTop, left = this.scrollLeft }) {
      const most = (full, seen) => Math.max(0, (full ?? Infinity) - (seen ?? 0));
      this.scrollTop = Math.max(0, Math.min(most(this.scrollHeight, this.clientHeight), top));
      this.scrollLeft = Math.max(0, Math.min(most(this.scrollWidth, this.clientWidth), left));
    }
    setPointerCapture(id) { this.captured = id; }
    releasePointerCapture() { this.captured = null; }
    hasPointerCapture(id) { return this.captured === id; }
    animate() { return { cancel() {}, finished: Promise.resolve(), addEventListener() {} }; }
  }
  for (const name of FLAGS) {
    Object.defineProperty(Element.prototype, name, {
      get() { return this.attributes.has(name); },
      set(on) { this.toggleAttribute(name, Boolean(on)); },
    });
  }
  for (const name of TEXTS) {
    const attribute = name === 'htmlFor' ? 'for' : name;
    Object.defineProperty(Element.prototype, name, {
      get() { return this.attributes.get(attribute) ?? ''; },
      set(value) { if (name === 'src') counts.src.push([this, value]); this.attributes.set(attribute, String(value)); },
    });
  }

  const make = (tag, attributes = {}, ...children) => {
    const el = new Element(tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (name === 'text') el.text = String(value);
      else if (name === 'box' || name === 'value' || name === 'checked') el[name] = value;
      else if (value === true) el.setAttribute(name, '');
      else if (value !== false && value !== null) el.setAttribute(name, value);
    }
    el.append(...children);
    return el;
  };

  const root = new Element('html');
  document.documentElement = root;
  document.head = new Element('head');
  document.body = new Element('body');
  root.append(document.head, document.body);
  Object.assign(document, {
    nodeType: 9, activeElement: document.body, defaultView: window, visibilityState: 'visible', hidden: false,
    createElement: tag => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
    createTextNode: text => { const node = new Element('#text'); node.text = String(text); return node; },
    createDocumentFragment: () => new Element('#fragment'),
    getElementById: id => root.querySelector(`#${id}`),
    querySelector: selector => (matches(root, selector) ? root : root.querySelector(selector)),
    querySelectorAll: selector => root.querySelectorAll(selector),
    contains: node => root.contains(node),
    fire: (type, fields) => { const event = makeEvent(type, fields); send(document.body, event); return event; },
    dispatchEvent: event => { document.run(event, false); return !event.defaultPrevented; },
  });
  Object.assign(window, {
    document, innerWidth: 1440, innerHeight: 900, devicePixelRatio: 2,
    matchMedia: query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: callback => setTimeout(() => callback(performance.now()), 0),
    cancelAnimationFrame: id => clearTimeout(id),
    getComputedStyle: el => el.style,
  });

  function install(extra = {}) {
    const added = {
      document, window, Element, HTMLElement: Element, Node: Element,
      matchMedia: window.matchMedia, requestAnimationFrame: window.requestAnimationFrame, cancelAnimationFrame: window.cancelAnimationFrame,
      getComputedStyle: window.getComputedStyle, innerWidth: window.innerWidth, innerHeight: window.innerHeight, ...extra,
    };
    const before = Object.keys(added).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
    for (const [name, value] of Object.entries(added)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    return () => {
      for (const [name, descriptor] of before) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
      }
    };
  }
  return { document, window, make, install, counts, Element };
}
