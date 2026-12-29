const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Library}=require('../out/library');
const {example}=require('../out/problems');
const {parsePasted,parsePage,problemNumber,fetchProblem}=require('../out/imports');

test('백준 번호와 문제 주소만 번호로 변환한다',()=>{
  for(const v of [' 1000 ','https://acmicpc.net/problem/1000','http://www.acmicpc.net/problem/1000/?lang=ko#sample']){
    assert.equal(problemNumber(v),'1000');
  }
  for(const v of ['0','', '-1','https://acmicpc.net@localhost/problem/77','https://acmicpc.net.evil.test/problem/77','1000/../2','https://www.acmicpc.net/login']){
    assert.throws(()=>problemNumber(v));
  }
});

test('공개 페이지의 제목과 예제 번호를 읽고 빈 입력, 공백과 기호를 보존한다',()=>{
  const doc='<span id="problem_title">A &amp; B</span><pre id="sample-output-2">&#60;&gt;&#x3D;&amp;lt;</pre>'+
    '<pre id="sample-input-2" class="sampledata">  abc\r\n  <br>123</pre>'+
    '<pre class="sampledata" id="sample-input-1"></pre><pre id="sample-output-1">Hi!</pre>';
  const {title,cases}=parsePage(doc,'1234');
  assert.equal(title,'BOJ 1234 · A & B');
  assert.deepEqual(cases.map(c=>[c.name,c.stdin,c.expected]),[['예제 1','','Hi!'],['예제 2','  abc\r\n  \n123','<>=&lt;']]);
});

test('붙여넣은 한글과 영문 예제 제목을 짝짓고 복사 버튼과 힌트를 제외한다',()=>{
  const raw='1000번: 덧셈\r\n예제 입력 1 복사\r\n  1 2  \r\n\r\n예제 출력 1\r\n복사\r\n3\r\n\r\n'+
    'Sample Input #2 Copy\n3\n  4\nSample Output 2\n7\n힌트\n무시';
  const {title,cases}=parsePasted(raw);
  assert.equal(title,'1000번: 덧셈');
  assert.deepEqual(cases.map(c=>[c.stdin,c.expected]),[['  1 2  ','3'],['3\n  4','7']]);
});

test('예제 누락, 중복 번호, 잘못된 형식을 거부한다',()=>{
  assert.throws(()=>parsePage('<html>로그인</html>','9'),/찾지 못/);
  assert.throws(()=>parsePasted('예제 입력 2\n1 2\n예제 출력 1\n3'),/빠졌/);
  assert.throws(()=>parsePasted('예제 입력 1\n예제 입력 1\n예제 출력 1'),/두 번/);
  assert.throws(()=>parsePasted('1 2\n3'),/찾지 못/);
});

test('사용자가 지정한 번호의 공식 페이지만 요청하고 크기 한도를 적용한다',async t=>{
  const signal=new AbortController().signal;
  const request=t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://acmicpc.net/problem/77');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    return new Response(new Uint8Array(4*1024*1024+1));
  });
  await assert.rejects(fetchProblem('file:///a',signal));
  assert.equal(request.mock.callCount(),0);
  await assert.rejects(fetchProblem('77',signal),/4 MiB/);
  assert.equal(request.mock.callCount(),1);
});

test('원본과 고유 ID를 분리하고 선택 삭제와 교체를 문제별로 되돌린다',()=>{
  const l=new Library({});
  const items=[{...example(1),stdin:' 1\n',compare:false},example(2),example(3)];
  l.importCases(items,'new','원본');
  const original=l.current;
  l.importCases(original.cases,'new','사본');
  const p=l.current;
  const ids=p.cases.map(c=>c.id);
  assert.notEqual(ids[0],original.cases[0].id);
  assert.equal(l.selected.compare,false);
  l.change({action:'edit',problem:p.id,id:ids[0],field:'stdin',value:'2'});
  assert.equal(original.cases[0].stdin,' 1\n');
  l.selection.selected[p.id]=ids[1];
  l.results.set(ids[0],{});
  l.change({action:'removeCases',problem:p.id,ids:[ids[0],ids[2]]});
  assert.equal(l.results.size,0);
  assert.equal(l.selected.id,ids[1]);
  l.importCases(items,'replace','');
  assert.equal(l.current.title,'사본');
  l.selection.current=original.id;
  assert(!l.canUndo);
  l.selection.current=p.id;
  assert(l.change({action:'undoCases',problem:p.id}));
  assert.equal(l.selected.id,ids[1]);
  assert.equal(l.current.cases.length,1);
  assert(l.change({action:'undoCases',problem:p.id}));
  assert.deepEqual(l.current.cases.map(c=>c.id),ids);
  assert.equal(l.selected.id,ids[1]);
  assert(!l.canUndo);
  assert.throws(()=>l.importCases([],'replace',''));
  assert.equal(l.current.cases.length,3);
});

test('삭제 이력은 최대 20번까지만 되돌릴 수 있다',()=>{
  const l=new Library({});
  l.importCases(Array.from({length:21},(_,i)=>example(i+1)),'new','많은 예제');
  const problem=l.current.id;
  for(const c of l.current.cases) l.change({action:'removeCase',problem,id:c.id});
  assert.equal(l.current.cases.length,0);
  while(l.canUndo) l.change({action:'undoCases',problem});
  assert.equal(l.current.cases.length,20);
});
