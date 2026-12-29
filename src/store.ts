import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Bundle, bundles, isLanguage, Language, languages } from './catalog';
import { download, Report } from './download';
import { checkTools, execute, toolchain } from './tools';

export interface Receipt {
  owner: 'openjudge-helper';
  key: Bundle;
  digest: string;
  enabled: Language[];
  added: string[];
}

export interface DebugExtensions {
  present(id: string): boolean;
  install(id: string): Promise<void>;
  uninstall(id: string): Promise<void>;
}

const marker = '.openjudge.json';
const absent = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';
async function stat(target: string) {
  try { return await fs.lstat(target); }
  catch (e) { if (!absent(e)) throw e; }
}

export class PortableStore {
  readonly root: string;
  constructor(storage: string, readonly debug: DebugExtensions) {
    this.root = path.resolve(storage, 'portable-win-x64');
  }

  folder(key: Bundle) {
    if (!Object.hasOwn(bundles, key)) throw new Error('잘못된 도구 묶음입니다.');
    return path.join(this.root, key);
  }

  async receipt(key: Bundle): Promise<Receipt | undefined> {
    const dir = this.folder(key);
    const base = await stat(this.root);
    if (base?.isSymbolicLink()) throw new Error('환경 폴더에 연결 지점을 사용할 수 없습니다.');
    const info = await stat(dir);
    if (!info) return;
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('잘못된 환경 경로입니다.');
    const file = path.join(dir, marker);
    const valid = (await stat(file))?.isFile();
    const data = valid && JSON.parse(await fs.readFile(file, 'utf8'));
    const allowed: readonly string[] = bundles[key].extensions;
    if (data?.owner !== 'openjudge-helper' || data.key !== key ||
      !Array.isArray(data.enabled) || !data.enabled.every((l: unknown) => isLanguage(l) && languages[l].bundle === key) ||
      !Array.isArray(data.added) || !data.added.every((id: string) => allowed.includes(id))) {
      throw new Error('OpenJudge 설치 기록을 확인할 수 없어 기존 폴더를 보존했습니다. ' + dir);
    }
    return data as Receipt;
  }

  private async write(dir: string, receipt: Receipt) {
    const tmp = path.join(dir, marker + '.' + randomUUID());
    await fs.writeFile(tmp, JSON.stringify(receipt), {flag:'wx'});
    await fs.rename(tmp, path.join(dir, marker));
  }

  // Serialize changes across VS Code windows and hold the bundle while tools are running.
  async lock(key: Bundle) {
    this.folder(key);
    await fs.mkdir(this.root, {recursive:true});
    if ((await fs.lstat(this.root)).isSymbolicLink()) throw new Error('환경 경로를 확인하세요.');
    const lock = path.join(this.root, key + '.lock');
    try {
      await fs.writeFile(lock, String(process.pid), {flag:'wx'});
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const pid = Number(await fs.readFile(lock, 'utf8'));
      if (Number.isSafeInteger(pid) && pid > 0) {
        try { process.kill(pid, 0); } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ESRCH') {
            await fs.unlink(lock);
            return this.lockOnce(key);
          }
        }
      }
      throw new Error('다른 작업이 이 언어 환경을 사용 중입니다. 작업을 마친 후 다시 시도하세요.');
    }
    return this.releaseHandle(lock);
  }

  private async lockOnce(key: Bundle) {
    const lock = path.join(this.root, key + '.lock');
    await fs.writeFile(lock, String(process.pid), {flag:'wx'});
    return this.releaseHandle(lock);
  }

  private releaseHandle(lock: string) {
    let released = false;
    return async () => {
      if (!released) {
        released = true;
        await fs.unlink(lock);
      }
    };
  }

  async ready(key: Bundle, receipt?: Receipt) {
    if (receipt?.digest !== bundles[key].digest) return false;
    const { exe } = toolchain(key, this.folder(key));
    for (const name of bundles[key].executables) {
      if (!(await stat(exe(name)))?.isFile()) return false;
    }
    return true;
  }

  private async prepare(key: Bundle, next: Receipt, previous: Receipt | undefined,
    signal: AbortSignal, report: Report) {
    const stage = await fs.mkdtemp(path.join(this.root, '.install-'));
    const zip = path.join(stage, 'download.zip');
    const fresh = path.join(stage, 'files');
    const target = this.folder(key);
    const old = path.join(stage, 'old');
    let preserve = false;
    try {
      await download(key, zip, signal, report);
      signal.throwIfAborted();
      report('해시 확인 완료 · 압축 해제 중');
      await fs.mkdir(fresh);
      const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
      await execute(tar, ['-xf', zip, '-C', fresh], stage, {}, signal, 300_000);
      report('실행 파일과 버전 확인 중');
      await checkTools(key, fresh, signal);
      await this.write(fresh, next);
      signal.throwIfAborted();
      if (previous) await fs.rename(target, old);
      try {
        await fs.rename(fresh, target);
      } catch (error) {
        if (previous) {
          preserve = true;
          await fs.rename(old, target);
          preserve = false;
        }
        throw error;
      }
    } finally {
      if (!preserve) await this.removeChild(stage);
    }
  }

  private async removeChild(dir: string) {
    if (path.dirname(path.resolve(dir)) !== this.root || (await fs.lstat(dir)).isSymbolicLink()) {
      throw new Error('관리 폴더 밖의 경로를 제거할 수 없습니다.');
    }
    await fs.rm(dir, {recursive:true, force:true, maxRetries:4, retryDelay:300});
  }

  async install(lang: Language, signal: AbortSignal, report: Report, connectDebugger = true) {
    const key = languages[lang].bundle;
    const release = await this.lock(key);
    try {
      const previous = await this.receipt(key);
      const spec = bundles[key];
      const next: Receipt = {
        owner:'openjudge-helper', key, digest:spec.digest,
        enabled:[...new Set([...(previous?.enabled ?? []), lang])],
        added:previous?.added ?? []
      };
      const folder = this.folder(key);
      let healthy = await this.ready(key, previous);
      if (healthy) {
        try { await checkTools(key, folder, signal); }
        catch { healthy = false; }
      }
      signal.throwIfAborted();
      if (healthy) await this.write(folder, next);
      else await this.prepare(key, next, previous, signal, report);

      // Keep the working portable tools even if the Marketplace is unavailable.
      if (!connectDebugger) return;
      for (const id of spec.extensions) {
        signal.throwIfAborted();
        if (this.debug.present(id)) continue;
        report('VS Code 확장 연결 중 · ' + id);
        try { await this.debug.install(id); }
        catch (e) {
          throw new Error('Portable 도구 설치 완료. 디버거 연결 실패 · ' + id + ' · ' + String(e));
        }
        if (!this.debug.present(id)) continue;
        if (!next.added.includes(id)) next.added.push(id);
        await this.write(folder, next);
      }
    } finally {
      await release();
    }
  }

  async uninstall(lang: Language, removeExtensions: readonly string[], report: Report) {
    const key = languages[lang].bundle;
    const release = await this.lock(key);
    try {
      const record = await this.receipt(key);
      if (!record?.enabled.includes(lang)) return;
      const remaining = record.enabled.filter(id => id !== lang);
      const folder = this.folder(key);
      if (remaining.length) {
        await this.write(folder, {...record, enabled:remaining});
        return;
      }
      for (const id of [...record.added].reverse()) {
        if (!removeExtensions.includes(id) || !this.debug.present(id)) continue;
        report('VS Code 확장 제거 중 · ' + id);
        await this.debug.uninstall(id);
        record.added = record.added.filter(value => value !== id);
        await this.write(folder, record);
      }
      report('Portable 파일 제거 중');
      const trash = path.join(this.root, '.remove-' + randomUUID());
      await fs.rename(folder, trash);
      try { await this.removeChild(trash); }
      catch (error) {
        if (await stat(trash)) {
          await this.write(trash, record);
          await fs.rename(trash, folder);
        }
        throw error;
      }
    } finally {
      await release();
    }
  }
}
