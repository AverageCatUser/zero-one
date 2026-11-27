'use strict';

const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const DIR = process.env.ZO_SPLASH || path.join(__dirname, '..', 'splash');
const cache = {};

function load(name) {
  if (!cache[name]) {
    const png = PNG.sync.read(fs.readFileSync(path.join(DIR, name + '.png')));
    cache[name] = { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) };
  }
  return cache[name];
}

function show(fb, name, phase) {
  if (!fb) return;
  let img;
  try { img = load(name); } catch (e) { return; }
  const frame = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
  if (typeof phase === 'number') {
    const x0 = 42, x1 = 278, y0 = 122, y1 = 131, bw = 50;
    const pos = x0 + Math.round(((Math.sin(phase) + 1) / 2) * (x1 - x0 - bw));
    for (let y = y0; y < y1; y++) for (let x = pos; x < pos + bw; x++) {
      const i = (y * frame.width + x) * 4;
      frame.data[i] = frame.data[i + 1] = frame.data[i + 2] = 0;
      frame.data[i + 3] = 255;
    }
  }
  fb.present(frame);
}

module.exports = { show };
