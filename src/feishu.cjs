'use strict';

// Main process only. The official CLI keeps OAuth credentials in its own store.
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { constants, existsSync } = require('node:fs');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const path = require('node:path');

const PROFILE = process.env.KAIJI_CLI_PROFILE || 'feishu-pet';
const SCOPES = 'im:chat:read im:message im:message.p2p_msg:get_as_user im:message.send_as_user';
const MISSING_TOOL = '未找到飞书命令行工具，请安装 lark-cli。';
const INVALID = '飞书响应格式异常，请检查工具版本和授权。';
const INCOMPLETE = '飞书未返回完整的会话列表，请重新连接。';
const MAX_IMAGE = 8 * 1024 * 1024;
const IMAGE_FILE = 'preview.bin';
const IMAGE_INVALID = '图片格式不支持、文件过大或无法读取，请在飞书查看。';

function resolveCli() {
  if (process.env.LARK_CLI_PATH) return process.env.LARK_CLI_PATH;
  const windows = process.platform === 'win32';
  const name = windows ? 'lark-cli.exe' : 'lark-cli';
  const candidates = [];
  if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, 'bin', name));
  if (!__dirname.includes('app.asar')) candidates.push(path.resolve(__dirname, '../.tools', name));
  if (windows && !__dirname.includes('app.asar')) {
    candidates.push(path.resolve(__dirname, '../../.tools/lark-cli-1.0.102', name));
  }
  // Finder doesn't necessarily inherit the user's shell PATH.
  if (process.platform === 'darwin') candidates.push('/opt/homebrew/bin/lark-cli', '/usr/local/bin/lark-cli');
  return candidates.find(file => existsSync(file)) || name;
}

function runCli(exe, args, input, { cwd } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(exe, args, {
      cwd, shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1',
        LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1',
      },
    });
    let bytes = 0;
    const stdout = [], stderr = [];
    const abort = () => {
      proc.kill('SIGKILL');
      reject(new Error('CLI_TIMEOUT'));
    };
    const timer = setTimeout(abort, 25000);
    for (const [stream, chunks] of [[proc.stdout, stdout], [proc.stderr, stderr]]) {
      stream.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 8 * 1024 * 1024) return abort();
        chunks.push(chunk);
      });
      stream.once('error', abort);
    }
    proc.once('error', err => { clearTimeout(timer); reject(err); });
    proc.once('close', code => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) });
    });
    // An early CLI exit can close stdin before the write completes. Never retry it.
    proc.stdin.once('error', abort);
    proc.stdin.end(input, 'utf8');
  });
}

function parse(value) {
  try { return JSON.parse(String(value).replace(/^\uFEFF/, '')); }
  catch { return null; }
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function failure(response) {
  // Never send raw CLI responses, credentials, chat IDs or text to the renderer.
  const err = response.error || {};
  const type = String(err.type || '');
  const subtype = String(err.subtype || '');
  const code = String(err.code || response.code || '');
  if (type === 'config' || /profile/i.test(err.message || '')) return '本机尚未配置飞书应用，请先连接已有应用。';
  if (code === '230038') return '飞书限制了跨组织私聊。';
  if (['230020', '99991403', '99991400'].includes(code)) return '飞书请求达到限制，请稍后再试。';
  if (['231203', '231204'].includes(code)) return '飞书限制了此会话的历史消息访问。';
  if (['230027', '99991679', '99991672'].includes(code) || /scope/.test(subtype) || /permission/.test(type)) {
    return '飞书消息权限不足，请检查应用与个人授权。';
  }
  if (/auth/.test(type) || /login|token/.test(subtype)) return '飞书个人授权不可用或已过期，请重新授权。';
  if (/transport|network/.test(type)) return '暂时无法连接飞书，请检查网络。';
  return '飞书请求失败，请核对授权或网络。';
}

function imageKey(row, body) {
  if (row.deleted || !/^om_[A-Za-z0-9_-]{1,256}$/.test(row.message_id)) return null;
  let key;
  if (row.msg_type === 'image') key = body?.image_key || body?.file_key;
  if (row.msg_type === 'post') {
    const post = body?.zh_cn || body?.en_us || body;
    if (Array.isArray(post?.content)) {
      key = post.content.flat().find(element => element?.tag === 'img')?.image_key;
    }
  }
  return typeof key === 'string' && /^img_[A-Za-z0-9_-]{1,256}$/.test(key) ? key : null;
}

function preview(row, body, image) {
  if (row.deleted) return '消息已撤回';
  if (row.msg_type === 'image') return '图片';
  if (row.msg_type === 'text' && typeof body?.text === 'string') return body.text;
  if (row.msg_type === 'post') {
    const post = body?.zh_cn || body?.en_us || body;
    const lines = Array.isArray(post?.content) ? post.content : [];
    const text = [post?.title, ...lines.map(line => Array.isArray(line)
      ? line.map(e => e?.text || e?.user_name || '').join('') : ''
    )].join('\n').trim();
    if (text) return text;
    if (image) return '图片';
  }
  const labels = { image: '图片', interactive: '消息卡片', audio: '语音', file: '文件', media: '视频', sticker: '表情' };
  return '收到一条' + (Object.hasOwn(labels, row.msg_type) ? labels[row.msg_type] : '消息') + '，请在飞书查看。';
}

// Never infer the media type from the server-provided filename or extension.
// Check dimensions before asking a browser decoder to allocate the bitmap.
function imageType(b) {
  const four = offset => b.toString('latin1', offset, offset + 4);
  const sized = (kind, w, h) => w && h && w <= 16384 && h <= 16384 && w*h <= 32000000 ? kind : null;
  if (b.length < 14) return null;
  if (b.length >= 33 && b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
      four(12) === 'IHDR' && b.readUInt32BE(8) === 13) {
    return sized('png', b.readUInt32BE(16), b.readUInt32BE(20));
  }
  if (/^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return sized('gif', b.readUInt16LE(6), b.readUInt16LE(8));
  if (b.length >= 25 && four(0) === 'RIFF' && four(8) === 'WEBP' && b.readUInt32LE(4) + 8 === b.length) {
    const tag = four(12);
    if (tag === 'VP8L' && b[20] === 0x2f) {
      const bits = b.readUInt32LE(21);
      return sized('webp', (bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
    }
    if (b.length < 30) return null;
    if (tag === 'VP8X') return sized('webp', b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1);
    if (tag === 'VP8 ' && b.readUIntBE(23, 3) === 0x9d012a) {
      return sized('webp', b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
    }
  }
  if (b.readUInt16BE(0) === 0xffd8) {
    for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; }
      const length = b.readUInt16BE(i + 2);
      if (length < 2 || i + 2 + length > b.length || marker === 0xda || marker === 0xd9) return null;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
        return sized('jpeg', b.readUInt16BE(i + 7), b.readUInt16BE(i + 5));
      }
      i += length + 2;
    }
  }
  return null;
}

async function loadPreview(dir) {
  // Only read the fixed file under the private temporary directory. Ignore all
  // paths returned in CLI JSON, including absolute or parent-relative ones.
  const file = path.join(dir, IMAGE_FILE);
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > MAX_IMAGE ||
      path.relative(dir, await fs.realpath(file)) !== IMAGE_FILE) throw new Error();
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const current = await handle.stat();
    if (!current.isFile() || current.nlink !== 1 || current.size !== stat.size || current.ino !== stat.ino) throw new Error();
    const bytes = Buffer.alloc(current.size);
    let used = 0;
    while (used < bytes.length) {
      const { bytesRead } = await handle.read(bytes, used, bytes.length - used, used);
      if (!bytesRead) throw new Error();
      used += bytesRead;
    }
    const type = imageType(bytes);
    if (!type) throw new Error();
    return 'data:image/' + type + ';base64,' + bytes.toString('base64');
  } finally {
    await handle.close();
  }
}

// Decode and verify an outbound data URL strictly by binary magic bytes and dimensions.
function decodeImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') throw new Error('请选择有效的图片。');
  const match = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(dataUrl);
  if (!match) throw new Error('仅支持发送 PNG、JPEG、WebP 或 GIF 图片。');
  const b64 = match[1].replace(/\s+/g, '');
  if (!b64 || Math.floor(b64.length * 3 / 4) > MAX_IMAGE + 4) {
    throw new Error('图片过大，请控制在 8 MB 以内。');
  }
  const bytes = Buffer.from(b64, 'base64');
  if (!bytes.length || bytes.length > MAX_IMAGE) throw new Error('图片过大，请控制在 8 MB 以内。');
  const type = imageType(bytes);
  if (!type) throw new Error('图片格式不支持或尺寸过大，请使用 PNG、JPEG、WebP 或 GIF。');
  return { bytes, type, ext: type === 'jpeg' ? 'jpg' : type };
}

function buildPostWithImage(text, imageKeyValue) {
  const lines = text.split(/\r?\n/).map(line => [{ tag: 'text', text: line }]);
  lines.push([{ tag: 'img', image_key: imageKeyValue }]);
  return JSON.stringify({ zh_cn: { title: '', content: lines } });
}

function milliseconds(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) return 0;
  return n < 100000000000 ? n * 1000 : n;
}

class Feishu {
  #allowed = new Set();
  #images = new Map();
  #run;
  #exe;
  #profile;

  constructor({ run = runCli, exe = resolveCli(), profile = PROFILE } = {}) {
    this.#run = run;
    this.#exe = exe;
    this.#profile = profile;
  }

  async #request(args, input = '', options) {
    let proc;
    try {
      proc = await this.#run(this.#exe, ['--profile', this.#profile, ...args, '--as', 'user', '--format', 'json'], input, options);
    } catch (err) {
      throw new Error(err?.code === 'ENOENT' ? MISSING_TOOL : '飞书工具启动失败或响应超时。');
    }
    const response = [parse(proc.stdout), parse(proc.stderr)].find(isObject);
    if (!response) throw new Error(INVALID);
    if (proc.code !== 0 || response.ok === false || Number(response.code ?? 0) !== 0) {
      throw new Error(failure(response));
    }
    if (response.identity !== undefined && response.identity !== 'user') {
      throw new Error('飞书未按本人身份执行，已停止。');
    }
    const data = response.data ?? response;
    if (!isObject(data)) throw new Error(INVALID);
    return data;
  }

  #check(chatId) {
    if (!this.#allowed.has(chatId)) throw new Error('请先选择已验证的机器人单聊。');
  }

  // Alert discovery never grants permission to view or send in a conversation.
  // Keep it independent of both the private bot allowlist and the image cache.
  async notificationChats(token = '') {
    if (typeof token !== 'string' || token.includes('\0')) throw new Error(INCOMPLETE);
    const args = ['im', '+chat-list', '--types', 'p2p,group', '--sort', 'active_time', '--page-size', '100'];
    if (token) args.push('--page-token', token);
    const page = await this.#request(args);
    if (!Array.isArray(page.chats)) throw new Error(INVALID);
    const next = page.has_more ? page.page_token : '';
    if (page.has_more && (typeof next !== 'string' || !next || next === token)) throw new Error(INCOMPLETE);
    const chats = new Map();
    for (const row of page.chats) {
      const chatId = row?.chat_id;
      if (typeof chatId !== 'string' || !/^oc_[A-Za-z0-9_-]+$/.test(chatId)) continue;
      let kind;
      if (['group', 'topic'].includes(row.chat_mode)) kind = 'group';
      else if (row.chat_mode === 'p2p' && ['app', 'bot'].includes(row.p2p_target_type)) kind = 'bot';
      else if (row.chat_mode === 'p2p' && row.p2p_target_type === 'user') kind = 'user';
      else continue;
      const name = typeof row.name === 'string' ? row.name.trim() : '';
      chats.set(chatId, { chatId, name: name || (kind === 'group' ? '飞书群聊' : '飞书单聊'), kind });
    }
    return { chats: [...chats.values()], token: next };
  }

  async notificationUser() {
    try {
      const proc = await this.#run(this.#exe, ['--profile', this.#profile, 'auth', 'status', '--json'], '');
      const status = parse(proc.stdout);
      const id = status?.identities?.user?.openId;
      if (proc.code === 0 && status?.ok !== false && Number(status?.code ?? 0) === 0 &&
          typeof id === 'string' && /^ou_[A-Za-z0-9_-]+$/.test(id)) return id;
    } catch { /* Never propagate a CLI diagnostic containing account details. */ }
    throw new Error('未能确认当前飞书账号，请检查个人授权。');
  }

  async unmuted(chatIds, strict = false) {
    const ids = [...new Set(chatIds)].filter(id => typeof id === 'string' && /^oc_[A-Za-z0-9_-]+$/.test(id));
    const allowed = new Set();
    for (let i = 0; i < ids.length; i += 10) {
      const batch = ids.slice(i, i + 10);
      try {
        const data = await this.#request(['im', 'chat.user_setting', 'batch_query', '--data', '-'],
          JSON.stringify({ chat_ids: batch }));
        if (!Array.isArray(data.items) || (data.invalid_ids != null && !Array.isArray(data.invalid_ids))) throw Error(INVALID);
        const invalid = new Set((data.invalid_ids||[]).map(v=>typeof v==='string'?v:v?.id));
        for (const id of batch) {
          const rows = data.items.filter(row => row?.chat_id === id);
          if (!invalid.has(id) && rows.length === 1 && rows[0].is_muted === false) allowed.add(id);
        }
      } catch (error) {
        if (strict) throw error;
        // Unknown mute status must suppress notifications, never enable them.
      }
    }
    return allowed;
  }

  // Internal calls for the main-process alert worker only. Do not expose raw
  // search results, message contents or batch metadata through renderer IPC.
  async notificationSearch({ start, end, chatIds, chatType, isAtMe, token }) {
    if (chatType !== undefined && !['p2p', 'group'].includes(chatType)) throw Error(INVALID);
    if (isAtMe !== undefined && typeof isAtMe !== 'boolean') throw Error(INVALID);
    const params = { page_size: 50, ...(token ? { page_token: token } : {}) };
    const filter = { time_range: { start_time: start, end_time: end },
      ...(chatIds?.length ? { chat_ids: chatIds } : {}),
      ...(chatType ? { chat_type: chatType } : {}),
      ...(isAtMe ? { is_at_me: true } : {}) };
    return this.#request(['api', 'POST', '/open-apis/im/v1/messages/search',
      '--params', JSON.stringify(params), '--data', '-'], JSON.stringify({ query: '', filter }));
  }

  // Search also returns replies hidden inside old threads. Project away bodies
  // and sender details in the CLI, before the response enters the desktop app.
  async notificationGroupMeta(ids) {
    if (!Array.isArray(ids) || ids.length > 50 ||
        ids.some(id => typeof id !== 'string' || !/^om_[\w-]{1,256}$/.test(id))) throw Error(INVALID);
    if (!ids.length) return [];
    const requested = new Set(ids);
    const projection = '({identity,ok,code} | with_entries(select(.value!=null))) + ' +
      '{items:[.data.items[]|{message_id,chat_id,thread_id,parent_id,root_id,deleted,msg_type}]}';
    const data = await this.#request(['api', 'GET', '/open-apis/im/v1/messages/mget',
      '--params', '-', '--jq', projection], JSON.stringify({message_ids: [...requested]}));
    if (!Array.isArray(data.items)) throw Error(INVALID);
    const result = [];
    for (const row of data.items) {
      const id = row?.message_id, chatId = row?.chat_id;
      if (!requested.has(id) || typeof chatId !== 'string' || !/^oc_[\w-]{1,256}$/.test(chatId)) continue;
      if (row.deleted || ['system', 'recalled', 'deleted'].includes(String(row.msg_type).toLowerCase())) {
        result.push({id, chatId, skip: true});
        continue;
      }
      // An ordinary quote has a parent but no thread. A thread starter has no parent.
      const reply = !!row.thread_id && [row.parent_id, row.root_id].some(parent =>
        typeof parent === 'string' && parent.length > 0 && parent !== id);
      result.push({id, chatId, reply});
    }
    return result;
  }

  async notificationTopicChat(chatId) {
    if (typeof chatId !== 'string' || !/^oc_[\w-]{1,256}$/.test(chatId)) throw Error(INVALID);
    const chat = await this.#request(['im', 'chats', 'get', '--params', '-'], JSON.stringify({chat_id: chatId}));
    if (chat.chat_id !== undefined && chat.chat_id !== chatId) throw Error(INVALID);
    if (chat.chat_mode === 'topic') return true;
    if (chat.chat_mode === 'group' && ['chat', 'thread'].includes(chat.group_message_type)) {
      return chat.group_message_type === 'thread';
    }
    throw Error(INCOMPLETE);
  }

  async notificationNames(chatIds) {
    return this.#request(['api', 'POST', '/open-apis/im/v1/chats/batch_query', '--data', '-'],
      JSON.stringify({ chat_ids: chatIds }));
  }

  // Best-effort check for messages already read in the official Feishu client.
  // Never suppresses alerts if the read_status lookup fails or is unavailable.
  async notificationRead(ids) {
    const unique = [...new Set(ids)].filter(id => typeof id === 'string' && /^om_[\w-]{1,256}$/.test(id));
    const read = new Set();
    for (let i = 0; i < unique.length; i += 50) {
      const batch = unique.slice(i, i + 50);
      try {
        const data = await this.#request(['im', 'messages', 'read_status', '--data', '-'],
          JSON.stringify({ message_ids: batch }));
        if (!Array.isArray(data.items)) continue;
        const requested = new Set(batch);
        for (const row of data.items) {
          if (requested.has(row?.message_id) && row.is_read === true) read.add(row.message_id);
        }
      } catch {
        // Keep unread alerts intact if read_status cannot be queried.
      }
    }
    return read;
  }

  async bots() {
    // Only the verified bot directory crosses the main process boundary. Do not
    // fetch any message history during discovery, even to fill missing names.
    this.#allowed.clear();
    this.#images.clear();
    const bots = new Map(), cursors = new Set();
    let token;
    for (let i = 0; i < 100; i++) {
      const args = ['im', '+chat-list', '--types', 'p2p', '--sort', 'active_time', '--page-size', '100'];
      if (token) args.push('--page-token', token);
      const page = await this.#request(args);
      if (!Array.isArray(page.chats)) throw new Error(INVALID);
      for (const row of page.chats) {
        if (row?.chat_mode !== 'p2p' || !['bot', 'app'].includes(row.p2p_target_type)) continue;
        const chatId = row.chat_id;
        const name = typeof row.name === 'string' ? row.name.trim() : '';
        if (name && typeof chatId === 'string' && /^oc_[a-zA-Z0-9_-]+$/.test(chatId)) {
          bots.set(chatId, { name, chatId });
        }
      }
      if (!page.has_more) {
        this.#allowed = new Set(bots.keys());
        return [...bots.values()];
      }
      token = page.page_token;
      if (typeof token !== 'string' || !token || cursors.has(token)) break;
      cursors.add(token);
    }
    throw new Error(INCOMPLETE);
  }

  async history(chatId, { size = 25, token } = {}) {
    this.#check(chatId);
    const directory = this.#allowed;
    if (!Number.isInteger(size) || size < 1 || size > 50) throw new Error('消息页大小应为 1 至 50。');
    const params = { container_id_type: 'chat', container_id: chatId, page_size: size, sort_type: 'ByCreateTimeDesc' };
    if (token) params.page_token = token;
    const page = await this.#request(['api', 'GET', '/open-apis/im/v1/messages', '--params', JSON.stringify(params)]);
    if (directory !== this.#allowed || !directory.has(chatId)) throw new Error('会话已变更，请重新连接。');
    const items = page.items ?? [];
    if (!Array.isArray(items)) throw new Error(INVALID);
    if (page.has_more && (!page.page_token || page.page_token === token)) throw new Error('消息分页异常，请稍后刷新。');
    const messages = [], resources = new Map();
    for (const row of items) {
      if (row?.chat_id !== chatId || !row.message_id || typeof row.message_id !== 'string') {
        throw new Error('飞书返回了其他会话或无效的消息，已停止读取。');
      }
      const sender = row.sender?.sender_type;
      const raw = row.body?.content;
      const body = typeof raw === 'string' ? parse(raw) : raw;
      resources.set(row.message_id, null);
      if (!['user', 'app', 'bot'].includes(sender)) continue;
      const key = imageKey(row, body);
      if (key) resources.set(row.message_id, key);
      const createdAt = milliseconds(row.create_time);
      messages.push({
        id: row.message_id, chatId, role: sender === 'user' ? 'me' : 'bot',
        text: preview(row, body, key), image: Boolean(key), createdAt, updatedAt: milliseconds(row.update_time) || createdAt,
        deleted: Boolean(row.deleted),
      });
    }
    // Commit only after the entire page passed chat validation. Never expose
    // resource keys to the renderer, nor accept resource keys from it.
    for (const [id, key] of resources) {
      this.#images.delete(id);
      if (key) this.#images.set(id, { chatId, key });
    }
    while (this.#images.size > 512) this.#images.delete(this.#images.keys().next().value);
    messages.sort((a, b) => b.createdAt - a.createdAt);
    return { messages, hasMore: Boolean(page.has_more), token: page.page_token || '' };
  }

  async image(chatId, messageId) {
    this.#check(chatId);
    const item = this.#images.get(messageId);
    if (!item || item.chatId !== chatId) throw new Error('当前会话中没有此图片，请刷新消息。');
    const directory = this.#allowed;
    let dir, failureMessage = IMAGE_INVALID;
    try {
      // The CLI accepts cwd on both Windows and macOS. An explicit extension
      // prevents the remote Content-Disposition header from naming the file.
      dir = await fs.mkdtemp(path.join(await fs.realpath(tmpdir()), 'violet-img-'));
      try {
        await this.#request(['im', '+messages-resources-download', '--message-id', messageId,
          '--file-key', item.key, '--type', 'image', '--output', IMAGE_FILE], '', { cwd: dir });
      } catch (err) {
        failureMessage = err.message.includes('权限不足')
          ? '图片读取权限不足，请核对 im:message:readonly，或在飞书中查看。'
          : '图片下载失败，请检查飞书授权或网络。';
        throw err;
      }
      const result = await loadPreview(dir);
      const current = this.#images.get(messageId);
      if (directory !== this.#allowed || current?.chatId !== chatId || current.key !== item.key) throw new Error();
      return result;
    } catch {
      throw new Error(failureMessage);
    } finally {
      if (dir) {
        try { await fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); }
        catch { throw new Error('无法清理系统临时图片，请检查本机文件权限。'); }
      }
    }
  }

  async send(chatId, text, uuid = randomUUID()) {
    this.#check(chatId);
    if (typeof text !== 'string' || !text.trim()) throw new Error('请输入要发送的文字。');
    if (typeof uuid !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,49}$/.test(uuid)) throw new Error('发送标识无效。');
    // Literal strings beginning with @, - or a file path are never CLI arguments.
    let data;
    try {
      data = await this.#request(['im', '+messages-send', '--chat-id', chatId, '--text', '-', '--idempotency-key', uuid], text);
    } catch (err) {
      throw new Error(err.message + ' 请先在飞书核对是否已发出。');
    }
    if (typeof data.message_id !== 'string' || !data.message_id || (data.chat_id !== undefined && data.chat_id !== chatId)) {
      throw new Error('发送状态未确认，请先在飞书核对，避免重复发送。');
    }
    return { id: data.message_id, chatId };
  }

  async sendImage(chatId, dataUrl, text = '', uuid = randomUUID()) {
    this.#check(chatId);
    if (typeof text !== 'string' || text.length > 4000) throw new Error('附带文字不能超过 4000 个字符。');
    if (typeof uuid !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,49}$/.test(uuid)) throw new Error('发送标识无效。');
    const { bytes, ext } = decodeImageDataUrl(dataUrl);
    const caption = text.trim();
    let dir;
    try {
      dir = await fs.mkdtemp(path.join(await fs.realpath(tmpdir()), 'violet-send-'));
      const filename = 'upload.' + ext;
      await fs.writeFile(path.join(dir, filename), bytes, { mode: 0o600 });
      let data;
      if (caption) {
        let uploaded;
        try {
          uploaded = await this.#request(
            ['im', 'images', 'create', '--data', JSON.stringify({ image_type: 'message' }), '--file', 'image=' + filename],
            '', { cwd: dir },
          );
        } catch (err) {
          if (err.message.includes('权限不足')) {
            throw new Error('发送图片权限不足，请在飞书应用开通用户身份 im:resource 权限并重新授权。');
          }
          throw new Error(err.message + ' 请先在飞书核对是否已发出。');
        }
        const uploadedKey = uploaded?.image_key;
        if (typeof uploadedKey !== 'string' || !/^img_[A-Za-z0-9_-]{1,256}$/.test(uploadedKey)) {
          throw new Error('图片上传失败，请稍后重试。');
        }
        try {
          data = await this.#request(
            ['im', '+messages-send', '--chat-id', chatId, '--msg-type', 'post', '--content', '-', '--idempotency-key', uuid],
            buildPostWithImage(caption, uploadedKey),
          );
        } catch (err) {
          throw new Error(err.message + ' 请先在飞书核对是否已发出。');
        }
      } else {
        try {
          data = await this.#request(
            ['im', '+messages-send', '--chat-id', chatId, '--image', filename, '--idempotency-key', uuid],
            '', { cwd: dir },
          );
        } catch (err) {
          if (err.message.includes('权限不足')) {
            throw new Error('发送图片权限不足，请在飞书应用开通用户身份 im:resource 权限并重新授权。');
          }
          throw new Error(err.message + ' 请先在飞书核对是否已发出。');
        }
      }
      if (typeof data.message_id !== 'string' || !data.message_id || (data.chat_id !== undefined && data.chat_id !== chatId)) {
        throw new Error('发送状态未确认，请先在飞书核对，避免重复发送。');
      }
      return { id: data.message_id, chatId };
    } finally {
      if (dir) {
        try { await fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); }
        catch { throw new Error('无法清理系统临时图片，请检查本机文件权限。'); }
      }
    }
  }
}

module.exports = { Feishu, resolveCli, PROFILE, SCOPES, imageType, decodeImageDataUrl };
