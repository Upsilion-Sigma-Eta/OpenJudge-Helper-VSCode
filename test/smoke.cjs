const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { build } = require('../out/program');
const { languages } = require('../out/catalog');
const { toolchain } = require('../out/tools');
const { runBatch, verdict } = require('../out/judge');
const { createProblem, example } = require('../out/problems');

const samples = {
  c: ['main.c', '#include <stdio.h>\nint main(void){int a,b;scanf("%d%d",&a,&b);printf("%d",a+b);}', 'cppdbg'],
  cpp: ['main.cpp', '#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<a+b;}', 'cppdbg'],
  csharp: ['Program.cs', 'var p=Console.ReadLine().Split();Console.Write(int.Parse(p[0])+int.Parse(p[1]));','coreclr'],
  python: ['sum.py', 'print(sum(map(int,input().split())))','debugpy'],
  java: ['1000.java', 'import java.util.Scanner; public class Main { public static void main(String[] args){Scanner s=new Scanner(System.in); System.out.print(s.nextInt()+s.nextInt());} }', 'java']
};

async function run(program, input) {
  const {file,args,cwd,env}=program;
  const child=spawn(file,args,{cwd,windowsHide:true,timeout:20000,env:{...process.env,...env}});
  let output='',errors='';
  child.stdout.on('data',chunk=>output+=chunk);
  child.stderr.on('data',chunk=>errors+=chunk);
  child.stdin.end(input);
  await new Promise((resolve,reject)=>{
    child.on('error',reject);
    child.on('close',code=>code===0?resolve():reject(new Error(errors || '종료 코드 '+code)));
  });
  return output.trim();
}

async function smoke(store,root) {
  const solutions = await fs.mkdtemp(path.join(root,'문제 풀이-'));
  for (const [lang,[name,text,type]] of Object.entries(samples)) {
    const dir=store.folder(languages[lang].bundle);
    const source=path.join(solutions,name);
    await fs.writeFile(source,text);
    const work=await fs.mkdtemp(path.join(root,'build-'));
    const program=await build(lang,source,work,dir);
    assert.equal(program.debug.type,type);
    assert(program.file.startsWith(dir+path.sep) || program.file.startsWith(work+path.sep));
    assert.equal(await run(program,'2 7\n'),'9');
    assert.equal(await run(program,'-4 3\n'),'-1');
    const p=createProblem('두 수의 합');
    p.cases.push(example(2));
    Object.assign(p.cases[0],{stdin:'2 7\n',expected:'9'});
    Object.assign(p.cases[1],{stdin:'-4 3',expected:'-1'});
    const results=[];
    await runBatch(store,{
      file:source,language:lang,examples:p.cases,limits:{timeMs:3000,bytes:1048576,compileMs:30000},
      signal:new AbortController().signal
    },()=>{},r=>results.push(verdict(r,r.input,source,p.comparison).status));
    assert.deepEqual(results,['pass','pass']);
    if (lang==='cpp') {
      const gdb = toolchain('mingw',dir).exe('gdb');
      const output=await run({...program,file:gdb,args:['-nx','--batch','-ex','break main','-ex','run',program.file]},'');
      assert.match(output,/Breakpoint 1,/);
    }
    console.log(lang,'빌드 및 입출력 통과');
  }
  assert.deepEqual((await fs.readdir(solutions)).sort(),Object.values(samples).map(s=>s[0]).sort());
}
module.exports={smoke,samples};
