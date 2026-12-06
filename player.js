import { createQuizEngine, calcPoints } from './quiz-net.js';
import { SoundFX, launchGoldConfetti } from './quiz-fx.js';

const CFG = window.QUIZ_CONFIG;
const SHAPES = ['▲', '◆', '●', '■'];
const NUMS = ['①', '②', '③', '④'];
const $ = (s) => document.querySelector(s);
const RESUME_KEY = 'pad_quiz_player_resume_v1';

const engine = createQuizEngine();

const state = {
  code: '',
  player: null,
  session: null,
  questions: CFG.QUESTIONS,
  lastPhaseKey: '',
  answeredQ: -1,
  pickedChoice: -1,
  qLocalOpenedAt: 0,
  timerId: null,
  unsub: null,
  selectedCompany: '',
};

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('is-shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-shown'), 2400);
}

function showView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('is-active', v.id === `p-view-${name}`));
  $('#p-status-bar').style.display = name === 'join' ? 'none' : 'flex';
}

function clearTimer() {
  if (state.timerId) { clearInterval(state.timerId); state.timerId = null; }
}

function saveResume() {
  if (!state.player || !state.code) return;
  localStorage.setItem(RESUME_KEY, JSON.stringify({ code: state.code, player: state.player }));
}

function clearResume() {
  localStorage.removeItem(RESUME_KEY);
}

/* ---------- 1. Partner Quick Chips ---------- */
function renderPartnerChips() {
  const box = $('#partner-chips');
  box.replaceChildren(...CFG.PARTNERS.map((p) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'partner-chip';
    btn.textContent = p;
    btn.addEventListener('click', () => {
      state.selectedCompany = p;
      box.querySelectorAll('.partner-chip').forEach((c) => c.classList.toggle('is-selected', c === btn));
      const inp = $('#input-nick');
      const cur = inp.value.trim();
      const suffix = cur.includes('_') ? cur.split('_').slice(1).join('_') : cur;
      inp.value = `${p}_${suffix}`;
      inp.focus();
    });
    return btn;
  }));
}

/* ---------- 2. Join Flow ---------- */
async function handleJoin(ev) {
  ev.preventDefault();
  $('#join-error').textContent = '';
  const code = $('#input-pin').value.trim();
  const nick = $('#input-nick').value.trim();
  if (!/^\d{6}$/.test(code)) {
    $('#join-error').textContent = '6자리 숫자 입장 PIN을 입력해 주세요.';
    return;
  }
  if (!nick) {
    $('#join-error').textContent = '닉네임(회사명_성함)을 입력해 주세요.';
    return;
  }

  const btn = $('#btn-join');
  btn.disabled = true;
  try {
    const player = await engine.joinPlayer(code, { nickname: nick, company: state.selectedCompany });
    state.code = code;
    state.player = player;
    saveResume();
    enterSession();
    SoundFX.join();
  } catch (e) {
    $('#join-error').textContent = e.message || '입장에 실패했습니다. PIN 번호를 확인해 주세요.';
  } finally {
    btn.disabled = false;
  }
}

function enterSession() {
  $('#p-bar-name').textContent = `${state.player.avatar || '✨'} ${state.player.nickname}`;
  $('#p-bar-score').textContent = String(state.player.score || 0);
  $('#p-wait-avatar').textContent = state.player.avatar || '✨';
  $('#p-wait-nick').textContent = state.player.nickname;

  if (state.unsub) state.unsub();
  state.unsub = engine.subscribe(state.code, syncFromHost);
  syncFromHost();
}

/* ---------- 3. Sync State Machine from Host ---------- */
async function syncFromHost() {
  if (!state.code || !state.player) return;
  try {
    const sess = await engine.getSession(state.code);
    if (!sess) return;
    state.session = sess;
    if (Array.isArray(sess.questions_json) && sess.questions_json.length) {
      state.questions = sess.questions_json;
    }

    const phaseKey = `${sess.phase}:${sess.q_index}`;
    if (phaseKey === state.lastPhaseKey) return;
    state.lastPhaseKey = phaseKey;

    if (sess.phase === 'lobby') {
      clearTimer();
      showView('waiting');
    } else if (sess.phase === 'question') {
      renderQuestionPlay(sess);
    } else if (sess.phase === 'reveal' || sess.phase === 'leaderboard') {
      clearTimer();
      await renderRoundResult(sess);
    } else if (sess.phase === 'podium') {
      clearTimer();
      await renderFinalCard();
    }
  } catch (e) {
    console.error('Player sync error', e);
  }
}

function renderQuestionPlay(sess) {
  clearTimer();
  const idx = sess.q_index;
  const q = state.questions[idx] || CFG.QUESTIONS[idx];
  const durationSec = sess.q_duration_sec || q.timeSec || CFG.DEFAULT_TIME_SEC;
  state.qLocalOpenedAt = Date.now();
  const alreadySubmitted = state.answeredQ === idx;

  $('#p-q-num').textContent = `Q${idx + 1} / ${state.questions.length}`;
  $('#p-q-text').textContent = q.question;
  const pImgWrap = $('#p-q-img-wrap');
  const pImg = $('#p-q-img');
  const qImgSrc = (q.questionImage || q.image || '').trim();
  if (qImgSrc) {
    pImg.src = qImgSrc;
    pImgWrap.style.display = 'flex';
  } else {
    pImg.removeAttribute('src');
    pImgWrap.style.display = 'none';
  }
  $('#p-submit-status').textContent = alreadySubmitted ? '답안 제출 완료! 정답 공개를 기다려 주세요 ✨' : '';
  $('#p-timer-fill').classList.remove('is-urgent');
  $('#p-timer-fill').style.width = '100%';

  const box = $('#p-choices');
  box.replaceChildren(...q.choices.map((txt, ci) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mobile-opt-btn';
    btn.dataset.idx = String(ci);
    if (alreadySubmitted) {
      btn.disabled = true;
      btn.classList.add(ci === state.pickedChoice ? 'is-picked' : 'is-dimmed');
    }
    btn.innerHTML = `<span class="choice-shape" aria-hidden="true">${SHAPES[ci]}</span><span>${NUMS[ci]} ${escapeHtml(txt)}</span>`;
    btn.addEventListener('click', () => submitChoice(idx, ci, q, durationSec));
    return btn;
  }));

  showView('play');

  const startedMs = sess.q_started_at ? Date.parse(sess.q_started_at) : state.qLocalOpenedAt;
  const refStart = Number.isFinite(startedMs) && Math.abs(Date.now() - startedMs) < 30000 ? startedMs : state.qLocalOpenedAt;

  state.timerId = setInterval(() => {
    const elapsed = (Date.now() - refStart) / 1000;
    const remain = Math.max(0, durationSec - elapsed);
    $('#p-q-timer').textContent = `${Math.ceil(remain)}초`;
    $('#p-timer-fill').style.width = `${Math.max(0, (remain / durationSec) * 100)}%`;
    $('#p-timer-fill').classList.toggle('is-urgent', remain <= 5 && remain > 0);
    if (remain <= 0) {
      clearTimer();
      box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      if (state.answeredQ !== idx) {
        $('#p-submit-status').textContent = '시간이 종료되었습니다! 정답을 확인해 주세요.';
      }
    }
  }, 150);
}

async function submitChoice(qIndex, choiceIdx, q, durationSec) {
  if (state.answeredQ === qIndex) return;
  state.answeredQ = qIndex;
  state.pickedChoice = choiceIdx;

  const buttons = document.querySelectorAll('#p-choices .mobile-opt-btn');
  buttons.forEach((b) => {
    b.disabled = true;
    b.classList.add(Number(b.dataset.idx) === choiceIdx ? 'is-picked' : 'is-dimmed');
  });

  SoundFX.lock();
  const elapsedMs = Math.max(200, Date.now() - state.qLocalOpenedAt);
  const isCorrect = choiceIdx === q.answer;
  const { points } = calcPoints(isCorrect, elapsedMs, durationSec, state.player.streak || 0);
  $('#p-submit-status').textContent = `답안 제출 완료! (${(elapsedMs / 1000).toFixed(2)}초) 정답 공개 대기 중...`;

  try {
    await engine.submitAnswer(state.code, {
      qIndex,
      playerId: state.player.id,
      choice: choiceIdx,
      isCorrect,
      elapsedMs,
      points,
    });
  } catch (e) {
    console.error(e);
    toast('전송 재시도 중...');
  }
}

async function renderRoundResult(sess) {
  const q = state.questions[sess.q_index] || CFG.QUESTIONS[sess.q_index];
  const players = await engine.getPlayers(state.code);
  const myIdx = players.findIndex((p) => p.id === state.player.id);
  const me = myIdx >= 0 ? players[myIdx] : state.player;
  state.player = me;
  saveResume();

  $('#p-bar-score').textContent = me.score.toLocaleString();
  const isOk = me.last_correct === true;
  $('#p-res-icon').textContent = isOk ? '🎉' : '✨';
  $('#p-res-title').textContent = isOk ? '정답입니다!' : '아쉬워요! 다음 문제에 도전!';
  $('#p-res-delta').textContent = isOk ? `+${(me.last_delta || 0).toLocaleString()}점` : '+0점';
  $('#p-res-delta').style.color = isOk ? 'var(--ok)' : 'var(--ink-muted)';
  $('#p-res-answer').textContent = `정답: ${NUMS[q.answer]} ${q.choices[q.answer]}`;
  $('#p-res-explain').textContent = q.explanation || '';
  const pResWrap = $('#p-res-img-wrap');
  const pResImg = $('#p-res-img');
  const revSrc = (q.revealImage || '').trim();
  if (revSrc) {
    pResImg.src = revSrc;
    pResWrap.style.display = 'flex';
  } else {
    pResImg.removeAttribute('src');
    pResWrap.style.display = 'none';
  }
  $('#p-res-rank').textContent = myIdx >= 0 ? `${myIdx + 1}위 / ${players.length}명` : '-';
  $('#p-res-score').textContent = `${me.score.toLocaleString()}점`;
  $('#p-res-streak').textContent = me.streak >= 2 ? `🔥 ${me.streak}연속` : `${me.streak}회`;

  showView('result');
  if (sess.phase === 'reveal') {
    if (isOk) SoundFX.correct();
    else SoundFX.wrong();
  }
}

async function renderFinalCard() {
  const players = await engine.getPlayers(state.code);
  const myIdx = players.findIndex((p) => p.id === state.player.id);
  const me = myIdx >= 0 ? players[myIdx] : state.player;
  state.player = me;
  const rank = myIdx >= 0 ? myIdx + 1 : '-';

  $('#p-bar-score').textContent = me.score.toLocaleString();
  $('#p-fin-icon').textContent = rank === 1 ? '👑' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '🎉';
  $('#p-fin-rank').textContent = rank === '-' ? '수고하셨습니다!' : `최종 ${rank}위 / ${players.length}명`;
  $('#p-fin-nick').textContent = `${me.avatar || '✨'} ${me.nickname}`;
  $('#p-fin-score').textContent = `${me.score.toLocaleString()}점`;
  $('#p-fin-acc').textContent = `${me.correct_count || 0} / ${state.questions.length}`;

  showView('final');
  if (rank <= 3) {
    SoundFX.fanfare();
    launchGoldConfetti($('#confetti-canvas'), 6000);
  }
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

/* ---------- Init ---------- */
async function init() {
  renderPartnerChips();
  $('#join-form').addEventListener('submit', handleJoin);

  const leave = () => {
    clearTimer();
    if (state.unsub) state.unsub();
    clearResume();
    state.player = null;
    state.lastPhaseKey = '';
    showView('join');
  };
  $('#btn-leave-room').addEventListener('click', leave);
  $('#btn-final-rejoin').addEventListener('click', leave);

  const urlPin = new URLSearchParams(location.search).get('pin');
  if (urlPin) $('#input-pin').value = urlPin.replace(/\D/g, '').slice(0, 6);

  // Auto-resume if player accidentally refreshed their mobile browser
  try {
    const saved = JSON.parse(localStorage.getItem(RESUME_KEY) || 'null');
    if (saved?.code && saved?.player?.id && (!urlPin || urlPin === saved.code)) {
      const sess = await engine.getSession(saved.code);
      if (sess) {
        state.code = saved.code;
        state.player = saved.player;
        enterSession();
        return;
      }
    }
  } catch {}

  showView('join');
}

init();
