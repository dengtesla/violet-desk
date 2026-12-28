'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Session, preferences, defaults, DEFAULT_BOT } = require('../src/session.cjs');

const A = 'oc_first', B = 'oc_second', START = 1750000000000;
const first = { name: DEFAULT_BOT, chatId: A };
const second = { name: '星灯', chatId: B };

function msg(n, extra = {}) {
  const timestamp = START + n * 1000;
  return { id: 'om_' + n, chatId: A, role: 'bot', text: '来信 ' + n, createdAt: timestamp,
    updatedAt: timestamp, deleted: false, ...extra };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

// Simulate only the normalized adapter interface, never a Feishu account or CLI.
function fixture(t, prefs = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: START });
  const calls = [], writes = [], saves = [], frames = [];
  const mailbox = { [A]: [msg(-1)], [B]: [] };
  const api = {
    bots: async () => [first, second],
    history: async (chatId, { size, token }) => {
      calls.push({ chatId, size, token });
      const offset = Number(token || 0);
      const messages = mailbox[chatId].slice(offset, offset + size);
      const hasMore = offset + size < mailbox[chatId].length;
      return { messages, hasMore, token: hasMore ? String(offset + size) : '' };
    },
    send: async (chatId, text, uuid) => {
      writes.push({ chatId, text, uuid });
      return { chatId, id: 'om_sent' };
    },
  };
  const session = new Session(api, prefs, frame => frames.push(structuredClone(frame)),
    value => saves.push(structuredClone(value)));
  const apply = patch => session.apply({ ...session.snapshot().prefs, ...patch });
  return { session, api, calls, writes, saves, frames, mailbox, apply, state: () => session.snapshot() };
}

test('validates persisted preferences and strips unrelated properties', () => {
  assert.deepEqual(preferences({ size: -1, panelSize: 'huge', panelOpacity: 10, binding: 'not-a-chat', pinned: 'no', interval: 0,
    peekEdge: 'yes', petTray: 1, chatResonance: null, soundFx: 'off',
    skins: { violet: 3 }, character: 'unknown', transcript: 'do not persist' }), defaults);
  const valid = {
    character: 'ember', skins: { violet: 1, ember: 0 }, size: 224,
    panelSize: 'compact', panelOpacity: 85, interval: 120, pinned: false,
    peekEdge: false, petTray: false, chatResonance: false, soundFx: false,
    binding: B,
  };
  assert.deepEqual(preferences(valid), valid);
});

test('changing a portrait keeps the same recipient, history and polling schedule', async t => {
  const {session,apply,saves,calls,state,writes} = fixture(t, {binding:A,interval:60});
  await session.connect();
  session.reveal();
  const before=state().messages;
  assert.equal(state().prefs.skins.violet,'library');
  for (const violet of ['armchair',0,1,2,'custom','library']) {
    await apply({skins:{violet,ember:1},size:280});
    const restored=preferences(saves.at(-1));
    assert.deepEqual(restored.skins,{violet,ember:1});
    assert.equal(restored.size,280);
    assert.equal(restored.binding,A);
    assert.equal(session.delay(),60000);
    assert.deepEqual(state().messages,before);
  }
  assert.equal(calls.length,1);
  assert.equal(writes.length,0);
});

test('first connection hides existing messages, does not notify, and persists only preferences', async t => {
  const { session, state, saves, frames, calls } = fixture(t);
  await session.connect();
  assert.equal(state().ready, true);
  assert.equal(state().chat.chatId, A);
  assert.equal(state().unread, 0);
  assert.equal(state().canShowHistory, true);
  assert.deepEqual(state().messages, []);
  assert.ok(frames.some(s => s.loading && !s.ready));
  assert.deepEqual(saves, [{ ...defaults, binding: A }]);
  assert.equal(calls.length, 1);
  session.reveal();
  assert.equal(state().messages[0].text, '来信 -1');
  assert.equal(state().canShowHistory, false);
  assert.equal(calls.length, 1);
});

test('ambiguous default, stale binding and arbitrary IDs cannot trigger a read or send', async t => {
  const { session, state, api, apply, calls, writes } = fixture(t);
  api.bots = async () => [first, { ...second, name: DEFAULT_BOT }];
  await session.connect();
  assert.equal(state().ready, false);
  assert.equal(state().chat, null);
  await assert.rejects(session.send(A, '禁止'), /收件人/);
  await assert.rejects(apply({ binding: 'oc_unknown' }), /已验证/);
  assert.equal(calls.length, 0);
  await apply({ binding: B });
  assert.equal(state().chat.chatId, B);
  api.bots = async () => [first];
  await session.connect();
  assert.equal(state().ready, false);
  assert.match(state().error, /不可用/);
  assert.deepEqual(calls.map(row => row.chatId), [B]);
  assert.equal(writes.length, 0);
});

test('character and skin changes preserve binding; actual chat switches clear unread and history', async t => {
  const { session, state, apply, calls, writes, mailbox } = fixture(t);
  await session.connect();
  mailbox[A].unshift(msg(1));
  await session.poll();
  await apply({ character: 'ember', skins: { violet: 1, ember: 1 } });
  assert.equal(state().chat.chatId, A);
  assert.equal(state().messages.length, 1);
  assert.equal(state().unread, 1);
  assert.equal(calls.length, 2);
  await apply({ binding: B });
  assert.equal(state().chat.chatId, B);
  assert.equal(state().unread, 0);
  assert.equal(state().canShowHistory, false);
  assert.deepEqual(state().messages, []);
  assert.equal(state().prefs.skins.ember, 1);
  await assert.rejects(session.send(A, '旧窗口草稿'), /收件人/);
  assert.deepEqual(writes, []);
});

test('only new bot messages count; edits, duplicates, own messages and deletions do not alert again', async t => {
  const { session, state, mailbox } = fixture(t);
  await session.connect();
  mailbox[A].unshift(msg(4, { deleted: true }), msg(3, { role: 'me' }), msg(2), msg(2), msg(1));
  await session.poll();
  assert.equal(state().unread, 2);
  assert.deepEqual(state().messages.map(m => m.id), ['om_1', 'om_2', 'om_3', 'om_4']);
  mailbox[A] = [msg(2, { text: '已更新', updatedAt: START + 6000 }), msg(1, { deleted: true, updatedAt: START + 5000 })];
  await session.poll();
  mailbox[A] = [msg(2), msg(1)];
  await session.poll();
  assert.equal(state().unread, 2);
  assert.equal(state().messages[0].deleted, true);
  assert.equal(state().messages[1].text, '已更新');
  session.show(true);
  assert.equal(state().unread, 0);
  mailbox[A].unshift(msg(7));
  await session.poll();
  session.show(false);
  await session.poll();
  assert.equal(state().unread, 0);
});

for (const initial of ['existing', 'empty']) {
  test('fills a multi-page burst after an ' + initial + ' baseline, in chronological order', async t => {
    const { session, state, calls, mailbox } = fixture(t);
    if (initial === 'empty') mailbox[A] = [];
    await session.connect();
    mailbox[A].unshift(...Array.from({ length: 64 }, (_, i) => msg(64 - i)));
    await session.poll();
    assert.equal(state().unread, 64);
    assert.deepEqual(state().messages.map(m => m.id), Array.from({ length: 64 }, (_, i) => 'om_' + (i + 1)));
    assert.deepEqual(calls.slice(1).map(row => row.token), [undefined, '25', '50']);
    await session.poll();
    assert.equal(state().unread, 64);
    assert.equal(calls.length, 5);
  });
}

test('an incomplete burst is never partially delivered; failures back off, then recover', async t => {
  const { session, state, api, mailbox } = fixture(t, { interval: 60 });
  await session.connect();
  assert.equal(session.delay(), 60000);
  session.show(true);
  assert.equal(session.delay(), 15000);
  session.show(false);
  const original = api.history;
  api.history = async () => ({ messages: [msg(2)], hasMore: true, token: '' });
  await session.poll();
  assert.ok(state().error);
  assert.deepEqual(state().messages, []);
  assert.equal(session.delay(), 10000);
  api.history = async () => { throw new Error('网络中断'); };
  await session.poll();
  assert.equal(state().error, '网络中断');
  assert.equal(session.delay(), 20000);
  for (let i = 0; i < 5; i++) await session.poll();
  assert.equal(session.delay(), 120000);
  api.history = original;
  mailbox[A].unshift(msg(2), msg(1));
  await session.poll();
  assert.equal(state().error, '');
  assert.equal(state().unread, 2);
  assert.equal(session.delay(), 3500);
  t.mock.timers.tick(16000);
  assert.equal(session.delay(), 60000);
});

test('stale previous-chat responses and duplicate in-flight polls are discarded', async t => {
  const { session, state, apply, api } = fixture(t);
  await session.connect();
  const slow = deferred(), original = api.history;
  let requests = 0;
  api.history = async (id, options) => {
    if (id === A) { requests++; return slow.promise; }
    return original(id, options);
  };
  const running = session.poll();
  await session.poll();
  assert.equal(requests, 1);
  await apply({ binding: B });
  slow.resolve({ messages: [msg(1)], hasMore: false });
  await running;
  assert.equal(state().chat.chatId, B);
  assert.deepEqual(state().messages, []);
  assert.equal(state().unread, 0);
  assert.equal(state().error, '');
});

test('a failed binding never sends, never persists the new target, and recovers on retry', async t => {
  const { session, state, api, apply, saves, writes } = fixture(t);
  await session.connect();
  const original = api.history;
  api.history = async () => { throw new Error('授权已过期'); };
  await assert.rejects(apply({ binding: B }), /授权已过期/);
  assert.equal(state().ready, false);
  assert.equal(saves.at(-1).binding, A);
  await assert.rejects(session.send(A, '不能发送'), /收件人/);
  await assert.rejects(session.send(B, '不能发送'), /收件人/);
  assert.equal(writes.length, 0);
  api.history = original;
  await session.connect();
  assert.equal(state().chat.chatId, A);
  assert.equal(state().ready, true);
});

test('sending validates recipient and input, locks switches, and reconciles the server echo by ID', async t => {
  const { session, state, api, apply, mailbox, calls } = fixture(t);
  await session.connect();
  for (const invalid of [null, '  ', '长'.repeat(4001)]) await assert.rejects(session.send(A, invalid), /4000/);
  await assert.rejects(session.send(B, '错误收件人'), /收件人/);
  const pending = deferred(), sent = [];
  api.send = async (...args) => { sent.push(args); return pending.promise; };
  const running = session.send(A, '测试');
  assert.equal(state().sending, true);
  await assert.rejects(session.send(A, '重复发送'), /上一条/);
  await assert.rejects(apply({ binding: B }), /等待/);
  await session.connect();
  await session.poll();
  assert.equal(calls.length, 1);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].slice(0, 2), [A, '测试']);
  assert.match(sent[0][2], /^[a-f0-9-]{36}$/);
  pending.resolve({ id: 'om_1', chatId: A });
  await running;
  assert.equal(state().waiting, true);
  assert.equal(session.delay(), 3500);
  assert.equal(state().messages.length, 1);
  mailbox[A].unshift(msg(2), msg(1, { role: 'me', text: '测试' }));
  await session.poll();
  assert.equal(state().waiting, false);
  assert.equal(state().unread, 1);
  assert.deepEqual(state().messages.map(m => m.role), ['me', 'bot']);
  assert.equal(state().messages[0].createdAt, START + 1000);
});

test('unconfirmed writes are not retried, even across reconnects or intervening messages', async t => {
  const { session, state, api, apply } = fixture(t);
  await session.connect();
  const attempts = [];
  api.send = async (chatId, text) => {
    attempts.push([chatId, text]);
    if (attempts.length === 1) throw new Error('网络超时');
    return { id: 'om_' + attempts.length, chatId };
  };
  await assert.rejects(session.send(A, '再次核对'), /网络超时/);
  assert.equal(state().sending, false);
  assert.deepEqual(state().messages, []);
  await assert.rejects(session.send(A, '再次核对'), /30/);
  await session.send(A, '另一条');
  await assert.rejects(session.send(A, '再次核对'), /30/);
  await apply({ binding: B });
  await session.send(B, '再次核对');
  await apply({ binding: A });
  await session.connect();
  await assert.rejects(session.send(A, '再次核对'), /30/);
  assert.deepEqual(attempts, [[A, '再次核对'], [A, '另一条'], [B, '再次核对']]);
  t.mock.timers.tick(30001);
  await session.send(A, '再次核对');
  assert.equal(attempts.length, 4);
});

test('sendImage reconciles optimistic image messages and guards against duplicate uncertain sends', async t => {
  const { session, state, api, mailbox } = fixture(t);
  await session.connect();
  const sampleUrl = 'data:image/png;base64,' + Buffer.from('test').toString('base64');
  const calls = [];
  api.sendImage = async (chatId, dataUrl, caption, uuid) => {
    calls.push({ chatId, dataUrl, caption, uuid });
    if (calls.length === 1) throw new Error('网络超时');
    return { id: 'om_img1', chatId };
  };
  await assert.rejects(session.sendImage(A, 'not-an-image'), /图片/);
  await assert.rejects(session.sendImage(A, sampleUrl, '附言'), /网络超时/);
  await assert.rejects(session.sendImage(A, sampleUrl, '附言'), /30/);
  t.mock.timers.tick(30001);
  const sent = await session.sendImage(A, sampleUrl, '附言');
  assert.deepEqual(sent, { id: 'om_img1', chatId: A });
  assert.equal(state().waiting, true);
  assert.equal(state().messages.length, 1);
  assert.equal(state().messages[0].image, true);
  assert.equal(state().messages[0].text, '附言');
  mailbox[A].unshift(msg(1, { id: 'om_img1', role: 'me', text: '附言', image: true }));
  await session.poll();
  assert.equal(state().messages.length, 1);
});
