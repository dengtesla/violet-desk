'use strict';

// Every test replaces the process runner. No credentials, CLI, or network access.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Feishu, resolveCli, SCOPES } = require('../src/feishu.cjs');

const chat = 'oc_demo';
const bot = { chat_id: chat, name: '星灯', chat_mode: 'p2p', p2p_target_type: 'bot', p2p_target_id: 'private' };
const directory = { chats: [bot] };

function setup(...responses) {
  const calls = [];
  const cli = new Feishu({
    profile: 'fixture', exe: 'never-executed',
    run: async (exe, args, input) => {
      calls.push({ exe, args, input });
      const res = responses.shift();
      if (res instanceof Error) throw res;
      if (res?.raw) return res.raw;
      return { code: 0, stdout: JSON.stringify({ ok: true, identity: 'user', data: res }), stderr: '' };
    },
  });
  return { cli, calls };
}

function row(overrides = {}) {
  return {
    chat_id: chat, message_id: 'om_alpha', sender: { sender_type: 'app' },
    create_time: '1730000000123', update_time: '1730000000456',
    body: { content: JSON.stringify({ text: '你好' }) }, msg_type: 'text', ...overrides,
  };
}

test('respects local CLI override and requests only the four single-chat scopes', () => {
  const previous = process.env.LARK_CLI_PATH;
  try {
    process.env.LARK_CLI_PATH = 'example cli';
    assert.equal(resolveCli(), 'example cli');
  } finally {
    if (previous === undefined) delete process.env.LARK_CLI_PATH;
    else process.env.LARK_CLI_PATH = previous;
  }
  assert.deepEqual(SCOPES.split(' '), ['im:chat:read', 'im:message', 'im:message.p2p_msg:get_as_user', 'im:message.send_as_user']);
});

test('directory is paginated, bot-only, deduplicated by ID, and does not fetch messages', async () => {
  const { cli, calls } = setup({
    chats: [bot, { ...bot, chat_id: 'oc_human', p2p_target_type: 'user' },
      { ...bot, chat_id: 'oc_group', chat_mode: 'group' }, { ...bot, chat_id: 'oc_missing', p2p_target_type: undefined },
      { ...bot, chat_id: 'bad id' }, { ...bot, chat_id: 'oc_empty', name: '' }],
    has_more: true, page_token: 'cursor',
  }, { chats: [bot, { ...bot, chat_id: 'oc_b', p2p_target_type: 'app' }] });
  assert.deepEqual(await cli.bots(), [{ name: '星灯', chatId: chat }, { name: '星灯', chatId: 'oc_b' }]);
  assert.equal(calls.length, 2);
  for (const { args, exe } of calls) {
    assert.equal(exe, 'never-executed');
    assert.deepEqual(args.slice(0, 6), ['--profile', 'fixture', 'im', '+chat-list', '--types', 'p2p']);
    assert.deepEqual(args.slice(-4), ['--as', 'user', '--format', 'json']);
  }
  assert.deepEqual(calls[1].args.slice(-6, -4), ['--page-token', 'cursor']);
  await assert.rejects(cli.send('oc_human', 'test'), /选择/);
  await assert.rejects(cli.history('oc_group'), /选择/);
  assert.equal(calls.length, 2);
});

test('stale or partial results do not permit sending', async () => {
  const partial = { ...directory, page_token: 'loop', has_more: true };
  const { cli, calls } = setup(directory, partial, partial);
  await assert.rejects(cli.send(chat, 'test'), /选择/);
  await cli.bots();
  await assert.rejects(cli.bots(), /完整/);
  await assert.rejects(cli.send(chat, 'test'), /选择/);
  assert.equal(calls.length, 3);
});

test('history normalizes time, roles, and rich text in newest-first order', async () => {
  const { cli, calls } = setup(directory, {
    has_more: true, page_token: 'second',
    items: [
      row(),
      row({ message_id: 'om_beta', create_time: '1730000005', update_time: null, sender: { sender_type: 'user' },
        msg_type: 'post', body: { content: { title: '标题', content: [[{ text: '第一' }, { text: '行' }], [{ text: '次行' }]] } } }),
    ],
  });
  await cli.bots();
  const result = await cli.history(chat, { size: 10, token: 'first' });
  assert.deepEqual(result, {
    hasMore: true, token: 'second',
    messages: [
      { id: 'om_beta', chatId: chat, role: 'me', createdAt: 1730000005000, updatedAt: 1730000005000,
        deleted: false, text: '标题\n第一行\n次行' },
      { id: 'om_alpha', chatId: chat, role: 'bot', createdAt: 1730000000123, updatedAt: 1730000000456,
        deleted: false, text: '你好' },
    ],
  });
  const args = calls[1].args;
  assert.deepEqual(args.slice(2, 6), ['api', 'GET', '/open-apis/im/v1/messages', '--params']);
  assert.deepEqual(JSON.parse(args[6]), { container_id_type: 'chat', container_id: chat, page_size: 10,
    sort_type: 'ByCreateTimeDesc', page_token: 'first' });
  assert.deepEqual(args.slice(-4), ['--as', 'user', '--format', 'json']);
});

test('does not display deleted text, malformed messages, or another conversation', async () => {
  const { cli } = setup(directory, { items: [
    row({ deleted: true }), row({ message_id: 'om_card', msg_type: 'interactive', body: { content: 'not-json' } }),
  ] }, { items: [row(), row({ chat_id: 'oc_foreign' })] });
  await cli.bots();
  const { messages } = await cli.history(chat);
  assert.equal(messages[0].deleted, true);
  assert.match(messages[0].text, /撤回/);
  assert.match(messages[1].text, /卡片/);
  await assert.rejects(cli.history(chat), /其他会话/);
  await assert.rejects(cli.history(chat, { size: 51 }), /大小/);
});

test('sends one literal user message via stdin with the given idempotency key', async () => {
  const { cli, calls } = setup(directory, { message_id: 'om_send', chat_id: chat });
  await cli.bots();
  const text = '@input.txt\n--as bot & $(ignored) ✨';
  await assert.rejects(cli.send(chat, ' '), /文字/);
  await assert.rejects(cli.send(chat, text, '--invalid'), /标识/);
  assert.deepEqual(await cli.send(chat, text, 'unique-17'), { id: 'om_send', chatId: chat });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].input, text);
  assert.deepEqual(calls[1].args, ['--profile', 'fixture', 'im', '+messages-send', '--chat-id', chat,
    '--text', '-', '--idempotency-key', 'unique-17', '--as', 'user', '--format', 'json']);
});

test('uncertain sends are never retried, and failures are redacted', async () => {
  for (const response of [
    new Error('fixture-private'), { message_id: 'om_wrong', chat_id: 'oc_fixture-private' }, {},
    { raw: { code: 1, stderr: JSON.stringify({ error: { type: 'permission', message: 'fixture-private' } }) } },
  ]) {
    const { cli, calls } = setup(directory, response);
    await cli.bots();
    await assert.rejects(cli.send(chat, 'fixture-private'), err => {
      assert.match(err.message, /核对/);
      assert.doesNotMatch(err.message, /fixture-private/);
      return true;
    });
    assert.equal(calls.length, 2);
  }
});

test('rejects a bot identity even when the CLI reports success', async () => {
  const { cli } = setup({ raw: { code: 0, stdout: JSON.stringify({ identity: 'bot', data: directory }) } });
  await assert.rejects(cli.bots(), /本人身份/);
});
