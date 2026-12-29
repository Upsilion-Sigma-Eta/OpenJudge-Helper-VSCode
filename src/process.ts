import { spawn, execFile } from 'node:child_process';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { childEnvironment } from './tools';

export interface Limits { timeMs:number; bytes:number }
export interface Command {file:string;args:string[];cwd:string;env:Record<string,string>}
export interface Output {
  status:'ok'|'runtime'|'timeout'|'overflow'|'stopped'|'environment';
  stdout:string;
  stderr:string;
  code:number|null;
  elapsed:number;
}

export function capture(program:Command, input:string, limits:Limits, signal:AbortSignal):Promise<Output> {
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const start=performance.now();
    const child=spawn(program.file,program.args,{
      cwd:program.cwd, shell:false, windowsHide:true, env:childEnvironment(program.env),
      detached:process.platform!=='win32',stdio:['pipe','pipe','pipe']
    });
    const stdout:Buffer[]=[],stderr:Buffer[]=[];
    let remaining=limits.bytes, status:Output['status']|undefined, message='', finished=false;
    let guard:NodeJS.Timeout|undefined;
    const done=(exitCode:number|null)=>{
      if(finished) return;
      finished=true;
      clearTimeout(timer);
      clearTimeout(guard);
      signal.removeEventListener('abort',abort);
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      if(child.pid && child.exitCode===null && !child.signalCode && status!=='environment'){
        reject(new Error('풀이 프로세스의 종료를 확인하지 못했습니다. 작업을 확인해 주세요.'));
        return;
      }
      resolve({status:status??(exitCode===0?'ok':'runtime'),code:exitCode,
        stdout:Buffer.concat(stdout).toString('utf8'), stderr:Buffer.concat(stderr).toString('utf8')+message,
        elapsed:Math.round(performance.now()-start)});
    };
    const stop=(reason:Output['status'])=>{
      if(status || finished) return;
      status=reason;
      guard=setTimeout(()=>done(child.exitCode),6000);
      const pid=child.pid;
      if(!pid) return;
      const fallback=()=>{
        if(!finished && child.exitCode===null && !child.signalCode) child.kill('SIGKILL');
      };
      if(process.platform==='win32' && child.exitCode===null) {
        const taskkill=path.join(process.env.SystemRoot??'C:\\Windows','System32','taskkill.exe');
        execFile(taskkill,['/pid',String(pid),'/t','/f'],{windowsHide:true,timeout:3000},fallback);
      } else if(process.platform!=='win32') {
        try {process.kill(-pid,'SIGKILL');} catch {fallback();}
      }
    };
    const abort=()=>stop('stopped');
    const timer=setTimeout(()=>stop('timeout'),limits.timeMs);
    signal.addEventListener('abort',abort,{once:true});
    const collect=(target:Buffer[])=>(chunk:Buffer)=>{
      if(status) return;
      target.push(chunk.subarray(0,remaining));
      remaining-=chunk.length;
      if(remaining<0) stop('overflow');
    };
    child.stdout.on('data',collect(stdout));
    child.stderr.on('data',collect(stderr));
    child.once('error',err=>{message=err.message;status??='environment';});
    child.once('close',done);
    child.stdin.on('error',(e:NodeJS.ErrnoException)=>{
      if(e.code!=='EPIPE' && e.code!=='EOF' && e.code!=='ECONNRESET') {
        message=e.message;
        stop('runtime');
      }
    });
    child.stdin.end(input,'utf8');
  });
}
