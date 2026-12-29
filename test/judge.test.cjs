const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {compare,defaultComparison,validComparison}=require('../out/compare');
const {Library}=require('../out/library');
const {ProblemStore,Conflict}=require('../out/problems');
const {capture}=require('../out/process');
const {verdict}=require('../out/judge');

for(const [mode,pass,fail] of [
  ['normal',[['','\n'],['5','5\r\n'],['a\nb\n','a\r\nb']], [['5','5 '],['5','5\n\n'],['a','a\r'],['','0']]],
  ['strict',[['',''],['\t','\t']], [['','\n'],['5\n','5\r\n'],['5','5\n']]],
  ['tokens',[['\ta b','a\n b '],['',' \n']], [['1','1.0'],['a b','b a'],['1','1 2']]],
  ['numeric',[['5','5.0000004'],['1','1.000001'],['-2e2','-200'],['.000001','0'],['yes +2.','yes 2']], [['0','0.0000011'],['12ms','12'],['NaN','nan'],['1e999','2e999'],['1','']]]
]){
  test(mode+' 출력 비교',()=>{
    for(const [e,a] of pass) assert.equal(compare(e,a,{...defaultComparison,mode}),undefined);
    for(const [e,a] of fail) assert(compare(e,a,{...defaultComparison,mode}));
  });
}
test('행 및 열, 탭, 개행, 끝과 토큰 위치를 표시한다',()=>{
  const diff=compare('한글\n🙂\t','한글\n🙂',defaultComparison);
  assert.equal(diff.position,'2행 2열');
  assert.equal(diff.expected.mark,'→');
  assert.equal(diff.actual.mark,'⟨끝⟩');
  assert.equal(compare('a\n','a\r\n',{...defaultComparison,mode:'strict'}).actual.mark,'␍');
  assert.equal(compare('a b c','a b d',{...defaultComparison,mode:'tokens'}).position,'토큰 3');
});
test('실수 비교에서 음수 기준과 상대 오차 경계, 잘못된 설정을 처리한다',()=>{
  const opts={mode:'numeric',absoluteTolerance:0,relativeTolerance:0.01};
  assert(!compare('-100','-101',opts));
  assert(compare('-100','-101.01',opts));
  assert(compare('0','1e-10',opts));
  assert(compare('9007199254740992','9007199254740993',{...opts,relativeTolerance:0}));
  for(const n of [-1,Infinity,NaN,'',null])assert(!validComparison({...opts,absoluteTolerance:n}));
});
test('코드·예제 변경은 이전 결과로 분리하고 비교 변경은 재판정한다',()=>{
  const input={stdin:'a',expected:'1',compare:true};
  const result={file:'f',input,output:{status:'ok',stdout:'1\n'}};
  const status=(item=input,file='f',mode='normal')=>verdict(result,item,file,{...defaultComparison,mode}).status;
  assert.equal(status(),'pass');
  assert.equal(status(input,'f','strict'),'fail');
  assert.equal(status(input,'g'),'stale');
  assert.equal(status({...input,stdin:'b'}),'stale');
  assert.equal(status({...input,expected:'3'}),'stale');
  result.output.status='runtime';
  assert.equal(status(),'runtime');
});

async function setup(t){
  const base=path.resolve(__dirname,'../.vscode-test');
  await fs.mkdir(base,{recursive:true});
  const dir=await fs.mkdtemp(path.join(base,'library-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const store=new ProblemStore(dir);
  const l=new Library(store);
  await l.load();
  l.create('1000');
  await l.save();
  return {store,l};
}
test('저장 후 재시작, 전환, 복제와 마지막 예제 삭제',async t=>{
  const {store,l}=await setup(t);
  const problem=l.current.id,id=l.selected.id;
  const raw='  \t1\r\n2 \n\n';
  l.change({action:'edit',problem,id,field:'stdin',value:raw});
  l.change({action:'comparison',problem,value:{...defaultComparison,mode:'strict'}});
  l.change({action:'duplicate',problem,id});
  await l.save();
  const other=new Library(store);
  other.selection=structuredClone(l.selection);
  await other.load();
  assert.equal(other.selected.stdin,raw);
  assert.equal(other.current.comparison.mode,'strict');
  assert.notEqual(other.selected.id,id);
  other.change({action:'removeCase',problem,id});
  other.change({action:'removeCase',problem,id:other.selected.id});
  await other.save();
  assert.equal((await store.read(problem)).cases.length,0);
});
test('같은 이름을 구별하고 확인 후 추가한 문제와 수정한 문제는 보존한다',async t=>{
  const {store,l}=await setup(t);
  l.create('1000');await l.save();
  const snapshot=l.list;
  assert.notEqual(snapshot[0].label,snapshot[1].label);
  const other=await store.read(snapshot[0].id);
  await store.save({...other,title:'다른 창'});
  l.create('신규');await l.save();
  const failures=await l.remove(snapshot);
  assert.equal(failures.length,1);
  assert.deepEqual((await store.list()).problems.map(p=>p.title).sort(),['다른 창','신규']);
});
test('삭제된 문제에 지연된 저장이 도착해도 되살리지 않고 사본으로 복구한다',async t=>{
  const {store,l}=await setup(t);
  const problem=l.current.id;
  await store.remove(l.current);
  l.change({action:'title',problem,value:'초안'});
  await assert.rejects(l.save(),Conflict);
  assert.equal(l.current.title,'초안');
  assert.equal(await store.read(problem),undefined);
  await l.copy();
  assert.equal(l.current.title,'초안 사본');
  assert.notEqual(l.current.id,problem);
});
test('손상 파일, 잘못된 경로, 저장 실패 시 원본과 편집 중인 입력 유지',async t=>{
  const {store,l}=await setup(t);
  const problem=l.current.id;
  const file=path.join(store.root,problem+'.json');
  await fs.writeFile(file,'{');
  assert.equal((await store.list()).damaged.length,1);
  await assert.rejects(store.read('../abc'));
  l.change({action:'edit',problem,id:l.selected.id,field:'stdin',value:'새 입력'});
  await assert.rejects(l.save());
  assert.equal(l.selected.stdin,'새 입력');
  assert(l.dirty && l.error);
  assert.equal(await fs.readFile(file,'utf8'),'{');
});

const run=(script,input='',limits={},signal=new AbortController().signal)=>
  capture({file:process.execPath,args:['-e',script],cwd:__dirname,env:{}},input,{timeMs:4000,bytes:1024,...limits},signal);
test('UTF-8 입력을 수정 없이 보내고 빈 입력도 EOF로 끝낸다',async()=>{
  for(const input of ['','안녕\t1\n 2\r\n\n','마지막 개행 없음']){
    const r=await run('process.stdin.pipe(process.stdout);process.stderr.write("경고")',input);
    assert.equal(r.status,'ok');assert.equal(r.stdout,input);assert.equal(r.stderr,'경고');
  }
});
test('비정상 종료와 표준 출력 및 오류의 합산 제한을 구분한다',async()=>{
  assert.equal((await run('process.exit(9)')).status,'runtime');
  const out=await run('process.stdout.write("x".repeat(800));process.stderr.write("y".repeat(800))');
  assert.equal(out.status,'overflow');
  assert.equal(out.stdout.length+out.stderr.length,1024);
});
test('시간 초과 및 중지 후 다음 실행이 가능하다',async()=>{
  assert.equal((await run('while(true){}','',{timeMs:300})).status,'timeout');
  const c=new AbortController();
  setTimeout(()=>c.abort(),250);
  assert.equal((await run('setInterval(()=>{},1000)','',{},c.signal)).status,'stopped');
  assert.equal((await run('process.stdout.write("ok")')).stdout,'ok');
});
test('실행 파일이 없으면 환경 오류를 반환한다',async()=>{
  const r=await capture({file:path.resolve('absent-file.exe'),args:[],env:{},cwd:__dirname},'',
    {timeMs:2000,bytes:1024},new AbortController().signal);
  assert.equal(r.status,'environment');
});
