import { createReadStream, createWriteStream, existsSync, renameSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const data = fileURLToPath(new URL('./data/', import.meta.url));
for (const name of ['model.json', 'vectors.bin', 'lexicon.json']) {
  const target = join(data, name);
  if (existsSync(target)) continue;
  if (!existsSync(`${target}.gz`)) throw Error(`${name} 모델 파일이 없습니다.`);
  await pipeline(createReadStream(`${target}.gz`), createGunzip(), createWriteStream(`${target}.tmp`));
  renameSync(`${target}.tmp`, target);
  console.log(`${name} 준비 완료`);
}
