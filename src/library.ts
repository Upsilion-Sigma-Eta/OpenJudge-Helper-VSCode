import { randomUUID } from 'node:crypto';
import { validComparison } from './compare';
import { createProblem, example, Problem, problemList, ProblemStore, validName } from './problems';
import { Result } from './judge';

export interface Selection { current?:string; selected:Record<string,string> }
export type Entry = ReturnType<typeof problemList>[number];
export class Library {
  problems=new Map<string,Problem>();
  results=new Map<string,Result>();
  damaged:string[]=[];
  dirty=false;
  error='';
  selection:Selection={selected:{}};
  constructor(readonly store:ProblemStore) {}
  get current(){return this.problems.get(this.selection.current??'');}
  get selected(){
    const p=this.current;
    return p?.cases.find(c=>c.id===this.selection.selected[p.id])??p?.cases[0];
  }
  get list(){return problemList(this.problems.values());}

  async load(discard=false) {
    if(this.dirty && !discard) await this.save();
    const {problems,damaged}=await this.store.list();
    const previous=this.problems;
    this.problems=new Map(problems.map(p=>[p.id,p]));
    for(const p of previous.values()) {
      if(this.problems.get(p.id)?.revision!==p.revision || discard) {
        for(const c of p.cases) this.results.delete(c.id);
      }
    }
    for(const id of Object.keys(this.selection.selected)) {
      if(!this.problems.has(id)) delete this.selection.selected[id];
    }
    if(!this.current) this.selection.current=undefined;
    this.damaged=damaged;
    this.dirty=false;
    this.error='';
  }

  async save() {
    const p=this.current;
    if(!p || !this.dirty) return;
    try {
      const next=await this.store.save(p);
      this.problems.set(p.id,next);
      this.dirty=false;
      this.error='';
    } catch(e) {
      this.error=e instanceof Error?e.message:String(e);
      throw e;
    }
  }
  create(title:string) {
    if(!validName(title)) throw Error('문제 이름을 입력하세요.');
    const p=createProblem(title);
    this.problems.set(p.id,p);
    this.selection.current=p.id;
    this.dirty=true;
  }
  async copy() {
    const p=this.current;
    if(!p || !this.dirty) return;
    const clone=await this.store.save({...p,id:randomUUID(),revision:0,title:p.title.slice(0,495)+' 사본',
      cases:p.cases.map(c=>({...c,id:randomUUID()}))});
    this.selection.current=clone.id;
    this.dirty=false;
    await this.load();
  }
  change(message:Record<string,unknown>) {
    const p=this.current;
    if(!p || message.problem!==p.id) return false;
    const c=p.cases.find(item=>item.id===message.id);
    const value=message.value;
    switch(message.action) {
      case 'title':
        if(!validName(value)) return false;
        p.title=value.trim();
        break;
      case 'comparison':
        if(!validComparison(value)) return false;
        p.comparison={mode:value.mode,absoluteTolerance:value.absoluteTolerance,relativeTolerance:value.relativeTolerance};
        break;
      case 'add':
      case 'duplicate': {
        if(message.action==='duplicate' && !c) return false;
        const added=c && message.action==='duplicate'
          ? {...c,id:randomUUID(),name:c.name.slice(0,495)+' 복제'} : example(p.cases.length+1);
        p.cases.push(added);
        this.selection.selected[p.id]=added.id;
        break;
      }
      case 'rename':
        if(!c || !validName(value)) return false;
        c.name=value.trim();
        break;
      case 'removeCase': {
        if(!c) return false;
        const index=p.cases.indexOf(c);
        const active=this.selected===c;
        p.cases.splice(index,1);
        this.results.delete(c.id);
        if(active) this.selection.selected[p.id]=(p.cases[index]??p.cases[index-1])?.id??'';
        break;
      }
      case 'edit':
        if(!c) return false;
        if((message.field==='expected' || message.field==='stdin') && typeof value==='string') c[message.field]=value;
        else if(message.field==='compare' && typeof value==='boolean') c.compare=value;
        else return false;
        break;
      default: return false;
    }
    this.dirty=true;
    return true;
  }

  async remove(targets:Entry[]) {
    const failures:string[]=[];
    for(const target of targets) {
      const p=this.problems.get(target.id);
      try {
        if(!p || p.revision!==target.revision || (this.dirty && p===this.current)) throw Error('변경된 문제입니다.');
        await this.store.remove(target);
        this.problems.delete(target.id);
        for(const c of p.cases) this.results.delete(c.id);
        delete this.selection.selected[target.id];
        if(this.selection.current===target.id) this.selection.current=undefined;
      } catch(e) { failures.push(target.label+' · '+(e instanceof Error?e.message:String(e))); }
    }
    return failures;
  }
}
