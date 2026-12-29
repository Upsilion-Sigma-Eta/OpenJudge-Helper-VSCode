import * as fs from 'node:fs/promises';
import * as path from 'node:path';

// 보조 파일은 실행별 빌드 폴더에서만 사용한다. 원본 소스의 행 번호는 그대로 둔다.
export async function nativeInput(work:string,c:boolean) {
  const file=path.join(work,c?'oj_input.c':'oj_input.cpp');
  await fs.writeFile(file,[
    '#include <stdio.h>',
    '#include <stdlib.h>',
    '#include <wchar.h>',
    'static void __attribute__((constructor)) oj_input(void) {',
    '  const wchar_t *name = _wgetenv(L"OPENJUDGE_STDIN");',
    '  if (!name || !_wfreopen(name, L"rb", stdin)) { perror("OpenJudge stdin"); exit(1); }',
    '}'
  ].join('\n'));
  return file;
}

export async function pythonInput(work:string) {
  const file=path.join(work,'oj_input.py');
  await fs.writeFile(file,[
    'import os, sys, runpy',
    'with open(os.environ["OPENJUDGE_STDIN"], "rb") as stream:',
    '    os.dup2(stream.fileno(), 0)',
    'sys.stdin = sys.__stdin__ = open(0, "r", encoding="utf-8", closefd=False)',
    'sys.argv.pop(0)',
    'sys.path[0] = os.path.dirname(sys.argv[0])',
    'runpy.run_path(sys.argv[0], run_name="__main__")'
  ].join('\n'));
  return file;
}

export async function csharpInput(work:string) {
  await fs.writeFile(path.join(work,'OpenJudgeInput.g.cs'),[
    'using System.Runtime.CompilerServices;',
    'using System.Runtime.InteropServices;',
    'file static class OpenJudgeInput {',
    '  [DllImport("kernel32.dll", SetLastError=true)]',
    '  private static extern bool SetStdHandle(int id, System.IntPtr handle);',
    '  private static System.IO.FileStream input;',
    '  [ModuleInitializer]',
    '  internal static void Init() {',
    '    input=System.IO.File.OpenRead(System.Environment.GetEnvironmentVariable("OPENJUDGE_STDIN"));',
    '    if (!SetStdHandle(-10,input.SafeFileHandle.DangerousGetHandle())) throw new System.IO.IOException("OpenJudge stdin");',
    '    System.Console.SetIn(new System.IO.StreamReader(input,System.Text.Encoding.UTF8));',
    '  }',
    '}'
  ].join('\n'));
}

export async function javaInput(work:string,name:string,prefix?:string) {
  const entry=name==='OpenJudgeInput'?'OpenJudgeInput2':'OpenJudgeInput';
  const file=path.join(work,entry+'.java');
  await fs.writeFile(file,[
    prefix?'package '+prefix+';':'',
    'public class '+entry+' {',
    '  public static void main(String[] args) throws Throwable {',
    '    System.setIn(new java.io.FileInputStream(System.getenv("OPENJUDGE_STDIN")));',
    '    '+name+'.main(args);',
    '  }',
    '}'
  ].join('\n'));
  return {file,mainClass:prefix?prefix+'.'+entry:entry};
}
