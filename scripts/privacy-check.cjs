'use strict';
// Inspect blobs directly from the index, never read or report their matches.
// No credentials, network calls or user home directories are needed.
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const reviewed=require('./reviewed-art.json');
const git=(...args)=>execFileSync('git',args,{maxBuffer:16*1024*1024,windowsHide:true});
const textPath=/^(?:\.(?:gitattributes|gitignore)|\.githooks\/pre-commit|\.github\/workflows\/[\w-]+\.yml|(?:src|scripts|test|ui)\/[\w.-]+\.(?:c?js|css|html)|assets\/characters\/[\w-]+\.svg|third_party\/[\w-]+\/(?:README\.md|LICENSE)|package\.json|scripts\/reviewed-art\.json|README\.md|pnpm-lock\.yaml)$/;
const sensitive=[
  /\b(?:oc|om|ou|on|od|oapi|tenant|cli)_(?!fixture)[A-Za-z0-9_-]{12,}\b/i,
  /\b(?:u-|t-|a-|r-|cli-|xox[baprs]-|gh[pousr]_|github_pat_)[A-Za-z0-9_.-]{19,}/,
  /(?:authorization|access_token|refresh_token|app[_ -]?secret|client[_ -]?secret|device_code|private[_ -]?key|tenant[_ -]?key|cookie|user_code)["']?\s*[:=]\s*["']?(?!fixture\b)[a-z0-9_./+=-]{8,}/i,
  /\bbearer\s+[A-Za-z0-9._~+/-]{12,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /(?:feishu\.cn|larksuite\.com)\/(?:open-apis\/bot\/v[12]\/hook|(?:docx|wiki|base|sheets|drive|file))\/[a-z0-9-]{8,}/i,
  /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/,
  /(?:[a-z]:[\\/]users[\\/]|\/(?:Users|home)\/)[^\/\\\s]+[\\/]/i,
  /data:(?:image|application|video|audio)\/[^,]{1,120};base64,\s*[a-z0-9+/]{4}/i
];
function reason(file,bytes){
  if(Object.hasOwn(reviewed,file))return createHash('sha256').update(bytes).digest('hex')===reviewed[file]?'':'图片已更改，需确认只含演示数据';
  if(!textPath.test(file)||bytes.includes(0))return '未审核文件类型或路径';
  const raw=bytes.toString('utf8');
  const decoded=raw.replace(/\\u([0-9a-f]{4})/gi,(_,n)=>String.fromCharCode(parseInt(n,16)));
  return sensitive.some(r=>r.test(raw)||r.test(decoded))?'可能含凭据、账号标识或本机路径':'';
}
function run(all){
  const seen=new Set();
  let errors=0;
  const commits=all?git('rev-list','--all').toString().trim().split('\n').filter(Boolean):[null];
  for(const commit of commits){
    const items=(commit?git('ls-tree','-rz',commit):git('ls-files','-sz')).toString().split('\0');
    for(const item of items){
      if(!item)continue;
      const sep=item.indexOf('\t'), file=item.slice(sep+1);
      const [mode,a,b]=item.slice(0,sep).split(' '),hash=commit?b:a;
      if(seen.has(file+hash))continue;
      seen.add(file+hash);
      const problem=mode==='100644'||mode==='100755'?reason(file,git('cat-file','blob',hash)):'不允许符号链接或外部仓库';
      if(problem){
        console.error('Blocked:',textPath.test(file)||Object.hasOwn(reviewed,file)?file:'[未批准的文件]',problem);
        errors++;
      }
    }
  }
  console.log('Privacy check:',commits.length,all?'commits':'index',seen.size,'entries,',errors,'blocked.');
  if(errors)process.exitCode=1;
}
if(require.main===module)run(process.argv.includes('--history'));
module.exports={reason};
