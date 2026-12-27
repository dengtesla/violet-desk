'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Feishu } = require('../src/feishu.cjs');

// No application credentials or executable are used by these fixtures.
function fixture(...responses) {
  const calls = [];
  const api = new Feishu({
    profile: 'fixture', exe: 'never-run',
    run: async (_exe, args, input) => {
      calls.push({ args, input });
      const next = responses.shift();
      if (next instanceof Error) throw next;
      if (next?.raw) return next.raw;
      return { code: 0, stdout: JSON.stringify({ ok: true, identity: 'user', data: next }) };
    },
  });
  return { api, calls };
}

const bot = { chat_id: 'oc_bot', name: '星灯', chat_mode: 'p2p', p2p_target_type: 'bot' };
const human = { ...bot, chat_id: 'oc_person', name: '同行者', p2p_target_type: 'user' };
const group = { chat_id: 'oc_group', name: '读书会', chat_mode: 'group' };

test('alert directory requests one active page and returns minimal chat metadata', async () => {
  const { api, calls } = fixture({
    chats: [bot, human, { ...group, description: 'fixture-private' }, group, null,
      { ...bot, chat_id: '../invalid' }, { ...group, chat_id: 'oc_unknown', chat_mode: 'unknown' }],
    has_more: true, page_token: 'cursor',
  }, {
    chats: [{ ...group, chat_mode: 'topic' }, { ...bot, p2p_target_type: 'app' }],
    has_more: false, page_token: 'ignored',
  });
  const page = await api.notificationChats();
  assert.deepEqual(page, { chats: [
    { chatId: 'oc_bot', name: '星灯', kind: 'bot' },
    { chatId: 'oc_person', name: '同行者', kind: 'user' },
    { chatId: 'oc_group', name: '读书会', kind: 'group' },
  ], token: 'cursor' });
  assert.equal(calls.length, 1);
  const args = ['--profile', 'fixture', 'im', '+chat-list', '--types', 'p2p,group',
    '--sort', 'active_time', '--page-size', '100'];
  const suffix = ['--as', 'user', '--format', 'json'];
  assert.deepEqual(calls[0].args, [...args, ...suffix]);
  assert.deepEqual(await api.notificationChats(page.token), { chats: [page.chats[2], page.chats[0]], token: '' });
  assert.deepEqual(calls[1].args, [...args, '--page-token', 'cursor', ...suffix]);
});

test('alert discovery neither authorizes new recipients nor clears the existing bot allowlist or image cache', async () => {
  const { api, calls } = fixture(
    { chats: [bot] },
    { items: [{ chat_id: 'oc_bot', message_id: 'om_photo', msg_type: 'image',
      body: { content: { image_key: 'img_fixture' } }, sender: { sender_type: 'app' } }] },
    { chats: [human, group, { ...bot, chat_id: 'oc_other' }] },
    new Error('fixture-private'),
    { items: [] });
  await api.bots();
  await api.history('oc_bot');
  await api.notificationChats();
  for (const id of ['oc_person', 'oc_group', 'oc_other']) {
    await assert.rejects(api.history(id), /选择/);
    await assert.rejects(api.send(id, 'test'), /选择/);
  }
  assert.equal(calls.length, 3);
  // Only a retained image key allows a download attempt. The mock rejects it.
  await assert.rejects(api.image('oc_bot', 'om_photo'), /下载失败/);
  assert.ok(calls[3].args.includes('+messages-resources-download'));
  assert.deepEqual((await api.history('oc_bot')).messages, []);
});

test('directory rejects malformed pages and repeated cursors', async () => {
  const { api } = fixture({}, { chats: [], has_more: true },
    { chats: [], has_more: true, page_token: 'loop' });
  await assert.rejects(api.notificationChats(), /异常/);
  await assert.rejects(api.notificationChats(), /完整/);
  await assert.rejects(api.notificationChats('loop'), /完整/);
});

test('only the active user open ID is returned; raw status and runner errors remain private', async () => {
  const status = (openId, code = 0) => ({ raw: { code, stdout: JSON.stringify({
    identities: { user: { openId, name: 'fixture-private' }, bot: { openId: 'ou_wrong' } },
  }) } });
  const { api, calls } = fixture(status('ou_example'), status('oc_fixture-private'),
    status('ou_'), status('ou_invalid name'), status('ou_example', 1),
    { raw: { code: 0, stdout: 'fixture-private' } }, new Error('fixture-private'));
  assert.equal(await api.notificationUser(), 'ou_example');
  assert.deepEqual(calls[0].args, ['--profile', 'fixture', 'auth', 'status', '--json']);
  for (let n = 0; n < 6; n++) {
    await assert.rejects(api.notificationUser(), err => {
      assert.match(err.message, /账号/);
      assert.doesNotMatch(err.message, /fixture-private|ou_|oc_/);
      return true;
    });
  }
});

test('only a single explicit is_muted=false on a requested, valid chat passes the mute gate', async () => {
  const ids = ['oc_open', 'oc_muted', 'oc_absent', 'oc_unknown', 'oc_string', 'oc_conflict', 'oc_invalid'];
  const { api, calls } = fixture({ items: [
    { chat_id: 'oc_open', is_muted: false, is_mute_at_all: true },
    { chat_id: 'oc_muted', is_muted: true, is_mute_at_all: false },
    { chat_id: 'oc_unknown', is_mute_at_all: false },
    { chat_id: 'oc_string', is_muted: 'false' },
    { chat_id: 'oc_conflict', is_muted: false }, { chat_id: 'oc_conflict', is_muted: true },
    { chat_id: 'oc_invalid', is_muted: false }, { chat_id: 'oc_unrequested', is_muted: false },
  ], invalid_ids: ['oc_invalid'] });
  assert.deepEqual(await api.unmuted([]), new Set());
  assert.deepEqual(await api.unmuted([...ids, 'oc_open', 'not-a-chat', null]), new Set(['oc_open']));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ['--profile', 'fixture', 'im', 'chat.user_setting', 'batch_query',
    '--data', '-', '--as', 'user', '--format', 'json']);
  assert.deepEqual(JSON.parse(calls[0].input), { chat_ids: ids });
});

test('mute lookup chunks at ten and fails closed on incomplete or failed batches', async () => {
  const ids = Array.from({ length: 22 }, (_, i) => 'oc_chat' + i);
  const { api, calls } = fixture(new Error('fixture-private'), {},
    { items: [{ chat_id: ids[20], is_muted: false }, { chat_id: ids[0], is_muted: false }] });
  assert.deepEqual(await api.unmuted(ids), new Set([ids[20]]));
  const batches = calls.map(c => JSON.parse(c.input).chat_ids);
  assert.deepEqual(batches.map(b => b.length), [10, 10, 2]);
  assert.deepEqual(batches.flat(), ids);
});

test('internal search and name lookups use the personal account, stdin filters, and exact pagination', async () => {
  const pages = [{ items: [1], page_token: 'abc' }, { items: [2] }, { chats: [group] }];
  const { api, calls } = fixture(...pages);
  const chatIds = ['oc_group'];
  assert.deepEqual(await api.notificationSearch({ start: 101, end: 500 }), pages[0]);
  assert.deepEqual(await api.notificationSearch({ start: 101, end: 500, chatIds, token: 'abc' }), pages[1]);
  assert.deepEqual(await api.notificationNames(chatIds), pages[2]);
  const prefix = ['--profile', 'fixture', 'api', 'POST'];
  const suffix = ['--data', '-', '--as', 'user', '--format', 'json'];
  for (const [index, { args, input }] of calls.slice(0, 2).entries()) {
    assert.deepEqual(args.slice(0, 6), [...prefix, '/open-apis/im/v1/messages/search', '--params']);
    assert.deepEqual(JSON.parse(args[6]), index ? { page_size: 50, page_token: 'abc' } : { page_size: 50 });
    assert.deepEqual(args.slice(7), suffix);
    assert.deepEqual(JSON.parse(input), { query: '', filter: {
      time_range: { start_time: 101, end_time: 500 }, ...(index ? { chat_ids: chatIds } : {}),
    } });
  }
  assert.deepEqual(calls[2].args, [...prefix, '/open-apis/im/v1/chats/batch_query', ...suffix]);
  assert.deepEqual(JSON.parse(calls[2].input), { chat_ids: chatIds });
});

test('alert search and name errors cannot leak raw failure text or use a bot identity', async () => {
  const { api } = fixture(
    { raw: { code: 1, stderr: JSON.stringify({ error: { type: 'permission', message: 'fixture-private' } }) } },
    { raw: { code: 0, stdout: JSON.stringify({ ok: true, identity: 'bot', data: { name: 'fixture-private' } }) } });
  await assert.rejects(api.notificationSearch({ start: 1, end: 2 }), err =>
    /权限/.test(err.message) && !err.message.includes('fixture-private'));
  await assert.rejects(api.notificationNames(['oc_group']), err =>
    /本人身份/.test(err.message) && !err.message.includes('fixture-private'));
});
