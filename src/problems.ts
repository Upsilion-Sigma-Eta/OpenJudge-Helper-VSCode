import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import { Comparison, defaultComparison, validComparison } from './compare';

export interface Example { id:string; name:string; stdin:string; expected:string; compare:boolean }
export interface Problem {
  schemaVersion:1;
  revision:number;
  id:string;
  title:string;
  comparison:Comparison;
  cases:Example[];
}
export function example(index:number):Example {
  return {id:randomUUID(),name:'예제 '+index,stdin:'',expected:'',compare:true};
}
export function createProblem(title:string):Problem {
  return {schemaVersion:1,revision:0,id:randomUUID(),title:title.trim(),comparison:{...defaultComparison},cases:[example(1)]};
}
export const validId=(id:unknown):id is string=>typeof id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id);
export const validName=(v:unknown):v is string=>typeof v==='string' && !!v.trim() && v.length<=500;
function valid(p:any):p is Problem {
  return !!p && p.schemaVersion===1 && Number.isSafeInteger(p.revision) && p.revision>=1 &&
    validId(p.id) && validName(p.title) && validComparison(p.comparison) &&
    Array.isArray(p.cases) && p.cases.every((c:any)=>c && validId(c.id) && validName(c.name) &&
      typeof c.stdin==='string' && typeof c.expected==='string' && typeof c.compare==='boolean') &&
    new Set(p.cases.map((c:Example)=>c.id)).size===p.cases.length;
}
export class Conflict extends Error {
  constructor(){super('다른 창에서 문제를 변경하거나 삭제했습니다. 사본으로 저장하거나 다시 불러오세요.');}
}
const code=(e:unknown)=>(e as NodeJS.ErrnoException).code;
export class ProblemStore {
  readonly root:string;
  constructor(storage:string) { this.root=path.join(storage,'problems'); }
  private file(id:string) {
    if(!validId(id)) throw Error('문제 ID가 유효하지 않습니다.');
    return path.join(this.root,id+'.json');
  }
  private async ensure() {
    await fs.mkdir(this.root,{recursive:true});
    if((await fs.lstat(this.root)).isSymbolicLink()) throw Error('문제 폴더에 연결 지점을 사용할 수 없습니다.');
  }
  async read(id:string) {
    const file=this.file(id);
    try {
      if(!(await fs.lstat(file)).isFile()) throw Error('문제 파일의 형식을 확인하세요.');
      const p:unknown=JSON.parse(await fs.readFile(file,'utf8'));
      if(!valid(p) || p.id!==id) throw Error('문제 파일을 읽을 수 없습니다. '+id);
      return p;
    } catch(e) { if(code(e)!=='ENOENT') throw e; }
  }
  async list() {
    await this.ensure();
    const problems:Problem[]=[], damaged:string[]=[];
    for(const name of (await fs.readdir(this.root)).sort()) {
      if(!name.endsWith('.json')) continue;
      try {
        const problem=await this.read(name.slice(0,-5));
        if(problem) problems.push(problem);
      } catch {damaged.push(name);}
    }
    return {problems,damaged};
  }
  private async change(id:string,revision:number,action:(file:string)=>Promise<void>) {
    const file=this.file(id), lock=file+'.lock';
    await this.ensure();
    try {await fs.writeFile(lock,String(process.pid),{flag:'wx'});}
    catch(e) {
      if(code(e)!=='EEXIST') throw e;
      const pid=Number(await fs.readFile(lock,'utf8'));
      let stale=false;
      if(Number.isSafeInteger(pid) && pid>0) {
        try {process.kill(pid,0);} catch(err) {stale=code(err)==='ESRCH';}
      }
      if(!stale) throw Error('다른 창이 저장 중입니다. 잠시 후 다시 시도하세요.');
      await fs.unlink(lock);
      await fs.writeFile(lock,String(process.pid),{flag:'wx'});
    }
    try {
      const current=await this.read(id);
      if((current?.revision??0)!==revision) throw new Conflict();
      await action(file);
    } finally {await fs.unlink(lock);}
  }
  async save(problem:Problem) {
    const next={...problem,revision:problem.revision+1};
    if(!valid(next)) throw Error('문제 이름, 예제와 비교 설정을 확인하세요.');
    await this.change(problem.id,problem.revision,async file=>{
      const tmp=file+'.'+randomUUID()+'.tmp';
      try {
        await fs.writeFile(tmp,JSON.stringify(next),{flag:'wx'});
        await fs.rename(tmp,file);
      } finally {await fs.rm(tmp,{force:true});}
    });
    return next;
  }
  async remove(target:Pick<Problem,'id'|'revision'>) {
    if(!target.revision) throw new Conflict();
    await this.change(target.id,target.revision,file=>fs.unlink(file));
  }
}

export function problemList(problems:Iterable<Problem>) {
  const list=[...problems].sort((a,b)=>a.title.localeCompare(b.title,'ko',{numeric:true})||a.id.localeCompare(b.id));
  const titles=new Map<string,number>();
  for(const problem of list) titles.set(problem.title,(titles.get(problem.title)??0)+1);
  const indices=new Map<string,number>();
  return list.map(({id,title,revision,cases,comparison})=>{
    const n=(indices.get(title)??0)+1;
    indices.set(title,n);
    return {id,title,label:titles.get(title)!>1?title+' · #'+n:title,revision,count:cases.length,mode:comparison.mode};
  });
}
