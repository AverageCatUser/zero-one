'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const { Canvas } = require('./canvas2d');
const { createWindow } = require('./dom');
const api = require('./api');
const { Framebuffer } = require('./fb');
const { startKeys } = require('./keys');

const fetcher = require('./fetcher');
const splashScreen = require('./splash');

function resolveUi() {
  if (process.env.ZO_UI) return process.env.ZO_UI;
  const bundled = path.join(__dirname, '..', 'ui');
  if (fs.existsSync(path.join(bundled, 'index.html'))) return bundled;
  const got = fetcher.installed();
  return got ? path.join(got, 'fake-flipctl2') : null;
}
const FB_DEV = process.env.ZO_FB || '/dev/fb0';
const EXIT_CMD = process.env.ZO_EXIT_CMD || '';
const SKIP = new Set(['js/debug_config.js']);
const CONFIG = process.env.ZO_CONFIG || path.join(os.homedir(), '.config', 'zero-one', 'display.json');
const TINTS = ['#FF8200', '#FFFFFF', '#33FF66'];
const KEY_F6 = 64, KEY_F7 = 65;

function loadSettings() {
  const def = { mode: process.env.ZO_SCALE || 'fill', tint: process.env.ZO_TINT || '#FF8200' };
  try { return Object.assign(def, JSON.parse(fs.readFileSync(CONFIG, 'utf8'))); } catch (e) { return def; }
}
function saveSettings(s) {
  try { fs.mkdirSync(path.dirname(CONFIG), { recursive: true }); fs.writeFileSync(CONFIG, JSON.stringify(s)); } catch (e) {}
}

function scriptList(root) {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const out = [];
  const re = /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  let m;
  while ((m = re.exec(html))) out.push(m[1].split('?')[0].replace(/^\.?\//, ''));
  return out;
}

function boot(opts) {
  const o = opts || {};
  const ROOT = o.root || resolveUi();
  const screen = new Canvas(256, 144);
  const fb = o.fb === undefined ? new Framebuffer(FB_DEV) : o.fb;
  let shown = -1;
  const settings = loadSettings();
  if (fb && fb.setMode) { fb.setMode(settings.mode); fb.setTint(settings.tint); }
  let exiting = false;
  const present = force => {
    if (!fb || (exiting && force !== true) || screen.version === shown) return;
    shown = screen.version;
    fb.present(screen);
    if (o.onPresent) o.onPresent(screen);
  };
  if (!o.noApi) api.start();
  const win = createWindow({ root: ROOT, screen, api, frameMs: o.frameMs || parseInt(process.env.ZO_FRAME_MS || '33', 10), onFrame: present });
  for (const t of [win, win.document]) {
    for (const k of ['addEventListener', 'removeEventListener', 'dispatchEvent']) t[k] = t[k].bind(t);
  }
  const ctx = vm.createContext(win);
  for (const rel of scriptList(ROOT)) {
    if (SKIP.has(rel)) continue;
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) { console.warn('[zero-one] missing script', rel); continue; }
    try { vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: rel }); }
    catch (e) { console.error('[zero-one] script failed', rel, e && e.stack || e); }
  }
  const splash = text => {
    try {
      vm.runInContext('(function(t){var c=document.getElementById("screen").getContext("2d");c.setTransform(1,0,0,1,0,0);c.globalAlpha=1;c.fillStyle="#fff";c.fillRect(0,0,256,144);var F=typeof HaxrCorp4090FlipCTL!=="undefined"?HaxrCorp4090FlipCTL:BitmapFont;var w=F.textWidth(t);F.draw(c,t,Math.round((256-w)/2),66,"#000");})', ctx)(text);
      present(true);
    } catch (e) {}
  };
  const exitToStock = text => {
    if (exiting) return;
    splash(typeof text === 'string' ? text : 'Back to CardputerZero...');
    exiting = true;
    if (EXIT_CMD) {
      const p = spawn('/bin/sh', ['-c', EXIT_CMD], { detached: true, stdio: 'ignore' });
      p.unref();
      setTimeout(() => process.exit(0), 8000);
    } else if (!o.noExit) {
      setTimeout(() => process.exit(0), 300);
    }
    if (o.onExit) o.onExit();
  };
  const onSpecial = code => {
    if (!fb || !fb.setMode) return;
    if (code === KEY_F6) settings.mode = settings.mode === 'fill' ? 'pixel' : 'fill';
    else if (code === KEY_F7) settings.tint = TINTS[(TINTS.indexOf(String(settings.tint).toUpperCase()) + 1) % TINTS.length];
    else return;
    fb.setMode(settings.mode);
    fb.setTint(settings.tint);
    saveSettings(settings);
    shown = -1;
    present();
  };
  api.setHooks({ switchToStock: exitToStock });
  const swallow = new Set();
  const keyOpts = o.keyOpts || {};
  keyOpts.send = (type, key, rep) => { if (type === 'keydown' && !rep && api.onKey && api.onKey()) { swallow.add(key); return; } if (type === 'keyup' && swallow.delete(key)) return; win._sendKey(type, key, rep); };
  keyOpts.onExit = () => exitToStock();
  keyOpts.onSpecial = onSpecial;
  const keys = o.noKeys || o.keyOpts ? null : startKeys(keyOpts);
  const shutdown = () => { api.stop(); if (fb) { try { fb.clear(0, 0, 0); fb.close(); } catch (e) {} } process.exit(0); };
  if (!o.noSignals) {
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
    process.on('uncaughtException', e => console.error('[zero-one] uncaught', e && e.stack || e));
    process.on('unhandledRejection', e => console.error('[zero-one] rejection', e && e.stack || e));
  }
  return { win, ctx, screen, fb, keys, exitToStock, present, api, onSpecial, settings };
}

async function main() {
  const fb = new Framebuffer(FB_DEV);
  const settings = loadSettings();
  fb.setMode(settings.mode);
  fb.setTint(settings.tint);
  const keyOpts = { send() {}, onSpecial: null, onExit: () => { splashScreen.show(fb, 'back'); setTimeout(() => process.exit(0), 300); } };
  startKeys(keyOpts);
  process.on('SIGTERM', () => process.exit(0));
  let root = resolveUi();
  if (!root) {
    let phase = 0, state = 'download';
    const anim = setInterval(() => { phase += 0.25; splashScreen.show(fb, state, state === 'download' ? phase : undefined); }, 66);
    for (;;) {
      state = 'download';
      const r = await fetcher.download();
      if (r.ok) { root = path.join(r.dir, 'fake-flipctl2'); break; }
      console.error('[zero-one] download failed', r.err);
      state = r.offline ? 'offline' : 'failed';
      await new Promise(res => setTimeout(res, 10000));
    }
    clearInterval(anim);
  }
  if (!process.env.ZO_SOUNDS) {
    const snd = path.join(root, '..', 'sound', 'audio_files');
    if (fs.existsSync(snd)) process.env.ZO_SOUNDS = snd;
  }
  process.removeAllListeners('SIGTERM');
  console.log('[zero-one] ui', root, 'fb', FB_DEV);
  boot({ root, fb, keyOpts });
}

if (require.main === module) main();

module.exports = { boot, scriptList, main, resolveUi };
