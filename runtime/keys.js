'use strict';

const fs = require('fs');

const KEYMAP = {
  103: 'ArrowUp', 108: 'ArrowDown', 105: 'ArrowLeft', 106: 'ArrowRight',
  33: 'ArrowUp', 44: 'ArrowLeft', 45: 'ArrowDown', 46: 'ArrowRight',
  28: 'Enter', 1: 'Escape', 15: 'Tab', 14: 'Backspace',
  59: 'z', 60: 'x', 61: 'c', 62: 'v', 63: 'b',
  57: 'a'
};
const KEY_ESC = 1;
const EVENT_SIZE = 24;

function findKeyboard() {
  if (process.env.ZO_INPUT) return process.env.ZO_INPUT;
  try {
    const blocks = fs.readFileSync('/proc/bus/input/devices', 'utf8').split(/\n\s*\n/);
    for (const b of blocks) {
      if (!/N: Name="[^"]*tca8418/i.test(b)) continue;
      const m = b.match(/H: Handlers=.*?\b(event\d+)\b/);
      if (m) return '/dev/input/' + m[1];
    }
  } catch (e) {}
  return '/dev/input/event3';
}

function startKeys(opts) {
  const dev = findKeyboard();
  const holdMs = opts.holdMs || 2000;
  let escTimer = null;
  let left = Buffer.alloc(0);
  const onEvent = (code, value) => {
    if (code === KEY_ESC) {
      if (value === 1) { clearTimeout(escTimer); escTimer = setTimeout(() => { escTimer = null; opts.onExit(); }, holdMs); }
      if (value === 0) { clearTimeout(escTimer); escTimer = null; }
    }
    const key = KEYMAP[code];
    if (!key) { if (value === 1 && opts.onSpecial) opts.onSpecial(code); return; }
    if (value === 1 || (value === 2 && code !== KEY_ESC)) opts.send('keydown', key, value === 2);
    else if (value === 0) opts.send('keyup', key, false);
  };
  const stream = fs.createReadStream(dev, { highWaterMark: EVENT_SIZE * 16 });
  stream.on('data', chunk => {
    let buf = left.length ? Buffer.concat([left, chunk]) : chunk;
    let off = 0;
    for (; off + EVENT_SIZE <= buf.length; off += EVENT_SIZE) {
      const type = buf.readUInt16LE(off + 16), code = buf.readUInt16LE(off + 18), value = buf.readInt32LE(off + 20);
      if (type === 1) onEvent(code, value);
    }
    left = buf.subarray(off);
  });
  stream.on('error', e => { console.error('[zero-one] keyboard', dev, e.message); if (opts.onError) opts.onError(e); });
  console.log('[zero-one] keyboard', dev);
  return { dev, stop: () => stream.destroy(), inject: onEvent };
}

module.exports = { startKeys, KEYMAP };
