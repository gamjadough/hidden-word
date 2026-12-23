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
const englishTerms = JSON.parse(gunzipSync(read('english-terms.json.gz')));
const englishData = new Int8Array(gunzipSync(read('numberbatch-context.bin.gz')));
const senseContext = JSON.parse(gunzipSync(read('sense-context.json.gz')));
const usageData = JSON.parse(gunzipSync(read('usage-associations.json.gz')));
let time = 1_000_000;
const create = previous => createGame({model, vectorData, dictionary, nounWords, englishTerms, englishData, senseContext, usageData, curated:read('nouns.txt').toString().trim().split(/\s+/), now:()=>time, previous});
let game = create();
const run = (action, payload={}) => {game.action(action,payload);return game.view();};
const hint = word => run('hint',{word});
const choose = word => run('choose',{word});

let state = game.view();
assert.equal(state.phase,'choosing'); assert.equal(new Set(state.candidates).size,5);
assert.throws(()=>choose('ㄱㄱㄱ'));
state = choose('사과'); assert.equal(state.remainingHints,10); assert.equal(state.remainingMs,900000);
assert.throws(()=>hint('사과')); assert.throws(()=>hint('ㅁㅁㅁ'));
state = hint('바나나'); assert.equal(state.hints[0].score,94.9); assert.equal(state.phase,'playing');
assert.throws(()=>hint('바나나'));
state = hint('과일'); assert.equal(state.hints[1].score,95); assert.equal(state.phase,'guessing'); assert.equal(state.remainingMs,300000);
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
state=choose('우비'); state=hint('우산'); assert.equal(state.hints[0].score,95); assert.equal(state.phase,'guessing');
state=run('guess',{word:'우비'}); assert.equal(state.phase,'finished'); assert.equal(state.result,'correct'); assert(state.guesses.at(-1).correct);
state=run('next'); state=choose('수도'); state=hint('도시'); assert.equal(state.hints[0].score,97.6); assert.equal(state.phase,'guessing');
state=run('guess-result',{correct:true}); assert.equal(state.result,'correct');
console.log('PASS: 방송 규칙 10개 / 15분 / 95% / 자동 힌트 / 5분 유추 / 최대 3차, 원래 유사도와 상태 복구');

// Every published pair is graded by the same model and is included in the report.
const samples=JSON.parse(readFileSync(new URL('./broadcast-samples.json',import.meta.url)));
let count=0,absoluteError=0,thresholdMatches=0;
for (const section of ['practice','round1','round2']) {
  for (const [answer,hints] of Object.entries(samples[section])) {
    for (const [word,target] of Object.entries(hints)) {
      const score=game.evaluate(answer,word).score;
      assert.equal(game.evaluate(word,answer).score,score);
      assert(score>=0 && score<100);
      count++;
      absoluteError+=Math.abs(target-score);
      thresholdMatches+=Number((target>=95)===(score>=95));
    }
  }
}
assert.equal(count,74);
assert(absoluteError/count<=5.75);
assert(thresholdMatches>=65);
assert.equal(game.evaluate('사과','사과').score,100);
assert.throws(()=>game.evaluate('사과','ㄱㄱㄱ'));
console.log('PASS: 방송 74개 조합 평균 절대 오차', (absoluteError/count).toFixed(2), '95% 판정', thresholdMatches+'/'+count);

assert(game.evaluate('우비','소설').score<15);
assert(game.evaluate('나무','질책').score<15);
assert(game.evaluate('기차','치약').score<20);
assert(game.evaluate('눈물','버스').score<20);
assert(game.evaluate('우비','비옷').score>=95);
console.log('PASS: 무관한 단어 감점 및 관련 명사 확인');

assert.equal(game.evaluate('영화관','데이트').score,88.1);
assert.equal(game.evaluate('영화관','데이트코스').score,84.6);
assert.equal(game.evaluate('영화관','티켓').score,91);
assert.equal(game.evaluate('목욕탕','각질').score,74.5);
assert.equal(game.evaluate('우비','소설').score,9.1);
assert(game.evaluate('사과','먼저').score<30);
assert(game.evaluate('사과','냉장고').score<95);
console.log('PASS: 실제 용례의 간접 관계와 무관 단어 보호');

// The broadcast preset remains the default; older saved games get it on migration.
state=run('next');
assert.deepEqual(state.settings,{hintSeconds:900,guessSeconds:300,hintLimit:10,maxStages:3,mode:'broadcast'});
const legacy=game.snapshot();
delete legacy.settings;
assert.equal(create(legacy).view().settings.mode,'broadcast');
state=run('settings',{mode:'school'});
assert.deepEqual(state.settings,{hintSeconds:300,guessSeconds:60,hintLimit:10,maxStages:3,mode:'school'});
state=choose('나무');
assert.equal(state.remainingMs,300000);
state=hint('소나무');
assert.equal(state.phase,'guessing');
assert.equal(state.remainingMs,60000);
state=run('guess-result',{correct:true});
state=run('next');
assert.equal(state.settings.mode,'school');
assert.throws(()=>run('settings',{mode:'custom',hintSeconds:0,guessSeconds:15}));
assert.throws(()=>run('settings',{mode:'custom',hintSeconds:10,guessSeconds:1.5}));
state=run('settings',{mode:'custom',hintSeconds:7,guessSeconds:11});
assert.deepEqual(state.settings,{hintSeconds:7,guessSeconds:11,hintLimit:10,maxStages:3,mode:'custom'});
state=run('draw');
assert.equal(state.settings.hintSeconds,7);
state=run('choose',{word:'영화관',settings:{hintSeconds:8,guessSeconds:12}});
assert.equal(state.remainingMs,8000);
snapshot=game.snapshot();game=create(snapshot);
assert.equal(game.view().deadline,snapshot.deadline);
assert.deepEqual(game.view().settings,{hintSeconds:8,guessSeconds:12,hintLimit:10,maxStages:3,mode:'custom'});
time+=8001;
state=run('tick');assert.equal(state.phase,'guessing');
assert.equal(state.hintOutcome,'timeout');assert.equal(state.remainingMs,12000);
assert(state.hints.at(-1).automatic);
time+=12001;
assert.equal(game.view().remainingMs,0);
state=run('guess-result',{correct:false});
assert.equal(state.phase,'playing');assert.equal(state.stage,2);
assert.equal(state.remainingMs,8000);
state=run('new-game');
assert.equal(state.phase,'choosing');assert.equal(state.usedCount,0);
assert.deepEqual(state.settings,{hintSeconds:8,guessSeconds:12,hintLimit:10,maxStages:3,mode:'custom'});
state=run('settings',{mode:'broadcast'});
assert.deepEqual(state.settings,{hintSeconds:900,guessSeconds:300,hintLimit:10,maxStages:3,mode:'broadcast'});
console.log('PASS: 학교용 빠른 모드, 사용자 지정 분·초, 타이머 만료, 상태 복구 및 다음 차수 설정 유지');

// Existing saved school timing settings migrate without losing their timings.
const oldSchool=game.snapshot();
oldSchool.settings={hintSeconds:300,guessSeconds:60};
assert.deepEqual(create(oldSchool).view().settings,{hintSeconds:300,guessSeconds:60,hintLimit:10,maxStages:3,mode:'school'});
state=run('settings',{mode:'school'});
assert.throws(()=>run('settings',{mode:'custom',hintSeconds:60,guessSeconds:30,hintLimit:0,maxStages:2}));
assert.throws(()=>run('settings',{mode:'custom',hintSeconds:60,guessSeconds:30,hintLimit:3,maxStages:1.5}));
state=run('settings',{mode:'custom',hintSeconds:60,guessSeconds:30,hintLimit:2,maxStages:2});
assert.deepEqual(state.settings,{hintSeconds:60,guessSeconds:30,hintLimit:2,maxStages:2,mode:'custom'});
state=choose('우비');assert.equal(state.remainingHints,2);
state=hint('소설');assert.equal(state.phase,'playing');assert.equal(state.remainingHints,1);
state=hint('피아노');assert.equal(state.phase,'guessing');assert.equal(state.hintOutcome,'limit');
assert.equal(state.submitted,2);assert(state.hints.at(-1).automatic);
snapshot=game.snapshot();game=create(snapshot);
assert.deepEqual(game.view().settings,{...snapshot.settings,mode:'custom'});
state=run('guess-result',{correct:false});assert.equal(state.stage,2);assert.equal(state.remainingHints,2);
state=hint('수학');assert.equal(state.phase,'playing');
state=hint('심장');assert.equal(state.phase,'guessing');assert.equal(state.hintOutcome,'limit');
state=run('guess-result',{correct:false});assert.equal(state.phase,'finished');assert.equal(state.stage,2);assert.equal(state.result,'hidden');
state=run('next');assert.equal(state.settings.hintLimit,2);assert.equal(state.settings.maxStages,2);
state=run('choose',{word:'나무',settings:{hintSeconds:50,guessSeconds:20,hintLimit:1,maxStages:1}});
state=hint('소나무');assert.equal(state.phase,'guessing');assert.equal(state.hintOutcome,'threshold');assert.equal(state.submitted,1);
state=run('guess-result',{correct:false});assert.equal(state.phase,'finished');assert.equal(state.stage,1);
console.log('PASS: 직접 설정한 힌트 횟수·최대 추리 차수, 자동 힌트·95% 우선 종료, 저장 복구');
