'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const REPO = 'flipperdevices/flipperone-testing';
const PIN = process.env.ZO_FLIPPER_REF || 'e65a8526dea477131f461cc83ba81aaf16600eef';
const DATA = process.env.ZO_DATA || path.join(os.homedir(), '.local', 'share', 'zero-one');
const DEST = path.join(DATA, 'flipper-' + PIN.slice(0, 12));

function installed() {
  return fs.existsSync(path.join(DEST, 'fake-flipctl2', 'index.html')) ? DEST : null;
}

function run(cmd, args, cwd) {
  return new Promise(res => {
    const p = spawn(cmd, args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => res({ code: -1, err: e.message }));
    p.on('exit', code => res({ code, err }));
  });
}

async function viaCurl(tmp) {
  const url = process.env.ZO_FLIPPER_URL || 'https://codeload.github.com/' + REPO + '/tar.gz/' + PIN;
  const tgz = path.join(tmp, 'flipper.tgz');
  const dl = await run('curl', ['-fsSL', '--connect-timeout', '10', '--retry', '2', '-o', tgz, url]);
  if (dl.code !== 0) return { ok: false, offline: [6, 7, 28].includes(dl.code), err: dl.err };
  const prefix = 'flipperone-testing-' + PIN;
  const out = path.join(tmp, 'out');
  fs.mkdirSync(out, { recursive: true });
  const x = await run('tar', ['-xzf', tgz, '-C', out, '--strip-components=1', prefix + '/fake-flipctl2', prefix + '/sound/audio_files']);
  fs.rmSync(tgz, { force: true });
  return x.code === 0 ? { ok: true, dir: out } : { ok: false, err: x.err };
}

async function viaGit(tmp) {
  const url = process.env.ZO_FLIPPER_GIT || 'https://github.com/' + REPO + '.git';
  const repo = path.join(tmp, 'git');
  fs.mkdirSync(repo, { recursive: true });
  for (const args of [['init', '-q'], ['fetch', '-q', '--depth', '1', url, PIN], ['checkout', '-q', 'FETCH_HEAD']]) {
    const r = await run('git', args, repo);
    if (r.code !== 0) return { ok: false, offline: /resolve|connect|timed out/i.test(r.err), err: r.err };
  }
  const out = path.join(tmp, 'out');
  fs.mkdirSync(path.join(out, 'sound'), { recursive: true });
  fs.renameSync(path.join(repo, 'fake-flipctl2'), path.join(out, 'fake-flipctl2'));
  if (fs.existsSync(path.join(repo, 'sound', 'audio_files'))) fs.renameSync(path.join(repo, 'sound', 'audio_files'), path.join(out, 'sound', 'audio_files'));
  return { ok: true, dir: out };
}

async function download() {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(DATA, 'tmp-'));
  try {
    let r = await viaCurl(tmp);
    if (!r.ok) {
      const g = await viaGit(tmp);
      if (g.ok) r = g; else r = { ok: false, offline: r.offline && g.offline !== false, err: (r.err || '') + (g.err || '') };
    }
    if (!r.ok) return r;
    if (!fs.existsSync(path.join(r.dir, 'fake-flipctl2', 'index.html'))) return { ok: false, err: 'index.html missing' };
    fs.rmSync(DEST, { recursive: true, force: true });
    fs.renameSync(r.dir, DEST);
    return { ok: true, dir: DEST };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

module.exports = { installed, download, DEST, PIN };
