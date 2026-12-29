import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { Language, languages } from './catalog';
import { execute, toolchain } from './tools';
import { capture } from './process';
import { nativeInput, pythonInput, javaInput, csharpInput } from './debugInput';

export class CompileError extends Error {}

export interface Program {
  file: string;
  args: string[];
  cwd: string;
  env: Record<string,string>;
  debug: Record<string, unknown> & {type: string};
}

export async function build(lang: Language, source: string, work: string,
  folder: string, signal?: AbortSignal, compileMs?: number, debugInput?:string): Promise<Program> {
  const { exe, env } = toolchain(languages[lang].bundle, folder);
  const release=compileMs && !debugInput;
  if(debugInput) env.OPENJUDGE_STDIN=debugInput;
  const cwd = path.dirname(source);
  const compile = async (tool: string, args: string[]) => {
    if(!compileMs || !signal) return execute(exe(tool), args, work, env, signal);
    const output=await capture({file:exe(tool),args,cwd:work,env},'',{timeMs:compileMs,bytes:2*1024*1024},signal);
    signal.throwIfAborted();
    if(output.status==='environment') throw Error(output.stderr);
    if(output.status!=='ok') {
      const reason=output.status==='timeout'?'컴파일 시간 초과':output.status==='overflow'?'컴파일 진단 출력 초과':'';
      throw new CompileError([reason,output.stderr,output.stdout].filter(Boolean).join('\n').trim()
        || '컴파일 종료 코드 '+output.code);
    }
  };
  const terminal = { console: 'integratedTerminal', env };
  switch (lang) {
    case 'c':
    case 'cpp': {
      const file = path.join(work, 'solution.exe');
      const c = lang === 'c';
      const flags = [c ? '-std=c17' : '-std=c++17', ...(release?['-O2']:['-g','-O0'])];
      if (/\s/.test(folder)) {
        // WinLibs 16.2 splits the path returned by if-exists(default-manifest.o%s).
        // Both end files are present in this pinned distribution.
        await fs.writeFile(path.join(work, 'portable.specs'), '*endfile:\ndefault-manifest.o%s crtend.o%s\n\n');
        flags.push('-specs=portable.specs');
      }
      const input=debugInput?[await nativeInput(work,c)]:[];
      await compile(c ? 'gcc' : 'g++', [...flags, ...input, source, '-o', file]);
      return { file, args:[], env, cwd, debug: {
        type:'cppdbg', program:file, MIMode:'gdb', miDebuggerPath:exe('gdb'),
        externalConsole:false, environment:Object.entries(env).map(([name,value]) => ({name,value}))
      }};
    }
    case 'python': {
      const file = exe('python');
      // Keep bytecode out of the solution's directory.
      await compile('python', ['-I','-B','-c',
        'import sys, tokenize; p=sys.argv[1]; compile(tokenize.open(p).read(), p, "exec")', source]);
      return { file, args:['-B','-X','utf8',source], cwd, env, debug: {
        ...terminal, type:'debugpy', program:debugInput?await pythonInput(work):source,
        args:debugInput?[source]:[], python:file, pythonArgs:['-B','-X','utf8'],
        debugAdapterPython:file, debugLauncherPython:file
      }};
    }
    case 'csharp': {
      const file = exe('dotnet');
      const dll = path.join(work, 'bin', 'Solution.dll');
      if(debugInput) await csharpInput(work);
      await fs.copyFile(source, path.join(work, path.basename(source)));
      await fs.writeFile(path.join(work, 'Solution.csproj'),
        '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup>' +
        '<OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework>' +
        '<ImplicitUsings>enable</ImplicitUsings><UseAppHost>false</UseAppHost>' +
        '<UseSharedCompilation>false</UseSharedCompilation><NuGetAudit>false</NuGetAudit>' +
        '</PropertyGroup></Project>');
      await fs.writeFile(path.join(work, 'NuGet.Config'),
        '<configuration><packageSources><clear /></packageSources></configuration>');
      await compile('dotnet', ['build', 'Solution.csproj', '--disable-build-servers',
        '--configfile','NuGet.Config','-c',release?'Release':'Debug','-o','bin','--nologo']);
      return { file, args:[dll], cwd, env, debug: {
        ...terminal, type:'coreclr', program:file, args:[dll], sourceFileMap:{[work]:cwd}
      }};
    }
    case 'java': {
      const text = (await fs.readFile(source, 'utf8')).replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '');
      const prefix = /^\s*package\s+([\w$.]+)\s*;/m.exec(text)?.[1];
      const name = /\bpublic\s+(?:(?:final|abstract|strictfp)\s+)*class\s+([\w$]+)/.exec(text)?.[1]
        ?? /\bclass\s+([\w$]+)/.exec(text)?.[1] ?? 'Main';
      const mainClass = prefix ? prefix + '.' + name : name;
      const copy = path.join(work, name + '.java');
      await fs.copyFile(source, copy);
      const input=debugInput?await javaInput(work,name,prefix):undefined;
      await compile('javac', ['-encoding','UTF-8','-g','-proc:none','-d',work,copy,...(input?[input.file]:[])]);
      const file = exe('java');
      return { file, args:['-cp',work,mainClass], cwd, env, debug: {
        ...terminal, type:'java', javaExec:file, mainClass:input?.mainClass??mainClass, classPaths:[work], sourcePaths:[cwd,work]
      }};
    }
  }
}
