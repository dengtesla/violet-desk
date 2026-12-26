'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {reason}=require('../scripts/privacy-check.cjs');
test('blocks private configuration, unreviewed screenshots and chat exports',()=>{
  for(const name of ['preferences.json','profiles/local.json','logs/trace.txt','docs/private.png','docs/desk.png','out/archive.zip']){
    assert.ok(reason(name,Buffer.from('not a reviewed file')));
  }
});
test('blocks identifiers and tokens in source files without returning the value',()=>{
  for(const prefix of ['oc_','om_','ou_','cli_','Bearer ','app_secret = ','https://open.feishu.cn/open-apis/bot/v2/hook/']){
    const sample=prefix+'z'.repeat(32);
    const result=reason('src/main.cjs',Buffer.from(sample));
    assert.ok(result);
    assert.ok(!result.includes(sample));
  }
  assert.equal(reason('test/adapter.test.cjs',Buffer.from("const id='oc_demo'")),'');
});
