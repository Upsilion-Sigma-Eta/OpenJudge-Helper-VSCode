import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { bundles, Bundle } from './catalog';

const exec = promisify(execFile);

export function toolchain(key: Bundle, folder: string) {
  const bin = path.join(folder, bundles[key].bin);
  const exe = (name: string) => path.join(bin, name + '.exe');
  const env: Record<string, string> = {
    PATH: bin + path.delimiter + (process.env.PATH ?? '')
  };
  if (key === 'jdk') env.JAVA_HOME = path.dirname(bin);
  if (key === 'python') {
    env.PYTHONNOUSERSITE = '1';
    env.PYTHONDONTWRITEBYTECODE = '1';
    env.PYTHONUTF8 = '1';
    env.PYTHONHOME = bin;
    env.PYTHONPATH = '';
  }
  if (key === 'dotnet') {
    Object.assign(env, {
      DOTNET_ROOT: bin,
      DOTNET_ROOT_X64: bin,
      DOTNET_HOST_PATH: exe('dotnet'),
      DOTNET_CLI_HOME: path.join(folder, 'home'),
      DOTNET_CLI_TELEMETRY_OPTOUT: '1',
      DOTNET_NOLOGO: '1',
      DOTNET_GENERATE_ASPNET_CERTIFICATE: 'false',
      DOTNET_ADD_GLOBAL_TOOLS_TO_PATH: 'false',
      DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE: 'true',
      NUGET_PACKAGES: path.join(folder, 'packages'),
      NUGET_HTTP_CACHE_PATH: path.join(folder, 'http-cache')
    });
  }
  return { bin, exe, env };
}

export function childEnvironment(overrides: Record<string,string>) {
  // On Windows PATH and Path are aliases. Pass a single copy to the child.
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (Object.hasOwn(overrides, name.toUpperCase())) delete env[name];
  }
  return { ...env, ...overrides };
}

export async function execute(file: string, args: string[], cwd: string,
  overrides: Record<string, string>, signal?: AbortSignal, timeout = 60_000) {
  try {
    return await exec(file, args, {
      cwd, windowsHide: true, shell: false, env: childEnvironment(overrides),
      signal, timeout, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8'
    });
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    const e = error as Error & { stderr?: string; stdout?: string };
    throw new Error([e.stderr, e.stdout].filter(Boolean).join('\n').trim() || e.message);
  }
}

export async function checkTools(key: Bundle, folder: string, signal?: AbortSignal) {
  const { exe, env } = toolchain(key, folder);
  for (const tool of bundles[key].executables) {
    const args = tool === 'gdb' ? ['-nx', '--version'] :
      tool === 'python' ? ['-I', '--version'] : ['--version'];
    const result = await execute(exe(tool), args, folder, env, signal, 20_000);
    if (!result.stdout.trim() && !result.stderr.trim()) {
      throw new Error(tool + ' 버전을 확인할 수 없습니다.');
    }
  }
}
