'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Alerts, alertSettings, validChat, sameAlertScope, alertTarget } = require('../src/alerts.cjs');

const START = Date.parse('2026-03-08T12:30:00Z');
const A = 'oc_alpha', B = 'oc_beta', C = 'oc_gamma';
const stamp = offset => new Date(START + offset).toISOString().replace('.000Z', 'Z');
const secret = 'fixture-private-body';
function item(n, chatId = A, overrides = {}) {
  return {
    display_info: { text: secret },
    meta_data: {
      chat_id: chatId, message_id: 'om_' + n, from_id: 'ou_peer',
      create_time: stamp(n * 1000), type: 'TEXT', is_p2p_chat: chatId === A,
      text: secret, sender_name: secret, ...overrides,
    },
  };
}

function fixture(config = { mode: 'all' }) {
  let now = START;
  const emitted = [], searches = [], checks = [], lookups = [];
  const api = {
    notificationUser: async () => 'ou_self',
    notificationSearch: async params => { searches.push(params); return { items: [] }; },
    unmuted: async (ids, strict) => { checks.push({ ids, strict }); return new Set(ids); },
    notificationChats: async () => ({ chats: [{ chatId: A, name: '星灯' }] }),
    notificationNames: async ids => { lookups.push(ids); return { items: [] }; },
  };
  const alerts = new Alerts(api, config, rows => emitted.push(structuredClone(rows)), () => now);
  const at = elapsed => { now = START + elapsed; };
  const pages = (...responses) => {
    api.notificationSearch = async params => {
      searches.push(params);
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return response;
    };
  };
  return { api, alerts, emitted, searches, checks, lookups, at, pages };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

test('defaults to bound-only and fails closed on invalid or empty selections', () => {
  assert.deepEqual(alertSettings(), { mode: 'bound', selected: [], click: 'direct' });
  for (const config of [null, {}, { mode: 'other' }, { mode: 'selected', selected: ['bad'] }]) {
    assert.deepEqual(alertSettings(config), { mode: 'off', selected: [], click: 'direct' });
    assert.throws(() => alertSettings(config, true));
  }
  assert.deepEqual(alertSettings({ mode: 'selected', selected: [A, A, B, null, '../bad', 'oc_'] }),
    { mode: 'selected', selected: [A, B], click: 'direct' });
  assert.deepEqual(alertSettings({ mode: 'all', selected: [], click: 'none' }, true),
    { mode: 'all', selected: [], click: 'none' });
  assert.deepEqual(alertSettings({ mode: 'all', selected: [], click: 'feishu' }, true),
    { mode: 'all', selected: [], click: 'feishu' });
  assert.deepEqual(alertSettings({ mode: 'all', click: 'bogus' }),
    { mode: 'all', selected: [], click: 'direct' });
  assert.throws(() => alertSettings({ mode: 'all', click: 'bogus' }, true));
  assert.equal(validChat('oc_' + 'x'.repeat(257)), false);
});

test('a click uses the live binding, including when a previous bot is still on screen', () => {
  const session = { ready: true, chat: { chatId: B } };
  assert.equal(alertTarget(A, 'direct', session), 'feishu');
  assert.equal(alertTarget(B, 'direct', session), 'panel');
  assert.equal(alertTarget(B, 'feishu', session), 'feishu');
  assert.equal(alertTarget(B, 'none', session), null);
  assert.equal(alertTarget('invalid', 'direct', session), null);
  session.ready = false;
  assert.equal(alertTarget(B, 'direct', session), 'feishu');
});

test('only changes to the active alert scope need a new message baseline', () => {
  for (const mode of ['all', 'selected', 'bound', 'off']) {
    const before = alertSettings({ mode, selected: [A, B] });
    const after = alertSettings({ mode, selected: [B, A], click: 'none' });
    assert.equal(sameAlertScope(before, after), true);
    assert.equal(sameAlertScope(before, { ...after, selected: [B, C] }), mode !== 'selected');
    assert.equal(sameAlertScope(before, { ...after, mode: mode === 'off' ? 'all' : 'off' }), false);
  }
});

test('first poll excludes all history, own messages, recalled/system rows and future timestamps', async () => {
  const { alerts, at, pages, searches, emitted, checks } = fixture();
  at(15000);
  pages({ items: [
    item(-1), item(0), item(1, A, { from_id: 'ou_self' }), item(2, A, { from_id: '' }),
    item(3, A, { type: 'RECALLED' }), item(4, A, { type: 'SYSTEM' }), item(5, A, { is_deleted: true }),
    { ...item(6), deleted: true }, item(7, A, { deleted: true }), item(8, A, { type: 'DELETED' }),
    item(9, A, { create_time: 'invalid' }), item(10, 'not-chat'), item(11, A, { message_id: 'wrong' }),
    item(16), null, {},
  ] });
  await alerts.poll();
  assert.deepEqual(searches, [{ start: stamp(0), end: stamp(15000), chatIds: undefined, token: undefined }]);
  assert.deepEqual(checks, []);
  assert.deepEqual(emitted, []);
  assert.equal(alerts.state().synced, START + 15000);
});

test('deduplicates across pages and overlapping time windows while accepting late search results', async () => {
  const { alerts, at, pages, searches, checks, emitted } = fixture();
  at(150000);
  pages(
    { items: [item(149, B), item(140), item(135)], has_more: true, page_token: 'more' },
    { items: [item(135), item(20)] },
    { items: [item(149, B), item(140), item(97), item(135)] },
    { items: [item(97), item(140)] },
  );
  await alerts.poll();
  assert.equal(searches[1].token, 'more');
  assert.deepEqual(checks, [{ ids: [B, A], strict: true }]);
  assert.deepEqual(emitted, [[
    { chatId: B, count: 1, name: '飞书群聊' },
    { chatId: A, count: 3, name: '星灯' },
  ]]);
  at(165000);
  await alerts.poll();
  assert.equal(searches[2].start, stamp(30000));
  assert.deepEqual(emitted[1], [{ chatId: A, count: 1, name: '星灯' }]);
  at(180000);
  await alerts.poll();
  assert.equal(emitted.length, 2);
  assert.equal(checks.length, 2);
  assert.doesNotMatch(JSON.stringify({ emitted, state: alerts.state(), seen: [...alerts.seen] }), /fixture-private/);
});

test('unconfirmed or muted chats never emit and old muted messages do not surface after unmuting', async () => {
  const { api, alerts, at, pages, emitted, lookups } = fixture();
  const messages = [item(1), item(2, B), item(3, C)];
  pages({ items: messages }, { items: messages }, { items: [item(20, C), ...messages] });
  api.unmuted = async () => new Set([A]);
  at(15000);
  await alerts.poll();
  assert.deepEqual(emitted, [[{ chatId: A, name: '星灯', count: 1 }]]);
  assert.deepEqual(lookups, []);
  api.unmuted = async ids => new Set(ids);
  at(18000);
  await alerts.poll();
  assert.equal(emitted.length, 1);
  at(30000);
  await alerts.poll();
  assert.deepEqual(emitted[1], [{ chatId: C, name: '飞书群聊', count: 1 }]);
});

test('selected mode scopes searches in batches and filters out unselected rows returned by the server', async () => {
  const selected = Array.from({ length: 12 }, (_, i) => 'oc_pick' + i);
  const { alerts, at, searches, pages, checks, emitted } = fixture({ mode: 'selected', selected });
  pages({ items: [item(1, selected[0]), item(4, B)] }, { items: [item(3, selected[11]), item(5, C)] });
  at(15000);
  await alerts.poll();
  assert.deepEqual(searches.map(p => p.chatIds), [selected.slice(0, 10), selected.slice(10)]);
  assert.deepEqual(checks[0].ids, [selected[0], selected[11]]);
  assert.deepEqual(emitted[0].map(r => r.chatId), [selected[11], selected[0]]);
});

test('prefers sanitized directory names, falls back to batch names or generic labels, never body or sender', async () => {
  const { alerts, api, at, pages, emitted } = fixture();
  pages({ items: [item(1), item(2, B), item(3, C), item(4, 'oc_delta', { is_p2p_chat: true })] });
  api.notificationChats = async () => ({ chats: [{ chatId: A, name: ' \u202e星灯\n' }, { chatId: C, name: ' ' }] });
  let requested;
  api.notificationNames = async ids => {
    requested = ids;
    return { items: [{ chat_id: B, name: '群组\u2066' }, { chat_id: A, name: secret }] };
  };
  at(15000);
  await alerts.poll();
  assert.deepEqual(requested, ['oc_delta', C, B]);
  assert.deepEqual(emitted[0].map(row => row.name), ['飞书单聊', '飞书群聊', '群组', '星灯']);
  for (const row of emitted[0]) assert.deepEqual(Object.keys(row).sort(), ['chatId', 'count', 'name']);
});

test('directory and name lookup failures do not lose valid alerts or expose diagnostics', async () => {
  const { alerts, api, at, pages, emitted } = fixture();
  pages({ items: [item(1), item(2, B)] });
  api.notificationChats = api.notificationNames = async () => { throw new Error(secret); };
  at(15000);
  await alerts.poll();
  assert.deepEqual(emitted[0].map(row => row.name), ['飞书群聊', '飞书单聊']);
  assert.equal(alerts.state().error, '');
});

test('bound mode never searches and requires explicit mute confirmation; off mode performs no work', async () => {
  const { alerts, api, checks, emitted, searches } = fixture({ mode: 'bound' });
  let identities = 0;
  api.notificationUser = async () => { identities++; return 'ou_self'; };
  await alerts.poll();
  const chat = { chatId: A, name: '星灯' };
  assert.equal(await alerts.bound(chat, 0), false);
  assert.equal(await alerts.bound(chat, 2), true);
  assert.deepEqual(checks, [{ ids: [A], strict: true }]);
  assert.deepEqual(emitted, [[{ chatId: A, count: 2, name: '星灯' }]]);
  api.unmuted = async () => new Set();
  assert.equal(await alerts.bound(chat, 1), false);
  api.unmuted = async () => { throw new Error(secret); };
  assert.equal(await alerts.bound(chat, 1), false);
  assert.ok(alerts.state().error && !alerts.state().error.includes(secret));
  alerts.configure({ mode: 'off' });
  api.unmuted = async () => new Set([A]);
  assert.equal(await alerts.bound(chat, 1), false);
  await alerts.poll();
  assert.equal(emitted.length, 1);
  assert.equal(identities, 0);
  assert.deepEqual(searches, []);
  assert.equal(alerts.state().status, '提醒已关闭');
});

test('disabling while a mute check is pending suppresses both bound and global notifications', async () => {
  for (const mode of ['bound', 'all']) {
    const { alerts, api, at, emitted, pages } = fixture({ mode });
    const waiting = deferred(), entered = deferred();
    api.unmuted = async () => { entered.resolve(); return waiting.promise; };
    at(15000);
    pages({ items: [item(1)] });
    const request = mode === 'all' ? alerts.poll() : alerts.bound({ chatId: A, name: '星灯' }, 1);
    await entered.promise;
    alerts.configure({ mode: 'off' });
    waiting.resolve(new Set([A]));
    await request;
    assert.deepEqual(emitted, []);
    assert.equal(alerts.state().synced, 0);
    assert.equal(alerts.state().error, '');
  }
});

test('a reset permits a new poll and discards late results or errors from the old generation', async () => {
  for (const failing of [false, true]) {
    const { api, alerts, at, emitted } = fixture();
    const old = deferred(), entered = deferred();
    let calls = 0;
    api.notificationSearch = async () => {
      calls++;
      if (calls === 1) { entered.resolve(); return old.promise; }
      return { items: [item(1), item(24)] };
    };
    at(15000);
    const pending = alerts.poll();
    await entered.promise;
    await alerts.poll();
    assert.equal(calls, 1);
    at(20000);
    alerts.reset();
    at(30000);
    await alerts.poll();
    if (failing) old.reject(new Error(secret));
    else old.resolve({ items: [item(1, B)] });
    await pending;
    assert.deepEqual(emitted, [[{ chatId: A, name: '星灯', count: 1 }]]);
    assert.equal(alerts.state().synced, START + 30000);
    assert.equal(alerts.state().error, '');
  }
});

test('account change establishes a fresh baseline before permitting another search', async () => {
  const { alerts, api, at, pages, emitted, searches } = fixture();
  pages({ items: [item(1)] }, { items: [item(2), item(34, B)] });
  at(15000);
  await alerts.poll();
  api.notificationUser = async () => 'ou_new';
  at(30000);
  await alerts.poll();
  assert.equal(searches.length, 1);
  assert.equal(alerts.state().synced, 0);
  at(45000);
  await alerts.poll();
  assert.equal(searches[1].start, stamp(30000));
  assert.deepEqual(emitted[1], [{ chatId: B, name: '飞书群聊', count: 1 }]);
});

test('pagination and permission errors abort the entire scan, back off, and recover within the ten-minute window', async () => {
  const { alerts, at, pages, emitted, searches } = fixture();
  const repeated = { items: [item(1)], has_more: true, page_token: 'loop' };
  pages(repeated, repeated, { items: [item(2)], has_more: true }, {}, new Error(secret), new Error('权限 ' + secret),
    { items: [item(1), item(800)] });
  assert.equal(alerts.delay, 15000);
  for (const [i, delay] of [30000, 60000, 120000, 180000, 180000].entries()) {
    at((i + 1) * 15000);
    await alerts.poll();
    assert.equal(alerts.delay, delay);
    assert.equal(alerts.state().synced, 0);
    assert.ok(alerts.state().error && !alerts.state().error.includes(secret));
    assert.deepEqual(emitted, []);
  }
  assert.match(alerts.state().error, /授权/);
  at(900000);
  await alerts.poll();
  assert.equal(searches.at(-1).start, stamp(300000));
  assert.equal(alerts.delay, 15000);
  assert.equal(alerts.state().error, '');
  assert.deepEqual(emitted, [[{ chatId: A, count: 1, name: '星灯' }]]);
});

test('failure to verify mute status leaves the cursor available for retry', async () => {
  const { api, alerts, at, pages, emitted } = fixture();
  const page = { items: [item(1)] };
  pages(page, page);
  api.unmuted = async () => { throw new Error(secret); };
  at(15000);
  await alerts.poll();
  assert.deepEqual(emitted, []);
  assert.equal(alerts.state().synced, 0);
  api.unmuted = async () => new Set([A]);
  at(45000);
  await alerts.poll();
  assert.deepEqual(emitted, [[{ chatId: A, count: 1, name: '星灯' }]]);
  assert.equal(alerts.state().error, '');
});
