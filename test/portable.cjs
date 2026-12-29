const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { PortableStore } = require('../out/store');
const { smoke } = require('./smoke.cjs');

async function main() {
  assert(process.platform==='win32' && process.arch==='x64','Windows x64에서 실행하세요.');
  const parent=path.resolve(__dirname,'../.vscode-test');
  await fs.mkdir(parent,{recursive:true});
  const host=process.argv.includes('--host');
  const folder=host
    ? path.join(parent,'vs-host/data/User/globalStorage/upsilion-sigma-eta.openjudge-helper')
    : await fs.mkdtemp(path.join(parent,'Portable 검증-'));
  const store=new PortableStore(folder,{
    present:()=>false, install:assert.fail, uninstall:assert.fail
  });
  const signal=new AbortController().signal;
  const install=lang=>store.install(lang,signal,msg=>{
    if(!msg.includes('MiB')) console.log(lang,msg);
  },false);
  try {
    await Promise.allSettled(['c','python','csharp','java'].map(install)).then(results=>{
      const errors=results.filter(r=>r.status==='rejected').map(r=>r.reason);
      if(errors.length) throw new AggregateError(errors,'도구 설치 실패');
    });
    await install('cpp');
    if(host) return;
    await smoke(store,folder);
    await store.uninstall('c',[],console.log);
    const shared=await store.receipt('mingw');
    assert.deepEqual(shared.enabled,['cpp']);
    assert(await store.ready('mingw',shared));
    for(const lang of ['cpp','python','java','csharp']) {
      await store.uninstall(lang,[],console.log);
    }
    assert.deepEqual(await fs.readdir(store.root),[]);
    console.log('공용 도구 유지 및 전체 제거 통과');
  } finally {
    if(!host && path.dirname(folder)===parent && path.basename(folder).startsWith('Portable 검증-')) {
      await fs.rm(folder,{recursive:true,force:true,maxRetries:4,retryDelay:500});
    }
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
