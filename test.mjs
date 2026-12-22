import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createGame} from './engine.mjs';

const read = name => readFileSync(new URL(`./data/${name}`, import.meta.url));
const model = JSON.parse(gunzipSync(read('model.json.gz')));
const binary = gunzipSync(read('vectors.bin.gz'));
const vectorData = new Float32Array(binary.buffer, binary.byteOffset, binary.length/4);
const dictionary = JSON.parse(gunzipSync(read('lexicon.json.gz')));
const nounWords = JSON.parse(gunzipSync(read('noun-index.json.gz')));
let time = 1_000_000;
const create = previous => createGame({model, vectorData, dictionary, nounWords, curated:read('nouns.txt').toString().trim().split(/\s+/), now:()=>time, previous});
let game = create();
const run = (action, payload={}) => {game.action(action,payload);return game.view();};
const hint = word => run('hint',{word});
const choose = word => run('choose',{word});

let state = game.view();
assert.equal(state.phase,'choosing'); assert.equal(new Set(state.candidates).size,5);
assert.throws(()=>choose('ㄱㄱㄱ'));
state = choose('사과'); assert.equal(state.remainingHints,10); assert.equal(state.remainingMs,900000);
assert.throws(()=>hint('사과')); assert.throws(()=>hint('ㅁㅁㅁ'));
state = hint('바나나'); assert.equal(state.hints[0].score,92.8); assert.equal(state.phase,'playing');
assert.throws(()=>hint('바나나'));
state = hint('과일'); assert.equal(state.hints[1].score,97); assert.equal(state.phase,'guessing'); assert.equal(state.remainingMs,300000);
state = run('guess',{word:'배'}); assert.equal(state.guesses[0].correct,false); assert.equal(state.phase,'guessing');
state = run('guess-result',{correct:false}); assert.equal(state.stage,2); assert.equal(state.phase,'playing'); assert.equal(state.remainingHints,10);
assert.throws(()=>hint('과일')); assert.equal(hint('컴퓨터').remainingHints,9);
// Restarting a browser reconstructs existing hints, stage, and deadline.
let snapshot = game.snapshot(); game = create(snapshot); assert.deepEqual(game.snapshot(),snapshot);
time += 900001;
state = run('tick'); assert.equal(state.phase,'guessing'); assert.equal(state.hintOutcome,'timeout');
assert(state.hints.at(-1).automatic); assert(state.hints.at(-1).word !=='사과');
console.log('시간 종료 자동 힌트:',state.hints.at(-1));
time += 300001;
assert.equal(game.view().remainingMs,0); assert.equal(game.view().phase,'guessing');
state = run('guess-result',{correct:false}); assert.equal(state.stage,3);
for(const word of ['철도','수학','경찰','전쟁','의사','비행기','우주','판사','날씨','화산']) {
  state = hint(word); if(state.phase === 'guessing') break;
}
assert.equal(state.phase,'guessing'); assert.equal(state.hintOutcome,'limit'); assert.equal(state.submitted,10); assert(state.hints.at(-1).automatic);
console.log('10개 종료 자동 힌트:',state.hints.at(-1));
state=run('guess-result',{correct:false}); assert.equal(state.phase,'finished'); assert.equal(state.result,'hidden');
state=run('next'); assert.equal(state.phase,'choosing'); assert(!state.candidates.includes('사과')); assert.throws(()=>choose('사과'));
state=choose('우비'); state=hint('우산'); assert.equal(state.hints[0].score,97.3); assert.equal(state.phase,'guessing');
state=run('guess',{word:'우비'}); assert.equal(state.phase,'finished'); assert.equal(state.result,'correct'); assert(state.guesses.at(-1).correct);
state=run('next'); state=choose('수도'); state=hint('도시'); assert.equal(state.hints[0].score,95.4); assert.equal(state.phase,'guessing');
state=run('guess-result',{correct:true}); assert.equal(state.result,'correct');
console.log('PASS: 방송 규칙 10개 / 15분 / 95% / 자동 힌트 / 5분 유추 / 최대 3차, 원래 유사도와 상태 복구');
