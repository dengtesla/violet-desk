'use strict';

// Every test replaces the process runner. No credentials, CLI, or network access.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { Feishu, resolveCli, SCOPES } = require('../src/feishu.cjs');

const chat = 'oc_demo';
const bot = { chat_id: chat, name: '星灯', chat_mode: 'p2p', p2p_target_type: 'bot', p2p_target_id: 'private' };
const directory = { chats: [bot] };

function setup(...responses) {
  const calls = [];
  const cli = new Feishu({
    profile: 'fixture', exe: 'never-executed',
    run: async (exe, args, input, options) => {
      calls.push({ exe, args, input, options });
      const fixture = responses.shift();
      const res = typeof fixture === 'function' ? await fixture(options) : fixture;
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
        deleted: false, image: false, text: '标题\n第一行\n次行' },
      { id: 'om_alpha', chatId: chat, role: 'bot', createdAt: 1730000000123, updatedAt: 1730000000456,
        deleted: false, image: false, text: '你好' },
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

const key = 'img_v3_fixture-alpha';
const photo = row({ msg_type: 'image', body: { content: JSON.stringify({ image_key: key }) } });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1kAAAAASUVORK5CYII=', 'base64');
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
function download(bytes) {
  return async ({ cwd }) => {
    await fs.writeFile(path.join(cwd, 'preview.bin'), bytes);
    return { saved_path: path.join(cwd, 'preview.bin'), size_bytes: bytes.length };
  };
}

test('images can only be fetched by their original message in the verified conversation', async () => {
  const { cli, calls } = setup({ chats: [bot, { ...bot, chat_id: 'oc_second' }] },
    { items: [photo] }, download(png), { items: [{ ...photo, deleted: true }] });
  await cli.bots();
  await assert.rejects(cli.image(chat, photo.message_id), /没有此图片/);
  const page = await cli.history(chat);
  assert.equal(page.messages[0].image, true);
  assert.equal(page.messages[0].text, '图片');
  assert.ok(!JSON.stringify(page).includes(key));
  await assert.rejects(cli.image('oc_second', photo.message_id), /没有此图片/);
  await assert.rejects(cli.image('oc_unknown', photo.message_id), /选择/);
  await assert.rejects(cli.image(chat, key), /没有此图片/);
  assert.equal(calls.length, 2);
  assert.equal(await cli.image(chat, photo.message_id), 'data:image/png;base64,' + png.toString('base64'));
  const { args, options } = calls[2];
  assert.deepEqual(args, ['--profile', 'fixture', 'im', '+messages-resources-download',
    '--message-id', photo.message_id, '--file-key', key, '--type', 'image', '--output', 'preview.bin',
    '--as', 'user', '--format', 'json']);
  assert.equal(path.dirname(options.cwd), await fs.realpath(tmpdir()));
  await assert.rejects(fs.stat(options.cwd), { code: 'ENOENT' });
  const removed = await cli.history(chat);
  assert.equal(removed.messages[0].image, false);
  await assert.rejects(cli.image(chat, photo.message_id), /没有此图片/);
  assert.equal(calls.length, 4);
});

test('rich text keeps its caption and provides the first inline picture without exposing its resource key', async () => {
  const { cli } = setup(directory, { items: [row({ msg_type: 'post', body: { content: { zh_cn: {
    content: [[{ tag: 'text', text: '图注' }, { tag: 'img', image_key: key }]],
  } } } })] }, download(gif), directory);
  await cli.bots();
  const page = await cli.history(chat);
  assert.equal(page.messages[0].text, '图注');
  assert.equal(page.messages[0].image, true);
  assert.equal(await cli.image(chat, photo.message_id), 'data:image/gif;base64,' + gif.toString('base64'));
  await cli.bots();
  await assert.rejects(cli.image(chat, photo.message_id), /没有此图片/);
});

test('rejects resource keys that are malformed or belong to a rejected page', async () => {
  const { cli, calls } = setup(directory, { items: [photo, row({ chat_id: 'oc_wrong' })] },
    { items: [{ ...photo, body: { content: { image_key: 'img_../../private' } } },
      { ...photo, message_id: '--bad' }, { ...photo, message_id: 'om_file', msg_type: 'file' }] });
  await cli.bots();
  await assert.rejects(cli.history(chat), /其他会话/);
  await assert.rejects(cli.image(chat, photo.message_id), /没有此图片/);
  const page = await cli.history(chat);
  assert.ok(page.messages.every(m => m.image === false));
  await assert.rejects(cli.image(chat, '--bad'), /没有此图片/);
  await assert.rejects(cli.image(chat, photo.message_id), /没有此图片/);
  assert.equal(calls.length, 3);
});

test('accepts JPEG and WebP by binary header rather than an extension', async () => {
  const jpeg = Buffer.from('ffd8ffc0000b080001000101011100ffd9', 'hex');
  const webp = Buffer.from('5249464612000000574542505650384c050000002f0000000000', 'hex');
  const { cli } = setup(directory, { items: [photo] }, download(jpeg), download(webp));
  await cli.bots();
  await cli.history(chat);
  assert.match(await cli.image(chat, photo.message_id), /^data:image\/jpeg;base64,/);
  assert.match(await cli.image(chat, photo.message_id), /^data:image\/webp;base64,/);
});

test('oversized and non-image files, directory tricks and access failures clean up temporary files', async () => {
  const huge = Buffer.from(png);
  huge.writeUInt32BE(20000, 16);
  const { cli, calls } = setup(directory, { items: [photo] },
    download(Buffer.from('<svg onload="malicious()"></svg>')), download(huge),
    async ({ cwd }) => {
      const file = path.join(cwd, 'preview.bin');
      await fs.writeFile(file, png);
      await fs.truncate(file, 8 * 1024 * 1024 + 1);
      return {};
    },
    async ({ cwd }) => {
      await fs.writeFile(path.join(cwd, 'other.png'), png);
      return { saved_path: 'other.png' };
    },
    async ({ cwd }) => {
      await fs.mkdir(path.join(cwd, 'preview.bin'));
      return {};
    },
    async ({ cwd }) => {
      await fs.writeFile(path.join(cwd, 'preview.bin'), png);
      return { raw: { code: 1, stderr: JSON.stringify({ error: { type: 'permission', message: key } }) } };
    });
  await cli.bots();
  await cli.history(chat);
  for (let i = 0; i < 6; i++) {
    await assert.rejects(cli.image(chat, photo.message_id), err => {
      assert.ok(!err.message.includes(key) && !err.message.includes(photo.message_id));
      assert.match(err.message, i === 5 ? /im:message:readonly/ : /图片/);
      return true;
    });
    await assert.rejects(fs.stat(calls.at(-1).options.cwd), { code: 'ENOENT' });
  }
  assert.equal(new Set(calls.slice(2).map(c => c.options.cwd)).size, 6);
});

test('sendImage uploads validated images cleanly, supports image+caption post messages, and deletes temp files', async () => {
  const pngUrl = 'data:image/png;base64,' + png.toString('base64');
  let seenUploadBytes = null;
  const { cli, calls } = setup(
    directory,
    async ({ cwd }) => {
      seenUploadBytes = await fs.readFile(path.join(cwd, 'upload.png'));
      return { message_id: 'om_sent_img', chat_id: chat };
    },
    async ({ cwd }) => {
      assert.ok((await fs.readFile(path.join(cwd, 'upload.png'))).equals(png));
      return { image_key: key };
    },
    { message_id: 'om_sent_post', chat_id: chat },
  );
  await cli.bots();

  // Image-only send uses --image with a relative filename in a private temp cwd
  assert.deepEqual(await cli.sendImage(chat, pngUrl, '', 'img-key-1'), { id: 'om_sent_img', chatId: chat });
  assert.ok(seenUploadBytes.equals(png));
  assert.deepEqual(calls[1].args, ['--profile', 'fixture', 'im', '+messages-send', '--chat-id', chat,
    '--image', 'upload.png', '--idempotency-key', 'img-key-1', '--as', 'user', '--format', 'json']);
  await assert.rejects(fs.stat(calls[1].options.cwd), { code: 'ENOENT' });

  // Image + caption uploads via im images create and sends one combined post message
  assert.deepEqual(await cli.sendImage(chat, pngUrl, '第一行\n第二行', 'img-key-2'), { id: 'om_sent_post', chatId: chat });
  assert.deepEqual(calls[2].args, ['--profile', 'fixture', 'im', 'images', 'create',
    '--data', JSON.stringify({ image_type: 'message' }), '--file', 'image=upload.png', '--as', 'user', '--format', 'json']);
  assert.deepEqual(calls[3].args, ['--profile', 'fixture', 'im', '+messages-send', '--chat-id', chat,
    '--msg-type', 'post', '--content', '-', '--idempotency-key', 'img-key-2', '--as', 'user', '--format', 'json']);
  assert.deepEqual(JSON.parse(calls[3].input), {
    zh_cn: { title: '', content: [[{ tag: 'text', text: '第一行' }], [{ tag: 'text', text: '第二行' }], [{ tag: 'img', image_key: key }]] },
  });
  await assert.rejects(fs.stat(calls[2].options.cwd), { code: 'ENOENT' });
});

test('sendImage rejects invalid payloads before CLI execution and surfaces im:resource permission hints', async () => {
  const pngUrl = 'data:image/png;base64,' + png.toString('base64');
  const fakePng = 'data:image/png;base64,' + Buffer.from('<svg onload="alert(1)"></svg>').toString('base64');
  const { cli, calls } = setup(
    directory,
    { raw: { code: 1, stderr: JSON.stringify({ error: { type: 'permission', message: 'fixture-private' } }) } },
  );
  await cli.bots();
  await assert.rejects(cli.sendImage('oc_other', pngUrl), /选择/);
  await assert.rejects(cli.sendImage(chat, fakePng), /格式不支持/);
  await assert.rejects(cli.sendImage(chat, 'data:text/plain;base64,YQ=='), /仅支持/);
  await assert.rejects(cli.sendImage(chat, pngUrl, 'x'.repeat(4001)), /4000/);
  assert.equal(calls.length, 1);

  await assert.rejects(cli.sendImage(chat, pngUrl, '', 'img-perm'), err => {
    assert.match(err.message, /im:resource/);
    assert.doesNotMatch(err.message, /fixture-private/);
    return true;
  });
  await assert.rejects(fs.stat(calls[1].options.cwd), { code: 'ENOENT' });
});
