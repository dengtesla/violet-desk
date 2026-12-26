'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const CLI_VERSION = '1.0.102';
const windows = process.platform === 'win32';
const exe = windows ? 'lark-cli.exe' : 'lark-cli';

// The packager only sees a temporary runtime tree. Neither the workspace nor
// the CLI config directory is used as its input.
const runtimeFiles = {
  src: /\.(?:[cm]?js)$/,
  ui: /\.(?:[cm]?js|html|css|svg|png|webp|woff2)$/,
  assets: /\.(?:svg|png|webp|ico|icns|woff2|ttf|jpg|avif|gif)$/,
  third_party: /^(?:LICENSE|NOTICE|COPYING|README)(?:\.txt|\.md)?$/,
};

function stageFiles(source, dest, allowed) {
  if (!fs.lstatSync(source).isDirectory()) throw new Error('Expected directory: ' + source);
  fs.mkdirSync(dest, { recursive: true });
  for (const item of fs.readdirSync(source, { withFileTypes: true })) {
    if (item.name.startsWith('.') || /^(?:node_modules|test|tests|__tests__|coverage|fixtures)$/i.test(item.name)) continue;
    const from = path.join(source, item.name);
    const to = path.join(dest, item.name);
    if (item.isSymbolicLink()) throw new Error('Refusing to package a symbolic link: ' + from);
    if (item.isDirectory()) stageFiles(from, to, allowed);
    if (item.isFile() && allowed.test(item.name) && !/\.(test|spec|local)\./i.test(item.name)) {
      fs.copyFileSync(from, to);
    }
  }
}

function findCli(root) {
  const paths = process.env.LARK_CLI_PATH
    ? [process.env.LARK_CLI_PATH]
    : [
      path.join(root, '.tools', exe),
      ...(windows ? [path.join(root, '..', '.tools', 'lark-cli-' + CLI_VERSION, exe)] : []),
      ...process.env.PATH.split(path.delimiter).filter(path.isAbsolute).map(dir => path.join(dir, exe)),
    ];
  for (const candidate of paths) {
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) continue;
    const file = fs.realpathSync(candidate);
    const bytes = Buffer.alloc(4);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, bytes); } finally { fs.closeSync(fd); }
    // An npm launcher script cannot run standalone in a packaged application.
    if (windows ? bytes.toString('ascii', 0, 2) !== 'MZ'
      : ![0xcffaedfe, 0xcafebabe, 0xcafebabf].includes(bytes.readUInt32BE())) continue;
    const version = execFileSync(file, ['--version'], {
      encoding: 'utf8', windowsHide: true, timeout: 10000,
      env: { ...process.env, LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1', LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1' },
    }).trim();
    if (version === 'lark-cli version ' + CLI_VERSION) return file;
  }
  throw new Error('Set LARK_CLI_PATH to the official native ' + exe + ' v' + CLI_VERSION + ' for this host.');
}

async function build(root = path.resolve(__dirname, '..')) {
  if (!['win32', 'darwin'].includes(process.platform) || !['x64', 'arm64'].includes(process.arch)) {
    throw new Error('Build on Windows or macOS using native Node.js (x64 or arm64).');
  }
  const { packager } = await import('@electron/packager');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const { name, productName, version, description, main, license } = manifest;
  const cli = findCli(root);
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'violet-build-'));
  try {
    const app = path.join(stage, 'app');
    const bin = path.join(stage, 'bin');
    for (const [dir, allowed] of Object.entries(runtimeFiles)) {
      stageFiles(path.join(root, dir), path.join(app, dir), allowed);
    }
    if (!fs.existsSync(path.join(app, main))) throw new Error('Missing app entry point: ' + main);
    fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name, productName, version, description, main, license }));
    fs.mkdirSync(bin);
    fs.copyFileSync(cli, path.join(bin, exe));
    if (!windows) fs.chmodSync(path.join(bin, exe), 0o755);
    fs.copyFileSync(path.join(app, 'third_party', 'lark-cli', 'LICENSE'), path.join(bin, 'LICENSE.lark-cli'));
    const icon = path.join(app, 'assets', windows ? 'icon.ico' : 'icon.icns');
    const [folder] = await packager({
      dir: app, out: path.join(root, 'out',process.env.VIOLET_VERSIONED_OUTPUT==='1'?'v'+version:''), tmpdir: stage,
      name: productName, appVersion: version, appBundleId: 'app.violetdesk.desktop',
      platform: process.platform, arch: process.arch,
      electronVersion: manifest.devDependencies.electron,
      // Match Electron's own installer. A verified cached runtime can be reused offline.
      download: { checksums: require('electron/checksums.json') },
      icon: fs.existsSync(icon) ? icon : undefined,
      asar: true, prune: false, extraResource: [bin], overwrite: true,
      win32metadata: { CompanyName: productName, ProductName: productName },
    });
    const launch = path.join(folder, productName + (windows ? '.exe' : '.app'));
    const resources = windows ? path.join(folder, 'resources') : path.join(launch, 'Contents', 'Resources');
    for (const item of [launch, path.join(resources, 'app.asar'), path.join(resources, 'bin', exe)]) {
      fs.accessSync(item);
    }
    return launch;
  } finally {
    // Only remove our own fresh mkdtemp directory, even when packaging fails.
    fs.rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}

module.exports = { build };
if (require.main === module) build().then(console.log).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
