import {
  createQuizEngine,
  generatePin,
  loadEditableQuestions,
  saveEditableQuestions,
  resetEditableQuestions,
} from './quiz-net.js';
import { SoundFX, BgmPlayer, launchGoldConfetti, renderJoinQR } from './quiz-fx.js';

const CFG = window.QUIZ_CONFIG;
const SHAPES = ['▲', '◆', '●', '■'];
const NUMS = ['①', '②', '③', '④'];
const $ = (s) => document.querySelector(s);

const engine = createQuizEngine();

const state = {
  code: '',
  phase: 'lobby', // lobby | question | reveal | leaderboard | podium
  qIndex: 0,
  questions: loadEditableQuestions(),
  players: [],
  prevPlayerCount: 0,
  timerId: null,
  botTimerIds: [],
  qStartedAt: 0,
  durationSec: 90,
  unsub: null,
  revealing: false,
};

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('is-shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-shown'), 2600);
}

function showView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('is-active', v.id === `view-${name}`));
}

function getPlayerJoinUrl(code) {
  const base = location.href.replace(/host\.html.*$/i, '').replace(/\?.*$/, '');
  const prefix = base.endsWith('/') ? base : base + '/';
  const backendParam = new URLSearchParams(location.search).get('backend');
  const qs = new URLSearchParams({ pin: code });
  if (backendParam) qs.set('backend', backendParam);
  return `${prefix}index.html?${qs.toString()}`;
}

function clearTimers() {
  if (state.timerId) { clearInterval(state.timerId); state.timerId = null; }
  state.botTimerIds.forEach(clearTimeout);
  state.botTimerIds = [];
}

/* ---------- 1. Session Lifecycle ---------- */
async function createNewRoom() {
  clearTimers();
  if (state.unsub) { state.unsub(); state.unsub = null; }
  state.questions = loadEditableQuestions();
  state.code = generatePin();
  state.phase = 'lobby';
  state.qIndex = 0;
  state.players = [];
  state.prevPlayerCount = 0;
  state.revealing = false;

  try {
    await engine.createSession(state.code, state.questions);
  } catch (e) {
    console.error(e);
    toast('세션 생성 오류: Supabase SQL 실행 여부를 확인해 주세요.');
    return;
  }

  const joinUrl = getPlayerJoinUrl(state.code);
  $('#top-pin').textContent = state.code;
  $('#lobby-pin').textContent = state.code;
  $('#lobby-url').textContent = joinUrl;
  $('#q-count-badge').textContent = String(state.questions.length);
  $('#btn-start-quiz').textContent = `퀴즈쇼 시작하기 (${state.questions.length}문항) →`;
  renderJoinQR($('#lobby-qr'), joinUrl);

  renderLobbyRoster([]);
  showView('lobby');
  BgmPlayer.setMode('lobby');

  state.unsub = engine.subscribe(state.code, pollState);
  toast(`새 퀴즈방이 열렸습니다 (PIN: ${state.code})`);
}

async function pollState() {
  if (!state.code) return;
  try {
    if (state.phase === 'lobby') {
      const players = await engine.getPlayers(state.code);
      if (players.length > state.prevPlayerCount) SoundFX.join();
      state.prevPlayerCount = players.length;
      state.players = players;
      renderLobbyRoster(players);
    } else if (state.phase === 'question') {
      const answers = await engine.getAnswers(state.code, state.qIndex);
      $('#q-answered').textContent = String(answers.length);
      $('#q-total-players').textContent = String(state.players.length);
      if (state.players.length > 0 && answers.length >= state.players.length && !state.revealing) {
        revealCurrentQuestion();
      }
    }
  } catch (e) {
    console.error('Poll error', e);
  }
}

function renderLobbyRoster(players) {
  $('#lobby-player-count').textContent = String(players.length);
  const box = $('#lobby-roster');
  if (!players.length) {
    box.innerHTML = `<div class="roster-empty">스마트폰으로 좌측 QR 코드를 스캔하면<br />참가자 닉네임이 이곳에 실시간으로 올라옵니다 ✨</div>`;
    return;
  }
  box.replaceChildren(...players.map((p) => {
    const chip = document.createElement('span');
    chip.className = 'player-chip';
    chip.textContent = `${p.avatar || '✨'} ${p.nickname}`;
    return chip;
  }));
}

/* ---------- 2. Question Phase ---------- */
async function startQuestion(idx) {
  clearTimers();
  state.qIndex = idx;
  state.phase = 'question';
  state.revealing = false;
  const q = state.questions[idx];
  state.durationSec = q.timeSec || CFG.DEFAULT_TIME_SEC;
  state.qStartedAt = Date.now();

  state.players = await engine.getPlayers(state.code);
  await engine.updateSession(state.code, {
    phase: 'question',
    q_index: idx,
    q_started_at: new Date(state.qStartedAt).toISOString(),
    q_duration_sec: state.durationSec,
  });

  $('#q-num-tag').textContent = `Q${idx + 1} / ${state.questions.length}`;
  $('#q-cat-tag').textContent = q.category || 'Year-End Quiz';
  $('#q-text').textContent = q.question;
  const qCard = $('#question-card');
  const imgWrap = $('#q-img-wrap');
  const imgEl = $('#q-img');
  const qImgSrc = (q.questionImage || q.image || '').trim();
  if (qImgSrc) {
    imgEl.src = qImgSrc;
    imgWrap.style.display = 'flex';
    qCard.classList.add('has-photo');
  } else {
    imgEl.removeAttribute('src');
    imgWrap.style.display = 'none';
    qCard.classList.remove('has-photo');
  }
  $('#q-answered').textContent = '0';
  $('#q-total-players').textContent = String(state.players.length);
  $('#q-timer').textContent = String(state.durationSec);
  $('#timer-box').classList.remove('is-urgent');
  $('#timer-fill').classList.remove('is-urgent');
  $('#timer-fill').style.width = '100%';
  $('#reveal-panel').style.display = 'none';
  $('#view-question').classList.remove('is-revealed');
  const revealBtn = $('#btn-reveal-now');
  revealBtn.disabled = false;
  revealBtn.textContent = '정답 공개';
  revealBtn.style.display = 'inline-flex';
  $('#btn-show-leaderboard').style.display = 'none';

  const grid = $('#host-choices');
  grid.replaceChildren(...q.choices.map((txt, i) => {
    const card = document.createElement('div');
    card.className = 'choice-card';
    card.dataset.idx = String(i);
    card.innerHTML = `
      <span class="choice-shape" aria-hidden="true">${SHAPES[i]}</span>
      <span>${NUMS[i]} ${escapeHtml(txt)}</span>
      <span class="choice-check" aria-hidden="true">✓</span>
    `;
    return card;
  }));

  showView('question');
  SoundFX.startQ();
  BgmPlayer.setMode('quiz');

  // Schedule realistic staggered bot answers if test bots are present
  const hasBots = state.players.some((p) => p.is_bot || p.nickname.startsWith('[TEST] '));
  if (hasBots) {
    const tBot = setTimeout(async () => {
      if (state.phase === 'question' && state.qIndex === idx) {
        await engine.simulateBotAnswers(state.code, idx, q);
        pollState();
      }
    }, Math.min(3500, state.durationSec * 280));
    state.botTimerIds.push(tBot);
  }

  let lastWholeSec = state.durationSec;
  state.timerId = setInterval(() => {
    const elapsed = (Date.now() - state.qStartedAt) / 1000;
    const remain = Math.max(0, state.durationSec - elapsed);
    const whole = Math.ceil(remain);
    $('#q-timer').textContent = String(whole);
    const pct = Math.max(0, (remain / state.durationSec) * 100);
    $('#timer-fill').style.width = `${pct}%`;

    const urgent = remain <= 5 && remain > 0;
    $('#timer-box').classList.toggle('is-urgent', urgent);
    $('#timer-fill').classList.toggle('is-urgent', urgent);

    if (whole < lastWholeSec && whole > 0) {
      lastWholeSec = whole;
      if (whole <= 5) SoundFX.tick(true);
    }
    if (remain <= 0) {
      clearTimers();
      revealCurrentQuestion();
    }
  }, 120);
}

/* ---------- 3. Reveal Phase ---------- */
async function revealCurrentQuestion() {
  if (state.revealing || state.phase !== 'question') return;
  state.revealing = true;
  clearTimers();
  const revealBtn = $('#btn-reveal-now');
  revealBtn.disabled = true;
  revealBtn.textContent = '채점 중...';

  const q = state.questions[state.qIndex];
  let counts, totalAnswered, players;
  try {
    ({ counts, totalAnswered, players } = await engine.tallyAndScoreQuestion(state.code, state.qIndex, q));
  } catch (e) {
    console.error(e);
    state.revealing = false;
    revealBtn.disabled = false;
    revealBtn.textContent = '정답 공개';
    toast('채점 중 오류가 발생했습니다. 다시 눌러 주세요.');
    return;
  }
  state.phase = 'reveal';
  state.players = players;

  $('#q-answered').textContent = String(totalAnswered);
  $('#q-timer').textContent = '0';
  $('#timer-fill').style.width = '0%';
  $('#timer-box').classList.remove('is-urgent');

  document.querySelectorAll('#host-choices .choice-card').forEach((card) => {
    const idx = Number(card.dataset.idx);
    card.classList.add(idx === q.answer ? 'is-correct' : 'is-wrong');
  });

  // Distribution bars
  const maxC = Math.max(1, ...counts);
  const barsEl = $('#dist-bars');
  barsEl.replaceChildren(...counts.map((c, i) => {
    const pct = totalAnswered > 0 ? Math.round((c / totalAnswered) * 100) : 0;
    const h = Math.max(8, Math.round((c / maxC) * 82));
    const col = document.createElement('div');
    col.className = 'dist-col';
    col.innerHTML = `
      <span class="dist-val">${c}명 (${pct}%)</span>
      <div class="dist-bar-wrap">
        <div class="dist-bar ${i === q.answer ? 'is-correct' : ''}" data-idx="${i}" style="height:6px;"></div>
      </div>
      <span class="dist-lbl">${SHAPES[i]} ${NUMS[i]}</span>
    `;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      col.querySelector('.dist-bar').style.height = `${h}px`;
    }));
    return col;
  }));

  $('#explain-answer').textContent = `정답: ${NUMS[q.answer]} ${q.choices[q.answer]}`;
  $('#explain-body').textContent = q.explanation || '';
  const revPanel = $('#reveal-panel');
  const revImgWrap = $('#reveal-img-wrap');
  const revImg = $('#reveal-img');
  const revSrc = (q.revealImage || '').trim();
  if (revSrc) {
    revImg.src = revSrc;
    revImgWrap.style.display = 'flex';
    revPanel.classList.add('has-photo');
  } else {
    revImg.removeAttribute('src');
    revImgWrap.style.display = 'none';
    revPanel.classList.remove('has-photo');
  }
  revPanel.style.display = 'grid';
  $('#view-question').classList.add('is-revealed');

  const isLast = state.qIndex >= state.questions.length - 1;
  $('#btn-reveal-now').style.display = 'none';
  $('#btn-show-leaderboard').style.display = 'inline-flex';
  $('#btn-show-leaderboard').textContent = isLast ? '🏆 최종 1·2·3위 시상대 공개 →' : '실시간 순위 보기 →';

  BgmPlayer.setMode('lobby');
  BgmPlayer.duck(850);
  SoundFX.reveal();
}

/* ---------- 4. Leaderboard Phase ---------- */
async function showLeaderboard() {
  const isLast = state.qIndex >= state.questions.length - 1;
  if (isLast) return showPodium();

  state.phase = 'leaderboard';
  await engine.updateSession(state.code, { phase: 'leaderboard' });
  state.players = await engine.getPlayers(state.code);

  $('#lb-round-sub').textContent = `ROUND ${state.qIndex + 1} / ${state.questions.length} 완료 · 실시간 Top 8`;
  const list = $('#lb-list');
  const top = state.players.slice(0, 8);
  if (!top.length) {
    list.innerHTML = '<p style="text-align:center;color:var(--ink-muted);">참가자가 아직 없습니다.</p>';
  } else {
    list.replaceChildren(...top.map((p, i) => {
      const row = document.createElement('div');
      row.className = `lb-row ${i < 3 ? `rank-${i + 1}` : ''}`;
      const medal = i === 0 ? '👑 1' : i === 1 ? '🥈 2' : i === 2 ? '🥉 3' : `${i + 1}`;
      const streak = p.streak >= 2 ? `<span class="streak-pill">🔥 ${p.streak}연속</span>` : '';
      const deltaTxt = p.last_delta > 0 ? `+${p.last_delta.toLocaleString()}` : '+0';
      row.innerHTML = `
        <div class="lb-rank">${medal}</div>
        <div class="lb-name">${p.avatar || '✨'} ${escapeHtml(p.nickname)} ${streak}</div>
        <div class="lb-delta ${p.last_delta > 0 ? '' : 'zero'}">${deltaTxt}</div>
        <div class="lb-score">${p.score.toLocaleString()}점</div>
      `;
      return row;
    }));
  }

  $('#btn-next-q').textContent = `다음 문제 (Q${state.qIndex + 2} / ${state.questions.length}) →`;
  showView('leaderboard');
  BgmPlayer.setMode('lobby');
}

/* ---------- 5. Final Podium (3rd -> 2nd -> 1st) ---------- */
async function showPodium() {
  clearTimers();
  state.phase = 'podium';
  await engine.updateSession(state.code, { phase: 'podium' });
  state.players = await engine.getPlayers(state.code);

  const fillSlot = (rank, p) => {
    const slot = $(`#podium-${rank}`);
    slot.classList.remove('is-shown');
    $(`#podium-${rank}-name`).textContent = p ? `${p.avatar || '✨'} ${p.nickname}` : '수상자 없음';
    $(`#podium-${rank}-score`).textContent = p ? `${p.score.toLocaleString()}점` : '-';
    $(`#podium-${rank}-meta`).textContent = p ? `정답 ${p.correct_count} / ${state.questions.length}` : '';
  };

  fillSlot(1, state.players[0]);
  fillSlot(2, state.players[1]);
  fillSlot(3, state.players[2]);

  showView('podium');

  // Dramatic 3rd -> 2nd -> 1st reveal
  setTimeout(() => { $('#podium-3').classList.add('is-shown'); SoundFX.join(); }, 450);
  setTimeout(() => { $('#podium-2').classList.add('is-shown'); SoundFX.join(); }, 1350);
  setTimeout(() => {
    $('#podium-1').classList.add('is-shown');
    BgmPlayer.duck(2200);
    SoundFX.fanfare();
    launchGoldConfetti($('#confetti-canvas'), 7500);
  }, 2400);
}

/* ---------- 6. Full Standings & CSV ---------- */
function openStandingsModal() {
  const tbody = $('#standings-tbody');
  tbody.replaceChildren(...state.players.map((p, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${i + 1}위</strong></td>
      <td>${p.avatar || '✨'} ${escapeHtml(p.nickname)}</td>
      <td>${p.correct_count} / ${state.questions.length}</td>
      <td><strong style="color:var(--gold-bright);">${p.score.toLocaleString()}점</strong></td>
    `;
    return tr;
  }));
  $('#modal-standings').classList.add('is-open');
}

function downloadCsv() {
  const header = ['순위', '닉네임', '소속', '정답수', '총점'];
  const lines = [header, ...state.players.map((p, i) => [
    i + 1,
    `"${String(p.nickname || '').replace(/"/g, '""')}"`,
    `"${String(p.company || '').replace(/"/g, '""')}"`,
    p.correct_count,
    p.score,
  ])].map((r) => r.join(',')).join('\n');
  const blob = new Blob(['\uFEFF' + lines], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `2026_Partner_Quiz_Results_${state.code}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------- 7. Built-in Quiz Editor Modal ---------- */
let draftQuestions = [];
function renderEditorList() {
  const box = $('#editor-list');
  box.replaceChildren(...draftQuestions.map((q, idx) => {
    const item = document.createElement('div');
    item.className = 'q-edit-item';
    item.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong style="color:var(--gold-bright);">Q${idx + 1}</strong>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-ghost" data-move-q="${idx}" data-dir="-1" ${idx === 0 ? 'disabled' : ''} title="위로 이동">▲</button>
          <button type="button" class="btn btn-sm btn-ghost" data-move-q="${idx}" data-dir="1" ${idx === draftQuestions.length - 1 ? 'disabled' : ''} title="아래로 이동">▼</button>
          <input class="field-input" style="width:130px;padding:5px 8px;font-size:0.82rem;" data-f="category" data-i="${idx}" value="${escapeAttr(q.category || '')}" placeholder="카테고리" />
          <select class="field-select" style="width:104px;padding:5px 8px;font-size:0.82rem;" data-f="timeSec" data-i="${idx}">
            ${[10, 15, 20, 30, 60, 90].map((s) => `<option value="${s}" ${Number(q.timeSec) === s ? 'selected' : ''}>${s === 90 ? '1분 30초' : `${s}초`}</option>`).join('')}
          </select>
          <select class="field-select" style="width:100px;padding:5px 8px;font-size:0.82rem;" data-f="answer" data-i="${idx}">
            ${NUMS.map((n, ci) => `<option value="${ci}" ${Number(q.answer) === ci ? 'selected' : ''}>정답 ${n}</option>`).join('')}
          </select>
          <button type="button" class="btn btn-sm btn-ghost" data-del-q="${idx}">삭제</button>
        </div>
      </div>
      <textarea class="field-textarea" rows="2" data-f="question" data-i="${idx}" placeholder="질문 내용을 입력하세요">${escapeHtml(q.question)}</textarea>
      <div class="q-edit-row">
        ${q.choices.map((c, ci) => `<input class="field-input" data-f="choice" data-i="${idx}" data-ci="${ci}" value="${escapeAttr(c)}" placeholder="보기 ${NUMS[ci]}" />`).join('')}
      </div>
      <input class="field-input" data-f="explanation" data-i="${idx}" value="${escapeAttr(q.explanation || '')}" placeholder="정답 공개 시 표시할 해설 (선택)" />
      <div class="q-edit-row">
        <input class="field-input" data-f="questionImage" data-i="${idx}" value="${escapeAttr(q.questionImage || q.image || '')}" placeholder="문제 이미지 (예: q01-q.jpg)" />
        <input class="field-input" data-f="revealImage" data-i="${idx}" value="${escapeAttr(q.revealImage || '')}" placeholder="정답 이미지 (예: q01-a.jpg)" />
      </div>
    `;
    return item;
  }));
}

function openEditorModal() {
  draftQuestions = JSON.parse(JSON.stringify(loadEditableQuestions()));
  renderEditorList();
  $('#modal-editor').classList.add('is-open');
}

function syncDraftFromDom(ev) {
  const t = ev.target;
  const i = Number(t.dataset.i);
  if (Number.isNaN(i) || !draftQuestions[i]) return;
  const f = t.dataset.f;
  if (f === 'choice') draftQuestions[i].choices[Number(t.dataset.ci)] = t.value;
  else if (f === 'answer' || f === 'timeSec') draftQuestions[i][f] = Number(t.value);
  else if (f) draftQuestions[i][f] = t.value;
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
function escapeAttr(s) { return escapeHtml(s); }

/* ---------- 8. Wire Events & Shortcuts ---------- */
function init() {
  $('#lobby-eyebrow').textContent = CFG.EVENT_SUBTITLE;
  $('#lobby-title').textContent = CFG.EVENT_TITLE;
  $('#lobby-org').textContent = CFG.EVENT_HOST_ORG;
  const modeTag = $('#mode-tag');
  if (engine.mode === 'supabase') {
    modeTag.textContent = '● LIVE (Supabase)';
    modeTag.classList.add('is-live');
  } else {
    modeTag.textContent = '로컬 리허설 모드';
  }

  const copyLink = async () => {
    const url = getPlayerJoinUrl(state.code);
    try { await navigator.clipboard.writeText(url); toast('참여자 입장 링크가 복사되었습니다!'); }
    catch { toast(`입장 PIN: ${state.code}`); }
  };

  $('#top-pin-btn').addEventListener('click', copyLink);
  $('#btn-copy-url').addEventListener('click', copyLink);
  $('#btn-open-player').addEventListener('click', () => window.open(getPlayerJoinUrl(state.code), '_blank'));
  $('#btn-new-room').addEventListener('click', () => {
    if (state.phase === 'lobby' || confirm('현재 진행 중인 퀴즈방을 닫고 새 방을 만들까요?')) createNewRoom();
  });

  $('#btn-add-bots-10').addEventListener('click', async () => {
    await engine.addBots(state.code, 10);
    await pollState();
    toast('가상 참가자 10명이 입장했습니다 🤖');
  });
  $('#btn-add-bots-50').addEventListener('click', async () => {
    const need = Math.max(0, 50 - state.players.length);
    if (need === 0) return toast('이미 50명 이상 입장해 있습니다!');
    await engine.addBots(state.code, need);
    await pollState();
    toast(`가상 참가자 ${need}명 추가 → 총 50명 시뮬레이션 준비 완료!`);
  });

  $('#btn-start-quiz').addEventListener('click', () => startQuestion(0));
  $('#btn-reveal-now').addEventListener('click', () => revealCurrentQuestion());
  $('#btn-show-leaderboard').addEventListener('click', () => showLeaderboard());
  $('#btn-next-q').addEventListener('click', () => startQuestion(state.qIndex + 1));

  $('#btn-podium-confetti').addEventListener('click', () => {
    BgmPlayer.duck(2200);
    SoundFX.fanfare();
    launchGoldConfetti($('#confetti-canvas'), 6000);
  });
  $('#btn-lb-all').addEventListener('click', openStandingsModal);
  $('#btn-podium-all').addEventListener('click', openStandingsModal);
  $('#btn-download-csv').addEventListener('click', downloadCsv);
  $('#btn-podium-restart').addEventListener('click', createNewRoom);

  $('#btn-bgm').addEventListener('click', () => {
    const on = BgmPlayer.toggle();
    $('#btn-bgm').textContent = on ? '🎵 BGM 켜짐' : '🔇 BGM 꺼짐';
    toast(on ? '🎵 배경음악이 켜졌습니다 (대기실·문제 자동 전환)' : '배경음악을 껐습니다.');
  });
  $('#btn-sound').addEventListener('click', () => {
    const muted = SoundFX.toggleMute();
    $('#btn-sound').textContent = muted ? '🔇 음소거' : '🔊 효과음 켜짐';
  });
  $('#btn-fullscreen').addEventListener('click', () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  });

  // Editor modal
  $('#btn-edit-quiz').addEventListener('click', openEditorModal);
  $('#editor-list').addEventListener('input', syncDraftFromDom);
  $('#editor-list').addEventListener('change', syncDraftFromDom);
  $('#editor-list').addEventListener('click', (ev) => {
    const mv = ev.target.closest('[data-move-q]');
    if (mv) {
      const i = Number(mv.dataset.moveQ);
      const j = i + Number(mv.dataset.dir);
      if (j >= 0 && j < draftQuestions.length) {
        [draftQuestions[i], draftQuestions[j]] = [draftQuestions[j], draftQuestions[i]];
        renderEditorList();
      }
      return;
    }
    const del = ev.target.closest('[data-del-q]');
    if (!del) return;
    if (draftQuestions.length <= 1) return toast('최소 1문항 이상 필요합니다.');
    draftQuestions.splice(Number(del.dataset.delQ), 1);
    renderEditorList();
  });
  $('#btn-export-q').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(draftQuestions, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '2026_partner_quiz_questions.json';
    a.click();
    URL.revokeObjectURL(a.href);
    toast('퀴즈 문항 JSON 백업 파일이 다운로드되었습니다!');
  });
  $('#btn-import-q').addEventListener('click', () => $('#input-import-q').click());
  $('#input-import-q').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!Array.isArray(parsed) || !parsed.length) throw new Error('invalid');
      draftQuestions = parsed;
      renderEditorList();
      toast(`${parsed.length}개 문항을 불러왔습니다! [저장 및 즉시 반영]을 눌러 확정해 주세요.`);
    } catch {
      toast('JSON 형식을 확인해 주세요.');
    } finally {
      ev.target.value = '';
    }
  });
  $('#btn-add-q').addEventListener('click', () => {
    draftQuestions.push({
      id: Date.now(),
      category: 'Bonus Quiz',
      timeSec: 90,
      questionImage: '',
      revealImage: '',
      question: '',
      choices: ['', '', '', ''],
      answer: 0,
      explanation: '',
    });
    renderEditorList();
    $('#editor-list').scrollTop = $('#editor-list').scrollHeight;
  });
  $('#btn-shuffle-q').addEventListener('click', () => {
    for (let i = draftQuestions.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [draftQuestions[i], draftQuestions[j]] = [draftQuestions[j], draftQuestions[i]];
    }
    renderEditorList();
    toast('문항 순서가 랜덤으로 섞였습니다! [저장 및 즉시 반영]을 눌러 확정해 주세요.');
  });
  $('#btn-reset-q').addEventListener('click', () => {
    draftQuestions = resetEditableQuestions();
    renderEditorList();
    toast('기본 21문항으로 복원되었습니다.');
  });
  $('#btn-save-q').addEventListener('click', async () => {
    const valid = draftQuestions.filter((q) => q.question.trim() && q.choices.every((c) => c.trim()));
    if (!valid.length) return toast('질문과 4개 보기를 모두 입력해 주세요.');
    saveEditableQuestions(valid);
    state.questions = valid;
    $('#q-count-badge').textContent = String(valid.length);
    $('#btn-start-quiz').textContent = `퀴즈쇼 시작하기 (${valid.length}문항) →`;
    if (state.phase === 'lobby' && state.code) {
      await engine.updateSession(state.code, { questions_json: valid });
    }
    $('#modal-editor').classList.remove('is-open');
    toast(`총 ${valid.length}문항이 저장되었습니다!`);
  });

  document.querySelectorAll('[data-close-modal]').forEach((b) => {
    b.addEventListener('click', () => $(`#${b.dataset.closeModal}`).classList.remove('is-open'));
  });

  // Keyboard shortcuts for MC smooth operation
  document.addEventListener('keydown', (ev) => {
    if (ev.target.matches('input, textarea, select')) return;
    if (document.querySelector('.modal-backdrop.is-open')) return;
    if (ev.key === 'b' || ev.key === 'B') $('#btn-bgm').click();
    if (ev.key === 'm' || ev.key === 'M') $('#btn-sound').click();
    if (ev.key === 'f' || ev.key === 'F') $('#btn-fullscreen').click();
    if (ev.key === ' ' || ev.key === 'ArrowRight') {
      ev.preventDefault();
      if (state.phase === 'lobby') $('#btn-start-quiz').click();
      else if (state.phase === 'question') $('#btn-reveal-now').click();
      else if (state.phase === 'reveal' && $('#btn-show-leaderboard').style.display !== 'none') $('#btn-show-leaderboard').click();
      else if (state.phase === 'leaderboard') $('#btn-next-q').click();
    }
  });

  createNewRoom();
}

init();
