// Run only with the dedicated test profile created by test/host.ps1.
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root=path.resolve(__dirname,'../.vscode-test/vs-host');
const report=path.join(root,'host.log');
function log(...args){fs.appendFileSync(report,args.join(' ')+'\n');}
async function deadline(promise,ms){
  let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(new Error('시간 초과')),ms);
  })]);}finally{clearTimeout(timer);}
}
exports.run=async function(){
  const workspace=path.join(root,'workspace');
  if(process.env.OPENJUDGE_TEST_PROFILE?.toLowerCase()!==root.toLowerCase()) throw Error('테스트 프로필이 필요합니다.');
  fs.writeFileSync(report,'');
  const ext=vscode.extensions.getExtension('Upsilion-Sigma-Eta.openjudge-helper');
  assert(ext);
  await ext.activate();
  if(process.env.OPENJUDGE_RESTRICTED_TEST==='yes'){
    assert(!vscode.workspace.isTrusted);
    let started=false;
    const sub=vscode.tasks.onDidStartTask(()=>{started=true;});
    const source=path.join(workspace,'restricted.py');
    fs.writeFileSync(source,'print("restricted")');
    const doc=await vscode.workspace.openTextDocument(source);
    await vscode.window.showTextDocument(doc);
    await vscode.commands.executeCommand('openjudge.run');
    await vscode.commands.executeCommand('openjudge.runAll');
    await vscode.commands.executeCommand('openjudge.debugAll');
    sub.dispose();
    assert(!started);
    log('제한 모드 실행 차단 통과');
    return;
  }
  assert(vscode.workspace.isTrusted);
  const commands=await vscode.commands.getCommands();
  for(const cmd of ['build','run','debug','install','uninstall','refresh','open','runAll','runSelected','stop','manageProblems','newProblem','importExamples','debugSelected','debugAll']){
    assert(commands.includes('openjudge.'+cmd));
  }
  log('명령 등록 확인');
  if(process.env.OPENJUDGE_DEBUG_TEST==='yes'){
    await require('./debug.cjs').run(vscode,root,log,deadline);
    return;
  }
  if(process.env.OPENJUDGE_UI_TEST==='yes'){
    try{await require('./ui.cjs').run(vscode,ext,root,log,deadline);}
    catch(e){log(String(e).slice(0,1000));throw e;}
    return;
  }
  let packaged;
  if(process.env.OPENJUDGE_PACKAGED_TEST==='yes'){
    const profile=path.join(root,'package');
    const extensions=path.join(profile,'extensions').toLowerCase()+path.sep;
    assert(ext.extensionPath.toLowerCase().startsWith(extensions));
    const {PortableStore}=require(path.join(ext.extensionPath,'out/store'));
    packaged=new PortableStore(path.join(profile,'data/User/globalStorage',ext.id.toLowerCase()),{
      present:id=>!!vscode.extensions.getExtension(id),
      install:id=>vscode.commands.executeCommand('workbench.extensions.installExtension',id),
      uninstall:id=>vscode.commands.executeCommand('workbench.extensions.uninstallExtension',id)
    });
    const id='ms-python.debugpy';
    assert(!vscode.extensions.getExtension(id));
    log('VSIX 설치본 확인',ext.extensionPath);
    await deadline(packaged.install('python',new AbortController().signal,log),150000);
    assert(vscode.extensions.getExtension(id)?.extensionPath.toLowerCase().startsWith(extensions));
    assert.deepEqual((await packaged.receipt('python')).added,[id]);
    log('디버거 설치 확인');
  }
  if(process.env.OPENJUDGE_DOWNLOAD_TEST==='yes'){
    const {PortableStore}=require('../out/store');
    const storage=fs.mkdtempSync(path.join(root,'download-'));
    const store=new PortableStore(storage,{present:()=>false,install:assert.fail,uninstall:assert.fail});
    try{
      for(const lang of ['python','java']){
        await store.install(lang,new AbortController().signal,msg=>{
          if(!msg.includes('MiB'))log(msg);
        },false);
        await store.uninstall(lang,[],log);
        log(lang,'다운로드 및 제거 통과');
      }
      assert.deepEqual(fs.readdirSync(store.root),[]);
    }catch(e){log(String(e),e.cause??'');throw e;}
    finally{fs.rmSync(storage,{recursive:true,force:true,maxRetries:3});}
    return;
  }
  const cases=[
    ['main.c','#include <stdio.h>\nint main(void){\n puts("OJ_OK");\n return 0;\n}',2],
    ['main.cpp','#include <iostream>\nint main(){\n std::cout<<"OJ_OK";\n return 0;\n}',2],
    ['main.py','n = 123\nprint("OJ_OK", n)\n',1],
    ['Program.cs','using System;\nint n = 123;\nConsole.WriteLine("OJ_OK"+n);\n',2],
    ['Main.java','public class Main {\n public static void main(String[] args){\n  System.out.println("OJ_OK");\n }\n}',2]
  ];
  fs.mkdirSync(workspace,{recursive:true});
  for(const [name,text] of cases) fs.writeFileSync(path.join(workspace,name),text);
  const issues=[];
  for(const [name,,line] of cases){
    if(packaged && name!=='main.py') continue;
    if(process.env.OPENJUDGE_TEST_ONLY && !process.env.OPENJUDGE_TEST_ONLY.split(',').includes(name)) continue;
    const doc=await vscode.workspace.openTextDocument(path.join(workspace,name));
    await vscode.window.showTextDocument(doc);
    log(name,doc.languageId);
    let code;
    const started=vscode.tasks.onDidStartTask(e=>log('시작',e.execution.task.name,JSON.stringify(e.execution.task.definition)));
    const ended=vscode.tasks.onDidEndTask(e=>log('종료',e.execution.task.name));
    const sp=vscode.tasks.onDidStartTaskProcess(e=>log('PID',e.processId));
    const sub=vscode.tasks.onDidEndTaskProcess(e=>{
      log('프로세스 종료',e.execution.task.name,e.exitCode);
      if(e.execution.task.name.includes('OpenJudge')) code=e.exitCode;
    });
    try {
      await deadline(vscode.commands.executeCommand('openjudge.run'),30000);
      log('터미널 종료',code);
      if(code!==0) issues.push('run:'+name);
    } catch(e) {
      issues.push('run:'+name);
      log('실행 오류',String(e));
    } finally {sub.dispose();started.dispose();ended.dispose();sp.dispose();}
    const bp=new vscode.SourceBreakpoint(new vscode.Location(doc.uri,new vscode.Position(line,0)));
    vscode.debug.addBreakpoints([bp]);
    let stopped=false;
    const tracker=vscode.debug.registerDebugAdapterTrackerFactory('*',{
      createDebugAdapterTracker(session){
        log('어댑터',session.type);
        return {
          onWillReceiveMessage(m){
            if(m.command==='launch'){
              const a=m.arguments;
              const tools=[a.miDebuggerPath,a.python,a.debugAdapterPython,a.debugLauncherPython,a.javaExec,
                session.type==='coreclr'?a.program:undefined].filter(Boolean).flat();
              log('도구',tools.join(' '));
              if(!tools.length || tools.some(p=>!p.toLowerCase().includes('portable-win-x64'))) issues.push('경로:'+name);
            }
          },
          onDidSendMessage(m){
            if(m.type==='response' && m.success===false) log('실패',m.command,m.message);
            if(m.event==='output' && m.body.category==='stderr') log('오류',m.body.output.slice(0,300));
            if(m.event==='stopped'){
              log('중지',m.body.reason);
              if(m.body.reason==='breakpoint')stopped=true;
              void session.customRequest('continue',{threadId:m.body.threadId}).catch(()=>{});
            }
          }
        };
      }
    });
    try{
      await deadline(vscode.commands.executeCommand('openjudge.debug'),85000);
      if(!stopped)throw Error('중단점에 도달하지 못했습니다.');
      log(name,'통과');
    }catch(e){
      log(name,String(e));
      issues.push(name);
      if(vscode.debug.activeDebugSession) await vscode.debug.stopDebugging();
    }finally{vscode.debug.removeBreakpoints([bp]);tracker.dispose();}
  }
  if(packaged){
    await deadline(packaged.uninstall('python',['ms-python.debugpy'],log),60000);
    assert.equal(await packaged.receipt('python'),undefined);
    log('VSIX 환경 제거 확인');
  }
  log('완료',JSON.stringify(issues));
  assert.deepEqual(issues,[]);
};
