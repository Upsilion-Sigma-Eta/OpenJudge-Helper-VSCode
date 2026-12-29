import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { bundles, isLanguage, languages, Language } from './catalog';
import { Library, Selection, Entry } from './library';
import { ProblemStore, validId } from './problems';
import { PortableStore } from './store';
import { runBatch, verdict } from './judge';
import { CompileError } from './program';
import { debugExample } from './debug';
import { fetchProblem,parsePasted,Samples } from './imports';

type Message=Record<string,unknown>;
interface Running {
  problem:string;
  controller:AbortController;
  done:Promise<void>;
  text:string;
  active?:string;
  debug?:boolean;
  error?:string;
}
function source(doc?:vscode.TextDocument) {
  return doc && doc.uri.scheme==='file' && isLanguage(doc.languageId) ? doc : undefined;
}
const describe=(e:unknown)=>e instanceof Error?e.message:String(e);
const viewId='openjudge.problems';
const storageKey='openjudge.selection';

export class Sidebar implements vscode.WebviewViewProvider {
  private view?:vscode.WebviewView;
  private document=source(vscode.window.activeTextEditor?.document);
  private readonly library:Library;
  private readonly texts=new Map<string,string>();
  private queue:Promise<void>=Promise.resolve();
  private saveTimer?:NodeJS.Timeout;
  private task?:Running;
  private notice='';
  private diagnostics='';
  private diagnosticFile?:vscode.Uri;
  private interaction=0;
  private deletion?:{token:string;entries:Entry[]};
  private loaded=false;
  private webReady=false;
  private pending?:'manage'|'new'|'import';
  private loading?:AbortController;
  private preview?:{token:string;problem?:string;samples:Samples};

  constructor(private context:vscode.ExtensionContext, private store:PortableStore,
    private requireLocal:()=>void, private configure:(language:Language)=>Promise<void>) {
    this.library=new Library(new ProblemStore(context.globalStorageUri.fsPath));
    this.library.selection=context.workspaceState.get<Selection>(storageKey,{selected:{}});
    const register=(name:string,action:string)=>vscode.commands.registerCommand('openjudge.'+name,async ()=>{
      if(action!=='stop' && !this.view?.visible) await vscode.commands.executeCommand(viewId+'.focus');
      await this.enqueue({action});
      if(['runAll','runSelected','debugAll','debugSelected'].includes(action)) await this.task?.done;
    });
    context.subscriptions.push(
      vscode.window.registerWebviewViewProvider(viewId,this,{webviewOptions:{retainContextWhenHidden:true}}),
      register('runAll','runAll'),register('runSelected','runSelected'),register('stop','stop'),
      register('debugAll','debugAll'),register('debugSelected','debugSelected'),register('importExamples','import'),
      register('manageProblems','manage'),register('newProblem','new'),
      vscode.workspace.registerTextDocumentContentProvider('openjudge-output',{
        provideTextDocumentContent:uri=>this.texts.get(uri.toString())??''
      }),
      vscode.window.onDidChangeActiveTextEditor(editor=>{
        if(editor?.document.uri.scheme==='openjudge-output') return;
        if(!editor && this.document && vscode.window.visibleTextEditors.some(e=>e.document===this.document)) return;
        this.document=source(editor?.document);
        this.send();
      }),
      vscode.workspace.onDidCloseTextDocument(doc=>{
        if(doc===this.document){this.document=undefined;this.send();}
        for(const result of this.library.results.values()) {
          if(result.file===doc.fileName) result.stale=true;
        }
        if(doc.uri.scheme==='openjudge-output') this.texts.delete(doc.uri.toString());
      }),
      vscode.workspace.onDidChangeTextDocument(e=>{
        if(!e.contentChanges.length) return;
        let update=false;
        for(const result of this.library.results.values()) {
          if(result.file===e.document.fileName && !result.stale) {result.stale=true;update=true;}
        }
        if(update) this.send();
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(()=>this.send())
    );
  }

  async resolveWebviewView(view:vscode.WebviewView) {
    this.view=view;
    this.webReady=false;
    const web=view.webview;
    const media=vscode.Uri.joinPath(this.context.extensionUri,'media');
    web.options={enableScripts:true,localResourceRoots:[media]};
    const uri=(file:string)=>web.asWebviewUri(vscode.Uri.joinPath(media,file)).toString();
    const html=await fs.readFile(path.join(media.fsPath,'sidebar.html'),'utf8');
    const nonce=randomUUID().replaceAll('-','');
    const receive=web.onDidReceiveMessage((m:unknown)=>{
      if(m && typeof m==='object' && !Array.isArray(m)) void this.enqueue(m as Message);
    });
    const visible=view.onDidChangeVisibility(()=>{if(view.visible) this.send();});
    view.onDidDispose(()=>{
      receive.dispose();visible.dispose();
      if(view===this.view) {this.view=undefined;this.webReady=false;this.loading?.abort();this.preview=undefined;}
    });
    web.html=html.replaceAll('__CSP__',web.cspSource).replaceAll('__NONCE__',nonce)
      .replace('__CSS__',uri('sidebar.css')).replace('__JS__',uri('sidebar.js'));
  }

  private post(message:object){void this.view?.webview.postMessage(message);}
  private send(focus?:string) {
    if(!this.loaded || !this.view) return;
    const {library:l,document:doc,task}=this;
    const p=l.current,c=l.selected;
    let blocked='';
    try {this.requireLocal();} catch(e) {blocked=describe(e);}
    const rows=p?.cases.map(item=>{
      const result=l.results.get(item.id);
      const v=verdict(result,item,doc?.fileName,p.comparison);
      return {id:item.id,name:item.name,status:task?.active===item.id?(task.debug?'debugging':'running'):v.status,
        ms:result?.output.elapsed,difference:item===c?v.difference:undefined};
    })??[];
    this.post({type:'state',focus,problems:l.list,problem:p&&{id:p.id,title:p.title,comparison:p.comparison},
      rows,selected:c,output:c && !(task?.debug && task.active===c.id)?l.results.get(c.id)?.output:undefined,
      target:doc?{path:doc.fileName,name:path.basename(doc.fileName),lang:languages[doc.languageId as Language].label}:undefined,
      blocked,running:task?.text,notice:this.notice,diagnostics:this.diagnostics,hasSource:!!this.diagnosticFile,
      saveError:l.error,damaged:l.damaged,dirty:l.dirty,canUndo:l.canUndo});
  }

  private remember() {
    return this.context.workspaceState.update(storageKey,structuredClone(this.library.selection));
  }
  private later() {
    clearTimeout(this.saveTimer);
    this.saveTimer=setTimeout(()=>void this.enqueue({action:'save'}),220);
  }
  private async flush() {
    clearTimeout(this.saveTimer);
    await this.library.save();
  }
  private enqueue(m:Message) {
    this.queue=this.queue.then(async()=>{
      if(!this.loaded) {await this.library.load();this.loaded=true;}
      await this.receive(m);
    }).catch(e=>{
      if(!this.loaded) this.post({type:'error',message:describe(e)});
      this.notice=describe(e);
      this.send();
    });
    return this.queue;
  }
  private async stop() {
    const running=this.task;
    if(!running) return;
    running.controller.abort();
    await running.done;
    if(running.error) throw Error(running.error);
  }
  private async allowSwitch() {
    if(this.task) {
      const ok=await vscode.window.showWarningMessage('실행 중인 문제를 전환할까요?',
        {modal:true},{title:'중지하고 전환'},{title:'계속 실행',isCloseAffordance:true});
      if(ok?.title!=='중지하고 전환') return false;
      await this.stop();
    }
    await this.flush();
    return true;
  }

  private async prepareImport(m:Message) {
    this.loading?.abort();
    this.preview=undefined;
    const request=this.loading=new AbortController();
    const problem=this.library.current?.id;
    try {
      const value=typeof m.value==='string'?m.value:'';
      let samples:Samples;
      if(m.source==='boj') samples=await fetchProblem(value,request.signal);
      else if(m.source==='paste') samples=parsePasted(value);
      else {
        const other=this.library.problems.get(value);
        if(!other || other.id===problem || !other.cases.length) throw Error('예제가 있는 다른 문제를 선택하세요.');
        samples={title:other.title,cases:structuredClone(other.cases)};
      }
      if(request.signal.aborted) return;
      const token=randomUUID();
      this.preview={token,problem,samples};
      const excerpt=(s:string)=>s.length>200?s.slice(0,200)+'…':s.replace(/\r?\n$/,'');
      this.post({type:'preview',request:m.request,token,title:samples.title,items:samples.cases.map(item=>({
        id:item.id,name:item.name,input:excerpt(item.stdin),output:excerpt(item.expected),compare:item.compare
      }))});
    } catch(e) {
      if(!request.signal.aborted) this.post({type:'importError',request:m.request,text:describe(e)+(m.source==='boj'?' 예제 영역을 복사해 붙여넣어도 됩니다.':'')});
    }
  }

  private async applyImport(m:Message) {
    const l=this.library,preview=this.preview;
    const mode=m.mode;
    if(this.task) throw Error('실행을 중지한 뒤 예제를 가져오세요.');
    if(!preview || preview.token!==m.token || preview.problem!==l.current?.id ||
      (mode!=='append' && mode!=='replace' && mode!=='new')) throw Error('미리보기를 다시 열어 주세요.');
    const ids=new Set(Array.isArray(m.ids)?m.ids.filter(validId):[]);
    await this.flush();
    const items=preview.samples.cases.filter(c=>ids.has(c.id));
    l.importCases(items,mode,typeof m.title==='string'?m.title:'');
    this.preview=undefined;
    this.interaction++;
    this.diagnostics='';
    this.notice=items.length+'개 예제를 가져왔습니다.';
    this.post({type:'imported'});
    await this.flush();
    await this.remember();
    this.send('editor');
  }

  private async receive(m:Message) {
    const l=this.library, p=l.current, c=l.selected;
    let focus:string|undefined;
    switch(m.action){
      case 'ready':
        this.webReady=true;this.send();
        if(this.pending) {this.post({type:this.pending});this.pending=undefined;}
        return;
      case 'save': await this.flush();this.notice='';break;
      case 'reload':
        if(m.discard===true && l.error) await l.load(true);
        else await l.load();
        this.notice='';this.diagnostics='';break;
      case 'copyProblem': await l.copy();this.notice='';break;
      case 'new':
      case 'import':
      case 'manage':
        if(this.webReady) this.post({type:m.action});else this.pending=m.action;
        return;
      case 'preview':void this.prepareImport(m);return;
      case 'cancelImport':this.loading?.abort();this.preview=undefined;return;
      case 'importCases':
        try {await this.applyImport(m);}
        catch(e) {this.post({type:'importError',request:m.request,text:describe(e)});this.send();}
        return;
      case 'create':
      case 'switch':
        if(!await this.allowSwitch()) break;
        if(m.action==='create') {
          l.create(String(m.title??''));
          await this.flush();
          focus='stdin';
        } else if(validId(m.id) && l.problems.has(m.id)) {
          l.selection.current=m.id;
          focus='editor';
        }
        this.diagnostics='';this.notice='';
        break;
      case 'select':
        if(!p || m.problem!==p.id || !p.cases.some(e=>e.id===m.id)) return;
        this.interaction++;
        l.selection.selected[p.id]=String(m.id);
        break;
      case 'open': {
        const files=await vscode.window.showOpenDialog({canSelectMany:false,filters:{'풀이 파일':['c','cpp','cxx','cc','cs','py','java']}});
        if(files?.[0]) await vscode.window.showTextDocument(files[0]);
        return;
      }
      case 'diagnostic': {
        if(this.diagnosticFile && this.diagnostics) {
          const location=/(?:\.(?:cpp|cc|cxx|c|java):|\.cs\(|, line )(\d+)(?:[,:](\d+))?/i.exec(this.diagnostics);
          const pos=new vscode.Position(Math.max(0,Number(location?.[1]??1)-1),Math.max(0,Number(location?.[2]??1)-1));
          await vscode.window.showTextDocument(this.diagnosticFile,{selection:new vscode.Range(pos,pos)});
        }
        return;
      }
      case 'stop':await this.stop();break;
      case 'runSelected':
      case 'runAll':
      case 'debugSelected':
      case 'debugAll':
        if(!this.task) await this.start(m.action.endsWith('All'),m.action.startsWith('debug'));
        return;
      case 'requestDelete': {
        const ids=new Set(Array.isArray(m.ids)?m.ids.filter(validId):[]);
        if(l.dirty && p && (m.all===true || ids.has(p.id))) await this.flush();
        const entries=l.list.filter(e=>m.all===true || ids.has(e.id));
        if(!entries.length) return;
        this.deletion={entries,token:randomUUID()};
        this.post({type:'confirmDelete',...this.deletion,all:m.all===true,
          stopping:entries.some(e=>e.id===this.task?.problem)});
        return;
      }
      case 'delete': {
        const request=this.deletion;
        if(!request || m.token!==request.token) return;
        this.deletion=undefined;
        if(request.entries.some(e=>e.id===this.task?.problem)) await this.stop();
        const failures=await l.remove(request.entries);
        if(!l.current) this.diagnostics='';
        this.notice=(request.entries.length-failures.length)+'개 삭제 완료'+
          (failures.length?'\n삭제하지 못한 문제\n'+failures.join('\n'):'');
        this.post({type:'deleted'});
        break;
      }
      case 'copyOutput':
      case 'diff': {
        if(!c || m.id!==c.id || m.problem!==p?.id) return;
        const result=l.results.get(c.id);
        if(!result) return;
        if(m.action==='copyOutput') await vscode.env.clipboard.writeText(result.output.stdout);
        else {
          const id=randomUUID();
          const virtual=(name:string,text:string)=>{
            const uri=vscode.Uri.from({scheme:'openjudge-output',path:'/'+id+'/'+name+'.txt'});
            this.texts.set(uri.toString(),text);
            return uri;
          };
          await vscode.commands.executeCommand('vscode.diff',virtual('기대',result.input.expected),
            virtual('실제',result.output.stdout),c.name+' · 기대 ↔ 실제 (원문)',{preview:true,preserveFocus:true});
        }
        return;
      }
      default:
        if(this.task && ['add','duplicate','removeCase','removeCases','undoCases'].includes(String(m.action))) throw Error('실행을 먼저 중지하세요.');
        if(!l.change(m)) return;
        this.interaction++;
        if(m.action==='edit' || m.action==='comparison') {
          this.later();
          if(m.action==='comparison' || m.field==='compare') this.send();
          return;
        }
        if(m.action==='add' || m.action==='duplicate') focus='stdin';
        this.notice='';
        await this.flush();
    }
    await this.remember();
    this.send(focus);
  }

  private async start(all:boolean,debug:boolean) {
    this.requireLocal();
    await this.flush();
    const l=this.library,p=l.current,doc=this.document;
    if(!p || !l.selected) throw Error('문제를 열고 예제를 추가하세요.');
    if(!doc || doc.isClosed || !isLanguage(doc.languageId)) throw Error('지원하는 풀이 파일을 열어 주세요.');
    const language=doc.languageId,key=languages[language].bundle;
    const record=await this.store.receipt(key);
    if(!record?.enabled.includes(language) || !await this.store.ready(key,record) ||
      (debug && bundles[key].extensions.some(id=>!vscode.extensions.getExtension(id)))){
      await this.configure(language);
      this.notice='환경 구성을 마친 후 다시 실행하세요.';
      this.send();
      return;
    }
    if(doc.isDirty && !await doc.save()) throw Error('풀이 파일을 저장하지 못했습니다.');
    if(doc.isClosed || doc.isDirty) throw Error('저장된 풀이 파일을 다시 확인하세요.');
    const config=vscode.workspace.getConfiguration('openjudge');
    const read=(name:string,fallback:number,maximum:number)=>{
      const v=config.get<number>(name);
      return v && Number.isInteger(v) && v>0 && v<=maximum?v:fallback;
    };
    const limits={timeMs:read('timeLimitMs',3000,600000),bytes:read('outputLimitKiB',1024,16384)*1024,
      compileMs:read('compileLimitMs',30000,600000)};
    const examples=structuredClone(all?p.cases:[l.selected]);
    if(!debug) for(const item of examples) l.results.delete(item.id);
    const revision=doc.version, interaction=this.interaction;
    const job:Running={controller:new AbortController(),problem:p.id,text:debug?'디버그 빌드 중':'빌드 중',debug,done:Promise.resolve()};
    this.task=job;
    this.notice='';this.diagnostics='';
    this.send();
    const signal=job.controller.signal;
    job.done=runBatch(this.store,{language,file:doc.fileName,examples,limits,signal,
      debug:debug?(program,item,index)=>debugExample(program,(index+1)+'/'+examples.length+' '+item.name,doc.uri,job.controller):undefined
    },(i,example)=>{
      job.active=example.id;
      job.text=(debug?'디버깅 중 ':'실행 중 ')+(i+1)+'/'+examples.length;
      if(debug && this.interaction===interaction) l.selection.selected[p.id]=example.id;
      this.send();
    },result=>{
      if(!l.current?.cases.some(c=>c.id===result.input.id)) return;
      result.stale ||= doc.version!==revision || doc.isClosed;
      l.results.set(result.input.id,result);
      job.active=undefined;
      this.send();
    }).then(()=>{
      if(signal.aborted) {this.notice='실행을 중지했습니다.';return;}
      if(debug) {this.notice='디버깅 완료 · '+examples.length+'개 · 출력은 터미널에서 확인하세요.';void this.remember();return;}
      if(!all || this.interaction!==interaction || !l.current || doc!==this.document) return;
      const first=l.current.cases.find(c=>{
        const v=verdict(l.results.get(c.id),c,doc.fileName,l.current!.comparison);
        return !['idle','pass','output','stale'].includes(v.status);
      });
      if(first) {l.selection.selected[p.id]=first.id;void this.remember();}
    }).catch(e=>{
      if(signal.aborted && e instanceof Error && e.name==='AbortError') {
        this.notice='실행을 중지했습니다.';return;
      }
      this.notice=e instanceof CompileError?'컴파일 오류':'실행 환경 오류';
      this.diagnosticFile=e instanceof CompileError?doc.uri:undefined;
      this.diagnostics=describe(e);
      if(signal.aborted) job.error=describe(e);
    }).finally(()=>{this.task=undefined;this.send();});
  }

  async shutdown(){
    this.loading?.abort();
    clearTimeout(this.saveTimer);
    await this.queue;
    await this.stop();
    await this.flush();
    await this.remember();
  }
}
