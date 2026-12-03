// A very small DOM, for tests only: just enough for React to render the
// shell's own plain elements (links, buttons, headings, text), dispatch a
// click through React's event system and follow hash changes. The project
// has no DOM library, and the error boundaries can only be exercised by
// React's real client renderer (server rendering skips them).
//
// It is not a browser. Keep tests that use it to screens made of plain
// elements; dialogs, inputs and focus traps are not modelled.

type Listener = { fn: (event: TestEvent) => void; capture: boolean };

export class TestEvent {
  type: string;
  bubbles: boolean;
  cancelable = true;
  defaultPrevented = false;
  target: TestNode | null = null;
  currentTarget: TestNode | TestWindow | null = null;
  eventPhase = 0;
  timeStamp = Date.now();
  isTrusted = false;
  button = 0;
  private stopped = false;
  constructor(type: string, init: { bubbles?: boolean } = {}) {
    this.type = type;
    this.bubbles = init.bubbles ?? false;
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {
    this.stopped = true;
  }
  stopImmediatePropagation() {
    this.stopped = true;
  }
  get propagationStopped() {
    return this.stopped;
  }
}

class Target {
  private listeners = new Map<string, Listener[]>();
  addEventListener(type: string, fn: (event: TestEvent) => void, options?: boolean | { capture?: boolean }) {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const list = this.listeners.get(type) ?? [];
    list.push({ fn, capture });
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, fn: (event: TestEvent) => void, options?: boolean | { capture?: boolean }) {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const list = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      list.filter((l) => l.fn !== fn || l.capture !== capture),
    );
  }
  /** Runs this target's listeners for one phase. */
  invoke(event: TestEvent, capture: boolean) {
    for (const listener of [...(this.listeners.get(event.type) ?? [])]) {
      if (listener.capture === capture) listener.fn.call(this, event);
    }
  }
}

export class TestNode extends Target {
  nodeType: number;
  nodeName: string;
  parentNode: TestNode | null = null;
  childNodes: TestNode[] = [];
  ownerDocument: TestDocument;
  constructor(nodeType: number, nodeName: string, ownerDocument: TestDocument | null) {
    super();
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument ?? (this as unknown as TestDocument);
  }
  get parentElement(): TestNode | null {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling(): TestNode | null {
    if (!this.parentNode) return null;
    const siblings = this.parentNode.childNodes;
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  get previousSibling(): TestNode | null {
    if (!this.parentNode) return null;
    const siblings = this.parentNode.childNodes;
    return siblings[siblings.indexOf(this) - 1] ?? null;
  }
  appendChild<T extends TestNode>(child: T): T {
    return this.insertBefore(child, null);
  }
  insertBefore<T extends TestNode>(child: T, before: TestNode | null): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    const at = before ? this.childNodes.indexOf(before) : -1;
    if (at === -1) this.childNodes.push(child);
    else this.childNodes.splice(at, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild<T extends TestNode>(child: T): T {
    const at = this.childNodes.indexOf(child);
    if (at !== -1) this.childNodes.splice(at, 1);
    child.parentNode = null;
    return child;
  }
  contains(node: TestNode | null): boolean {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  get isConnected(): boolean {
    return this.ownerDocument.contains(this);
  }
  getRootNode(): TestNode {
    let n: TestNode = this;
    while (n.parentNode) n = n.parentNode;
    return n;
  }
  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join('');
  }
  set textContent(value: string) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    if (value !== '' && value !== null) this.appendChild(this.ownerDocument.createTextNode(String(value)));
  }
  dispatchEvent(event: TestEvent): boolean {
    event.target = this;
    const path: TestNode[] = [];
    for (let n: TestNode | null = this; n; n = n.parentNode) path.push(n);
    const win = this.ownerDocument.defaultView;
    const previous = win.event;
    win.event = event;
    try {
      event.eventPhase = 1;
      for (const node of [...path].reverse()) {
        if (event.propagationStopped) break;
        event.currentTarget = node;
        node.invoke(event, true);
      }
      event.eventPhase = 3;
      for (const node of event.bubbles ? path : path.slice(0, 1)) {
        if (event.propagationStopped) break;
        event.currentTarget = node;
        node.invoke(event, false);
      }
    } finally {
      win.event = previous;
    }
    return !event.defaultPrevented;
  }
}

export class TestText extends TestNode {
  data: string;
  constructor(data: string, ownerDocument: TestDocument) {
    super(3, '#text', ownerDocument);
    this.data = data;
  }
  get nodeValue() {
    return this.data;
  }
  set nodeValue(value: string) {
    this.data = value;
  }
  get textContent() {
    return this.data;
  }
  set textContent(value: string) {
    this.data = value;
  }
}

export class TestElement extends TestNode {
  tagName: string;
  localName: string;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  attributes = new Map<string, string>();
  style: Record<string, unknown> & { setProperty: (k: string, v: string) => void; removeProperty: (k: string) => void };
  constructor(tag: string, ownerDocument: TestDocument) {
    super(1, tag.toUpperCase(), ownerDocument);
    this.tagName = tag.toUpperCase();
    this.localName = tag.toLowerCase();
    const style: Record<string, unknown> = {};
    this.style = Object.assign(style, {
      setProperty: (k: string, v: string) => {
        style[k] = v;
      },
      removeProperty: (k: string) => {
        delete style[k];
      },
    });
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name.toLowerCase(), String(value));
  }
  getAttribute(name: string) {
    return this.attributes.get(name.toLowerCase()) ?? null;
  }
  removeAttribute(name: string) {
    this.attributes.delete(name.toLowerCase());
  }
  hasAttribute(name: string) {
    return this.attributes.has(name.toLowerCase());
  }
  setAttributeNS(_ns: string | null, name: string, value: string) {
    this.setAttribute(name, value);
  }
  removeAttributeNS(_ns: string | null, name: string) {
    this.removeAttribute(name);
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  blur() {
    if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body;
  }
  /** Nothing to scroll in the test window. */
  scrollIntoView() {}
  getClientRects() {
    return [];
  }
  click() {
    this.dispatchEvent(new TestEvent('click', { bubbles: true }));
  }
  /** A `<select>`'s choices, which React reads to mark the chosen one. */
  get options(): TestElement[] {
    return this.descendants().filter((el) => el.localName === 'option');
  }
  /** Enough of `classList` for a screen that marks the body while printing. */
  get classList() {
    const names = () => (this.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
    return {
      add: (...add: string[]) => this.setAttribute('class', [...new Set([...names(), ...add])].join(' ')),
      remove: (...remove: string[]) => this.setAttribute('class', names().filter((name) => !remove.includes(name)).join(' ')),
      contains: (name: string) => names().includes(name),
    };
  }
  /** Every element below this one, in document order. */
  descendants(): TestElement[] {
    const out: TestElement[] = [];
    const walk = (node: TestNode) => {
      for (const child of node.childNodes) {
        if (child instanceof TestElement) {
          out.push(child);
          walk(child);
        }
      }
    };
    walk(this);
    return out;
  }
}

export class TestDocument extends TestNode {
  documentElement: TestElement;
  head: TestElement;
  body: TestElement;
  activeElement: TestElement | null = null;
  defaultView: TestWindow;
  constructor(win: TestWindow) {
    super(9, '#document', null);
    this.defaultView = win;
    this.documentElement = this.createElement('html');
    this.head = this.createElement('head');
    this.body = this.createElement('body');
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }
  createElement(tag: string) {
    return new TestElement(tag, this);
  }
  getElementById(id: string): TestElement | null {
    return [this.documentElement, ...this.documentElement.descendants()].find((el) => el.getAttribute('id') === id) ?? null;
  }
  createElementNS(_ns: string, tag: string) {
    return new TestElement(tag, this);
  }
  createTextNode(data: string) {
    return new TestText(data, this);
  }
  createComment(data: string) {
    const node = new TestText(data, this);
    node.nodeType = 8;
    node.nodeName = '#comment';
    return node;
  }
}

export class TestWindow extends Target {
  event: TestEvent | undefined = undefined;
  document: TestDocument;
  private hash = '';
  location: { hash: string; href: string; search: string; replace: (url: string) => void; reload: () => void };
  HTMLIFrameElement = class {};
  HTMLElement = TestElement;
  constructor() {
    super();
    this.document = new TestDocument(this);
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const win = this;
    this.location = {
      get hash() {
        return win.hash;
      },
      set hash(value: string) {
        win.setHash(value);
      },
      get href() {
        return `http://localhost/${win.hash}`;
      },
      search: '',
      replace(url: string) {
        win.setHash(url.slice(url.indexOf('#')));
      },
      reload() {},
    };
  }
  /** Changes the hash and fires `hashchange`, as following a link does. */
  setHash(value: string) {
    const next = value === '' ? '' : value.startsWith('#') ? value : `#${value}`;
    if (next === this.hash) return;
    this.hash = next;
    this.dispatchEvent(new TestEvent('hashchange'));
  }
  dispatchEvent(event: TestEvent) {
    event.currentTarget = this;
    this.invoke(event, true);
    this.invoke(event, false);
    return true;
  }
}

/** Installs a fresh test window as the global `window` and `document`. Returns it and a function that removes it. */
export function installTestDom(): { win: TestWindow; remove: () => void } {
  const win = new TestWindow();
  const g = globalThis as Record<string, unknown>;
  const saved = { window: g.window, document: g.document, HTMLIFrameElement: g.HTMLIFrameElement, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = win;
  g.document = win.document;
  g.HTMLIFrameElement = win.HTMLIFrameElement;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  return {
    win,
    remove: () => {
      g.window = saved.window;
      g.document = saved.document;
      g.HTMLIFrameElement = saved.HTMLIFrameElement;
      g.IS_REACT_ACT_ENVIRONMENT = saved.act;
    },
  };
}

/** The visible text of a node, with whitespace collapsed. */
export const textOf = (node: TestNode) => node.textContent.replace(/\s+/g, ' ').trim();

/** The first element whose own text is exactly `text` (a button or link label). */
export function findByText(root: TestElement, tag: string, text: string): TestElement | undefined {
  return root.descendants().find((el) => el.localName === tag && textOf(el) === text);
}
