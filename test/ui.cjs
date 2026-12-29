const {chromium}=require('playwright-core');
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
exports.run=async function(vscode,ext,root,log,deadline){
  const packaged=process.env.OPENJUDGE_PACKAGED_TEST==='yes';
  const profile=packaged?path.join(root,'package'):root;
  const browserPort=fs.readFileSync(path.join(profile,'data','DevToolsActivePort'),'utf8').split('\n')[0].trim();
  assert(/^\d+$/.test(browserPort));
  const browser=await chromium.connectOverCDP('http://127.0.0.1:'+browserPort,{timeout:12000});
  const page=browser.contexts()[0].pages().find(p=>p.url().includes('workbench'));
  assert(page);
  let view;
  try {
    if(packaged){
      assert(ext.extensionPath.toLowerCase().startsWith(path.join(profile,'extensions').toLowerCase()+path.sep));
      const {PortableStore}=require(path.join(ext.extensionPath,'out/store'));
      const store=new PortableStore(path.join(profile,'data/User/globalStorage',ext.id.toLowerCase()),{
        present:()=>false,install:assert.fail,uninstall:assert.fail
      });
      await store.install('python',new AbortController().signal,()=>{},false);
      log('설치된 VSIX에서 Python 준비');
    }
    page.setDefaultTimeout(7500);
    const file=path.join(root,'workspace','거리.py');
    fs.writeFileSync(file,'a,b=map(int,input().split())\nprint(a-b)\n');
    const doc=await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(doc);
    log('활동 표시줄',await page.locator('.activitybar [aria-label*="OpenJudge"]').count());
    await page.locator('.statusbar-item').filter({hasText:'OpenJudge'}).first().click({timeout:6000});
    await pause(1900);
    for(const frame of page.frames()){
      if(await frame.locator('#problems').count()) view=frame;
    }
    assert(view,'문제 사이드바 없음');
    log('상태 표시줄과 사이드바 확인');
    const at=id=>view.locator('#'+id);
    const click=id=>at(id).click({timeout:5000});
    const wait=async(id,text,timeout=6500)=>deadline((async()=>{
      while(!(await at(id).textContent()).includes(text))await pause(90);
    })(),timeout);
    const fill=(id,value)=>at(id).fill(value,{timeout:4000});
    const create=async title=>{
      await click('new');await fill('name',title);await click('accept');
      await wait('problems',title);
      await pause(160);
    };
    const clear=async()=>{
      await click('manage');await click('clear');await click('accept');
      await wait('libraryCount','문제 0개');await click('back');
    };
    if(await at('chooser').isVisible()) await clear();
    await page.screenshot({path:path.join(profile,'start.png')});
    await create('두 수의 거리');
    await fill('stdin','9 4');await fill('expected','5');
    await click('add');await wait('cases','예제 2');
    await fill('stdin','2 7');await fill('expected','5');
    await click('all');
    await wait('summary','불일치 1');
    assert.equal(await at('stdout').textContent(),'-5\r\n');
    await wait('position','1행 1열');
    await page.screenshot({path:path.join(profile,'screen.png')});
    log('전체 실행, 첫 불일치와 원문 확인');
    await at('mode').selectOption('numeric');
    await fill('absolute','10');
    await wait('summary','일치 2');
    await at('mode').selectOption('strict');
    await wait('summary','불일치 2');
    await at('mode').selectOption('tokens');
    await wait('summary','일치 1 · 불일치 1');
    await click('compare');
    await wait('summary','이전 결과 1');
    await click('one');
    await wait('summary','출력만 1');
    await click('compare');
    await at('mode').selectOption('normal');
    await click('all');
    await wait('summary','불일치 1');
    log('비교 전환, 출력만, 선택 실행 확인');
    await click('diff');
    await pause(650);
    assert(vscode.workspace.textDocuments.some(doc=>doc.uri.scheme==='openjudge-output'));
    await vscode.window.showTextDocument(doc);
    const edit=new vscode.WorkspaceEdit();
    edit.replace(doc.uri,new vscode.Range(1,0,1,10),'print(abs(a-b))');
    await vscode.workspace.applyEdit(edit);
    await wait('summary','이전 결과 2');
    await click('all');
    await wait('summary','일치 2');
    assert(!doc.isDirty);
    log('비교 편집기와 코드 저장 및 재실행 확인');
    const replace=async source=>{
      const edit=new vscode.WorkspaceEdit();
      edit.replace(doc.uri,new vscode.Range(doc.positionAt(0),doc.positionAt(doc.getText().length)),source);
      assert(await vscode.workspace.applyEdit(edit));
    };
    await replace('print(\n');
    await click('one');await wait('notice','컴파일 오류');
    await click('diagnostic');
    await replace('while True: pass\n');
    await click('all');await wait('running','실행 중 1/2');
    await click('stop');await wait('summary','중지됨 1');
    await wait('summary','미실행 1');
    await click('one');await wait('summary','시간 초과 1',9500);
    await replace('print("x"*1100000)\n');
    await click('one');await wait('summary','출력 초과 1');
    await replace('raise ValueError("bad")\n');
    await click('one');await wait('summary','실행 오류 1');
    await replace('a,b=map(int,input().split())\nprint(abs(a-b))\n');
    await vscode.commands.executeCommand('openjudge.runAll');
    await wait('summary','일치 2');
    log('컴파일 오류, 중지, 시간 초과, 출력 초과, 실행 오류와 명령 팔레트 재실행 통과');
    await click('duplicate');await wait('count','3');
    await click('renameCase');await fill('name','경계값');await click('accept');await wait('cases','경계값');
    await click('removeCase');await click('accept');await wait('count','2');
    await view.locator('.case').last().click();
    await fill('stdin','  2 7\n\n');
    await create('두 수의 합');
    await create('두 수의 합');
    await at('problems').selectOption({label:'두 수의 거리'});
    await pause(400);
    assert.equal(await at('stdin').inputValue(),'  2 7\n\n');
    await click('manage');
    await wait('libraryCount','3개');
    await fill('search','합');
    await click('selectAll');
    await wait('checked','2개');
    await page.screenshot({path:path.join(profile,'manager.png')});
    await click('removeSelected');
    await at('cancel').waitFor({state:'visible',timeout:3000});
    assert(await at('cancel').evaluate(el=>el===document.activeElement));
    await click('cancel');await wait('libraryCount','3개');
    await click('removeSelected');await click('accept');await wait('libraryCount','1개');
    await click('back');
    await clear();
    log('예제 관리, 문제 전환, 중복 이름, 선택 삭제, 취소와 전체 비우기 통과');
  } catch(e) {
    await page.screenshot({path:path.join(profile,'failure.png')}).catch(()=>{});
    if(view)log((await view.locator('body').innerText()).slice(0,480));
    throw e;
  }finally{await browser.close();}
};
