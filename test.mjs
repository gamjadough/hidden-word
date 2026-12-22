import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, copyFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('./', import.meta.url));
const data = mkdtempSync(join(tmpdir(), 'hidden-word-test-'));
for (const name of ['model.json', 'vectors.bin', 'lexicon.json', 'nouns.txt']) copyFileSync(join(root, 'data', name), join(data, name));
const H = 'http://127.0.0.1:14317';
let child, auth;
async function start() {
  child = spawn(process.execPath, [join(root, 'server.mjs')], { env: { ...process.env, HIDDEN_DATA: data, HIDDEN_HOST_PORT: '14317' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', code => reject(Error(`서버 종료 ${code}`))); });
  auth = { Authorization: `Bearer ${readFileSync(join(data, 'host-key.txt'), 'utf8')}` };
  for (let retry = 0; retry < 20; retry++) { try { await state(); return; } catch { await delay(100); } }
  throw Error('서버 연결 실패');
}
async function stop() { if (child && child.exitCode === null) { const exit = new Promise(resolve => child.once('exit', resolve)); child.kill(); await exit; } }
async function state() { const r = await fetch(`${H}/api/state`, { headers: auth }); assert.equal(r.status, 200); return r.json(); }
async function action(name, payload = {}, expected = 200) { const response = await fetch(`${H}/api/action`, { method: 'POST', headers: { ...auth, Origin: H, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: name, ...payload }) }); const value = await response.json(); assert.equal(response.status, expected, value.error); return value; }
try {
  await start();
  let s = await state(); assert.equal(s.phase, 'choosing'); assert.equal(new Set(s.candidates).size, 5);
  assert(s.model.lexicon.words > 300000); assert(s.model.lexicon.relationCounts['반대말'] > 10000);
  const old = s.candidates; s = await action('draw'); assert(s.candidates.every(w => !old.includes(w)));
  assert(!Object.hasOwn(s, 'names') && !Object.hasOwn(s, 'publicUrl') && !Object.hasOwn(s, 'timer'));
  await action('choose', { word: 'ㄱㄱㄱ' }, 400);
  s = await action('choose', { word: '사과' }); assert.equal(s.remainingHints, 3);
  await action('hint', { word: 'ㅁㅁㅁ' }, 400); assert.equal((await state()).remainingHints, 3);
  s = await action('hint', { word: '바나나' }); const score = s.hints[0].score; assert(score >= 80 && score < 95); assert.equal(s.phase, 'playing'); assert.equal(s.hints.length, 1);
  s = await action('hint', { word: '컴퓨터' }); assert(s.hints[1].score < 15);
  s = await action('hint', { word: '과일' }); assert(s.hints[2].score >= 95 && s.hints[2].score < 100); assert.equal(s.phase, 'finished'); assert(!s.bonus);
  await action('hint', { word: '배' }, 400);
  s = await action('next'); assert(!s.candidates.includes('사과')); await action('choose', { word: '사과' }, 400);
  s = await action('choose', { word: '바나나' }); s = await action('hint', { word: '사과' }); assert.equal(s.hints[0].score, score);
  await action('next'); await action('choose', { word: '사과' }, 400); await action('choose', { word: '포도' });
  for (const word of ['철도', '컴퓨터', '수학']) { s = await action('hint', { word }); assert(s.hints.at(-1).score < 95); }
  assert.equal(s.phase, 'playing'); assert.equal(s.remainingHints, 1); assert.equal(s.limit, 4); assert(s.bonus);
  await stop(); await start(); s = await state(); assert(s.bonus); assert.equal(s.remainingHints, 1); assert.equal(s.answer, '포도');
  s = await action('hint', { word: '경찰' }); assert.equal(s.phase, 'finished'); assert.equal(s.hints.length, 4); assert.equal(s.remainingHints, 0); await action('hint', { word: '과일' }, 400);
  await action('next'); await action('choose', { word: '커피' }); s = await action('hint', { word: '커피' }); assert.equal(s.hints[0].score, 100); assert.equal(s.phase, 'finished');
  s = await action('new-game'); assert.equal(s.usedCount, 0); await action('choose', { word: '사과' }); s = await action('hint', { word: '바나나' }); assert.equal(s.hints[0].score, score);
  await action('next'); await action('choose', { word: '나무' });
  for (const [word, min, max] of [['물', 75, 85], ['버섯', 75, 85], ['바람', 72, 90], ['소나무', 95, 99.9]]) {
    s = await action('hint', { word }); assert(s.hints.at(-1).score >= min && s.hints.at(-1).score <= max);
  }
  assert.equal(s.phase, 'finished'); console.log('나무 보정 예시:', s.hints.map(h => `${h.word} ${h.score}%`).join(', '));
  for (const [answer, hint, minimum] of [['도로','길',97],['수도','도시',95],['손님','고객',95],['낮','밤',95],['우비','우산',94]]) {
    await action('next'); await action('choose', { word: answer }); s = await action('hint', { word: hint });
    assert(s.hints[0].score >= minimum, `${answer}/${hint}: ${s.hints[0].score}`);
    console.log(`${answer}/${hint} ${s.hints[0].score}%`);
  }
  assert.equal((await fetch(`${H}/api/state`)).status, 404);
  console.log(`PASS: 단어 선정, 재추첨 및 중복 방지, 사전 미등록, 3회 이후 추가 기회, 95% 즉시 종료, 최대 4회, 서버 재시작 복구, 동일·대칭 점수 ${score}%, 정답 일치 100%`);
} finally { await stop(); rmSync(data, { recursive: true, force: true }); }
