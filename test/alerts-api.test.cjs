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

test('notificationSearch forwards valid chatType and isAtMe filters and rejects unsupported values', async () => {
  const { api, calls } = fixture({ items: [] }, { items: [] });
  await assert.rejects(api.notificationSearch({ start: 101, end: 500, chatType: 'topic' }));
  await assert.rejects(api.notificationSearch({ start: 101, end: 500, isAtMe: 'yes' }));
  assert.equal(calls.length, 0);
  await api.notificationSearch({ start: 101, end: 500, chatType: 'p2p' });
  await api.notificationSearch({ start: 101, end: 500, chatIds: ['oc_group'], isAtMe: true });
  assert.deepEqual(JSON.parse(calls[0].input), {
    query: '',
    filter: { time_range: { start_time: 101, end_time: 500 }, chat_type: 'p2p' },
  });
  assert.deepEqual(JSON.parse(calls[1].input), {
    query: '',
    filter: { time_range: { start_time: 101, end_time: 500 }, chat_ids: ['oc_group'], is_at_me: true },
  });
});

test('notificationRead queries read_status in batches of 50 and fails open on errors', async () => {
  const ids = Array.from({ length: 52 }, (_, i) => 'om_r' + i);
  const { api, calls } = fixture(
    { items: [{ message_id: ids[0], is_read: true }, { message_id: ids[1], is_read: false }, { message_id: 'om_other', is_read: true }] },
    new Error('fixture-private'),
  );
  const read = await api.notificationRead([...ids, ids[0], 'bad-id', null]);
  assert.deepEqual([...read], [ids[0]]);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].args, ['--profile', 'fixture', 'im', 'messages', 'read_status', '--data', '-', '--as', 'user', '--format', 'json']);
  assert.equal(JSON.parse(calls[0].input).message_ids.length, 50);
  assert.equal(JSON.parse(calls[1].input).message_ids.length, 2);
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

test('group alert metadata distinguishes folded replies from roots and ordinary quotes', async () => {
  const message = (message_id, fields = {}) => ({
    message_id, chat_id: 'oc_group', deleted: false, msg_type: 'text',
    body: { content: 'fixture-private' }, sender: { id: 'ou_example' }, ...fields,
  });
  const ids = ['om_top', 'om_parent', 'om_child', 'om_quote', 'om_self', 'om_empty',
    'om_deleted', 'om_system', 'om_badchat', 'om_recalled'];
  const { api, calls } = fixture({ items: [
    message('om_top', { thread_id: 'omt_topic' }),
    message('om_parent', { thread_id: 'omt_topic', parent_id: 'om_top' }),
    message('om_child', { thread_id: 'omt_topic', root_id: 'om_top', parent_id: 'om_child' }),
    message('om_quote', { parent_id: 'om_top', root_id: 'om_top', thread_id: '' }),
    message('om_self', { thread_id: 'omt_topic', parent_id: 'om_self', root_id: 'om_self' }),
    message('om_empty', { thread_id: 'omt_topic', root_id: '', parent_id: null }),
    message('om_deleted', { deleted: true }),
    message('om_system', { msg_type: 'system' }),
    message('om_recalled', { msg_type: 'RECALLED' }),
    message('om_badchat', { chat_id: '../invalid' }),
    message('om_extra'), null,
  ] });
  assert.deepEqual(await api.notificationGroupMeta(ids), [
    { id: 'om_top', chatId: 'oc_group', reply: false },
    { id: 'om_parent', chatId: 'oc_group', reply: true },
    { id: 'om_child', chatId: 'oc_group', reply: true },
    { id: 'om_quote', chatId: 'oc_group', reply: false },
    { id: 'om_self', chatId: 'oc_group', reply: false },
    { id: 'om_empty', chatId: 'oc_group', reply: false },
    { id: 'om_deleted', chatId: 'oc_group', skip: true },
    { id: 'om_system', chatId: 'oc_group', skip: true },
    { id: 'om_recalled', chatId: 'oc_group', skip: true },
  ]);
  const { args, input } = calls[0];
  const projection = args[8];
  assert.deepEqual(args, ['--profile', 'fixture', 'api', 'GET', '/open-apis/im/v1/messages/mget',
    '--params', '-', '--jq', projection, '--as', 'user', '--format', 'json']);
  for (const field of ['message_id', 'chat_id', 'thread_id', 'parent_id', 'root_id', 'deleted', 'msg_type']) {
    assert.ok(projection.includes(field));
  }
  assert.doesNotMatch(projection, /body|content|sender|mentions|fixture-private|om_top/);
  assert.deepEqual(JSON.parse(input), { message_ids: ids });
  await assert.rejects(api.history('oc_group'), /选择/);
  await assert.rejects(api.send('oc_group', 'test'), /选择/);
  assert.equal(calls.length, 1);
});

test('group metadata validates the entire batch before any CLI request', async () => {
  const { api, calls } = fixture({ raw: { code: 0, stdout: '{"items":[]}' } }, { items: [] });
  const ids = Array.from({ length: 50 }, (_, n) => 'om_item' + n);
  assert.deepEqual(await api.notificationGroupMeta([]), []);
  for (const invalid of [null, 'om_item', [...ids, 'om_more'], ['om_ok', '../invalid'], ['om_'], [null]]) {
    await assert.rejects(api.notificationGroupMeta(invalid));
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(await api.notificationGroupMeta([ids[0]]), []);
  assert.deepEqual(await api.notificationGroupMeta(ids), []);
  assert.deepEqual(calls.map(c => JSON.parse(c.input).message_ids), [[ids[0]], ids]);
});

test('topic lookup accepts both topic representations, rejects ambiguous modes and uses stdin', async () => {
  const { api, calls } = fixture(
    { chat_mode: 'topic' },
    { ...group, group_message_type: 'thread' },
    { ...group, group_message_type: 'chat', description: 'fixture-private' },
    { ...group, group_message_type: 'unknown' }, { chat_mode: 'p2p' }, {},
    { chat_id: 'oc_other', chat_mode: 'topic' });
  await assert.rejects(api.notificationTopicChat('../invalid'));
  assert.equal(calls.length, 0);
  for (const result of [true, true, false]) {
    assert.equal(await api.notificationTopicChat('oc_group'), result);
  }
  for (let i = 0; i < 4; i++) await assert.rejects(api.notificationTopicChat('oc_group'));
  assert.equal(calls.length, 7);
  for (const { args, input } of calls) {
    assert.deepEqual(args, ['--profile', 'fixture', 'im', 'chats', 'get', '--params', '-',
      '--as', 'user', '--format', 'json']);
    assert.deepEqual(JSON.parse(input), { chat_id: 'oc_group' });
  }
});

test('group alert checks reject bot credentials, malformed payloads and private CLI errors', async () => {
  for (const lookup of [api => api.notificationGroupMeta(['om_top']), api => api.notificationTopicChat('oc_group')]) {
    const { api } = fixture(
      { raw: { code: 0, stdout: JSON.stringify({ ok: true, identity: 'bot', data: { chat_mode: 'topic', items: [] } }) } },
      { raw: { code: 1, stderr: JSON.stringify({ error: { message: 'fixture-private' } }) } },
      new Error('fixture-private oc_group om_top'), { items: 'fixture-private' });
    await assert.rejects(lookup(api), /本人身份/);
    for (let i = 0; i < 3; i++) {
      await assert.rejects(lookup(api), error => {
        assert.doesNotMatch(error.message, /fixture-private|oc_group|om_top/);
        return true;
      });
    }
  }
});
