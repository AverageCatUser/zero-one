'use strict';

const NAMED = {
  black: [0, 0, 0, 1], white: [255, 255, 255, 1], transparent: [0, 0, 0, 0],
  red: [255, 0, 0, 1], green: [0, 128, 0, 1], blue: [0, 0, 255, 1],
  gray: [128, 128, 128, 1], grey: [128, 128, 128, 1], orange: [255, 165, 0, 1],
  yellow: [255, 255, 0, 1], silver: [192, 192, 192, 1]
};
const colorCache = new Map();

function parseColor(s) {
  if (typeof s !== 'string') return [0, 0, 0, 1];
  let c = colorCache.get(s);
  if (c) return c;
  const t = s.trim().toLowerCase();
  if (t[0] === '#') {
    const h = t.slice(1);
    if (h.length === 3 || h.length === 4) {
      c = [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1];
    } else {
      c = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
    }
  } else if (t.startsWith('rgb')) {
    const p = t.slice(t.indexOf('(') + 1, t.lastIndexOf(')')).split(/[\s,\/]+/).filter(Boolean);
    const ch = v => v.endsWith('%') ? parseFloat(v) * 2.55 : parseFloat(v);
    const al = p.length > 3 ? (p[3].endsWith('%') ? parseFloat(p[3]) / 100 : parseFloat(p[3])) : 1;
    c = [ch(p[0]) | 0, ch(p[1]) | 0, ch(p[2]) | 0, al];
  } else {
    c = NAMED[t] || [0, 0, 0, 1];
  }
  if (c.some(Number.isNaN)) c = [0, 0, 0, 1];
  colorCache.set(s, c);
  return c;
}

class CanvasGradient {
  constructor(x0, y0, x1, y1, m) {
    this.x0 = m[0] * x0 + m[2] * y0 + m[4];
    this.y0 = m[1] * x0 + m[3] * y0 + m[5];
    const ex = m[0] * x1 + m[2] * y1 + m[4];
    const ey = m[1] * x1 + m[3] * y1 + m[5];
    this.dx = ex - this.x0;
    this.dy = ey - this.y0;
    this.len2 = this.dx * this.dx + this.dy * this.dy || 1;
    this.stops = [];
  }
  addColorStop(o, color) {
    this.stops.push([o, parseColor(color)]);
    this.stops.sort((a, b) => a[0] - b[0]);
  }
  at(px, py) {
    const s = this.stops;
    if (!s.length) return [0, 0, 0, 0];
    let t = ((px - this.x0) * this.dx + (py - this.y0) * this.dy) / this.len2;
    if (t <= s[0][0]) return s[0][1];
    if (t >= s[s.length - 1][0]) return s[s.length - 1][1];
    for (let i = 1; i < s.length; i++) {
      if (t <= s[i][0]) {
        const a = s[i - 1], b = s[i];
        const f = (t - a[0]) / ((b[0] - a[0]) || 1);
        return [a[1][0] + (b[1][0] - a[1][0]) * f, a[1][1] + (b[1][1] - a[1][1]) * f, a[1][2] + (b[1][2] - a[1][2]) * f, a[1][3] + (b[1][3] - a[1][3]) * f];
      }
    }
    return s[s.length - 1][1];
  }
}

class ImageData {
  constructor(a, b, c) {
    if (a instanceof Uint8ClampedArray) { this.data = a; this.width = b; this.height = c || (a.length / 4 / b); }
    else { this.width = a; this.height = b; this.data = new Uint8ClampedArray(a * b * 4); }
  }
}

function invert(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!det) return null;
  const id = 1 / det;
  return [m[3] * id, -m[1] * id, -m[2] * id, m[0] * id, (m[2] * m[5] - m[3] * m[4]) * id, (m[1] * m[4] - m[0] * m[5]) * id];
}

class Context2D {
  constructor(canvas) {
    this.canvas = canvas;
    this._reset();
  }
  _reset() {
    this.fillStyle = '#000';
    this.strokeStyle = '#000';
    this.globalAlpha = 1;
    this.globalCompositeOperation = 'source-over';
    this.imageSmoothingEnabled = false;
    this.imageSmoothingQuality = 'low';
    this.lineWidth = 1;
    this.font = '10px sans-serif';
    this.textAlign = 'start';
    this.textBaseline = 'alphabetic';
    this.filter = 'none';
    this._m = [1, 0, 0, 1, 0, 0];
    this._clip = null;
    this._path = [];
    this._stack = [];
  }
  save() {
    this._stack.push([this.fillStyle, this.strokeStyle, this.globalAlpha, this.globalCompositeOperation, this._m.slice(), this._clip, this.lineWidth, this.font]);
  }
  restore() {
    const s = this._stack.pop();
    if (!s) return;
    [this.fillStyle, this.strokeStyle, this.globalAlpha, this.globalCompositeOperation, this._m, this._clip, this.lineWidth, this.font] = s;
  }
  translate(x, y) { const m = this._m; m[4] += m[0] * x + m[2] * y; m[5] += m[1] * x + m[3] * y; }
  scale(x, y) { const m = this._m; m[0] *= x; m[1] *= x; m[2] *= y; m[3] *= y; }
  rotate(a) {
    const m = this._m, c = Math.cos(a), s = Math.sin(a);
    const a0 = m[0] * c + m[2] * s, b0 = m[1] * c + m[3] * s, c0 = m[2] * c - m[0] * s, d0 = m[3] * c - m[1] * s;
    m[0] = a0; m[1] = b0; m[2] = c0; m[3] = d0;
  }
  transform(a, b, c, d, e, f) {
    const m = this._m;
    this._m = [m[0] * a + m[2] * b, m[1] * a + m[3] * b, m[0] * c + m[2] * d, m[1] * c + m[3] * d, m[0] * e + m[2] * f + m[4], m[1] * e + m[3] * f + m[5]];
  }
  setTransform(a, b, c, d, e, f) {
    if (typeof a === 'object' && a) this._m = [a.a, a.b, a.c, a.d, a.e, a.f];
    else this._m = [a, b, c, d, e, f];
  }
  resetTransform() { this._m = [1, 0, 0, 1, 0, 0]; }
  getTransform() { const m = this._m; return { a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }; }
  _pt(x, y) { const m = this._m; return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
  beginPath() { this._path = []; }
  closePath() {}
  moveTo(x, y) { this._path.push(this._pt(x, y)); }
  lineTo(x, y) { this._path.push(this._pt(x, y)); }
  arc(x, y, r) { this._path.push(this._pt(x - r, y - r), this._pt(x + r, y + r)); }
  rect(x, y, w, h) { this._path.push(this._pt(x, y), this._pt(x + w, y), this._pt(x, y + h), this._pt(x + w, y + h)); }
  roundRect(x, y, w, h) { this.rect(x, y, w, h); }
  clip() {
    const p = this._path;
    if (!p.length) { this._clip = [0, 0, 0, 0]; return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of p) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    if (this._clip) {
      const c = this._clip;
      x0 = Math.max(x0, c[0]); y0 = Math.max(y0, c[1]); x1 = Math.min(x1, c[2]); y1 = Math.min(y1, c[3]);
    }
    this._clip = [x0, y0, Math.max(x0, x1), Math.max(y0, y1)];
  }
  fill() {
    const p = this._path;
    if (!p.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of p) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    const saved = this._m;
    this._m = [1, 0, 0, 1, 0, 0];
    this.fillRect(x0, y0, x1 - x0, y1 - y0);
    this._m = saved;
  }
  stroke() {}
  strokeRect() {}
  fillText() {}
  strokeText() {}
  measureText(t) { return { width: String(t).length * 6 }; }
  setLineDash() {}
  getLineDash() { return []; }
  createPattern() { return null; }
  createRadialGradient() { return new CanvasGradient(0, 0, 1, 0, this._m); }
  createLinearGradient(x0, y0, x1, y1) { return new CanvasGradient(x0, y0, x1, y1, this._m); }
  _bounds() {
    const c = this._clip, cv = this.canvas;
    let bx0 = 0, by0 = 0, bx1 = cv.width, by1 = cv.height;
    if (c) { bx0 = Math.max(bx0, c[0]); by0 = Math.max(by0, c[1]); bx1 = Math.min(bx1, c[2]); by1 = Math.min(by1, c[3]); }
    return [bx0, by0, bx1, by1];
  }
  _devRect(x, y, w, h) {
    const m = this._m;
    if (m[1] !== 0 || m[2] !== 0) return null;
    let ax = m[0] * x + m[4], bx = m[0] * (x + w) + m[4];
    let ay = m[3] * y + m[5], by = m[3] * (y + h) + m[5];
    if (ax > bx) [ax, bx] = [bx, ax];
    if (ay > by) [ay, by] = [by, ay];
    return [Math.round(ax), Math.round(ay), Math.round(bx), Math.round(by)];
  }
  _blend(d, i, r, g, b, a) {
    if (a <= 0) return;
    if (a >= 1) { d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; return; }
    const da = d[i + 3] / 255;
    const oa = a + da * (1 - a);
    const k = da * (1 - a);
    d[i] = (r * a + d[i] * k) / oa;
    d[i + 1] = (g * a + d[i + 1] * k) / oa;
    d[i + 2] = (b * a + d[i + 2] * k) / oa;
    d[i + 3] = oa * 255;
  }
  fillRect(x, y, w, h) {
    if (!(w && h)) return;
    const cv = this.canvas, d = cv.data, W = cv.width;
    const [bx0, by0, bx1, by1] = this._bounds();
    const ga = this.globalAlpha;
    const grad = this.fillStyle instanceof CanvasGradient ? this.fillStyle : null;
    const col = grad ? null : parseColor(this.fillStyle);
    const r = this._devRect(x, y, w, h);
    if (r) {
      const x0 = Math.max(r[0], bx0), y0 = Math.max(r[1], by0), x1 = Math.min(r[2], bx1), y1 = Math.min(r[3], by1);
      if (x0 >= x1 || y0 >= y1) return;
      cv.version++;
      if (col) {
        const a = col[3] * ga;
        if (a >= 1) {
          const R = col[0], G = col[1], B = col[2];
          for (let yy = y0; yy < y1; yy++) {
            let i = (yy * W + x0) * 4;
            for (let xx = x0; xx < x1; xx++, i += 4) { d[i] = R; d[i + 1] = G; d[i + 2] = B; d[i + 3] = 255; }
          }
        } else {
          for (let yy = y0; yy < y1; yy++) {
            let i = (yy * W + x0) * 4;
            for (let xx = x0; xx < x1; xx++, i += 4) this._blend(d, i, col[0], col[1], col[2], a);
          }
        }
      } else {
        for (let yy = y0; yy < y1; yy++) {
          let i = (yy * W + x0) * 4;
          for (let xx = x0; xx < x1; xx++, i += 4) {
            const c = grad.at(xx + 0.5, yy + 0.5);
            this._blend(d, i, c[0], c[1], c[2], c[3] * ga);
          }
        }
      }
      return;
    }
    const inv = invert(this._m);
    if (!inv) return;
    const pts = [this._pt(x, y), this._pt(x + w, y), this._pt(x, y + h), this._pt(x + w, y + h)];
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x0 = Math.max(Math.floor(Math.min(...xs)), bx0), x1 = Math.min(Math.ceil(Math.max(...xs)), bx1);
    const y0 = Math.max(Math.floor(Math.min(...ys)), by0), y1 = Math.min(Math.ceil(Math.max(...ys)), by1);
    const lx0 = Math.min(x, x + w), lx1 = Math.max(x, x + w), ly0 = Math.min(y, y + h), ly1 = Math.max(y, y + h);
    cv.version++;
    for (let yy = y0; yy < y1; yy++) {
      for (let xx = x0; xx < x1; xx++) {
        const px = xx + 0.5, py = yy + 0.5;
        const ux = inv[0] * px + inv[2] * py + inv[4], uy = inv[1] * px + inv[3] * py + inv[5];
        if (ux < lx0 || ux >= lx1 || uy < ly0 || uy >= ly1) continue;
        const c = col || grad.at(px, py);
        this._blend(d, (yy * W + xx) * 4, c[0], c[1], c[2], c[3] * ga);
      }
    }
  }
  clearRect(x, y, w, h) {
    const cv = this.canvas, d = cv.data, W = cv.width;
    const r = this._devRect(x, y, w, h) || [0, 0, cv.width, cv.height];
    const [bx0, by0, bx1, by1] = this._bounds();
    const x0 = Math.max(r[0], bx0), y0 = Math.max(r[1], by0), x1 = Math.min(r[2], bx1), y1 = Math.min(r[3], by1);
    if (x0 >= x1 || y0 >= y1) return;
    cv.version++;
    for (let yy = y0; yy < y1; yy++) d.fill(0, (yy * W + x0) * 4, (yy * W + x1) * 4);
  }
  drawImage(img, ...a) {
    const src = img && (img._pixels ? img._pixels() : null);
    if (!src) return;
    const SW = src.width, SH = src.height, sd = src.data === this.canvas.data ? src.data.slice() : src.data;
    let sx = 0, sy = 0, sw = SW, sh = SH, dx, dy, dw, dh;
    if (a.length >= 8) [sx, sy, sw, sh, dx, dy, dw, dh] = a;
    else if (a.length >= 4) [dx, dy, dw, dh] = a;
    else { [dx, dy] = a; dw = SW; dh = SH; }
    if (!(sw && sh && dw && dh)) return;
    const inv = invert(this._m);
    if (!inv) return;
    const cv = this.canvas, d = cv.data, W = cv.width;
    const [bx0, by0, bx1, by1] = this._bounds();
    const pts = [this._pt(dx, dy), this._pt(dx + dw, dy), this._pt(dx, dy + dh), this._pt(dx + dw, dy + dh)];
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x0 = Math.max(Math.round(Math.min(...xs)), bx0), x1 = Math.min(Math.round(Math.max(...xs)), bx1);
    const y0 = Math.max(Math.round(Math.min(...ys)), by0), y1 = Math.min(Math.round(Math.max(...ys)), by1);
    if (x0 >= x1 || y0 >= y1) return;
    const lx0 = Math.min(dx, dx + dw), lx1 = Math.max(dx, dx + dw), ly0 = Math.min(dy, dy + dh), ly1 = Math.max(dy, dy + dh);
    const kx = sw / dw, ky = sh / dh, ga = this.globalAlpha;
    cv.version++;
    for (let yy = y0; yy < y1; yy++) {
      const py = yy + 0.5;
      for (let xx = x0; xx < x1; xx++) {
        const px = xx + 0.5;
        const ux = inv[0] * px + inv[2] * py + inv[4], uy = inv[1] * px + inv[3] * py + inv[5];
        if (ux < lx0 || ux >= lx1 || uy < ly0 || uy >= ly1) continue;
        const u = Math.floor(sx + (ux - dx) * kx), v = Math.floor(sy + (uy - dy) * ky);
        if (u < 0 || v < 0 || u >= SW || v >= SH) continue;
        const si = (v * SW + u) * 4;
        const sa = sd[si + 3];
        if (!sa) continue;
        this._blend(d, (yy * W + xx) * 4, sd[si], sd[si + 1], sd[si + 2], sa / 255 * ga);
      }
    }
  }
  createImageData(w, h) { return typeof w === 'object' ? new ImageData(w.width, w.height) : new ImageData(w, h); }
  getImageData(x, y, w, h) {
    const cv = this.canvas, out = new ImageData(w, h);
    for (let yy = 0; yy < h; yy++) {
      const sy = y + yy;
      if (sy < 0 || sy >= cv.height) continue;
      for (let xx = 0; xx < w; xx++) {
        const sx = x + xx;
        if (sx < 0 || sx >= cv.width) continue;
        const si = (sy * cv.width + sx) * 4, di = (yy * w + xx) * 4;
        out.data[di] = cv.data[si]; out.data[di + 1] = cv.data[si + 1]; out.data[di + 2] = cv.data[si + 2]; out.data[di + 3] = cv.data[si + 3];
      }
    }
    return out;
  }
  putImageData(img, x, y) {
    const cv = this.canvas;
    cv.version++;
    for (let yy = 0; yy < img.height; yy++) {
      const dy = y + yy;
      if (dy < 0 || dy >= cv.height) continue;
      for (let xx = 0; xx < img.width; xx++) {
        const dx = x + xx;
        if (dx < 0 || dx >= cv.width) continue;
        const si = (yy * img.width + xx) * 4, di = (dy * cv.width + dx) * 4;
        cv.data[di] = img.data[si]; cv.data[di + 1] = img.data[si + 1]; cv.data[di + 2] = img.data[si + 2]; cv.data[di + 3] = img.data[si + 3];
      }
    }
  }
}

class Canvas {
  constructor(w, h) {
    this.tagName = 'CANVAS';
    this.nodeName = 'CANVAS';
    this.style = {};
    this.dataset = {};
    this.version = 0;
    this._w = w || 300;
    this._h = h || 150;
    this._alloc();
    this._ctx = null;
  }
  _alloc() { this.data = new Uint8ClampedArray(this._w * this._h * 4); this.version++; if (this._ctx) this._ctx._reset(); }
  get width() { return this._w; }
  set width(v) { this._w = Math.max(0, v | 0); this._alloc(); }
  get height() { return this._h; }
  set height(v) { this._h = Math.max(0, v | 0); this._alloc(); }
  get clientWidth() { return this._w; }
  get clientHeight() { return this._h; }
  getContext() { return this._ctx || (this._ctx = new Context2D(this)); }
  _pixels() { return { width: this._w, height: this._h, data: this.data }; }
  toDataURL() { return 'data:,'; }
  toBlob(cb) { if (cb) setTimeout(() => cb(null), 0); }
  addEventListener() {}
  removeEventListener() {}
  getBoundingClientRect() { return { x: 0, y: 0, left: 0, top: 0, width: this._w, height: this._h, right: this._w, bottom: this._h }; }
  setAttribute(k, v) { if (k === 'width') this.width = +v; else if (k === 'height') this.height = +v; }
  getAttribute(k) { return k === 'width' ? String(this._w) : k === 'height' ? String(this._h) : null; }
  focus() {}
  remove() {}
}

module.exports = { Canvas, Context2D, CanvasGradient, ImageData, parseColor };
