import { spawn } from 'node:child_process';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { readFileSync, writeFileSync, createReadStream, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const base = fileURLToPath(new URL('./data/', import.meta.url));
const url = 'https://dl.fbaipublicfiles.com/fasttext/vectors-crawl/cc.ko.300.vec.gz';
const limit = 60000;
const source = process.argv[2];
const child = source ? null : spawn('curl.exe', ['-fL', '--silent', '--show-error', url], { stdio: ['ignore', 'pipe', 'inherit'] });
const raw = source ? createReadStream(source) : child.stdout;
const input = !source || source.endsWith('.gz') ? raw.pipe(createGunzip()) : raw;
const lines = createInterface({ input, crlfDelay: Infinity });
const words = [], seen = new Set(), vectors = Buffer.alloc(limit * 300 * 4);
let lineNumber = 0;
try {
  for await (const line of lines) {
    lineNumber++;
    if (lineNumber === 1) {
      if (!/^\d+ 300\s*$/.test(line)) throw Error('300차원 fastText 텍스트 파일이 필요합니다.');
      continue;
    }
    const sep = line.indexOf(' ');
    const word = line.slice(0, sep).normalize('NFC');
    if (!/^[가-힣]{1,20}$/.test(word) || seen.has(word)) continue;
    const values = line.slice(sep + 1).trim().split(/\s+/).map(Number);
    if (values.length !== 300 || !values.every(Number.isFinite)) continue;
    const norm = Math.hypot(...values);
    if (!norm) continue;
    const offset = words.length * 1200;
    for (let k = 0; k < 300; k++) vectors.writeFloatLE(values[k] / norm, offset + k * 4);
    words.push(word); seen.add(word);
    if (words.length % 10000 === 0) console.log(`${words.length.toLocaleString()}개 단어 준비됨`);
    if (words.length === limit) break;
  }
} finally {
  lines.close(); input.destroy(); if (child) child.kill(); else raw.destroy();
}
if (words.length !== limit) throw Error(`단어 추출 실패: ${words.length}/${limit}`);
const nouns = [...new Set(readFileSync(join(base, 'nouns.txt'), 'utf8').trim().split(/\s+/))].filter(word => seen.has(word));
if (nouns.length < 300) throw Error('후보 명사 사전이 충분하지 않습니다.');
const metadata = { source: url, license: 'CC BY-SA 3.0', dimension: 300, count: words.length, words, nouns, reference: nouns, format: 'normalized-float32-le', version: 1 };
writeFileSync(join(base, 'vectors.bin.tmp'), vectors);
writeFileSync(join(base, 'model.json.tmp'), JSON.stringify(metadata));
renameSync(join(base, 'vectors.bin.tmp'), join(base, 'vectors.bin'));
renameSync(join(base, 'model.json.tmp'), join(base, 'model.json'));
console.log(`완료: ${words.length}개 벡터, ${nouns.length}개 후보 및 비교 명사.`);
