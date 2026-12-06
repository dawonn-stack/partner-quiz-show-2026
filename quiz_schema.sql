-- 2026 Google Cloud Partner Appreciation Day — 실시간 퀴즈쇼 Supabase 스키마
-- 기존 Supabase 프로젝트(jxliqjmxujudoulbxgrl) > SQL Editor > New query 에 붙여넣고 Run 클릭!
-- (기존 온기를 나눠요 테이블 warm_messages_2026 과 전혀 충돌하지 않습니다.)

-- 1. 퀴즈 세션(방) 상태 테이블
create table if not exists public.quiz_sessions (
  code text primary key,                          -- 6자리 입장 PIN (예: '202612')
  phase text not null default 'lobby'
    check (phase in ('lobby', 'question', 'reveal', 'leaderboard', 'podium')),
  q_index integer not null default 0,             -- 현재 문제 인덱스 (0-based)
  q_started_at timestamptz,                       -- 문제 시작 서버 시각 (스피드 보너스 기준)
  q_duration_sec integer not null default 15,     -- 문제 제한시간(초)
  questions_json jsonb,                           -- 호스트가 편집한 문항 스냅샷 (선택)
  updated_at timestamptz not null default now()
);

-- 2. 참가자 테이블 (50명+ 동시 접속)
create table if not exists public.quiz_players (
  id uuid primary key default gen_random_uuid(),
  session_code text not null references public.quiz_sessions(code) on delete cascade,
  nickname text not null check (char_length(trim(nickname)) between 1 and 28),
  company text not null default '' check (char_length(company) <= 30),
  avatar text not null default '✨',
  score integer not null default 0,
  correct_count integer not null default 0,
  streak integer not null default 0,
  last_delta integer not null default 0,
  last_correct boolean,
  joined_at timestamptz not null default now()
);

create index if not exists idx_quiz_players_session_score
  on public.quiz_players (session_code, score desc, joined_at asc);

-- 3. 문항별 답안 제출 테이블 (1인 1문항 1회 제출 강제)
create table if not exists public.quiz_answers (
  id uuid primary key default gen_random_uuid(),
  session_code text not null references public.quiz_sessions(code) on delete cascade,
  q_index integer not null check (q_index >= 0),
  player_id uuid not null references public.quiz_players(id) on delete cascade,
  choice integer not null check (choice between 0 and 3),
  is_correct boolean not null default false,
  elapsed_ms integer not null default 0 check (elapsed_ms >= 0),
  points integer not null default 0 check (points >= 0 and points <= 1200),
  submitted_at timestamptz not null default now(),
  unique (session_code, q_index, player_id)
);

create index if not exists idx_quiz_answers_session_q
  on public.quiz_answers (session_code, q_index);

-- Row Level Security (행사 당일 모바일 익명 참여 허용)
alter table public.quiz_sessions enable row level security;
alter table public.quiz_players enable row level security;
alter table public.quiz_answers enable row level security;

-- quiz_sessions: 누구나 조회 가능, 진행자(웹) 생성·상태 변경 가능
drop policy if exists "quiz_sessions_select" on public.quiz_sessions;
create policy "quiz_sessions_select" on public.quiz_sessions for select to anon, authenticated using (true);
drop policy if exists "quiz_sessions_insert" on public.quiz_sessions;
create policy "quiz_sessions_insert" on public.quiz_sessions for insert to anon, authenticated with check (true);
drop policy if exists "quiz_sessions_update" on public.quiz_sessions;
create policy "quiz_sessions_update" on public.quiz_sessions for update to anon, authenticated using (true) with check (true);

-- quiz_players: 누구나 조회·입장·점수 갱신 가능
drop policy if exists "quiz_players_select" on public.quiz_players;
create policy "quiz_players_select" on public.quiz_players for select to anon, authenticated using (true);
drop policy if exists "quiz_players_insert" on public.quiz_players;
create policy "quiz_players_insert" on public.quiz_players for insert to anon, authenticated with check (score >= 0 and correct_count >= 0);
drop policy if exists "quiz_players_update" on public.quiz_players;
create policy "quiz_players_update" on public.quiz_players for update to anon, authenticated using (true) with check (true);

-- quiz_answers: 누구나 조회·1회 제출 가능 (수정/삭제 불가)
drop policy if exists "quiz_answers_select" on public.quiz_answers;
create policy "quiz_answers_select" on public.quiz_answers for select to anon, authenticated using (true);
drop policy if exists "quiz_answers_insert" on public.quiz_answers;
create policy "quiz_answers_insert" on public.quiz_answers for insert to anon, authenticated with check (true);
