const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { PortableStore } = require('../out/store');
const { bundles, languages } = require('../out/catalog');
const tools = require('../out/tools');
const report = () => {};
const signal = new AbortController().signal;

async function fixture(t) {
  const base=path.resolve(__dirname,'../.vscode-test');
  await fs.mkdir(base,{recursive:true});
  const storage=await fs.mkdtemp(path.join(base,'unit-'));
  t.after(()=>fs.rm(storage,{recursive:true,force:true}));
  const extensions=new Set();
  const debug={
    present:id=>extensions.has(id),
    install:async id=>{extensions.add(id);},
    uninstall:async id=>{extensions.delete(id);}
  };
  const store=new PortableStore(storage,debug);
  t.mock.method(tools,'checkTools',async()=>{});
  async function seed(lang) {
    const key=languages[lang].bundle;
    const spec=bundles[key];
    const dir=store.folder(key);
    const {bin,exe}=tools.toolchain(key,dir);
    await fs.mkdir(bin,{recursive:true});
    for(const tool of spec.executables) await fs.writeFile(exe(tool),'');
    await fs.writeFile(path.join(dir,'.openjudge.json'),JSON.stringify({
      owner:'openjudge-helper',key,digest:spec.digest,enabled:[lang],added:[]
    }));
  }
  return {store,seed,extensions,debug,storage};
}

test('C와 C++는 도구를 공유하고 마지막 언어를 제거할 때만 확장 제거를 허용한다',async t=>{
  const {store,seed,extensions}=await fixture(t);
  await seed('c');
  await store.install('cpp',signal,report);
  await store.install('c',signal,report);
  const ids=bundles.mingw.extensions;
  assert.deepEqual((await store.receipt('mingw')).enabled,['c','cpp']);
  await store.uninstall('c',ids,report);
  assert.deepEqual((await store.receipt('mingw')).enabled,['cpp']);
  assert.deepEqual([...extensions],ids);
  await store.uninstall('cpp',ids,report);
  assert.equal(extensions.size,0);
  assert.equal(await store.receipt('mingw'),undefined);
});

test('기존 디버거와 문제 저장소를 유지한다',async t=>{
  const {store,seed,extensions,storage}=await fixture(t);
  const [existing]=bundles.jdk.extensions;
  extensions.add(existing);
  const problems=path.join(storage,'problems');
  await fs.mkdir(problems);
  await fs.writeFile(path.join(problems,'1.json'),'{}');
  await seed('java');
  await store.install('java',signal,report);
  assert.deepEqual((await store.receipt('jdk')).added,bundles.jdk.extensions.slice(1));
  await store.uninstall('java',bundles.jdk.extensions,report);
  assert.deepEqual([...extensions],[existing]);
  assert.equal(await fs.readFile(path.join(problems,'1.json'),'utf8'),'{}');
});

test('도구만 설치하거나 제거하면 VS Code 확장을 변경하지 않는다',async t=>{
  const {store,seed,extensions}=await fixture(t);
  await seed('python');
  await store.install('python',signal,report,false);
  assert.equal(extensions.size,0);
  await store.install('python',signal,report);
  await store.uninstall('python',[],report);
  assert.deepEqual([...extensions],bundles.python.extensions);
});

test('확장 연결 실패 후 재시도와 설치 취소를 구분한다',async t=>{
  const {store,seed,debug}=await fixture(t);
  await seed('csharp');
  const install=debug.install;
  debug.install=async()=>{throw Error('오프라인');};
  await assert.rejects(store.install('csharp',signal,report),/오프라인/);
  assert(await store.ready('dotnet',await store.receipt('dotnet')));
  debug.install=async()=>{};
  await store.install('csharp',signal,report);
  assert.deepEqual((await store.receipt('dotnet')).added,[]);
  debug.install=install;
  await store.install('csharp',signal,report);
  assert.deepEqual((await store.receipt('dotnet')).added,bundles.dotnet.extensions);
});

test('잘못된 설치 기록과 소유자가 없는 폴더를 보존한다',async t=>{
  const {store,seed}=await fixture(t);
  await seed('c');
  const dir=store.folder('mingw');
  const marker=path.join(dir,'.openjudge.json');
  const record=await store.receipt('mingw');
  await fs.writeFile(marker,JSON.stringify({...record,added:['other.extension']}));
  await assert.rejects(store.uninstall('c',['other.extension'],report),/설치 기록/);
  await fs.unlink(marker);
  await assert.rejects(store.install('c',signal,report),/설치 기록/);
  await assert.rejects(store.uninstall('c',[],report),/설치 기록/);
  assert((await fs.stat(dir)).isDirectory());
  assert.throws(()=>store.folder('..'));
});

test('사용 중인 환경의 변경을 차단하고 다른 도구는 잠그지 않는다',async t=>{
  const {store}=await fixture(t);
  const release=await store.lock('mingw');
  await assert.rejects(store.uninstall('cpp',[],report),/사용 중/);
  await store.uninstall('python',[],report);
  await release();
  await store.uninstall('cpp',[],report);
});

test('해시가 다른 파일은 압축 해제 전에 폐기하고 기존 설치는 유지한다',async t=>{
  const {store,seed}=await fixture(t);
  await seed('python');
  const folder=store.folder('python');
  await fs.unlink(tools.toolchain('python',folder).exe('python'));
  t.mock.method(global,'fetch',async()=>new Response('손상된 배포본'));
  await assert.rejects(store.install('python',signal,report),/해시/);
  assert.deepEqual(await fs.readdir(store.root),['python']);
  assert.deepEqual((await store.receipt('python')).enabled,['python']);
  assert.equal(tools.checkTools.mock.callCount(),0);
});

test('리디렉션 대상 제한 및 취소 뒤 임시 폴더와 잠금 정리',async t=>{
  const {store}=await fixture(t);
  t.mock.method(global,'fetch',async()=>Response.redirect('https://invalid.example/other'));
  await assert.rejects(store.install('java',signal,report),/허용되지 않은/);
  await assert.rejects(store.install('c',AbortSignal.abort(),report),{name:'AbortError'});
  assert.deepEqual(await fs.readdir(store.root),[]);
});

test('자식 프로세스별 환경 설정은 현재 프로세스에 반영되지 않는다',()=>{
  const before={...process.env};
  for(const key of Object.keys(bundles)){
    const {bin,env}=tools.toolchain(key,path.resolve('전용 환경'));
    assert(env.PATH.startsWith(bin+path.delimiter));
    if(key==='dotnet')assert.equal(env.DOTNET_ROOT,bin);
    if(key==='python')assert.equal(env.PYTHONHOME,bin);
    if(key==='jdk')assert.equal(env.JAVA_HOME,path.dirname(bin));
  }
  assert.deepEqual({...process.env},before);
});
