import { createLexicon } from './lexicon-core.mjs';

const clean = value => String(value ?? '').trim().normalize('NFC');
const HINT_LIMIT = 3, MAX_HINTS = 4, END_SCORE = 95;
const SCORE_VERSION = 3;
const empty = () => ({ version: 2, scoreVersion: SCORE_VERSION, phase: 'choosing', used: [], candidates: [], answer: null, hints: [] });

export function createGame({model, vectorData, dictionary, curated, previous, onSave = () => {}, randomInt = randomIndex}) {
  if (vectorData.length !== model.words.length * model.dimension) throw Error('벡터 파일 크기 오류');
  const lookup = new Map(model.words.map((word,index) => [word,index]));
  const lexicon = createLexicon(dictionary, word => {
    const index = lookup.get(word);
    return index === undefined ? null : vectorData.subarray(index * model.dimension, (index + 1) * model.dimension);
  });
  const candidateWords = [...new Set([...model.nouns, ...(curated || model.nouns)])].filter(word => lookup.has(word) || lexicon.has(word));
  let state = previous?.version === 2 ? structuredClone(previous) : { ...empty(), used: previous?.used || [] };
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
  function beginTurn(s) { s.phase = 'choosing'; s.answer = null; s.hints = []; s.candidates = []; draw(s); }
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
  function similarityDistribution(word) {
    if (similarities.has(word)) return similarities.get(word);
    const base = vector(word), result = new Float64Array(model.words.length - 1);
    let index = 0;
    for (let offset = 0; offset < vectorData.length; offset += model.dimension) {
      if (offset !== base) result[index++] = dot(base, offset);
    }
    result.sort();
    if (similarities.size >= 16) similarities.delete(similarities.keys().next().value);
    similarities.set(word, result);
    return result;
  }
  function rankFor(word, cosine) {
    const values = similarityDistribution(word);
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
    const first = knownAnswer ? [embeddingFor(answer)] : lexicon.meaningVectors(answer);
    const second = knownHint ? [embeddingFor(hint)] : lexicon.meaningVectors(hint);
    let best = -1, aVector, bVector;
    for (const a of first) for (const b of second) {
      const cosine = embeddingCosine(a, b);
      if (cosine > best) { best = cosine; aVector = a; bVector = b; }
    }
    if (!aVector || !bVector || best <= 0) return 0;
    const rankA = knownAnswer ? rankFor(answer, best) : proxyRank(aVector, best);
    const rankB = knownHint ? rankFor(hint, best) : proxyRank(bVector, best);
    return Math.min(94.9, scoreFromRank(Math.sqrt(rankA * rankB)));
  }
  function knownWord(word) { return lookup.has(word) || lexicon.has(word); }
  function compare(answer, hint) {
    requireModel();
    if (!knownWord(hint)) throw Error('사전에 없는 단어입니다. 다른 단어로 입력해 주세요.');
    if (!knownWord(answer)) throw Error('정답 단어를 사전에서 찾을 수 없습니다.');
    if (answer === hint) return 100;
    if (answer > hint) [answer, hint] = [hint, answer];
    let base;
    if (lookup.has(answer) && lookup.has(hint)) {
      const cosine = dot(vector(answer), vector(hint));
      const rank = Math.sqrt(rankFor(answer, cosine) * rankFor(hint, cosine));
      base = scoreFromRank(rank);
    } else base = definitionContext(answer, hint);
    return lexicon.compare(answer, hint, base);
  }
  if (model && state.scoreVersion !== SCORE_VERSION) {
    state.hints = state.hints.map(hint => ({ ...hint, score: compare(state.answer, hint.word) }));
    if (state.answer) state.phase = state.hints.some(h => h.score >= END_SCORE) || state.hints.length >= MAX_HINTS ? 'finished' : 'playing';
    state.scoreVersion = SCORE_VERSION;
    save(state);
  }
  function action(name, p) {
    const s = structuredClone(state);
    if (name === 'new-game') { Object.assign(s, empty()); beginTurn(s); }
    else if (name === 'next' && ['playing', 'finished'].includes(s.phase)) { beginTurn(s); }
    else if (name === 'draw' && s.phase === 'choosing') { draw(s); }
    else if (name === 'choose' && s.phase === 'choosing') {
      const word = clean(p.word); requireModel();
      if (!knownWord(word)) throw Error('사전에 없는 정답 단어입니다. 다시 입력해 주세요.');
      if (s.used.includes(word)) throw Error('이미 사용한 정답입니다. 다른 단어를 선택해 주세요.');
      s.answer = word; s.used.push(word); s.phase = 'playing'; s.candidates = [];
    } else if (name === 'hint' && s.phase === 'playing') {
      if (s.hints.length >= MAX_HINTS) throw Error('힌트 제출 횟수를 모두 사용했습니다.');
      const word = clean(p.word);
      if (s.hints.some(h => h.word === word)) throw Error('이미 입력한 힌트입니다.');
      const score = compare(s.answer, word);
      s.hints.push({ word, score });
      if (score >= END_SCORE || s.hints.length >= MAX_HINTS) s.phase = 'finished';
    }
    else throw Error('현재 게임 상태에서 실행할 수 없습니다.');
    save(s);
  }
  function view() {
    const { phase, candidates, answer, hints, used } = state;
    const bonus = hints.length >= HINT_LIMIT && hints.slice(0, HINT_LIMIT).every(h => h.score < END_SCORE);
    const limit = bonus ? MAX_HINTS : HINT_LIMIT;
    const best = hints.length ? Math.max(...hints.map(h => h.score)) : null;
    return { phase, candidates, answer, hints, usedCount: used.length, baseLimit: HINT_LIMIT, limit, bonus, endScore: END_SCORE, best, remainingHints: phase === 'finished' ? 0 : limit - hints.length, model: model ? { count: model.count, nouns: candidateWords.length, scoreVersion: SCORE_VERSION, lexicon: lexicon.metadata } : null };
  }
  
  return { action, view, snapshot: () => structuredClone(state) };
}

function randomIndex(max) {
  const range = 0x100000000;
  const limit = range - range % max;
  const sample = new Uint32Array(1);
  do { crypto.getRandomValues(sample); } while (sample[0] >= limit);
  return sample[0] % max;
}
