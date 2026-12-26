// For clean builds, fetch only a pinned, public native CLI release.
// No configuration, tokens, app identity, API access or user data is needed.
const path=require('node:path'), fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const releases={
  'darwin-arm64':['darwin-arm64.tar.gz','617b9463383cf9b66ec45f5c9b14c4b5a159481083b7e081cc9e38ce2e5e61e9'],
  'darwin-x64':['darwin-amd64.tar.gz','440860ca07e4fecbe0e236b5b02dd3348156dd8294bf87c8b0b85fbc31fe1382'],
  'win32-x64':['windows-amd64.zip','d8a1fcc6ab2e6b082c98d63ffaf9fb109575d8bcbf445475af8965de6efe570e']
};
const lock=releases[process.platform+'-'+process.arch];
if(!lock)throw Error('Unsupported OS or architecture');
const dir=path.resolve(__dirname,'../.tools');
fs.mkdirSync(dir,{recursive:true});
const name='lark-cli-1.0.102-'+lock[0], file=path.join(dir,name);
execFileSync('curl',['--fail','--location','--silent','--show-error','--retry','3','--proto','=https',
  'https://github.com/larksuite/cli/releases/download/v1.0.102/'+name,'-o',file],{stdio:'inherit'});
if(createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==lock[1])throw Error('CLI archive checksum mismatch');
const isWin=process.platform==='win32';
execFileSync(isWin?path.join(process.env.SystemRoot,'System32','tar.exe'):'tar',['-xf',file,'-C',dir],{stdio:'inherit'});
const exe=fs.readdirSync(dir,{recursive:true}).find(s=>path.basename(s)===(isWin?'lark-cli.exe':'lark-cli'));
if(!exe)throw Error('Missing native CLI');
const cli=path.join(dir,exe);
if(!isWin)fs.chmodSync(cli,0o755);
if(process.env.GITHUB_ENV)fs.appendFileSync(process.env.GITHUB_ENV,'LARK_CLI_PATH='+cli+'\n');
console.log('Verified '+name+' at '+cli);
