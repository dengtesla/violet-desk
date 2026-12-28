'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { PROFILE, SCOPES } = require('../src/feishu.cjs');
const { login } = require('../src/login.cjs');

const url = 'https://accounts.feishu.cn/oauth/v1/device?user_code=fixture&lang=zh';

// This fake never runs a CLI binary or opens a browser.
function simulator(t, onLogin, configExit = 0) {
  const visited = [];
  const spawn = t.mock.method(childProcess, 'spawn', (exe, args) => {
    const proc = new EventEmitter();
    proc.exitCode = null;
    proc.stdout = new PassThrough();
    proc.stderr = new PassThrough();
    proc.close = code => {
      if (proc.exitCode !== null) return;
      proc.exitCode = code;
      proc.stdout.end();
      proc.stderr.end();
      setImmediate(() => proc.emit('close', code));
    };
    proc.kill = () => proc.close(1);
    setImmediate(() => {
      if (args.includes('config')) proc.close(configExit);
      else onLogin(proc);
    });
    return proc;
  });
  return { spawn, visited, open: async link => { visited.push(link); } };
}

test('checks the existing profile first, then opens only the device URL once', async t => {
  const { spawn, visited, open } = simulator(t, proc => {
    proc.stdout.write('{"hint":"https://example.invalid/login"}\n');
    const json = JSON.stringify({ verification_uri: 'https://open.feishu.cn/other', verification_uri_complete: url });
    proc.stderr.write(json.slice(0, 37));
    proc.stderr.write(json.slice(37) + '\n');
    proc.stdout.write(json + '\n');
    proc.close(0);
  });
  assert.equal(await login(open), undefined);
  assert.deepEqual(visited, [url]);
  const calls = spawn.mock.calls.map(call => call.arguments);
  assert.deepEqual(calls.map(([, args]) => args), [
    ['--profile', PROFILE, 'config', 'show'],
    ['--profile', PROFILE, 'auth', 'login', '--scope', SCOPES, '--json'],
  ]);
  assert.equal(calls[0][2].stdio, 'ignore');
  assert.equal(calls[1][2].shell, false);
  assert.equal(calls[1][2].windowsHide, true);
});

test('accepts pretty JSON and standard JSON escapes', async t => {
  const { visited, open } = simulator(t, proc => {
    proc.stdout.write('{\r\n  "verification_uri_complete": "' + url.replace('&', '\\u0026') + '",\r\n  "fixture": true\r\n}');
    proc.close(0);
  });
  await login(open);
  assert.deepEqual(visited, [url]);
});

test('never creates an app or opens an authorization flow if no profile exists', async t => {
  const { visited, open, spawn } = simulator(t, () => assert.fail('unexpected auth'), 3);
  await assert.rejects(login(open), /未配置/);
  assert.equal(spawn.mock.callCount(), 1);
  assert.deepEqual(visited, []);
});

test('rejects non-HTTPS, unrelated subdomains, port tricks, and URL lookalikes', async t => {
  let target;
  const { visited, open } = simulator(t, proc => {
    proc.stdout.write(JSON.stringify({ verification_uri_complete: target }) + '\n');
    proc.close(0);
  });
  for (target of [
    'http://accounts.feishu.cn/a', 'javascript:alert(1)', 'https://accounts.feishu.cn.evil.invalid/a',
    'https://user@accounts.feishu.cn/a', 'https://accounts.feishu.cn@evil.invalid/a',
    'https://accounts.feishu.cn:8443/a', 'https://subdomain.feishu.cn/a',
    'https://accounts.feishu.cn/a\nhttps://example.invalid/', 'https://open.feishu.cn\\@evil.invalid/a',
  ]) {
    await assert.rejects(login(open), /链接异常/);
  }
  assert.deepEqual(visited, []);
});

test('fails closed without a device field and redacts raw errors', async t => {
  const { visited, open } = simulator(t, proc => {
    proc.stderr.write('authorization denied fixture-private\n');
    proc.stdout.write(JSON.stringify({ verification_uri: url, message: url }));
    proc.close(0);
  });
  await assert.rejects(login(open), err => {
    assert.doesNotMatch(err.message, /fixture/);
    assert.match(err.message, /未完成/);
    return true;
  });
  assert.deepEqual(visited, []);
});

test('blocks concurrent login and releases lock after browser failure', async t => {
  const { visited, open, spawn } = simulator(t, proc => {
    proc.stdout.write(JSON.stringify({ verification_uri_complete: url }) + '\n');
    proc.close(0);
  });
  const first = login(async () => { throw new Error('fixture-private'); });
  await assert.rejects(login(open), /正在进行/);
  await assert.rejects(first, /浏览器/);
  assert.equal(spawn.mock.callCount(), 2);
  await login(open);
  assert.deepEqual(visited, [url]);
});

test('requests minimal search scope for p2p alerts and full alert scopes for group modes', async t => {
  const { spawn, open } = simulator(t, proc => {
    proc.stdout.write(JSON.stringify({ verification_uri_complete: url }) + '\n');
    proc.close(0);
  });
  await login(open, 'p2p');
  await login(open, true);
  const scopes = spawn.mock.calls
    .map(call => call.arguments[1])
    .filter(args => args.includes('auth'))
    .map(args => args[args.indexOf('--scope') + 1]);
  assert.deepEqual(scopes, [
    SCOPES + ' search:message',
    SCOPES + ' search:message im:message.group_msg:get_as_user',
  ]);
});
