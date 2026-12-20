-- 太平洋ウォータースライダー：オンラインランキング用テーブル
-- Supabase の SQL Editor に貼り付けて「Run」してください。

create table if not exists public.scores (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  name        text    not null check (char_length(btrim(name)) between 1 and 12),
  course      text    not null check (course in ('easy', 'normal', 'hard', 'extreme')),
  km          integer not null check (km between 1 and 10300),   -- 10,300km = アメリカ到達が上限
  waves       integer not null default 0 check (waves between 0 and 500),
  start_judge text    check (char_length(start_judge) <= 16)
);

create index if not exists scores_course_km_idx on public.scores (course, km desc, created_at);

-- 行レベルセキュリティ：誰でも「見る」「追加する」はできるが、書き換え・削除はできない
alter table public.scores enable row level security;

drop policy if exists "anyone can read scores" on public.scores;
create policy "anyone can read scores" on public.scores
  for select to anon, authenticated using (true);

drop policy if exists "anyone can add a score" on public.scores;
create policy "anyone can add a score" on public.scores
  for insert to anon, authenticated with check (true);

-- 変な名前の記録を消したいときは、Table Editor から手で削除してください
-- （管理画面からの削除は RLS の影響を受けません）。
