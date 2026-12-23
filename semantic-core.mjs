const dimension = 300;

function cosine(a,b) {
  let sum = 0;
  for (let i=0;i<dimension;i++) sum += a[i]*b[i];
  return Math.max(-1,Math.min(1,sum));
}

function normalizedSum(ids, data, weights) {
  const vector = new Float32Array(dimension);
  for (const id of ids) {
    const offset = id * dimension;
    let length = 0;
    for (let i=0;i<dimension;i++) length += data[offset+i] ** 2;
    if (!length) continue;
    const scale = (weights?.[id] || 1)/Math.sqrt(length);
    for (let i=0;i<dimension;i++) vector[i] += data[offset+i]*scale;
  }
  const norm = Math.hypot(...vector);
  if (!norm) return null;
  for (let i=0;i<dimension;i++) vector[i] /= norm;
  return vector;
}

function bestCosine(first,second) {
  let best = 0, sum=0;
  for (const a of first) for (const b of second) {
    const value=cosine(a,b);
    best=Math.max(best,value);
    sum+=value;
  }
  return {best,mean:first.length&&second.length?Math.max(0,sum/(first.length*second.length)):0};
}

export function createEnglishSemantics(terms, data, context, koreanData, koreanVector) {
  const cache = new Map();
  const entries = context?.entries || {};
  function direct(word) {
    return {
      english:(terms?.[word] || []).map(ids=>normalizedSum(ids,data)).filter(Boolean),
      definitions:(entries[word] || []).map(([ids])=>normalizedSum(ids,data,context?.englishWeights)).filter(Boolean),
      korean:(entries[word] || []).map(([,ids])=>normalizedSum(ids,koreanData,context?.koreanWeights)).filter(Boolean),
      koreanIds:[...new Set((entries[word] || []).flatMap(([,ids])=>ids))]
    };
  }
  function vectors(word) {
    if (cache.has(word)) return cache.get(word);
    let result=direct(word);
    if (!result.english.length && !result.definitions.length) {
      for (const [ending, replacement] of [['함','하다'],['됨','되다'],['움','우다'],['음','다'],['기','다']]) {
        if (!word.endsWith(ending) || word.length < 3) continue;
        const form=word.slice(0,-ending.length)+replacement;
        if (terms?.[form] || entries[form]) {result=direct(form);break;}
      }
    }
    if (!result.english.length && !result.definitions.length && word.length>=4 && word.length<=12) {
      for (let i=2;i<=word.length-2;i++) {
        const left=word.slice(0,i),right=word.slice(i);
        if (!terms?.[left]||!terms?.[right]) continue;
        const a=direct(left),b=direct(right);
        // Each constituent contributes an actual dictionary meaning.
        for (const key of ['english','definitions','korean']) {
          for (const x of a[key].slice(0,4)) for (const y of b[key].slice(0,4)) {
            const mean=new Float32Array(dimension);
            for (let j=0;j<dimension;j++) mean[j]=x[j]+y[j];
            const norm=Math.hypot(...mean);
            if (norm) {for(let j=0;j<dimension;j++)mean[j]/=norm;result[key].push(mean);}
          }
        }
        result.koreanIds=[...new Set([...a.koreanIds,...b.koreanIds])];
        break;
      }
    }
    if (cache.size>=1024) cache.delete(cache.keys().next().value);
    cache.set(word,result);
    return result;
  }
  function compare(a,b) {
    const first=vectors(a),second=vectors(b);
    const word=bestCosine(first.english,second.english);
    const definition=bestCosine(first.definitions,second.definitions);
    const cross=Math.max(bestCosine(first.english,second.definitions).best,bestCosine(first.definitions,second.english).best);
    const korean=bestCosine(first.korean,second.korean);
    const rawA=koreanVector?.(a), rawB=koreanVector?.(b);
    const modernCross=Math.max(rawA?bestCosine([rawA],second.korean).best:0,rawB?bestCosine(first.korean,[rawB]).best:0);
    function termSimilarity(ids, raw) {
      let best=0;
      if (!raw) return best;
      for (const id of ids) {
        if ((context?.koreanWeights?.[id] || 0)<4) continue;
        best=Math.max(best,cosine(koreanData.subarray(id*dimension,(id+1)*dimension),raw));
      }
      return best;
    }
    const modernTerm=Math.max(termSimilarity(first.koreanIds,rawB),termSimilarity(second.koreanIds,rawA));
    return {
      englishMax:word.best,englishMean:word.mean,englishKnown:Boolean(first.english.length&&second.english.length),
      englishDirect:Boolean(terms?.[a]&&terms?.[b]),
      enDefinition:definition.best,enDefinitionMean:definition.mean,enCross:cross,
      enContextKnown:Boolean(first.definitions.length&&second.definitions.length),koDefinition:korean.best,koDefinitionMean:korean.mean,
      koContextKnown:Boolean(first.korean.length&&second.korean.length),modernCross,modernTerm
    };
  }
  return compare;
}
