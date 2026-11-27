'use strict';

const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const { Canvas, ImageData } = require('./canvas2d');

const decoded = new Map();

function decodePng(file) {
  const ref = decoded.get(file);
  const hit = ref && ref.deref();
  if (hit) return hit;
  const png = PNG.sync.read(fs.readFileSync(file));
  const out = { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.length) };
  decoded.set(file, new WeakRef(out));
  return out;
}

class Emitter {
  constructor() { this._l = {}; }
  addEventListener(t, f) { (this._l[t] = this._l[t] || []).push(f); }
  removeEventListener(t, f) { const a = this._l[t]; if (a) { const i = a.indexOf(f); if (i >= 0) a.splice(i, 1); } }
  dispatchEvent(e) {
    const t = e.type;
    (this._l[t] || []).slice().forEach(f => { try { f.call(this, e); } catch (err) { console.error('[zero-one] listener', t, err); } });
    const h = this['on' + t];
    if (typeof h === 'function') { try { h.call(this, e); } catch (err) { console.error('[zero-one] handler', t, err); } }
    return true;
  }
}

class Element extends Emitter {
  constructor(tag) {
    super();
    this.tagName = String(tag).toUpperCase();
    this.nodeName = this.tagName;
    this.style = {};
    this.dataset = {};
    this.children = [];
    this.childNodes = this.children;
    this.parentNode = null;
    this.textContent = '';
    this.innerHTML = '';
    this.value = '';
    this.checked = false;
    this.id = '';
    this.className = '';
    const cls = new Set();
    this.classList = { add: (...c) => c.forEach(x => cls.add(x)), remove: (...c) => c.forEach(x => cls.delete(x)), contains: c => cls.has(c), toggle: c => (cls.has(c) ? (cls.delete(c), false) : (cls.add(c), true)) };
    this._attrs = {};
  }
  appendChild(c) { this.children.push(c); if (c) c.parentNode = this; return c; }
  insertBefore(c, ref) { const i = this.children.indexOf(ref); if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); if (c) c.parentNode = this; return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); if (c) c.parentNode = null; return c; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  setAttribute(k, v) { this._attrs[k] = String(v); }
  getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; }
  removeAttribute(k) { delete this._attrs[k]; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }; }
  focus() {}
  blur() {}
  click() {}
}

class MediaElement extends Element {
  constructor(tag) {
    super(tag);
    this.paused = true; this.currentTime = 0; this.duration = NaN; this.readyState = 0;
    this.videoWidth = 0; this.videoHeight = 0; this.volume = 1; this.muted = false; this.loop = false; this.src = '';
  }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  load() {}
  canPlayType() { return ''; }
  _pixels() { return null; }
}

function makeImageClass(root) {
  return class HTMLImageElement extends Element {
    constructor(w, h) {
      super('img');
      this.width = w || 0; this.height = h || 0; this.naturalWidth = 0; this.naturalHeight = 0;
      this.complete = false; this._src = ''; this._data = null; this.crossOrigin = null; this.decoding = 'auto';
    }
    get src() { return this._src; }
    set src(v) {
      this._src = String(v);
      this.complete = false;
      this._data = null;
      const want = this._src;
      setImmediate(() => {
        if (this._src !== want) return;
        let p = want.split('#')[0].split('?')[0];
        let ok = false;
        if (/\.png$/i.test(p) && !/^(https?:|blob:|data:)/.test(p) && !p.startsWith('/api/')) {
          const file = path.join(root, decodeURIComponent(p.replace(/^\.?\//, '')));
          try {
            this._data = decodePng(file);
            this.naturalWidth = this._data.width; this.naturalHeight = this._data.height;
            if (!this.width) this.width = this.naturalWidth;
            if (!this.height) this.height = this.naturalHeight;
            ok = true;
          } catch (e) {
            console.error('[zero-one] image', p, e.message);
          }
        }
        this.complete = true;
        this.dispatchEvent({ type: ok ? 'load' : 'error', target: this });
      });
    }
    decode() { return new Promise((res, rej) => { if (this.complete) return this._data ? res() : rej(new Error('decode')); this.addEventListener('load', () => res()); this.addEventListener('error', () => rej(new Error('decode'))); }); }
    _pixels() { return this._data; }
  };
}

function makeStorage() {
  const m = new Map();
  return {
    getItem: k => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => m.set(String(k), String(v)),
    removeItem: k => m.delete(String(k)),
    clear: () => m.clear(),
    key: i => Array.from(m.keys())[i] || null,
    get length() { return m.size; }
  };
}

function makeNet(api) {
  class XMLHttpRequest extends Emitter {
    constructor() { super(); this.readyState = 0; this.status = 0; this.statusText = ''; this.responseText = ''; this.response = null; this.responseType = ''; this.timeout = 0; this._h = {}; }
    open(method, url) { this._method = String(method || 'GET').toUpperCase(); this._url = String(url); this.readyState = 1; }
    setRequestHeader(k, v) { this._h[k] = v; }
    getResponseHeader(k) { return /content-type/i.test(k) ? 'application/json' : null; }
    getAllResponseHeaders() { return 'content-type: application/json\r\n'; }
    overrideMimeType() {}
    abort() { this._aborted = true; }
    send(body) {
      api.handle(this._method, this._url, body).then(r => {
        if (this._aborted) return;
        this.status = r.status; this.statusText = r.status === 200 ? 'OK' : 'Error';
        this.responseText = r.body;
        if (this.responseType === 'json') { try { this.response = JSON.parse(r.body); } catch (e) { this.response = null; } }
        else this.response = r.body;
        this.readyState = 4;
        this.dispatchEvent({ type: 'readystatechange', target: this });
        this.dispatchEvent({ type: 'load', target: this });
        this.dispatchEvent({ type: 'loadend', target: this });
      }, () => {
        this.readyState = 4; this.status = 0;
        this.dispatchEvent({ type: 'readystatechange', target: this });
        this.dispatchEvent({ type: 'error', target: this });
        this.dispatchEvent({ type: 'loadend', target: this });
      });
    }
  }
  function fetch(url, opts) {
    const u = typeof url === 'object' && url ? url.url : String(url);
    const o = opts || {};
    return api.handle(String(o.method || 'GET').toUpperCase(), u, o.body).then(r => ({
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      statusText: r.status === 200 ? 'OK' : 'Error',
      headers: { get: k => (/content-type/i.test(k) ? 'application/json' : null) },
      json: () => Promise.resolve().then(() => JSON.parse(r.body)),
      text: () => Promise.resolve(r.body),
      blob: () => Promise.resolve({ size: r.body.length, type: 'application/octet-stream' }),
      arrayBuffer: () => Promise.resolve(Buffer.from(r.body).buffer)
    }));
  }
  class EventSource extends Emitter {
    constructor(url) {
      super();
      this.url = String(url);
      this.readyState = 0;
      this._off = api.subscribe ? api.subscribe(this.url, (type, data) => { if (this.readyState !== 2) this.dispatchEvent({ type: type || 'message', data, target: this }); }) : () => {};
      setImmediate(() => { if (this.readyState === 0) { this.readyState = 1; this.dispatchEvent({ type: 'open', target: this }); } });
    }
    close() { this.readyState = 2; if (this._off) { this._off(); this._off = null; } }
  }
  return { XMLHttpRequest, fetch, EventSource };
}

function createWindow(opts) {
  const { root, screen, api } = opts;
  const Image = makeImageClass(root);
  const net = makeNet(api);
  const win = new Emitter();
  const doc = new Emitter();
  const body = new Element('body');
  const html = new Element('html');
  const head = new Element('head');
  html.appendChild(head);
  html.appendChild(body);
  body.appendChild(screen);
  screen.id = 'screen';
  screen.parentNode = body;
  Object.assign(doc, {
    body, documentElement: html, head, activeElement: body, hidden: false, visibilityState: 'visible', readyState: 'complete', title: 'Zero-One',
    getElementById: id => (id === 'screen' ? screen : null),
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementsByTagName: () => [],
    createElement: tag => {
      const t = String(tag).toLowerCase();
      if (t === 'canvas') return new Canvas(300, 150);
      if (t === 'img') return new Image();
      if (t === 'video' || t === 'audio') return new MediaElement(t);
      return new Element(t);
    },
    createElementNS: (ns, tag) => new Element(tag),
    createTextNode: t => ({ nodeType: 3, textContent: String(t) }),
    createDocumentFragment: () => new Element('fragment'),
    hasFocus: () => true
  });
  const t0 = process.hrtime.bigint();
  const performance = { now: () => Number(process.hrtime.bigint() - t0) / 1e6, mark() {}, measure() {} };
  const frameCbs = new Map();
  let frameId = 0;
  const FRAME_MS = opts.frameMs || 33;
  let frameTimer = null;
  function pumpFrames() {
    frameTimer = null;
    const cbs = Array.from(frameCbs.values());
    frameCbs.clear();
    const ts = performance.now();
    for (const cb of cbs) { try { cb(ts); } catch (e) { console.error('[zero-one] frame', e); } }
    if (opts.onFrame) opts.onFrame();
  }
  Object.assign(win, {
    document: doc,
    navigator: { userAgent: 'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15 ZeroOne', platform: 'Linux aarch64', language: 'en-US', languages: ['en-US'], onLine: true, maxTouchPoints: 0, sendBeacon: (u, b) => { api.handle('POST', String(u), b); return true; } },
    location: { href: 'http://localhost:8899/', origin: 'http://localhost:8899', protocol: 'http:', host: 'localhost:8899', hostname: 'localhost', port: '8899', pathname: '/', search: '', hash: '', reload: () => { if (opts.onReload) opts.onReload(); }, assign() {}, replace() {} },
    performance,
    console,
    setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, clearImmediate, queueMicrotask,
    requestAnimationFrame: cb => { const id = ++frameId; frameCbs.set(id, cb); if (!frameTimer) frameTimer = setTimeout(pumpFrames, FRAME_MS); return id; },
    cancelAnimationFrame: id => { frameCbs.delete(id); },
    requestIdleCallback: cb => setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 10 }), 1),
    cancelIdleCallback: id => clearTimeout(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }),
    devicePixelRatio: 1, innerWidth: 256, innerHeight: 144, outerWidth: 256, outerHeight: 144,
    screen: { width: 256, height: 144 },
    localStorage: makeStorage(),
    sessionStorage: makeStorage(),
    Image, HTMLImageElement: Image, HTMLCanvasElement: Canvas, HTMLVideoElement: MediaElement, ImageData,
    Audio: function Audio(src) { const a = new MediaElement('audio'); a.src = src || ''; return a; },
    XMLHttpRequest: net.XMLHttpRequest, fetch: net.fetch, EventSource: net.EventSource,
    URL: Object.assign(function URL(u) { return new globalThis.URL(u, 'http://localhost:8899/'); }, { createObjectURL: () => 'blob:zero-one', revokeObjectURL() {} }),
    URLSearchParams, Blob: function Blob(parts, o) { this.size = (parts || []).reduce((n, p) => n + String(p).length, 0); this.type = (o && o.type) || ''; },
    TextEncoder, TextDecoder, AbortController,
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    btoa: s => Buffer.from(String(s), 'binary').toString('base64'),
    focus() {}, blur() {}, scrollTo() {}, alert(m) { console.log('[alert]', m); }, confirm: () => true, prompt: () => null
  });
  win.window = win;
  win.self = win;
  win.globalThis = win;
  win.top = win;
  win.parent = win;
  win._sendKey = (type, key, repeat) => {
    const ev = { type, key, code: key, repeat: !!repeat, target: body, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} };
    doc.dispatchEvent(ev);
    win.dispatchEvent(ev);
  };
  return win;
}

module.exports = { createWindow, Element, MediaElement };
