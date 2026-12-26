'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { PROFILE } = require('../src/feishu.cjs');
const { configured, pair } = require('../src/pair.cjs');

const appId = 'cli_fixtureregistration';
const link = 'https://open.feishu.cn/device/confirm?fixture=1&clientID=' + appId;
const missing = JSON.stringify({ ok: false, error: { type: 'config', subtype: 'not_configured' } });

// All checks, CLI registration and browser visits are simulated in memory.
function simulator(t, register, initial = missing) {
  const state = { check: initial, pages: [], killed: 0 };
  state.open = async url => { state.pages.push(url); };
  const spy = t.mock.method(childProcess, 'spawn', (_exe, args, options) => {
    const proc = new EventEmitter();
    proc.exitCode = null;
    proc.stderr = new PassThrough();
    proc.stdout = options.stdio[1] === 'pipe' ? new PassThrough() : null;
    proc.close = code => {
      if (proc.exitCode !== null) return;
      proc.exitCode = code;
      proc.stdout?.end();
      proc.stderr.end();
      setImmediate(() => proc.emit('close', code));
    };
    proc.kill = () => { state.killed++; proc.close(1); };
    setImmediate(() => {
      if (args.includes('show')) {
        if (state.check instanceof Error) return proc.emit('error', state.check);
        proc.stderr.write(state.check);
        proc.close(state.check === '' ? 0 : 3);
      } else register(proc, state);
    });
    return proc;
  });
  state.calls = () => spy.mock.calls.map(call => call.arguments.slice(1));
  return state;
}

test('only explicit missing profiles return false; unrelated errors are never authorization to register', async t => {
  const s = simulator(t, () => assert.fail('registration must not run'));
  assert.equal(await configured(), false);
  s.check = '';
  assert.equal(await configured(), true);
  await assert.rejects(pair(appId, s.open), /已有/);
  for (s.check of [
    'fixture-private',
    JSON.stringify({ error: { type: 'config', subtype: 'corrupt', message: 'fixture-private' } }),
    JSON.stringify({ error: { type: 'auth', subtype: 'not_configured', message: 'fixture-private' } }),
    new Error('fixture-private'),
  ]) {
    await assert.rejects(configured(), err => !err.message.includes('fixture-private'));
    await assert.rejects(pair(appId, s.open), /配置|启动/);
  }
  assert.ok(s.calls().every(([args]) => args.includes('show')));
  assert.deepEqual(s.pages, []);
});

test('refuses invalid app IDs before even checking local profile state', async t => {
  const s = simulator(t, () => assert.fail('unexpected registration'));
  for (const invalid of ['', 'cli_', 'cli_12345678 9', 'cli_ABCDEFGH\n', '--new', 'oc_somechat', null, 0, {}]) {
    await assert.rejects(pair(invalid, s.open), /App ID/);
  }
  assert.deepEqual(s.calls(), []);
});

test('only registers a local public key for the given existing application and verifies the saved profile', async t => {
  const s = simulator(t, (p, state) => {
    p.stderr.write('请打开链接：\r\n  \x1b[32m' + link.slice(0, 18));
    p.stderr.write(link.slice(18) + '\x1b[0m\r\n');
    p.stdout.write(link + '\n');
    state.check = '';
    p.close(0);
  });
  assert.equal(await pair(appId, s.open), undefined);
  const checks = ['--profile', PROFILE, 'config', 'show'];
  assert.deepEqual(s.calls().map(([args]) => args), [checks, [
    'config', 'init', '--name', PROFILE, '--brand', 'feishu', '--app-id', appId, '--private-key-jwt', '--lang', 'zh',
  ], checks]);
  for (const [args, options] of s.calls()) {
    assert.equal(options.shell, false);
    assert.equal(options.windowsHide, true);
    assert.equal(options.stdio[0], 'ignore');
    if (args.includes('show')) assert.equal(options.stdio[1], 'ignore');
    assert.ok(!args.includes('--new') && !args.includes('login'));
  }
  assert.deepEqual(s.pages, [link]);
});

test('blocks impostor websites and refuses unrelated diagnostic URLs', async t => {
  let candidate;
  const s = simulator(t, proc => {
    proc.stderr.write(candidate + '\n');
    proc.close(0);
  });
  for (candidate of [
    link.replace('https:', 'http:'), link.replace('open.feishu.cn', 'open.feishu.cn.invalid'),
    link.replace(appId, 'cli_otherapp'), link + '&clientID=' + appId, 'https://open.feishu.cn/no-client',
    'https://accounts.feishu.cn@invalid.example/a', 'https://open.feishu.cn:8888/a',
    'https://unrelated.feishu.cn/a', 'https://evil.invalid/', 'file:///tmp/test',
    '{"error":{"message":"https://open.feishu.cn/elsewhere"}}',
  ]) await assert.rejects(pair(appId, s.open), /链接|未完成/);
  assert.deepEqual(s.pages, []);
});

test('rejects browser errors, failed registration, and a missing profile after a nominal success', async t => {
  let code = 1;
  const s = simulator(t, proc => {
    proc.stderr.write(link + '\n');
    proc.close(code);
  });
  await assert.rejects(pair(appId, s.open), /未完成/);
  code = 0;
  await assert.rejects(pair(appId, async () => { throw new Error('fixture-private'); }), /浏览器/);
  await assert.rejects(pair(appId, s.open), /尚未确认/);
});

test('rejects concurrent requests and rechecks configuration after a timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ready;
  const started = new Promise(resolve => { ready = resolve; });
  const s = simulator(t, () => ready());
  const pending = pair(appId, s.open);
  await started;
  await assert.rejects(pair(appId, s.open), /正在进行/);
  t.mock.timers.tick(600001);
  await assert.rejects(pending, /超时/);
  assert.equal(s.killed, 1);
  s.check = '';
  await assert.rejects(pair(appId, s.open), /已有/);
  assert.equal(s.calls().filter(([args]) => args.includes('init')).length, 1);
});
