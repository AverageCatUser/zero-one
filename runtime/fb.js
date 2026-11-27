'use strict';

const fs = require('fs');
const path = require('path');

function sysfs(dev, name) {
  try { return fs.readFileSync('/sys/class/graphics/' + path.basename(fs.realpathSync(dev)) + '/' + name, 'utf8').trim(); } catch (e) { return null; }
}

function hexRgb(h) {
  const s = String(h || '').replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(s)) return [255, 255, 255];
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

function axisMap(srcLen, dstLen) {
  const k = srcLen / dstLen, i0 = new Int32Array(dstLen), i1 = new Int32Array(dstLen), w0 = new Float32Array(dstLen);
  for (let d = 0; d < dstLen; d++) {
    const a = d * k, b = a + k, s = Math.floor(a);
    i0[d] = Math.min(s, srcLen - 1);
    if (b <= s + 1 || s + 1 >= srcLen) { i1[d] = i0[d]; w0[d] = 1; }
    else { i1[d] = s + 1; w0[d] = (s + 1 - a) / k; }
  }
  return { i0, i1, w0 };
}

class Framebuffer {
  constructor(dev, opts) {
    const o = opts || {};
    this.dev = dev;
    const vs = (process.env.ZO_FB_SIZE || sysfs(dev, 'virtual_size') || '320,170').split(',').map(Number);
    this.w = vs[0];
    this.h = vs[1];
    this.bpp = parseInt(process.env.ZO_FB_BPP || sysfs(dev, 'bits_per_pixel') || '16', 10);
    this.stride = parseInt(process.env.ZO_FB_STRIDE || sysfs(dev, 'stride') || String(this.w * this.bpp / 8), 10);
    this.buf = Buffer.alloc(this.stride * this.h);
    this.fd = fs.openSync(dev, fs.existsSync(dev) ? 'r+' : 'w+');
    this.bg = [0, 0, 0];
    this.mode = o.mode || 'fill';
    this.setTint(o.tint || '#ffffff');
    this._maps = null;
  }
  setTint(hex) { this.tintHex = hex; this.tint = hexRgb(hex); this._framed = false; }
  setMode(m) { this.mode = m; this._framed = false; }
  _put(o, r, g, b) {
    if (this.bpp === 16) this.buf.writeUInt16LE(((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3), o);
    else { this.buf[o] = b; this.buf[o + 1] = g; this.buf[o + 2] = r; if (this.bpp === 32) this.buf[o + 3] = 255; }
  }
  clear(r, g, b) {
    const px = this.bpp / 8;
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) this._put(y * this.stride + x * px, r, g, b);
    this.flush();
  }
  present(canvas) {
    if (this.mode === 'fill' && (canvas.width !== this.w || canvas.height !== this.h)) this._presentFill(canvas);
    else this._presentCenter(canvas);
    this.flush();
  }
  _presentCenter(canvas) {
    const px = this.bpp / 8, cw = canvas.width, ch = canvas.height, d = canvas.data;
    const ox = Math.max(0, (this.w - cw) >> 1), oy = Math.max(0, (this.h - ch) >> 1);
    const [tr, tg, tb] = this.tint;
    if (!this._framed) { const px2 = this.bpp / 8; for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) this._put(y * this.stride + x * px2, 0, 0, 0); this._framed = true; }
    const w = Math.min(cw, this.w), h = Math.min(ch, this.h);
    for (let y = 0; y < h; y++) {
      let o = (oy + y) * this.stride + ox * px, i = y * cw * 4;
      for (let x = 0; x < w; x++, o += px, i += 4) {
        const a = d[i + 3] / 255;
        this._put(o, d[i] * a * tr / 255, d[i + 1] * a * tg / 255, d[i + 2] * a * tb / 255);
      }
    }
  }
  _presentFill(canvas) {
    const cw = canvas.width, ch = canvas.height, d = canvas.data, px = this.bpp / 8;
    if (!this._maps || this._maps.cw !== cw || this._maps.ch !== ch) this._maps = { cw, ch, x: axisMap(cw, this.w), y: axisMap(ch, this.h) };
    const X = this._maps.x, Y = this._maps.y;
    const tr = this.tint[0] / 255, tg = this.tint[1] / 255, tb = this.tint[2] / 255;
    for (let y = 0; y < this.h; y++) {
      const ra = Y.i0[y] * cw, rb = Y.i1[y] * cw, wy = Y.w0[y], wy1 = 1 - wy;
      let o = y * this.stride;
      for (let x = 0; x < this.w; x++, o += px) {
        const ca = X.i0[x], cb = X.i1[x], wx = X.w0[x], wx1 = 1 - wx;
        const p00 = (ra + ca) * 4, p01 = (ra + cb) * 4, p10 = (rb + ca) * 4, p11 = (rb + cb) * 4;
        const k00 = wy * wx * d[p00 + 3] / 255, k01 = wy * wx1 * d[p01 + 3] / 255, k10 = wy1 * wx * d[p10 + 3] / 255, k11 = wy1 * wx1 * d[p11 + 3] / 255;
        const r = d[p00] * k00 + d[p01] * k01 + d[p10] * k10 + d[p11] * k11;
        const g = d[p00 + 1] * k00 + d[p01 + 1] * k01 + d[p10 + 1] * k10 + d[p11 + 1] * k11;
        const b = d[p00 + 2] * k00 + d[p01 + 2] * k01 + d[p10 + 2] * k10 + d[p11 + 2] * k11;
        this._put(o, r * tr, g * tg, b * tb);
      }
    }
  }
  flush() { fs.writeSync(this.fd, this.buf, 0, this.buf.length, 0); }
  close() { try { fs.closeSync(this.fd); } catch (e) {} }
}

module.exports = { Framebuffer };
