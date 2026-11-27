'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const audio = require('./audio');

const PSU = process.env.ZO_PSU || '/sys/class/power_supply/bq27220-0';
const BACKLIGHT = process.env.ZO_BACKLIGHT || '/sys/class/backlight/backlight';
const BOOT_ID = Date.now().toString(36);

function run(cmd, args, timeout) {
  return new Promise(res => {
    execFile(cmd, args, { encoding: 'utf8', timeout: timeout || 3000 }, (err, stdout) => res(err ? null : stdout));
  });
}
function readStr(p) { try { return fs.readFileSync(p, 'utf8').trim(); } catch (e) { return null; } }
function readInt(p) { const s = readStr(p); if (s === null) return null; const n = parseInt(s, 10); return Number.isNaN(n) ? null : n; }
function splitNm(line) { return line.replace(/\\:/g, '\x01').split(':').map(p => p.replace(/\x01/g, ':')); }

function power() {
  if (!fs.existsSync(PSU)) return { available: false };
  const v = readInt(PSU + '/voltage_now'), i = readInt(PSU + '/current_now'), p = readInt(PSU + '/power_avg');
  const cn = readInt(PSU + '/charge_now'), cf = readInt(PSU + '/charge_full');
  let status = readStr(PSU + '/status');
  if (status === 'Discharging' && i !== null && i > 0) status = 'Charging';
  return {
    available: true,
    status,
    capacity: readInt(PSU + '/capacity'),
    voltage: v !== null ? +(v / 1e6).toFixed(3) : null,
    current: i !== null ? +(i / 1e6).toFixed(3) : null,
    power: p !== null ? +(Math.abs(p) / 1e6).toFixed(3) : (v !== null && i !== null ? +(Math.abs(v * i) / 1e12).toFixed(3) : null),
    chargeNow: cn !== null ? +(cn / 1e6).toFixed(3) : null,
    chargeFull: cf !== null ? +(cf / 1e6).toFixed(3) : null,
    timeToEmpty: readInt(PSU + '/time_to_empty_now'),
    timeToFull: readInt(PSU + '/time_to_full_now'),
    temp: readInt(PSU + '/temp')
  };
}

const cache = {
  wifi: { connected: false, quality: 0, ssid: '', iface: '', ip4: [], ip6: [] },
  wifiScan: { ready: false, networks: [] },
  wifiPower: { enabled: true },
  airplane: { enabled: false },
  ethernet: [],
  routing: [],
  disk: { device: '/', mounted: false }
};

async function deviceShow(name) {
  const out = await run('nmcli', ['-t', 'device', 'show', name]);
  const info = { state: null, ip4: [], ip6: [], gateway4: null, gateway6: null, dns: [] };
  if (!out) return info;
  for (const line of out.split('\n')) {
    const parts = line.split(':');
    const k = parts[0], v = parts.slice(1).join(':');
    if (k === 'GENERAL.STATE') info.state = v;
    else if (/^IP4\.ADDRESS/.test(k)) info.ip4.push(v);
    else if (/^IP6\.ADDRESS/.test(k)) info.ip6.push(v);
    else if (k === 'IP4.GATEWAY') info.gateway4 = v || null;
    else if (k === 'IP6.GATEWAY') info.gateway6 = v || null;
    else if (/^IP4\.DNS/.test(k)) info.dns.push(v);
  }
  return info;
}

async function refreshNet() {
  const devs = await run('nmcli', ['-t', '-f', 'DEVICE,TYPE,STATE,CONNECTION', 'device']);
  const radio = await run('nmcli', ['-t', '-f', 'WIFI,WWAN', 'radio']);
  if (radio) {
    const p = radio.split('\n').find(Boolean).split(':');
    cache.wifiPower = { enabled: p[0] === 'enabled' };
    cache.airplane = { enabled: p[0] === 'disabled' && (p[1] || 'disabled') === 'disabled' };
  }
  if (!devs) return;
  const rows = devs.split('\n').filter(Boolean).map(splitNm);
  const wifiRow = rows.find(r => r[1] === 'wifi' && r[2] === 'connected');
  if (wifiRow) {
    const iface = wifiRow[0];
    let ssid = wifiRow[3] || '', quality = 0;
    const link = await run('iw', ['dev', iface, 'link'], 1500);
    if (link) {
      const s = link.match(/SSID:\s*(.+)/); if (s) ssid = s[1].trim();
      const g = link.match(/signal:\s*(-?\d+)\s*dBm/); if (g) quality = Math.max(0, Math.min(100, 2 * (parseInt(g[1], 10) + 100)));
    }
    if (!quality) {
      const list = await run('nmcli', ['-t', '-f', 'IN-USE,SIGNAL', 'dev', 'wifi', 'list', '--rescan', 'no']);
      const cur = list && list.split('\n').find(l => l[0] === '*');
      if (cur) quality = parseInt(splitNm(cur)[1], 10) || 0;
    }
    const d = await deviceShow(iface);
    cache.wifi = { connected: true, quality, ssid, iface, ip4: d.ip4, ip6: d.ip6 };
  } else {
    cache.wifi = { connected: false, quality: 0, ssid: '', iface: '', ip4: [], ip6: [] };
  }
  const eth = [];
  for (const r of rows.filter(r => r[1] === 'ethernet')) {
    const name = r[0];
    const d = await deviceShow(name);
    const carrier = readInt('/sys/class/net/' + name + '/carrier');
    eth.push({
      name, state: carrier === 0 ? 'disconnected (no carrier)' : (d.state || r[2]),
      ip4: d.ip4, ip6: d.ip6, gateway4: d.gateway4, gateway6: d.gateway6, dns: d.dns,
      speed: readInt('/sys/class/net/' + name + '/speed') > 0 ? readInt('/sys/class/net/' + name + '/speed') + 'Mb/s' : null,
      rxBytes: readInt('/sys/class/net/' + name + '/statistics/rx_bytes'),
      txBytes: readInt('/sys/class/net/' + name + '/statistics/tx_bytes'),
      ipv4Method: null
    });
  }
  cache.ethernet = eth;
}

async function refreshRouting() {
  const routes = [];
  for (const fam of ['-4', '-6']) {
    const out = await run('ip', [fam, 'route', 'show', 'default'], 2000);
    if (!out) continue;
    for (const line of out.split('\n')) {
      const m = line.match(/default via (\S+) dev (\S+)(?:.*?metric (\d+))?/);
      if (m) routes.push({ family: fam === '-4' ? 'IPv4' : 'IPv6', gateway: m[1], dev: m[2], metric: m[3] ? parseInt(m[3], 10) : null });
    }
  }
  cache.routing = routes;
}

async function refreshDisk() {
  const out = await run('df', ['-k', '/']);
  if (!out) return;
  const l = out.trim().split('\n')[1];
  if (!l) return;
  const p = l.trim().split(/\s+/);
  cache.disk = { device: p[0], mounted: true, totalGB: +(parseInt(p[1], 10) / 1048576).toFixed(1), usedGB: +(parseInt(p[2], 10) / 1048576).toFixed(1) };
}

async function refreshScan() {
  const out = await run('nmcli', ['-t', '-f', 'SSID,SIGNAL,SECURITY', 'device', 'wifi', 'list'], 6000);
  if (!out) return;
  const by = {}, nets = [];
  for (const line of out.split('\n')) {
    if (!line) continue;
    const [ssid, sig, security] = splitNm(line);
    if (!ssid) continue;
    const signal = parseInt(sig, 10) || 0;
    if (by[ssid]) { if (signal > by[ssid].signal) Object.assign(by[ssid], { signal, security: security || '' }); continue; }
    by[ssid] = { ssid, signal, security: security || '' };
    nets.push(by[ssid]);
  }
  nets.sort((a, b) => b.signal - a.signal);
  cache.wifiScan = { ready: true, networks: nets };
}

const bl = { level: null, timeout: 0, control: 0, off: false, lastKey: Date.now() };
function blMax() { return readInt(BACKLIGHT + '/max_brightness') || 255; }
function blWrite(raw) {
  try { fs.writeFileSync(BACKLIGHT + '/brightness', String(raw)); return true; } catch (e) {}
  const r = require('child_process').spawnSync('sudo', ['-n', 'tee', BACKLIGHT + '/brightness'], { input: String(raw), stdio: ['pipe', 'ignore', 'ignore'], timeout: 2000 });
  return r.status === 0;
}
function blLevel() {
  if (bl.level === null) { const b = readInt(BACKLIGHT + '/brightness'); bl.level = b ? Math.max(1, Math.round(b * 255 / blMax())) : 255; }
  return bl.level;
}
function backlight() {
  if (readInt(BACKLIGHT + '/max_brightness') === null) return { ok: false, error: 'no backlight' };
  return { ok: true, level: blLevel(), timeout: bl.timeout, control: bl.control, on: !bl.off };
}
function backlightPost(d) {
  if (readInt(BACKLIGHT + '/max_brightness') === null) return { ok: false, error: 'no backlight' };
  let ok = true;
  if (d.action === 'off') { ok = blWrite(0); bl.off = ok; }
  else if (d.action === 'on' || d.action === 'always-on') { ok = blWrite(Math.max(1, Math.round(blLevel() * blMax() / 255))); bl.off = false; bl.control = d.action === 'always-on' ? 1 : 0; }
  else if (typeof d.level === 'number') { bl.level = Math.max(1, Math.min(255, Math.round(d.level))); ok = blWrite(Math.max(1, Math.round(bl.level * blMax() / 255))); bl.off = false; }
  else if (typeof d.timeout === 'number') { bl.timeout = Math.max(0, Math.round(d.timeout)); bl.lastKey = Date.now(); }
  else return { ok: false, error: 'Invalid request' };
  return ok ? backlight() : { ok: false, error: 'cannot write backlight' };
}
function onKey() {
  bl.lastKey = Date.now();
  if (bl.off) { blWrite(Math.max(1, Math.round(blLevel() * blMax() / 255))); bl.off = false; return true; }
  return false;
}
function idleTick() {
  if (!bl.off && bl.timeout > 0 && bl.control !== 1 && Date.now() - bl.lastKey > bl.timeout * 100) { if (blWrite(0)) bl.off = true; }
}

function nmFields(out) {
  const f = {};
  for (const line of (out || '').split('\n')) { const i = line.indexOf(':'); if (i > 0) f[line.slice(0, i)] = line.slice(i + 1).replace(/\\:/g, ':'); }
  return f;
}
async function wifiSaved() {
  const out = await run('nmcli', ['-t', '-f', 'NAME,TYPE', 'connection', 'show'], 4000);
  if (!out) return { networks: [] };
  const names = out.split('\n').filter(Boolean).map(splitNm).filter(p => p[1] === '802-11-wireless').map(p => p[0]);
  const nets = [];
  for (const name of names) {
    const f = nmFields(await run('nmcli', ['-t', 'connection', 'show', name], 3000));
    const ts = parseInt(f['connection.timestamp'] || '0', 10);
    nets.push({ name, ssid: f['802-11-wireless.ssid'] || name, security: f['802-11-wireless-security.key-mgmt'] || '', autoconnect: (f['connection.autoconnect'] || '').toLowerCase() === 'yes', lastConnected: ts > 0 ? ts : null });
  }
  nets.sort((a, b) => (b.lastConnected || 0) - (a.lastConnected || 0) || a.name.localeCompare(b.name));
  return { networks: nets };
}
function nm(args, timeout) {
  return new Promise(res => execFile('nmcli', args, { encoding: 'utf8', timeout }, (err, stdout, stderr) => res(err ? { ok: false, error: String(stderr || err.message).trim() } : { ok: true, output: String(stdout).trim() })));
}

let timers = [];
function start() {
  const loop = (fn, ms) => { const tick = () => fn().catch(() => {}); tick(); timers.push(setInterval(tick, ms)); };
  loop(refreshNet, 3000);
  loop(refreshRouting, 5000);
  loop(refreshDisk, 30000);
  loop(refreshScan, 15000);
  timers.push(setInterval(idleTick, 1000));
}
function stop() { timers.forEach(clearInterval); timers = []; audio.shutdown(); }

const json = (o, s) => ({ status: s || 200, body: JSON.stringify(o) });
const hooks = {};
function setHooks(h) { Object.assign(hooks, h); }
const PROFILES = [
  { name: '@Zero-One', booted: true, lastUsed: 'now', origin: '', autoBoot: false },
  { name: '@M5Stack UI', booted: false, lastUsed: '', origin: '@Desktop_1_stock', autoBoot: false }
];

async function handle(method, url, body) {
  const u = new URL(url, 'http://localhost');
  const p = u.pathname;
  if (!p.startsWith('/api/')) return { status: 404, body: '' };
  if (method === 'GET') {
    switch (p) {
      case '/api/version': return json({ id: BOOT_ID });
      case '/api/power': return json(power());
      case '/api/battery/temp': { const t = readInt(PSU + '/temp'); return json({ tempC: t !== null ? t / 10 : null }); }
      case '/api/modem': return json({ available: false });
      case '/api/wifi': return json(cache.wifi);
      case '/api/wifi/scan': return json(cache.wifiScan);
      case '/api/wifi/power': return json(cache.wifiPower);
      case '/api/airplane': return json(cache.airplane);
      case '/api/ethernet': return json(cache.ethernet);
      case '/api/routing': return json(cache.routing);
      case '/api/disk': return json(cache.disk);
      case '/api/hostname': return json({ hostname: os.hostname() });
      case '/api/profile/current': return json({ profile: 'Zero-One' });
      case '/api/backlight': return json(backlight());
      case '/api/hdmi': return json({ connected: false });
      case '/api/haptic/status': return json({ available: false });
      case '/api/boot/profiles': return json({ profiles: PROFILES, error: null });
      case '/api/wifi/saved': return json(await wifiSaved());
      case '/api/sound/files': return json({ files: audio.getSoundFiles() });
      case '/api/sound/devices': return json(audio.getDevices());
      case '/api/sound/volume': return json(audio.getVolume());
      case '/api/sound/outputs': return json(audio.getOutputs());
      case '/api/sound/input/source': return json(audio.inputSource());
      case '/api/sound/input/gain': return json(audio.inputGain());
      case '/api/radio/status': return json(audio.radioStatus());
      case '/api/record/status': return json(audio.recStatus());
      case '/api/record/list': return json(audio.recList());
      case '/api/record/play/status': return json(audio.playStatus());
      case '/api/record/formats': return json({ formats: [{ id: 'wav', label: 'WAV', ext: 'wav', available: true }] });
      case '/api/mic/level': return json({ left: 0, right: 0 });
      case '/api/update/branches': return json({ branches: ['zero-one'], current: 'zero-one', source: 'local', error: null });
      case '/api/update/check': return json({ behind: 0, branch: 'zero-one', error: null });
      case '/api/boot/profile-size': return json({ ok: true, total: null, exclusive: null });
      case '/api/boot/profile-dtbo': return json({ system: [], user: [] });
    }
  } else if (method === 'POST') {
    let data = {};
    try { data = body ? JSON.parse(body) : {}; } catch (e) {}
    if (p === '/api/boot/profile/boot') {
      if (data.name === '@M5Stack UI' && hooks.switchToStock) {
        setTimeout(() => hooks.switchToStock('Booting M5Stack UI...'), 700);
        return json({ ok: true });
      }
      return json({ ok: false, error: 'already running' });
    }
    const A = audio;
    const R = {
      '/api/sound/play': () => A.playSound(data.file),
      '/api/sound/stop': () => { A.stopAll(); return { success: true }; },
      '/api/sound/device': () => ({ success: true, device: data.device }),
      '/api/sound/volume': () => A.setVolume(data.control, data.volume),
      '/api/sound/output': () => ({ success: true, id: data.id }),
      '/api/sound/restart-driver': () => ({ success: true, output: 'Nothing to restart on CardputerZero' }),
      '/api/sound/input/source': () => ({ success: true, source: 'builtin' }),
      '/api/sound/input/gain': () => A.setInputGain(data.db),
      '/api/radio/play': () => A.radioPlay(data.url),
      '/api/radio/stop': () => { A.stopAll(); return { success: true }; },
      '/api/radio/install': () => A.radioInstall(),
      '/api/record/start': () => A.recStart(data.format, data.name),
      '/api/record/stop': () => A.recStop(),
      '/api/record/pause': () => A.recPause(),
      '/api/record/resume': () => A.recResume(),
      '/api/record/delete': () => A.recDelete(data.file),
      '/api/record/rename': () => A.recRename(data.from, data.to),
      '/api/record/play': () => A.recPlay(data.file, data.positionMs),
      '/api/record/play/pause': () => A.playPause(),
      '/api/record/play/resume': () => A.playResume(),
      '/api/record/play/seek': () => A.playSeek(data.deltaMs),
      '/api/record/install': () => ({ success: false, output: 'Only WAV recording is supported on Zero-One' }),
      '/api/mic/level/start': () => A.monitorStart(),
      '/api/mic/level/stop': () => A.monitorStop(),
      '/api/backlight': () => backlightPost(data),
      '/api/update/apply': () => ({ ok: false, error: 'Update Zero-One with apt' }),
      '/api/update/repair': () => ({ ok: false, error: 'Not used on Zero-One' })
    };
    if (R[p]) { const r = R[p](); return json(r, r && (r.success === false || r.ok === false) && /not found|invalid|unknown/i.test(r.error || '') ? 400 : 200); }
    if (p === '/api/system/reboot') {
      setTimeout(() => spawn('sudo', ['-n', '/usr/bin/systemctl', 'reboot'], { stdio: 'ignore', detached: true }).unref(), 500);
      return json({ success: true });
    }
    if (p === '/api/wifi/connect') {
      if (!data.ssid) return json({ ok: false, error: 'Missing ssid' }, 400);
      const saved = (await wifiSaved()).networks.find(n => n.ssid === data.ssid || n.name === data.ssid);
      const r = !data.password && saved
        ? await nm(['connection', 'up', saved.name], 30000)
        : await nm(['device', 'wifi', 'connect', String(data.ssid)].concat(data.password ? ['password', String(data.password)] : []), 30000);
      refreshNet().catch(() => {});
      return json(r, r.ok ? 200 : 500);
    }
    if (p === '/api/wifi/disconnect' || p === '/api/wifi/forget') {
      if (!data.name) return json({ ok: false, error: 'Missing name' }, 400);
      const r = await nm(['connection', p.endsWith('forget') ? 'delete' : 'down', String(data.name)], 10000);
      refreshNet().catch(() => {});
      return json(r, r.ok ? 200 : 500);
    }
    if (p === '/api/wifi/power') {
      const ok = await run('nmcli', ['radio', 'wifi', data.enabled ? 'on' : 'off']) !== null;
      cache.wifiPower = { enabled: !!data.enabled };
      return json({ ok, enabled: !!data.enabled }, ok ? 200 : 500);
    }
    if (p === '/api/airplane') {
      const ok = await run('nmcli', ['radio', 'all', data.enabled ? 'off' : 'on']) !== null;
      cache.airplane = { enabled: !!data.enabled };
      return json({ ok, enabled: !!data.enabled }, ok ? 200 : 500);
    }
  }
  return json({ error: 'not available on Zero-One' }, 404);
}

function subscribe(url, fn) {
  const p = new URL(url, 'http://localhost').pathname;
  if (p === '/api/mic/level/stream' || p === '/api/record/level') return audio.subscribe(fn);
  return () => {};
}

module.exports = { handle, start, stop, power, setHooks, subscribe, onKey };
