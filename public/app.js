'use strict';

const app = document.querySelector('#app');
const webMode = document.body.dataset.runtime === 'web';
const storageKey = 'am-eo.hidden-word.game-v3';
const key = location.pathname.split('/').at(-1);
const auth = { Authorization: `Bearer ${key}` };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const scoreText = score => score === 100 ? '100' : score.toFixed(1);
let state, busy = false, toastTimeout;
let worker, sequence = 0;
const pending = new Map();

function createWorker() {
  worker = new Worker(new URL('./worker.mjs', location.href), {type: 'module'});
  worker.onmessage = event => {
    const message = event.data;
    if (message.progress) {
      const loading = app.querySelector('.loading p');
      if (loading) loading.textContent = message.progress;
      return;
    }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) { request.reject(Error(message.error)); return; }
    try { localStorage.setItem(storageKey, JSON.stringify(message.snapshot)); } catch { /* private mode or storage full */ }
    request.resolve(message.result);
  };
  worker.onerror = () => {
    for (const request of pending.values()) request.reject(Error('브라우저 모델 실행에 실패했습니다.'));
    pending.clear();
  };
}
function workerRequest(type, payload) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, {resolve, reject});
    worker.postMessage({id, type, payload});
  });
}

function notify(message) {
  const toast = document.querySelector('#toast');
  toast.textContent = message; toast.classList.add('show');
  clearTimeout(toastTimeout); toastTimeout = setTimeout(() => toast.classList.remove('show'), 4200);
}
async function api(action, payload = {}) {
  if (busy) return;
  busy = true;
  try {
    if (webMode) state = await workerRequest('action', {action, ...payload});
    else {
      const response = await fetch('/api/action', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...payload }) });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || '요청 실패');
      state = result;
    }
    render();
    if (action === 'hint' && state.phase === 'playing') document.querySelector('#hint-input')?.focus();
  } catch (error) { notify(error.message); } finally { busy = false; }
}
async function load() {
  try {
    if (webMode) {
      if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
      createWorker();
      let previous = null;
      try { previous = JSON.parse(localStorage.getItem(storageKey)); } catch { /* invalid or unavailable storage */ }
      state = await workerRequest('init', {previous});
    } else {
      const response = await fetch('/api/state', { headers: auth, cache: 'no-store' });
      if (!response.ok) throw Error('서버 연결 실패');
      state = await response.json();
    }
    render();
  } catch (error) { app.innerHTML = `<div class="empty">게임을 불러오지 못했습니다.<br>${esc(error.message)}<br>잠시 후 새로고침해 주세요.</div>`; }
}
const source = `<details class="source"><summary>유사도 계산 및 데이터 출처</summary><p>fastText 한국어 단어 벡터의 문맥적 유사도와 국립국어원 우리말샘의 뜻풀이·비슷한말·반대말·상위어·하위어 관계를 함께 계산합니다. 동일 단어는 100%, 나머지는 최대 99.9%입니다. 방송 모델과 수치에 차이가 있을 수 있습니다.</p><p><a href="https://fasttext.cc/docs/en/crawl-vectors.html" target="_blank" rel="noopener noreferrer">fastText 공식 데이터</a> · <a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener noreferrer">CC BY-SA 3.0</a></p><p><a href="https://opendict.korean.go.kr/" target="_blank" rel="noopener noreferrer">국립국어원 우리말샘</a> · <a href="https://github.com/spellcheck-ko/korean-dict-nikl" target="_blank" rel="noopener noreferrer">공개 데이터 사본</a> · <a href="https://creativecommons.org/licenses/by-sa/2.0/kr/" target="_blank" rel="noopener noreferrer">CC BY-SA 2.0 KR</a></p></details>`;
const rule = `<section class="panel rules-panel"><h2>힌트 규칙</h2><div class="rule-box"><strong>3회</strong><span>기본 힌트 횟수</span></div><div class="rule-box"><strong>+1회</strong><span>세 번 모두 95% 미만이면 추가 기회</span></div><div class="rule-box"><strong>95%</strong><span>이상 도달 즉시 힌트 종료</span></div></section>`;

function choosing() {
  return `<div class="page-title"><div><h1 class="title">숨은 단어 선택</h1><p class="sub">후보 5개 중 하나를 선택하거나 직접 정답을 입력하세요.</p></div></div><div class="simple-grid"><section class="panel"><div class="panel-heading"><h2>정답 후보 단어</h2><button class="outline" data-action="draw" ${state.model ? '' : 'disabled'}>↻ 재추첨</button></div><div class="candidate-list">${state.candidates.map(word => `<button class="candidate" data-action="choose" data-word="${esc(word)}">${esc(word)}</button>`).join('')}</div><h2>직접 입력</h2><form id="answer-form" class="form-line"><input type="text" id="answer-input" required maxlength="20" autocomplete="off" placeholder="한국어 정답 단어 입력" aria-label="정답 직접 입력"><button class="primary" type="submit" ${state.model ? '' : 'disabled'}>정답 확정</button></form><div class="selection-footer"><span>사용한 정답 ${state.usedCount}개</span>${state.usedCount ? '<button class="text-button" data-action="new-game">사용 기록 초기화</button>' : ''}</div></section>${rule}</div>${state.model ? `<p class="model-status"><b>● 모델 준비 완료</b>　벡터 ${state.model.count.toLocaleString()}개 · 사전 ${state.model.lexicon.words.toLocaleString()}개 · 관계 ${state.model.lexicon.relations.toLocaleString()}개</p>` : '<p class="model-status">단어 벡터 및 어휘 관계 파일을 준비한 후 서버를 다시 시작해 주세요.</p>'}${source}`;
}
function hints() {
  if (!state.hints.length) return '<div class="empty">힌트 단어를 입력하면 유사도가 표시됩니다.</div>';
  return `<div class="hint-list">${state.hints.map((h, index) => {
    const hue = Math.round(h.score * 1.2);
    return `<article class="hint-row ${h.score >= 95 ? 'hot' : ''}" style="--score:hsl(${hue},72%,65%);--width:${h.score}%"><div><div class="hint-line"><span class="hint-word"><span class="hint-index">${index + 1}.</span> ${esc(h.word)}</span><span class="hint-score">${scoreText(h.score)}<span>%</span></span></div><div class="score-track"><div class="score-fill"></div></div>${h.score === 100 ? '<div class="hint-state">정답 일치</div>' : h.score >= state.endScore ? '<div class="hint-state"><span class="visible">종료 기준 도달</span></div>' : ''}</div></article>`;
  }).join('')}</div>`;
}
function scorePanel() {
  const finished = state.phase === 'finished';
  const reached = state.best >= state.endScore;
  return `<section class="panel result-card"><div class="panel-heading"><span class="section-label">최고 유사도</span><span class="count">${finished ? '힌트 종료' : '진행 중'}</span></div><div class="big-score ${reached ? 'reached' : ''}">${state.best === null ? '—' : scoreText(state.best)}${state.best === null ? '' : '<span>%</span>'}</div><div class="track score-large"><div class="timer-fill" style="width:${state.best ?? 0}%"></div></div><div class="attempts" aria-label="사용한 힌트 횟수">${Array.from({length: state.limit}, (_, i) => `<div class="attempt ${i < state.hints.length ? 'used' : ''} ${i >= state.baseLimit ? 'bonus' : ''}">${i >= state.baseLimit ? '+' : i + 1}</div>`).join('')}</div><div class="attempt-caption">${state.hints.length} / ${state.limit}회 사용 · ${state.remainingHints}회 남음</div>${state.bonus ? '<div class="bonus-note">추가 기회 1회 활성화</div>' : ''}</section>`;
}
function playing() {
  const finished = state.phase === 'finished';
  const reached = state.best >= state.endScore;
  return `<div class="page-title"><div><h1 class="title">${finished ? '힌트 종료' : '힌트 유사도 계산'}</h1><p class="sub">${finished ? reached ? '95% 이상에 도달했습니다.' : '추가 기회까지 모두 사용했습니다.' : '정답과 힌트 단어의 유사도를 확인하세요.'}</p></div><button class="${finished ? 'primary' : 'outline'}" data-action="next">다음 단어 선택 →</button></div><div class="simple-grid"><div class="stack"><section class="panel"><div class="panel-heading"><h2>힌트 기록</h2><span class="count">${state.remainingHints}회 남음</span></div>${finished ? `<div class="end-notice ${reached ? 'success' : ''}">${reached ? '✓ 95% 이상 도달 · 힌트가 종료되었습니다.' : '힌트 4회 소진 · 가장 높은 유사도입니다.'}</div>` : `<form id="hint-form" class="form-line hint-input"><input id="hint-input" type="text" autocomplete="off" maxlength="20" required placeholder="힌트 단어 입력" aria-label="힌트 단어"><button class="primary" type="submit">유사도 계산</button></form>`}${hints()}</section></div><aside class="stack"><section class="panel secret"><div class="panel-heading"><span class="section-label">선택한 정답</span></div><div class="answer-word">${esc(state.answer)}</div></section>${scorePanel()}</aside></div>${source}`;
}
function render() { app.innerHTML = state.phase === 'choosing' ? choosing() : playing(); }

app.addEventListener('click', event => {
  const b = event.target.closest('button[data-action]');
  if (!b || b.disabled) return;
  if (b.dataset.action === 'new-game' && !confirm('이전에 사용한 정답 기록을 초기화할까요?')) return;
  if (b.dataset.action === 'next' && state.phase === 'playing' && !confirm('현재 힌트 진행을 종료하고 다음 단어를 선택할까요?')) return;
  api(b.dataset.action, { word: b.dataset.word });
});
app.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  if (form.id === 'answer-form') api('choose', { word: form.querySelector('input').value });
  if (form.id === 'hint-form') api('hint', { word: form.querySelector('input').value });
});
document.querySelector('#fullscreen').addEventListener('click', async () => {
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
  catch { notify('브라우저의 전체 화면 기능을 사용해 주세요.'); }
});
load();
