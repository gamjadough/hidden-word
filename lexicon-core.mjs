const genericGenus = new Set('사람 물건 물질 동물 식물 장소 현상 행위 운동 대상 상태 정도 지역 기관 단체 부분 기구 시설 도구 방법 것 말 일 종류 형태 의미'.split(' '));
const clamp01 = value => Math.max(0, Math.min(1, value));

// A dictionary entry contains independent senses. Relations use sense IDs to
// avoid treating every meaning of an ambiguous word as the same category.
export function createLexicon(data, vectorFor) {
  if (data.version !== 1 || !data.entries || !data.senseCount) throw Error('어휘 관계 파일 형식이 올바르지 않습니다.');
  const { entries, termCounts, senseCount } = data;
  const parents = new Map(), parentChildren = new Map(), parentNames = new Map();
  function addParent(child, parent, parentWord) {
    if (!parents.has(child)) parents.set(child, new Set());
    parents.get(child).add(parent);
    if (!parentChildren.has(parent)) parentChildren.set(parent, new Set());
    parentChildren.get(parent).add(child);
    parentNames.set(parent, parentWord);
  }
  for (const [word, senses] of Object.entries(entries)) {
    for (const [id, , , links] of senses) {
      for (const [type, target, targetWord] of links) {
        if (!target) continue;
        if (type === 'h') addParent(id, target, targetWord);
        if (type === 'l') addParent(target, id, word);
      }
    }
  }
  const has = word => Object.hasOwn(entries, word);
  const sensesFor = word => has(word) ? entries[word] : [];
  const weight = term => Math.min(9, Math.log(1 + senseCount / (1 + (termCounts[term] || 0))));
  const specificity = term => clamp01((weight(term) - 3) / 6);
  const featureCache = new Map();

  function features(sense) {
    const [id, terms] = sense;
    if (featureCache.has(id)) return featureCache.get(id);
    // Encyclopedia-style song entries reuse identical metadata boilerplate.
    // It is not evidence that two ordinary headwords mean the same thing.
    if (terms.includes('작사') && terms.includes('작곡') && (terms.includes('앨범') || terms.includes('발표'))) {
      return { weighted: new Map(), magnitude: 0, embedding: null };
    }
    const embedding = new Float64Array(300), weighted = new Map();
    let sumWeightSquared = 0;
    for (const term of terms) {
      if (genericGenus.has(term)) continue;
      const importance = weight(term);
      weighted.set(term, importance);
      sumWeightSquared += importance ** 2;
      const v = vectorFor(term);
      if (v) for (let i = 0; i < embedding.length; i++) embedding[i] += importance * v[i];
    }
    const length = Math.hypot(...embedding);
    if (length) for (let i = 0; i < embedding.length; i++) embedding[i] /= length;
    const result = { weighted, magnitude: Math.sqrt(sumWeightSquared), embedding: length ? embedding : null };
    if (featureCache.size >= 1024) featureCache.delete(featureCache.keys().next().value);
    featureCache.set(id, result);
    return result;
  }

  function overlap(a, b) {
    if (!a.magnitude || !b.magnitude) return 0;
    let shared = 0, matches = 0;
    for (const [term, value] of a.weighted) if (b.weighted.has(term)) {
      shared += value * b.weighted.get(term);
      matches++;
    }
    // One common token in two short unrelated senses is weak evidence.
    return clamp01(shared / (a.magnitude * b.magnitude)) * Math.min(1, matches / 3);
  }
  function vectorCosine(a, b) {
    if (!a || !b) return 0;
    let value = 0;
    for (let i = 0; i < a.length; i++) value += a[i] * b[i];
    return clamp01(value);
  }
  function definitionEvidence(a, b, base) {
    const overlapScore = overlap(a, b);
    const cosine = vectorCosine(a.embedding, b.embedding);
    // Shared informative terms are stronger evidence than generic embedding similarity.
    const evidence = clamp01(Math.max(overlapScore, 0.7 * clamp01((cosine - 0.22) / 0.68) + 0.3 * overlapScore));
    const reliability = Math.max(overlapScore, clamp01((base - 30) / 60));
    return { evidence, reliability };
  }

  function relationScore(type, base, parentWord) {
    const context = base / 100;
    if (type === 's' || type === 'v') return 97.5 + 2.3 * context;
    if (type === 'a') return 95.2 + 3.2 * context;
    if (type === 'h' || type === 'l') {
      const breadth = genericGenus.has(parentWord) ? 2 : 1 - specificity(parentWord);
      return 94 + 3.5 * context - breadth;
    }
    return 78 + 15 * context;
  }

  function analyze(aWord, bWord, base) {
    const aSenses = sensesFor(aWord), bSenses = sensesFor(bWord);
    const aIds = new Set(aSenses.map(sense => sense[0]));
    const bIds = new Set(bSenses.map(sense => sense[0]));
    let score = base, evidence = 0, directScore = 0, hierarchyScore = 0, definitionScore = 0, meanCosine = 0, termOverlap = 0, crossCosine = 0, termCosine = 0;
    function inspectDirect(senses, otherWord, otherIds, origin) {
      for (const [, , , links] of senses) {
        for (const [type, targetId, targetWord] of links) {
          if (!otherIds.has(targetId) && targetWord !== otherWord) continue;
          const parentWord = type === 'h' ? otherWord : origin;
          directScore = Math.max(directScore, relationScore(type, base, parentWord));
        }
      }
    }
    inspectDirect(aSenses, bWord, bIds, aWord);
    inspectDirect(bSenses, aWord, aIds, bWord);
    score = Math.max(score, directScore);

    const aParents = new Set(aSenses.flatMap(sense => [...(parents.get(sense[0]) || [])]));
    const bParents = new Set(bSenses.flatMap(sense => [...(parents.get(sense[0]) || [])]));
    for (const parent of aParents) {
      if (!bParents.has(parent)) continue;
      const degree = parentChildren.get(parent)?.size || 1;
      const specific = 1 / (1 + Math.log2(Math.max(1, degree - 1)) / 4);
      const sharedScore = genericGenus.has(parentNames.get(parent))
        ? 54 + 20 * base / 100 + 5 * specific
        : 82 + 6 * specific + 6.5 * base / 100;
      hierarchyScore = Math.max(hierarchyScore, Math.min(94.8, sharedScore));
    }
    function reachesAncestor(initial, targets) {
      let level = initial;
      const seen = new Set(initial);
      for (let depth = 2; depth <= 3; depth++) {
        const next = new Set();
        for (const current of level) for (const parent of parents.get(current) || []) {
          if (targets.has(parent)) return depth;
          if (!seen.has(parent)) { next.add(parent); seen.add(parent); }
        }
        level = next;
      }
      return null;
    }
    const distance = reachesAncestor(aParents, bIds) || reachesAncestor(bParents, aIds);
    if (distance) hierarchyScore = Math.max(hierarchyScore, Math.min(94.8, 86 + 6 * base / 100 - (distance - 2) * 2));
    score = Math.max(score, hierarchyScore);

    // Meanings are compared sense by sense. A high score can come from a
    // legitimate secondary meaning, but a generic common parent cannot end play.
    const rawA = vectorFor(aWord), rawB = vectorFor(bWord);
    for (const a of aSenses) {
      const aFeature = features(a);
      crossCosine = Math.max(crossCosine, vectorCosine(aFeature.embedding, rawB));
      for (const term of aFeature.weighted.keys()) if (weight(term)>=5) termCosine = Math.max(termCosine, vectorCosine(vectorFor(term), rawB));
      for (const b of bSenses) {
        const bFeature = features(b);
        meanCosine = Math.max(meanCosine, vectorCosine(aFeature.embedding, bFeature.embedding));
        termOverlap = Math.max(termOverlap, overlap(aFeature, bFeature));
        const meaning = definitionEvidence(aFeature, bFeature, base);
        evidence = Math.max(evidence, meaning.evidence);
        const meaningScore = 94.8 * meaning.evidence ** 0.85;
        definitionScore = Math.max(definitionScore, base + Math.max(0, meaningScore - base) * meaning.reliability);
      }
    }
    for (const b of bSenses) {
      const feature = features(b);
      crossCosine = Math.max(crossCosine, vectorCosine(rawA, feature.embedding));
      for (const term of feature.weighted.keys()) if (weight(term)>=5) termCosine = Math.max(termCosine, vectorCosine(rawA, vectorFor(term)));
    }
    score = Math.max(score, definitionScore);
    const aMentions = aSenses.some(sense => sense[1].includes(bWord));
    const bMentions = bSenses.some(sense => sense[1].includes(aWord));
    let mentionScore = 0;
    if (aMentions && bMentions && !genericGenus.has(aWord) && !genericGenus.has(bWord)) {
      mentionScore = Math.max(mentionScore, 94 + 2.5 * base / 100 + (specificity(aWord) + specificity(bWord)) / 2);
    }
    function inspectDefinition(senses, otherWord) {
      for (const [, terms, genus] of senses) {
        if (!terms.includes(otherWord) && genus !== otherWord) continue;
        if (genus === otherWord && !genericGenus.has(otherWord)) {
          mentionScore = Math.max(mentionScore, 93.5 + 3 * base / 100 + specificity(otherWord));
        } else if (!genericGenus.has(otherWord)) {
          mentionScore = Math.max(mentionScore, 75 + 7 * Math.max(base / 100, evidence) + 2 * specificity(otherWord));
        }
      }
    }
    inspectDefinition(aSenses, bWord);
    inspectDefinition(bSenses, aWord);
    score = Math.max(score, mentionScore);
    const contains = Number(aWord.length>1 && (bWord.startsWith(aWord) || bWord.endsWith(aWord)) || bWord.length>1 && (aWord.startsWith(bWord) || aWord.endsWith(bWord)));
    const compound = Number(has(aWord+bWord)||has(bWord+aWord));
    return {score: Math.max(0, Math.min(99.9, Math.round(score * 10) / 10)), directScore, hierarchyScore, definitionScore, mentionScore, meanCosine, termOverlap, crossCosine, termCosine, evidence, contains, compound, sensesA:aSenses.length, sensesB:bSenses.length};
  }
  function compare(aWord,bWord,base) {return analyze(aWord,bWord,base).score;}

  function meaningVectors(word) {
    return sensesFor(word).map(sense => features(sense).embedding).filter(Boolean);
  }
  function relatedWords(word) {
    const result = new Set();
    for (const [, terms, , links] of sensesFor(word)) {
      for (const [type, , target] of links) if (type === 's' || type === 'a' || type === 'v' || type === 'h' || type === 'l') result.add(target);
      for (const term of terms) if (!genericGenus.has(term)) result.add(term);
    }
    return [...result];
  }
  return { has, compare, analyze, meaningVectors, relatedWords, metadata: { words: Object.keys(entries).length, senses: senseCount, relations: Object.values(data.relationCounts).reduce((a, b) => a + b, 0), relationCounts: data.relationCounts } };
}
