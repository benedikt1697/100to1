-- 100 к 1: разовая настройка базы.
-- Supabase → ваш проект → SQL Editor → вставить целиком → Run. Можно запускать повторно.

create table if not exists game (
  id int primary key,
  state jsonb not null
);

create table if not exists teams (
  id int primary key,
  name text not null,
  answer jsonb
);

-- team_id = 0, пока ведущий не распределил игрока по командам
create table if not exists players (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  team_id int not null default 0,
  last_seen timestamptz not null default now()
);

alter table game enable row level security;
alter table teams enable row level security;
alter table players enable row level security;

-- Игра одноразовая, ключ в страницах публичный: разрешаем всё всем.
-- Доступ посторонних закрывает ПИН на входе, а не база.
drop policy if exists "open_all" on game;
drop policy if exists "open_all" on teams;
drop policy if exists "open_all" on players;
create policy "open_all" on game for all to anon, authenticated using (true) with check (true);
create policy "open_all" on teams for all to anon, authenticated using (true) with check (true);
create policy "open_all" on players for all to anon, authenticated using (true) with check (true);

-- Права публичного ключа на чтение и запись. В новых проектах Supabase они не выдаются автоматически:
-- без этого сервер отвечает "permission denied for table" (42501).
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on game, teams, players to anon, authenticated;
