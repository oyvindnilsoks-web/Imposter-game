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
  check (phase in ('lobby', 'ready', 'night', 'task', 'quest', 'guess', 'voting', 'finale', 'result', 'duel', 'over', 'ended'));

-- What each impostor wants to kill tonight. Only the impostors can see this (through get_state).
create table if not exists imposter_night_picks (
  game_code text not null references imposter_games (code) on delete cascade,
  impostor_id uuid not null references imposter_players (id) on delete cascade,
  target_id uuid not null references imposter_players (id) on delete cascade,
  primary key (game_code, impostor_id)
);
-- True when the impostor wants to tempt the player instead of killing.
alter table imposter_night_picks add column if not exists tempt boolean not null default false;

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
  check (phase in ('lobby', 'ready', 'night', 'task', 'quest', 'guess', 'voting', 'finale', 'result', 'duel', 'over', 'ended'));

-- The fixed rhythm of a round: night, then the task round, then the vote. Both rounds have a timer.
-- task_kind is the kind of task everybody gets in the task round, grade is the class level
-- (0 = mixed, or 5, 6, 7 or 8).
alter table imposter_games add column if not exists task_ends_at timestamptz;
alter table imposter_games add column if not exists task_kind text;
alter table imposter_games add column if not exists vote_ends_at timestamptz;
alter table imposter_games add column if not exists grade integer not null default 0;
alter table imposter_games drop constraint if exists imposter_games_grade_check;
alter table imposter_games add constraint imposter_games_grade_check check (grade in (0, 5, 6, 7, 8));

-- The host picks which categories are in the game. Every task round gets one of them, and task_category is the one of this round.
alter table imposter_games add column if not exists categories text[] not null default '{english,riddle,math}';
alter table imposter_games add column if not exists task_category text;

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

-- The shield of the round: the crew needs round_goal right answers in the task round. Then everybody votes
-- on who the shield protects the next night. has_shield is secret, so it is on the player: everybody can read imposter_games.
-- sabotages lists what the impostors have done in this task round (never who), and nobody can answer until freeze_until.
alter table imposter_games add column if not exists round_points integer not null default 0;
alter table imposter_games add column if not exists round_goal integer not null default 0;
alter table imposter_games add column if not exists sabotages text[] not null default '{}';
alter table imposter_players add column if not exists has_shield boolean not null default false;
alter table imposter_players add column if not exists shield_vote uuid;

-- The guess round: after the tasks in round 4, 8, 12 and so on, everybody says who they think is an impostor.
-- The board shows who thinks what when all have answered or the time is up. Nobody goes out, and it says nothing about roles.
alter table imposter_games add column if not exists guess_ends_at timestamptz;
alter table imposter_players add column if not exists guess_id uuid;
alter table imposter_games drop constraint if exists imposter_games_phase_check;
alter table imposter_games add constraint imposter_games_phase_check
  check (phase in ('lobby', 'ready', 'night', 'task', 'quest', 'guess', 'voting', 'finale', 'result', 'duel', 'over', 'ended'));
-- The long game: practical missions that the teacher approves. A mission has the steps plan, run, judge and talk.
-- Everybody can read this table, so the approvals are not in "quest" before the teacher shows the result.
alter table imposter_games add column if not exists mode text not null default 'quick';
alter table imposter_games drop constraint if exists imposter_games_mode_check;
alter table imposter_games add constraint imposter_games_mode_check check (mode in ('quick', 'long'));
alter table imposter_games add column if not exists quest jsonb;
-- Until then a new device can take over this player, with the same name.
alter table imposter_players add column if not exists rejoin_until timestamptz;
-- The impostors can tempt a crew member to join them, instead of killing. 'asked' until the player has answered.
alter table imposter_players add column if not exists tempt text;
alter table imposter_players add column if not exists turned boolean not null default false;
-- The finale of the long game: null before it starts, then how many wanted to end the game the last time they were asked.
alter table imposter_games add column if not exists finale jsonb;
alter table imposter_players add column if not exists end_vote boolean;
alter table imposter_games add column if not exists freeze_until timestamptz;
alter table imposter_players add column if not exists task_answers integer not null default 0;

alter table imposter_tasks drop constraint if exists imposter_tasks_kind_check;
alter table imposter_tasks add constraint imposter_tasks_kind_check check (kind in ('choice', 'order', 'type'));
alter table imposter_tasks add column if not exists grade integer not null default 0;
alter table imposter_tasks add column if not exists theme text not null default 'words';
-- grades is who the task is for ("grade" is from before 6th and 8th grade, and is not used any more).
-- Riddles and maths also have a Norwegian text. The browser gets both, and shows the one for the language of the page.
alter table imposter_tasks add column if not exists category text not null default 'english';
alter table imposter_tasks add column if not exists grades integer[];
alter table imposter_tasks add column if not exists prompt_no text;
alter table imposter_tasks add column if not exists options_no text[];
alter table imposter_tasks add column if not exists answer_no text;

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
-- In the long game nobody is told that the last impostor is out: the game goes on until the finale ends it,
-- or until two players are left. There is no duel.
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
  if (select mode from imposter_games where code = p_code) = 'long' then
    return case
      when v_impostors > 0 and v_impostors >= v_crew then 'impostors'
      when v_crew + v_impostors <= 2 then case when v_impostors > 0 then 'impostors' else 'crew' end
      else null end;
  end if;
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
           -- Everybody gets to know the role of the player who was voted out.
           'role', (select case when is_impostor then 'impostor' else 'crew' end from imposter_players where id = v_out),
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
  elsif v_phase = 'result' and v_runoff is null then
    perform imposter_give_shield(v_game.code);
  end if;
end;
$$;

-- Gives the shield to the player with the most shield votes, of those who are still in. A tie, or no votes, is a draw.
create or replace function imposter_give_shield(p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_to uuid;
begin
  -- After a mission the host has given the shield. It is lost if that player goes out.
  if (select quest from imposter_games where code = p_code) is not null then
    update imposter_games
       set shield_ready = shield_ready and exists (select 1 from imposter_players where game_code = p_code and has_shield and not eliminated)
     where code = p_code;
    return;
  end if;
  if not (select shield_ready from imposter_games where code = p_code)
     or exists (select 1 from imposter_players where game_code = p_code and has_shield and not eliminated) then
    return;
  end if;
  select p.id into v_to from imposter_players p
   where p.game_code = p_code and not p.eliminated
   order by (select count(*) from imposter_players v where v.game_code = p_code and v.shield_vote = p.id) desc, random()
   limit 1;
  update imposter_players set has_shield = (id = v_to) where game_code = p_code;
end;
$$;

-- Player: vote on who the shield protects tonight. Nobody sees the votes, and only the player who gets it is told.
create or replace function imposter_shield_vote(p_code text, p_secret text, p_target uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_me uuid;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;
  if v_game.phase <> 'voting' or not v_game.shield_ready or v_game.quest is not null then
    raise exception 'There is no open vote.';
  end if;
  select id into v_me from imposter_players where game_code = v_game.code and secret = p_secret and not eliminated;
  if v_me is null then
    raise exception 'You are not in this vote.';
  end if;
  if p_target = v_me then
    raise exception 'You can''t vote for yourself.';
  end if;
  if not exists (select 1 from imposter_players where id = p_target and game_code = v_game.code and not eliminated) then
    raise exception 'Invalid choice.';
  end if;
  update imposter_players set shield_vote = p_target where id = v_me;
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

  -- The host has opened for a new device: it takes over the player, with the role and everything else.
  update imposter_players set secret = p_secret, rejoin_until = null, last_seen = now()
   where game_code = v_game.code and rejoin_until > now() and lower(name) = lower(imposter_normalize_name(p_name))
  returning * into v_player;
  if found then
    update imposter_games set updated_at = now() where code = v_game.code;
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

-- Everybody has answered, or the time is up.
create or replace function imposter_guess_done(p_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select g.guess_ends_at <= now()
      or not exists (select 1 from imposter_players where game_code = g.code and not eliminated and guess_id is null)
    from imposter_games g where g.code = p_code;
$$;

-- Player: say who you think is an impostor, in the guess round. The class sees it on the board afterwards.
create or replace function imposter_guess(p_code text, p_secret text, p_target uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_me uuid;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;
  if v_game.phase <> 'guess' or imposter_guess_done(v_game.code) then
    raise exception 'Too late!';
  end if;
  select id into v_me from imposter_players where game_code = v_game.code and secret = p_secret and not eliminated;
  if v_me is null then
    raise exception 'You are not in this vote.';
  end if;
  if p_target = v_me then
    raise exception 'You can''t vote for yourself.';
  end if;
  if not exists (select 1 from imposter_players where id = p_target and game_code = v_game.code and not eliminated) then
    raise exception 'Invalid choice.';
  end if;
  update imposter_players set guess_id = p_target where id = v_me and guess_id is null;
  if not found then
    raise exception 'You have already voted.';
  end if;
  -- The last answer ends the round. That also tells every screen to fetch the answers.
  update imposter_games
     set vote_count = (select count(*) from imposter_players where game_code = v_game.code and guess_id is not null),
         guess_ends_at = case when imposter_guess_done(v_game.code) then now() else guess_ends_at end,
         updated_at = now()
   where code = v_game.code;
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

  -- Too late to answer the impostors.
  update imposter_players set tempt = 'no' where game_code = v_game.code and tempt = 'asked';

  -- Every fourth round there is a guess round between the tasks and the vote.
  if v_game.phase in ('task', 'quest') and v_game.night_no > 0 and v_game.night_no % 4 = 0 and v_game.runoff_ids is null then
    update imposter_players set guess_id = null where game_code = v_game.code;
    update imposter_games
       set phase = 'guess',
           guess_ends_at = now() + interval '60 seconds',
           vote_count = 0,
           task_ends_at = null,
           task_kind = null,
           updated_at = now()
     where code = v_game.code;
    return;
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
         -- With a shield there are two votes on the phone, so it takes a little longer.
         vote_ends_at = now() + interval '90 seconds' + case when shield_ready and quest is null then interval '15 seconds' else interval '0' end,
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
  if v_game.phase not in ('ready', 'result', 'task', 'guess')
     and not (v_game.phase = 'quest' and v_game.quest ->> 'step' in ('plan', 'talk')) then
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

-- Host: choose the level of the tasks (0 = mixed, or 5, 6, 7 or 8).
create or replace function imposter_set_grade(p_code text, p_host_secret text, p_grade integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if p_grade is null or p_grade not in (0, 5, 6, 7, 8) then
    raise exception 'Pick a grade from 5 to 8, or mixed.';
  end if;
  update imposter_games set grade = p_grade, updated_at = now() where code = v_game.code;
end;
$$;

-- Host: choose which categories of tasks are in the game. A round that has started keeps its category.
create or replace function imposter_set_categories(p_code text, p_host_secret text, p_categories text[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
  v_categories text[];
begin
  v_categories := array(
    select c from unnest(array['english', 'riddle', 'math']) with ordinality as x(c, n) where c = any(p_categories) order by n
  );
  if cardinality(v_categories) = 0 then
    raise exception 'Pick at least one kind of task.';
  end if;
  update imposter_games set categories = v_categories, updated_at = now() where code = v_game.code;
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

-- Right answers the shield needs: two and a half for each player who is in (two in the long rounds, where the tasks
-- are harder), and one for each who is out (they help too).
-- Impostors count like everybody else, so the goal says nothing about roles.
create or replace function imposter_shield_goal(p_code text)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select (floor(case when g.task_category <> 'english' and g.grade in (0, 7, 8) then 2 else 2.5 end
            * count(p.id) filter (where not p.eliminated)) + count(p.id) filter (where p.eliminated))::integer
    from imposter_games g join imposter_players p on p.game_code = g.code
   where g.code = p_code
   group by g.code;
$$;

-- All the impostors who are in have picked, and more than half of them picked the same player (and the same thing to do).
-- In the long game the night always lasts until the time is up or the host ends it. If not, a long night would tell
-- the class that there are no impostors left.
create or replace function imposter_night_agreed(p_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (select mode from imposter_games where code = p_code) <> 'long'
         and coalesce(sum(c), 0) >= a.n and coalesce(max(c), 0) * 2 > a.n
    from (select count(*) as n from imposter_players where game_code = p_code and is_impostor and not eliminated) a
    left join (select count(*) as c from imposter_night_picks where game_code = p_code group by target_id, tempt) x on true
   group by a.n;
$$;

-- Picks the kind of tasks for the round and starts the clock.
create or replace function imposter_open_tasks(p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_category text;
begin
  select * into v_game from imposter_games where code = p_code;
  -- The category of the round. Not the same as last time when the host has picked more than one.
  select c into v_category from unnest(v_game.categories) c
   order by (c is not distinct from v_game.task_category), random() limit 1;
  update imposter_games
     -- Level 2 of the pot gives the crew more time in every task round.
     -- Riddles and maths for 7th and 8th grade take longer to read and solve, so those rounds are longer too.
     set task_ends_at = now() + case when pot_level >= 2 then interval '90 seconds' else interval '75 seconds' end
           + case when v_category <> 'english' and grade in (0, 7, 8) then interval '30 seconds' else interval '0' end,
         task_category = v_category,
         task_kind = (
           select kind from imposter_tasks t
            where t.category = v_category and (v_game.grade = 0 or v_game.grade = any(t.grades))
            group by kind order by random() limit 1
         )
   where code = p_code;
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
  v_holder uuid;
  v_tempt boolean := false;
  r record;
begin
  select * into v_game from imposter_games where code = p_code;
  select count(*) into v_alive
    from imposter_players where game_code = v_game.code and is_impostor and not eliminated;

  select n.target_id, n.tempt into v_target, v_tempt
    from imposter_night_picks n
    join imposter_players i on i.id = n.impostor_id and not i.eliminated
    join imposter_players t on t.id = n.target_id and not t.eliminated and not t.is_impostor
   where n.game_code = v_game.code
   group by n.target_id, n.tempt
  having count(*) * 2 > v_alive
   limit 1;

  -- The impostors tempt somebody: nobody is killed. Only that player gets to know it.
  if v_tempt then
    if imposter_can_tempt(v_game.code) then
      update imposter_players set tempt = 'asked' where id = v_target;
    end if;
    v_target := null;
  end if;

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

  -- The shield saves the player who has it, and nobody else. With a double kill the other player still dies.
  select id into v_holder from imposter_players where game_code = v_game.code and has_shield;
  if v_game.shield_ready and v_holder in (v_target, v_second) then
    v_target := case when v_target = v_holder then v_second else v_target end;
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

  -- In the long game the host picks a mission first.
  v_back := case when v_game.mode = 'long' then 'quest' else 'task' end;
  delete from imposter_night_picks where game_code = v_game.code;
  update imposter_players set current_task = null, task_answers = 0, sabotaged = false, shield_vote = null, has_shield = false where game_code = v_game.code;

  update imposter_games
     set phase = v_back,
         night_ends_at = null,
         round_points = 0,
         round_goal = 0,
         sabotages = '{}',
         freeze_until = null,
         quest = case when v_back = 'quest' then jsonb_build_object('step', 'plan') else null end,
         night_result = jsonb_build_object('night', v_game.night_no, 'killedId', v_target, 'killedId2', v_second, 'shielded', v_shielded),
         -- A shield lasts for one night. The crew earns a new one in the task round.
         shield_ready = false,
         double_kill_ready = double_kill_ready and coalesce(v_tempt, false),
         updated_at = now()
   where code = v_game.code;
  if v_back = 'task' then
    perform imposter_open_tasks(v_game.code);
  end if;

  if v_target is not null then
    perform imposter_kill_internal(v_game.code, v_target, v_back);
  end if;
  if v_second is not null then
    perform imposter_kill_internal(v_game.code, v_second, v_back);
  end if;

  -- Counted after the kill.
  if v_back = 'task' then
    update imposter_games set round_goal = imposter_shield_goal(v_game.code) where code = v_game.code;
  end if;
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
  if v_game.phase not in ('ready', 'result') or v_game.finale is not null then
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
  update imposter_players set tempt = null where game_code = v_game.code;
  update imposter_games
     set phase = 'night',
         night_no = night_no + 1,
         night_ends_at = now() + make_interval(secs => greatest(15, least(coalesce(p_seconds, 60), 300))),
         night_result = null,
         updated_at = now()
   where code = v_game.code;
  -- Usually given when the vote closed. Again here if that player has gone out since, or if there was no result.
  perform imposter_give_shield(v_game.code);
end;
$$;

-- Impostor: say who you want to kill tonight. You can change it until the night ends.
-- The impostors can tempt a crew member when one of them has been voted out and has not been replaced.
-- Not when it would end the game at once.
create or replace function imposter_can_tempt(p_code text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select g.mode = 'long' and g.finale is null
         and count(*) filter (where p.is_impostor and p.eliminated) > count(*) filter (where p.turned)
         and count(*) filter (where p.is_impostor and not p.eliminated) between 1
             and count(*) filter (where not p.is_impostor and not p.eliminated) - 3
    from imposter_games g join imposter_players p on p.game_code = g.code
   where g.code = p_code
   group by g.code;
$$;

-- The night ends early when more than half of the impostors have picked the same player.
drop function if exists imposter_night_pick(text, text, uuid);
create or replace function imposter_night_pick(p_code text, p_secret text, p_target uuid, p_tempt boolean default false)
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

  -- A player the class knows is crew can not change sides: the board says so.
  if p_tempt and (not imposter_can_tempt(v_game.code) or v_target.id = any(coalesce(v_game.clue_ids, '{}'))) then
    raise exception 'You can''t tempt this player now.';
  end if;

  insert into imposter_night_picks (game_code, impostor_id, target_id, tempt)
  values (v_game.code, v_me.id, v_target.id, coalesce(p_tempt, false))
  on conflict (game_code, impostor_id) do update set target_id = excluded.target_id, tempt = excluded.tempt;

  -- Everyone has chosen and most agree: no reason to wait.
  if imposter_night_agreed(v_game.code) then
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
         role_seen_at = null, out_rank = null, comeback_points = 0, comeback_used = false, sabotaged = false, shield_vote = null, has_shield = false, guess_id = null, rejoin_until = null,
         tempt = null, turned = false, end_vote = null
   where game_code = v_game.code;
  delete from imposter_ghost_picks where game_code = v_game.code;
  delete from imposter_duel_moves where game_code = v_game.code;
  update imposter_games
     set phase = 'lobby',
         duel = null,
         quest = null,
         finale = null,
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

-- ---------------------------------------------------------------------------
-- The long game: practical missions. The host moves every step, so the class can take a break at any time.
-- ---------------------------------------------------------------------------

-- Host: quick game (tasks on the phones) or long game (practical missions).
create or replace function imposter_set_mode(p_code text, p_host_secret text, p_mode text)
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
  if p_mode is null or p_mode not in ('quick', 'long') then
    raise exception 'Invalid choice.';
  end if;
  update imposter_games set mode = p_mode, updated_at = now() where code = v_game.code;
end;
$$;

-- Host: start a mission. The whole class does it together: the crew want it to work, the impostors may not.
create or replace function imposter_start_quest(
  p_code text, p_host_secret text, p_title text, p_text text, p_done text, p_minutes integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
  v_title text := left(btrim(coalesce(p_title, '')), 80);
begin
  if v_game.phase <> 'quest' or v_game.quest ->> 'step' <> 'plan' then
    raise exception 'You can''t start a mission now.';
  end if;
  if v_title = '' then
    raise exception 'Give the mission a name.';
  end if;
  if p_minutes is null or p_minutes not between 1 and 180 then
    raise exception 'Pick a time from 1 to 180 minutes.';
  end if;

  update imposter_games
     set quest = jsonb_build_object(
           'step', 'run',
           'title', v_title,
           'text', left(btrim(coalesce(p_text, '')), 800),
           'done', left(btrim(coalesce(p_done, '')), 300),
           -- Level 2 of the pot gives one minute extra.
           'endsAt', now() + make_interval(mins => p_minutes + case when pot_level >= 2 then 1 else 0 end)
         ),
         updated_at = now()
   where code = v_game.code;
end;
$$;

-- Host: more time for the mission. Counts from now if the time is up.
create or replace function imposter_quest_more_time(p_code text, p_host_secret text, p_minutes integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if v_game.phase <> 'quest' or v_game.quest ->> 'step' <> 'run' or p_minutes is null or p_minutes not between 1 and 60 then
    raise exception 'Invalid choice.';
  end if;
  update imposter_games
     set quest = quest || jsonb_build_object('endsAt', greatest((quest ->> 'endsAt')::timestamptz, now()) + make_interval(mins => p_minutes)),
         updated_at = now()
   where code = v_game.code;
end;
$$;

-- Host: stop the mission and judge it, or go back to it.
create or replace function imposter_quest_step(p_code text, p_host_secret text, p_step text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if v_game.phase <> 'quest' or (v_game.quest ->> 'step', p_step) not in (('run', 'judge'), ('judge', 'run')) then
    raise exception 'Invalid choice.';
  end if;
  update imposter_games set quest = quest || jsonb_build_object('step', p_step), updated_at = now() where code = v_game.code;
end;
$$;

-- Host: show if the mission is approved. It gives two points to the pot for each player who is still in.
-- The host can also give one player the shield. Only that player gets to know it.
create or replace function imposter_finish_quest(p_code text, p_host_secret text, p_approved boolean, p_shield uuid default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
  v_points integer := 0;
begin
  if v_game.phase <> 'quest' or v_game.quest ->> 'step' <> 'judge' then
    raise exception 'Invalid choice.';
  end if;
  if p_approved is null then
    raise exception 'Approve or reject the mission first.';
  end if;
  if p_shield is not null and (not p_approved or not exists (
    select 1 from imposter_players where id = p_shield and game_code = v_game.code and not eliminated
  )) then
    raise exception 'Invalid choice.';
  end if;

  if p_approved then
    select 2 * count(*) into v_points from imposter_players where game_code = v_game.code and not eliminated;
  end if;
  update imposter_players set has_shield = (id is not distinct from p_shield) where game_code = v_game.code;
  update imposter_games
     set quest = quest || jsonb_build_object('step', 'talk', 'approved', p_approved, 'points', v_points),
         round_points = case when p_approved then 1 else 0 end,
         round_goal = 1,
         shield_ready = p_shield is not null,
         updated_at = now()
   where code = v_game.code;
  perform imposter_add_to_pot(v_game.code, v_points);
end;
$$;

-- Host: tasks on the phones this round, instead of a mission.
create or replace function imposter_quest_to_tasks(p_code text, p_host_secret text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if v_game.phase <> 'quest' or v_game.quest ->> 'step' <> 'plan' then
    raise exception 'Invalid choice.';
  end if;
  update imposter_players set tempt = 'no' where game_code = v_game.code and tempt = 'asked';
  update imposter_games
     set phase = 'task', quest = null, round_goal = imposter_shield_goal(v_game.code), updated_at = now()
   where code = v_game.code;
  perform imposter_open_tasks(v_game.code);
end;
$$;

-- Player: answer the impostors. Only the player who was asked can do it, and only before the talk is over.
create or replace function imposter_tempt_answer(p_code text, p_secret text, p_yes boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_me imposter_players;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;
  select * into v_me from imposter_players where game_code = v_game.code and secret = p_secret;
  if not found or v_game.phase <> 'quest' or v_me.eliminated or v_me.tempt is distinct from 'asked' or p_yes is null
     or (p_yes and not imposter_can_tempt(v_game.code)) then
    raise exception 'You cannot do that now.';
  end if;
  update imposter_players
     set tempt = case when p_yes then 'yes' else 'no' end,
         is_impostor = p_yes,
         turned = p_yes,
         mission = case when p_yes then imposter_new_mission() else mission end
   where id = v_me.id;
  update imposter_games set updated_at = now() where code = v_game.code;
end;
$$;

-- The finale. Everybody who is left says "end the game" or "vote one more out". They must all agree to end it.
-- Then the impostors win if at least one of them is left. If not, there is a new vote, and the finale starts again.
create or replace function imposter_start_finale(p_code text, p_host_secret text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if v_game.mode <> 'long' or not (v_game.phase = 'result' or (v_game.phase = 'quest' and v_game.quest ->> 'step' in ('plan', 'talk'))) then
    raise exception 'You can''t start the finale now.';
  end if;
  update imposter_players
     set end_vote = null, tempt = case when tempt = 'asked' then 'no' else tempt end
   where game_code = v_game.code;
  update imposter_games
     set phase = 'finale',
         finale = coalesce(finale, '{}'::jsonb),
         runoff_ids = null,
         killed_ids = null,
         night_result = null,
         vote_count = 0,
         updated_at = now()
   where code = v_game.code;
end;
$$;

create or replace function imposter_close_finale_internal(p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_end integer;
  v_again integer;
begin
  select count(*) filter (where end_vote), count(*) filter (where not end_vote) into v_end, v_again
    from imposter_players where game_code = p_code and not eliminated;
  update imposter_games set finale = jsonb_build_object('end', v_end, 'again', v_again), updated_at = now() where code = p_code;
  if v_end > 0 and v_again = 0 then
    update imposter_games
       set phase = 'over',
           winner = case when exists (
             select 1 from imposter_players where game_code = p_code and is_impostor and not eliminated
           ) then 'impostors' else 'crew' end
     where code = p_code;
  else
    perform imposter_start_vote_internal(p_code);
  end if;
end;
$$;

-- Player: end the game, or vote one more out. Closes by itself when everybody has answered.
create or replace function imposter_finale_vote(p_code text, p_secret text, p_end boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games;
  v_me imposter_players;
begin
  select * into v_game from imposter_games where code = upper(btrim(p_code)) for update;
  if not found then
    raise exception 'Game not found. Check the code.';
  end if;
  if v_game.phase <> 'finale' then
    raise exception 'There is no open vote.';
  end if;
  select * into v_me from imposter_players where game_code = v_game.code and secret = p_secret and not eliminated;
  if not found then
    raise exception 'You are not in this vote.';
  end if;
  if v_me.end_vote is not null then
    raise exception 'You have already voted.';
  end if;
  if p_end is null then
    raise exception 'Invalid choice.';
  end if;
  update imposter_players set end_vote = p_end where id = v_me.id;
  if exists (select 1 from imposter_players where game_code = v_game.code and not eliminated and end_vote is null) then
    update imposter_games
       set vote_count = (select count(*) from imposter_players where game_code = v_game.code and not eliminated and end_vote is not null),
           updated_at = now()
     where code = v_game.code;
  else
    perform imposter_close_finale_internal(v_game.code);
  end if;
end;
$$;

-- Host: close it now (when a phone is missing). Those who have not answered do not count.
create or replace function imposter_close_finale(p_code text, p_host_secret text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  if v_game.phase <> 'finale' then
    raise exception 'There is no open vote.';
  end if;
  perform imposter_close_finale_internal(v_game.code);
end;
$$;

-- Host: a new device can take over this player for five minutes (a phone without battery, for example).
create or replace function imposter_allow_rejoin(p_code text, p_host_secret text, p_player uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
begin
  update imposter_players set rejoin_until = now() + interval '5 minutes' where id = p_player and game_code = v_game.code;
  if not found then
    raise exception 'Invalid choice.';
  end if;
  update imposter_games set updated_at = now() where code = v_game.code;
end;
$$;

-- Host: remove a player, for example when a device is in trouble, or when someone joined twice.
-- The player is deleted, and the round goes on without waiting for them. It says nothing about their role.
-- Players who are out stay: nobody waits for them, and the result on the board may be about them.
create or replace function imposter_remove_player(p_code text, p_host_secret text, p_player uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game imposter_games := imposter_lock_host_game(p_code, p_host_secret);
  v_winner text;
  v_lost_votes integer;
  v_votes integer;
  v_active integer;
begin
  if v_game.phase in ('over', 'ended') then
    raise exception 'The game is over.';
  end if;
  if not exists (select 1 from imposter_players where id = p_player and game_code = v_game.code and not eliminated) then
    raise exception 'Invalid choice.';
  end if;

  select count(*) into v_lost_votes
    from imposter_votes where game_code = v_game.code and round = v_game.round and target_id = p_player;
  -- Votes, night picks and answers by or for the player go with them, so those who picked the player can pick again.
  delete from imposter_players where id = p_player;
  update imposter_players set guess_id = null where game_code = v_game.code and guess_id = p_player;
  update imposter_players set shield_vote = null where game_code = v_game.code and shield_vote = p_player;

  update imposter_games
     set clue_ids = nullif(array_remove(clue_ids, p_player), '{}'),
         -- The group had at least one impostor. That may not be true any more, so the clue is taken away.
         detective_ids = case when p_player = any(detective_ids) then null else detective_ids end,
         runoff_ids = case when cardinality(array_remove(runoff_ids, p_player)) < 2 then null else array_remove(runoff_ids, p_player) end,
         updated_at = now()
   where code = v_game.code;

  -- Before the first round the host can still pick new impostors, so nobody wins yet.
  if v_game.phase in ('lobby', 'ready') then
    return;
  end if;

  v_winner := imposter_outcome(v_game.code);
  if v_winner = 'duel' then
    if v_game.phase <> 'duel' then
      perform imposter_start_duel(v_game.code);
    end if;
    return;
  elsif v_winner is not null then
    delete from imposter_duel_moves where game_code = v_game.code;
    update imposter_games set phase = 'over', winner = v_winner, duel = null where code = v_game.code;
    return;
  end if;

  if v_game.phase = 'night' then
    perform imposter_give_shield(v_game.code);
    if imposter_night_agreed(v_game.code) then
      perform imposter_close_night_internal(v_game.code);
    end if;
  elsif v_game.phase = 'task' then
    -- One player less to help, so the shield needs fewer answers.
    update imposter_games
       set round_goal = least(round_goal, imposter_shield_goal(v_game.code))
     where code = v_game.code;
    update imposter_games
       set shield_ready = shield_ready or round_points >= round_goal
     where code = v_game.code and round_goal > 0;
  elsif v_game.phase = 'guess' then
    update imposter_games
       set vote_count = (select count(*) from imposter_players where game_code = v_game.code and guess_id is not null),
           guess_ends_at = case when imposter_guess_done(v_game.code) then least(guess_ends_at, now()) else guess_ends_at end
     where code = v_game.code;
  elsif v_game.phase = 'voting' then
    -- A runoff with one player left is a normal vote.
    if cardinality(array_remove(v_game.candidate_ids, p_player)) < 2 then
      update imposter_games set candidate_ids = null, in_runoff = false where code = v_game.code;
    else
      update imposter_games set candidate_ids = array_remove(candidate_ids, p_player) where code = v_game.code;
    end if;
    select count(*) into v_votes
      from imposter_votes where game_code = v_game.code and round = v_game.round;
    select count(*) into v_active
      from imposter_players where game_code = v_game.code and not eliminated;
    if v_votes >= v_active then
      perform imposter_close_vote_internal(v_game.code);
    else
      -- Those who voted for the player get time to vote again.
      update imposter_games
         set vote_count = v_votes,
             vote_ends_at = case when v_lost_votes > 0 then greatest(vote_ends_at, now() + interval '30 seconds') else vote_ends_at end
       where code = v_game.code;
    end if;
  elsif v_game.phase = 'finale' then
    update imposter_games
       set vote_count = (select count(*) from imposter_players where game_code = v_game.code and not eliminated and end_vote is not null)
     where code = v_game.code;
    if not exists (select 1 from imposter_players where game_code = v_game.code and not eliminated and end_vote is null) then
      perform imposter_close_finale_internal(v_game.code);
    end if;
  elsif v_game.phase = 'quest' then
    perform imposter_give_shield(v_game.code);
  elsif v_game.phase = 'result' and (select runoff_ids from imposter_games where code = v_game.code) is null then
    perform imposter_give_shield(v_game.code);
  end if;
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
    when p_eliminated then p_phase in ('ready', 'night', 'task', 'quest', 'guess', 'voting', 'finale', 'result')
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
    -- The detective is meant to be very hard to reach: a player gives 4 points in a round at most.
    ceil(16.0 * p_players)::integer
  ];
$$;

-- What each level of the pot gives: 1 clue, 2 extra time, 3 revive, 4 vote reveal, 5 double vote, 6 detective.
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
    update imposter_games set revive_charges = revive_charges + 1 where code = p_code;
    perform imposter_try_revive(p_code);
  elsif p_level = 5 then
    update imposter_games set double_vote_ready = true where code = p_code;
  elsif p_level = 6 then
    -- Detective: a group of about 20 percent of the players, with at least one impostor in it.
    select count(*), count(*) filter (where not eliminated) into v_total, v_alive
      from imposter_players where game_code = p_code;
    v_size := least(greatest(3, ceil(0.2 * v_total)::integer), v_alive);
    select id into v_impostor from imposter_players
     where game_code = p_code and is_impostor and not eliminated
     order by random() limit 1;
    if v_impostor is null and v_game.mode = 'long' then
      -- All the impostors are out, but nobody is told. In the long game the text only says to look closer at the group.
      select id into v_impostor from imposter_players where game_code = p_code and not eliminated order by random() limit 1;
    end if;
    if v_impostor is not null then
      select coalesce(array_agg(id), '{}') into v_group from (
        select id from imposter_players
         where game_code = p_code and not eliminated and id <> v_impostor
         order by random() limit v_size - 1
      ) others;
      update imposter_games set detective_ids = v_group || v_impostor where code = p_code;
    end if;
  end if;
end;
$$;

-- Points to the pot. Every level the pot passes is unlocked, one at a time.
create or replace function imposter_add_to_pot(p_code text, p_points integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pot integer;
  v_level integer;
  v_goals integer[];
begin
  select pot + p_points, pot_level into v_pot, v_level from imposter_games where code = p_code;
  v_goals := imposter_pot_goals((select count(*) from imposter_players where game_code = p_code)::integer);
  while v_level < 6 and v_pot >= v_goals[v_level + 1] loop
    v_level := v_level + 1;
    perform imposter_unlock_level(p_code, v_level);
  end loop;
  update imposter_games set pot = v_pot, pot_level = v_level, updated_at = now() where code = p_code;
end;
$$;

-- Right answers a player who is out needs to come back. More in the long game, where there is much more time.
create or replace function imposter_comeback_goal(p_mode text)
returns integer
language sql
immutable
as $$ select case when p_mode = 'long' then 40 else 20 end; $$;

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
    update imposter_players set has_shield = false where game_code = v_game.code;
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
     where (v_game.grade = 0 or v_game.grade = any(t.grades))
       and case when v_game.phase = 'task' then t.category = v_game.task_category and t.kind = v_game.task_kind
                else t.category = any(v_game.categories) end
       and not exists (
       select 1 from imposter_task_log l where l.player_id = v_me.id and l.task_id = t.id
     )
     order by random() limit 1;
    if v_task.id is null then
      select * into v_task from imposter_tasks t
       where (v_game.grade = 0 or v_game.grade = any(t.grades))
         and case when v_game.phase = 'task' then t.category = v_game.task_category and t.kind = v_game.task_kind
                  else t.category = any(v_game.categories) end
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

  return jsonb_build_object(
    'id', v_task.id, 'kind', v_task.kind, 'category', v_task.category,
    'prompt', v_task.prompt, 'options', to_jsonb(v_options),
    'promptNo', v_task.prompt_no,
    'optionsNo', to_jsonb((select array_agg(o order by random()) from unnest(v_task.options_no) o))
  );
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
  v_answer text;
  v_correct boolean;
  v_counted boolean;
  v_capped boolean := false;
  v_comeback boolean;
  v_points integer;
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
  v_answer := lower(regexp_replace(btrim(coalesce(p_answer, '')), '\s+', ' ', 'g'));
  if v_task.category = 'math' then
    -- "2,5", "2.50" and "35 kr" are fine. Only the number counts.
    v_answer := substring(replace(v_answer, ',', '.') from '^([0-9]{1,9}([.][0-9]{1,9})?)\s*[^0-9]*$');
    v_correct := coalesce(v_answer::numeric = v_task.answer::numeric, false);
  else
    -- The pupil can read the task in English or Norwegian, so both answers are right.
    v_correct := v_answer = lower(v_task.answer) or v_answer = lower(coalesce(v_task.answer_no, v_task.answer));
  end if;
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
    if v_points >= imposter_comeback_goal(v_game.mode) then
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
    perform imposter_add_to_pot(v_game.code, 1);
  end if;

  return jsonb_build_object('correct', v_correct, 'answer', v_task.answer, 'answerNo', v_task.answer_no, 'capped', v_capped and not v_me.is_impostor);
end;
$$;

-- Player: see your role (and your team, if you are an impostor). Only from the roles are saved until the first night,
-- so nobody can show their role to the others during the game. After that it only tells who has the shield.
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
  if v_game.phase <> 'ready' then
    if v_game.phase not in ('result', 'night') then
      raise exception 'The role is only shown before the first round.';
    end if;
    return jsonb_build_object('role', null, 'mates', null, 'shield', v_game.shield_ready and v_me.has_shield);
  end if;
  if v_me.role_seen_at is null then
    update imposter_players set role_seen_at = now() where id = v_me.id;
  end if;
  if v_me.is_impostor then
    select coalesce(jsonb_agg(id order by joined_at, id), '[]'::jsonb) into v_mates
      from imposter_players where game_code = v_game.code and is_impostor and id <> v_me.id;
  end if;
  return jsonb_build_object('role', case when v_me.is_impostor then 'impostor' else 'crew' end, 'mates', v_mates, 'shield', false);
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
  if v_game.phase not in ('ready', 'night', 'quest', 'guess', 'voting', 'finale', 'result') then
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
      v_comeback := jsonb_build_object('points', v_my_row.comeback_points, 'goal', imposter_comeback_goal(v_game.mode));
    end if;
    -- The table of the players who are out. Nobody else sees it.
    if v_my_row.eliminated and v_game.phase in ('ready', 'night', 'task', 'quest', 'guess', 'voting', 'finale', 'result', 'duel') then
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

  -- Vote reveal (level 4): who voted for whom in the round that just ended.
  if v_game.pot_level >= 4 and v_game.phase in ('result', 'over') and v_game.result is not null then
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
             -- The role is open to everybody when the player is out.
             'role', case when not eliminated then null when is_impostor then 'impostor' else 'crew' end,
             -- Only the host sees that a new device can take over.
             'rejoin', case when v_is_host then coalesce(rejoin_until > now(), false) else null end,
             'connected', last_seen > now() - interval '15 seconds',
             -- Open to everybody, and the same for every role: how many tasks, and if one is open.
             'taskCount', case when v_game.phase = 'task' then task_answers else null end,
             'taskOpen', case when v_game.phase = 'task' then (current_task is not null and not eliminated) else null end,
             -- Who has voted, never for whom.
             'voted', case when v_game.phase = 'voting' then exists (
               select 1 from imposter_votes v where v.game_code = imposter_players.game_code and v.round = v_game.round and v.voter_id = imposter_players.id
             ) when v_game.phase = 'guess' then guess_id is not null
             when v_game.phase = 'finale' then end_vote is not null else null end
           ) order by joined_at, id
         ), '[]'::jsonb)
    into v_players
    from imposter_players where game_code = v_game.code;

  select count(*) into v_active
    from imposter_players where game_code = v_game.code and not eliminated;
  select count(*) into v_votes
    from imposter_votes where game_code = v_game.code and round = v_game.round;
  if v_game.phase = 'guess' then
    select count(*) into v_votes from imposter_players where game_code = v_game.code and not eliminated and guess_id is not null;
  elsif v_game.phase = 'finale' then
    select count(*) into v_votes from imposter_players where game_code = v_game.code and not eliminated and end_vote is not null;
  end if;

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
    'shield', case when v_game.round_goal > 0 and v_game.phase in ('task', 'quest', 'guess', 'voting', 'result', 'night') then jsonb_build_object(
      'points', least(v_game.round_points, v_game.round_goal),
      'goal', v_game.round_goal,
      'ready', v_game.shield_ready,
      -- After a mission: one point if it was approved.
      'quest', v_game.quest is not null,
      -- That somebody has it, never who.
      'given', v_game.shield_ready and exists (select 1 from imposter_players where game_code = v_game.code and has_shield)
    ) else null end,
    -- Who thinks what is only sent when the guess round is done.
    'guess', case when v_game.phase = 'guess' then jsonb_build_object(
      'endsIn', greatest(0, ceil(extract(epoch from (v_game.guess_ends_at - now())))::integer),
      'open', not imposter_guess_done(v_game.code),
      'mine', (select guess_id from imposter_players where id = v_me),
      'list', case when imposter_guess_done(v_game.code) then (
        select coalesce(jsonb_agg(jsonb_build_object('voterId', id, 'targetId', guess_id) order by joined_at, id), '[]'::jsonb)
          from imposter_players where game_code = v_game.code and not eliminated and guess_id is not null
      ) else null end
    ) else null end,
    'shieldOpen', v_game.phase = 'voting' and v_game.shield_ready and v_game.quest is null and exists (
      select 1 from imposter_players where id = v_me and not eliminated and shield_vote is null
    ),
    'detectiveIds', to_jsonb(v_game.detective_ids),
    'doubleRound', case when v_game.phase = 'voting' then v_game.double_round else null end,
    'votes', v_vote_list,
    'mission', v_mission,
    'card', v_card,
    'canSeeRole', case when v_me is null or not v_roles_set then false
      else v_game.phase = 'ready'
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
    'nightResult', case when v_game.phase in ('ready', 'task', 'quest', 'result') then v_game.night_result else null end,
    'task', case when v_game.phase = 'task' then jsonb_build_object(
      'endsIn', greatest(0, ceil(extract(epoch from (v_game.task_ends_at - now())))::integer),
      'night', v_game.night_no,
      'sabotages', to_jsonb(v_game.sabotages),
      'frozenFor', greatest(0, ceil(extract(epoch from (v_game.freeze_until - clock_timestamp())) * 1000))::integer,
      'canSabotage', exists (select 1 from imposter_players where id = v_me and is_impostor and not eliminated and not sabotaged)
        and cardinality(v_game.sabotages) < 2
        and v_game.task_ends_at >= now() + interval '20 seconds',
      'kind', v_game.task_kind,
      'category', v_game.task_category
    ) else null end,
    'voteEndsIn', case when v_game.phase = 'voting' and v_game.vote_ends_at is not null
      then greatest(0, ceil(extract(epoch from (v_game.vote_ends_at - now())))::integer) else null end,
    'grade', v_game.grade,
    'categories', to_jsonb(v_game.categories),
    'pairs', v_game.pairs,
    'mode', v_game.mode,
    'finale', v_game.finale,
    'myEndVote', case when v_game.phase = 'finale' then v_my_row.end_vote else null end,
    -- The secret message in the long game: only for the player it is about.
    'message', case when v_me is not null and v_game.phase = 'quest' and not v_my_row.eliminated then jsonb_build_object(
      'tempt', v_my_row.tempt,
      'shield', v_game.shield_ready and v_my_row.has_shield
    ) else null end,
    -- Only for the impostors: if they can tempt somebody tonight, and who has picked that.
    'canTempt', case when v_picks is not null then imposter_can_tempt(v_game.code) else null end,
    'nightTempts', case when v_picks is not null then (
      select coalesce(jsonb_agg(impostor_id), '[]'::jsonb) from imposter_night_picks where game_code = v_game.code and tempt
    ) else null end,
    'quest', case when v_game.phase = 'quest' then (v_game.quest - 'endsAt') || jsonb_build_object(
      'endsIn', greatest(0, ceil(extract(epoch from ((v_game.quest ->> 'endsAt')::timestamptz - now()))))::integer
    ) else null end,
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
revoke all on function imposter_guess_done(text) from public, anon, authenticated;
revoke all on function imposter_shield_goal(text) from public, anon, authenticated;
revoke all on function imposter_open_tasks(text) from public, anon, authenticated;
revoke all on function imposter_add_to_pot(text, integer) from public, anon, authenticated;
revoke all on function imposter_comeback_goal(text) from public, anon, authenticated;
revoke all on function imposter_set_mode(text, text, text) from public;
revoke all on function imposter_start_quest(text, text, text, text, text, integer) from public;
revoke all on function imposter_quest_more_time(text, text, integer) from public;
revoke all on function imposter_quest_step(text, text, text) from public;
revoke all on function imposter_finish_quest(text, text, boolean, uuid) from public;
revoke all on function imposter_quest_to_tasks(text, text) from public;
revoke all on function imposter_start_finale(text, text) from public;
revoke all on function imposter_close_finale(text, text) from public;
revoke all on function imposter_finale_vote(text, text, boolean) from public;
revoke all on function imposter_tempt_answer(text, text, boolean) from public;
revoke all on function imposter_can_tempt(text) from public, anon, authenticated;
revoke all on function imposter_close_finale_internal(text) from public, anon, authenticated;
revoke all on function imposter_allow_rejoin(text, text, uuid) from public;
revoke all on function imposter_night_agreed(text) from public, anon, authenticated;
revoke all on function imposter_guess(text, text, uuid) from public;
revoke all on function imposter_give_shield(text) from public, anon, authenticated;
revoke all on function imposter_shield_vote(text, text, uuid) from public;
revoke all on function imposter_remove_player(text, text, uuid) from public;
revoke all on function imposter_revive_player(text, text, uuid) from public;
revoke all on function imposter_end_game(text, text) from public;
revoke all on function imposter_set_impostors(text, text, uuid[]) from public;
revoke all on function imposter_kill_player(text, text, uuid) from public;
revoke all on function imposter_start_night(text, text, integer) from public;
revoke all on function imposter_set_grade(text, text, integer) from public;
revoke all on function imposter_set_categories(text, text, text[]) from public;
revoke all on function imposter_set_pairs(text, text, boolean) from public;
revoke all on function imposter_night_pick(text, text, uuid, boolean) from public;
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
grant execute on function imposter_guess(text, text, uuid) to anon, authenticated;
grant execute on function imposter_shield_vote(text, text, uuid) to anon, authenticated;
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
grant execute on function imposter_set_mode(text, text, text) to anon, authenticated;
grant execute on function imposter_start_quest(text, text, text, text, text, integer) to anon, authenticated;
grant execute on function imposter_quest_more_time(text, text, integer) to anon, authenticated;
grant execute on function imposter_quest_step(text, text, text) to anon, authenticated;
grant execute on function imposter_finish_quest(text, text, boolean, uuid) to anon, authenticated;
grant execute on function imposter_quest_to_tasks(text, text) to anon, authenticated;
grant execute on function imposter_start_finale(text, text) to anon, authenticated;
grant execute on function imposter_close_finale(text, text) to anon, authenticated;
grant execute on function imposter_finale_vote(text, text, boolean) to anon, authenticated;
grant execute on function imposter_tempt_answer(text, text, boolean) to anon, authenticated;
grant execute on function imposter_allow_rejoin(text, text, uuid) to anon, authenticated;
grant execute on function imposter_duel_random(text, text) to anon, authenticated;
alter table imposter_duel_moves enable row level security;
grant execute on function imposter_start_night(text, text, integer) to anon, authenticated;
grant execute on function imposter_set_grade(text, text, integer) to anon, authenticated;
grant execute on function imposter_set_categories(text, text, text[]) to anon, authenticated;
grant execute on function imposter_set_pairs(text, text, boolean) to anon, authenticated;
grant execute on function imposter_night_pick(text, text, uuid, boolean) to anon, authenticated;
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

-- The level of the tasks above. The easiest ones are not used in 7th and 8th grade.
update imposter_tasks
   set grades = case
     when grade = 7 then '{7,8}'::integer[]
     when grade = 0 and kind = 'choice' and (
       prompt in ('Which is the correct spelling?', 'Which sentence is correct?', 'Which word is a verb?', 'Which word is a noun?', 'Which word is an adjective?')
       or prompt like 'How \_\_\_ %' or prompt like 'Tom is taller%' or prompt like 'This is the \_\_\_ book%'
     ) then '{5,6,7}'::integer[]
     else '{5,6}'::integer[]
   end
 where grades is null;

-- ---------------------------------------------------------------------------
-- More English for 6th, 7th and 8th grade, riddles and maths. Safe to run again: tasks that already exist are skipped.
-- ---------------------------------------------------------------------------

insert into imposter_tasks (kind, prompt, options, answer, grade, category, grades, prompt_no, options_no, answer_no) values
  -- English
  ('choice', 'Yesterday we ___ a film about whales.', array['watched', 'watch', 'watches', 'watching'], 'watched', 0, 'english', '{6,7}', null, null, null),
  ('choice', 'He ___ his homework before dinner last night.', array['did', 'does', 'do', 'done'], 'did', 0, 'english', '{6,7}', null, null, null),
  ('choice', 'Look! The baby ___.', array['is sleeping', 'sleeps', 'sleep', 'slept'], 'is sleeping', 0, 'english', '{6,7}', null, null, null),
  ('choice', 'I am afraid ___ spiders.', array['of', 'for', 'from', 'with'], 'of', 0, 'english', '{6,7}', null, null, null),
  ('choice', 'We are waiting ___ the bus.', array['for', 'on', 'at', 'of'], 'for', 0, 'english', '{6,7}', null, null, null),
  ('choice', 'This bag is ___ than that one.', array['heavier', 'heavy', 'heaviest', 'more heavy'], 'heavier', 0, 'english', '{6,7}', null, null, null),
  ('type', 'What is the past tense of “buy”? Type one word.', '{}', 'bought', 0, 'english', '{6,7}', null, null, null),
  ('type', 'What is the past tense of “eat”? Type one word.', '{}', 'ate', 0, 'english', '{6,7}', null, null, null),
  ('type', 'What is the plural of “child”? Type one word.', '{}', 'children', 0, 'english', '{6,7}', null, null, null),
  ('type', 'Unscramble the word: gebdri (you use it to cross a river)', '{}', 'bridge', 0, 'english', '{6,7}', null, null, null),
  ('order', 'Put the words in the right order.', array['We', 'played', 'football', 'in', 'the', 'rain', 'yesterday.'], 'We played football in the rain yesterday.', 0, 'english', '{6,7}', null, null, null),
  ('order', 'Put the words in the right order.', array['How', 'much', 'does', 'this', 'book', 'cost?'], 'How much does this book cost?', 0, 'english', '{6,7}', null, null, null),
  ('order', 'Put the words in the right order.', array['My', 'father', 'is', 'cooking', 'dinner', 'now.'], 'My father is cooking dinner now.', 0, 'english', '{6,7}', null, null, null),
  ('order', 'Put the words in the right order.', array['I', 'have', 'never', 'seen', 'a', 'whale.'], 'I have never seen a whale.', 0, 'english', '{6,7}', null, null, null),
  ('choice', 'I ___ in Oslo since 2020.', array['have lived', 'live', 'lived', 'am living'], 'have lived', 7, 'english', '{7,8}', null, null, null),
  ('choice', 'You ___ wear a helmet when you ride a bike. It is safer.', array['should', 'would', 'are', 'have'], 'should', 7, 'english', '{7,8}', null, null, null),
  ('choice', 'She sings ___.', array['beautifully', 'beautiful', 'beauty', 'more beautiful'], 'beautifully', 7, 'english', '{7,8}', null, null, null),
  ('choice', 'The girl ___ lives next door is my friend.', array['who', 'which', 'whose', 'what'], 'who', 7, 'english', '{7,8}', null, null, null),
  ('type', 'What is the past tense of “teach”? Type one word.', '{}', 'taught', 7, 'english', '{7,8}', null, null, null),
  ('type', 'What is the opposite of “arrive”? It starts with L. Type one word.', '{}', 'leave', 7, 'english', '{7,8}', null, null, null),
  ('type', 'What do you call a person who writes books? It starts with A. Type one word.', '{}', 'author', 7, 'english', '{7,8}', null, null, null),
  ('order', 'Put the words in the right order.', array['She', 'has', 'lived', 'here', 'for', 'ten', 'years.'], 'She has lived here for ten years.', 7, 'english', '{7,8}', null, null, null),
  ('order', 'Put the words in the right order.', array['What', 'were', 'you', 'doing', 'last', 'night?'], 'What were you doing last night?', 7, 'english', '{7,8}', null, null, null),
  ('order', 'Put the words in the right order.', array['I', 'would', 'like', 'to', 'visit', 'London', 'someday.'], 'I would like to visit London someday.', 7, 'english', '{7,8}', null, null, null),
  ('order', 'Put the words in the right order.', array['He', 'is', 'the', 'fastest', 'runner', 'in', 'our', 'class.'], 'He is the fastest runner in our class.', 7, 'english', '{7,8}', null, null, null),
  ('order', 'Put the words in the right order.', array['We', 'should', 'help', 'people', 'who', 'need', 'it.'], 'We should help people who need it.', 7, 'english', '{7,8}', null, null, null),
  ('order', 'Put the words in the right order.', array['Have', 'you', 'ever', 'been', 'to', 'Spain?'], 'Have you ever been to Spain?', 7, 'english', '{7,8}', null, null, null),
  ('order', 'Put the words in the right order.', array['They', 'did', 'not', 'want', 'to', 'go', 'home.'], 'They did not want to go home.', 7, 'english', '{7,8}', null, null, null),
  ('order', 'Put the words in the right order.', array['This', 'is', 'the', 'best', 'film', 'I', 'know.'], 'This is the best film I know.', 7, 'english', '{7,8}', null, null, null),
  ('type', 'How do you say “miljø” in English? It starts with E.', '{}', 'environment', 7, 'english', '{7,8}', null, null, null),
  ('type', 'How do you say “kunnskap” in English? It starts with K.', '{}', 'knowledge', 7, 'english', '{7,8}', null, null, null),
  ('choice', 'Which word means almost the same as “big”?', array['enormous', 'narrow', 'shallow', 'ancient'], 'enormous', 7, 'english', '{7,8}', null, null, null),
  ('choice', 'If I ___ rich, I would travel around the world.', array['were', 'am', 'be', 'will be'], 'were', 0, 'english', '{8}', null, null, null),
  ('choice', 'If you had called me, I ___ you.', array['would have helped', 'will help', 'help', 'had helped'], 'would have helped', 0, 'english', '{8}', null, null, null),
  ('choice', 'The book ___ by a famous author.', array['was written', 'wrote', 'has written', 'is writing'], 'was written', 0, 'english', '{8}', null, null, null),
  ('choice', 'The windows ___ every week.', array['are cleaned', 'clean', 'are cleaning', 'cleaned by'], 'are cleaned', 0, 'english', '{8}', null, null, null),
  ('choice', 'She asked me where I ___.', array['lived', 'do live', 'did live', 'am live'], 'lived', 0, 'english', '{8}', null, null, null),
  ('choice', 'I look forward to ___ you.', array['seeing', 'see', 'saw', 'seen'], 'seeing', 0, 'english', '{8}', null, null, null),
  ('choice', 'There are ___ people here today than yesterday.', array['fewer', 'less', 'little', 'least'], 'fewer', 0, 'english', '{8}', null, null, null),
  ('choice', '___ it was raining, we went for a walk.', array['Although', 'Because', 'Despite', 'So'], 'Although', 0, 'english', '{8}', null, null, null),
  ('choice', 'Which word means almost the same as “important”?', array['significant', 'ordinary', 'silent', 'generous'], 'significant', 0, 'english', '{8}', null, null, null),
  ('choice', 'Which word means almost the same as “begin”?', array['commence', 'conclude', 'continue', 'consider'], 'commence', 0, 'english', '{8}', null, null, null),
  ('choice', 'Which word means the opposite of “generous”?', array['selfish', 'friendly', 'wealthy', 'careful'], 'selfish', 0, 'english', '{8}', null, null, null),
  ('choice', '“It’s raining cats and dogs” means that …', array['it is raining a lot', 'pets are outside', 'the rain has stopped', 'animals are noisy'], 'it is raining a lot', 0, 'english', '{8}', null, null, null),
  ('choice', '“That test was a piece of cake” means that it was …', array['very easy', 'very long', 'very sweet', 'very hard'], 'very easy', 0, 'english', '{8}', null, null, null),
  ('choice', 'Which sentence is correct?', array['Neither of them is here.', 'Neither of them are be here.', 'Neither of they is here.', 'Neither them is here.'], 'Neither of them is here.', 0, 'english', '{8}', null, null, null),
  ('choice', 'Which sentence is correct?', array['Your shoes are over there.', 'You’re shoes are over there.', 'Your shoes are over their.', 'You’re shoes are over their.'], 'Your shoes are over there.', 0, 'english', '{8}', null, null, null),
  ('type', 'What is the past tense of “choose”? Type one word.', '{}', 'chose', 0, 'english', '{8}', null, null, null),
  ('type', 'I have spoken, you have written, she has … (take). Type one word.', '{}', 'taken', 0, 'english', '{8}', null, null, null),
  ('type', 'What is the opposite of “success”? It starts with F. Type one word.', '{}', 'failure', 0, 'english', '{8}', null, null, null),
  ('type', 'What do you call a person who studies plants, animals or space? It starts with S. Type one word.', '{}', 'scientist', 0, 'english', '{8}', null, null, null),
  ('type', 'How do you say “samfunn” in English? It starts with S. Type one word.', '{}', 'society', 0, 'english', '{8}', null, null, null),
  ('type', 'How do you say “demokrati” in English? Type one word.', '{}', 'democracy', 0, 'english', '{8}', null, null, null),
  ('type', 'Unscramble the word: zitecin (a person who belongs to a country)', '{}', 'citizen', 0, 'english', '{8}', null, null, null),
  ('order', 'Put the words in the right order.', array['If', 'I', 'had', 'time,', 'I', 'would', 'help', 'you.'], 'If I had time, I would help you.', 0, 'english', '{8}', null, null, null),
  ('order', 'Put the words in the right order.', array['The', 'song', 'was', 'written', 'by', 'my', 'sister.'], 'The song was written by my sister.', 0, 'english', '{8}', null, null, null),
  ('order', 'Put the words in the right order.', array['She', 'told', 'me', 'that', 'she', 'was', 'tired.'], 'She told me that she was tired.', 0, 'english', '{8}', null, null, null),
  ('order', 'Put the words in the right order.', array['I', 'have', 'been', 'reading', 'this', 'book', 'since', 'Monday.'], 'I have been reading this book since Monday.', 0, 'english', '{8}', null, null, null),
  ('order', 'Put the words in the right order.', array['He', 'asked', 'me', 'if', 'I', 'could', 'swim.'], 'He asked me if I could swim.', 0, 'english', '{8}', null, null, null),
  ('order', 'Put the words in the right order.', array['We', 'need', 'to', 'protect', 'the', 'animals', 'in', 'the', 'sea.'], 'We need to protect the animals in the sea.', 0, 'english', '{8}', null, null, null),
  -- Riddles
  ('choice', 'What has teeth but cannot bite?', array['A comb', 'A crocodile', 'A spoon', 'A shoe'], 'A comb', 5, 'riddle', '{5}', 'Hva har tenner, men kan ikke bite?', array['En kam', 'En krokodille', 'En skje', 'En sko'], 'En kam'),
  ('choice', 'What goes all day but never leaves the wall?', array['A clock', 'A picture', 'A window', 'A lamp'], 'A clock', 5, 'riddle', '{5}', 'Hva går hele dagen, men forlater aldri veggen?', array['En klokke', 'Et bilde', 'Et vindu', 'En lampe'], 'En klokke'),
  ('choice', 'What gets wetter the more it dries?', array['A towel', 'The sun', 'An umbrella', 'A hair dryer'], 'A towel', 5, 'riddle', '{5}', 'Hva blir våtere jo mer det tørker?', array['Et håndkle', 'Sola', 'En paraply', 'En hårføner'], 'Et håndkle'),
  ('choice', 'What has a neck but no head?', array['A bottle', 'A giraffe', 'A ball', 'A swan'], 'A bottle', 5, 'riddle', '{5}', 'Hva har hals, men ikke hode?', array['En flaske', 'En sjiraff', 'En ball', 'En svane'], 'En flaske'),
  ('choice', 'What has four legs but cannot walk?', array['A table', 'A horse', 'A snake', 'A bird'], 'A table', 5, 'riddle', '{5}', 'Hva har fire bein, men kan ikke gå?', array['Et bord', 'En hest', 'En slange', 'En fugl'], 'Et bord'),
  ('choice', 'What is full of holes but can still hold water?', array['A sponge', 'A net', 'A fork', 'A ladder'], 'A sponge', 5, 'riddle', '{5}', 'Hva er fullt av hull, men holder likevel på vann?', array['En svamp', 'Et nett', 'En gaffel', 'En stige'], 'En svamp'),
  ('choice', 'What goes up but never comes down?', array['Your age', 'A ball', 'A plane', 'A lift'], 'Your age', 5, 'riddle', '{5}', 'Hva går opp, men aldri ned?', array['Alderen din', 'En ball', 'Et fly', 'En heis'], 'Alderen din'),
  ('choice', 'What belongs to you, but other people use it more than you do?', array['Your name', 'Your bed', 'Your toothbrush', 'Your shoes'], 'Your name', 5, 'riddle', '{5}', 'Hva er ditt, men brukes mest av andre?', array['Navnet ditt', 'Senga di', 'Tannbørsten din', 'Skoene dine'], 'Navnet ditt'),
  ('choice', 'What must you break before you can eat it?', array['An egg', 'A soup', 'An ice cream', 'A tomato'], 'An egg', 5, 'riddle', '{5}', 'Hva må du knekke før du kan spise det?', array['Et egg', 'En suppe', 'En iskrem', 'En tomat'], 'Et egg'),
  ('choice', 'What has an eye but cannot see?', array['A needle', 'A cat', 'A pirate', 'A fish'], 'A needle', 5, 'riddle', '{5}', 'Hva har et øye, men kan ikke se?', array['En nål', 'En katt', 'En pirat', 'En fisk'], 'En nål'),
  ('choice', 'I am as light as a feather, but nobody can hold me for one hour. What am I?', array['Your breath', 'A pillow', 'A leaf', 'A sheet of paper'], 'Your breath', 5, 'riddle', '{5}', 'Jeg er lett som en fjær, men ingen kan holde meg i en time. Hva er jeg?', array['Pusten din', 'En pute', 'Et blad', 'Et papirark'], 'Pusten din'),
  ('choice', 'I have cities but no houses, and rivers but no water. What am I?', array['A map', 'A country', 'A boat', 'A school'], 'A map', 5, 'riddle', '{5}', 'Jeg har byer, men ingen hus, og elver, men ikke vann. Hva er jeg?', array['Et kart', 'Et land', 'En båt', 'En skole'], 'Et kart'),
  ('choice', 'What follows you in the sun but goes away in the dark?', array['Your shadow', 'Your dog', 'Your best friend', 'The moon'], 'Your shadow', 5, 'riddle', '{5}', 'Hva følger deg i sola, men blir borte i mørket?', array['Skyggen din', 'Hunden din', 'Bestevennen din', 'Månen'], 'Skyggen din'),
  ('choice', 'Tom’s mother has three children. Two of them are called Anna and Ben. What is the third one called?', array['Tom', 'Chris', 'Dan', 'Mia'], 'Tom', 5, 'riddle', '{5}', 'Mammaen til Tom har tre barn. To av dem heter Anna og Ben. Hva heter det tredje?', array['Tom', 'Chris', 'Dan', 'Mia'], 'Tom'),
  ('choice', 'How many months have 28 days?', array['All 12', 'Only 1', '4', 'None'], 'All 12', 5, 'riddle', '{5}', 'Hvor mange måneder har 28 dager?', array['Alle 12', 'Bare 1', '4', 'Ingen'], 'Alle 12'),
  ('choice', 'What number comes next? 2, 4, 8, 16, …', array['32', '24', '30', '18'], '32', 0, 'riddle', '{6}', 'Hvilket tall kommer nå? 2, 4, 8, 16, …', array['32', '24', '30', '18'], '32'),
  ('choice', 'What number comes next? 1, 4, 9, 16, …', array['25', '20', '23', '36'], '25', 0, 'riddle', '{6}', 'Hvilket tall kommer nå? 1, 4, 9, 16, …', array['25', '20', '23', '36'], '25'),
  ('choice', 'What number comes next? 1, 1, 2, 3, 5, 8, …', array['13', '11', '12', '16'], '13', 0, 'riddle', '{6}', 'Hvilket tall kommer nå? 1, 1, 2, 3, 5, 8, …', array['13', '11', '12', '16'], '13'),
  ('choice', 'Which is heavier: one kilo of feathers or one kilo of stones?', array['They weigh the same', 'The stones', 'The feathers', 'Nobody knows'], 'They weigh the same', 0, 'riddle', '{6}', 'Hva er tyngst: en kilo fjær eller en kilo stein?', array['De veier like mye', 'Steinene', 'Fjærene', 'Ingen vet det'], 'De veier like mye'),
  ('choice', 'You are in a race. You pass the runner in second place. What place are you in now?', array['Second place', 'First place', 'Third place', 'Last place'], 'Second place', 0, 'riddle', '{6}', 'Du er med i et løp. Du løper forbi den som ligger på andreplass. Hvilken plass har du nå?', array['Andreplass', 'Førsteplass', 'Tredjeplass', 'Sisteplass'], 'Andreplass'),
  ('choice', 'A farmer has 17 sheep. All but 9 run away. How many sheep are left?', array['9', '8', '17', '0'], '9', 0, 'riddle', '{6}', 'En bonde har 17 sauer. Alle unntatt 9 løper bort. Hvor mange sauer er igjen?', array['9', '8', '17', '0'], '9'),
  ('choice', 'What can travel around the world while it stays in one corner?', array['A stamp', 'A ship', 'A plane', 'A spider'], 'A stamp', 0, 'riddle', '{6}', 'Hva kan reise verden rundt mens det sitter i et hjørne?', array['Et frimerke', 'Et skip', 'Et fly', 'En edderkopp'], 'Et frimerke'),
  ('choice', 'The more you take away from it, the bigger it gets. What is it?', array['A hole', 'A cake', 'A mountain', 'A bag'], 'A hole', 0, 'riddle', '{6}', 'Jo mer du tar bort, jo større blir det. Hva er det?', array['Et hull', 'En kake', 'Et fjell', 'En pose'], 'Et hull'),
  ('choice', 'What breaks as soon as you say its name?', array['Silence', 'A glass', 'A window', 'A pencil'], 'Silence', 0, 'riddle', '{6}', 'Hva blir brutt med en gang du sier navnet på det?', array['Stillheten', 'Et glass', 'Et vindu', 'En blyant'], 'Stillheten'),
  ('choice', 'The more of these you take, the more marks you leave behind in the snow. What are they?', array['Steps', 'Photos', 'Apples', 'Baths'], 'Steps', 0, 'riddle', '{6}', 'Jo flere du tar, jo flere spor lar du bli igjen i snøen. Hva er det?', array['Skritt', 'Bilder', 'Epler', 'Bad'], 'Skritt'),
  ('choice', 'There are 10 apples on a table. You take 3 of them. How many apples do you have?', array['3', '7', '10', '13'], '3', 0, 'riddle', '{6}', 'Det ligger 10 epler på et bord. Du tar 3 av dem. Hvor mange epler har du?', array['3', '7', '10', '13'], '3'),
  ('choice', 'Which word is the same when you read it backwards?', array['level', 'lemon', 'letter', 'little'], 'level', 0, 'riddle', '{6}', 'Hvilket ord blir likt når du leser det baklengs?', array['regninger', 'bokhylle', 'sommeren', 'lærerne'], 'regninger'),
  ('choice', 'Today is Wednesday. What day is it in 10 days?', array['Saturday', 'Friday', 'Sunday', 'Thursday'], 'Saturday', 0, 'riddle', '{6}', 'I dag er det onsdag. Hvilken dag er det om 10 dager?', array['Lørdag', 'Fredag', 'Søndag', 'Torsdag'], 'Lørdag'),
  ('choice', 'What is always coming but never arrives?', array['Tomorrow', 'The bus', 'Winter', 'Your birthday'], 'Tomorrow', 0, 'riddle', '{6}', 'Hva er alltid på vei, men kommer aldri fram?', array['I morgen', 'Bussen', 'Vinteren', 'Bursdagen din'], 'I morgen'),
  ('choice', 'Anna is taller than Ben. Carl is shorter than Ben. Who is the shortest?', array['Carl', 'Anna', 'Ben', 'We cannot know'], 'Carl', 0, 'riddle', '{6}', 'Anna er høyere enn Ben. Carl er lavere enn Ben. Hvem er lavest?', array['Carl', 'Anna', 'Ben', 'Vi kan ikke vite det'], 'Carl'),
  ('choice', 'What number comes next? 1, 3, 6, 10, 15, …', array['21', '20', '18', '25'], '21', 7, 'riddle', '{7}', 'Hvilket tall kommer nå? 1, 3, 6, 10, 15, …', array['21', '20', '18', '25'], '21'),
  ('choice', 'What number comes next? 100, 99, 96, 91, 84, …', array['75', '77', '74', '80'], '75', 7, 'riddle', '{7}', 'Hvilket tall kommer nå? 100, 99, 96, 91, 84, …', array['75', '77', '74', '80'], '75'),
  ('choice', 'What letter comes next? A, C, F, J, …', array['O', 'M', 'N', 'P'], 'O', 7, 'riddle', '{7}', 'Hvilken bokstav kommer nå? A, C, F, J, …', array['O', 'M', 'N', 'P'], 'O'),
  ('choice', 'Liam looks at a photo and says: “She is my mother’s daughter.” Who is she?', array['His sister', 'His cousin', 'His aunt', 'His grandmother'], 'His sister', 7, 'riddle', '{7}', 'Liam ser på et bilde og sier: «Hun er datteren til moren min.» Hvem er hun?', array['Søsteren hans', 'Kusina hans', 'Tanta hans', 'Bestemoren hans'], 'Søsteren hans'),
  ('choice', 'Noah is older than Ella. Ella is older than Sara. Jonas is older than Noah. Who is the second oldest?', array['Noah', 'Jonas', 'Ella', 'Sara'], 'Noah', 7, 'riddle', '{7}', 'Noah er eldre enn Ella. Ella er eldre enn Sara. Jonas er eldre enn Noah. Hvem er nest eldst?', array['Noah', 'Jonas', 'Ella', 'Sara'], 'Noah'),
  ('choice', 'The day before yesterday was Monday. What day is it tomorrow?', array['Thursday', 'Wednesday', 'Friday', 'Tuesday'], 'Thursday', 7, 'riddle', '{7}', 'I forgårs var det mandag. Hvilken dag er det i morgen?', array['Torsdag', 'Onsdag', 'Fredag', 'Tirsdag'], 'Torsdag'),
  ('choice', 'Draw a big square. Divide it into 2 × 2 small squares. How many squares can you find in total?', array['5', '4', '6', '8'], '5', 7, 'riddle', '{7}', 'Tegn et stort kvadrat. Del det i 2 × 2 små kvadrater. Hvor mange kvadrater finner du til sammen?', array['5', '4', '6', '8'], '5'),
  ('choice', 'You are in a dark, cold room with one match, a candle, an oil lamp and a fireplace. What do you light first?', array['The match', 'The candle', 'The oil lamp', 'The fireplace'], 'The match', 7, 'riddle', '{7}', 'Du er i et mørkt, kaldt rom med én fyrstikk, et stearinlys, en oljelampe og en peis. Hva tenner du først?', array['Fyrstikken', 'Stearinlyset', 'Oljelampa', 'Peisen'], 'Fyrstikken'),
  ('choice', 'You saw a long plank into 5 pieces. How many cuts do you make?', array['4', '5', '6', '3'], '4', 7, 'riddle', '{7}', 'Du sager en lang planke i 5 biter. Hvor mange ganger må du sage?', array['4', '5', '6', '3'], '4'),
  ('choice', 'A straight fence is 20 metres long. There is a post every 5 metres, and one at each end. How many posts are there?', array['5', '4', '6', '10'], '5', 7, 'riddle', '{7}', 'Et rett gjerde er 20 meter langt. Det står en stolpe for hver femte meter, og én i hver ende. Hvor mange stolper er det?', array['5', '4', '6', '10'], '5'),
  ('choice', 'There is a cat in each of the 4 corners of a room. Every cat sees 3 cats. How many cats are in the room?', array['4', '12', '16', '3'], '4', 7, 'riddle', '{7}', 'Det sitter en katt i hvert av de 4 hjørnene i et rom. Hver katt ser 3 katter. Hvor mange katter er det i rommet?', array['4', '12', '16', '3'], '4'),
  ('choice', 'I am tall when I am young and short when I am old. What am I?', array['A candle', 'A tree', 'A person', 'A mountain'], 'A candle', 7, 'riddle', '{7}', 'Jeg er lang når jeg er ny, og kort når jeg er gammel. Hva er jeg?', array['Et stearinlys', 'Et tre', 'Et menneske', 'Et fjell'], 'Et stearinlys'),
  ('choice', 'What can fill a whole room without taking up any space?', array['Light', 'Water', 'Furniture', 'Sand'], 'Light', 7, 'riddle', '{7}', 'Hva kan fylle et helt rom uten å ta plass?', array['Lys', 'Vann', 'Møbler', 'Sand'], 'Lys'),
  ('choice', 'I am a number. Lay me on my side and I never end. Cut me across the middle and I become two zeros. What number am I?', array['8', '0', '6', '9'], '8', 7, 'riddle', '{7}', 'Jeg er et tall. Legg meg på siden, og jeg tar aldri slutt. Del meg på midten, og jeg blir to nuller. Hvilket tall er jeg?', array['8', '0', '6', '9'], '8'),
  ('choice', 'Four friends meet. Everybody shakes hands once with each of the others. How many handshakes are there?', array['6', '4', '8', '12'], '6', 7, 'riddle', '{7}', 'Fire venner møtes. Alle håndhilser én gang på hver av de andre. Hvor mange håndtrykk blir det?', array['6', '4', '8', '12'], '6'),
  ('choice', '3 cats catch 3 mice in 3 minutes. How many cats do you need to catch 100 mice in 100 minutes?', array['3', '100', '33', '1'], '3', 0, 'riddle', '{8}', '3 katter fanger 3 mus på 3 minutter. Hvor mange katter trengs for å fange 100 mus på 100 minutter?', array['3', '100', '33', '1'], '3'),
  ('choice', 'A snail is at the bottom of a 10-metre well. Every day it climbs 3 metres. Every night it slides down 2 metres. On which day does it get out?', array['Day 8', 'Day 10', 'Day 7', 'Day 4'], 'Day 8', 0, 'riddle', '{8}', 'En snegle er på bunnen av en brønn på 10 meter. Hver dag klatrer den 3 meter opp. Hver natt sklir den 2 meter ned. Hvilken dag kommer den ut?', array['Dag 8', 'Dag 10', 'Dag 7', 'Dag 4'], 'Dag 8'),
  ('choice', 'A girl has as many brothers as sisters. Her brother has twice as many sisters as brothers. How many children are there in the family?', array['7', '5', '6', '8'], '7', 0, 'riddle', '{8}', 'Ei jente har like mange brødre som søstre. Broren hennes har dobbelt så mange søstre som brødre. Hvor mange barn er det i familien?', array['7', '5', '6', '8'], '7'),
  ('choice', 'A bat and a ball cost 110 kroner together. The bat costs 100 kroner more than the ball. How much does the ball cost?', array['5 kroner', '10 kroner', '15 kroner', '1 krone'], '5 kroner', 0, 'riddle', '{8}', 'Et balltre og en ball koster 110 kroner til sammen. Balltreet koster 100 kroner mer enn ballen. Hva koster ballen?', array['5 kroner', '10 kroner', '15 kroner', '1 krone'], '5 kroner'),
  ('choice', 'Water lilies cover twice as much of a lake every day. On day 48 the whole lake is covered. On which day was half of it covered?', array['Day 47', 'Day 24', 'Day 46', 'Day 36'], 'Day 47', 0, 'riddle', '{8}', 'Vannliljer dekker dobbelt så mye av et vann for hver dag. På dag 48 er hele vannet dekket. Hvilken dag var halvparten dekket?', array['Dag 47', 'Dag 24', 'Dag 46', 'Dag 36'], 'Dag 47'),
  ('choice', 'There is a prize in one of three boxes. Only one sign is true. A: “The prize is here.” B: “The prize is not here.” C: “The prize is not in box A.” Where is the prize?', array['Box B', 'Box A', 'Box C', 'We cannot know'], 'Box B', 0, 'riddle', '{8}', 'Det er en premie i en av tre bokser. Bare ett skilt er sant. A: «Premien er her.» B: «Premien er ikke her.» C: «Premien er ikke i boks A.» Hvor er premien?', array['Boks B', 'Boks A', 'Boks C', 'Vi kan ikke vite det'], 'Boks B'),
  ('choice', 'Ada says: “Bo is lying.” Bo says: “We are both telling the truth.” Who is telling the truth?', array['Only Ada', 'Only Bo', 'Both of them', 'Nobody'], 'Only Ada', 0, 'riddle', '{8}', 'Ada sier: «Bo lyver.» Bo sier: «Vi snakker sant begge to.» Hvem snakker sant?', array['Bare Ada', 'Bare Bo', 'Begge to', 'Ingen'], 'Bare Ada'),
  ('choice', 'All Zogs are green. Pip is not green. What do we know for sure?', array['Pip is not a Zog', 'Pip is a Zog', 'Pip is blue', 'Everything green is a Zog'], 'Pip is not a Zog', 0, 'riddle', '{8}', 'Alle zogger er grønne. Pip er ikke grønn. Hva vet vi helt sikkert?', array['Pip er ikke en zogg', 'Pip er en zogg', 'Pip er blå', 'Alt som er grønt, er zogger'], 'Pip er ikke en zogg'),
  ('choice', 'What number comes next? 2, 3, 5, 7, 11, …', array['13', '12', '14', '15'], '13', 0, 'riddle', '{8}', 'Hvilket tall kommer nå? 2, 3, 5, 7, 11, …', array['13', '12', '14', '15'], '13'),
  ('choice', 'What number comes next? 1, 2, 6, 24, …', array['120', '48', '96', '72'], '120', 0, 'riddle', '{8}', 'Hvilket tall kommer nå? 1, 2, 6, 24, …', array['120', '48', '96', '72'], '120'),
  ('choice', 'What number comes next? 3, 4, 6, 9, 13, …', array['18', '17', '19', '16'], '18', 0, 'riddle', '{8}', 'Hvilket tall kommer nå? 3, 4, 6, 9, 13, …', array['18', '17', '19', '16'], '18'),
  ('choice', 'A drawer has 10 black and 10 white socks. It is dark. How many socks must you take to be sure that two have the same colour?', array['3', '2', '11', '10'], '3', 0, 'riddle', '{8}', 'En skuff har 10 svarte og 10 hvite sokker. Det er mørkt. Hvor mange sokker må du ta for å være sikker på at to har samme farge?', array['3', '2', '11', '10'], '3'),
  ('choice', 'A father is 40 and his son is 10. In how many years is the father exactly twice as old as his son?', array['20', '10', '15', '30'], '20', 0, 'riddle', '{8}', 'En far er 40 år, og sønnen er 10. Om hvor mange år er faren nøyaktig dobbelt så gammel som sønnen?', array['20', '10', '15', '30'], '20'),
  ('choice', 'Five people run a race. Anna finishes before Bo. Carl finishes after Bo but before Dina. Eva is last. Who is third?', array['Carl', 'Bo', 'Dina', 'Anna'], 'Carl', 0, 'riddle', '{8}', 'Fem personer løper et løp. Anna kommer i mål før Bo. Carl kommer etter Bo, men før Dina. Eva er sist. Hvem er nummer tre?', array['Carl', 'Bo', 'Dina', 'Anna'], 'Carl'),
  ('choice', 'A lamp is off. You press the switch 37 times. What happens?', array['The lamp is on', 'The lamp is off', 'The lamp is half on', 'We cannot know'], 'The lamp is on', 0, 'riddle', '{8}', 'En lampe er av. Du trykker på bryteren 37 ganger. Hva skjer?', array['Lampa er på', 'Lampa er av', 'Lampa er halvt på', 'Vi kan ikke vite det'], 'Lampa er på'),
  -- Trick questions: the obvious answer is wrong
  ('choice', 'What do cows drink?', array['Water', 'Milk', 'Cola', 'Cocoa'], 'Water', 5, 'riddle', '{5,6}', 'Hva drikker kuer?', array['Vann', 'Melk', 'Brus', 'Kakao'], 'Vann'),
  ('choice', 'What colour was the king’s white horse?', array['White', 'Black', 'Brown', 'Grey'], 'White', 5, 'riddle', '{5,6}', 'Hvilken farge hadde den hvite hesten til kongen?', array['Hvit', 'Svart', 'Brun', 'Grå'], 'Hvit'),
  ('choice', 'A rooster lays an egg on top of a roof. Which way does the egg roll?', array['Roosters do not lay eggs', 'To the left', 'To the right', 'Both ways'], 'Roosters do not lay eggs', 5, 'riddle', '{5,6}', 'En hane legger et egg på toppen av et tak. Hvilken vei ruller egget?', array['Haner legger ikke egg', 'Til venstre', 'Til høyre', 'Begge veier'], 'Haner legger ikke egg'),
  ('choice', 'Ten fish swim in a tank. Three of them drown. How many fish are left?', array['10, fish cannot drown', '7', '3', '13'], '10, fish cannot drown', 5, 'riddle', '{5,6}', 'Ti fisker svømmer i et akvarium. Tre av dem drukner. Hvor mange fisker er igjen?', array['10, fisker kan ikke drukne', '7', '3', '13'], '10, fisker kan ikke drukne'),
  ('choice', 'What can you never eat for breakfast?', array['Dinner', 'An egg', 'A banana', 'Porridge'], 'Dinner', 5, 'riddle', '{5,6}', 'Hva kan du aldri spise til frokost?', array['Middag', 'Et egg', 'En banan', 'Grøt'], 'Middag'),
  ('choice', 'Which word is always spelled wrong?', array['Wrong', 'Right', 'School', 'Always'], 'Wrong', 5, 'riddle', '{5,6}', 'Hvilket ord staves alltid feil?', array['Feil', 'Riktig', 'Skole', 'Alltid'], 'Feil'),
  ('choice', 'What takes longer: one hour or 60 minutes?', array['They are the same', 'One hour', '60 minutes', 'It depends on the clock'], 'They are the same', 5, 'riddle', '{5,6}', 'Hva varer lengst: en time eller 60 minutter?', array['De er like lange', 'En time', '60 minutter', 'Det kommer an på klokka'], 'De er like lange'),
  ('choice', 'Which hand is best for stirring hot cocoa?', array['None, use a spoon', 'The right hand', 'The left hand', 'Both hands'], 'None, use a spoon', 5, 'riddle', '{5,6}', 'Hvilken hånd er best å røre i varm kakao med?', array['Ingen, bruk en skje', 'Høyre hånd', 'Venstre hånd', 'Begge hendene'], 'Ingen, bruk en skje'),
  ('choice', 'You are driving a bus. Five people get on and two get off. How old is the driver?', array['As old as you', '7 years', '52 years', '3 years'], 'As old as you', 5, 'riddle', '{5,6}', 'Du kjører en buss. Fem personer går på, og to går av. Hvor gammel er sjåføren?', array['Like gammel som deg', '7 år', '52 år', '3 år'], 'Like gammel som deg'),
  ('choice', 'What do you put in a toaster?', array['Bread', 'Toast', 'Butter', 'Cheese'], 'Bread', 5, 'riddle', '{5,6}', 'Hva putter du i en brødrister?', array['Brød', 'Ristet brød', 'Smør', 'Ost'], 'Brød'),
  ('choice', 'An electric train drives north. The wind blows south. Which way does the smoke go?', array['There is no smoke', 'North', 'South', 'Straight up'], 'There is no smoke', 7, 'riddle', '{7,8}', 'Et elektrisk tog kjører mot nord. Vinden blåser mot sør. Hvilken vei går røyken?', array['Det er ingen røyk', 'Mot nord', 'Mot sør', 'Rett opp'], 'Det er ingen røyk'),
  ('choice', 'How much soil is there in a hole that is 2 metres deep and 1 metre wide?', array['None', '1 cubic metre', '2 cubic metres', '4 cubic metres'], 'None', 7, 'riddle', '{7,8}', 'Hvor mye jord er det i et hull som er 2 meter dypt og 1 meter bredt?', array['Ingenting', '1 kubikkmeter', '2 kubikkmeter', '4 kubikkmeter'], 'Ingenting'),
  ('choice', 'Which mountain was the highest in the world before people discovered Mount Everest?', array['Mount Everest', 'K2', 'Mont Blanc', 'Kilimanjaro'], 'Mount Everest', 7, 'riddle', '{7,8}', 'Hvilket fjell var høyest i verden før noen oppdaget Mount Everest?', array['Mount Everest', 'K2', 'Mont Blanc', 'Kilimanjaro'], 'Mount Everest'),
  ('choice', 'A flight takes 1 hour and 20 minutes. The flight back takes 80 minutes. Which flight is longer?', array['They take the same time', 'The first flight', 'The flight back', 'We cannot know'], 'They take the same time', 7, 'riddle', '{7,8}', 'En flytur tar 1 time og 20 minutter. Turen tilbake tar 80 minutter. Hvilken tur tar lengst tid?', array['De tar like lang tid', 'Turen dit', 'Turen tilbake', 'Vi kan ikke vite det'], 'De tar like lang tid'),
  ('choice', 'You get three pills. You take one every half hour. How long is it from the first to the last?', array['1 hour', '1 hour and a half', '2 hours', '3 hours'], '1 hour', 7, 'riddle', '{7,8}', 'Du får tre piller. Du tar én hver halvtime. Hvor lang tid går det fra den første til den siste?', array['1 time', '1 time og en halv', '2 timer', '3 timer'], '1 time'),
  ('choice', 'It takes 5 minutes to boil one egg. How long does it take to boil 4 eggs in the same pot?', array['5 minutes', '20 minutes', '10 minutes', '4 minutes'], '5 minutes', 7, 'riddle', '{7,8}', 'Det tar 5 minutter å koke ett egg. Hvor lang tid tar det å koke 4 egg i samme gryte?', array['5 minutter', '20 minutter', '10 minutter', '4 minutter'], '5 minutter'),
  ('choice', 'Why do polar bears never eat penguins in the wild?', array['They live far away from each other', 'Penguins are too fast', 'Penguins taste bad', 'Polar bears only eat plants'], 'They live far away from each other', 7, 'riddle', '{7,8}', 'Hvorfor spiser isbjørner aldri pingviner i naturen?', array['De bor langt fra hverandre', 'Pingviner er for raske', 'Pingviner smaker vondt', 'Isbjørner spiser bare planter'], 'De bor langt fra hverandre'),
  ('choice', 'What is right: “The yolk is white” or “The yolk are white”?', array['None, the yolk is yellow', 'The yolk is white', 'The yolk are white', 'Both are right'], 'None, the yolk is yellow', 7, 'riddle', '{7,8}', 'Hva er riktig: «Eggeplommen er hvit» eller «Eggeplomma er hvit»?', array['Ingen, den er gul', 'Eggeplommen er hvit', 'Eggeplomma er hvit', 'Begge er riktige'], 'Ingen, den er gul'),
  ('choice', 'What is 30 divided by a half, plus 10?', array['70', '25', '40', '15'], '70', 7, 'riddle', '{7,8}', 'Hva er 30 delt på en halv, pluss 10?', array['70', '25', '40', '15'], '70'),
  ('choice', 'We decide to call a dog’s tail a leg. How many legs does the dog really have?', array['4', '5', '1', '3'], '4', 7, 'riddle', '{7,8}', 'Vi bestemmer oss for å kalle halen til en hund for et bein. Hvor mange bein har hunden egentlig?', array['4', '5', '1', '3'], '4'),
  -- Maths. The answer is always a number that is zero or more, so a phone keypad can write it
  ('type', '7 × 8 = ?', '{}', '56', 5, 'math', '{5}', '7 × 8 = ?', null, '56'),
  ('type', '9 × 6 = ?', '{}', '54', 5, 'math', '{5}', '9 × 6 = ?', null, '54'),
  ('type', '56 ÷ 7 = ?', '{}', '8', 5, 'math', '{5}', '56 : 7 = ?', null, '8'),
  ('type', '12 × 4 = ?', '{}', '48', 5, 'math', '{5}', '12 × 4 = ?', null, '48'),
  ('type', '250 + 175 = ?', '{}', '425', 5, 'math', '{5}', '250 + 175 = ?', null, '425'),
  ('type', '300 − 125 = ?', '{}', '175', 5, 'math', '{5}', '300 − 125 = ?', null, '175'),
  ('type', '6 × 30 = ?', '{}', '180', 5, 'math', '{5}', '6 × 30 = ?', null, '180'),
  ('type', 'What is half of 90?', '{}', '45', 5, 'math', '{5}', 'Hva er halvparten av 90?', null, '45'),
  ('type', 'What is one third of 27?', '{}', '9', 5, 'math', '{5}', 'Hva er en tredel av 27?', null, '9'),
  ('type', 'What is one quarter of 40?', '{}', '10', 5, 'math', '{5}', 'Hva er en firedel av 40?', null, '10'),
  ('type', 'What is three quarters of 20?', '{}', '15', 5, 'math', '{5}', 'Hva er tre firedeler av 20?', null, '15'),
  ('type', 'A film starts at 17:45 and ends at 19:00. How many minutes does it last?', '{}', '75', 5, 'math', '{5}', 'En film starter klokka 17.45 og slutter klokka 19.00. Hvor mange minutter varer den?', null, '75'),
  ('type', 'How many minutes are there in two and a half hours?', '{}', '150', 5, 'math', '{5}', 'Hvor mange minutter er det i to og en halv time?', null, '150'),
  ('type', 'Emma has 4 bags with 6 apples in each bag. She eats 3 apples. How many are left?', '{}', '21', 5, 'math', '{5}', 'Emma har 4 poser med 6 epler i hver. Hun spiser 3 epler. Hvor mange er igjen?', null, '21'),
  ('type', 'Noah buys 3 ice creams for 25 kroner each. How many kroner does he pay?', '{}', '75', 5, 'math', '{5}', 'Noah kjøper 3 is til 25 kroner hver. Hvor mange kroner betaler han?', null, '75'),
  ('type', 'You pay for a book that costs 65 kroner with a 100 kroner note. How many kroner do you get back?', '{}', '35', 5, 'math', '{5}', 'Du betaler en bok til 65 kroner med en hundrelapp. Hvor mange kroner får du igjen?', null, '35'),
  ('type', '28 pupils make groups of 4. How many groups are there?', '{}', '7', 5, 'math', '{5}', '28 elever deler seg i grupper på 4. Hvor mange grupper blir det?', null, '7'),
  ('type', 'A square has sides of 6 cm. How many centimetres is it all the way around?', '{}', '24', 5, 'math', '{5}', 'Et kvadrat har sider på 6 cm. Hvor mange centimeter er det rundt hele?', null, '24'),
  ('type', 'How many centimetres are there in 3 metres?', '{}', '300', 5, 'math', '{5}', 'Hvor mange centimeter er det i 3 meter?', null, '300'),
  ('type', 'Round 347 to the nearest hundred.', '{}', '300', 5, 'math', '{5}', 'Rund av 347 til nærmeste hundrer.', null, '300'),
  ('type', '8 × □ = 48. Which number is missing?', '{}', '6', 5, 'math', '{5}', '8 × □ = 48. Hvilket tall mangler?', null, '6'),
  ('type', '□ + 35 = 80. Which number is missing?', '{}', '45', 5, 'math', '{5}', '□ + 35 = 80. Hvilket tall mangler?', null, '45'),
  ('type', 'A bus has 45 seats. 18 are empty. How many people are sitting on the bus?', '{}', '27', 5, 'math', '{5}', 'En buss har 45 seter. 18 er tomme. Hvor mange sitter på bussen?', null, '27'),
  ('type', 'A spider has 8 legs. How many legs do 5 spiders have?', '{}', '40', 5, 'math', '{5}', 'En edderkopp har 8 bein. Hvor mange bein har 5 edderkopper?', null, '40'),
  ('type', 'Four friends share 36 sweets equally. How many does each friend get?', '{}', '9', 5, 'math', '{5}', 'Fire venner deler 36 drops likt. Hvor mange får hver?', null, '9'),
  ('type', '0.5 + 0.7 = ?', '{}', '1.2', 0, 'math', '{6}', '0,5 + 0,7 = ?', null, '1,2'),
  ('type', '3.2 − 1.5 = ?', '{}', '1.7', 0, 'math', '{6}', '3,2 − 1,5 = ?', null, '1,7'),
  ('type', '4 × 2.5 = ?', '{}', '10', 0, 'math', '{6}', '4 × 2,5 = ?', null, '10'),
  ('type', '0.6 × 10 = ?', '{}', '6', 0, 'math', '{6}', '0,6 × 10 = ?', null, '6'),
  ('type', '45 ÷ 10 = ?', '{}', '4.5', 0, 'math', '{6}', '45 : 10 = ?', null, '4,5'),
  ('type', '15 × 12 = ?', '{}', '180', 0, 'math', '{6}', '15 × 12 = ?', null, '180'),
  ('type', '144 ÷ 12 = ?', '{}', '12', 0, 'math', '{6}', '144 : 12 = ?', null, '12'),
  ('type', 'What is 10 % of 250?', '{}', '25', 0, 'math', '{6}', 'Hva er 10 % av 250?', null, '25'),
  ('type', 'What is 25 % of 80?', '{}', '20', 0, 'math', '{6}', 'Hva er 25 % av 80?', null, '20'),
  ('type', 'What is 50 % of 130?', '{}', '65', 0, 'math', '{6}', 'Hva er 50 % av 130?', null, '65'),
  ('type', 'Write one quarter as a decimal number.', '{}', '0.25', 0, 'math', '{6}', 'Skriv en firedel som desimaltall.', null, '0,25'),
  ('type', 'Write three tenths as a decimal number.', '{}', '0.3', 0, 'math', '{6}', 'Skriv tre tideler som desimaltall.', null, '0,3'),
  ('type', 'What is two fifths of 30?', '{}', '12', 0, 'math', '{6}', 'Hva er to femdeler av 30?', null, '12'),
  ('type', 'A rectangle is 8 cm long and 5 cm wide. What is the area in square centimetres?', '{}', '40', 0, 'math', '{6}', 'Et rektangel er 8 cm langt og 5 cm bredt. Hva er arealet i kvadratcentimeter?', null, '40'),
  ('type', 'A rectangle is 9 cm long and 4 cm wide. How many centimetres is it all the way around?', '{}', '26', 0, 'math', '{6}', 'Et rektangel er 9 cm langt og 4 cm bredt. Hvor mange centimeter er det rundt hele?', null, '26'),
  ('type', 'How many grams are there in half a kilo?', '{}', '500', 0, 'math', '{6}', 'Hvor mange gram er det i en halv kilo?', null, '500'),
  ('type', 'How many decilitres are there in 2.5 litres?', '{}', '25', 0, 'math', '{6}', 'Hvor mange desiliter er det i 2,5 liter?', null, '25'),
  ('type', 'A jacket costs 400 kroner. You get 25 % off. How many kroner do you save?', '{}', '100', 0, 'math', '{6}', 'En jakke koster 400 kroner. Du får 25 % rabatt. Hvor mange kroner sparer du?', null, '100'),
  ('type', 'Three tickets cost 270 kroner. How many kroner does one ticket cost?', '{}', '90', 0, 'math', '{6}', 'Tre billetter koster 270 kroner. Hvor mange kroner koster én billett?', null, '90'),
  ('type', '5 + 3 × 4 = ?', '{}', '17', 0, 'math', '{6}', '5 + 3 × 4 = ?', null, '17'),
  ('type', '20 − 12 ÷ 4 = ?', '{}', '17', 0, 'math', '{6}', '20 − 12 : 4 = ?', null, '17'),
  ('type', 'What is the average of 4, 6 and 11?', '{}', '7', 0, 'math', '{6}', 'Hva er gjennomsnittet av 4, 6 og 11?', null, '7'),
  ('type', 'The bus leaves at 8:45 and arrives at 9:20. How many minutes does the trip take?', '{}', '35', 0, 'math', '{6}', 'Bussen går klokka 8.45 og er framme klokka 9.20. Hvor mange minutter tar turen?', null, '35'),
  ('type', 'Two angles of a triangle are 90° and 30°. How many degrees is the last angle?', '{}', '60', 0, 'math', '{6}', 'To vinkler i en trekant er 90° og 30°. Hvor mange grader er den siste vinkelen?', null, '60'),
  ('type', 'Lucas runs 1.5 km every day for 6 days. How many kilometres is that?', '{}', '9', 0, 'math', '{6}', 'Lucas løper 1,5 km hver dag i 6 dager. Hvor mange kilometer blir det?', null, '9'),
  ('type', '(4 + 6) × 7 = ?', '{}', '70', 7, 'math', '{7}', '(4 + 6) × 7 = ?', null, '70'),
  ('type', '30 − 4 × 5 = ?', '{}', '10', 7, 'math', '{7}', '30 − 4 × 5 = ?', null, '10'),
  ('type', '48 ÷ (2 + 6) = ?', '{}', '6', 7, 'math', '{7}', '48 : (2 + 6) = ?', null, '6'),
  ('type', '0.4 × 0.5 = ?', '{}', '0.2', 7, 'math', '{7}', '0,4 × 0,5 = ?', null, '0,2'),
  ('type', '6 ÷ 0.5 = ?', '{}', '12', 7, 'math', '{7}', '6 : 0,5 = ?', null, '12'),
  ('type', '2.4 ÷ 4 = ?', '{}', '0.6', 7, 'math', '{7}', '2,4 : 4 = ?', null, '0,6'),
  ('type', '−3 + 10 = ?', '{}', '7', 7, 'math', '{7}', '−3 + 10 = ?', null, '7'),
  ('type', '4 − (−5) = ?', '{}', '9', 7, 'math', '{7}', '4 − (−5) = ?', null, '9'),
  ('type', 'What is 15 % of 200?', '{}', '30', 7, 'math', '{7}', 'Hva er 15 % av 200?', null, '30'),
  ('type', 'What is 30 % of 90?', '{}', '27', 7, 'math', '{7}', 'Hva er 30 % av 90?', null, '27'),
  ('type', 'What is 5 % of 600?', '{}', '30', 7, 'math', '{7}', 'Hva er 5 % av 600?', null, '30'),
  ('type', '12 of 48 pupils walk to school. How many per cent is that?', '{}', '25', 7, 'math', '{7}', '12 av 48 elever går til skolen. Hvor mange prosent er det?', null, '25'),
  ('type', 'Shoes cost 800 kroner. You get 20 % off. How many kroner do you pay?', '{}', '640', 7, 'math', '{7}', 'Et par sko koster 800 kroner. Du får 20 % rabatt. Hvor mange kroner betaler du?', null, '640'),
  ('type', 'Write three fifths as a decimal number.', '{}', '0.6', 7, 'math', '{7}', 'Skriv tre femdeler som desimaltall.', null, '0,6'),
  ('type', 'What is one half plus one quarter, as a decimal number?', '{}', '0.75', 7, 'math', '{7}', 'Hva er en halv pluss en firedel som desimaltall?', null, '0,75'),
  ('type', 'What is three eighths of 40?', '{}', '15', 7, 'math', '{7}', 'Hva er tre åttedeler av 40?', null, '15'),
  ('type', 'What is the average of 12, 15 and 21?', '{}', '16', 7, 'math', '{7}', 'Hva er gjennomsnittet av 12, 15 og 21?', null, '16'),
  ('type', 'What is the median of 3, 9, 4, 8 and 7?', '{}', '7', 7, 'math', '{7}', 'Hva er medianen av 3, 9, 4, 8 og 7?', null, '7'),
  ('type', 'A triangle has a base of 10 cm and a height of 6 cm. What is the area in square centimetres?', '{}', '30', 7, 'math', '{7}', 'En trekant har grunnlinje 10 cm og høyde 6 cm. Hva er arealet i kvadratcentimeter?', null, '30'),
  ('type', 'A box is 5 cm long, 4 cm wide and 3 cm high. What is the volume in cubic centimetres?', '{}', '60', 7, 'math', '{7}', 'En eske er 5 cm lang, 4 cm bred og 3 cm høy. Hva er volumet i kubikkcentimeter?', null, '60'),
  ('type', 'A car drives 80 km in one hour. How many kilometres does it drive in two and a half hours at the same speed?', '{}', '200', 7, 'math', '{7}', 'En bil kjører 80 km på én time. Hvor mange kilometer kjører den på to og en halv time i samme fart?', null, '200'),
  ('type', '4 buns cost 60 kroner. How many kroner do 7 buns cost?', '{}', '105', 7, 'math', '{7}', '4 boller koster 60 kroner. Hvor mange kroner koster 7 boller?', null, '105'),
  ('type', 'x + 17 = 42. What is x?', '{}', '25', 7, 'math', '{7}', 'x + 17 = 42. Hva er x?', null, '25'),
  ('type', '6 × x = 72. What is x?', '{}', '12', 7, 'math', '{7}', '6 × x = 72. Hva er x?', null, '12'),
  ('type', 'It is −4 degrees in the morning. In the afternoon it is 6 degrees. How many degrees warmer is it?', '{}', '10', 7, 'math', '{7}', 'Det er −4 grader om morgenen. På ettermiddagen er det 6 grader. Hvor mange grader varmere er det blitt?', null, '10'),
  ('type', '2x + 5 = 17. What is x?', '{}', '6', 0, 'math', '{8}', '2x + 5 = 17. Hva er x?', null, '6'),
  ('type', '3x − 4 = 20. What is x?', '{}', '8', 0, 'math', '{8}', '3x − 4 = 20. Hva er x?', null, '8'),
  ('type', '5x = 2x + 18. What is x?', '{}', '6', 0, 'math', '{8}', '5x = 2x + 18. Hva er x?', null, '6'),
  ('type', 'Half of x is 14. What is x?', '{}', '28', 0, 'math', '{8}', 'Halvparten av x er 14. Hva er x?', null, '28'),
  ('type', '4(x + 1) = 28. What is x?', '{}', '6', 0, 'math', '{8}', '4(x + 1) = 28. Hva er x?', null, '6'),
  ('type', 'x = 3. What is 4x + 7?', '{}', '19', 0, 'math', '{8}', 'x = 3. Hva er 4x + 7?', null, '19'),
  ('type', 'a = 5 and b = 2. What is a² − b²?', '{}', '21', 0, 'math', '{8}', 'a = 5 og b = 2. Hva er a² − b²?', null, '21'),
  ('type', '2³ + 3² = ?', '{}', '17', 0, 'math', '{8}', '2³ + 3² = ?', null, '17'),
  ('type', '2⁵ = ?', '{}', '32', 0, 'math', '{8}', '2⁵ = ?', null, '32'),
  ('type', 'What is the square root of 144?', '{}', '12', 0, 'math', '{8}', 'Hva er kvadratroten av 144?', null, '12'),
  ('type', '(−6) × (−7) = ?', '{}', '42', 0, 'math', '{8}', '(−6) × (−7) = ?', null, '42'),
  ('type', '−8 + 3 × 5 = ?', '{}', '7', 0, 'math', '{8}', '−8 + 3 × 5 = ?', null, '7'),
  ('type', '0.25 × 80 = ?', '{}', '20', 0, 'math', '{8}', '0,25 × 80 = ?', null, '20'),
  ('type', 'What is 12 % of 50?', '{}', '6', 0, 'math', '{8}', 'Hva er 12 % av 50?', null, '6'),
  ('type', '20 % of a number is 15. What is the number?', '{}', '75', 0, 'math', '{8}', '20 % av et tall er 15. Hva er tallet?', null, '75'),
  ('type', 'A game costs 500 kroner. The price goes up by 10 %, and then down by 10 %. How many kroner does it cost now?', '{}', '495', 0, 'math', '{8}', 'Et spill koster 500 kroner. Prisen går opp 10 %, og så ned 10 %. Hvor mange kroner koster det nå?', null, '495'),
  ('type', 'A price goes from 200 to 250 kroner. How many per cent does it go up?', '{}', '25', 0, 'math', '{8}', 'En pris går fra 200 til 250 kroner. Hvor mange prosent går den opp?', null, '25'),
  ('type', 'Mix juice and water in the ratio 1:4. You want 10 decilitres in total. How many decilitres of juice do you need?', '{}', '2', 0, 'math', '{8}', 'Bland saft og vann i forholdet 1:4. Du vil ha 10 desiliter til sammen. Hvor mange desiliter saft trenger du?', null, '2'),
  ('type', 'Share 60 kroner in the ratio 2:3. How many kroner is the biggest part?', '{}', '36', 0, 'math', '{8}', 'Del 60 kroner i forholdet 2:3. Hvor mange kroner er den største delen?', null, '36'),
  ('type', 'On a map with scale 1:1000, a road is 7 cm long. How many metres is the road?', '{}', '70', 0, 'math', '{8}', 'På et kart i målestokk 1:1000 er en vei 7 cm lang. Hvor mange meter er veien?', null, '70'),
  ('type', 'A cyclist rides 45 km in 3 hours. What is the average speed in kilometres per hour?', '{}', '15', 0, 'math', '{8}', 'En syklist sykler 45 km på 3 timer. Hva er gjennomsnittsfarten i kilometer i timen?', null, '15'),
  ('type', 'A car drives at 60 km an hour. How many minutes does it take to drive 20 km?', '{}', '20', 0, 'math', '{8}', 'En bil kjører i 60 km i timen. Hvor mange minutter bruker den på 20 km?', null, '20'),
  ('type', 'The area of a square is 49 square centimetres. How many centimetres is one side?', '{}', '7', 0, 'math', '{8}', 'Arealet av et kvadrat er 49 kvadratcentimeter. Hvor mange centimeter er en side?', null, '7'),
  ('type', 'You roll a dice. How many per cent chance is there of an even number?', '{}', '50', 0, 'math', '{8}', 'Du kaster en terning. Hvor mange prosent sjanse er det for et partall?', null, '50'),
  ('type', 'The sum of three numbers in a row is 24. What is the biggest number?', '{}', '9', 0, 'math', '{8}', 'Summen av tre tall som følger etter hverandre, er 24. Hva er det største tallet?', null, '9')
on conflict (prompt, answer) do nothing;
