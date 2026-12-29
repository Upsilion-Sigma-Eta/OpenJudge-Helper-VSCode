import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { Language, languages } from './catalog';
import { compare, Comparison, Difference } from './compare';
import { capture, Limits, Output } from './process';
import { Example } from './problems';
import { build, CompileError, Program } from './program';
import { PortableStore } from './store';

export interface Batch {
  file:string;
  language:Language;
  examples:Example[];
  limits:Limits & {compileMs:number};
  signal:AbortSignal;
  debug?:(program:Program,input:Example,index:number)=>Promise<void>;
}
export interface Result {
  input:Example;
  output:Output;
  file:string;
  stale:boolean;
  cached?:{key:string;difference?:Difference};
}
export const fingerprint=(data:Buffer)=>createHash('sha256').update(data).digest('hex');

export function verdict(result:Result|undefined,example:Example,file:string|undefined,options:Comparison) {
  if(!result) return {status:'idle'};
  const {input,output}=result;
  if(result.stale || file!==result.file || example.stdin!==input.stdin || example.expected!==input.expected ||
     example.compare!==input.compare) return {status:'stale'};
  if(output.status!=='ok') return {status:output.status};
  if(!example.compare) return {status:'output'};
  const key=JSON.stringify(options);
  if(result.cached?.key!==key) result.cached={key,difference:compare(input.expected,output.stdout,options)};
  const difference=result.cached.difference;
  return {status:difference?'fail':'pass',difference};
}

export async function runBatch(store:PortableStore, batch:Batch,
  progress:(index:number,example:Example)=>void, complete:(result:Result)=>void) {
  const {language,file,signal,examples,limits}=batch;
  const key=languages[language].bundle;
  const release=await store.lock(key);
  let work:string|undefined;
  try {
    signal.throwIfAborted();
    const record=await store.receipt(key);
    if(!record?.enabled.includes(language) || !await store.ready(key,record)) throw Error('언어 환경을 먼저 구성하세요.');
    const original=fingerprint(await fs.readFile(file));
    const changed=async()=>fingerprint(await fs.readFile(file))!==original;
    work=await fs.mkdtemp(path.join(store.root,'.build-'));
    const stdin=batch.debug?path.join(work,'input.txt'):undefined;
    const program=await build(language,file,work,store.folder(key),signal,limits.compileMs,stdin).catch(error=>{
      if(error instanceof CompileError) {
        const dir=work!+path.sep;
        error.message=error.message.split(dir+path.basename(file)).join(file)
          .replace(/^([^:\r\n]+\.java)(?=:\d+:)/gm,()=>file);
      }
      throw error;
    });
    for(const [index,input] of examples.entries()) {
      signal.throwIfAborted();
      if(await changed()) throw Error('저장된 소스가 바뀌어 남은 실행을 중지했습니다.');
      progress(index,input);
      if(batch.debug && stdin) {
        await fs.writeFile(stdin,input.stdin,'utf8');
        signal.throwIfAborted();
        await batch.debug(program,input,index);
        continue;
      }
      const output=await capture(program,input.stdin,limits,signal);
      const stale=await changed();
      complete({file,input,output,stale});
      if(stale) throw Error('저장된 소스가 바뀌어 남은 실행을 중지했습니다.');
      if(output.status==='stopped' || output.status==='environment') break;
    }
  } finally {
    try {
      if(work && path.dirname(work)===store.root) await fs.rm(work,{recursive:true,force:true,maxRetries:5,retryDelay:300});
    } finally {await release();}
  }
}
