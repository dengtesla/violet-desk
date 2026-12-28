'use strict';

const childProcess = require('node:child_process');
const { resolveCli, PROFILE, SCOPES } = require('./feishu.cjs');

let busy = false;
const NO_PROFILE = '本机未配置此飞书应用，请先在官方 CLI 中完成已有应用的配置。';
const FAILED = '未完成飞书授权，请稍后重试。';
const UNSAFE = '飞书授权链接异常，已停止打开网页。';

// Only accept the CLI's device authorization field, not URLs in errors, hints,
// QR code descriptions or unrelated CLI output. Support compact and pretty JSON.
function deviceURL(line) {
  const field = '"verification_uri_complete"';
  if (!line.includes(field)) return null;
  const trimmed = line.trim();
  let data;
  try {
    data = JSON.parse(trimmed.startsWith(field)
      ? '{' + trimmed.replace(/,$/, '') + '}' : trimmed);
  } catch { return null; }
  const url = data?.verification_uri_complete;
  if (typeof url !== 'string' ||
      !/^https:\/\/(?:accounts|open)\.feishu\.cn\/[^\s\\<>"\x00-\x1f]+$/.test(url)) return false;
  return url;
}

function execute(exe, args, open) {
  return new Promise((resolve, reject) => {
    let proc;
    try {
      proc = childProcess.spawn(exe, ['--profile', PROFILE, ...args], {
        stdio: open ? ['ignore', 'pipe', 'pipe'] : 'ignore',
        windowsHide: true, shell: false,
        env: { ...process.env, LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1' },
      });
    } catch {
      reject(new Error('飞书工具启动失败，请检查安装。'));
      return;
    }
    let finished = false, opening = null;
    const timer = setTimeout(() => finish('飞书授权等待超时，请重试。'), open ? 600000 : 15000);
    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (error && proc.exitCode === null) proc.kill();
      if (error) reject(new Error(error));
      else resolve();
    }
    proc.once('error', () => finish('飞书工具启动失败，请检查安装。'));
    proc.once('close', code => {
      if (finished) return;
      if (code !== 0) return finish(open ? FAILED : NO_PROFILE);
      if (!open) return finish();
      if (!opening) return finish(FAILED);
      opening.then(() => finish(), () => finish(FAILED));
    });
    if (!open) return;

    // Keep the device code inside the same CLI process until it confirms login.
    function readLine(line) {
      if (finished || opening) return;
      const url = deviceURL(line);
      if (url === null) return;
      if (!url) return finish(UNSAFE);
      opening = Promise.resolve().then(() => open(url));
      opening.catch(() => finish('无法打开飞书授权页，请检查默认浏览器。'));
    }
    for (const stream of [proc.stdout, proc.stderr]) {
      let pending = '';
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        if (finished || opening) return;
        const lines = (pending + chunk).split('\n');
        pending = lines.pop();
        if (pending.length > 65536) return finish(FAILED);
        for (const line of lines) readLine(line);
      });
      stream.once('end', () => readLine(pending));
      stream.once('error', () => finish(FAILED));
    }
  });
}

async function login(open,withAlerts=false) {
  if (busy) throw new Error('飞书授权正在进行中，请在浏览器中完成确认。');
  if (typeof open !== 'function') throw new Error('缺少系统浏览器。');
  busy = true;
  try {
    const exe = resolveCli();
    await execute(exe, ['config', 'show']);
    const alertScopes=withAlerts==='p2p'?' search:message':withAlerts?' search:message im:message.group_msg:get_as_user':'';
    const scopes=SCOPES+alertScopes;
    await execute(exe, ['auth', 'login', '--scope', scopes, '--json'], open);
  } finally {
    busy = false;
  }
}

module.exports = { login };
