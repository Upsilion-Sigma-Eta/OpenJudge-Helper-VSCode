const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {PortableStore}=require('../out/store');
const {runBatch}=require('../out/judge');
const {debugExample}=require('../out/debug');
const {example}=require('../out/problems');

exports.run=async function(vscode,root,log,deadline){
  const store=new PortableStore(path.join(root,'data/User/globalStorage/upsilion-sigma-eta.openjudge-helper'),{});
  const folder=path.join(root,'workspace');
  const samples=[
    ['main.c','#include <stdio.h>\nint main(){\n int x=0;scanf("%d",&x);\n FILE *f=fopen("debug.txt","a");\n fprintf(f,"%d ",x);fclose(f);return 0;\n}',3],
    ['main.cpp','#include <iostream>\n#include <fstream>\nint main(){\n std::ios::sync_with_stdio(false);int x=0;std::cin>>x;\n std::ofstream("debug.txt",std::ios::app)<<x<<" ";\n return 0;\n}',4],
    ['main.py','x=int(input())\nwith open("debug.txt","a") as f:\n f.write(str(x)+" ")\n',2],
    ['Program.cs','using System;\nint x=int.Parse(Console.ReadLine());\nSystem.IO.File.AppendAllText("debug.txt",x+" ");\n',2],
    ['Main.java','import java.io.*;\nimport java.util.*;\npublic class Main {\n public static void main(String[] args) throws Exception {\n  int x=new Scanner(System.in).nextInt();\n  try(FileWriter f=new FileWriter("debug.txt",true)){ f.write(x+" "); }\n }\n}',5]
  ];
  const failures=[];
  for(const [name,text,line] of samples){
    if(process.env.OPENJUDGE_TEST_ONLY && !process.env.OPENJUDGE_TEST_ONLY.includes(name)) continue;
    const output=path.join(folder,'debug.txt');
    fs.writeFileSync(output,'');
    const src=path.join(folder,name);
    fs.writeFileSync(src,text);
    const doc=await vscode.workspace.openTextDocument(src);
    await vscode.window.showTextDocument(doc);
    const bp=new vscode.SourceBreakpoint(new vscode.Location(doc.uri,new vscode.Position(line,0)));
    vscode.debug.addBreakpoints([bp]);
    const control=new AbortController();
    let hits=0,cancel=false;
    const tracker=vscode.debug.registerDebugAdapterTrackerFactory('*',{
      createDebugAdapterTracker(session){
        return {onDidSendMessage(m){
          if(m.event==='stopped'){
            if(m.body.reason==='breakpoint')hits++;
            log(name,m.body.reason);
            if(cancel) {
              // 어댑터가 중단점의 스레드와 스택을 VS Code로 전송한 뒤 사용자가 중지하는 상황을 재현한다.
              setTimeout(()=>void vscode.debug.stopDebugging(session),750);
              return;
            }
            void session.customRequest('continue',{threadId:m.body.threadId}).catch(()=>{});
          }
          if(m.event==='output' && m.body.category==='stderr')log(m.body.output.slice(0,200));
          if(m.type==='response' && m.success===false)log(m.command,m.message);
        }};
      }
    });
    try {
      const examples=['13\n','27'].map((stdin,i)=>({...example(i+1),stdin}));
      await deadline(runBatch(store,{file:src,language:doc.languageId,examples,
        limits:{timeMs:3000,compileMs:60000,bytes:1024},signal:control.signal,
        debug:(program,item)=>debugExample(program,item.name,doc.uri,control)},(i,c)=>log(name,c.name),assert.fail),90000);
      assert.equal(fs.readFileSync(output,'utf8'),'13 27 ');
      assert.equal(hits,2);
      log(name,'연속 디버그 및 입력 통과');
      cancel=true;
      let starts=0;
      await assert.rejects(deadline(runBatch(store,{file:src,language:doc.languageId,examples,
        limits:{timeMs:3000,compileMs:60000,bytes:1024},signal:control.signal,
        debug:(program,item)=>debugExample(program,item.name,doc.uri,control)},()=>starts++,assert.fail),90000),
        {name:'AbortError'});
      assert.equal(starts,1);
      assert.equal(hits,3);
      assert.equal(fs.readFileSync(output,'utf8'),'13 27 ');
      assert.equal(fs.readFileSync(src,'utf8'),text);
      log(name,'중지 및 원본 보존 통과');
    }catch(e){
      control.abort();
      failures.push(name);
      log(name,String(e).slice(0,450));
      if(vscode.debug.activeDebugSession)await vscode.debug.stopDebugging();
    }finally{tracker.dispose();vscode.debug.removeBreakpoints([bp]);}
  }
  assert.deepEqual(failures,[]);
};
