export function createEnglishSemantics(terms, data) {
  const dimension = 300;
  const cache = new Map();
  function vectors(word) {
    if (cache.has(word)) return cache.get(word);
    const groups = terms?.[word] || [];
    const result = [];
    for (const ids of groups) {
      const vector = new Float32Array(dimension);
      for (const id of ids) {
        const offset = id * dimension;
        let norm = 0;
        for (let i = 0; i < dimension; i++) norm += data[offset+i] ** 2;
        if (!norm) continue;
        norm = Math.sqrt(norm);
        for (let i = 0; i < dimension; i++) vector[i] += data[offset+i] / norm;
      }
      const norm = Math.hypot(...vector);
      if (norm) {
        for (let i = 0; i < dimension; i++) vector[i] /= norm;
        result.push(vector);
      }
    }
    if (cache.size >= 1024) cache.delete(cache.keys().next().value);
    cache.set(word, result);
    return result;
  }
  return (a,b) => {
    const first = vectors(a), second = vectors(b);
    let englishMax = -1, sum = 0;
    for (const left of first) for (const right of second) {
      let cosine = 0;
      for (let i = 0; i < dimension; i++) cosine += left[i] * right[i];
      englishMax = Math.max(englishMax,cosine);
      sum += cosine;
    }
    const count = first.length * second.length;
    return {englishMax: Math.max(0, Math.min(1,englishMax)), englishMean: count ? Math.max(0,sum/count) : 0, englishKnown: Boolean(count)};
  };
}
