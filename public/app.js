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
  const submit = app.querySelector(action === 'hint' ? '#hint-form button' : action === 'guess' ? '#guess-form button' : '#none');
  if (submit) { submit.disabled = true; submit.textContent = '계산 중…'; }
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
  } catch (error) { notify(error.message); if (submit?.isConnected) {submit.disabled = false; submit.textContent = action === 'hint' ? '유사도 계산' : '정답 판정';} } finally { busy = false; }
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
const source = `<details class="source"><summary>유사도 계산 및 데이터 출처</summary><p>fastText 한국어 단어 벡터의 문맥적 유사도와 국립국어원 우리말샘의 뜻풀이·비슷한말·반대말·상위어·하위어 관계를 함께 계산합니다. 한국어기초사전의 영어 대역어와 ConceptNet 의미 벡터를 추가하여 방송 공개 기록 74개 조합으로 점수를 보정했습니다. 현대 뜻풀이와 두 단어 주변의 가까운 어휘도 비교하여 의미 관계가 부족한 경우 낮게 계산합니다. 한국어기초사전의 실제 사용 용례에서 집계한 공기 관계를 이용하여 장소와 활동, 도구와 용도의 간접 연관성도 반영합니다. 동일 단어는 100%, 나머지는 최대 99.9%입니다. 방송 모델과 수치에 차이가 있을 수 있습니다.</p><p><a href="https://fasttext.cc/docs/en/crawl-vectors.html" target="_blank" rel="noopener noreferrer">fastText 공식 데이터</a> · <a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener noreferrer">CC BY-SA 3.0</a></p><p><a href="https://opendict.korean.go.kr/" target="_blank" rel="noopener noreferrer">국립국어원 우리말샘</a> · <a href="https://github.com/spellcheck-ko/korean-dict-nikl" target="_blank" rel="noopener noreferrer">공개 데이터 사본</a> · <a href="https://creativecommons.org/licenses/by-sa/2.0/kr/" target="_blank" rel="noopener noreferrer">CC BY-SA 2.0 KR</a></p><p><a href="https://krdict.korean.go.kr/" target="_blank" rel="noopener noreferrer">국립국어원 한국어기초사전</a> · <a href="https://github.com/commonsense/conceptnet-numberbatch" target="_blank" rel="noopener noreferrer">ConceptNet Numberbatch 19.08</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a></p><p><a href="https://github.com/gamjadough/hidden-word/blob/main/broadcast-comparison.csv" target="_blank" rel="noopener noreferrer">방송 적합도 74개 비교표</a></p></details>`;
const defaultSettings = {mode:'broadcast',hintSeconds:900,guessSeconds:300,hintLimit:10,maxStages:3};
const getSettings = () => ({...defaultSettings,...state.settings});
function durationText(seconds) {
  const min = Math.floor(seconds/60), sec = seconds%60;
  return [min ? min+'분' : '', sec ? sec+'초' : ''].filter(Boolean).join(' ') || '0초';
}
function rulePanel() {
  const {mode,hintSeconds,guessSeconds,hintLimit,maxStages}=getSettings();
  const heading = mode === 'broadcast' ? '방송 힌트 규칙' : mode === 'school' ? '학교용 빠른 진행 규칙' : '직접 설정한 진행 규칙';
  return `<section class="panel rules-panel"><h2>${heading}</h2><div class="rule-box"><strong>${hintLimit}개</strong><span>차수마다 최대 힌트 · ${durationText(hintSeconds)}</span></div><div class="rule-box"><strong>95%</strong><span>이상 도달 즉시 정답 추리로 전환</span></div><div class="rule-box"><strong>${durationText(guessSeconds)}</strong><span>정답 유추 · 정답자가 없으면 최대 ${maxStages}차까지</span></div><p class="sub">${hintLimit}개 또는 시간 제한 내에 95%에 도달하지 못하면 모델의 가장 가까운 미사용 명사 후보가 자동 공개됩니다.</p></section>`;
}
function durationFields(name,label,seconds) {
  return `<fieldset class="duration-field"><legend>${label}</legend><div class="duration-inputs"><label><input name="${name}Min" type="number" min="0" step="1" required value="${Math.floor(seconds/60)}" aria-label="${label} 분">분</label><label><input name="${name}Sec" type="number" min="0" max="59" step="1" required value="${seconds%60}" aria-label="${label} 초">초</label></div></fieldset>`;
}
function countField(name,label,value,unit) {
  return `<fieldset class="duration-field"><legend>${label}</legend><div class="count-input"><label><input name="${name}" type="number" min="1" step="1" required value="${value}" aria-label="${label}">${unit}</label></div></fieldset>`;
}
function settingsPanel() {
  const settings=getSettings();
  return `<section class="panel settings-panel"><div class="panel-heading"><h2>진행 설정</h2><span class="count">${settings.mode === 'school' ? '학교용 빠른 모드' : settings.mode === 'broadcast' ? '방송 모드' : '직접 설정'}</span></div><div class="mode-options" aria-label="진행 모드"><button class="mode-option" data-action="settings" data-mode="broadcast" aria-pressed="${settings.mode==='broadcast'}"><strong>방송 모드</strong><span>힌트 15분 · 추리 5분</span></button><button class="mode-option" data-action="settings" data-mode="school" aria-pressed="${settings.mode==='school'}"><strong>학교용 빠른 모드</strong><span>힌트 5분 · 추리 1분</span></button></div><form id="settings-form"><div class="time-settings">${durationFields('hint','힌트 제시 시간',settings.hintSeconds)}${durationFields('guess','정답 유추 시간',settings.guessSeconds)}</div><div class="limit-settings">${countField('hintLimit','최대 힌트 횟수',settings.hintLimit,'개')}${countField('maxStages','최대 추리 차수',settings.maxStages,'차')}</div><div class="settings-footer"><span class="sub">시간, 힌트 횟수, 추리 차수를 직접 변경할 수 있습니다.</span><button class="outline" type="submit">설정 적용</button></div></form><div class="selection-footer"><span>사용한 정답 ${state.usedCount}개</span>${state.usedCount ? '<button class="text-button" data-action="new-game">사용 기록 초기화</button>' : ''}</div></section>`;
}
function choosing() {
  return `<div class="page-title"><div><h1 class="title">숨은 단어 선택</h1><p class="sub">후보 5개 중 하나를 선택하거나 직접 정답을 입력하세요.</p></div></div><div class="simple-grid"><div class="stack">${settingsPanel()}${rulePanel()}</div><aside class="stack secret-stack"><section class="panel secret secret-slot selection-card"><div class="panel-heading"><span class="section-label">정답 후보 단어</span><button class="outline compact-button" data-action="draw" ${state.model ? '' : 'disabled'}>↻ 재추첨</button></div><div class="candidate-list">${state.candidates.map(word => `<button class="candidate" data-action="choose" data-word="${esc(word)}">${esc(word)}</button>`).join('')}</div><form id="answer-form" class="form-line"><input type="text" id="answer-input" required maxlength="20" autocomplete="off" placeholder="정답 직접 입력" aria-label="정답 직접 입력"><button class="primary" type="submit" ${state.model ? '' : 'disabled'}>정답 확정</button></form></section></aside></div>${state.model ? `<p class="model-status"><b>● 모델 준비 완료</b>　벡터 ${state.model.count.toLocaleString()}개 · 사전 ${state.model.lexicon.words.toLocaleString()}개 · 관계 ${state.model.lexicon.relations.toLocaleString()}개</p>` : '<p class="model-status">단어 벡터 및 어휘 관계 파일을 준비한 후 서버를 다시 시작해 주세요.</p>'}${source}`;
}
function readGameSettings() {
  const form=document.querySelector('#settings-form');
  if (!form) return null;
  if (!form.reportValidity()) throw Error('제한 시간을 확인해 주세요.');
  const value=name=>Number(form.elements.namedItem(name).value);
  const settings={hintSeconds:value('hintMin')*60+value('hintSec'),guessSeconds:value('guessMin')*60+value('guessSec'),hintLimit:value('hintLimit'),maxStages:value('maxStages')};
  if (settings.hintSeconds < 1 || settings.guessSeconds < 1) throw Error('각 제한 시간을 1초 이상 입력해 주세요.');
  if (!Number.isSafeInteger(settings.hintLimit) || settings.hintLimit<1 || !Number.isSafeInteger(settings.maxStages) || settings.maxStages<1) throw Error('최대 힌트 횟수와 추리 차수는 1 이상의 정수로 입력해 주세요.');
  return settings;
}
function withGameSettings(payload={}) {
  return {...payload,settings:readGameSettings()};
}
function hints() {
  if (!state.hints.length) return '<div class="empty">힌트 단어를 입력하면 유사도가 표시됩니다.</div>';
  return Array.from({length:state.stage}, (_, i) => i+1).map(stage => {
    const entries = state.hints.filter(h => h.stage === stage);
    if (!entries.length) return '';
    return `<div class="hint-group"><h3>${stage}차 힌트</h3><div class="hint-list">${entries.map((h,index) => {
      const hue = Math.round(h.score * 1.2);
      return `<article class="hint-row ${h.score >= 95 ? 'hot' : ''}" style="--score:hsl(${hue},72%,65%);--width:${h.score}%"><div><div class="hint-line"><span class="hint-word"><span class="hint-index">${h.automatic ? '자동' : index+1+'.'}</span> ${esc(h.word)}</span><span class="hint-score">${scoreText(h.score)}<span>%</span></span></div><div class="score-track"><div class="score-fill"></div></div>${h.automatic ? '<div class="hint-state"><span class="visible">모델 자동 공개</span></div>' : h.score >= state.endScore ? '<div class="hint-state"><span class="visible">종료 기준 도달</span></div>' : ''}</div></article>`;
    }).join('')}</div></div>`;
  }).join('');
}
function attemptsPanel() {
  if (state.limit > 30) {
    const percent=Math.min(100,state.submitted/state.limit*100);
    return `<div class="track attempt-progress" role="progressbar" aria-label="사용한 힌트 횟수" aria-valuemin="0" aria-valuemax="${state.limit}" aria-valuenow="${state.submitted}"><div class="timer-fill" style="width:${percent}%"></div></div>`;
  }
  return `<div class="attempts" aria-label="사용한 힌트 횟수">${Array.from({length:state.limit},(_,i)=>`<div class="attempt ${i<state.submitted?'used':''}">${i+1}</div>`).join('')}</div>`;
}
function scorePanel() {
  const reached = state.best >= state.endScore;
  return `<section class="panel result-card"><div class="panel-heading"><span class="section-label">${state.stage}차 최고 유사도</span><span class="count">${state.phase === 'playing' ? '진행 중' : '힌트 종료'}</span></div><div class="big-score ${reached ? 'reached' : ''}">${state.best === null ? '—' : scoreText(state.best)}${state.best === null ? '' : '<span>%</span>'}</div><div class="track score-large"><div class="timer-fill" style="width:${state.best ?? 0}%"></div></div>${attemptsPanel()}<div class="attempt-caption">${state.submitted} / ${state.limit}개 제시</div></section>`;
}
function clockText() {
  const seconds = Math.ceil(Math.max(0, state.deadline - Date.now()) / 1000);
  return `${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
}
function timerPanel() {
  if (!state.deadline) return '';
  return `<section class="panel clock-panel"><div class="panel-heading"><span class="section-label">${state.phase === 'playing' ? '힌트 제시 제한 시간' : '정답 유추 제한 시간'}</span><span class="count">${durationText(state.phase === 'playing' ? getSettings().hintSeconds : getSettings().guessSeconds)}</span></div><div id="countdown" class="clock-number">${clockText()}</div><p id="clock-note" class="sub">${state.phase === 'guessing' ? '모두의 답안을 동시에 공개하세요.' : '시간이 끝나면 자동 힌트가 공개됩니다.'}</p></section>`;
}
function guessPanel() {
  const reason = {threshold:'95% 이상 도달 · 힌트 제시 종료',limit:`${state.limit}개 제한 도달 · 자동 힌트 공개`,timeout:'제한 시간 종료 · 자동 힌트 공개'}[state.hintOutcome];
  const guesses = state.guesses.filter(item => item.stage === state.stage);
  return `<section class="panel"><div class="end-notice success">${reason || '힌트 제시 종료'}</div><h2>정답 유추</h2><p class="sub">참가자가 제출한 답안을 확인하세요. 정답 판정을 입력하거나 정답자 유무를 직접 선택할 수 있습니다.</p><form id="guess-form" class="form-line guess-form"><input type="text" maxlength="20" required aria-label="추리한 단어" placeholder="추리한 단어 입력" autocomplete="off"><button class="outline" type="submit">정답 판정</button></form>${guesses.length ? `<div class="guess-list">${guesses.map(g=>`<span class="guess-chip">${esc(g.word)} · ${g.correct ? '정답' : '오답'}</span>`).join('')}</div>` : ''}<div class="guess-actions"><button class="primary" data-action="guess-result" data-correct="true">정답자 있음 · 종료</button><button class="outline" data-action="guess-result" data-correct="false">정답자 없음 · ${state.stage < (state.maxStages ?? getSettings().maxStages) ? '다음 차수' : '종료'}</button></div></section>`;
}
function playing() {
  const finished = state.phase === 'finished', guessing = state.phase === 'guessing';
  const heading = finished ? '문제 종료' : guessing ? `${state.stage}차 정답 유추` : `${state.stage}차 힌트 제시`;
  const description = finished ? (state.result === 'correct' ? '정답자가 나와 현재 문제가 종료되었습니다.' : `${state.maxStages ?? getSettings().maxStages}차까지 정답자가 없어 현재 문제가 종료되었습니다.`) : guessing ? `${durationText(getSettings().guessSeconds)} 동안 참가자들이 숨은 단어를 추리합니다.` : '명사형 힌트를 제시하세요. 95% 이상이면 정답 유추 단계로 넘어갑니다.';
  return `<div class="page-title"><div><h1 class="title">${heading}</h1><p class="sub">${description}</p></div>${finished ? '<button class="primary" data-action="next">다음 단어 선택 →</button>' : ''}</div><div class="simple-grid"><div class="stack">${guessing ? guessPanel() : ''}<section class="panel"><div class="panel-heading"><h2>힌트 기록</h2><span class="count">${state.phase === 'playing' ? state.remainingHints+'개 남음' : '공개된 힌트'}</span></div>${state.phase === 'playing' ? '<form id="hint-form" class="form-line hint-input"><input id="hint-input" type="text" autocomplete="off" maxlength="20" required placeholder="힌트 단어 입력" aria-label="힌트 단어"><button class="primary" type="submit">유사도 계산</button></form>' : ''}${hints()}</section></div><aside class="stack secret-stack"><section class="panel secret secret-slot"><div class="panel-heading"><span class="section-label">선택한 정답</span></div><div class="answer-word">${esc(state.answer)}</div></section>${timerPanel()}${scorePanel()}</aside></div>${source}`;
}
function render() { app.innerHTML = state.phase === 'choosing' ? choosing() : playing(); }

app.addEventListener('click', event => {
  const b = event.target.closest('button[data-action]');
  if (!b || b.disabled) return;
  if (b.dataset.action === 'new-game' && !confirm('이전에 사용한 정답 기록을 초기화할까요?')) return;
  try {
    const action=b.dataset.action;
    if (action === 'settings') return api(action,{mode:b.dataset.mode});
    const payload={word:b.dataset.word,...(b.dataset.correct===undefined ? {} : {correct:b.dataset.correct==='true'})};
    if (state.phase==='choosing' && ['choose','draw','new-game'].includes(action)) return api(action,withGameSettings(payload));
    api(action,payload);
  } catch(error) {notify(error.message);}
});
app.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  try {
    if (form.id === 'settings-form') api('settings',{mode:'custom',...readGameSettings()});
    if (form.id === 'answer-form') api('choose',withGameSettings({word:form.querySelector('input').value}));
  } catch(error) {notify(error.message);}
  if (form.id === 'hint-form') api('hint', { word: form.querySelector('input').value });
  if (form.id === 'guess-form') api('guess', { word: form.querySelector('input').value });
});
document.querySelector('#fullscreen').addEventListener('click', async () => {
  try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); }
  catch { notify('브라우저의 전체 화면 기능을 사용해 주세요.'); }
});
load();
setInterval(() => {
  if (!state?.deadline) return;
  const clock = document.querySelector('#countdown');
  if (clock) clock.textContent = clockText();
  if (Date.now() >= state.deadline) {
    if (state.phase === 'playing' && !busy) {
      const note = document.querySelector('#clock-note');
      if (note) note.textContent = '시간 종료 · 자동 힌트를 계산하는 중입니다.';
      api('tick');
    } else if (state.phase === 'guessing') {
      const note = document.querySelector('#clock-note');
      if (note) note.textContent = '정답 유추 종료 · 답안을 공개하고 정답자 여부를 확인하세요.';
    }
  }
},250);
