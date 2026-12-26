'use strict';

const childProcess = require('node:child_process');
const { resolveCli, PROFILE } = require('./feishu.cjs');

const CHECK_FAILED = '无法确认飞书本机配置，请检查 CLI 安装和配置文件权限。';
const START_FAILED = '无法启动飞书工具，请检查 lark-cli 安装。';
const REGISTER_FAILED = '本机公钥登记未完成，请核对应用管理权限和网络。';
let busy = false;

function spawn(exe, args, stdio) {
  try {
    return childProcess.spawn(exe, args, {
      stdio, windowsHide: true, shell: false,
      env: { ...process.env, LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1' },
    });
  } catch {
    throw new Error(START_FAILED);
  }
}

// A damaged or inaccessible profile is not a missing one. Only an explicit
// missing-profile/config result grants permission to begin the pairing flow.
function absent(stderr) {
  try {
    const { error } = JSON.parse(stderr.trim());
    return error?.type === 'config' && ['not_configured', 'profile_not_found'].includes(error.subtype);
  } catch { return false; }
}

function check(exe) {
  return new Promise((resolve, reject) => {
    if (!PROFILE.trim() || /^-|\s$|[\0\r\n]/.test(PROFILE)) throw new Error(CHECK_FAILED);
    // Discard stdout entirely. 'config show' must never expose settings to JS.
    const proc = spawn(exe, ['--profile', PROFILE, 'config', 'show'], ['ignore', 'ignore', 'pipe']);
    let stderr = '', failed = false;
    const timer = setTimeout(() => fail(CHECK_FAILED), 15000);
    function fail(reason) {
      if (failed) return;
      failed = true;
      clearTimeout(timer);
      if (proc.exitCode === null) proc.kill();
      reject(new Error(reason));
    }
    proc.once('error', () => fail(START_FAILED));
    proc.stderr.setEncoding('utf8');
    proc.stderr.once('error', () => fail(CHECK_FAILED));
    proc.stderr.on('data', chunk => {
      if (stderr.length + chunk.length > 32768) return fail(CHECK_FAILED);
      stderr += chunk;
    });
    proc.once('close', code => {
      clearTimeout(timer);
      if (failed) return;
      if (code === 0) return resolve(true);
      if (code !== null && absent(stderr)) return resolve(false);
      reject(new Error(CHECK_FAILED));
    });
  });
}

async function configured() {
  return check(resolveCli());
}

function register(exe, appId, open) {
  return new Promise((resolve, reject) => {
    // The app ID and --private-key-jwt together select the existing-app flow.
    const proc = spawn(exe, ['config', 'init', '--name', PROFILE, '--brand', 'feishu',
      '--app-id', appId, '--private-key-jwt', '--lang', 'zh'], ['ignore', 'pipe', 'pipe']);
    let finished = false, opening = null;
    const timer = setTimeout(() => finish('本机登记等待超时，请重新检查配置后再试。'), 600000);
    function finish(reason) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (reason && proc.exitCode === null) proc.kill();
      if (reason) reject(new Error(reason));
      else resolve();
    }
    function readLine(line) {
      if (finished || opening) return;
      const clean = line.replace(/\x1b\[[0-9;]*m/g, '').trim();
      const found = clean.match(/^(?:[^{}"<>\/\r\n]{1,100}[:：]\s*)?(https?:\/\/\S+)$/i);
      if (!found) return;
      const url = found[1];
      if (!/^https:\/\/(?:open|accounts)\.feishu\.cn\/[^\s\\<>"\x00-\x1f]+$/.test(url)) {
        return finish('飞书登记链接异常，已停止打开网页。');
      }
      // v1.0.102 BuildVerificationURL pins existing-app verification to clientID.
      const ids = new URL(url).searchParams.getAll('clientID');
      if (ids.length !== 1 || ids[0] !== appId) {
        return finish('飞书登记链接中的应用不一致，已停止打开网页。');
      }
      opening = Promise.resolve().then(() => open(url));
      opening.catch(() => finish('无法打开飞书登记页，请检查默认浏览器。'));
    }
    proc.once('error', () => finish(START_FAILED));
    proc.once('close', code => {
      if (finished) return;
      if (code !== 0 || !opening) return finish(REGISTER_FAILED);
      opening.then(() => finish(), () => finish(REGISTER_FAILED));
    });
    for (const stream of [proc.stdout, proc.stderr]) {
      let pending = '';
      stream.setEncoding('utf8');
      stream.once('error', () => finish(REGISTER_FAILED));
      stream.on('data', chunk => {
        if (finished || opening) return;
        const lines = (pending + chunk).split('\n');
        pending = lines.pop();
        if (pending.length > 65536) return finish(REGISTER_FAILED);
        for (const line of lines) readLine(line);
      });
      stream.once('end', () => readLine(pending));
    }
  });
}

async function pair(appId, open) {
  if (busy) throw new Error('本机登记正在进行，请等待飞书确认。');
  if (typeof appId !== 'string' || !/^cli_[A-Za-z0-9]{8,48}$/.test(appId)) {
    throw new Error('请输入 cli_ 开头的已有应用 App ID。');
  }
  if (typeof open !== 'function') throw new Error('缺少系统浏览器。');
  busy = true;
  try {
    const exe = resolveCli();
    if (await check(exe)) throw new Error('本机已有飞书配置，请直接登录，原配置未变更。');
    await register(exe, appId, open);
    if (!await check(exe)) throw new Error('本机登记尚未确认，请检查飞书配置。');
  } finally {
    busy = false;
  }
}

module.exports = { configured, pair };
