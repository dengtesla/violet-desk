'use strict';

// Main process only. The official CLI keeps OAuth credentials in its own store.
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { existsSync } = require('node:fs');
const path = require('node:path');

const PROFILE = process.env.KAIJI_CLI_PROFILE || 'feishu-pet';
const SCOPES = 'im:chat:read im:message im:message.p2p_msg:get_as_user im:message.send_as_user';
const MISSING_TOOL = '未找到飞书命令行工具，请安装 lark-cli。';
const INVALID = '飞书响应格式异常，请检查工具版本和授权。';
const INCOMPLETE = '飞书未返回完整的会话列表，请重新连接。';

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

function runCli(exe, args, input) {
  return new Promise((resolve, reject) => {
    const proc = spawn(exe, args, {
      shell: false,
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

function preview(row) {
  if (row.deleted) return '消息已撤回';
  const raw = row.body?.content;
  const body = typeof raw === 'string' ? parse(raw) : raw;
  if (row.msg_type === 'text' && typeof body?.text === 'string') return body.text;
  if (row.msg_type === 'post') {
    const post = body?.zh_cn || body?.en_us || body;
    const lines = Array.isArray(post?.content) ? post.content : [];
    const text = [post?.title, ...lines.map(line => Array.isArray(line)
      ? line.map(e => e?.text || e?.user_name || '').join('') : ''
    )].join('\n').trim();
    if (text) return text;
  }
  const labels = { image: '图片', interactive: '消息卡片', audio: '语音', file: '文件', media: '视频', sticker: '表情' };
  return '收到一条' + (Object.hasOwn(labels, row.msg_type) ? labels[row.msg_type] : '消息') + '，请在飞书查看。';
}

function milliseconds(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) return 0;
  return n < 100000000000 ? n * 1000 : n;
}

class Feishu {
  #allowed = new Set();
  #run;
  #exe;
  #profile;

  constructor({ run = runCli, exe = resolveCli(), profile = PROFILE } = {}) {
    this.#run = run;
    this.#exe = exe;
    this.#profile = profile;
  }

  async #request(args, input = '') {
    let proc;
    try {
      proc = await this.#run(this.#exe, ['--profile', this.#profile, ...args, '--as', 'user', '--format', 'json'], input);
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

  async bots() {
    // Only the verified bot directory crosses the main process boundary. Do not
    // fetch any message history during discovery, even to fill missing names.
    this.#allowed.clear();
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
    if (!Number.isInteger(size) || size < 1 || size > 50) throw new Error('消息页大小应为 1 至 50。');
    const params = { container_id_type: 'chat', container_id: chatId, page_size: size, sort_type: 'ByCreateTimeDesc' };
    if (token) params.page_token = token;
    const page = await this.#request(['api', 'GET', '/open-apis/im/v1/messages', '--params', JSON.stringify(params)]);
    const items = page.items ?? [];
    if (!Array.isArray(items)) throw new Error(INVALID);
    if (page.has_more && (!page.page_token || page.page_token === token)) throw new Error('消息分页异常，请稍后刷新。');
    const messages = [];
    for (const row of items) {
      if (row?.chat_id !== chatId || !row.message_id || typeof row.message_id !== 'string') {
        throw new Error('飞书返回了其他会话或无效的消息，已停止读取。');
      }
      const sender = row.sender?.sender_type;
      if (!['user', 'app', 'bot'].includes(sender)) continue;
      const createdAt = milliseconds(row.create_time);
      messages.push({
        id: row.message_id, chatId, role: sender === 'user' ? 'me' : 'bot',
        text: preview(row), createdAt, updatedAt: milliseconds(row.update_time) || createdAt,
        deleted: Boolean(row.deleted),
      });
    }
    messages.sort((a, b) => b.createdAt - a.createdAt);
    return { messages, hasMore: Boolean(page.has_more), token: page.page_token || '' };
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
}

module.exports = { Feishu, resolveCli, PROFILE, SCOPES };
