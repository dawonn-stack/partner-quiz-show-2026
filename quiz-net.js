// 실시간 50인 퀴즈 동기화 & 채점 엔진 (Local 멀티탭 데모 + Supabase 실전 운영 겸용)
// - Local 모드: BroadcastChannel + localStorage + 50명 가상 참가자 시뮬레이션
// - Supabase 모드: HTTPS PostgREST 기반 (방화벽/모바일 LTE 환경에서도 WebSocket 끊김 없음)

const CFG = window.QUIZ_CONFIG;

const AVATARS = ['✨', '🏆', '🥂', '🌟', '🎖️', '👑', '💫', '🔥', '🎯', '🚀', '💎', '🎶'];
const BOT_SURNAMES = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권', '황', '안', '송', '유', '홍'];
const BOT_GIVEN = ['민수', '지연', '현우', '서윤', '도현', '수빈', '지훈', '예진', '승현', '하은', '태양', '유진', '재원', '소연', '준혁', '채원', '우진', '나연', '시우', '다은'];

export function pickAvatar(seed = '') {
  let h = 0;
  for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return AVATARS[Math.abs(h) % AVATARS.length];
}

export function generatePin() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

export function calcPoints(isCorrect, elapsedMs, durationSec, prevStreak) {
  if (!isCorrect) return { points: 0, newStreak: 0 };
  const totalMs = Math.max(1000, durationSec * 1000);
  const clamped = Math.min(totalMs, Math.max(0, elapsedMs));
  const speedRatio = (totalMs - clamped) / totalMs;
  const speedBonus = Math.round(CFG.SPEED_BONUS_MAX * speedRatio);
  const newStreak = (prevStreak || 0) + 1;
  const streakBonus = CFG.STREAK_BONUS[Math.min(newStreak, CFG.STREAK_BONUS.length - 1)] || 0;
  return {
    points: CFG.BASE_POINTS + speedBonus + streakBonus,
    newStreak,
  };
}

export function loadEditableQuestions() {
  try {
    const saved = localStorage.getItem('pad_quiz_custom_questions_v4');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return JSON.parse(JSON.stringify(CFG.QUESTIONS));
}

export function saveEditableQuestions(list) {
  localStorage.setItem('pad_quiz_custom_questions_v4', JSON.stringify(list));
}

export function resetEditableQuestions() {
  localStorage.removeItem('pad_quiz_custom_questions_v4');
  return JSON.parse(JSON.stringify(CFG.QUESTIONS));
}

/* ============================================================================
 * 1) LOCAL STORE (같은 브라우저 내 Host + Player 탭 실시간 동기화 + 봇 시뮬레이션)
 * ============================================================================ */
function createLocalEngine() {
  const KEY_PREFIX = 'pad_quiz_room_v1_';
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel('pad-quiz-show-v1') : null;

  const readRoom = (code) => {
    try { return JSON.parse(localStorage.getItem(KEY_PREFIX + code) || 'null'); } catch { return null; }
  };
  const writeRoom = (code, room) => {
    room.updated_at = new Date().toISOString();
    localStorage.setItem(KEY_PREFIX + code, JSON.stringify(room));
    bc && bc.postMessage({ type: 'room', code });
  };

  return {
    mode: 'local',
    async createSession(code, questions) {
      const room = {
        code,
        phase: 'lobby',
        q_index: 0,
        q_started_at: null,
        q_duration_sec: questions[0]?.timeSec || CFG.DEFAULT_TIME_SEC,
        questions_json: questions,
        updated_at: new Date().toISOString(),
        players: [],
        answers: [],
      };
      writeRoom(code, room);
      return room;
    },

    async getSession(code) {
      return readRoom(code);
    },

    async updateSession(code, patch) {
      const room = readRoom(code);
      if (!room) throw new Error('세션을 찾을 수 없습니다.');
      Object.assign(room, patch);
      writeRoom(code, room);
      return room;
    },

    async joinPlayer(code, { nickname, company = '' }) {
      const room = readRoom(code);
      if (!room) throw new Error('입장 코드가 올바르지 않습니다. 진행자 화면의 6자리 번호를 확인해 주세요.');
      const cleanNick = String(nickname || '').trim().slice(0, 28);
      const cleanComp = String(company || '').trim().slice(0, 30);
      const player = {
        id: crypto.randomUUID?.() ?? `p-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        session_code: code,
        nickname: cleanNick,
        company: cleanComp,
        avatar: pickAvatar(cleanNick + cleanComp),
        score: 0,
        correct_count: 0,
        streak: 0,
        last_delta: 0,
        last_correct: null,
        joined_at: new Date().toISOString(),
      };
      room.players.push(player);
      writeRoom(code, room);
      return player;
    },

    async addBots(code, count = 10) {
      const room = readRoom(code);
      if (!room) return [];
      const created = [];
      for (let i = 0; i < count; i++) {
        const comp = CFG.PARTNERS[Math.floor(Math.random() * CFG.PARTNERS.length)];
        const name = BOT_SURNAMES[Math.floor(Math.random() * BOT_SURNAMES.length)] +
                     BOT_GIVEN[Math.floor(Math.random() * BOT_GIVEN.length)];
        const p = {
          id: `bot-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          session_code: code,
          nickname: `${comp}_${name}`,
          company: comp,
          avatar: pickAvatar(name + i),
          score: 0,
          correct_count: 0,
          streak: 0,
          last_delta: 0,
          last_correct: null,
          is_bot: true,
          joined_at: new Date().toISOString(),
        };
        room.players.push(p);
        created.push(p);
      }
      writeRoom(code, room);
      return created;
    },

    async simulateBotAnswers(code, qIndex, question) {
      const room = readRoom(code);
      if (!room) return;
      const bots = room.players.filter((p) => p.is_bot);
      const answered = new Set(room.answers.filter((a) => a.q_index === qIndex).map((a) => a.player_id));
      for (const b of bots) {
        if (answered.has(b.id)) continue;
        // ~68% 정답 확률 + 현실적인 1.4~13.5초 응답 분포
        const isCorrect = Math.random() < 0.68;
        let choice = question.answer;
        if (!isCorrect) {
          const wrongs = [0, 1, 2, 3].filter((x) => x !== question.answer);
          choice = wrongs[Math.floor(Math.random() * wrongs.length)];
        }
        const elapsedMs = Math.round((1.4 + Math.random() * Math.max(2, (question.timeSec || CFG.DEFAULT_TIME_SEC) - 2.2)) * 1000);
        const { points } = calcPoints(isCorrect, elapsedMs, question.timeSec || CFG.DEFAULT_TIME_SEC, b.streak);
        room.answers.push({
          id: `ans-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          session_code: code,
          q_index: qIndex,
          player_id: b.id,
          choice,
          is_correct: isCorrect,
          elapsed_ms: elapsedMs,
          points,
          submitted_at: new Date().toISOString(),
        });
      }
      writeRoom(code, room);
    },

    async submitAnswer(code, { qIndex, playerId, choice, isCorrect, elapsedMs, points }) {
      const room = readRoom(code);
      if (!room) throw new Error('세션을 찾을 수 없습니다.');
      if (room.answers.some((a) => a.q_index === qIndex && a.player_id === playerId)) {
        return { duplicate: true };
      }
      const ans = {
        id: `ans-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        session_code: code,
        q_index: qIndex,
        player_id: playerId,
        choice,
        is_correct: isCorrect,
        elapsed_ms: elapsedMs,
        points,
        submitted_at: new Date().toISOString(),
      };
      room.answers.push(ans);
      writeRoom(code, room);
      return ans;
    },

    async getPlayers(code) {
      const room = readRoom(code);
      if (!room) return [];
      return [...room.players].sort((a, b) => b.score - a.score || (a.joined_at > b.joined_at ? 1 : -1));
    },

    async getAnswers(code, qIndex) {
      const room = readRoom(code);
      if (!room) return [];
      return room.answers.filter((a) => a.q_index === qIndex);
    },

    async tallyAndScoreQuestion(code, qIndex, question) {
      const room = readRoom(code);
      if (!room) return { counts: [0, 0, 0, 0], players: [] };
      const qAnswers = room.answers.filter((a) => a.q_index === qIndex);
      const ansByPlayer = new Map(qAnswers.map((a) => [a.player_id, a]));
      const counts = [0, 0, 0, 0];
      qAnswers.forEach((a) => { if (a.choice >= 0 && a.choice <= 3) counts[a.choice]++; });

      room.players.forEach((p) => {
        const a = ansByPlayer.get(p.id);
        if (a && a.choice === question.answer) {
          const { points, newStreak } = calcPoints(true, a.elapsed_ms, question.timeSec || CFG.DEFAULT_TIME_SEC, p.streak);
          p.score += points;
          p.correct_count += 1;
          p.streak = newStreak;
          p.last_delta = points;
          p.last_correct = true;
        } else {
          p.streak = 0;
          p.last_delta = 0;
          p.last_correct = false;
        }
      });
      room.phase = 'reveal';
      writeRoom(code, room);
      return {
        counts,
        totalAnswered: qAnswers.length,
        players: [...room.players].sort((a, b) => b.score - a.score || (a.joined_at > b.joined_at ? 1 : -1)),
      };
    },

    subscribe(code, onUpdate) {
      const handler = (ev) => {
        if (ev?.data?.code === code || ev?.key === KEY_PREFIX + code) onUpdate();
      };
      if (bc) bc.addEventListener('message', handler);
      window.addEventListener('storage', handler);
      const timer = setInterval(onUpdate, 1200);
      return () => {
        if (bc) bc.removeEventListener('message', handler);
        window.removeEventListener('storage', handler);
        clearInterval(timer);
      };
    },
  };
}

/* ============================================================================
 * 2) SUPABASE STORE (50명+ 실제 모바일 동시 플레이용)
 * ============================================================================ */
function createSupabaseEngine() {
  const baseUrl = CFG.SUPABASE.url.replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  const key = CFG.SUPABASE.anonKey;
  const rest = `${baseUrl}/rest/v1`;

  const headers = (extra = {}) => ({
    apikey: key,
    'Content-Type': 'application/json',
    ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}),
    ...extra,
  });

  async function req(path, opts = {}) {
    const res = await fetch(`${rest}/${path}`, {
      ...opts,
      headers: headers(opts.headers || {}),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Supabase ${res.status}: ${txt.slice(0, 180)}`);
    }
    const ct = res.headers.get('content-type') || '';
    return ct.includes('json') ? res.json() : null;
  }

  return {
    mode: 'supabase',
    async createSession(code, questions) {
      const rows = await req('quiz_sessions', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          code,
          phase: 'lobby',
          q_index: 0,
          q_started_at: null,
          q_duration_sec: questions[0]?.timeSec || CFG.DEFAULT_TIME_SEC,
          questions_json: questions,
        }),
      });
      return rows[0];
    },

    async getSession(code) {
      const rows = await req(`quiz_sessions?code=eq.${encodeURIComponent(code)}&select=*`);
      return rows[0] || null;
    },

    async updateSession(code, patch) {
      const rows = await req(`quiz_sessions?code=eq.${encodeURIComponent(code)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
      });
      return rows[0];
    },

    async joinPlayer(code, { nickname, company = '' }) {
      const sess = await this.getSession(code);
      if (!sess) throw new Error('입장 코드가 올바르지 않습니다. 진행자 화면의 6자리 번호를 확인해 주세요.');
      const cleanNick = String(nickname || '').trim().slice(0, 28);
      const cleanComp = String(company || '').trim().slice(0, 30);
      const rows = await req('quiz_players', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          session_code: code,
          nickname: cleanNick,
          company: cleanComp,
          avatar: pickAvatar(cleanNick + cleanComp),
          score: 0,
          correct_count: 0,
          streak: 0,
          last_delta: 0,
        }),
      });
      return rows[0];
    },

    async addBots(code, count = 10) {
      const payload = [];
      for (let i = 0; i < count; i++) {
        const comp = CFG.PARTNERS[Math.floor(Math.random() * CFG.PARTNERS.length)];
        const name = BOT_SURNAMES[Math.floor(Math.random() * BOT_SURNAMES.length)] +
                     BOT_GIVEN[Math.floor(Math.random() * BOT_GIVEN.length)];
        payload.push({
          session_code: code,
          nickname: `[TEST] ${comp}_${name}`,
          company: comp,
          avatar: pickAvatar(name + i),
          score: 0,
          correct_count: 0,
          streak: 0,
          last_delta: 0,
        });
      }
      return req('quiz_players', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(payload),
      });
    },

    async simulateBotAnswers(code, qIndex, question) {
      const players = await this.getPlayers(code);
      const bots = players.filter((p) => p.nickname.startsWith('[TEST] '));
      if (!bots.length) return;
      const existing = await this.getAnswers(code, qIndex);
      const answered = new Set(existing.map((a) => a.player_id));
      const payload = [];
      for (const b of bots) {
        if (answered.has(b.id)) continue;
        const isCorrect = Math.random() < 0.68;
        let choice = question.answer;
        if (!isCorrect) {
          const wrongs = [0, 1, 2, 3].filter((x) => x !== question.answer);
          choice = wrongs[Math.floor(Math.random() * wrongs.length)];
        }
        const elapsedMs = Math.round((1.5 + Math.random() * Math.max(2, (question.timeSec || CFG.DEFAULT_TIME_SEC) - 2.5)) * 1000);
        const { points } = calcPoints(isCorrect, elapsedMs, question.timeSec || CFG.DEFAULT_TIME_SEC, b.streak);
        payload.push({
          session_code: code,
          q_index: qIndex,
          player_id: b.id,
          choice,
          is_correct: isCorrect,
          elapsed_ms: elapsedMs,
          points,
        });
      }
      if (payload.length) {
        await req('quiz_answers', {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates' },
          body: JSON.stringify(payload),
        });
      }
    },

    async submitAnswer(code, { qIndex, playerId, choice, isCorrect, elapsedMs, points }) {
      await req('quiz_answers', {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify({
          session_code: code,
          q_index: qIndex,
          player_id: playerId,
          choice,
          is_correct: isCorrect,
          elapsed_ms: Math.max(0, Math.round(elapsedMs)),
          points,
        }),
      });
      return { ok: true };
    },

    async getPlayers(code) {
      return req(`quiz_players?session_code=eq.${encodeURIComponent(code)}&select=*&order=score.desc,joined_at.asc&limit=300`);
    },

    async getAnswers(code, qIndex) {
      return req(`quiz_answers?session_code=eq.${encodeURIComponent(code)}&q_index=eq.${qIndex}&select=*&limit=300`);
    },

    async tallyAndScoreQuestion(code, qIndex, question) {
      const [players, qAnswers] = await Promise.all([
        this.getPlayers(code),
        this.getAnswers(code, qIndex),
      ]);
      const ansByPlayer = new Map(qAnswers.map((a) => [a.player_id, a]));
      const counts = [0, 0, 0, 0];
      qAnswers.forEach((a) => { if (a.choice >= 0 && a.choice <= 3) counts[a.choice]++; });

      const updated = players.map((p) => {
        const a = ansByPlayer.get(p.id);
        if (a && a.choice === question.answer) {
          const { points, newStreak } = calcPoints(true, a.elapsed_ms, question.timeSec || CFG.DEFAULT_TIME_SEC, p.streak);
          return {
            ...p,
            score: p.score + points,
            correct_count: p.correct_count + 1,
            streak: newStreak,
            last_delta: points,
            last_correct: true,
          };
        }
        return {
          ...p,
          streak: 0,
          last_delta: 0,
          last_correct: false,
        };
      });

      if (updated.length) {
        await req('quiz_players?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify(updated),
        });
      }
      await this.updateSession(code, { phase: 'reveal' });
      updated.sort((a, b) => b.score - a.score || (a.joined_at > b.joined_at ? 1 : -1));
      return { counts, totalAnswered: qAnswers.length, players: updated };
    },

    subscribe(_code, onUpdate) {
      const timer = setInterval(onUpdate, 1200);
      return () => clearInterval(timer);
    },
  };
}

export function createQuizEngine() {
  const urlMode = new URLSearchParams(location.search).get('backend');
  let chosen = urlMode || CFG.BACKEND;
  if (chosen === 'auto') {
    const isLocalHost = ['localhost', '127.0.0.1', ''].includes(location.hostname);
    chosen = isLocalHost ? 'local' : 'supabase';
  }
  if (chosen === 'supabase' && CFG.SUPABASE?.url && CFG.SUPABASE?.anonKey) {
    return createSupabaseEngine();
  }
  return createLocalEngine();
}
