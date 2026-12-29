import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { bundles, Bundle } from './catalog';

export type Report = (message: string) => void;
const limit = 600 * 1024 * 1024;

// Only catalog URLs are accepted. GitHub redirects release assets to its CDN.
export async function download(key: Bundle, file: string, signal: AbortSignal, report: Report) {
  const spec = bundles[key];
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(15 * 60_000)]);
  let url = new URL(spec.url);
  for (let i = 0; i < 5; ++i) {
    const response = await fetch(url, { redirect: 'manual', signal: timeout });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const target = new URL(response.headers.get('location') ?? '', url);
      if (target.origin !== url.origin && target.origin !== 'https://release-assets.githubusercontent.com') {
        throw new Error('허용되지 않은 다운로드 위치입니다.');
      }
      url = target;
      continue;
    }
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel();
      throw new Error(spec.name + ' 다운로드 실패 (HTTP ' + response.status + ')');
    }
    const total = Number(response.headers.get('content-length'));
    const data = Readable.fromWeb(response.body);
    const hash = createHash(spec.digest.length === 128 ? 'sha512' : 'sha256');
    let received = 0, last = 0;
    data.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > limit) return data.destroy(new Error('배포본 크기 제한을 초과했습니다.'));
      hash.update(chunk);
      if (Date.now() - last > 350) {
        last = Date.now();
        report(spec.name + ' 다운로드 ' + Math.floor(received / 1048576) + ' MiB' +
          (total ? ' / ' + Math.ceil(total / 1048576) + ' MiB' : ''));
      }
    });
    await pipeline(data, createWriteStream(file, { flags: 'wx' }), { signal: timeout });
    if (hash.digest('hex') !== spec.digest) throw new Error('배포본 해시가 일치하지 않아 설치를 중단했습니다.');
    return;
  }
  throw new Error('다운로드 리디렉션 횟수를 초과했습니다.');
}
