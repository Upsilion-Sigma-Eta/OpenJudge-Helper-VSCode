import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { bundles, ids, isLanguage, Language, languages } from './catalog';
import { PortableStore } from './store';
import { build, Program } from './program';
import { Report } from './download';
import { Sidebar } from './sidebar';

const windows = process.platform === 'win32' && process.arch === 'x64';
const title = (lang: Language) => languages[lang].label;
const spec = (lang: Language) => bundles[languages[lang].bundle];
const present = (id: string) => !!vscode.extensions.getExtension(id);
const missing = (lang: Language) => spec(lang).extensions.filter(id => !present(id));

class Environments implements vscode.TreeDataProvider<Language> {
  readonly change = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.change.event;
  constructor(private readonly store: PortableStore) {}
  getChildren() { return ids; }
  async getTreeItem(lang: Language) {
    const item = new vscode.TreeItem(title(lang));
    const key = languages[lang].bundle;
    item.command = { command:'openjudge.install', title:'언어 환경 설정', arguments:[lang] };
    item.tooltip = [spec(lang).name, ...spec(lang).extensions].join('\n');
    item.contextValue = 'available';
    item.iconPath = new vscode.ThemeIcon('cloud-download');
    if (!windows || vscode.env.remoteName) {
      item.description = '로컬 Windows x64 필요';
      return item;
    }
    try {
      const record = await this.store.receipt(key);
      if (!record?.enabled.includes(lang)) {
        item.description = record ? '공유 환경 연결' : '설치';
      } else {
        const installed = await this.store.ready(key, record);
        const complete = installed && !missing(lang).length;
        item.contextValue = 'managed';
        item.description = !installed ? '복구 필요' : complete ? '설치됨' : '디버거 연결 필요';
        item.iconPath = new vscode.ThemeIcon(complete ? 'check' : 'warning');
        item.tooltip += '\n' + this.store.folder(key);
      }
    } catch (error) {
      item.description = '설치 기록 확인 필요';
      item.tooltip = String(error);
      item.iconPath = new vscode.ThemeIcon('warning');
    }
    return item;
  }
}

function requireLocal() {
  if (!windows || vscode.env.remoteName) throw new Error('현재 로컬 Windows x64 환경을 지원합니다.');
  if (!vscode.workspace.isTrusted) throw new Error('신뢰하는 작업 폴더에서 사용할 수 있습니다.');
}

async function choose(value: unknown) {
  if (isLanguage(value)) return value;
  const pick = await vscode.window.showQuickPick(ids.map(lang =>
    ({label:title(lang), description:spec(lang).name, lang})), {title:'OpenJudge · 언어 환경 선택'});
  return pick?.lang;
}

async function progress<T>(caption: string, action: (signal: AbortSignal, report: Report) => Promise<T>, cancellable=true) {
  return vscode.window.withProgress({title:caption,location:vscode.ProgressLocation.Notification,cancellable},
    async (progress,token) => {
      const controller = new AbortController();
      const sub = token.onCancellationRequested(()=>controller.abort());
      try {
        return await action(controller.signal,message=>progress.report({message}));
      } finally { sub.dispose(); }
    });
}

async function setup(store: PortableStore, lang: Language, repair=false) {
  const key = languages[lang].bundle;
  const record = await store.receipt(key);
  const healthy = await store.ready(key, record);
  const required = missing(lang);
  if (!repair && record?.enabled.includes(lang) && healthy && !required.length) {
    const choice = await vscode.window.showQuickPick(['설치 위치 열기','검사 및 복구','환경 제거'],{
      title:'OpenJudge · ' + title(lang) + ' · ' + spec(lang).name
    });
    if (choice === '환경 제거') await remove(store,lang);
    if (choice === '검사 및 복구') return await setup(store,lang,true);
    if (choice === '설치 위치 열기') await vscode.env.openExternal(vscode.Uri.file(store.folder(key)));
    return;
  }
  const desc = spec(lang);
  const detail = [
    desc.name + (healthy ? ' · 기존 Portable 환경 확인' : ' · 설치 후 약 ' + desc.unpackedMiB + ' MiB'),
    '도구 위치  ' + store.folder(key),
    '배포처  ' + new URL(desc.url).hostname,
    required.length ? '현재 VS Code 프로필에 추가할 확장  ' + required.join(', ') + ' 및 필요한 의존성'
      : '현재 VS Code 프로필의 디버거를 재사용합니다.',
    '시스템의 도구와 환경 변수는 변경하지 않습니다.'
  ].join('\n');
  const toolsOnly = '도구만 설치';
  const ok = await vscode.window.showInformationMessage('OpenJudge · ' + title(lang) + ' 환경을 구성할까요?',
    {modal:true,detail}, required.length ? '디버거와 함께 구성' : '구성 시작',
    ...(required.length ? [toolsOnly] : []));
  if (!ok) return;
  await progress('OpenJudge · ' + title(lang), (signal,report)=>store.install(lang,signal,report,ok!==toolsOnly));
  const pending = missing(lang);
  if (ok===toolsOnly) {
    void vscode.window.showInformationMessage('Portable 도구를 설치했습니다. 디버거는 언어를 다시 선택해 연결할 수 있습니다.');
  } else if (pending.length) {
    void vscode.window.showWarningMessage('도구 설치 완료. 디버거를 사용하려면 확장을 활성화하거나 창을 다시 로드하세요. ' + pending.join(', '));
  } else {
    void vscode.window.showInformationMessage('OpenJudge · ' + title(lang) + ' 환경을 구성했습니다.');
  }
}

async function remove(store: PortableStore, lang: Language) {
  const record = await store.receipt(languages[lang].bundle);
  if (!record?.enabled.includes(lang)) {
    void vscode.window.showInformationMessage('OpenJudge에서 설치한 ' + title(lang) + ' 환경이 없습니다.');
    return;
  }
  const other = record.enabled.filter(id=>id!==lang);
  const candidates = other.length ? [] : record.added.filter(present);
  const detail = [
    other.length ? other.map(title).join(', ') + '에서 사용하는 공용 도구와 디버거는 유지합니다.'
      : '제거할 전용 도구  ' + spec(lang).name,
    '풀이 파일, 문제, 시스템 도구는 유지합니다.',
    ...(candidates.length ? ['선택적으로 함께 제거할 VS Code 확장  ' + candidates.join(', '),
      '다른 프로젝트에서도 사용 중이면 환경만 제거하세요.'] : [])
  ].join('\n');
  const both = '표시된 확장도 제거';
  const response = await vscode.window.showWarningMessage('OpenJudge · ' + title(lang) + ' 환경을 제거할까요?',
    {modal:true,detail}, '환경만 제거', ...(candidates.length?[both]:[]));
  if (!response) return;
  await progress('OpenJudge · 환경 제거',(_,report)=>store.uninstall(lang,response===both?candidates:[],report),false);
  void vscode.window.showInformationMessage('OpenJudge · ' + title(lang) + ' 환경을 제거했습니다.');
}

async function launchTask(program: Program, name: string, folder?: vscode.WorkspaceFolder) {
  const task = new vscode.Task({type:'openjudge',id:randomUUID()},folder??vscode.TaskScope.Global,
    // Empty VS Code windows only allow the default terminal working directory.
    name,'OpenJudge',new vscode.ProcessExecution(program.file,program.args,{cwd:folder ? program.cwd : homedir(),env:program.env}));
  task.presentationOptions = {reveal:vscode.TaskRevealKind.Always,focus:true,panel:vscode.TaskPanelKind.Dedicated};
  let done!: () => void, failed!: (error:Error) => void;
  const ended = new Promise<void>((resolve,reject)=>{ done=resolve; failed=reject; });
  const timer = setTimeout(()=>failed(new Error('터미널 작업을 시작하지 못했습니다.')),30_000);
  const start = vscode.tasks.onDidStartTask(e=>{
    if (e.execution.task.definition.id===task.definition.id) clearTimeout(timer);
  });
  const sub = vscode.tasks.onDidEndTask(e=>{
    if (e.execution.task.definition.id===task.definition.id) done();
  });
  try {
    await Promise.all([vscode.tasks.executeTask(task),ended]);
  } finally { clearTimeout(timer); start.dispose(); sub.dispose(); }
}

async function launchDebugger(program: Program, name: string, folder?: vscode.WorkspaceFolder) {
  let done!: () => void;
  const ended = new Promise<void>(resolve=>{ done=resolve; });
  const sub = vscode.debug.onDidTerminateDebugSession(session=>{
    if (session.name===name) done();
  });
  try {
    const launched = await vscode.debug.startDebugging(folder,{
      ...program.debug,name,request:'launch',cwd:program.cwd
    });
    if (launched) await ended;
  } finally { sub.dispose(); }
}

async function currentFile(store: PortableStore, action: 'build'|'run'|'debug') {
  const doc = vscode.window.activeTextEditor?.document;
  if (!doc || doc.uri.scheme!=='file' || !isLanguage(doc.languageId)) {
    throw new Error('저장한 C, C++, C#, Python 또는 Java 풀이 파일을 열어 주세요.');
  }
  const lang = doc.languageId;
  const key = languages[lang].bundle;
  const receipt = await store.receipt(key);
  if (!receipt?.enabled.includes(lang) || !await store.ready(key,receipt) ||
      (action==='debug' && missing(lang).length)) {
    await setup(store,lang);
    return;
  }
  if (doc.isDirty && !await doc.save()) return;
  const release = await store.lock(key);
  let work: string|undefined;
  try {
    if (!(await store.receipt(key))?.enabled.includes(lang)) throw new Error('언어 환경을 다시 확인하세요.');
    const dir = await fs.mkdtemp(path.join(store.root,'.build-'));
    work=dir;
    const program = await progress('OpenJudge · ' + title(lang) + ' 빌드',
      signal=>build(lang,doc.fileName,dir,store.folder(key),signal));
    const name = 'OpenJudge · ' + path.basename(doc.fileName) + ' · ' + path.basename(dir).slice(-6);
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    if (action==='build') void vscode.window.showInformationMessage(title(lang) + ' 빌드 성공 · ' + path.basename(doc.fileName));
    else if (action==='run') await launchTask(program,name,folder);
    else await launchDebugger(program,name,folder);
  } finally {
    try {
      if (work && path.dirname(work)===store.root) await fs.rm(work,{force:true,recursive:true,maxRetries:5,retryDelay:300});
    } finally { await release(); }
  }
}

let sidebar:Sidebar|undefined;
export async function deactivate() {
  await sidebar?.shutdown();
}
export function activate(context: vscode.ExtensionContext) {
  const store = new PortableStore(context.globalStorageUri.fsPath, {
    present,
    async install(id) { await vscode.commands.executeCommand('workbench.extensions.installExtension',id); },
    async uninstall(id) { await vscode.commands.executeCommand('workbench.extensions.uninstallExtension',id); }
  });
  const tree = new Environments(store);
  const log = vscode.window.createOutputChannel('OpenJudge');
  const refresh = () => tree.change.fire();
  const open = () => vscode.commands.executeCommand('openjudge.problems.focus');
  const status = vscode.window.createStatusBarItem('openjudge.open',vscode.StatusBarAlignment.Right,10);
  status.name='OpenJudge';
  status.text='$(checklist) OpenJudge';
  status.tooltip='문제와 예제 사이드바 열기';
  status.command='openjudge.open';
  context.subscriptions.push(status,vscode.commands.registerCommand('openjudge.open',open));
  status.show();
  sidebar=new Sidebar(context,store,requireLocal,async lang=>{
    try { await setup(store,lang); } finally {refresh();}
  });
  context.subscriptions.push(log,tree.change,
    vscode.window.registerTreeDataProvider('openjudge.environments',tree),
    vscode.extensions.onDidChange(refresh),
    vscode.commands.registerCommand('openjudge.refresh',refresh));
  function command(id: string, work:(arg: unknown)=>Promise<void>) {
    context.subscriptions.push(vscode.commands.registerCommand('openjudge.'+id,async (arg:unknown)=>{
      try { requireLocal(); await work(arg); }
      catch (e) {
        if (e instanceof Error && e.name==='AbortError') {
          void vscode.window.showInformationMessage('OpenJudge 작업을 취소했습니다.');
          return;
        }
        const message = e instanceof Error ? e.message : String(e);
        log.appendLine(message);
        log.show(true);
        void vscode.window.showErrorMessage('OpenJudge · ' + message.slice(0,250));
      } finally { refresh(); }
    }));
  }
  command('install',async arg=>{const lang=await choose(arg); if(lang) await setup(store,lang);});
  command('uninstall',async arg=>{const lang=await choose(arg); if(lang) await remove(store,lang);});
  for (const action of ['build','run','debug'] as const) command(action,()=>currentFile(store,action));
  if(context.extensionMode===vscode.ExtensionMode.Production && !context.globalState.get('welcome.0.2')) {
    void context.globalState.update('welcome.0.2',true);
    void vscode.window.showInformationMessage('OpenJudge가 준비되었습니다. 새 문제를 만들고 예제를 붙여넣어 보세요.',
      '사이드바 열기').then(answer=>{if(answer) void open();});
  }
}
