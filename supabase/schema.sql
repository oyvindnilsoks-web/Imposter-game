-- Imposter game: database for Supabase.
--
-- Run this whole file once in the Supabase SQL editor (Dashboard -> SQL Editor).
-- It is safe to run again later: it only creates what is missing and replaces the functions.
--
-- How it is locked down:
--   * The browser never touches the tables directly. The only table it may read is
--     imposter_games (code, phase, round, result), so Realtime can tell it "something changed".
--   * Everything else goes through the imposter_* functions below. They check the host key or
--     the player key, so nobody can vote for someone else or see who voted for whom.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists imposter_games (
  code text primary key,
  phase text not null default 'lobby'
    check (phase in ('lobby', 'ready', 'voting', 'result', 'ended')),
  round integer not null default 0,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists imposter_secrets (
  code text primary key references imposter_games (code) on delete cascade,
  host_secret text not null
);

create table if not exists imposter_players (
  id uuid primary key default gen_random_uuid(),
  game_code text not null references imposter_games (code) on delete cascade,
  name text not null,
  avatar text not null,
  secret text not null,
  eliminated boolean not null default false,
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  unique (game_code, secret)
);

create index if not exists imposter_players_game_idx on imposter_players (game_code);

create table if not exists imposter_votes (
  game_code text not null references imposter_games (code) on delete cascade,
  round integer not null,
  voter_id uuid not null references imposter_players (id) on delete cascade,
  target_id uuid not null references imposter_players (id) on delete cascade,
  primary key (game_code, round, voter_id)
);

-- Added later: impostors, winner and runoff votes. Safe to run again.
alter table imposter_players add column if not exists is_impostor boolean not null default false;
alter table imposter_games add column if not exists winner text;
alter table imposter_games add column if not exists runoff_ids uuid[];
alter table imposter_games add column if not exists candidate_ids uuid[];
alter table imposter_games add column if not exists in_runoff boolean not null default false;
alter table imposter_games add column if not exists killed_ids uuid[];
-- Number of votes so far. It travels with the live update, so screens can show progress without asking again.
alter table imposter_games add column if not exists vote_count integer not null default 0;

-- Keeps the player list in the order people joined, even when two join in the same moment.
alter table imposter_players alter column joined_at set default clock_timestamp();

-- The night: the impostors choose who to kill. night_no counts the nights, night_ends_at is the
-- deadline, and night_result says what happened ({"killedId": ... or null}).
alter table imposter_games add column if not exists night_no integer not null default 0;
alter table imposter_games add column if not exists night_ends_at timestamptz;
alter table imposter_games add column if not exists night_result jsonb;
-- Counts the rounds of play with the same players (New round). Screens use it to start fresh.
alter table imposter_games add column if not exists series integer not null default 0;

alter table imposter_games drop constraint if exists imposter_games_phase_check;
alter table imposter_games add constraint imposter_games_phase_check
  check (phase in ('lobby', 'ready', 'night', 'task', 'voting', 'result', 'over', 'ended'));

-- What each impostor wants to kill tonight. Only the impostors can see this (through get_state).
create table if not exists imposter_night_picks (
  game_code text not null references imposter_games (code) on delete cascade,
  impostor_id uuid not null references imposter_players (id) on delete cascade,
  target_id uuid not null references imposter_players (id) on delete cascade,
  primary key (game_code, impostor_id)
);

-- The team pot: crew and players who are out solve English tasks, and the pot unlocks help.
alter table imposter_games add column if not exists pot integer not null default 0;
alter table imposter_games add column if not exists pot_level integer not null default 0;
alter table imposter_games add column if not exists shield_ready boolean not null default false;
alter table imposter_games add column if not exists clue_ids uuid[];
alter table imposter_players add column if not exists current_task integer;

-- More help from the pot (levels 3 to 6), and the impostors' secret missions and cards.
alter table imposter_games add column if not exists detective_ids uuid[];
alter table imposter_games add column if not exists revive_charges integer not null default 0;
alter table imposter_games add column if not exists double_vote_ready boolean not null default false;
alter table imposter_games add column if not exists double_round boolean not null default false;
alter table imposter_games add column if not exists double_kill_ready boolean not null default false;
alter table imposter_players add column if not exists eliminated_at timestamptz;
alter table imposter_players add column if not exists mission jsonb;
alter table imposter_players add column if not exists card text;
alter table imposter_players add column if not exists missions_done integer not null default 0;

-- Seeing your role: once, before the first vote. Coming back: the first two players out can earn their way back.
alter table imposter_players add column if not exists role_seen_at timestamptz;
alter table imposter_players add column if not exists out_rank integer;
alter table imposter_players add column if not exists comeback_points integer not null default 0;
alter table imposter_players add column if not exists comeback_used boolean not null default false;

-- What the players who are out think: who they suspect. Only the players who are out can see this.
create table if not exists imposter_ghost_picks (
  game_code text not null references imposter_games (code) on delete cascade,
  ghost_id uuid not null references imposter_players (id) on delete cascade,
  target_id uuid not null references imposter_players (id) on delete cascade,
  primary key (game_code, ghost_id)
);

-- The duel: when one impostor and one crew member are left, they play rock, paper, scissors (best of 5).
-- duel = {"a": id, "b": id, "scoreA": 0, "scoreB": 0, "round": 1, "history": [...], "winnerId": id}
-- The moves stay in imposter_duel_moves until both have played, so nobody can see the other's move first.
alter table imposter_games add column if not exists duel jsonb;
alter table imposter_games drop constraint if exists imposter_games_phase_check;
alter table imposter_games add constraint imposter_games_phase_check
  check (phase in ('lobby', 'ready', 'night', 'task', 'voting', 'result', 'duel', 'over', 'ended'));

-- The fixed rhythm of a round: night, then the task round, then the vote. Both rounds have a timer.
-- task_kind is the kind of task everybody gets in the task round, grade is the class level
-- (0 = all, 5 = 5th grade, 7 = 7th grade).
alter table imposter_games add column if not exists task_ends_at timestamptz;
alter table imposter_games add column if not exists task_kind text;
alter table imposter_games add column if not exists vote_ends_at timestamptz;
alter table imposter_games add column if not exists grade integer not null default 0;
alter table imposter_games drop constraint if exists imposter_games_grade_check;
alter table imposter_games add constraint imposter_games_grade_check check (grade in (0, 5, 7));

-- The host picks this: true = in pairs, false = one by one. Null is a game from before the choice, where anything goes.
alter table imposter_games add column if not exists pairs boolean;
create table if not exists imposter_duel_moves (
  game_code text not null references imposter_games (code) on delete cascade,
  player_id uuid not null references imposter_players (id) on delete cascade,
  move text not null check (move in ('rock', 'paper', 'scissors')),
  primary key (game_code, player_id)
);

-- The tasks. The answers stay here: the browser only gets the question and the choices.
create table if not exists imposter_tasks (
  id serial primary key,
  kind text not null check (kind in ('choice', 'order')),
  prompt text not null,
  options text[] not null,
  answer text not null,
  unique (prompt, answer)
);

-- How many tasks each player has answered in the task round. Everybody, impostors too, so the board
-- can show who is working without showing roles.
alter table imposter_players add column if not exists sabotaged boolean not null default false;

-- The shield of the round: the crew needs round_goal right answers in the task round. Then the next kill fails.
-- sabotages lists what the impostors have done in this task round (never who), and nobody can answer until freeze_until.
alter table imposter_games add column if not exists round_points integer not null default 0;
alter table imposter_games add column if not exists round_goal integer not null default 0;
alter table imposter_games add column if not exists sabotages text[] not null default '{}';
alter table imposter_games add column if not exists freeze_until timestamptz;
alter table imposter_players add column if not exists task_answers integer not null default 0;

alter table imposter_tasks drop constraint if exists imposter_tasks_kind_check;
alter table imposter_tasks add constraint imposter_tasks_kind_check check (kind in ('choice', 'order', 'type'));
alter table imposter_tasks add column if not exists grade integer not null default 0;
alter table imposter_tasks add column if not exists theme text not null default 'words';

create table if not exists imposter_task_log (
  id bigserial primary key,
  game_code text not null references imposter_games (code) on delete cascade,
  player_id uuid not null references imposter_players (id) on delete cascade,
  task_id integer not null references imposter_tasks (id) on delete cascade,
  round integer not null,
  correct boolean not null,
  counted boolean not null,
  answered_at timestamptz not null default now()
);
create index if not exists imposter_task_log_player_idx on imposter_task_log (game_code, player_id, round);

-- ---------------------------------------------------------------------------
-- Security
-- ---------------------------------------------------------------------------

alter table imposter_games enable row level security;
alter table imposter_secrets enable row level security;
alter table imposter_players enable row level security;
alter table imposter_votes enable row level security;
alter table imposter_night_picks enable row level security;
alter table imposter_tasks enable row level security;
alter table imposter_task_log enable row level security;
alter table imposter_ghost_picks enable row level security;

revoke all on imposter_games, imposter_secrets, imposter_players, imposter_votes, imposter_night_picks,
  imposter_tasks, imposter_task_log, imposter_ghost_picks
  from anon, authenticated;

grant select on imposter_games to anon, authenticated;

drop policy if exists imposter_games_read on imposter_games;
create policy imposter_games_read on imposter_games
  for select to anon, authenticated using (true);

-- Lets the browser get a live "something changed" signal. If Realtime is off, the pages still
-- work: they also check for changes every few seconds.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'imposter_games'
     ) then
    alter publication supabase_realtime add table imposter_games;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Internal helpers (not callable from the browser)
-- ---------------------------------------------------------------------------

create or replace function imposter_normalize_name(p_name text)
returns text
language plpgsql
immutable
as $$
declare
  v_name text;
begin
  v_name := btrim(left(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 30));
  if v_name = '' then
    raise exception 'Please enter your name.';
  end if;
  return v_name;
end;
$$;

-- Finds the game, locks it so votes are counted one at a time, and checks the host key.
create or replace function imposter_lock_host_game(p_code text, p_host_secret text)
returns imposter_games
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;
  if p_host_secret is null or not exists (
    select 1 from imposter_secrets s where s.code = v_game.code and s.host_secret = p_host_secret
  ) then
    raise exception 'Only the host can do this.';
  end if;
  return v_game;
end;
$$;

-- Marks a player as out. The first two players out are ranked: they can earn their way back.
create or replace function imposter_mark_out(p_player uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
  v_ranked integer;
begin
  select game_code into v_code from imposter_players where id = p_player;
  select count(*) into v_ranked from imposter_players where game_code = v_code and out_rank is not null;
  update imposter_players
     set eliminated = true,
         eliminated_at = now(),
         out_rank = case when out_rank is null and v_ranked < 2 then v_ranked + 1 else out_rank end
   where id = p_player;
end;
$$;

-- Who has won so far: 'crew' (no impostors left), 'duel' (one impostor against one crew member),
-- 'impostors' (as many impostors as crew) or null (the game goes on).
create or replace function imposter_outcome(p_code text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_crew integer;
  v_impostors integer;
begin
  select count(*) filter (where not is_impostor), count(*) filter (where is_impostor)
    into v_crew, v_impostors
    from imposter_players where game_code = p_code and not eliminated;
  if v_impostors = 0 then
    return 'crew';
  elsif v_impostors = 1 and v_crew = 1 then
    return 'duel';
  elsif v_impostors >= v_crew then
    return 'impostors';
  end if;
  return null;
end;
$$;

-- Starts the duel between the last two players. The order (a, b) is the join order, so it says nothing
-- about who is the impostor.
create or replace function imposter_start_duel(p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
begin
  select array_agg(id order by joined_at, id) into v_ids
    from imposter_players where game_code = p_code and not eliminated;
  delete from imposter_duel_moves where game_code = p_code;
  update imposter_games
     set phase = 'duel',
         winner = null,
         duel = jsonb_build_object('a', v_ids[1], 'b', v_ids[2], 'scoreA', 0, 'scoreB', 0, 'round', 1, 'history', '[]'::jsonb),
         updated_at = now()
   where code = p_code;
end;
$$;

-- Counts the votes, crosses out the player with the most votes, and shows the result.
-- A tie (or no votes at all) means nobody is voted out.
create or replace function imposter_close_vote_internal(p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_counts jsonb := '{}'::jsonb;
  v_max bigint := 0;
  v_leaders uuid[];
  v_tie boolean;
  v_out uuid;
  v_cast integer;
  v_runoff uuid[];
  v_phase text := 'result';
  v_winner text;
  v_crew integer;
  v_impostors integer;
  r record;
begin
  select * into v_game from imposter_games where code = p_code;

  -- Only the candidates are counted (everyone in a normal round, the tied players in a runoff).
  for r in
    select p.id,
           -- With the double vote from the pot, every crew vote counts twice.
           (select coalesce(sum(case when v_game.double_round and not vp.is_impostor then 2 else 1 end), 0)
              from imposter_votes v
              join imposter_players vp on vp.id = v.voter_id
             where v.game_code = v_game.code and v.round = v_game.round and v.target_id = p.id) as n
      from imposter_players p
     where p.game_code = v_game.code and not p.eliminated
       and (v_game.candidate_ids is null or p.id = any(v_game.candidate_ids))
  loop
    v_counts := v_counts || jsonb_build_object(r.id::text, r.n);
    if r.n > v_max then
      v_max := r.n;
    end if;
  end loop;

  select array_agg(key::uuid) into v_leaders
    from jsonb_each_text(v_counts)
   where value::bigint = v_max;

  v_tie := v_max = 0 or coalesce(array_length(v_leaders, 1), 0) <> 1;
  v_out := case when v_tie then null else v_leaders[1] end;

  -- A tie means a runoff between the tied players. A tie in the runoff itself, or no votes at all,
  -- means nobody is out and the next vote is a normal one.
  if v_tie and v_max > 0 and not v_game.in_runoff then
    v_runoff := v_leaders;
  end if;

  if v_out is not null then
    perform imposter_mark_out(v_out);

    -- The crew wins when all impostors are out. The impostors win when they are as many as the crew.
    -- One impostor against one crew member: a duel decides.
    v_winner := imposter_outcome(v_game.code);
    if v_winner = 'duel' then
      v_phase := 'duel';
      v_winner := null;
    elsif v_winner is not null then
      v_phase := 'over';
    end if;
  end if;

  select count(*) into v_cast
    from imposter_votes where game_code = v_game.code and round = v_game.round;

  -- Impostor missions: voting for the crew member who was voted out, and staying in the game.
  if v_out is not null and not (select is_impostor from imposter_players where id = v_out) then
    for r in
      select v.voter_id from imposter_votes v join imposter_players p on p.id = v.voter_id
       where v.game_code = v_game.code and v.round = v_game.round and v.target_id = v_out and p.is_impostor
    loop
      perform imposter_mission_step(r.voter_id, 'vote_hit');
    end loop;
  end if;
  for r in
    select id from imposter_players where game_code = v_game.code and is_impostor and not eliminated
  loop
    perform imposter_mission_step(r.id, 'survive');
  end loop;

  update imposter_games
     set phase = v_phase,
         winner = v_winner,
         runoff_ids = v_runoff,
         killed_ids = null,
         night_result = null,
         double_round = false,
         vote_count = v_cast,
         result = jsonb_build_object(
           'round', v_game.round,
           'counts', v_counts,
           'eliminatedId', v_out,
           'tie', v_tie,
           'votesCast', v_cast,
           'runoffIds', to_jsonb(v_runoff),
           'doubled', v_game.double_round
         ),
         updated_at = now()
   where code = v_game.code;

  -- A revive from the pot brings back a crew member who was just voted out.
  if v_out is not null and not (select is_impostor from imposter_players where id = v_out) then
    perform imposter_try_revive(v_game.code);
  end if;

  if v_phase = 'duel' then
    perform imposter_start_duel(v_game.code);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Functions the browser calls
-- ---------------------------------------------------------------------------

-- Host: make a new game. Returns the 4-letter game code.
create or replace function imposter_create_game(p_host_secret text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  c_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  i integer;
begin
  if p_host_secret is null or length(p_host_secret) < 16 then
    raise exception 'Invalid host key. Reload the page.';
  end if;

  -- Old games clean themselves up.
  delete from imposter_games where updated_at < now() - interval '1 day';

  loop
    v_code := '';
    for i in 1..4 loop
      v_code := v_code || substr(c_alphabet, 1 + floor(random() * length(c_alphabet))::integer, 1);
    end loop;
    exit when not exists (select 1 from imposter_games where code = v_code);
  end loop;

  insert into imposter_games (code) values (v_code);
  insert into imposter_secrets (code, host_secret) values (v_code, p_host_secret);
  return v_code;
end;
$$;

-- Player: join the lobby. Joining again with the same key just returns the same player.
create or replace function imposter_join_game(p_code text, p_name text, p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_avatars constant text[] := array[
    '🐰', '🦊', '🐻', '🐸', '🐨', '🐯', '🦉', '🐵', '🐼', '🐙', '🦁', '🐧', '🐮', '🐷', '🦄', '🐊'
  ];
  v_game imposter_games;
  v_player imposter_players;
  v_name text;
  v_count integer;
begin
  if p_secret is null or length(p_secret) < 16 then
    raise exception 'Invalid player. Reload the page.';
  end if;

  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;

  select * into v_player from imposter_players
   where game_code = v_game.code and secret = p_secret;
  if found then
    update imposter_players set last_seen = now() where id = v_player.id;
    return jsonb_build_object('playerId', v_player.id, 'code', v_game.code);
  end if;

  if v_game.phase <> 'lobby' then
    raise exception 'The game has already started.';
  end if;

  select count(*) into v_count from imposter_players where game_code = v_game.code;
  if v_count >= 40 then
    raise exception 'The game is full.';
  end if;

  v_name := imposter_normalize_name(p_name);
  -- A pair is one player with the name "Ola & Kari". In a pairs game one pupil can still play alone.
  if v_game.pairs = false and position(' & ' in v_name) > 0 then
    raise exception 'In this game everybody plays alone.';
  end if;
  if exists (
    select 1 from imposter_players where game_code = v_game.code and lower(name) = lower(v_name)
  ) then
    raise exception 'That name is taken. Please pick another one.';
  end if;

  insert into imposter_players (game_code, name, avatar, secret)
  values (v_game.code, v_name, c_avatars[1 + (v_count % array_length(c_avatars, 1))], p_secret)
  returning * into v_player;

  update imposter_games set updated_at = now() where code = v_game.code;
  return jsonb_build_object('playerId', v_player.id, 'code', v_game.code);
end;
$$;

-- Host: start the game (needs at least 3 players).
create or replace function imposter_start_game(p_code text, p_host_secret text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if v_game.phase <> 'lobby' then
    raise exception 'The game has already started.';
  end if;
  if (select count(*) from imposter_players where game_code = v_game.code) < 3 then
    raise exception 'You need at least 3 players to start.';
  end if;
  update imposter_games set phase = 'ready', updated_at = now() where code = v_game.code;
end;
$$;

-- Host: pick the impostors. Only possible before the first vote.
create or replace function imposter_set_impostors(p_code text, p_host_secret text, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
  v_ids uuid[] := coalesce(p_ids, '{}');
begin
  if v_game.phase <> 'ready' then
    raise exception 'You can only pick the impostors before the first vote.';
  end if;
  if exists (
    select 1 from unnest(v_ids) as x(id)
     where not exists (select 1 from imposter_players p where p.id = x.id and p.game_code = v_game.code)
  ) then
    raise exception 'Invalid choice.';
  end if;
  update imposter_players set is_impostor = (id = any(v_ids)) where game_code = v_game.code;
  -- Every impostor gets a secret mission. The others have none.
  update imposter_players
     set mission = case when id = any(v_ids) then imposter_new_mission() else null end,
         card = null,
         missions_done = 0,
         role_seen_at = null
   where game_code = v_game.code;
  update imposter_games set updated_at = now() where code = v_game.code;
end;
$$;

-- Host: open the vote for the next round. After a tie it is a runoff between the tied players.
-- Opens the vote. Used by the host, and by the task round when its time is up.
create or replace function imposter_start_vote_internal(p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
begin
  select * into v_game from imposter_games where code = p_code;

  -- Too few players left: there is nothing to vote on.
  if (select count(*) from imposter_players where game_code = v_game.code and not eliminated) < 2 then
    raise exception 'At least two players must be left to vote.';
  end if;

  update imposter_games
     set phase = 'voting',
         round = round + 1,
         result = null,
         candidate_ids = v_game.runoff_ids,
         in_runoff = v_game.runoff_ids is not null,
         vote_count = 0,
         runoff_ids = null,
         night_result = null,
         task_ends_at = null,
         task_kind = null,
         vote_ends_at = now() + interval '90 seconds',
         double_round = double_vote_ready,
         double_vote_ready = false,
         updated_at = now()
   where code = v_game.code;
end;
$$;

create or replace function imposter_start_vote(p_code text, p_host_secret text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
  v_impostors integer;
  v_crew integer;
begin
  if v_game.phase not in ('ready', 'result', 'task') then
    raise exception 'You can''t start a vote now.';
  end if;

  if v_game.phase = 'ready' then
    select count(*) filter (where is_impostor), count(*) filter (where not is_impostor)
      into v_impostors, v_crew
      from imposter_players where game_code = v_game.code;
    if v_impostors < 1 then
      raise exception 'Pick at least one impostor first.';
    end if;
    if v_impostors >= v_crew then
      raise exception 'There must be more crew than impostors.';
    end if;
  end if;

  perform imposter_start_vote_internal(v_game.code);
end;
$$;

-- Host: choose the level of the tasks (0 = all, 5 = 5th grade, 7 = 7th grade).
create or replace function imposter_set_grade(p_code text, p_host_secret text, p_grade integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if p_grade not in (0, 5, 7) then
    raise exception 'Pick 5th grade, 7th grade or all.';
  end if;
  update imposter_games set grade = p_grade, updated_at = now() where code = v_game.code;
end;
$$;

-- Host: one by one or in pairs. Only for new players, so it is open in the lobby only.
create or replace function imposter_set_pairs(p_code text, p_host_secret text, p_pairs boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if v_game.phase <> 'lobby' then
    raise exception 'The game has already started.';
  end if;
  update imposter_games set pairs = coalesce(p_pairs, false), updated_at = now() where code = v_game.code;
end;
$$;

-- Marks a player as killed. It counts like a player being out, and it can end the game.
-- p_phase is the phase to go back to when the game is not over.
create or replace function imposter_kill_internal(p_code text, p_player uuid, p_phase text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_crew integer;
  v_impostors integer;
  v_phase text := p_phase;
  v_winner text;
  v_runoff uuid[];
begin
  select * into v_game from imposter_games where code = p_code;
  perform imposter_mark_out(p_player);

  v_winner := imposter_outcome(v_game.code);
  if v_winner = 'duel' then
    v_phase := 'duel';
    v_winner := null;
  elsif v_winner is not null then
    v_phase := 'over';
  end if;

  -- A waiting runoff loses a candidate. With fewer than two left, the next vote is a normal one.
  v_runoff := array_remove(v_game.runoff_ids, p_player);
  if coalesce(array_length(v_runoff, 1), 0) < 2 then
    v_runoff := null;
  end if;

  update imposter_games
     set phase = v_phase,
         winner = v_winner,
         runoff_ids = v_runoff,
         killed_ids = coalesce(killed_ids, '{}') || p_player,
         updated_at = now()
   where code = v_game.code;

  if v_phase = 'duel' and v_game.phase <> 'duel' then
    perform imposter_start_duel(v_game.code);
  end if;

  -- A revive from the pot brings a crew member straight back.
  if not (select is_impostor from imposter_players where id = p_player) then
    perform imposter_try_revive(v_game.code);
  end if;
end;
$$;

-- Host: mark a player as killed. Used between rounds, before the next vote, for the one the
-- impostors got rid of (when the night is not played on the phones).
create or replace function imposter_kill_player(p_code text, p_host_secret text, p_player uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
  v_target imposter_players;
begin
  if v_game.phase not in ('ready', 'result') then
    raise exception 'You can only mark a kill before a vote.';
  end if;
  if not exists (select 1 from imposter_players where game_code = v_game.code and is_impostor) then
    raise exception 'Pick the impostors first.';
  end if;

  select * into v_target from imposter_players where id = p_player and game_code = v_game.code;
  if not found or v_target.eliminated then
    raise exception 'Invalid choice.';
  end if;

  perform imposter_kill_internal(v_game.code, v_target.id, v_game.phase);
end;
$$;

-- Ends the night. The player most impostors picked is killed, but only when more than half of the
-- impostors still in the game picked that same player. Otherwise nobody is killed.
create or replace function imposter_close_night_internal(p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_alive integer;
  v_target uuid;
  v_second uuid;
  v_back text;
  v_shielded boolean := false;
  r record;
begin
  select * into v_game from imposter_games where code = p_code;
  select count(*) into v_alive
    from imposter_players where game_code = v_game.code and is_impostor and not eliminated;

  select n.target_id into v_target
    from imposter_night_picks n
    join imposter_players i on i.id = n.impostor_id and not i.eliminated
    join imposter_players t on t.id = n.target_id and not t.eliminated and not t.is_impostor
   where n.game_code = v_game.code
   group by n.target_id
  having count(*) * 2 > v_alive
   limit 1;

  -- The double kill card: the second most picked player dies too.
  if v_target is not null and v_game.double_kill_ready then
    select n.target_id into v_second
      from imposter_night_picks n
      join imposter_players i on i.id = n.impostor_id and not i.eliminated
      join imposter_players t on t.id = n.target_id and not t.eliminated and not t.is_impostor
     where n.game_code = v_game.code and n.target_id <> v_target
     group by n.target_id
     order by count(*) desc, random()
     limit 1;
  end if;

  -- A shield from the pot stops the kill, once.
  if v_target is not null and v_game.shield_ready then
    v_target := null;
    v_second := null;
    v_shielded := true;
  end if;

  -- Impostor mission: picked a player who died.
  if v_target is not null then
    for r in
      select impostor_id from imposter_night_picks
       where game_code = v_game.code and (target_id = v_target or target_id = v_second)
    loop
      perform imposter_mission_step(r.impostor_id, 'night_kill');
    end loop;
  end if;

  v_back := 'task';
  delete from imposter_night_picks where game_code = v_game.code;
  update imposter_players set current_task = null, task_answers = 0, sabotaged = false where game_code = v_game.code;

  update imposter_games
     set phase = v_back,
         night_ends_at = null,
         -- Level 2 of the pot gives the crew more time in every task round.
         task_ends_at = now() + case when pot_level >= 2 then interval '90 seconds' else interval '75 seconds' end,
         round_points = 0,
         sabotages = '{}',
         freeze_until = null,
         task_kind = (
           select kind from imposter_tasks t
            where t.grade in (0, v_game.grade) or v_game.grade = 0
            group by kind order by random() limit 1
         ),
         night_result = jsonb_build_object('night', v_game.night_no, 'killedId', v_target, 'killedId2', v_second, 'shielded', v_shielded),
         -- A shield lasts for one night. The crew earns a new one in the task round.
         shield_ready = false,
         double_kill_ready = false,
         updated_at = now()
   where code = v_game.code;

  if v_target is not null then
    perform imposter_kill_internal(v_game.code, v_target, v_back);
  end if;
  if v_second is not null then
    perform imposter_kill_internal(v_game.code, v_second, v_back);
  end if;

  -- Two right answers for each player who is in, and one for each who is out (they help too), counted after the kill.
  -- Impostors count like everybody else, so the goal says nothing about roles.
  update imposter_games
     set round_goal = (select 2 * count(*) filter (where not eliminated) + count(*) filter (where eliminated)
                         from imposter_players where game_code = v_game.code)
   where code = v_game.code;
end;
$$;

-- Host: start the night. The impostors choose who to kill, in the time given.
create or replace function imposter_start_night(p_code text, p_host_secret text, p_seconds integer default 60)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
  v_impostors integer;
  v_crew integer;
begin
  if v_game.phase not in ('ready', 'result') then
    raise exception 'You can''t start the night now.';
  end if;

  select count(*) filter (where is_impostor and not eliminated), count(*) filter (where not is_impostor and not eliminated)
    into v_impostors, v_crew
    from imposter_players where game_code = v_game.code;
  if not exists (select 1 from imposter_players where game_code = v_game.code and is_impostor) then
    raise exception 'Pick the impostors first.';
  end if;
  if v_impostors >= v_crew then
    raise exception 'There must be more crew than impostors.';
  end if;

  delete from imposter_night_picks where game_code = v_game.code;
  update imposter_games
     set phase = 'night',
         night_no = night_no + 1,
         night_ends_at = now() + make_interval(secs => greatest(15, least(coalesce(p_seconds, 60), 300))),
         night_result = null,
         updated_at = now()
   where code = v_game.code;
end;
$$;

-- Impostor: say who you want to kill tonight. You can change it until the night ends.
-- The night ends early when more than half of the impostors have picked the same player.
create or replace function imposter_night_pick(p_code text, p_secret text, p_target uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_me imposter_players;
  v_target imposter_players;
  v_alive integer;
  v_picked integer;
  v_top integer;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;
  if v_game.phase <> 'night' or v_game.night_ends_at < now() then
    raise exception 'It is not night.';
  end if;

  select * into v_me from imposter_players where game_code = v_game.code and secret = p_secret;
  if not found or not v_me.is_impostor or v_me.eliminated then
    raise exception 'Only the impostors can choose.';
  end if;

  select * into v_target from imposter_players where id = p_target and game_code = v_game.code;
  if not found or v_target.eliminated or v_target.is_impostor then
    raise exception 'Invalid choice.';
  end if;

  insert into imposter_night_picks (game_code, impostor_id, target_id)
  values (v_game.code, v_me.id, v_target.id)
  on conflict (game_code, impostor_id) do update set target_id = excluded.target_id;

  select count(*) into v_alive
    from imposter_players where game_code = v_game.code and is_impostor and not eliminated;
  select count(*), coalesce(max(c), 0) into v_picked, v_top from (
    select count(*) as c from imposter_night_picks where game_code = v_game.code group by target_id
  ) x;

  -- Everyone has chosen and most agree: no reason to wait.
  if (select count(*) from imposter_night_picks where game_code = v_game.code) >= v_alive and v_top * 2 > v_alive then
    perform imposter_close_night_internal(v_game.code);
  else
    update imposter_games set updated_at = now() where code = v_game.code;
  end if;
end;
$$;

-- Host: end the night now.
create or replace function imposter_close_night(p_code text, p_host_secret text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if v_game.phase <> 'night' then
    raise exception 'It is not night.';
  end if;
  perform imposter_close_night_internal(v_game.code);
end;
$$;

-- Player: vote for someone. The vote closes by itself when everyone still in the game has voted.
create or replace function imposter_cast_vote(p_code text, p_secret text, p_target uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_voter imposter_players;
  v_target imposter_players;
  v_votes integer;
  v_active integer;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;
  if v_game.phase <> 'voting' then
    raise exception 'There is no open vote.';
  end if;

  select * into v_voter from imposter_players
   where game_code = v_game.code and secret = p_secret;
  if not found or v_voter.eliminated then
    raise exception 'You are not in this vote.';
  end if;

  select * into v_target from imposter_players
   where id = p_target and game_code = v_game.code;
  if not found or v_target.eliminated then
    raise exception 'Invalid choice.';
  end if;
  if v_target.id = v_voter.id then
    raise exception 'You can''t vote for yourself.';
  end if;
  if v_game.candidate_ids is not null and not (v_target.id = any(v_game.candidate_ids)) then
    raise exception 'You can only vote for the players who tied.';
  end if;

  if exists (
    select 1 from imposter_votes
     where game_code = v_game.code and round = v_game.round and voter_id = v_voter.id
  ) then
    raise exception 'You have already voted.';
  end if;

  insert into imposter_votes (game_code, round, voter_id, target_id)
  values (v_game.code, v_game.round, v_voter.id, v_target.id);

  select count(*) into v_votes
    from imposter_votes where game_code = v_game.code and round = v_game.round;
  select count(*) into v_active
    from imposter_players where game_code = v_game.code and not eliminated;

  if v_votes >= v_active then
    perform imposter_close_vote_internal(v_game.code);
  else
    update imposter_games set vote_count = v_votes, updated_at = now() where code = v_game.code;
  end if;
end;
$$;

-- Host: close the vote now (for example when someone lost their connection).
create or replace function imposter_close_vote(p_code text, p_host_secret text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if v_game.phase <> 'voting' then
    raise exception 'There is no open vote.';
  end if;
  perform imposter_close_vote_internal(v_game.code);
end;
$$;

-- Host: play again with the same players. Everything starts over in the lobby, and the host picks
-- new impostors after pressing Start. Late players can join in the lobby.
create or replace function imposter_new_round(p_code text, p_host_secret text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if v_game.phase not in ('over', 'ended') then
    raise exception 'The game is not over yet.';
  end if;

  delete from imposter_votes where game_code = v_game.code;
  delete from imposter_night_picks where game_code = v_game.code;
  delete from imposter_task_log where game_code = v_game.code;
  update imposter_players
     set eliminated = false, is_impostor = false, current_task = null,
         eliminated_at = null, mission = null, card = null, missions_done = 0,
         role_seen_at = null, out_rank = null, comeback_points = 0, comeback_used = false, sabotaged = false
   where game_code = v_game.code;
  delete from imposter_ghost_picks where game_code = v_game.code;
  delete from imposter_duel_moves where game_code = v_game.code;
  update imposter_games
     set phase = 'lobby',
         duel = null,
         round = 0,
         result = null,
         winner = null,
         runoff_ids = null,
         candidate_ids = null,
         in_runoff = false,
         killed_ids = null,
         vote_count = 0,
         night_ends_at = null,
         night_result = null,
         pot = 0,
         pot_level = 0,
         shield_ready = false,
         round_points = 0,
         round_goal = 0,
         sabotages = '{}',
         freeze_until = null,
         clue_ids = null,
         detective_ids = null,
         revive_charges = 0,
         double_vote_ready = false,
         double_round = false,
         double_kill_ready = false,
         series = series + 1,
         updated_at = now()
   where code = v_game.code;
end;
$$;

-- Host: remove a player from the lobby (for example someone who joined twice, or with a name that
-- does not belong). Only possible before the game starts. The player is sent back to the join page.
create or replace function imposter_remove_player(p_code text, p_host_secret text, p_player uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if v_game.phase <> 'lobby' then
    raise exception 'You can only remove players in the lobby.';
  end if;
  delete from imposter_players where id = p_player and game_code = v_game.code;
  if not found then
    raise exception 'Invalid choice.';
  end if;
  update imposter_games set updated_at = now() where code = v_game.code;
end;
$$;

-- Host: bring a player back into the game (for a mistake, or as a reward). It works between rounds,
-- and also after the game is over: if the game is no longer over, it goes on from the last result.
create or replace function imposter_revive_internal(p_code text, p_player uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_crew integer;
  v_impostors integer;
  v_phase text;
  v_winner text;
begin
  select * into v_game from imposter_games where code = p_code;
  v_phase := v_game.phase;
  v_winner := v_game.winner;
  update imposter_players set eliminated = false, eliminated_at = null where id = p_player;
  delete from imposter_ghost_picks where ghost_id = p_player;

  if exists (select 1 from imposter_players where game_code = v_game.code and is_impostor) then
    v_winner := imposter_outcome(v_game.code);
    if v_winner = 'duel' then
      v_phase := 'duel';
      v_winner := null;
    elsif v_winner is not null then
      v_phase := 'over';
    elsif v_game.phase in ('over', 'duel') then
      v_phase := case when v_game.round > 0 then 'result' else 'ready' end;
      v_winner := null;
    end if;
  end if;

  update imposter_games
     set phase = v_phase,
         winner = v_winner,
         duel = case when v_phase in ('duel', 'over') then duel else null end,
         killed_ids = nullif(array_remove(killed_ids, p_player), '{}'),
         updated_at = now()
   where code = v_game.code;
  if v_phase = 'duel' and v_game.phase <> 'duel' then
    perform imposter_start_duel(v_game.code);
  elsif v_phase <> 'duel' then
    delete from imposter_duel_moves where game_code = v_game.code;
  end if;
end;
$$;

-- A revive from the pot: the crew member who went out last comes back.
create or replace function imposter_try_revive(p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_player uuid;
begin
  if (select revive_charges from imposter_games where code = p_code) <= 0 then
    return;
  end if;
  select id into v_player from imposter_players
   where game_code = p_code and eliminated and not is_impostor
   order by eliminated_at desc nulls last, id
   limit 1;
  if v_player is null then
    return;
  end if;
  perform imposter_revive_internal(p_code, v_player);
  update imposter_games set revive_charges = revive_charges - 1 where code = p_code;
end;
$$;

-- Host: bring a player back into the game (for a mistake, or as a reward). It works between rounds,
-- and also after the game is over: if the game is no longer over, it goes on from the last result.
create or replace function imposter_revive_player(p_code text, p_host_secret text, p_player uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if v_game.phase not in ('ready', 'result', 'duel', 'over') then
    raise exception 'You can bring someone back between rounds.';
  end if;
  if not exists (
    select 1 from imposter_players where id = p_player and game_code = v_game.code and eliminated
  ) then
    raise exception 'Invalid choice.';
  end if;
  perform imposter_revive_internal(v_game.code, p_player);
end;
$$;

-- Host: end the game for everyone.
create or replace function imposter_end_game(p_code text, p_host_secret text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  update imposter_games set phase = 'ended', result = null, updated_at = now()
   where code = v_game.code;
end;
$$;

-- Who may solve tasks: players who are out (any time the game is on), and crew still in during the night.
create or replace function imposter_can_task(p_phase text, p_eliminated boolean, p_impostor boolean)
returns boolean
language sql
immutable
as $$
  select case
    when p_eliminated then p_phase in ('ready', 'night', 'task', 'voting', 'result')
    else p_phase = 'task'
  end;
$$;

-- Points the pot needs for each of the six levels, for a given number of players.
create or replace function imposter_pot_goals(p_players integer)
returns integer[]
language sql
immutable
as $$
  select array[
    ceil(1.5 * p_players)::integer,
    ceil(3.0 * p_players)::integer,
    ceil(5.0 * p_players)::integer,
    ceil(7.0 * p_players)::integer,
    ceil(9.0 * p_players)::integer,
    ceil(12.0 * p_players)::integer
  ];
$$;

-- What each level of the pot gives: 1 clue, 2 extra time, 3 detective, 4 revive, 5 vote reveal, 6 double vote.
create or replace function imposter_unlock_level(p_code text, p_level integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_pick uuid;
  v_impostor uuid;
  v_total integer;
  v_alive integer;
  v_size integer;
  v_group uuid[];
begin
  select * into v_game from imposter_games where code = p_code;
  if p_level = 1 then
    -- Clue: one crew member who is still in is shown to everyone as crew.
    select id into v_pick from imposter_players
     where game_code = p_code and not eliminated and not is_impostor
       and not (id = any(coalesce(v_game.clue_ids, '{}')))
     order by random() limit 1;
    if v_pick is not null then
      update imposter_games set clue_ids = coalesce(clue_ids, '{}') || v_pick where code = p_code;
    end if;
  -- Level 2 (extra time) needs nothing here: imposter_close_night_internal reads pot_level.
  elsif p_level = 3 then
    -- Detective: a group of about 20 percent of the players, with at least one impostor in it.
    select count(*), count(*) filter (where not eliminated) into v_total, v_alive
      from imposter_players where game_code = p_code;
    v_size := least(greatest(3, ceil(0.2 * v_total)::integer), v_alive);
    select id into v_impostor from imposter_players
     where game_code = p_code and is_impostor and not eliminated
     order by random() limit 1;
    if v_impostor is not null then
      select coalesce(array_agg(id), '{}') into v_group from (
        select id from imposter_players
         where game_code = p_code and not eliminated and id <> v_impostor
         order by random() limit v_size - 1
      ) others;
      update imposter_games set detective_ids = v_group || v_impostor where code = p_code;
    end if;
  elsif p_level = 4 then
    update imposter_games set revive_charges = revive_charges + 1 where code = p_code;
    perform imposter_try_revive(p_code);
  elsif p_level = 6 then
    update imposter_games set double_vote_ready = true where code = p_code;
  end if;
end;
$$;

-- A new secret mission for an impostor.
create or replace function imposter_new_mission()
returns jsonb
language sql
volatile
as $$
  select (array[
    jsonb_build_object('type', 'vote_hit', 'goal', 1, 'progress', 0),
    jsonb_build_object('type', 'night_kill', 'goal', 1, 'progress', 0),
    jsonb_build_object('type', 'survive', 'goal', 2, 'progress', 0)
  ])[1 + floor(random() * 3)::integer];
$$;

-- One step of an impostor's mission. When it is done, the impostor gets a card.
create or replace function imposter_mission_step(p_player uuid, p_type text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission jsonb;
  v_cards text[] := array['double_kill', 'break_shield', 'steal'];
begin
  select mission into v_mission from imposter_players where id = p_player;
  if v_mission is null or v_mission ->> 'type' <> p_type then
    return;
  end if;
  v_mission := jsonb_set(v_mission, '{progress}', to_jsonb((v_mission ->> 'progress')::integer + 1));
  if (v_mission ->> 'progress')::integer >= (v_mission ->> 'goal')::integer then
    update imposter_players
       set mission = null, card = v_cards[1 + floor(random() * 3)::integer], missions_done = missions_done + 1
     where id = p_player;
  else
    update imposter_players set mission = v_mission where id = p_player;
  end if;
end;
$$;

-- Impostor: use your card, at night. Double kill makes the next night kill two players, break shield
-- removes the crew's shield, and steal takes points from the pot. A new mission follows.
create or replace function imposter_use_card(p_code text, p_secret text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_me imposter_players;
  v_players integer;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;
  if v_game.phase <> 'night' then
    raise exception 'You can only use a card at night.';
  end if;
  select * into v_me from imposter_players where game_code = v_game.code and secret = p_secret;
  if not found or not v_me.is_impostor or v_me.eliminated then
    raise exception 'Only the impostors can use cards.';
  end if;
  if v_me.card is null then
    raise exception 'You have no card.';
  end if;

  if v_me.card = 'double_kill' then
    if v_game.double_kill_ready then
      raise exception 'A double kill is already ready.';
    end if;
    update imposter_games set double_kill_ready = true where code = v_game.code;
  elsif v_me.card = 'break_shield' then
    if not v_game.shield_ready then
      raise exception 'There is no shield to break.';
    end if;
    update imposter_games set shield_ready = false where code = v_game.code;
  elsif v_me.card = 'steal' then
    select count(*) into v_players from imposter_players where game_code = v_game.code;
    update imposter_games set pot = greatest(0, pot - v_players) where code = v_game.code;
  end if;

  update imposter_players set card = null, mission = imposter_new_mission() where id = v_me.id;
  update imposter_games set updated_at = now() where code = v_game.code;
  return v_me.card;
end;
$$;

-- Player: get the task to solve. You keep the same task until you have answered it.
create or replace function imposter_next_task(p_code text, p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_me imposter_players;
  v_task imposter_tasks;
  v_options text[];
  v_try integer := 0;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code));
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;
  select * into v_me from imposter_players where game_code = v_game.code and secret = p_secret;
  if not found or not imposter_can_task(v_game.phase, v_me.eliminated, v_me.is_impostor) then
    raise exception 'Tasks are open in the task round, or when you are out.';
  end if;

  if v_me.current_task is not null then
    select * into v_task from imposter_tasks where id = v_me.current_task;
  end if;
  if v_task.id is null then
    -- In the task round everybody gets the same kind of task, for the level of the class.
    select * into v_task from imposter_tasks t
     where (v_game.grade = 0 or t.grade in (0, v_game.grade))
       and (v_game.phase <> 'task' or v_game.task_kind is null or t.kind = v_game.task_kind)
       and not exists (
       select 1 from imposter_task_log l where l.player_id = v_me.id and l.task_id = t.id
     )
     order by random() limit 1;
    if v_task.id is null then
      select * into v_task from imposter_tasks t
       where (v_game.grade = 0 or t.grade in (0, v_game.grade))
         and (v_game.phase <> 'task' or v_game.task_kind is null or t.kind = v_game.task_kind)
       order by random() limit 1;
    end if;
    if v_task.id is null then
      select * into v_task from imposter_tasks order by random() limit 1;
    end if;
    update imposter_players set current_task = v_task.id where id = v_me.id;
  end if;

  -- Words to put in order are shuffled, and never come in the right order.
  v_options := coalesce((select array_agg(o order by random()) from unnest(v_task.options) o), '{}');
  if v_task.kind = 'order' then
    while v_options = v_task.options and v_try < 10 loop
      v_options := (select array_agg(o order by random()) from unnest(v_task.options) o);
      v_try := v_try + 1;
    end loop;
  end if;

  return jsonb_build_object('id', v_task.id, 'kind', v_task.kind, 'prompt', v_task.prompt, 'options', to_jsonb(v_options));
end;
$$;

-- Impostor: sabotage the task round, once per round. Everybody sees what happened, nobody sees who did it.
-- time: ten seconds less. freeze: nobody can answer for eight seconds. drain: three points less for the shield.
-- The game is locked before the action is claimed, so simultaneous requests share one deadline.
drop function if exists imposter_sabotage(text, text, integer);
create or replace function imposter_sabotage(p_code text, p_secret text, p_night integer, p_kind text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  g imposter_games;
begin
  if p_kind is null or p_kind not in ('time', 'freeze', 'drain') then
    raise exception 'Invalid choice.';
  end if;
  select * into g from imposter_games where code = upper(btrim(p_code)) for update;
  if not found or g.phase <> 'task' or g.night_no is distinct from p_night
     or g.task_ends_at is null or g.task_ends_at < clock_timestamp() + interval '20 seconds' then
    raise exception 'Too late!';
  end if;
  -- At most two in a round, however many impostors there are, so a big class can still earn the shield.
  -- The row is locked above, so two taps at once cannot both be the second one.
  if cardinality(g.sabotages) >= 2 then
    raise exception 'Two sabotages are used in this round.';
  end if;
  if p_kind = 'freeze' and g.freeze_until > clock_timestamp() then
    raise exception 'The tasks are frozen already.';
  end if;
  if p_kind = 'drain' and g.shield_ready then
    raise exception 'The shield is ready already.';
  end if;
  if p_kind = 'drain' and g.round_points = 0 then
    raise exception 'There are no points to take yet.';
  end if;
  update imposter_players set sabotaged = true
   where game_code = g.code and secret = p_secret and is_impostor and not eliminated and not sabotaged;
  if not found then
    raise exception 'You cannot do that now.';
  end if;
  update imposter_games
     set sabotages = sabotages || p_kind,
         task_ends_at = case when p_kind = 'time' then task_ends_at - interval '10 seconds' else task_ends_at end,
         freeze_until = case when p_kind = 'freeze' then clock_timestamp() + interval '8 seconds' else freeze_until end,
         round_points = case when p_kind = 'drain' then greatest(0, round_points - 3) else round_points end,
         updated_at = now()
   where code = g.code;
end;
$$;

-- Player: answer the task. A right answer adds a point to the team pot, unless you are an impostor
-- or you have reached the limit for this round. Nobody can tell which answers counted.
create or replace function imposter_answer_task(p_code text, p_secret text, p_task integer, p_answer text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_cap constant integer := 4;
  v_game imposter_games;
  v_me imposter_players;
  v_task imposter_tasks;
  v_correct boolean;
  v_counted boolean;
  v_capped boolean := false;
  v_comeback boolean;
  v_points integer;
  v_goals integer[];
  v_pot integer;
  v_level integer;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;
  select * into v_me from imposter_players where game_code = v_game.code and secret = p_secret;
  if not found or not imposter_can_task(v_game.phase, v_me.eliminated, v_me.is_impostor) then
    raise exception 'Tasks are open in the task round, or when you are out.';
  end if;
  if v_me.current_task is distinct from p_task then
    raise exception 'That task is not open any more.';
  end if;
  if v_game.phase = 'task' and v_game.freeze_until > clock_timestamp() then
    raise exception 'Frozen! Wait a moment.';
  end if;

  select * into v_task from imposter_tasks where id = p_task;
  v_correct := lower(regexp_replace(btrim(coalesce(p_answer, '')), '\s+', ' ', 'g')) = lower(v_task.answer);
  -- The first two crew members who go out earn points for themselves, to come back. Not for the pot.
  v_comeback := v_me.eliminated and v_me.out_rank is not null and not v_me.is_impostor and not v_me.comeback_used;
  v_counted := v_correct and not v_me.is_impostor and not v_comeback;
  if v_counted and (
    select count(*) from imposter_task_log
     where game_code = v_game.code and player_id = v_me.id and round = v_game.round and counted
  ) >= c_cap then
    v_counted := false;
    v_capped := true;
  end if;

  insert into imposter_task_log (game_code, player_id, task_id, round, correct, counted)
  values (v_game.code, v_me.id, v_task.id, v_game.round, v_correct, v_counted);
  update imposter_players set current_task = null, task_answers = task_answers + 1 where id = v_me.id;

  if v_comeback and v_correct then
    v_points := v_me.comeback_points + 1;
    update imposter_players set comeback_points = v_points where id = v_me.id;
    if v_points >= 20 then
      update imposter_players set comeback_used = true where id = v_me.id;
      perform imposter_revive_internal(v_game.code, v_me.id);
    end if;
  end if;

  -- In the task round the same answer also counts for the shield.
  if v_counted and v_game.phase = 'task' and v_game.round_goal > 0 then
    update imposter_games
       set round_points = round_points + 1,
           shield_ready = shield_ready or round_points + 1 >= round_goal,
           updated_at = now()
     where code = v_game.code;
  end if;

  if v_counted then
    v_pot := v_game.pot + 1;
    v_level := v_game.pot_level;
    v_goals := imposter_pot_goals((select count(*) from imposter_players where game_code = v_game.code)::integer);
    while v_level < 6 and v_pot >= v_goals[v_level + 1] loop
      v_level := v_level + 1;
      perform imposter_unlock_level(v_game.code, v_level);
    end loop;
    update imposter_games
       set pot = v_pot, pot_level = v_level, updated_at = now()
     where code = v_game.code;
  end if;

  return jsonb_build_object('correct', v_correct, 'answer', v_task.answer, 'capped', v_capped and not v_me.is_impostor);
end;
$$;

-- Player: see your role (and your team, if you are an impostor). You can look as often as you like
-- once the roles are saved.
create or replace function imposter_see_role(p_code text, p_secret text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_me imposter_players;
  v_mates jsonb;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;
  select * into v_me from imposter_players where game_code = v_game.code and secret = p_secret;
  if not found then
    raise exception 'You are not in this game.';
  end if;
  if not exists (select 1 from imposter_players where game_code = v_game.code and is_impostor) then
    raise exception 'The roles are not ready yet.';
  end if;
  if v_game.phase = 'lobby' then
    raise exception 'The roles are not ready yet.';
  end if;
  if v_me.role_seen_at is null then
    update imposter_players set role_seen_at = now() where id = v_me.id;
  end if;
  if v_me.is_impostor then
    select coalesce(jsonb_agg(id order by joined_at, id), '[]'::jsonb) into v_mates
      from imposter_players where game_code = v_game.code and is_impostor and id <> v_me.id;
  end if;
  return jsonb_build_object('role', case when v_me.is_impostor then 'impostor' else 'crew' end, 'mates', v_mates);
end;
$$;

-- Player who is out: say who you think the impostor is. The other players who are out see the table.
create or replace function imposter_ghost_pick(p_code text, p_secret text, p_target uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_me imposter_players;
  v_target imposter_players;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;
  if v_game.phase not in ('ready', 'night', 'voting', 'result') then
    raise exception 'You can not pick now.';
  end if;
  select * into v_me from imposter_players where game_code = v_game.code and secret = p_secret;
  if not found or not v_me.eliminated then
    raise exception 'Only players who are out can use the table.';
  end if;
  select * into v_target from imposter_players where id = p_target and game_code = v_game.code;
  if not found or v_target.eliminated or v_target.id = v_me.id then
    raise exception 'Invalid choice.';
  end if;
  insert into imposter_ghost_picks (game_code, ghost_id, target_id)
  values (v_game.code, v_me.id, v_target.id)
  on conflict (game_code, ghost_id) do update set target_id = excluded.target_id;
  update imposter_games set updated_at = now() where code = v_game.code;
end;
$$;

-- Everyone: what the screen shows. Never says who voted for whom.
-- If p_secret belongs to a player, also returns that player's id and their own vote,
-- and counts them as online. The impostors are only listed for the host, or once the game is over.
drop function if exists imposter_get_state(text, text);
create or replace function imposter_get_state(
  p_code text,
  p_secret text default null,
  p_host_secret text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_me uuid;
  v_my_vote uuid;
  v_players jsonb;
  v_active integer;
  v_votes integer;
  v_is_host boolean := false;
  v_impostors jsonb;
  v_roles_set boolean;
  v_my_impostor boolean := false;
  v_mates jsonb;
  v_night jsonb;
  v_picks jsonb;
  v_mission jsonb;
  v_card text;
  v_vote_list jsonb;
  v_my_row imposter_players;
  v_ghost jsonb;
  v_comeback jsonb;
  v_duel jsonb;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code));
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;

  -- The night ends by itself when the time is up, whoever looks first.
  if v_game.phase = 'night' and v_game.night_ends_at < now() then
    select * into v_game from imposter_games where code = v_game.code for update;
    if v_game.phase = 'night' and v_game.night_ends_at < now() then
      perform imposter_close_night_internal(v_game.code);
    end if;
    select * into v_game from imposter_games where code = v_game.code;
  end if;

  -- The task round and the vote also end by themselves when their time is up.
  if v_game.phase = 'task' and v_game.task_ends_at < now() then
    select * into v_game from imposter_games where code = v_game.code for update;
    if v_game.phase = 'task' and v_game.task_ends_at < now() then
      perform imposter_start_vote_internal(v_game.code);
    end if;
    select * into v_game from imposter_games where code = v_game.code;
  end if;
  if v_game.phase = 'voting' and v_game.vote_ends_at < now() then
    select * into v_game from imposter_games where code = v_game.code for update;
    if v_game.phase = 'voting' and v_game.vote_ends_at < now() then
      perform imposter_close_vote_internal(v_game.code);
    end if;
    select * into v_game from imposter_games where code = v_game.code;
  end if;

  if p_secret is not null then
    select id into v_me from imposter_players where game_code = v_game.code and secret = p_secret;
    -- Only write now and then, so many quick refreshes do not turn into many writes.
    update imposter_players set last_seen = now() where id = v_me and last_seen < now() - interval '5 seconds';
  end if;

  if p_host_secret is not null then
    v_is_host := exists (
      select 1 from imposter_secrets s where s.code = v_game.code and s.host_secret = p_host_secret
    );
  end if;

  if v_me is not null and v_game.phase = 'voting' then
    select target_id into v_my_vote from imposter_votes
     where game_code = v_game.code and round = v_game.round and voter_id = v_me;
  end if;

  if v_is_host or v_game.phase = 'over' then
    select coalesce(jsonb_agg(id order by joined_at, id), '[]'::jsonb)
      into v_impostors
      from imposter_players where game_code = v_game.code and is_impostor;
  end if;

  -- A player can see their own role once the host has saved the impostors.
  -- An impostor also sees the other impostors. Nobody else gets any of this.
  select exists (select 1 from imposter_players where game_code = v_game.code and is_impostor)
    into v_roles_set;
  if v_me is not null and v_roles_set then
    select is_impostor into v_my_impostor from imposter_players where id = v_me;
    if v_my_impostor then
      select coalesce(jsonb_agg(id order by joined_at, id), '[]'::jsonb)
        into v_mates
        from imposter_players where game_code = v_game.code and is_impostor and id <> v_me;
    end if;
  end if;

  if v_me is not null then
    select * into v_my_row from imposter_players where id = v_me;
    -- Coming back: the first two crew members who go out can earn their way back with 20 points.
    if v_my_row.eliminated and v_my_row.out_rank is not null and not v_my_row.is_impostor and not v_my_row.comeback_used then
      v_comeback := jsonb_build_object('points', v_my_row.comeback_points, 'goal', 20);
    end if;
    -- The table of the players who are out. Nobody else sees it.
    if v_my_row.eliminated and v_game.phase in ('ready', 'night', 'task', 'voting', 'result', 'duel') then
      select jsonb_build_object(
               'counts', coalesce((
                 select jsonb_object_agg(target_id::text, c) from (
                   select g.target_id, count(*) as c
                     from imposter_ghost_picks g
                     join imposter_players t on t.id = g.target_id and not t.eliminated
                     join imposter_players gp on gp.id = g.ghost_id and gp.eliminated
                    where g.game_code = v_game.code
                    group by g.target_id
                 ) x
               ), '{}'::jsonb),
               'mine', (select target_id from imposter_ghost_picks where ghost_id = v_me)
             ) into v_ghost;
    end if;
  end if;

  -- Only an impostor sees their own mission and card.
  if v_me is not null and v_my_impostor then
    select mission, card into v_mission, v_card from imposter_players where id = v_me;
  end if;

  -- Vote reveal (level 5): who voted for whom in the round that just ended.
  if v_game.pot_level >= 5 and v_game.phase in ('result', 'over') and v_game.result is not null then
    select coalesce(jsonb_agg(jsonb_build_object('voterId', voter_id, 'targetId', target_id)), '[]'::jsonb)
      into v_vote_list from imposter_votes where game_code = v_game.code and round = v_game.round;
  end if;

  if v_game.phase = 'night' then
    v_night := jsonb_build_object(
      'endsIn', greatest(0, ceil(extract(epoch from (v_game.night_ends_at - now())))::integer),
      'no', v_game.night_no
    );
    -- The picks are only shown to the impostors who are still in the game.
    if v_my_impostor and exists (select 1 from imposter_players where id = v_me and not eliminated) then
      select coalesce(jsonb_object_agg(impostor_id::text, target_id), '{}'::jsonb)
        into v_picks from imposter_night_picks where game_code = v_game.code;
    end if;
  end if;

  -- The duel: everyone sees the score and who has played. Only you see your own move, until both have played.
  if v_game.duel is not null and v_game.phase in ('duel', 'over') then
    v_duel := v_game.duel || jsonb_build_object(
      'played', (select coalesce(jsonb_agg(player_id), '[]'::jsonb) from imposter_duel_moves where game_code = v_game.code),
      'myMove', (select move from imposter_duel_moves where game_code = v_game.code and player_id = v_me)
    );
  end if;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', id,
             'name', name,
             'avatar', avatar,
             'eliminated', eliminated,
             'connected', last_seen > now() - interval '15 seconds',
             -- Open to everybody, and the same for every role: how many tasks, and if one is open.
             'taskCount', case when v_game.phase = 'task' then task_answers else null end,
             'taskOpen', case when v_game.phase = 'task' then (current_task is not null and not eliminated) else null end,
             -- Who has voted, never for whom.
             'voted', case when v_game.phase = 'voting' then exists (
               select 1 from imposter_votes v where v.game_code = imposter_players.game_code and v.round = v_game.round and v.voter_id = imposter_players.id
             ) else null end
           ) order by joined_at, id
         ), '[]'::jsonb)
    into v_players
    from imposter_players where game_code = v_game.code;

  select count(*) into v_active
    from imposter_players where game_code = v_game.code and not eliminated;
  select count(*) into v_votes
    from imposter_votes where game_code = v_game.code and round = v_game.round;

  return jsonb_build_object(
    'code', v_game.code,
    'phase', v_game.phase,
    'round', v_game.round,
    'minPlayers', 3,
    'maxPlayers', 40,
    'players', v_players,
    'activeCount', v_active,
    'voteCount', v_votes,
    'result', v_game.result,
    'winner', v_game.winner,
    'inRunoff', v_game.in_runoff,
    'candidateIds', to_jsonb(v_game.candidate_ids),
    'killedIds', to_jsonb(v_game.killed_ids),
    'impostorIds', v_impostors,
    'meId', v_me,
    'myVote', v_my_vote,
    'myRole', case
      when v_me is null or not v_roles_set then null
      when v_my_impostor then 'impostor'
      else 'crew'
    end,
    'series', v_game.series,
    'pot', case when v_game.phase in ('lobby', 'ended') then null else jsonb_build_object(
      'points', v_game.pot,
      'level', v_game.pot_level,
      'goals', to_jsonb(imposter_pot_goals((select count(*) from imposter_players where game_code = v_game.code)::integer)),
      'shield', v_game.shield_ready,
      'revive', v_game.revive_charges,
      'doubleVote', v_game.double_vote_ready
    ) end,
    -- The shield of this round: how far the crew has come, and if the shield is ready for tonight.
    'shield', case when v_game.round_goal > 0 and v_game.phase in ('task', 'voting', 'result', 'night') then jsonb_build_object(
      'points', least(v_game.round_points, v_game.round_goal),
      'goal', v_game.round_goal,
      'ready', v_game.shield_ready
    ) else null end,
    'detectiveIds', to_jsonb(v_game.detective_ids),
    'doubleRound', case when v_game.phase = 'voting' then v_game.double_round else null end,
    'votes', v_vote_list,
    'mission', v_mission,
    'card', v_card,
    'canSeeRole', case when v_me is null or not v_roles_set then false
      else v_game.phase <> 'lobby'
    end,
    'comeback', v_comeback,
    'ghost', v_ghost,
    'clueIds', to_jsonb(v_game.clue_ids),
    'canTask', case when v_me is null then false else (
      select imposter_can_task(v_game.phase, p.eliminated, p.is_impostor) from imposter_players p where p.id = v_me
    ) end,
    'mates', v_mates,
    'night', v_night,
    'roundNo', v_game.night_no,
    'nightPicks', v_picks,
    'nightResult', case when v_game.phase in ('ready', 'task', 'result') then v_game.night_result else null end,
    'task', case when v_game.phase = 'task' then jsonb_build_object(
      'endsIn', greatest(0, ceil(extract(epoch from (v_game.task_ends_at - now())))::integer),
      'night', v_game.night_no,
      'sabotages', to_jsonb(v_game.sabotages),
      'frozenFor', greatest(0, ceil(extract(epoch from (v_game.freeze_until - clock_timestamp())) * 1000))::integer,
      'canSabotage', exists (select 1 from imposter_players where id = v_me and is_impostor and not eliminated and not sabotaged)
        and cardinality(v_game.sabotages) < 2
        and v_game.task_ends_at >= now() + interval '20 seconds',
      'kind', v_game.task_kind
    ) else null end,
    'voteEndsIn', case when v_game.phase = 'voting' and v_game.vote_ends_at is not null
      then greatest(0, ceil(extract(epoch from (v_game.vote_ends_at - now())))::integer) else null end,
    'grade', v_game.grade,
    'pairs', v_game.pairs,
    'duel', v_duel
  );
end;
$$;

-- The duel: when both players have played, the round is decided. First to 3 wins the duel and the game.
create or replace function imposter_duel_resolve(p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_a uuid;
  v_b uuid;
  v_ma text;
  v_mb text;
  v_w text;
  v_sa integer;
  v_sb integer;
  v_winner_id uuid;
  v_loser_id uuid;
begin
  select * into v_game from imposter_games where code = p_code;
  if v_game.phase <> 'duel' or v_game.duel is null then
    return;
  end if;
  v_a := (v_game.duel->>'a')::uuid;
  v_b := (v_game.duel->>'b')::uuid;
  select move into v_ma from imposter_duel_moves where game_code = p_code and player_id = v_a;
  select move into v_mb from imposter_duel_moves where game_code = p_code and player_id = v_b;
  if v_ma is null or v_mb is null then
    return;
  end if;

  v_w := case
    when v_ma = v_mb then 'tie'
    when (v_ma, v_mb) in (('rock', 'scissors'), ('scissors', 'paper'), ('paper', 'rock')) then 'a'
    else 'b'
  end;
  v_sa := (v_game.duel->>'scoreA')::integer + case when v_w = 'a' then 1 else 0 end;
  v_sb := (v_game.duel->>'scoreB')::integer + case when v_w = 'b' then 1 else 0 end;
  delete from imposter_duel_moves where game_code = p_code;

  if v_sa >= 3 or v_sb >= 3 then
    v_winner_id := case when v_sa >= 3 then v_a else v_b end;
    v_loser_id := case when v_sa >= 3 then v_b else v_a end;
    perform imposter_mark_out(v_loser_id);
  end if;

  update imposter_games
     set duel = v_game.duel || jsonb_build_object(
           'scoreA', v_sa,
           'scoreB', v_sb,
           'round', (v_game.duel->>'round')::integer + 1,
           'history', (v_game.duel->'history') || jsonb_build_array(jsonb_build_object(
             'round', (v_game.duel->>'round')::integer, 'a', v_ma, 'b', v_mb, 'w', v_w)),
           'winnerId', v_winner_id),
         phase = case when v_winner_id is null then 'duel' else 'over' end,
         winner = case when v_winner_id is null then null
           when (select is_impostor from imposter_players where id = v_winner_id) then 'impostors'
           else 'crew' end,
         updated_at = now()
   where code = p_code;
end;
$$;

-- A player in the duel plays rock, paper or scissors. The move cannot be changed once it is in.
create or replace function imposter_duel_move(p_code text, p_secret text, p_move text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_me uuid;
begin
  if p_move is null or p_move not in ('rock', 'paper', 'scissors') then
    raise exception 'Invalid choice.';
  end if;
  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found or v_game.phase <> 'duel' or v_game.duel is null then
    raise exception 'There is no duel right now.';
  end if;
  select id into v_me from imposter_players
   where game_code = v_game.code and secret = p_secret and not eliminated;
  if v_me is null or v_me not in ((v_game.duel->>'a')::uuid, (v_game.duel->>'b')::uuid) then
    raise exception 'Only the two players in the duel can play.';
  end if;
  insert into imposter_duel_moves (game_code, player_id, move)
  values (v_game.code, v_me, p_move)
  on conflict (game_code, player_id) do nothing;
  perform imposter_duel_resolve(v_game.code);
end;
$$;

-- Host: play a random move for a player in the duel who has not played (for example if a phone is off).
create or replace function imposter_duel_random(p_code text, p_host_secret text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
  v_id uuid;
begin
  if v_game.phase <> 'duel' or v_game.duel is null then
    raise exception 'There is no duel right now.';
  end if;
  foreach v_id in array array[(v_game.duel->>'a')::uuid, (v_game.duel->>'b')::uuid] loop
    insert into imposter_duel_moves (game_code, player_id, move)
    values (v_game.code, v_id, (array['rock', 'paper', 'scissors'])[1 + floor(random() * 3)::integer])
    on conflict (game_code, player_id) do nothing;
  end loop;
  perform imposter_duel_resolve(v_game.code);
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------

revoke all on function imposter_normalize_name(text) from public, anon, authenticated;
revoke all on function imposter_lock_host_game(text, text) from public, anon, authenticated;
revoke all on function imposter_close_vote_internal(text) from public, anon, authenticated;
revoke all on function imposter_kill_internal(text, uuid, text) from public, anon, authenticated;
revoke all on function imposter_close_night_internal(text) from public, anon, authenticated;
revoke all on function imposter_start_vote_internal(text) from public, anon, authenticated;

revoke all on function imposter_create_game(text) from public;
revoke all on function imposter_join_game(text, text, text) from public;
revoke all on function imposter_start_game(text, text) from public;
revoke all on function imposter_start_vote(text, text) from public;
revoke all on function imposter_cast_vote(text, text, uuid) from public;
revoke all on function imposter_close_vote(text, text) from public;
revoke all on function imposter_remove_player(text, text, uuid) from public;
revoke all on function imposter_revive_player(text, text, uuid) from public;
revoke all on function imposter_end_game(text, text) from public;
revoke all on function imposter_set_impostors(text, text, uuid[]) from public;
revoke all on function imposter_kill_player(text, text, uuid) from public;
revoke all on function imposter_start_night(text, text, integer) from public;
revoke all on function imposter_set_grade(text, text, integer) from public;
revoke all on function imposter_set_pairs(text, text, boolean) from public;
revoke all on function imposter_night_pick(text, text, uuid) from public;
revoke all on function imposter_close_night(text, text) from public;
revoke all on function imposter_next_task(text, text) from public;
revoke all on function imposter_sabotage(text, text, integer, text) from public;
revoke all on function imposter_answer_task(text, text, integer, text) from public;
revoke all on function imposter_can_task(text, boolean, boolean) from public, anon, authenticated;
revoke all on function imposter_pot_goals(integer) from public, anon, authenticated;
revoke all on function imposter_new_round(text, text) from public;
revoke all on function imposter_mark_out(uuid) from public, anon, authenticated;
revoke all on function imposter_see_role(text, text) from public;
revoke all on function imposter_ghost_pick(text, text, uuid) from public;
revoke all on function imposter_use_card(text, text) from public;
revoke all on function imposter_revive_internal(text, uuid) from public, anon, authenticated;
revoke all on function imposter_try_revive(text) from public, anon, authenticated;
revoke all on function imposter_unlock_level(text, integer) from public, anon, authenticated;
revoke all on function imposter_new_mission() from public, anon, authenticated;
revoke all on function imposter_mission_step(uuid, text) from public, anon, authenticated;
revoke all on function imposter_get_state(text, text, text) from public;

grant execute on function imposter_create_game(text) to anon, authenticated;
grant execute on function imposter_join_game(text, text, text) to anon, authenticated;
grant execute on function imposter_start_game(text, text) to anon, authenticated;
grant execute on function imposter_start_vote(text, text) to anon, authenticated;
grant execute on function imposter_cast_vote(text, text, uuid) to anon, authenticated;
grant execute on function imposter_close_vote(text, text) to anon, authenticated;
grant execute on function imposter_remove_player(text, text, uuid) to anon, authenticated;
grant execute on function imposter_revive_player(text, text, uuid) to anon, authenticated;
grant execute on function imposter_end_game(text, text) to anon, authenticated;
grant execute on function imposter_set_impostors(text, text, uuid[]) to anon, authenticated;
grant execute on function imposter_kill_player(text, text, uuid) to anon, authenticated;
grant execute on function imposter_get_state(text, text, text) to anon, authenticated;
revoke all on function imposter_outcome(text) from public, anon, authenticated;
revoke all on function imposter_start_duel(text) from public, anon, authenticated;
revoke all on function imposter_duel_resolve(text) from public, anon, authenticated;
revoke all on function imposter_duel_move(text, text, text) from public;
revoke all on function imposter_duel_random(text, text) from public;
grant execute on function imposter_duel_move(text, text, text) to anon, authenticated;
grant execute on function imposter_duel_random(text, text) to anon, authenticated;
alter table imposter_duel_moves enable row level security;
grant execute on function imposter_start_night(text, text, integer) to anon, authenticated;
grant execute on function imposter_set_grade(text, text, integer) to anon, authenticated;
grant execute on function imposter_set_pairs(text, text, boolean) to anon, authenticated;
grant execute on function imposter_night_pick(text, text, uuid) to anon, authenticated;
grant execute on function imposter_close_night(text, text) to anon, authenticated;
grant execute on function imposter_new_round(text, text) to anon, authenticated;
grant execute on function imposter_next_task(text, text) to anon, authenticated;
grant execute on function imposter_sabotage(text, text, integer, text) to anon, authenticated;
grant execute on function imposter_answer_task(text, text, integer, text) to anon, authenticated;

grant execute on function imposter_use_card(text, text) to anon, authenticated;
grant execute on function imposter_see_role(text, text) to anon, authenticated;
grant execute on function imposter_ghost_pick(text, text, uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tasks (A1-A2). Safe to run again: tasks that already exist are skipped.
-- ---------------------------------------------------------------------------

insert into imposter_tasks (kind, prompt, options, answer) values
  ('choice', 'Which word means the opposite of big?', array['small', 'tall', 'long', 'old'], 'small'),
  ('choice', 'Which word means the opposite of hot?', array['cold', 'warm', 'wet', 'dry'], 'cold'),
  ('choice', 'Which word means the opposite of happy?', array['sad', 'glad', 'kind', 'tired'], 'sad'),
  ('choice', 'Which word means the opposite of fast?', array['slow', 'quick', 'late', 'loud'], 'slow'),
  ('choice', 'Which word means the opposite of new?', array['old', 'young', 'good', 'nice'], 'old'),
  ('choice', 'Which word means a place where you buy food?', array['shop', 'school', 'park', 'bank'], 'shop'),
  ('choice', 'Which word means the animal that says ''meow''?', array['cat', 'dog', 'cow', 'pig'], 'cat'),
  ('choice', 'Which word means the color of the sky on a sunny day?', array['blue', 'green', 'red', 'black'], 'blue'),
  ('choice', 'Which word means the day after Monday?', array['Tuesday', 'Sunday', 'Friday', 'Thursday'], 'Tuesday'),
  ('choice', 'Which word means the meal in the morning?', array['breakfast', 'dinner', 'supper', 'lunch'], 'breakfast'),
  ('choice', 'Which word means a person who teaches you?', array['teacher', 'doctor', 'driver', 'farmer'], 'teacher'),
  ('choice', 'Which word means your mother''s sister?', array['aunt', 'uncle', 'cousin', 'niece'], 'aunt'),
  ('choice', 'Which word means 12 months?', array['year', 'week', 'day', 'month'], 'year'),
  ('choice', 'Which word do you use to write? (a tool)', array['pen', 'cup', 'key', 'bag'], 'pen'),
  ('choice', 'Which word means the season after summer?', array['autumn', 'winter', 'spring', 'holiday'], 'autumn'),
  ('choice', 'Which word is a fruit?', array['banana', 'carrot', 'potato', 'onion'], 'banana'),
  ('choice', 'Which word is a vegetable?', array['carrot', 'apple', 'orange', 'grape'], 'carrot'),
  ('choice', 'Which word is a kind of weather?', array['rain', 'road', 'ring', 'rock'], 'rain'),
  ('choice', 'Which word is a part of your body?', array['elbow', 'table', 'window', 'pencil'], 'elbow'),
  ('choice', 'She ___ to school every day.', array['goes', 'go', 'going', 'gone'], 'goes'),
  ('choice', 'I ___ a banana for lunch.', array['eat', 'eats', 'eating', 'eaten'], 'eat'),
  ('choice', 'They ___ football on Saturdays.', array['play', 'plays', 'playing', 'played'], 'play'),
  ('choice', 'He ___ a blue bike.', array['has', 'have', 'having', 'haves'], 'has'),
  ('choice', 'We ___ at home yesterday.', array['were', 'are', 'is', 'be'], 'were'),
  ('choice', 'There ___ three books on the table.', array['are', 'is', 'am', 'be'], 'are'),
  ('choice', 'My brother ___ my best friend.', array['is', 'are', 'am', 'be'], 'is'),
  ('choice', 'I ___ not like fish.', array['do', 'does', 'am', 'is'], 'do'),
  ('choice', '___ you like pizza?', array['Do', 'Does', 'Are', 'Is'], 'Do'),
  ('choice', 'What ___ she doing now?', array['is', 'are', 'do', 'does'], 'is'),
  ('choice', 'This is ___ apple.', array['an', 'a', 'the', 'two'], 'an'),
  ('choice', 'I have two ___.', array['brothers', 'brother', 'brotheres', 'brotheras'], 'brothers'),
  ('choice', 'The cat is ___ the box.', array['in', 'at', 'on the', 'to'], 'in'),
  ('choice', 'The book is ___ the table.', array['on', 'in', 'at', 'to'], 'on'),
  ('choice', 'School starts ___ eight o''clock.', array['at', 'on', 'in', 'to'], 'at'),
  ('choice', 'My birthday is ___ June.', array['in', 'on', 'at', 'to'], 'in'),
  ('choice', 'I was born ___ Monday.', array['on', 'in', 'at', 'to'], 'on'),
  ('choice', 'Yesterday I ___ to the cinema.', array['went', 'go', 'goes', 'gone'], 'went'),
  ('choice', 'Last week we ___ a big cake.', array['made', 'make', 'makes', 'making'], 'made'),
  ('choice', 'Tom is taller ___ Sam.', array['than', 'then', 'that', 'as'], 'than'),
  ('choice', 'This is the ___ book I have ever read.', array['best', 'good', 'better', 'goodest'], 'best'),
  ('choice', 'How ___ apples do you have?', array['many', 'much', 'lot', 'any'], 'many'),
  ('choice', 'How ___ milk do you want?', array['much', 'many', 'lot', 'few'], 'much'),
  ('choice', 'Which is the correct spelling?', array['friend', 'freind', 'frend', 'friand'], 'friend'),
  ('choice', 'Which is the correct spelling?', array['because', 'becuase', 'becouse', 'becaus'], 'because'),
  ('choice', 'Which is the correct spelling?', array['beautiful', 'beutiful', 'beautifull', 'butiful'], 'beautiful'),
  ('choice', 'Which is the correct spelling?', array['school', 'scool', 'shcool', 'skool'], 'school'),
  ('choice', 'Which is the correct spelling?', array['Wednesday', 'Wensday', 'Wendsday', 'Wedensday'], 'Wednesday'),
  ('choice', 'What do you say in the morning?', array['Good morning', 'Good night', 'Goodbye', 'See you'], 'Good morning'),
  ('choice', 'What do you say when you meet someone?', array['Nice to meet you', 'See you later', 'Good night', 'I am fine'], 'Nice to meet you'),
  ('choice', 'What do you say when someone gives you a gift?', array['Thank you', 'You are welcome', 'Excuse me', 'I am sorry'], 'Thank you'),
  ('choice', 'Someone asks ''How are you?''. What do you say?', array['I''m fine, thanks', 'I''m twelve', 'It''s Monday', 'Yes, please'], 'I''m fine, thanks'),
  ('choice', 'Someone asks ''What''s your name?''. What do you say?', array['My name is Anna', 'I am from Oslo', 'I am ten', 'It''s red'], 'My name is Anna'),
  ('choice', 'Someone asks ''Where are you from?''. What do you say?', array['I''m from Norway', 'I''m fine', 'I''m ten', 'I like it'], 'I''m from Norway'),
  ('choice', 'Which word is a verb?', array['run', 'red', 'road', 'rich'], 'run'),
  ('choice', 'Which word is an adjective?', array['happy', 'table', 'walk', 'quickly'], 'happy'),
  ('choice', 'Which word is a noun?', array['window', 'open', 'slowly', 'green'], 'window'),
  ('choice', 'Which sentence is correct?', array['She doesn''t like milk.', 'She don''t like milk.', 'She not like milk.', 'She doesn''t likes milk.'], 'She doesn''t like milk.'),
  ('choice', 'Which sentence is correct?', array['There are many students here.', 'There is many students here.', 'There be many students here.', 'There are much students here.'], 'There are many students here.'),
  ('choice', 'Which sentence is correct?', array['I can swim very well.', 'I can swimming very well.', 'I cans swim very well.', 'I can to swim very well.'], 'I can swim very well.'),
  ('order', 'Put the words in the right order.', array['He', 'plays', 'football', 'after', 'school.'], 'He plays football after school.'),
  ('order', 'Put the words in the right order.', array['I', 'like', 'to', 'read', 'books.'], 'I like to read books.'),
  ('order', 'Put the words in the right order.', array['My', 'sister', 'has', 'a', 'red', 'bag.'], 'My sister has a red bag.'),
  ('order', 'Put the words in the right order.', array['We', 'go', 'to', 'school', 'by', 'bus.'], 'We go to school by bus.'),
  ('order', 'Put the words in the right order.', array['The', 'cat', 'is', 'under', 'the', 'table.'], 'The cat is under the table.'),
  ('order', 'Put the words in the right order.', array['She', 'is', 'eating', 'an', 'apple.'], 'She is eating an apple.'),
  ('order', 'Put the words in the right order.', array['They', 'are', 'playing', 'in', 'the', 'park.'], 'They are playing in the park.'),
  ('order', 'Put the words in the right order.', array['I', 'have', 'two', 'brothers', 'and', 'one', 'sister.'], 'I have two brothers and one sister.'),
  ('order', 'Put the words in the right order.', array['Do', 'you', 'like', 'ice', 'cream?'], 'Do you like ice cream?'),
  ('order', 'Put the words in the right order.', array['What', 'is', 'your', 'name?'], 'What is your name?'),
  ('order', 'Put the words in the right order.', array['Where', 'do', 'you', 'live?'], 'Where do you live?'),
  ('order', 'Put the words in the right order.', array['My', 'birthday', 'is', 'in', 'June.'], 'My birthday is in June.'),
  ('order', 'Put the words in the right order.', array['It', 'is', 'raining', 'today.'], 'It is raining today.'),
  ('order', 'Put the words in the right order.', array['The', 'dog', 'runs', 'very', 'fast.'], 'The dog runs very fast.'),
  ('order', 'Put the words in the right order.', array['We', 'eat', 'dinner', 'at', 'six', 'o''clock.'], 'We eat dinner at six o''clock.'),
  ('order', 'Put the words in the right order.', array['Can', 'you', 'help', 'me,', 'please?'], 'Can you help me, please?'),
  ('order', 'Put the words in the right order.', array['There', 'is', 'a', 'book', 'on', 'the', 'desk.'], 'There is a book on the desk.'),
  ('order', 'Put the words in the right order.', array['He', 'does', 'not', 'like', 'fish.'], 'He does not like fish.'),
  ('order', 'Put the words in the right order.', array['Yesterday', 'we', 'went', 'to', 'the', 'beach.'], 'Yesterday we went to the beach.'),
  ('order', 'Put the words in the right order.', array['I', 'am', 'from', 'Norway.'], 'I am from Norway.')
on conflict (prompt, answer) do nothing;

-- ---------------------------------------------------------------------------
-- Task round (kinds: 'type' = the answer is typed). grade 5 = 5th grade, 7 = 7th grade.
-- Safe to run again: tasks that already exist are skipped.
-- ---------------------------------------------------------------------------

insert into imposter_tasks (kind, prompt, options, answer, grade, theme) values
  -- Code crackers, 5th grade
  ('type', 'Crack the code! Digit 1: days in a week. Digit 2: legs on a spider divided by 4. Digit 3: months in a year minus 9. Type the 3 digits.', '{}', '723', 5, 'code'),
  ('type', 'Crack the code! Digit 1: fingers on one hand. Digit 2: letters in the word CAT. Digit 3: wheels on a bike. Type the 3 digits.', '{}', '532', 5, 'code'),
  ('type', 'Crack the code! Digit 1: legs on a dog. Digit 2: days in a weekend. Digit 3: sides on a triangle. Type the 3 digits.', '{}', '423', 5, 'code'),
  ('type', 'Crack the code! Digit 1: ears you have. Digit 2: seasons in a year. Digit 3: fingers on both hands divided by 5. Type the 3 digits.', '{}', '242', 5, 'code'),
  ('type', 'Crack the code! Digit 1: letters in the word DOG. Digit 2: two plus four. Digit 3: ten minus nine. Type the 3 digits.', '{}', '361', 5, 'code'),
  ('type', 'Number code! A=1, B=2, C=3 and so on. What word is 3 1 20?', '{}', 'cat', 5, 'code'),
  ('type', 'Number code! A=1, B=2, C=3 and so on. What word is 4 15 7?', '{}', 'dog', 5, 'code'),
  ('type', 'Number code! A=1, B=2, C=3 and so on. What word is 8 1 20?', '{}', 'hat', 5, 'code'),
  ('type', 'Number code! A=1, B=2, C=3 and so on. What word is 2 1 7?', '{}', 'bag', 5, 'code'),
  ('type', 'Number code! A=1, B=2, C=3 and so on. What word is 19 21 14?', '{}', 'sun', 5, 'code'),
  ('type', 'I am a number between 10 and 20. I am in the 5 times table. What number am I?', '{}', '15', 5, 'code'),
  ('type', 'I am an even number. I am more than 6 and less than 9. What number am I?', '{}', '8', 5, 'code'),
  -- Code crackers, 7th grade
  ('type', 'Crack the code! Digit 1: months in a year divided by 4. Digit 2: 7 plus 2. Digit 3: days in a week minus 2. Digit 4: legs on a snake. Type the 4 digits.', '{}', '3950', 7, 'code'),
  ('type', 'Crack the code! Digit 1: half of eight. Digit 2: the number of the letter A (A=1). Digit 3: three times three. Digit 4: sides on a hexagon minus 2. Type the 4 digits.', '{}', '4194', 7, 'code'),
  ('type', 'Caesar code! Every letter moved 3 steps forward (A became D). Decode this word: KHOOR', '{}', 'hello', 7, 'code'),
  ('type', 'Caesar code! Every letter moved 3 steps forward (A became D). Decode this word: FDW', '{}', 'cat', 7, 'code'),
  ('type', 'Caesar code! Every letter moved 3 steps forward (A became D). Decode this word: VFKRRO', '{}', 'school', 7, 'code'),
  ('type', 'Caesar code! Every letter moved 3 steps forward (A became D). Decode this word: ZULWH', '{}', 'write', 7, 'code'),
  ('type', 'Caesar code! Every letter moved 3 steps forward (A became D). Decode this word: ERRN', '{}', 'book', 7, 'code'),
  ('type', 'I am a number between 20 and 30. I am in the 4 times table, and my digits add up to 10. What number am I?', '{}', '28', 7, 'code'),
  ('type', 'I am a number between 30 and 50. I am in the 7 times table, and my digits add up to 8. What number am I?', '{}', '35', 7, 'code'),
  ('type', 'I am a number between 50 and 100. I am in the 9 times table, my digits add up to 9, and I am more than 85. What number am I?', '{}', '90', 7, 'code'),
  -- Unscramble
  ('type', 'Unscramble the word: ppale (a fruit)', '{}', 'apple', 5, 'words'),
  ('type', 'Unscramble the word: tgoa (an animal)', '{}', 'goat', 5, 'words'),
  ('type', 'Unscramble the word: ouhes (where you live)', '{}', 'house', 5, 'words'),
  ('type', 'Unscramble the word: kobo (you read it)', '{}', 'book', 5, 'words'),
  ('type', 'Unscramble the word: oohcls (where you learn)', '{}', 'school', 5, 'words'),
  ('type', 'Unscramble the word: nrgee (a colour)', '{}', 'green', 5, 'words'),
  ('type', 'Unscramble the word: rtee (it grows in the forest)', '{}', 'tree', 5, 'words'),
  ('type', 'Unscramble the word: inra (it falls from the sky)', '{}', 'rain', 5, 'words'),
  ('type', 'Unscramble the word: ynuroje (a long trip)', '{}', 'journey', 7, 'words'),
  ('type', 'Unscramble the word: tuiqe (very, or rather)', '{}', 'quite', 7, 'words'),
  ('type', 'Unscramble the word: hrteoteg (with each other)', '{}', 'together', 7, 'words'),
  ('type', 'Unscramble the word: tvrlea (go to another country)', '{}', 'travel', 7, 'words'),
  ('type', 'Unscramble the word: dirnef (a person you like)', '{}', 'friend', 7, 'words'),
  ('type', 'Unscramble the word: ethwaer (rain, sun, wind)', '{}', 'weather', 7, 'words'),
  -- Translate
  ('type', 'How do you say "skole" in English?', '{}', 'school', 5, 'words'),
  ('type', 'How do you say "blå" in English?', '{}', 'blue', 5, 'words'),
  ('type', 'How do you say "vindu" in English?', '{}', 'window', 5, 'words'),
  ('type', 'How do you say "vanskelig" in English?', '{}', 'difficult', 7, 'words'),
  ('type', 'How do you say "overraskelse" in English?', '{}', 'surprise', 7, 'words'),
  ('type', 'How do you say "bekymret" in English?', '{}', 'worried', 7, 'words'),
  ('type', 'How do you say "ansvar" in English?', '{}', 'responsibility', 7, 'words'),
  -- Fix the mistake
  ('choice', 'Which sentence is correct?', array['She are my friend.', 'She is my friend.', 'She am my friend.'], 'She is my friend.', 5, 'grammar'),
  ('choice', 'Which sentence is correct?', array['I has a dog.', 'I have a dog.', 'I haves a dog.'], 'I have a dog.', 5, 'grammar'),
  ('choice', 'Which sentence is correct?', array['They is happy.', 'They am happy.', 'They are happy.'], 'They are happy.', 5, 'grammar'),
  ('choice', 'Which sentence is correct?', array['I eat a apple.', 'I eat an apple.', 'I eat the an apple.'], 'I eat an apple.', 5, 'grammar'),
  ('choice', 'Which sentence is correct?', array['He like pizza.', 'He likes pizza.', 'He liking pizza.'], 'He likes pizza.', 5, 'grammar'),
  ('choice', 'Which sentence is correct?', array['There are three cat.', 'There are three cats.', 'There is three cats.'], 'There are three cats.', 5, 'grammar'),
  ('choice', 'Which sentence is correct?', array['Yesterday I goed to school.', 'Yesterday I went to school.', 'Yesterday I go to school.'], 'Yesterday I went to school.', 7, 'grammar'),
  ('choice', 'Which sentence is correct?', array['She buyed a new bike.', 'She bought a new bike.', 'She buys a new bike yesterday.'], 'She bought a new bike.', 7, 'grammar'),
  ('choice', 'Which sentence is correct?', array['We was at the cinema last night.', 'We were at the cinema last night.', 'We are at the cinema last night.'], 'We were at the cinema last night.', 7, 'grammar'),
  ('choice', 'Which sentence is correct?', array['I am interested at music.', 'I am interested in music.', 'I am interested on music.'], 'I am interested in music.', 7, 'grammar'),
  ('choice', 'Which sentence is correct?', array['He is good in football.', 'He is good at football.', 'He is good on football.'], 'He is good at football.', 7, 'grammar'),
  ('choice', 'Which sentence is correct?', array['If it rains, we will stay home.', 'If it will rain, we will stay home.', 'If it rained, we will stay home.'], 'If it rains, we will stay home.', 7, 'grammar'),
  -- Odd one out and clocks
  ('choice', 'Which word does not belong?', array['apple', 'banana', 'carrot', 'orange'], 'carrot', 5, 'words'),
  ('choice', 'Which word does not belong?', array['dog', 'cat', 'horse', 'table'], 'table', 5, 'words'),
  ('choice', 'Which word does not belong?', array['happy', 'glad', 'cheerful', 'angry'], 'angry', 7, 'words'),
  ('choice', 'Which word does not belong?', array['run', 'jump', 'swim', 'quickly'], 'quickly', 7, 'words'),
  ('choice', 'The clock shows 3:30. What time is it?', array['half past three', 'half past four', 'quarter past three'], 'half past three', 5, 'clock'),
  ('choice', 'The clock shows 4:45. What time is it?', array['quarter to five', 'quarter past four', 'twenty to five'], 'quarter to five', 7, 'clock')
on conflict (prompt, answer) do nothing;
