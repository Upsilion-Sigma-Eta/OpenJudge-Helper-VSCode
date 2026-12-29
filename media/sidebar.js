'use strict';
(() => {
  const vs=acquireVsCodeApi();
  const $=id=>document.getElementById(id);
  const click=(id,fn)=>$(id).addEventListener('click',fn);
  const show=(id,condition)=>$(id).hidden=!condition;
  const set=(id,value)=>{$(id).textContent=value??'';};
  const message=(id,value)=>{set(id,value);show(id,!!value);};
  const make=(tag,text,cls='')=>{
    const el=document.createElement(tag);
    el.textContent=text;
    el.className=cls;
    return el;
  };
  let state={}, manager=false, submit, currentId, currentProblem;
  const checked=new Set();
  const endings={stdin:'\n',expected:'\n'};
  const modes={normal:'일반',strict:'엄격',tokens:'토큰',numeric:'실수'};
  const statuses={
    idle:['·','미실행','muted'],pass:['✓','일치','ok'],fail:['×','불일치','bad'],
    stale:['↺','이전 결과','muted'],output:['◉','출력만','working'],
    stopped:['■','중지됨','muted'],running:['▶','실행 중','working'],
    debugging:['▶','디버깅','working'],
    timeout:['!','시간 초과','bad'],overflow:['!','출력 초과','bad'],
    runtime:['!','실행 오류','bad'],environment:['!','실행 환경 오류','bad']
  };
  const send=(action,extra={})=>vs.postMessage({action,problem:state.problem?.id,id:state.selected?.id,...extra});
  const saving=()=>set('saving','저장 중…');

  function dialog(title,accept,callback,{value,description='',entries=[]}={}) {
    if($('modal').open) $('modal').close();
    set('dialogTitle',title);
    set('description',description);
    set('accept',accept);
    const naming=value!==undefined;
    $('accept').className=naming?'primary':'danger';
    $('name').value=value??'';
    $('name').required=naming;
    show('name',naming);
    $('targets').replaceChildren(...entries.map(e=>make('li',e.label+' · 예제 '+e.count+'개')));
    submit=callback;
    $('modal').showModal();
    if(naming) {$('name').focus();$('name').select();}
    else $('cancel').focus();
  }
  click('cancel',()=>$('modal').close());
  $('form').onsubmit=e=>{
    e.preventDefault();
    const value=$('name').value.trim();
    if(!$('name').hidden && !value) {$('name').focus();return;}
    $('modal').close();
    submit(value);
  };
  function newProblem(){dialog('새 문제','만들기',title=>send('create',{title}),
    {value:'',description:'문제 이름이나 번호, URL을 입력하세요.'});}
  click('new',newProblem);
  click('first',newProblem);
  click('renameProblem',()=>dialog('문제 이름 변경','저장',value=>send('title',{value}),{value:state.problem.title}));
  click('renameCase',()=>dialog('예제 이름 변경','저장',value=>send('rename',{value}),{value:state.selected.name}));
  click('removeCase',()=>send('removeCase'));
  click('discard',()=>dialog('다시 불러오기','변경 버리기',()=>send('reload',{discard:true}),
    {description:'저장하지 못한 편집 내용을 버리고 저장소의 문제를 다시 읽습니다.'}));
  for(const [id,action] of Object.entries({retry:'save',copyProblem:'copyProblem',reload:'reload',add:'add',
    debugOne:'debugSelected',debugAll:'debugAll',undoCases:'undoCases',firstCase:'add',duplicate:'duplicate',
    open:'open',diagnostic:'diagnostic',all:'runAll',one:'runSelected',stop:'stop',diff:'diff',copyOutput:'copyOutput'})){
    click(id,()=>send(action));
  }
  $('problems').onchange=()=>send('switch',{id:$('problems').value});

  let previewToken, request=0, picking=false;
  const picked=new Set();
  function resetPreview() {
    request++;
    if(previewToken || $('preview').disabled) send('cancelImport');
    previewToken=undefined;
    $('samples').replaceChildren();
    message('importError','');
    show('previewArea',false);
    show('apply',false);
    $('preview').disabled=false;
    set('preview','미리보기');
  }
  function chooseSource() {
    resetPreview();
    const source=$('source').value;
    for(const id of ['boj','paste','saved']) show(id,id===source);
    set('importHint',{
      boj:'미리보기를 누르면 백준에서 해당 공개 문제의 예제를 읽습니다.',
      paste:'번호가 있는 예제 입력·출력 제목을 포함해 예제 영역 전체를 붙여넣으세요.',
      saved:$('saved').length?'원본 문제의 예제는 그대로 유지됩니다.':'예제가 있는 다른 문제가 없습니다.'
    }[source]);
    $('preview').disabled=source==='saved' && !$('saved').length;
    $(source).focus();
  }
  function openImport(){
    if(state.running) return message('notice','실행을 중지한 뒤 가져오세요.');
    const others=state.problems.filter(p=>p.id!==state.problem?.id && p.count);
    $('saved').replaceChildren(...others.map(p=>new Option(p.label+' · '+p.count+'개',p.id)));
    $('boj').value=$('paste').value='';
    $('source').value='boj';
    $('importModal').showModal();
    chooseSource();
  }
  click('import',openImport);
  $('source').onchange=chooseSource;
  for(const id of ['boj','paste','saved']) $(id).oninput=resetPreview;
  click('closeImport',()=>$('importModal').close());
  $('importModal').onclose=resetPreview;
  $('boj').onkeydown=e=>{if(e.key==='Enter' && !e.isComposing) $('preview').click();};
  click('preview',()=>{
    resetPreview();
    const source=$('source').value;
    $('preview').disabled=true;
    set('preview','읽는 중…');
    send('preview',{source,value:$(source).value,request});
  });
  function updateImport() {
    const boxes=$('samples').querySelectorAll('input');
    const count=[...boxes].filter(b=>b.checked).length;
    const mode=$('destination').value;
    $('checkImports').checked=count===boxes.length;
    $('checkImports').indeterminate=count>0 && count<boxes.length;
    set('importCount','전체 선택 · '+count+' / '+boxes.length+'개');
    show('importName',mode==='new');
    message('targetProblem',mode==='new'?'':state.problem.title+' · 기존 '+state.rows.length+'개'+
      (mode==='replace'?'를 교체합니다.':'에 추가합니다.'));
    $('apply').disabled=!count || (mode==='new' && !$('importName').value.trim());
    set('apply',count+'개'+({new:' 가져오기',append:' 추가',replace:'로 교체'})[mode]);
  }
  $('destination').onchange=updateImport;
  $('importName').oninput=updateImport;
  $('checkImports').onchange=()=>{
    for(const box of $('samples').querySelectorAll('input')) box.checked=$('checkImports').checked;
    updateImport();
  };
  function preview(m) {
    if(!$('importModal').open) return;
    resetPreviewButton();
    previewToken=m.token;
    message('sourceTitle',m.title);
    const rows=m.items.map(item=>{
      const label=make('label','','sample');
      const check=make('input','');
      check.type='checkbox';check.checked=true;check.value=item.id;check.onchange=updateImport;
      const content=make('div',item.name);
      content.append(make('code','입력  '+(item.input||'(없음)')+'\n출력  '+(item.compare?item.output||'(빈 출력)':'비교 안 함')));
      label.append(check,content);
      return label;
    });
    $('samples').replaceChildren(...rows);
    for(const option of $('destination').options) option.disabled=!state.problem && option.value!=='new';
    const empty=state.rows.length===0 || (state.rows.length===1 && !state.selected.stdin && !state.selected.expected);
    $('destination').value=!state.problem || $('source').value==='boj'?'new':empty?'replace':'append';
    $('importName').value=m.title;
    show('previewArea',true);show('apply',true);
    updateImport();
    $('apply').scrollIntoView({block:'nearest'});
  }
  function resetPreviewButton(){
    $('preview').disabled=false;
    set('preview','다시 읽기');
  }
  click('apply',()=>{
    const ids=[...$('samples').querySelectorAll('input:checked')].map(box=>box.value);
    $('apply').disabled=true;
    send('importCases',{token:previewToken,ids,mode:$('destination').value,title:$('importName').value,request});
  });

  function pickCount(){
    $('pickAll').checked=!!picked.size && picked.size===state.rows.length;
    $('pickAll').indeterminate=!!picked.size && !$('pickAll').checked;
    $('removePicked').disabled=!picked.size;
    set('removePicked',picked.size+'개 삭제');
  }
  click('pickCases',()=>{picking=!picking;picked.clear();drawCases(state);});
  $('pickAll').onchange=()=>{
    picked.clear();
    if($('pickAll').checked) for(const row of state.rows) picked.add(row.id);
    drawCases(state);
  };
  function removeCases(ids){
    picking=false;picked.clear();
    send('removeCases',{ids});
  }
  click('removePicked',()=>removeCases([...picked]));
  click('clearCases',()=>removeCases(state.rows.map(row=>row.id)));

  function manage(open){
    manager=open;
    checked.clear();
    $('search').value='';
    show('manager',manager);
    show('editor',!manager);
    if(manager){drawManager();$('search').focus();}
  }
  click('manage',()=>manage(true));
  click('back',()=>manage(false));
  const matches=()=>(state.problems??[]).filter(p=>p.label.toLowerCase().includes($('search').value.trim().toLowerCase()));
  function checkCount() {
    const rows=matches();
    $('selectAll').disabled=!rows.length;
    $('selectAll').checked=rows.length>0 && rows.every(p=>checked.has(p.id));
    $('selectAll').indeterminate=!!checked.size && !$('selectAll').checked;
    $('removeSelected').disabled=!checked.size;
    set('checked',checked.size+'개 선택');
  }
  function drawManager() {
    const items=state.problems??[];
    const rows=matches();
    set('libraryCount','저장된 문제 '+items.length+'개');
    set('clear','전체 비우기 ('+items.length+'개)');
    $('clear').disabled=!items.length;
    for(const id of checked) if(!rows.some(p=>p.id===id)) checked.delete(id);
    const elements=rows.map(p=>{
      const el=make('div','','manageItem');
      const check=make('input','');
      check.type='checkbox';check.checked=checked.has(p.id);
      check.setAttribute('aria-label',p.label+' 선택');
      check.onchange=()=>{if(check.checked)checked.add(p.id);else checked.delete(p.id);checkCount();};
      const title=make('button','','title');
      title.append(make('span',p.label),make('small',(p.id===state.problem?.id?'현재 문제 · ':'')+
        '예제 '+p.count+'개 · '+modes[p.mode]));
      title.onclick=()=>send('switch',{id:p.id});
      const del=make('button','삭제','link danger');
      del.title=p.label+' 삭제';
      del.onclick=()=>send('requestDelete',{ids:[p.id]});
      el.append(check,title,del);
      return el;
    });
    if(!rows.length) elements.push(make('p',items.length?'검색 결과가 없습니다.':'저장된 문제가 없습니다.','muted'));
    $('matches').replaceChildren(...elements);
    checkCount();
  }
  $('search').oninput=()=>{checked.clear();drawManager();};
  $('selectAll').onchange=()=>{
    checked.clear();
    if($('selectAll').checked) for(const p of matches()) checked.add(p.id);
    drawManager();
  };
  click('removeSelected',()=>send('requestDelete',{ids:[...checked]}));
  click('clear',()=>send('requestDelete',{all:true}));
  function confirmDelete(m) {
    const count=m.entries.reduce((sum,p)=>sum+p.count,0);
    const caption=m.all?'전체 '+m.entries.length+'개 비우기':'선택한 '+m.entries.length+'개 삭제';
    dialog('문제 삭제 확인',caption,()=>send('delete',{token:m.token}),{
      description:'문제 '+m.entries.length+'개와 예제 '+count+'개를 삭제합니다. 되돌릴 수 없습니다.'+
        (m.stopping?'\n진행 중인 실행도 중지합니다.':''),
      entries:m.entries
    });
  }

  function options() {
    const mode=$('mode').value;
    const values=['absolute','relative'].map(id=>$(id).value.trim());
    const valid=values.every(v=>/^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(v) && Number.isFinite(Number(v)));
    show('tolerances',mode==='numeric');
    show('toleranceError',!valid && mode==='numeric');
    if(!valid && mode==='numeric') return;
    const value={...state.problem.comparison,mode};
    if(valid) [value.absoluteTolerance,value.relativeTolerance]=values.map(Number);
    send('comparison',{value});
  }
  $('mode').onchange=options;
  for(const id of ['absolute','relative']) {
    $(id).oninput=options;
    $(id).onblur=()=>{
      if(!$('toleranceError').hidden) {
        $(id).value=state.problem.comparison[id+'Tolerance'];
        options();
      }
    };
  }
  function sendText(id) {
    saving();
    send('edit',{field:id,value:$(id).value.replace(/\n/g,endings[id])});
  }
  function lineLabel(){set('line',endings.expected==='\r\n'?'CRLF':'LF');}
  for(const id of ['stdin','expected']) {
    const box=$(id);
    box.oninput=()=>sendText(id);
    box.onpaste=e=>{
      const raw=e.clipboardData?.getData('text/plain');
      if(raw===undefined) return;
      e.preventDefault();
      const all=box.selectionStart===0 && box.selectionEnd===box.value.length;
      if(all && raw.includes('\n')) endings[id]=raw.includes('\r\n')?'\r\n':'\n';
      box.setRangeText(raw,box.selectionStart,box.selectionEnd,'end');
      lineLabel();
      if(all) {saving();send('edit',{field:id,value:raw});} else sendText(id);
    };
  }
  click('line',()=>{endings.expected=endings.expected==='\n'?'\r\n':'\n';lineLabel();sendText('expected');});
  $('compare').onchange=()=>{
    show('expected',$('compare').checked);
    show('line',$('compare').checked);
    send('edit',{field:'compare',value:$('compare').checked});
  };

  function drawCases(s) {
    if(!s.rows.length || s.running) {picking=false;picked.clear();}
    show('batch',picking);
    show('pickCases',s.rows.length && !s.running);
    show('add',!picking && !s.running);
    show('undoCases',s.canUndo && !picking && !s.running);
    set('pickCases',picking?'취소':'선택 삭제');
    show('run',!s.running && !picking);
    pickCount();
    const totals=new Map();
    const previous=$('cases').scrollTop;
    $('cases').replaceChildren(...s.rows.map(row=>{
      const [icon,label,tone]=statuses[row.status];
      totals.set(row.status,(totals.get(row.status)??0)+1);
      const active=row.id===s.selected?.id;
      const button=make(picking?'label':'button','','case'+(!picking && active?' active':''));
      button.title=row.name+' · '+label;
      if(picking) {
        const box=make('input','');
        box.type='checkbox';box.checked=picked.has(row.id);
        box.onchange=()=>{if(box.checked)picked.add(row.id);else picked.delete(row.id);pickCount();};
        button.append(box);
      } else {
        button.setAttribute('aria-pressed',String(active));
        button.onclick=()=>send('select',{id:row.id});
      }
      button.append(make('span',icon,'symbol '+tone),make('span',row.name,'clip'));
      if(row.ms!==undefined) button.append(make('small',row.ms+' ms','muted'));
      button.append(make('span',label,tone));
      return button;
    }));
    $('cases').scrollTop=previous;
    const selected=$('cases').querySelector('.active');
    if(selected && currentId!==s.selected?.id) {
      const list=$('cases').getBoundingClientRect(),rect=selected.getBoundingClientRect();
      if(rect.bottom>list.bottom) $('cases').scrollTop+=rect.bottom-list.bottom;
      else if(rect.top<list.top) $('cases').scrollTop-=list.top-rect.top;
    }
    set('summary',[...totals].map(([status,n])=>statuses[status][1]+' '+n).join(' · '));
    show('summary',s.rows.length);
    set('count',s.rows.length);
    show('detail',s.selected && !picking);
  }
  function drawResult(s) {
    const out=s.output;
    show('result',out);
    if(!out) return;
    const row=s.rows.find(r=>r.id===s.selected.id);
    const [icon,label,tone]=statuses[row.status];
    set('duration',out.elapsed+' ms');
    set('outcome',icon+' '+label);
    $('outcome').className=tone;
    set('stdout',out.stdout);
    set('stderr',out.stderr);
    show('stderrWrap',out.stderr);
    show('truncated',out.status==='overflow');
    set('exit',out.status==='runtime'?'종료 코드 '+out.code:'');
    show('diff',s.selected.compare && out.status==='ok');
    const d=row.difference;
    show('difference',d);
    if(d){
      set('position','첫 차이 · '+d.position);
      for(const [id,part] of [['left',d.expected],['right',d.actual]]) {
        $(id).replaceChildren(part.before,make('mark',part.mark),part.after);
      }
      set('numericError',d.error);
    }
  }
  function populate(id,value,force=false){
    if((force || document.activeElement!==$(id)) && $(id).value!==String(value)) $(id).value=value;
  }
  function render(s) {
    state=s;
    message('notice',s.notice);
    message('diagnostics',s.diagnostics);
    show('diagnostic',s.diagnostics && s.hasSource);
    message('damaged',s.damaged.length?'읽지 못한 문제 파일을 보존했습니다. '+s.damaged.join(', '):'');
    show('saveError',s.saveError);
    set('errorText',s.saveError);
    set('saving',s.dirty?'저장 대기':'');
    if(s.focus) manager=false;
    show('editor',!manager);
    show('manager',manager);
    if(manager) drawManager();
    const p=s.problem,c=s.selected;
    $('import').disabled=!!s.running;
    if(currentProblem!==p?.id || s.focus) {picking=false;picked.clear();}
    const choices=s.problems.map(item=>new Option(item.label,item.id));
    if(!p) choices.unshift(new Option('문제 선택',''));
    $('problems').replaceChildren(...choices);
    $('problems').value=p?.id??'';
    $('problems').title=$('problems').selectedOptions[0]?.text??'';
    show('chooser',s.problems.length);
    show('renameProblem',p);
    show('options',p);show('examples',p);
    show('empty',!p);
    set('open',s.target?s.target.name+' · '+s.target.lang:'풀이 파일 열기');
    $('open').title=s.target?.path??'저장한 C, C++, C#, Python 또는 Java 파일을 여세요.';
    $('open').classList.toggle('missing',!s.target);
    message('blocked',s.blocked || (p && !s.target?'실행하려면 지원하는 풀이 파일을 열어 주세요.':''));
    if(!p) {
      set('emptyTitle',s.problems.length?'저장된 문제를 선택하세요':'첫 문제를 추가하세요');
      set('emptyBody','상단의 가져오기에서 백준 문제 번호를 입력하거나, 새 문제를 만들어 예제를 직접 입력하세요.');
      currentId=undefined;currentProblem=undefined;
      return;
    }
    const switched=currentProblem!==p.id;
    currentProblem=p.id;
    populate('mode',p.comparison.mode,true);
    if(switched || $('toleranceError').hidden){
      populate('absolute',p.comparison.absoluteTolerance,switched);
      populate('relative',p.comparison.relativeTolerance,switched);
    }
    if(switched) show('toleranceError',false);
    show('tolerances',p.comparison.mode==='numeric');
    show('progress',s.running);
    set('running',s.running);
    $('debugOne').disabled=$('debugAll').disabled=$('one').disabled=$('all').disabled=!s.target || !!s.blocked || !c || !!s.running;
    $('duplicate').disabled=$('removeCase').disabled=!!s.running;
    drawCases(s);
    show('firstCase',!c);
    const changed=currentId!==c?.id;
    currentId=c?.id;
    if(!c) return;
    for(const id of ['stdin','expected']){
      if(changed || $(id)!==document.activeElement) {
        const raw=c[id];
        endings[id]=raw.includes('\r\n')?'\r\n':'\n';
        populate(id,raw.replace(/\r\n?/g,'\n'),changed);
      }
    }
    lineLabel();
    $('compare').checked=c.compare;
    show('expected',c.compare);
    show('line',c.compare);
    drawResult(s);
    if(s.focus==='stdin') $('stdin').focus();
  }
  window.addEventListener('message',event=>{
    const m=event.data;
    if(m.type==='state') render(m);
    if(m.type==='new') newProblem();
    if(m.type==='import') openImport();
    if(m.type==='preview' && m.request===request) preview(m);
    if(m.type==='imported') $('importModal').close();
    if(m.type==='importError' && m.request===request) {
      resetPreviewButton();
      message('importError',m.text);
      if(previewToken) updateImport();
    }
    if(m.type==='manage') manage(true);
    if(m.type==='confirmDelete') confirmDelete(m);
    if(m.type==='deleted') {checked.clear();$('search').value='';}
    if(m.type==='error') message('notice',m.message);
  });
  send('ready');
})();
