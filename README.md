# Violet Desk

一款 Windows 和 macOS 桌面私聊工具。用飞书账号与应用机器人聊天，收起窗口时保留一个可拖动的角色。桌宠只调用飞书官方接口，无需连接机器人的后端。

<img src="docs/desk.png" width="315" alt="默认的书斋皮肤"> <img src="docs/settings.png" width="315" alt="角色衣橱">

## 第一次打开

- **Windows x64**　完整解压下载包，双击 `Violet Desk.exe`。请将旁边的文件放在一起。
- **macOS**　按处理器选择 Apple Silicon 或 Intel 包，解压后把 `Violet Desk.app` 移入「应用程序」。当前为内部测试版，未使用开发者证书签名或通过 Apple 公证。系统或公司安全策略可能阻止启动。
- **已配置的设备**　默认读取官方 lark-cli 的 `feishu-pet` 配置。授权到期后在「会话与偏好」选择「重新授权飞书」。CLI 原生程序已包含在安装包里。
- **新设备**　只有应用维护者才应使用「登记本机」。填写已有飞书应用的 App ID，按飞书提示登记本机公钥，再完成个人授权。不要填写 App Secret 或复制他人的登录配置。该操作会给本机增加应用认证能力。
- **普通成员**　可复用本人已有的、组织允许的 CLI 配置。程序不会创建应用。暂不向普通用户分发管理员凭据。未配置飞书应用的普通成员尚不能仅凭飞书客户端登录直接使用。

## 用法

点击桌宠打开或收起聊天框。拖动角色可换位置，右键有暂停、重置位置和退出选项。初次同步把已有消息设为起点，点击「查看最近消息」才显示最近历史。Enter 发送，Shift + Enter 换行。语音、图片和卡片显示提示，可点右上角箭头回飞书查看。

角色与收件人分开设置。首次连接尝试匹配已聊过的开司机器人，匹配不唯一时需要手动选择。可在「角色衣橱」切换《GOSICK》的维多利加静态立绘及配色，或切换开司邮差。在「会话与偏好」选择其他机器人并确认才会换收件人。每次仅同步一个机器人单聊。切换时草稿按会话保留，退出应用后清除。

收起时默认 45 秒检查一次，可改为 15、30、45、60 或 120 秒。展开时 15 秒，发出消息后先在 1.5 秒后查询，随后约每 3.5 秒查询一轮。实际间隔另加接口耗时。连接错误会退避重试，发送状态未确认时不自动重发。折叠提醒隐藏正文。重新启动不会把退出期间的聊天当成新消息弹出。

## 权限与数据

通过 [飞书 CLI](https://github.com/larksuite/cli) 以用户身份运行。应用和个人需允许 `im:chat:read`、`im:message`、`im:message.p2p_msg:get_as_user`、`im:message.send_as_user`。飞书授予的权限范围可能超过选中的单聊。主进程只接受经过单聊列表校验的机器人目标。不会建立飞书机器人事件长连接或调用额外模型。

只在本机用户配置目录保存选中的会话 ID、窗口位置和偏好，正文和草稿只在内存里处理。认证材料由官方 CLI 保管。手动撤销公钥前请核实对应的设备。项目不含真实凭据、聊天记录、内网地址和本机配置。

## 开发与打包

使用 Node.js 24 与 pnpm 11.25.0。在 Windows x64、Apple Silicon Mac 或 Intel Mac 上使用对应架构的 Node.js。离线体验和测试不访问账号。

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm demo
pnpm smoke
```

要生成完整应用，可在项目目录运行以下命令，获取并校验固定版本的官方 CLI 后进行本机构建。

```sh
node scripts/prepare-cli.cjs
pnpm build
```

已有对应架构的原生 CLI 时也可用环境变量 `LARK_CLI_PATH` 指定位置，`KAIJI_CLI_PROFILE` 可以切换本机已有配置。开发期运行 `pnpm start`。在 GitHub 的 Actions 页面手动运行 Desktop packages 可分别打包三个目标，执行离线收发、皮肤、未读提醒测试。下载产物后若包含内层 zip，请继续解压。构建不需要飞书凭据。

## 提交前的隐私检查

本机在此仓库启用提交钩子。新克隆可执行 `git config --local core.hooksPath .githooks`。用 `node scripts/privacy-check.cjs` 检查暂存版本，或加 `--history` 检查所有本地分支的历史。检查在本机完成，仅报告类别，不打印匹配内容。

请勿提交应用凭据、个人授权、配置、聊天导出或真实聊天截图。演示只用虚构会话。新增截图和图标要核对内容后再更新 `scripts/reviewed-art.json`。自动检查只能识别已知模式，不能代替人工审查。

## 依赖来源

窗口位置逻辑改编自 [TonyNa-code/desktop-pet v0.5.3](third_party/desktop-pet/README.md)。保留其 MIT 许可。飞书调用使用 [larksuite/cli v1.0.102](third_party/lark-cli/README.md)。角色图并非来自上游仓库。《GOSICK》角色权利归原权利人所有。本项目仅供私有开发和内部试用。
