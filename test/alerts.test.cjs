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
  const emitted = [], searches = [], atMeSearches = [], checks = [], lookups = [], chats = new Map();
  let atMeHandler = async () => ({ items: [] });
  const api = {
    notificationUser: async () => 'ou_self',
    notificationSearch: async params => {
      if (params?.isAtMe) { atMeSearches.push(params); return atMeHandler(params); }
      searches.push(params); return { items: [] };
    },
    unmuted: async (ids, strict) => { checks.push({ ids, strict }); return new Set(ids); },
    notificationChats: async () => ({ chats: [{ chatId: A, name: '星灯' }] }),
    notificationNames: async ids => { lookups.push(ids); return { items: [] }; },
    notificationGroupMeta: async ids => ids.map(id => ({id, chatId: chats.get(id), reply: false})),
    notificationTopicChat: async () => false,
  };
  const alerts = new Alerts(api, config, rows => emitted.push(structuredClone(rows)), () => now);
  const at = elapsed => { now = START + elapsed; };
  const pages = (...responses) => {
    api.notificationSearch = async params => {
      if (params?.isAtMe) { atMeSearches.push(params); return atMeHandler(params); }
      searches.push(params);
      const response = responses.shift();
      if (response instanceof Error) throw response;
      for (const row of response?.items || []) {
        if(row?.meta_data) chats.set(row.meta_data.message_id, row.meta_data.chat_id);
      }
      return response;
    };
  };
  const onAtMe = fn => { atMeHandler = fn; };
  return { api, alerts, emitted, searches, atMeSearches, checks, lookups, at, pages, onAtMe };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

test('thread and topic replies stay silent unless they @mention the user, while root/main messages keep accurate counts', async () => {
  for (const config of [{ mode: 'all' }, { mode: 'selected', selected: [A, B, C] }]) {
    const { api, alerts, emitted, atMeSearches, pages, onAtMe, at } = fixture(config);
    const threads = [item(1,B), item(2,B), item(3,B)];
    const next = [...threads, item(16,A), item(17,B), item(18,C), item(19,C), item(20,B)];
    pages({items: threads}, {items: next}, {items: next});
    const metadata = [];
    api.notificationGroupMeta = async ids => {
      metadata.push(ids);
      return ids.map(id => ({id, chatId: ['om_18','om_19'].includes(id) ? C : B, reply:id!=='om_17'}));
    };
    // Even if C is a topic group, unmentioned replies stay silent; only @me replies (om_18, om_19) surface.
    api.notificationTopicChat = async () => { throw Error('should not query topic mode'); };
    onAtMe(async ({ chatIds }) => ({
      items: chatIds.includes(C) ? [item(18, C), item(19, C)] : [],
    }));
    at(15000); await alerts.poll();
    assert.deepEqual(emitted, []);
    at(30000); await alerts.poll();
    at(45000); await alerts.poll();
    assert.deepEqual(emitted.map(rows=>rows.map(r=>[r.chatId,r.count])), [[[C,2],[B,1],[A,1]]]);
    assert.deepEqual(atMeSearches.map(s=>s.chatIds), [[B],[C,B]]);
    assert.deepEqual(metadata,[['om_1','om_2','om_3'],['om_17','om_18','om_19','om_20']]);
  }
});

test('group checks skip muted chats, limit batches, and reject mismatched or missing metadata', async () => {
  const { api, alerts, emitted, pages, at } = fixture();
  const chunks=[];
  api.unmuted = async () => new Set([B]);
  api.notificationGroupMeta = async ids => {
    chunks.push(ids.length);
    return ids.filter(id=>id!=='om_2').map(id=>({id,chatId:id==='om_1'?C:B,reply:false}));
  };
  pages({items:[...Array.from({length:52},(_,i)=>item(i+1,B)),item(53,C)]});
  at(60000); await alerts.poll();
  assert.deepEqual(chunks,[50,2]);
  assert.deepEqual(emitted[0].map(r=>[r.chatId,r.count]),[[B,50]]);
});

test('a partial group lookup retries missing messages without replaying deleted or visible ones', async () => {
  const { api, alerts, emitted, pages, at } = fixture();
  const page={items:[item(1,B),item(2,B),item(3,B)]};
  pages(page,page,page);
  const requests=[];
  api.notificationGroupMeta=async ids=>{
    requests.push(ids);
    return requests.length===1
      ? [{id:'om_1',chatId:B,skip:true},{id:'om_3',chatId:B,reply:false}]
      : [{id:'om_2',chatId:B,reply:false}];
  };
  at(15000); await alerts.poll();
  assert.ok(alerts.state().error);
  at(30000); await alerts.poll();
  at(45000); await alerts.poll();
  assert.deepEqual(requests,[['om_1','om_2','om_3'],['om_2']]);
  assert.deepEqual(emitted.map(rows=>rows.map(r=>[r.chatId,r.count])),[[[B,1]],[[B,1]]]);
  assert.equal(alerts.state().error,'');
});

test('an unavailable thread or @me check never fabricates an alert or blocks direct chats, and retries only unresolved hits', async () => {
  const { api, alerts, emitted, pages, onAtMe, at } = fixture();
  const page={items:[item(1,A),item(2,B),item(3,B)]};
  pages(page,page,page);
  const requests=[];
  api.notificationGroupMeta=async ids=>{
    requests.push(ids);
    if(requests.length===1)throw Error(secret);
    return ids.map(id=>({id,chatId:B,reply:id==='om_3'}));
  };
  onAtMe(async()=>{throw Error(secret);});
  at(15000);await alerts.poll();
  assert.ok(alerts.state().error && !alerts.state().error.includes(secret));
  at(30000);await alerts.poll();
  onAtMe(async()=>({items:[]}));
  at(45000);await alerts.poll();
  assert.deepEqual(emitted.map(rows=>rows.map(r=>[r.chatId,r.count])),[[[A,1]],[[B,1]]]);
  assert.deepEqual(requests,[['om_2','om_3'],['om_2','om_3'],['om_3']]);
  assert.equal(alerts.state().error,'');
});

test('disabling alerts while an @me thread lookup is pending drops its result', async () => {
  const { api, alerts, emitted, pages, onAtMe, at } = fixture();
  const pending=deferred(),entered=deferred();
  api.notificationGroupMeta=async()=>[{id:'om_1',chatId:B,reply:true}];
  onAtMe(async()=>{entered.resolve();return pending.promise;});
  at(15000);pages({items:[item(1,B)]});
  const run=alerts.poll();await entered.promise;
  alerts.configure({mode:'off'});pending.resolve({items:[item(1,B)]});await run;
  assert.deepEqual(emitted,[]);
  assert.equal(alerts.state().synced,0);
});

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
  assert.deepEqual(alertSettings({ mode: 'p2p' }, true),
    { mode: 'p2p', selected: [], click: 'direct' });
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
  for (const mode of ['all', 'p2p', 'selected', 'bound', 'off']) {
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

test('p2p mode scopes searches to direct chats, filters out group rows, skips group metadata lookups, and enforces mute checks', async () => {
  const D = 'oc_muted';
  const { alerts, api, at, searches, pages, checks, emitted } = fixture({ mode: 'p2p' });
  let groupCalls = 0;
  api.notificationGroupMeta = async () => { groupCalls++; return []; };
  api.notificationTopicChat = async () => { groupCalls++; return false; };
  api.unmuted = async (ids, strict) => {
    checks.push({ ids, strict });
    return new Set(ids.filter(id => id !== D));
  };
  pages(
    { items: [item(1, A), item(2, B, { is_p2p_chat: false }), item(3, C, { is_p2p_chat: undefined }), item(4, D, { is_p2p_chat: true })] },
    new Error('权限不足'),
  );
  at(15000);
  await alerts.poll();
  assert.deepEqual(searches, [{ start: stamp(0), end: stamp(15000), chatIds: undefined, token: undefined, chatType: 'p2p' }]);
  assert.deepEqual(checks, [{ ids: [A, D], strict: true }]);
  assert.equal(groupCalls, 0);
  assert.deepEqual(emitted, [[{ chatId: A, count: 1, name: '星灯' }]]);
  at(30000);
  await alerts.poll();
  assert.match(alerts.state().error, /单聊/);
  assert.doesNotMatch(alerts.state().error, /群聊/);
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

test('suppresses alerts for the actively viewed chat only once rendered, without swallowing replies after collapsing', async () => {
  let active = A;
  const nudged = [];
  let now = START;
  const emitted = [], checks = [];
  const api = {
    notificationUser: async () => 'ou_self',
    notificationSearch: async () => ({ items: [item(1, A), item(2, B)] }),
    unmuted: async (ids, strict) => { checks.push({ ids, strict }); return new Set(ids); },
    notificationChats: async () => ({ chats: [{ chatId: A, name: '星灯' }] }),
    notificationNames: async () => ({ items: [] }),
    notificationGroupMeta: async ids => ids.map(id => ({ id, chatId: B, reply: false })),
    notificationTopicChat: async () => false,
  };
  const alerts = new Alerts(api, { mode: 'all' }, rows => emitted.push(structuredClone(rows)), () => now, {
    activeChat: () => active,
    onActiveChat: id => nudged.push(id),
  });
  now = START + 15000;
  await alerts.poll();
  assert.deepEqual(checks, [{ ids: [B], strict: true }]);
  assert.deepEqual(nudged, [A]);
  assert.deepEqual(emitted, [[{ chatId: B, count: 1, name: '飞书群聊' }]]);

  // If the user collapsed the panel BEFORE the reply ever rendered (markSeen was NOT called),
  // the next poll must still alert for om_1 so no reply is lost.
  active = null;
  now = START + 30000;
  await alerts.poll();
  assert.deepEqual(emitted[1], [{ chatId: A, count: 1, name: '星灯' }]);

  // Once a message IS rendered in the open panel (markSeen called), collapsing afterwards
  // must NOT re-alert for it, while a brand-new reply after collapsing DOES alert.
  alerts.markSeen([{ id: 'om_31', createdAt: START + 31000 }]);
  api.notificationSearch = async () => ({ items: [item(31, A), item(32, A)] });
  now = START + 45000;
  await alerts.poll();
  assert.deepEqual(emitted[2], [{ chatId: A, count: 1, name: '星灯' }]);
});

test('best-effort notificationRead suppresses messages already read in Feishu and never drops unread ones on failure', async () => {
  const { api, alerts, at, pages, emitted } = fixture();
  const readCalls = [];
  api.notificationRead = async ids => {
    readCalls.push(ids);
    if (readCalls.length === 1) return new Set(['om_1']);
    throw new Error(secret);
  };
  pages({ items: [item(1, A), item(2, B)] }, { items: [item(20, A)] });
  at(15000);
  await alerts.poll();
  assert.deepEqual(readCalls, [['om_1', 'om_2']]);
  assert.deepEqual(emitted, [[{ chatId: B, count: 1, name: '飞书群聊' }]]);
  // Failure in read_status falls back safely to alerting unread messages without exposing errors.
  at(30000);
  await alerts.poll();
  assert.deepEqual(emitted[1], [{ chatId: A, count: 1, name: '星灯' }]);
  assert.equal(alerts.state().error, '');
});

test('bound history alerts work across all/p2p/selected scopes and deduplicate in both directions with search polls', async () => {
  const { alerts, at, pages, emitted } = fixture({ mode: 'all' });
  assert.equal(alerts.includesBound(A), true);
  assert.equal(alerts.includesBound('bad'), false);

  // Direction 1: direct history alert fires first (e.g. search missed or lagged), then search sees the same ID later.
  at(5000);
  assert.equal(await alerts.bound({ chatId: A, name: '星灯' }, 1, [{ id: 'om_5', createdAt: START + 5000 }]), true);
  assert.deepEqual(emitted, [[{ chatId: A, count: 1, name: '星灯' }]]);
  pages({ items: [item(5, A)] }, { items: [item(20, A)] });
  at(15000);
  await alerts.poll();
  assert.equal(emitted.length, 1);

  // Direction 2: search poll alerts first, then direct history poll catches up with the same ID -> no duplicate.
  at(30000);
  await alerts.poll();
  assert.deepEqual(emitted[1], [{ chatId: A, count: 1, name: '星灯' }]);
  assert.equal(await alerts.bound({ chatId: A, name: '星灯' }, 1, [{ id: 'om_20', createdAt: START + 20000 }]), false);
  assert.equal(emitted.length, 2);

  // Scopes: p2p includes bound bot; selected only includes it if selected; off never includes it.
  alerts.configure({ mode: 'p2p' });
  assert.equal(alerts.includesBound(A), true);
  assert.equal(await alerts.bound({ chatId: A, name: '星灯' }, 1, [{ id: 'om_40', createdAt: START + 40000 }]), true);
  alerts.configure({ mode: 'selected', selected: [B] });
  assert.equal(alerts.includesBound(A), false);
  assert.equal(await alerts.bound({ chatId: A, name: '星灯' }, 1, [{ id: 'om_41', createdAt: START + 41000 }]), false);
  alerts.configure({ mode: 'selected', selected: [A] });
  assert.equal(alerts.includesBound(A), true);
  assert.equal(await alerts.bound({ chatId: A, name: '星灯' }, 1, [{ id: 'om_42', createdAt: START + 42000 }]), true);
  alerts.configure({ mode: 'off' });
  assert.equal(alerts.includesBound(A), false);
});
