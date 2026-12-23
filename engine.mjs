import { calibrateUsage } from './usage-calibration.mjs';
import { createUsageAssociations } from './usage-core.mjs';
import { calibrateContext } from './context-calibration.mjs';
import { calibrate } from './calibration.mjs';
import { createEnglishSemantics } from './semantic-core.mjs';
import { createLexicon } from './lexicon-core.mjs';

const clean = value => String(value ?? '').trim().normalize('NFC');
const END_SCORE = 95;
const BROADCAST_SETTINGS = Object.freeze({ hintSeconds:900, guessSeconds:300, hintLimit:10, maxStages:3 });
const SCHOOL_SETTINGS = Object.freeze({ hintSeconds:300, guessSeconds:60, hintLimit:10, maxStages:3 });
const validTime = value => Number.isSafeInteger(value) && value > 0 && value <= Math.floor(Number.MAX_SAFE_INTEGER / 2000);
const validCount = value => Number.isSafeInteger(value) && value > 0;
function settingsFor(value) {
  return {
    hintSeconds:validTime(value?.hintSeconds) ? value.hintSeconds : BROADCAST_SETTINGS.hintSeconds,
    guessSeconds:validTime(value?.guessSeconds) ? value.guessSeconds : BROADCAST_SETTINGS.guessSeconds,
    hintLimit:validCount(value?.hintLimit) ? value.hintLimit : BROADCAST_SETTINGS.hintLimit,
    maxStages:validCount(value?.maxStages) ? value.maxStages : BROADCAST_SETTINGS.maxStages
  };
}
function checkedSettings(value, fallback) {
  if (!validTime(value?.hintSeconds) || !validTime(value?.guessSeconds)) {
    throw Error('힌트 제시 시간과 정답 유추 시간을 각각 1초 이상으로 설정해 주세요.');
  }
  const hintLimit = value.hintLimit ?? fallback.hintLimit;
  const maxStages = value.maxStages ?? fallback.maxStages;
  if (!validCount(hintLimit) || !validCount(maxStages)) {
    throw Error('최대 힌트 횟수와 최대 추리 차수는 각각 1 이상의 정수로 설정해 주세요.');
  }
  return {hintSeconds:value.hintSeconds, guessSeconds:value.guessSeconds, hintLimit, maxStages};
}
function modeFor(settings) {
  const matches = preset => Object.keys(preset).every(key => settings[key] === preset[key]);
  if (matches(BROADCAST_SETTINGS)) return 'broadcast';
  if (settings.hintSeconds === SCHOOL_SETTINGS.hintSeconds && settings.guessSeconds === SCHOOL_SETTINGS.guessSeconds) return 'school';
  return 'custom';
}
const SCORE_VERSION = 6;
const empty = (settings = BROADCAST_SETTINGS) => ({ version: 3, settings:settingsFor(settings), scoreVersion: SCORE_VERSION, phase: 'choosing', used: [], candidates: [], answer: null, hints: [], stage: 1, deadline: null, hintOutcome: null, result: null, guesses: [] });

export function createGame({model, vectorData, dictionary, curated, nounWords, englishTerms, englishData, senseContext, usageData, previous, onSave = () => {}, randomInt = randomIndex, now = Date.now}) {
  if (vectorData.length !== model.words.length * model.dimension) throw Error('벡터 파일 크기 오류');
  const english = createEnglishSemantics(englishTerms, englishData, senseContext, vectorData, word => lookup.has(word) ? embeddingFor(word) : null);
  const usage = createUsageAssociations(usageData, word => lookup.has(word) ? embeddingFor(word) : null);
  const lookup = new Map(model.words.map((word,index) => [word,index]));
  const lexicon = createLexicon(dictionary, word => {
    const index = lookup.get(word);
    return index === undefined ? null : vectorData.subarray(index * model.dimension, (index + 1) * model.dimension);
  });
  const candidateWords = [...new Set([...model.nouns, ...(curated || model.nouns)])].filter(word => lookup.has(word) || lexicon.has(word));
  const nouns = new Set([...(nounWords || []), ...candidateWords]);
  let state = previous?.version === 3 ? structuredClone(previous) : { ...empty(), used: previous?.used || [] };
  state.settings = settingsFor(state.settings);
  if (previous?.version === 2 && previous.answer) {
    state.answer = previous.answer;
    state.hints = (previous.hints || []).filter(hint => hint.word !== previous.answer).map(hint => ({...hint, stage:1, automatic:false}));
    state.phase = state.hints.some(hint => hint.score >= END_SCORE) ? 'guessing' : 'playing';
    state.hintOutcome = state.phase === 'guessing' ? 'threshold' : null;
    state.deadline = now() + 1000 * (state.phase === 'guessing' ? state.settings.guessSeconds : state.settings.hintSeconds);
  } else if (previous?.version === 2 && previous.phase === 'choosing') state.candidates = previous.candidates || [];
  function save(next) { onSave(next); state = next; }
  function shuffle(values) {
    const result = [...values];
    for (let i = result.length - 1; i > 0; i--) { const j = randomInt(i + 1); [result[i], result[j]] = [result[j], result[i]]; }
    return result;
  }
  const requireModel = () => { if (!model) throw Error('먼저 모델 준비 파일을 실행해 주세요.'); };
  function draw(s) {
    requireModel();
    const unused = candidateWords.filter(word => !s.used.includes(word));
    if (unused.length < 5) throw Error('남은 후보 명사가 5개 미만입니다.');
    const fresh = unused.filter(word => !s.candidates.includes(word));
    s.candidates = shuffle(fresh.length >= 5 ? fresh : unused).slice(0, 5);
  }
  function beginTurn(s) { const used = s.used; Object.assign(s, empty(s.settings), {used}); draw(s); }
  if (model && state.phase === 'choosing' && state.candidates.length !== 5) { draw(state); save(state); }
  const vector = word => lookup.get(word) * model.dimension;
  function dot(a, b) { let sum = 0; for (let i = 0; i < model.dimension; i++) sum += vectorData[a + i] * vectorData[b + i]; return Math.max(-1, Math.min(1, sum)); }
  
  // Calibration on the frozen 60,000-word vocabulary. The logarithmic rank scale
  // keeps the top end narrow; published practice-round examples informed the
  // middle and high ranges. No word pair is assigned a special numerical value.
  const rankScale = [
    [1, 99.9], [5, 98.5], [12, 96.2], [20, 95], [30, 92.8],
    [60, 89], [120, 84], [180, 80], [300, 76], [600, 68],
    [1500, 55], [3000, 43], [6000, 28], [12000, 14], [20000, 7],
    [40000, 2], [60000, 0]
  ];
  function scoreFromRank(rank) {
    for (let i = 1; i < rankScale.length; i++) {
      const [highRank, lowScore] = rankScale[i];
      if (rank <= highRank) {
        const [lowRank, highScore] = rankScale[i - 1];
        const fraction = Math.log(rank / lowRank) / Math.log(highRank / lowRank);
        const raw = highScore + fraction * (lowScore - highScore);
        // Rounding must not promote a rank outside the 95% threshold.
        return Math.min(rank > 20 ? 94.9 : 99.9, Math.round(raw * 10) / 10);
      }
    }
    return 0;
  }
  const similarities = new Map();
  const neighborhoodSize = 180;
  function similarityDistribution(word) {
    if (similarities.has(word)) return similarities.get(word);
    const base = vector(word), result = new Float64Array(model.words.length-1);
    const indexed = new Float64Array(model.words.length);
    let index = 0;
    for (let offset = 0; offset < vectorData.length; offset += model.dimension) {
      if (offset === base) continue;
      const value=dot(base,offset);
      result[index++]=value;
      indexed[offset/model.dimension]=value;
    }
    result.sort();
    const cutoff=result[Math.max(0,result.length-neighborhoodSize)];
    const neighbors=new Map();
    for(let i=0;i<indexed.length;i++) {
      if(i!==lookup.get(word) && indexed[i]>=cutoff) neighbors.set(i,indexed[i]);
    }
    const distribution={values:result,neighbors};
    if (similarities.size >= 16) similarities.delete(similarities.keys().next().value);
    similarities.set(word,distribution);
    return distribution;
  }
  function neighborEvidence(a,b) {
    if (!lookup.has(a)||!lookup.has(b)) return {neighborOverlap:0,neighborStrength:0};
    const first=similarityDistribution(a).neighbors, second=similarityDistribution(b).neighbors;
    let shared=0,strength=0;
    for (const [id,value] of first) if (second.has(id)) {
      shared++;
      strength+=Math.min(value,second.get(id));
    }
    return {neighborOverlap:shared/neighborhoodSize,neighborStrength:strength/neighborhoodSize};
  }
  function rankFor(word, cosine) {
    const values = similarityDistribution(word).values;
    let low = 0, high = values.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (values[mid] <= cosine + 1e-10) low = mid + 1;
      else high = mid;
    }
    return values.length - low + 1;
  }
  function embeddingCosine(a, b) {
    let sum = 0;
    for (let i = 0; i < model.dimension; i++) sum += a[i] * b[i];
    return Math.max(-1, Math.min(1, sum));
  }
  function embeddingFor(word) {
    const offset = vector(word);
    return vectorData.subarray(offset, offset + model.dimension);
  }
  const composed = new Map();
  function derivedEmbedding(word) {
    if (composed.has(word)) return composed.get(word);
    let result = null;
    // A noun form sometimes falls outside the frequency-limited fastText file.
    // Reuse a real inflected vector, or compose two recognized noun vectors.
    for (const [ending, replacement] of [['함','한'],['됨','된'],['음','은'],['기','다']]) {
      if (!word.endsWith(ending) || word.length < 3) continue;
      const form = word.slice(0,-ending.length)+replacement;
      if (lookup.has(form)) {result = embeddingFor(form); break;}
    }
    if (!result && word.length >= 4 && word.length <= 12 && /^[가-힣]+$/.test(word)) {
      for (let i=2;i<=word.length-2;i++) {
        const left=word.slice(0,i), right=word.slice(i);
        if (!nouns.has(left)||!nouns.has(right)||!lookup.has(left)||!lookup.has(right)) continue;
        const a=embeddingFor(left), b=embeddingFor(right), vector=new Float64Array(model.dimension);
        for(let n=0;n<vector.length;n++) vector[n]=(a[n]+b[n])/2;
        const norm=Math.hypot(...vector);
        if (norm) {for(let n=0;n<vector.length;n++) vector[n]/=norm;result=vector;break;}
      }
    }
    if(composed.size>=256)composed.delete(composed.keys().next().value);
    composed.set(word,result);
    return result;
  }
  function proxyRank(embedding, cosine) {
    let rank = 1;
    for (let offset = 0; offset < vectorData.length; offset += model.dimension) {
      let similarity = 0;
      for (let i = 0; i < model.dimension; i++) similarity += embedding[i] * vectorData[offset + i];
      if (similarity > cosine + 1e-10) rank++;
    }
    return rank;
  }
  function definitionContext(answer, hint) {
    const knownAnswer = lookup.has(answer), knownHint = lookup.has(hint);
    const first = knownAnswer ? [embeddingFor(answer)] : [...lexicon.meaningVectors(answer), derivedEmbedding(answer)].filter(Boolean);
    const second = knownHint ? [embeddingFor(hint)] : [...lexicon.meaningVectors(hint), derivedEmbedding(hint)].filter(Boolean);
    let best = -1, aVector, bVector;
    for (const a of first) for (const b of second) {
      const cosine = embeddingCosine(a, b);
      if (cosine > best) { best = cosine; aVector = a; bVector = b; }
    }
    if (!aVector || !bVector || best <= 0) return {base:0, cosine:0, rankA:model.words.length, rankB:model.words.length};
    const rankA = knownAnswer ? rankFor(answer, best) : proxyRank(aVector, best);
    const rankB = knownHint ? rankFor(hint, best) : proxyRank(bVector, best);
    return {base:Math.min(94.9, scoreFromRank(Math.sqrt(rankA * rankB))), cosine:best, rankA, rankB};
  }
  function knownWord(word) { return lookup.has(word) || lexicon.has(word) || Boolean(derivedEmbedding(word)); }
  function validNoun(word) {
    return /^[가-힣]+$/.test(word) && knownWord(word) && (nouns.has(word) || /(?:함|움|음|됨|하기|되기|기)$/.test(word) || Boolean(derivedEmbedding(word)));
  }
  function evaluate(answer, hint) {
    requireModel();
    if (!knownWord(hint)) throw Error('사전에 없는 단어입니다. 다른 단어로 입력해 주세요.');
    if (!knownWord(answer)) throw Error('정답 단어를 사전에서 찾을 수 없습니다.');
    if (answer === hint) return {score:100,base:100,cosine:1,rankA:1,rankB:1};
    if (answer > hint) [answer, hint] = [hint, answer];
    let context;
    if (lookup.has(answer) && lookup.has(hint)) {
      const cosine = dot(vector(answer), vector(hint));
      const rankA = rankFor(answer, cosine), rankB = rankFor(hint, cosine);
      context = {base:scoreFromRank(Math.sqrt(rankA * rankB)), cosine, rankA, rankB};
    } else context = definitionContext(answer, hint);
    const analysis = {...context,...lexicon.analyze(answer, hint, context.base),
      bothVectors:lookup.has(answer)&&lookup.has(hint), ...english(answer,hint), ...neighborEvidence(answer,hint), ...usage(answer,hint)};
    const previousScore=calibrate(analysis.englishDirect ? analysis : {...analysis,englishMax:0,englishMean:0,englishKnown:false});
    const contextUncapped=calibrateContext(analysis,previousScore,true);
    const contextScore=calibrateContext(analysis,previousScore);
    const score=calibrateUsage(analysis,contextScore,contextUncapped);
    return {...analysis, uncalibratedScore:analysis.score, previousScore, contextScore, contextUncapped, score};
  }
  function compare(answer,hint) {return evaluate(answer,hint).score;}
  if (model && state.scoreVersion !== SCORE_VERSION) {
    state.hints = state.hints.map(hint => ({ ...hint, score: compare(state.answer, hint.word) }));
    state.scoreVersion = SCORE_VERSION;
    if (state.phase === 'playing' && state.hints.some(hint => hint.stage === state.stage && hint.score >= END_SCORE)) {
      state.phase = 'guessing';
      state.hintOutcome = 'threshold';
      state.deadline = now() + state.settings.guessSeconds * 1000;
    }
    save(state);
  }
  if (previous?.version === 2) save(state);

  const fallbackCache = new Map();
  function automaticHint(s) {
    const answer = s.answer;
    const excluded = new Set([answer, ...s.hints.map(hint => hint.word)]);
    const everyday = new Set(candidateWords);
    const useful = word => everyday.has(word) || (word.length > 1 && Boolean(englishTerms?.[word]));
    const close = [];
    if (lookup.has(answer)) {
      for (const word of model.words) {
        if (!nouns.has(word) || excluded.has(word) || !useful(word)) continue;
        close.push([word, dot(vector(answer), vector(word))]);
      }
    } else {
      const meaning = lexicon.meaningVectors(answer).slice(0, 12);
      for (const word of candidateWords) {
        if (!lookup.has(word) || excluded.has(word) || !meaning.length) continue;
        close.push([word, Math.max(...meaning.map(embedding => embeddingCosine(embedding, embeddingFor(word))))]);
      }
    }
    close.sort((a, b) => b[1] - a[1]);
    // Score a fixed, reproducible shortlist with the full calibrated model.
    // The old lexical upper bound no longer bounds the calibrated score.
    const eligible = candidateWords.filter(word => !excluded.has(word));
    const semantic = eligible.map(word => ({word, similarity:english(answer,word).englishMax}))
      .sort((a,b) => b.similarity-a.similarity || (a.word < b.word ? -1 : 1));
    const lexical = eligible.map(word => {
      let upper = 94.9;
      if (lookup.has(answer) && lookup.has(word)) {
        upper = scoreFromRank(Math.sqrt(rankFor(answer, dot(vector(answer), vector(word)))));
      }
      return {word, upper:lexicon.compare(answer,word,upper)};
    }).sort((a,b) => b.upper-a.upper || (a.word < b.word ? -1 : 1));
    const pool = [...new Set([
      ...close.slice(0,48).map(([word]) => word),
      ...semantic.slice(0,32).map(({word}) => word),
      ...lexical.slice(0,32).map(({word}) => word),
      ...lexicon.relatedWords(answer),
      ...usage.relatedWords(answer)
    ])].filter(word => validNoun(word) && !excluded.has(word) && useful(word));
    if (!pool.length && eligible.length) pool.push(eligible[0]);
    let best = null;
    for (const word of pool) {
      const key = `${answer}\u0000${word}`;
      let score = fallbackCache.get(key);
      if (score === undefined) { score = compare(answer, word); fallbackCache.set(key, score); }
      if (!best || score > best.score || (score === best.score && word < best.word)) best = {word, score};
    }
    if (!best) throw Error('자동 힌트 후보를 찾을 수 없습니다.');
    return {...best, stage:s.stage, automatic:true};
  }
  function startStage(s, stage) {
    s.stage = stage; s.phase = 'playing'; s.deadline = now() + s.settings.hintSeconds * 1000; s.hintOutcome = null;
  }
  function beginGuess(s, reason) {
    if (reason !== 'threshold') s.hints.push(automaticHint(s));
    s.phase = 'guessing'; s.hintOutcome = reason; s.deadline = now() + s.settings.guessSeconds * 1000;
  }
  function advanceExpired() {
    if (state.phase !== 'playing' || state.deadline > now()) return false;
    const s = structuredClone(state);
    beginGuess(s, 'timeout'); save(s); return true;
  }
  function finish(s, result) { s.phase = 'finished'; s.result = result; s.deadline = null; }
  function action(name, p) {
    if (name === 'tick') { advanceExpired(); return; }
    if (advanceExpired() && name === 'hint') return;
    const s = structuredClone(state);
    if (name === 'new-game') { Object.assign(s, empty(p.settings ? checkedSettings(p.settings,s.settings) : s.settings)); beginTurn(s); }
    else if (name === 'next' && s.phase === 'finished') { beginTurn(s); }
    else if (name === 'draw' && s.phase === 'choosing') { if (p.settings) s.settings = checkedSettings(p.settings,s.settings); draw(s); }
    else if (name === 'settings' && s.phase === 'choosing') {
      if (p.mode === 'broadcast') s.settings = {...BROADCAST_SETTINGS};
      else if (p.mode === 'school') s.settings = {...SCHOOL_SETTINGS};
      else if (p.mode === 'custom') s.settings = checkedSettings(p,s.settings);
      else throw Error('진행 모드를 확인해 주세요.');
    }
    else if (name === 'choose' && s.phase === 'choosing') {
      const word = clean(p.word); requireModel();
      if (p.settings) s.settings = checkedSettings(p.settings,s.settings);
      if (!validNoun(word)) throw Error('사전에 등록된 한글 명사형 정답을 입력해 주세요.');
      if (s.used.includes(word)) throw Error('이미 사용한 정답입니다. 다른 단어를 선택해 주세요.');
      s.answer = word; s.used.push(word); s.candidates = []; startStage(s, 1);
    } else if (name === 'hint' && s.phase === 'playing') {
      const word = clean(p.word);
      if (!validNoun(word)) throw Error('사전에 등록된 한글 명사형 힌트를 입력해 주세요.');
      if (word === s.answer) throw Error('숨은 단어 자체는 힌트로 제시할 수 없습니다.');
      if (s.hints.some(h => h.word === word)) throw Error('이미 입력한 힌트입니다.');
      const score = compare(s.answer, word);
      s.hints.push({ word, score, stage:s.stage, automatic:false });
      const count = s.hints.filter(hint => hint.stage === s.stage && !hint.automatic).length;
      if (score >= END_SCORE) beginGuess(s, 'threshold');
      else if (count >= s.settings.hintLimit) beginGuess(s, 'limit');
    } else if (name === 'guess' && s.phase === 'guessing') {
      const word = clean(p.word);
      if (!word) throw Error('추리한 단어를 입력해 주세요.');
      const correct = word === s.answer;
      s.guesses.push({word, stage:s.stage, correct});
      if (correct) finish(s, 'correct');
    } else if (name === 'guess-result' && s.phase === 'guessing') {
      if (p.correct === true) finish(s, 'correct');
      else if (p.correct === false) {
        if (s.stage >= s.settings.maxStages) finish(s, 'hidden');
        else startStage(s, s.stage + 1);
      } else throw Error('정답자 여부를 선택해 주세요.');
    }
    else throw Error('현재 게임 상태에서 실행할 수 없습니다.');
    save(s);
  }
  function view() {
    advanceExpired();
    const {phase,candidates,answer,hints,used,stage,deadline,hintOutcome,result,guesses,settings} = state;
    const current = hints.filter(hint => hint.stage === stage);
    const submitted = current.filter(hint => !hint.automatic).length;
    const best = current.length ? Math.max(...current.map(h => h.score)) : null;
    return {phase,candidates,answer,hints,stage,deadline,hintOutcome,result,guesses,settings:{...settings,mode:modeFor(settings)}, usedCount:used.length, limit:settings.hintLimit, maxStages:settings.maxStages, submitted, endScore:END_SCORE, best, remainingHints:phase === 'playing' ? Math.max(0,settings.hintLimit-submitted) : 0, remainingMs:deadline ? Math.max(0, deadline-now()) : 0, model:{count:model.count,nouns:candidateWords.length,scoreVersion:SCORE_VERSION,lexicon:lexicon.metadata}};
  }
  
  return { action, view, evaluate, snapshot: () => structuredClone(state) };
}

function randomIndex(max) {
  const range = 0x100000000;
  const limit = range - range % max;
  const sample = new Uint32Array(1);
  do { crypto.getRandomValues(sample); } while (sample[0] >= limit);
  return sample[0] % max;
}
