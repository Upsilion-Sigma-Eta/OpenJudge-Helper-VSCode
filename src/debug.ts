import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { Program } from './program';

export async function debugExample(program:Program, label:string, source:vscode.Uri, controller:AbortController) {
  const id=randomUUID();
  const name='OpenJudge · '+label.replace(/\$/g,'＄')+' · '+id.slice(0,6);
  const ours=(s:vscode.DebugSession)=>s.configuration.openjudgeSession===id || s.name===name;
  let session:vscode.DebugSession|undefined;
  let terminated=false,manual=false;
  let finish!:()=>void;
  const ended=new Promise<void>(resolve=>{finish=resolve;});
  const {signal}=controller;
  const abort=()=>{
    if(session && !terminated) void vscode.debug.stopDebugging(session);
  };
  const tracker=vscode.debug.registerDebugAdapterTrackerFactory(program.debug.type,{
    createDebugAdapterTracker(s) {
      if(!ours(s)) return;
      return {
        onDidSendMessage(m) {
          if(m.event==='exited' || m.event==='terminated') terminated=true;
        },
        onWillReceiveMessage(m) {
          if(!terminated && (m.command==='terminate' || m.command==='disconnect')) manual=true;
        }
      };
    }
  });
  const start=vscode.debug.onDidStartDebugSession(s=>{
    if(ours(s)){session=s;if(signal.aborted) abort();}
  });
  const stop=vscode.debug.onDidTerminateDebugSession(s=>{if(ours(s)) finish();});
  signal.addEventListener('abort',abort,{once:true});
  try {
    signal.throwIfAborted();
    const launched=await vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(source),{
      ...program.debug,request:'launch',cwd:program.cwd,name,openjudgeSession:id
    },{suppressDebugView:true});
    if(!launched) throw Error('디버그 세션을 시작하지 못했습니다.');
    await ended;
    if(manual && !signal.aborted) controller.abort();
    signal.throwIfAborted();
  } finally {
    tracker.dispose();start.dispose();stop.dispose();
    signal.removeEventListener('abort',abort);
  }
}
