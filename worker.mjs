import { createGame } from './engine.mjs';

const DATA_VERSION = 'v3-20261222';
let game, initialization;

async function asset(name, format) {
  const url = new URL(`./data/${name}`, import.meta.url);
  url.searchParams.set('v', DATA_VERSION);
  let cache;
  try { cache = await caches.open(`hidden-word-model-${DATA_VERSION}`); } catch { /* storage disabled */ }
  let response = cache ? await cache.match(url.href) : null;
  if (!response) {
    response = await fetch(url);
    if (!response.ok) throw Error(`모델 파일 다운로드 실패: ${name}`);
    if (cache) {
      try { await cache.put(url.href, response.clone()); } catch { /* site can still play without permanent cache */ }
    }
  }
  if (name.endsWith('.gz')) response = new Response(response.body.pipeThrough(new DecompressionStream('gzip')));
  return format === 'json' ? response.json() : format === 'text' ? response.text() : response.arrayBuffer();
}

async function initialize(previous) {
  self.postMessage({ progress: '단어 벡터와 사전을 다운로드하고 있습니다. 잠시 기다려 주세요.' });
  const [model, binary, dictionary, nouns, nounWords, englishTerms, englishBinary, senseContext, usageData] = await Promise.all([
    asset('model.json.gz', 'json'), asset('vectors.bin.gz', 'buffer'),
    asset('lexicon.json.gz', 'json'), asset('nouns.txt', 'text'), asset('noun-index.json.gz', 'json'),
    asset('english-terms.json.gz','json'), asset('numberbatch-context.bin.gz','buffer'), asset('sense-context.json.gz','json'), asset('usage-associations.json.gz','json')
  ]);
  self.postMessage({ progress: '어휘 관계와 유사도 모델을 불러오는 중입니다.' });
  game = createGame({model, vectorData: new Float32Array(binary), dictionary, curated: nouns.trim().split(/\s+/), nounWords, englishTerms, englishData:new Int8Array(englishBinary), senseContext, usageData, previous});
}
let requests = Promise.resolve();
self.addEventListener('message', event => {
  requests = requests.then(async () => {
    const {id, type, payload} = event.data;
    try {
      if (type === 'init') {
        initialization ||= initialize(payload?.previous);
        await initialization;
      } else if (type === 'action') {
        if (!game) throw Error('모델을 먼저 불러와 주세요.');
        game.action(payload.action, payload);
      } else throw Error('잘못된 요청입니다.');
      self.postMessage({id, result: game.view(), snapshot: game.snapshot()});
    } catch (error) { self.postMessage({id, error: error.message}); }
  });
});
