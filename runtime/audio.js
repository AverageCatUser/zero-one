'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn, spawnSync } = require('child_process');

const HOME = process.env.ZO_HOME || path.join(os.homedir(), 'Zero-One');
const REC_DIR = path.join(HOME, 'recordings');
const USER_SOUNDS = path.join(HOME, 'sounds');
const appSounds = () => process.env.ZO_SOUNDS || path.join(__dirname, '..', 'sounds');
const RATE = 44100, CH = 2;

function sh(cmd, args, timeout) {
  try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: timeout || 3000, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { return ''; }
}
function has(bin) { return spawnSync('sh', ['-c', 'command -v ' + bin], { stdio: 'ignore' }).status === 0; }

let cardCache = null;
function card() {
  if (cardCache && Date.now() - cardCache.at < 30000) return cardCache.v;
  let v = null;
  const env = process.env.ZO_AUDIO_CARD;
  for (const line of sh('aplay', ['-l']).split('\n')) {
    const m = line.match(/^card (\d+): (\S+) \[([^\]]+)\], device (\d+)/);
    if (!m) continue;
    if (env ? (m[1] === env || m[2] === env) : !/hdmi|vc4/i.test(m[2] + m[3])) { v = { index: m[1], id: m[2], name: m[3], device: m[4] }; break; }
  }
  cardCache = { at: Date.now(), v };
  return v;
}
function dev() { const c = card(); return c ? 'plughw:' + c.index + ',' + c.device : 'default'; }

let ctlCache = null;
function controls() {
  const c = card();
  if (!c) return { play: [], cap: [] };
  if (ctlCache && ctlCache.card === c.index) return ctlCache;
  const play = [], cap = [];
  const blocks = sh('amixer', ['-c', c.index, 'scontents']).split(/(?=Simple mixer control )/);
  for (const b of blocks) {
    const m = b.match(/Simple mixer control '([^']+)',(\d+)/);
    if (!m) continue;
    const caps = (b.match(/Capabilities:(.*)/) || [, ''])[1];
    if (/\bpvolume\b|\bvolume\b/.test(caps) && !/capture|adc|mic|alc|input/i.test(m[1])) play.push(m[1]);
    if (/\bcvolume\b/.test(caps) || /capture|adc|mic|pga/i.test(m[1]) && /volume/.test(caps)) cap.push(m[1]);
  }
  const rank = (list, prefs) => list.sort((a, b) => {
    const ia = prefs.findIndex(p => p.test(a)), ib = prefs.findIndex(p => p.test(b));
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  ctlCache = { card: c.index, play: rank(play, [/speaker/i, /master/i, /dac/i, /playback/i, /digital/i, /headphone/i]), cap: rank(cap, [/capture/i, /adc/i, /mic/i, /pga/i]) };
  return ctlCache;
}
function readPct(ctl) {
  const c = card();
  const out = sh('amixer', ['-c', c.index, 'sget', ctl]);
  const m = out.match(/\[(\d+)%\]/);
  return { pct: m ? parseInt(m[1], 10) : null, muted: /\[off\]/.test(out) };
}
function speakerCtl() { const p = controls().play; return p.find(x => /speaker/i.test(x)) || p[0] || null; }
function headphoneCtl() { const p = controls().play; return p.find(x => /headphone/i.test(x)) || speakerCtl(); }

function getVolume() {
  const r = { speaker: null, headphone: null, speakerMuted: false, headphoneMuted: false };
  if (!card()) return r;
  const s = speakerCtl(), h = headphoneCtl();
  if (s) { const v = readPct(s); r.speaker = v.pct; r.speakerMuted = v.muted; }
  if (h) { const v = readPct(h); r.headphone = v.pct; r.headphoneMuted = v.muted; }
  return r;
}
function setVolume(control, pct) {
  if (!card()) return { success: false, error: 'No audio card' };
  const ctl = /head/i.test(control) ? headphoneCtl() : speakerCtl();
  if (!ctl) return { success: false, error: 'No volume control' };
  pct = Math.max(0, Math.min(100, parseInt(pct, 10) || 0));
  const ok = spawnSync('amixer', ['-q', '-c', card().index, 'sset', ctl, pct + '%', pct === 0 ? 'mute' : 'unmute'], { stdio: 'ignore', timeout: 2000 }).status === 0
    || spawnSync('amixer', ['-q', '-c', card().index, 'sset', ctl, pct + '%'], { stdio: 'ignore', timeout: 2000 }).status === 0;
  return ok ? { success: true, volume: pct, muted: pct === 0 } : { success: false, error: 'amixer failed' };
}
function getDevices() {
  const devices = [];
  for (const line of sh('aplay', ['-l']).split('\n')) {
    const m = line.match(/^card (\d+): (\S+) \[([^\]]+)\], device (\d+): (.+)/);
    if (m) devices.push({ name: 'hw:' + m[1] + ',' + m[4], cardName: m[2], description: m[3], device: m[4], detail: m[5] });
  }
  const c = card();
  return { devices, defaultDevice: c ? 'hw:' + c.index + ',' + c.device : null };
}
function getOutputs() {
  const c = card();
  const d = c ? 'hw:' + c.index + ',' + c.device : null;
  return { outputs: d ? [{ id: 'speaker', label: 'Speaker', device: d }, { id: 'headphone', label: 'Headphone', device: d }] : [], current: 'speaker' };
}

let player = null;
function killPlayer() {
  if (!player) return;
  const p = player;
  player = null;
  try { if (p.paused) p.proc.kill('SIGCONT'); p.proc.kill('SIGKILL'); } catch (e) {}
}

function soundDirs() { return [USER_SOUNDS, appSounds()]; }
function getSoundFiles() {
  const set = new Set();
  for (const d of soundDirs()) { try { for (const f of fs.readdirSync(d)) if (/\.wav$/i.test(f)) set.add(f); } catch (e) {} }
  return Array.from(set).sort();
}
function playSound(file) {
  if (typeof file !== 'string' || /[\/\\]/.test(file)) return { success: false, error: 'Invalid filename' };
  const full = soundDirs().map(d => path.join(d, file)).find(p => fs.existsSync(p));
  if (!full) return { success: false, error: 'File not found' };
  stopAll();
  const proc = spawn('aplay', ['-q', '-D', dev(), full], { stdio: 'ignore' });
  const me = { kind: 'sound', proc, file };
  player = me;
  proc.on('exit', () => { if (player === me) player = null; });
  return { success: true, file };
}

let radioPlaying = false;
function radioStatus() { return { mpg123Installed: has('mpg123'), playing: radioPlaying && !!player && player.kind === 'radio' }; }
function radioPlay(url) {
  if (!/^https?:\/\//.test(String(url || ''))) return { success: false, error: 'Invalid URL' };
  if (!has('mpg123')) return { success: false, error: 'mpg123 not installed' };
  stopAll();
  const proc = spawn('mpg123', ['-q', '-o', 'alsa', '-a', dev(), String(url)], { stdio: 'ignore' });
  const me = { kind: 'radio', proc };
  player = me;
  radioPlaying = true;
  proc.on('exit', () => { if (player === me) { player = null; radioPlaying = false; } });
  return { success: true };
}
function radioInstall() {
  const r = spawnSync('sudo', ['-n', 'apt-get', 'install', '-y', '--no-install-recommends', 'mpg123'], { encoding: 'utf8', timeout: 180000, env: Object.assign({}, process.env, { DEBIAN_FRONTEND: 'noninteractive' }) });
  return { success: r.status === 0, output: String((r.stdout || '') + (r.stderr || '')).slice(-1000) };
}

const subs = new Set();
let lvlL = 0, lvlR = 0, lastEmit = 0, monitorWanted = false;
let cap = null;
let rec = null;

function wavHeader(dataBytes) {
  const b = Buffer.alloc(44);
  b.write('RIFF', 0); b.writeUInt32LE(36 + dataBytes, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(CH, 22); b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * CH * 2, 28); b.writeUInt16LE(CH * 2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(dataBytes, 40);
  return b;
}

function ensureCapture() {
  if (cap) return true;
  if (!card()) return false;
  if (player) stopAll();
  const proc = spawn('arecord', ['-q', '-D', dev(), '-f', 'S16_LE', '-r', String(RATE), '-c', String(CH), '-t', 'raw'], { stdio: ['ignore', 'pipe', 'ignore'] });
  cap = proc;
  let odd = null;
  proc.stdout.on('data', chunk => {
    if (odd) { chunk = Buffer.concat([odd, chunk]); odd = null; }
    const usable = chunk.length - (chunk.length % 4);
    if (usable < chunk.length) odd = chunk.subarray(usable);
    const data = chunk.subarray(0, usable);
    let pl = 0, pr = 0;
    for (let i = 0; i < data.length; i += 16) {
      const l = Math.abs(data.readInt16LE(i)), r = Math.abs(data.readInt16LE(i + 2));
      if (l > pl) pl = l; if (r > pr) pr = r;
    }
    lvlL = Math.round(pl * 100 / 32767); lvlR = Math.round(pr * 100 / 32767);
    if (rec && !rec.paused && rec.fd !== null) { fs.writeSync(rec.fd, data); rec.bytes += data.length; }
    const now = Date.now();
    if (subs.size && now - lastEmit > 66) {
      lastEmit = now;
      const msg = JSON.stringify({ left: lvlL, right: lvlR });
      for (const s of subs) s('message', msg);
    }
  });
  proc.on('exit', () => { if (cap === proc) { cap = null; lvlL = lvlR = 0; if (rec) finishRecording(); } });
  return true;
}
function maybeStopCapture() {
  if (cap && !rec && !monitorWanted && subs.size === 0) { const p = cap; cap = null; try { p.kill('SIGTERM'); } catch (e) {} lvlL = lvlR = 0; }
}

function safeName(n) { return String(n || '').replace(/[^A-Za-z0-9 _.-]/g, '').trim().slice(0, 60); }
function recStart(format, name) {
  if (rec) return { success: false, error: 'Already recording' };
  if ((format || 'wav') !== 'wav') return { success: false, error: (format || '') + ' not supported', missingFormat: format, missingPackage: format === 'mp3' ? 'lame' : 'vorbis-tools' };
  fs.mkdirSync(REC_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  let base = safeName(name) || ('Recording ' + stamp);
  let file = base + '.wav', n = 2;
  while (fs.existsSync(path.join(REC_DIR, file))) file = base + ' ' + (n++) + '.wav';
  const full = path.join(REC_DIR, file);
  const fd = fs.openSync(full, 'w');
  fs.writeSync(fd, wavHeader(0));
  rec = { file, full, fd, bytes: 0, startedAt: Date.now(), pausedAt: 0, pausedTotal: 0, paused: false, format: 'wav' };
  if (!ensureCapture()) { fs.closeSync(fd); fs.unlinkSync(full); rec = null; return { success: false, error: 'No microphone' }; }
  return { success: true, file, format: 'wav' };
}
function finishRecording() {
  if (!rec) return null;
  const r = rec;
  rec = null;
  try { fs.writeSync(r.fd, wavHeader(r.bytes), 0, 44, 0); fs.closeSync(r.fd); } catch (e) {}
  return r.file;
}
function recStop() {
  const file = finishRecording();
  maybeStopCapture();
  return { success: true, recording: false, file };
}
function recPause() { if (!rec || rec.paused) return { success: !!rec }; rec.paused = true; rec.pausedAt = Date.now(); return { success: true }; }
function recResume() { if (!rec || !rec.paused) return { success: !!rec }; rec.pausedTotal += Date.now() - rec.pausedAt; rec.paused = false; return { success: true }; }
function recStatus() {
  const st = { recording: !!rec, paused: !!(rec && rec.paused) };
  if (rec) {
    st.file = rec.file; st.format = rec.format; st.bytes = rec.bytes + 44;
    st.elapsedMs = (rec.paused ? rec.pausedAt : Date.now()) - rec.startedAt - rec.pausedTotal;
  }
  try { fs.mkdirSync(REC_DIR, { recursive: true }); const sf = fs.statfsSync(REC_DIR); st.freeBytes = sf.bavail * sf.bsize; st.totalBytes = sf.blocks * sf.bsize; } catch (e) {}
  return st;
}
function wavInfo(full) {
  try {
    const fd = fs.openSync(full, 'r'), h = Buffer.alloc(44);
    fs.readSync(fd, h, 0, 44, 0); fs.closeSync(fd);
    const ch = h.readUInt16LE(22), rate = h.readUInt32LE(24), bits = h.readUInt16LE(34);
    const size = fs.statSync(full).size - 44;
    return { ch, rate, bits, dataBytes: size, durationMs: Math.round(size / (rate * ch * bits / 8) * 1000) };
  } catch (e) { return null; }
}
function recList() {
  const files = [];
  try {
    for (const f of fs.readdirSync(REC_DIR)) {
      if (!/\.wav$/i.test(f)) continue;
      const full = path.join(REC_DIR, f), st = fs.statSync(full), w = wavInfo(full);
      files.push({ name: f, size: st.size, mtime: st.mtimeMs, durationMs: w ? w.durationMs : 0 });
    }
  } catch (e) {}
  files.sort((a, b) => b.mtime - a.mtime);
  return { files, folderPath: REC_DIR };
}
function validRec(file) { return typeof file === 'string' && !/[\/\\]/.test(file) && fs.existsSync(path.join(REC_DIR, file)); }
function recDelete(file) {
  if (!validRec(file)) return { success: false, error: 'File not found' };
  if (player && player.file === file) stopAll();
  fs.unlinkSync(path.join(REC_DIR, file));
  return { success: true };
}
function recRename(file, newName) {
  if (!validRec(file)) return { success: false, error: 'File not found' };
  const base = safeName(String(newName || '').replace(/\.wav$/i, ''));
  if (!base) return { success: false, error: 'Invalid name' };
  const to = base + '.wav';
  if (to !== file && fs.existsSync(path.join(REC_DIR, to))) return { success: false, error: 'duplicate' };
  if (rec && rec.file === file) return { success: false, error: 'Recording in progress' };
  if (to === file) return { success: true, file, unchanged: true };
  fs.renameSync(path.join(REC_DIR, file), path.join(REC_DIR, to));
  return { success: true, file: to, name: to };
}
function recPlay(file, positionMs) {
  if (!validRec(file)) return { success: false, error: 'File not found' };
  const full = path.join(REC_DIR, file), w = wavInfo(full);
  if (!w) return { success: false, error: 'Bad file' };
  stopAll();
  if (cap) { const p = cap; cap = null; try { p.kill('SIGTERM'); } catch (e) {} }
  const bpms = w.rate * w.ch * w.bits / 8 / 1000;
  const startMs = Math.max(0, Math.min(w.durationMs, Number(positionMs) || 0));
  let offset = 44 + Math.floor(startMs * bpms / (w.ch * w.bits / 8)) * (w.ch * w.bits / 8);
  const proc = spawn('aplay', ['-q', '-D', dev(), '-t', 'raw', '-f', w.bits === 8 ? 'U8' : 'S16_LE', '-r', String(w.rate), '-c', String(w.ch)], { stdio: ['pipe', 'ignore', 'ignore'] });
  const stream = fs.createReadStream(full, { start: offset });
  stream.pipe(proc.stdin);
  proc.stdin.on('error', () => {});
  const me = { kind: 'rec', proc, file, durationMs: w.durationMs, startMs, startedAt: Date.now(), paused: false, pausedAt: 0, pausedTotal: 0, stream };
  player = me;
  proc.on('exit', () => { stream.destroy(); if (player === me) player = null; });
  return { success: true, file, durationMs: w.durationMs };
}
function playPos(p) { return Math.min(p.durationMs, p.startMs + ((p.paused ? p.pausedAt : Date.now()) - p.startedAt - p.pausedTotal)); }
function playStatus() {
  const p = player && player.kind === 'rec' ? player : null;
  if (!p) return { file: null, playing: false, paused: false, positionMs: 0, durationMs: 0 };
  return { file: p.file, playing: true, paused: p.paused, positionMs: Math.round(playPos(p)), durationMs: p.durationMs };
}
function playPause() { const p = player; if (!p || p.kind !== 'rec' || p.paused) return { success: false }; p.proc.kill('SIGSTOP'); p.paused = true; p.pausedAt = Date.now(); return { success: true }; }
function playResume() { const p = player; if (!p || p.kind !== 'rec' || !p.paused) return { success: false }; p.proc.kill('SIGCONT'); p.pausedTotal += Date.now() - p.pausedAt; p.paused = false; return { success: true }; }
function playSeek(delta) {
  const p = player;
  if (!p || p.kind !== 'rec') return { success: false };
  const wasPaused = p.paused, pos = playPos(p) + (Number(delta) || 0);
  const r = recPlay(p.file, Math.max(0, pos));
  if (wasPaused && r.success) playPause();
  return r;
}

function stopAll() {
  killPlayer();
  radioPlaying = false;
}

function subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); maybeStopCapture(); }; }
function monitorStart() { monitorWanted = true; return { success: ensureCapture() }; }
function monitorStop() { monitorWanted = false; maybeStopCapture(); return { success: true }; }
function inputSource() { return { source: 'builtin', cardPresent: !!card() }; }
function inputGain() {
  const c = controls().cap[0];
  if (!card() || !c) return { db: 0, min: -20, max: 40 };
  const v = readPct(c);
  return { db: v.pct === null ? 0 : Math.round(-20 + v.pct * 0.6), min: -20, max: 40 };
}
function setInputGain(db) {
  const c = controls().cap[0];
  if (!card() || !c) return { success: false, error: 'No capture control' };
  const pct = Math.round((Math.max(-20, Math.min(40, Number(db) || 0)) + 20) / 0.6);
  spawnSync('amixer', ['-q', '-c', card().index, 'sset', c, pct + '%'], { stdio: 'ignore', timeout: 2000 });
  return { success: true, db: Number(db) || 0 };
}
function shutdown() { stopAll(); if (rec) finishRecording(); if (cap) { try { cap.kill('SIGTERM'); } catch (e) {} cap = null; } }

module.exports = {
  getVolume, setVolume, getDevices, getOutputs, getSoundFiles, playSound, stopAll,
  radioStatus, radioPlay, radioInstall,
  recStart, recStop, recPause, recResume, recStatus, recList, recDelete, recRename, recPlay,
  playStatus, playPause, playResume, playSeek,
  subscribe, monitorStart, monitorStop, inputSource, inputGain, setInputGain, shutdown, has
};
