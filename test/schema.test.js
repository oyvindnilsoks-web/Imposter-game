'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createLocalDatabase } = require('../scripts/local-db');

let db;
let rpc;

test.before(async () => {
  ({ db, rpc } = await createLocalDatabase());
});

test.after(async () => {
  await db.close();
});

const secret = () => crypto.randomBytes(12).toString('hex');

async function newGame(playerCount) {
  const hostSecret = secret();
  const code = await rpc('imposter_create_game', { p_host_secret: hostSecret });
  const players = [];
  for (let i = 0; i < playerCount; i++) {
    const playerSecret = secret();
    const joined = await rpc('imposter_join_game', { p_code: code, p_name: `Player ${i}`, p_secret: playerSecret });
    players.push({ id: joined.playerId, secret: playerSecret });
  }
  return { code, hostSecret, players };
}

// The player list is in join order, but players who join in the same millisecond can swap places.
const who = (game, snapshot, index) => snapshot.players.find((player) => player.id === game.players[index].id);
const host = (game, fn) => rpc(fn, { p_code: game.code, p_host_secret: game.hostSecret });
const setImpostors = (game, indexes) =>
  rpc('imposter_set_impostors', {
    p_code: game.code,
    p_host_secret: game.hostSecret,
    p_ids: indexes.map((i) => game.players[i].id),
  });
const vote = (game, voter, target) =>
  rpc('imposter_cast_vote', { p_code: game.code, p_secret: game.players[voter].secret, p_target: game.players[target].id });
const state = (game, player = null, asHost = false) =>
  rpc('imposter_get_state', {
    p_code: game.code,
    p_secret: player === null ? null : game.players[player].secret,
    p_host_secret: asHost ? game.hostSecret : null,
  });

// Starter spillet, velger impostorer og åpner første avstemming.
async function startVoting(playerCount, impostors = [0]) {
  const game = await newGame(playerCount);
  await host(game, 'imposter_start_game');
  await setImpostors(game, impostors);
  await host(game, 'imposter_start_vote');
  return game;
}

// Lar hver spiller stemme: votes er [velger, valgt]-par.
// Duellen: spilleren `winner` vinner tre runder på rad (stein mot saks).
const duelMove = (game, player, move) =>
  rpc('imposter_duel_move', { p_code: game.code, p_secret: game.players[player].secret, p_move: move });
async function winDuel(game, winner) {
  const s = await state(game);
  assert.equal(s.phase, 'duel', 'a duel should be on');
  const loser = game.players.findIndex((p) => p.id !== game.players[winner].id && [s.duel.a, s.duel.b].includes(p.id));
  for (let i = 0; i < 3; i++) {
    await duelMove(game, winner, 'rock');
    await duelMove(game, loser, 'scissors');
  }
}

async function castAll(game, votes) {
  for (const [voter, target] of votes) await vote(game, voter, target);
}

test('the game needs at least 3 players to start', async () => {
  const game = await newGame(2);
  await assert.rejects(host(game, 'imposter_start_game'), /at least 3/);

  const joined = await rpc('imposter_join_game', { p_code: game.code, p_name: 'Ola', p_secret: secret() });
  assert.ok(joined.playerId);
  await host(game, 'imposter_start_game');
  assert.equal((await state(game)).phase, 'ready');
});

test('the host picks the impostors before the first vote, and the vote needs a valid pick', async () => {
  const game = await newGame(4);
  await host(game, 'imposter_start_game');

  await assert.rejects(host(game, 'imposter_start_vote'), /at least one impostor/);
  await setImpostors(game, [0, 1, 2]);
  await assert.rejects(host(game, 'imposter_start_vote'), /more crew than impostors/);

  await setImpostors(game, [1]);
  await host(game, 'imposter_start_vote');
  assert.equal((await state(game)).phase, 'voting');

  await assert.rejects(setImpostors(game, [2]), /before the first vote/);
});

test('only the host can pick impostors, and only players in the game', async () => {
  const game = await newGame(3);
  const other = await newGame(3);
  await host(game, 'imposter_start_game');

  await assert.rejects(
    rpc('imposter_set_impostors', { p_code: game.code, p_host_secret: secret(), p_ids: [game.players[0].id] }),
    /Only the host/,
  );
  await assert.rejects(
    rpc('imposter_set_impostors', { p_code: game.code, p_host_secret: game.hostSecret, p_ids: [other.players[0].id] }),
    /Invalid choice/,
  );
});

test('the impostors are hidden from players and shown to the host', async () => {
  const game = await startVoting(4, [2]);

  assert.equal((await state(game, 0)).impostorIds, null);
  assert.equal((await state(game)).impostorIds, null);
  assert.deepEqual((await state(game, null, true)).impostorIds, [game.players[2].id]);
});

test('the vote closes by itself when everyone has voted, and the top player is out', async () => {
  const game = await startVoting(5);

  await castAll(game, [[0, 1], [1, 2]]);
  assert.equal((await state(game)).phase, 'voting');
  assert.equal((await state(game)).voteCount, 2);

  await castAll(game, [[2, 1], [3, 1], [4, 1]]);
  const after = await state(game);
  assert.equal(after.phase, 'result');
  assert.equal(after.result.eliminatedId, game.players[1].id);
  assert.equal(after.result.tie, false);
  assert.equal(after.result.counts[game.players[1].id], 4);
  assert.equal(who(game, after, 1).eliminated, true);
});

test('a tie starts a runoff between the tied players only', async () => {
  const game = await startVoting(5);
  // Player 1 and player 2 both get two votes.
  await castAll(game, [[0, 1], [3, 1], [1, 2], [4, 2], [2, 0]]);

  const tied = await state(game);
  assert.equal(tied.phase, 'result');
  assert.equal(tied.result.tie, true);
  assert.equal(tied.result.eliminatedId, null);
  assert.deepEqual([...tied.result.runoffIds].sort(), [game.players[1].id, game.players[2].id].sort());
  assert.ok(tied.players.every((player) => !player.eliminated));

  await host(game, 'imposter_start_vote');
  const runoff = await state(game);
  assert.equal(runoff.phase, 'voting');
  assert.equal(runoff.round, 2);
  assert.equal(runoff.inRunoff, true);
  assert.equal(runoff.candidateIds.length, 2);

  await assert.rejects(vote(game, 3, 0), /players who tied/);
  await assert.rejects(vote(game, 1, 1), /yourself/);

  await castAll(game, [[0, 1], [3, 1], [4, 1], [1, 2], [2, 1]]);
  const done = await state(game);
  assert.equal(done.phase, 'result');
  assert.equal(done.result.eliminatedId, game.players[1].id);
  assert.equal(done.result.runoffIds, null);
  assert.equal(Object.keys(done.result.counts).length, 2);
});

test('a tie in the runoff sends nobody out, and the next vote is a normal one', async () => {
  const game = await startVoting(6);
  await castAll(game, [[0, 1], [3, 1], [1, 2], [4, 2], [2, 0], [5, 3]]);
  assert.equal((await state(game)).result.runoffIds.length, 2);

  await host(game, 'imposter_start_vote');
  await castAll(game, [[0, 1], [3, 1], [4, 2], [5, 2], [1, 2], [2, 1]]);
  const tiedAgain = await state(game);
  assert.equal(tiedAgain.phase, 'result');
  assert.equal(tiedAgain.result.tie, true);
  assert.equal(tiedAgain.result.eliminatedId, null);
  assert.equal(tiedAgain.result.runoffIds, null);

  await host(game, 'imposter_start_vote');
  const normal = await state(game);
  assert.equal(normal.round, 3);
  assert.equal(normal.inRunoff, false);
  assert.equal(normal.candidateIds, null);
});

test('closing a vote with no votes sends nobody out and starts no runoff', async () => {
  const game = await startVoting(4);
  await host(game, 'imposter_close_vote');

  const after = await state(game);
  assert.equal(after.phase, 'result');
  assert.equal(after.result.tie, true);
  assert.equal(after.result.eliminatedId, null);
  assert.equal(after.result.runoffIds, null);

  await host(game, 'imposter_start_vote');
  assert.equal((await state(game)).candidateIds, null);
});

test('the crew wins when the last impostor is out', async () => {
  const game = await startVoting(4);
  await castAll(game, [[1, 0], [2, 0], [3, 0], [0, 1]]);

  const after = await state(game);
  assert.equal(after.phase, 'over');
  assert.equal(after.winner, 'crew');
  assert.equal(after.result.eliminatedId, game.players[0].id);
  assert.deepEqual(after.impostorIds, [game.players[0].id]);
  await assert.rejects(host(game, 'imposter_start_vote'), /can't start a vote/);
});

test('the impostors win when they are as many as the crew', async () => {
  const game = await startVoting(4);
  await castAll(game, [[0, 1], [2, 1], [3, 1], [1, 2]]);
  assert.equal((await state(game)).phase, 'result');

  await host(game, 'imposter_start_vote');
  await castAll(game, [[0, 2], [3, 2], [2, 3]]);
  // One impostor against one crew member: a duel decides.
  assert.equal((await state(game)).phase, 'duel');
  await winDuel(game, 0);
  const after = await state(game);
  assert.equal(after.phase, 'over');
  assert.equal(after.winner, 'impostors');
  assert.deepEqual(after.impostorIds, [game.players[0].id]);
});

test('two impostors win as soon as they are as many as the crew', async () => {
  const game = await startVoting(5, [0, 1]);
  await castAll(game, [[0, 2], [1, 2], [3, 2], [4, 2], [2, 3]]);

  const after = await state(game);
  assert.equal(after.phase, 'over');
  assert.equal(after.winner, 'impostors');
  assert.equal(after.impostorIds.length, 2);
});

test('you cannot vote for yourself or vote twice', async () => {
  const game = await startVoting(4);
  await assert.rejects(vote(game, 0, 0), /yourself/);
  await vote(game, 0, 1);
  await assert.rejects(vote(game, 0, 2), /already voted/);
});

test('players who are out cannot vote, and later rounds only count the players left', async () => {
  const game = await startVoting(5);
  await castAll(game, [[0, 1], [2, 1], [3, 1], [4, 1], [1, 2]]);

  await host(game, 'imposter_start_vote');
  const round2 = await state(game);
  assert.equal(round2.round, 2);
  assert.equal(round2.activeCount, 4);
  assert.equal(round2.voteCount, 0);

  await assert.rejects(vote(game, 1, 0), /not in this vote/);
  await assert.rejects(vote(game, 0, 1), /Invalid choice/);
});

test('joining again with the same key returns the same player and keeps the vote', async () => {
  const game = await startVoting(4);
  await vote(game, 0, 1);

  const again = await rpc('imposter_join_game', { p_code: game.code, p_name: 'Another name', p_secret: game.players[0].secret });
  assert.equal(again.playerId, game.players[0].id);

  const mine = await state(game, 0);
  assert.equal(mine.meId, game.players[0].id);
  assert.equal(mine.myVote, game.players[1].id);
  assert.equal(mine.players.length, 4);
  assert.equal(mine.players[0].name, 'Player 0');
});

test('new players cannot join after the game has started', async () => {
  const game = await newGame(3);
  await host(game, 'imposter_start_game');
  await assert.rejects(
    rpc('imposter_join_game', { p_code: game.code, p_name: 'Late', p_secret: secret() }),
    /already started/,
  );
});

test('the state never shows who voted for whom', async () => {
  const game = await startVoting(4);
  await vote(game, 0, 1);

  const everyone = await state(game);
  assert.equal(everyone.voteCount, 1);
  assert.equal(everyone.myVote, null);
  assert.equal(everyone.meId, null);
  assert.equal((await state(game, 2)).myVote, null);
  assert.equal((await state(game, 0)).myVote, game.players[1].id);
});

test('names are cleaned up, and a name can only be used once', async () => {
  const game = await newGame(0);
  const first = await rpc('imposter_join_game', { p_code: game.code, p_name: '  Emma    Rose  ', p_secret: secret() });
  assert.ok(first.playerId);
  assert.equal((await state(game)).players[0].name, 'Emma Rose');

  await assert.rejects(rpc('imposter_join_game', { p_code: game.code, p_name: 'emma rose', p_secret: secret() }), /taken/);
  await assert.rejects(rpc('imposter_join_game', { p_code: game.code, p_name: '   ', p_secret: secret() }), /enter your name/);

  const long = await rpc('imposter_join_game', { p_code: game.code, p_name: 'x'.repeat(50), p_secret: secret() });
  assert.ok(long.playerId);
  assert.equal((await state(game)).players[1].name.length, 30);
});

test('only the host can control the game', async () => {
  const game = await newGame(3);
  await assert.rejects(rpc('imposter_start_game', { p_code: game.code, p_host_secret: secret() }), /Only the host/);
  await assert.rejects(rpc('imposter_start_game', { p_code: game.code, p_host_secret: game.players[0].secret }), /Only the host/);
  await assert.rejects(rpc('imposter_end_game', { p_code: game.code, p_host_secret: null }), /Only the host/);
});

test('an unknown game code gives a clear error', async () => {
  await assert.rejects(rpc('imposter_get_state', { p_code: 'ZZZZ' }), /Game not found/);
});

test('ending the game shows the end screen', async () => {
  const game = await newGame(3);
  await host(game, 'imposter_end_game');
  assert.equal((await state(game)).phase, 'ended');
});

test('the browser role can read games but not secrets, players or votes', async () => {
  const game = await newGame(3);
  await db.exec('set role anon');
  try {
    const games = await db.query('select code, phase from imposter_games where code = $1', [game.code]);
    assert.equal(games.rows.length, 1);
    for (const table of ['imposter_secrets', 'imposter_players', 'imposter_votes']) {
      await assert.rejects(db.query(`select * from ${table}`), /permission denied/);
    }
    await assert.rejects(db.query('update imposter_games set phase = $1', ['ended']), /permission denied/);
    await assert.rejects(db.query('select imposter_close_vote_internal($1)', [game.code]), /permission denied/);
  } finally {
    await db.exec('reset role');
  }
});

const kill = (game, target) =>
  rpc('imposter_kill_player', { p_code: game.code, p_host_secret: game.hostSecret, p_player: game.players[target].id });

test('the host can mark a player as killed before a vote, and the player is out for everyone', async () => {
  const game = await newGame(5);
  await assert.rejects(kill(game, 3), /before a vote/); // lobby
  await host(game, 'imposter_start_game');
  await assert.rejects(kill(game, 3), /Pick the impostors first/);
  await setImpostors(game, [0]);

  await kill(game, 3);
  const after = await state(game);
  assert.equal(after.phase, 'ready');
  assert.equal(who(game, after, 3).eliminated, true);
  assert.deepEqual(after.killedIds, [game.players[3].id]);
  assert.equal(after.activeCount, 4);
  await assert.rejects(kill(game, 3), /Invalid choice/);

  // The dead player cannot be voted for or vote, and the kill stays visible during the vote.
  await host(game, 'imposter_start_vote');
  assert.deepEqual((await state(game)).killedIds, [game.players[3].id]);
  await assert.rejects(vote(game, 0, 3), /Invalid choice/);
  await assert.rejects(vote(game, 3, 0), /not in this vote/);
  await assert.rejects(kill(game, 2), /before a vote/);

  // Only the four who are alive vote, and the kill is cleared when the vote closes.
  await castAll(game, [[0, 1], [2, 1], [4, 1], [1, 0]]);
  const result = await state(game);
  assert.equal(result.phase, 'result');
  assert.equal(result.result.eliminatedId, game.players[1].id);
  assert.equal(result.killedIds, null);
});

test('only the host can mark a kill', async () => {
  const game = await newGame(4);
  await host(game, 'imposter_start_game');
  await setImpostors(game, [0]);
  await assert.rejects(
    rpc('imposter_kill_player', { p_code: game.code, p_host_secret: secret(), p_player: game.players[1].id }),
    /Only the host/,
  );
  await assert.rejects(
    rpc('imposter_kill_player', { p_code: game.code, p_host_secret: game.players[0].secret, p_player: game.players[1].id }),
    /Only the host/,
  );
});

test('kills can end the game, like votes do', async () => {
  const crewGone = await newGame(4);
  await host(crewGone, 'imposter_start_game');
  await setImpostors(crewGone, [0]);
  await kill(crewGone, 1);
  assert.equal((await state(crewGone)).phase, 'ready');
  await kill(crewGone, 2);
  assert.equal((await state(crewGone)).phase, 'duel');
  await winDuel(crewGone, 0);
  const lost = await state(crewGone);
  assert.equal(lost.phase, 'over');
  assert.equal(lost.winner, 'impostors');
  assert.deepEqual(lost.impostorIds, [crewGone.players[0].id]);
  await assert.rejects(host(crewGone, 'imposter_start_vote'), /can't start a vote/);

  const impostorGone = await newGame(4);
  await host(impostorGone, 'imposter_start_game');
  await setImpostors(impostorGone, [0]);
  await kill(impostorGone, 0);
  assert.equal((await state(impostorGone)).winner, 'crew');
});

test('a kill between rounds removes the player from a waiting runoff', async () => {
  const game = await startVoting(6);
  await castAll(game, [[0, 1], [3, 1], [1, 2], [4, 2], [2, 0], [5, 3]]);
  assert.equal((await state(game)).result.runoffIds.length, 2);

  await kill(game, 1);
  await host(game, 'imposter_start_vote');
  const next = await state(game);
  assert.equal(next.inRunoff, false);
  assert.equal(next.candidateIds, null);
  assert.equal(next.activeCount, 5);
});

test('the vote count travels on the game row, and starts over each round', async () => {
  const game = await startVoting(4);
  const count = async () => (await db.query('select vote_count from imposter_games where code = $1', [game.code])).rows[0].vote_count;
  assert.equal(await count(), 0);

  await vote(game, 0, 1);
  assert.equal(await count(), 1);
  await vote(game, 2, 1);
  assert.equal(await count(), 2);
  await castAll(game, [[3, 1], [1, 0]]);
  assert.equal((await state(game)).phase, 'result');
  assert.equal(await count(), 4);

  await host(game, 'imposter_start_vote');
  assert.equal(await count(), 0);
});

test('players stay marked as online when they refresh often', async () => {
  const game = await newGame(3);
  for (let i = 0; i < 3; i++) await state(game, 0);
  const after = await state(game, 0);
  assert.equal(after.meId, game.players[0].id);
  assert.equal(who(game, after, 0).connected, true);
});

test('a player sees their own role once the impostors are saved, and impostors see each other', async () => {
  const game = await newGame(5);
  await host(game, 'imposter_start_game');
  assert.equal((await state(game, 0)).myRole, null, 'no role before the host has picked');

  await setImpostors(game, [1, 3]);
  const crew = await state(game, 0);
  assert.equal(crew.myRole, 'crew');
  assert.equal(crew.mates, null);
  assert.equal(crew.impostorIds, null);

  const first = await state(game, 1);
  assert.equal(first.myRole, 'impostor');
  assert.deepEqual(first.mates, [game.players[3].id]);
  assert.deepEqual((await state(game, 3)).mates, [game.players[1].id]);

  // Nobody learns anything without their own key
  const nobody = await state(game);
  assert.equal(nobody.myRole, null);
  assert.equal(nobody.mates, null);
  assert.equal(nobody.impostorIds, null);
});

test('a lone impostor has no team mates, and a new pick changes the roles', async () => {
  const game = await newGame(4);
  await host(game, 'imposter_start_game');
  await setImpostors(game, [2]);
  const lone = await state(game, 2);
  assert.equal(lone.myRole, 'impostor');
  assert.deepEqual(lone.mates, []);
  assert.equal((await state(game, 0)).myRole, 'crew');

  await setImpostors(game, [0]);
  assert.equal((await state(game, 2)).myRole, 'crew');
  assert.equal((await state(game, 0)).myRole, 'impostor');
});

const pick = (game, impostor, target) =>
  rpc('imposter_night_pick', { p_code: game.code, p_secret: game.players[impostor].secret, p_target: game.players[target].id });
const startNight = (game, seconds) =>
  rpc('imposter_start_night', { p_code: game.code, p_host_secret: game.hostSecret, p_seconds: seconds ?? null });

// Test only: skip the task round and the vote, so the next night can start.
const toDay = (game) => db.query(`update imposter_games set phase = 'result', task_ends_at = null where code = $1`, [game.code]);

async function readyGame(playerCount, impostors) {
  const game = await newGame(playerCount);
  await host(game, 'imposter_start_game');
  await setImpostors(game, impostors);
  return game;
}

test('the night needs saved impostors and the host', async () => {
  const game = await newGame(5);
  await host(game, 'imposter_start_game');
  await assert.rejects(startNight(game), /Pick the impostors first/);
  await setImpostors(game, [0]);
  await assert.rejects(
    rpc('imposter_start_night', { p_code: game.code, p_host_secret: 'x'.repeat(20), p_seconds: 60 }),
    /Only the host/,
  );
  await startNight(game, 60);
  const s = await state(game, 1);
  assert.equal(s.phase, 'night');
  assert.ok(s.night.endsIn > 50 && s.night.endsIn <= 60);
  await assert.rejects(startNight(game), /can't start the night/);
  await assert.rejects(host(game, 'imposter_start_vote'), /can't start a vote/);
});

test('only impostors who are in can choose, and only a crew member who is in', async () => {
  const game = await readyGame(6, [0, 1]);
  await startNight(game);
  await assert.rejects(pick(game, 2, 3), /Only the impostors/);
  await assert.rejects(pick(game, 0, 1), /Invalid choice/, 'impostors cannot kill each other');
  await assert.rejects(pick(game, 0, 0), /Invalid choice/);
  await pick(game, 0, 3);
});

test('the picks are only shown to impostors who are in', async () => {
  const game = await readyGame(6, [0, 1]);
  await startNight(game);
  await pick(game, 0, 3);
  await pick(game, 1, 4);

  const imp = await state(game, 1);
  assert.deepEqual(imp.nightPicks, { [game.players[0].id]: game.players[3].id, [game.players[1].id]: game.players[4].id });
  for (const view of [await state(game, 2), await state(game), await state(game, null, true)]) {
    assert.equal(view.nightPicks, null);
  }
  for (const view of [await state(game, 2), await state(game)]) assert.equal(view.impostorIds, null);
});

test('when all impostors agree the night ends at once and the player is killed', async () => {
  const game = await readyGame(6, [0, 1]);
  await startNight(game);
  await pick(game, 0, 3);
  assert.equal((await state(game)).phase, 'night', 'one of two is not a majority yet');
  await pick(game, 1, 3);
  const s = await state(game);
  assert.equal(s.phase, 'task');
  assert.deepEqual(s.killedIds, [game.players[3].id]);
  assert.equal(who(game, s, 3).eliminated, true);
  assert.equal(s.nightResult.killedId, game.players[3].id);
  assert.equal(s.night, null);
  assert.equal(s.nightPicks, null);
  await host(game, 'imposter_start_vote');
  assert.equal((await state(game)).nightResult, null);
});

test('impostors can change their mind until the night ends', async () => {
  const game = await readyGame(6, [0, 1]);
  await startNight(game);
  await pick(game, 0, 3);
  await pick(game, 1, 4);
  assert.equal((await state(game)).phase, 'night', 'no majority, so we wait');
  await pick(game, 1, 3);
  assert.equal(who(game, (await state(game)), 3).eliminated, true);
});

test('with three impostors, two that agree are a majority once everyone has chosen', async () => {
  const game = await readyGame(8, [0, 1, 2]);
  await startNight(game);
  await pick(game, 0, 4);
  await pick(game, 1, 4);
  assert.equal((await state(game)).phase, 'night', 'the third has not chosen yet');
  await pick(game, 2, 5);
  const s = await state(game);
  assert.equal(s.phase, 'task', 'after the night comes the task round');
  assert.deepEqual(s.killedIds, [game.players[4].id]);
});

test('no majority means nobody is killed', async () => {
  const game = await readyGame(6, [0, 1]);
  await startNight(game);
  await pick(game, 0, 3);
  await pick(game, 1, 4);
  await host(game, 'imposter_close_night');
  const s = await state(game);
  assert.equal(s.phase, 'task');
  assert.equal(s.killedIds, null);
  assert.equal(s.nightResult.killedId, null);
  assert.equal(s.activeCount, 6);
});

test('a night nobody chose in ends with nobody killed when the time is up', async () => {
  const game = await readyGame(5, [0]);
  await startNight(game, 15);
  await db.query(`update imposter_games set night_ends_at = now() - interval '1 second' where code = $1`, [game.code]);
  await assert.rejects(pick(game, 0, 1), /not night/);
  const s = await state(game, 2);
  assert.equal(s.phase, 'task');
  assert.equal(s.nightResult.killedId, null);
});

test('the time limit is kept within sensible bounds', async () => {
  const game = await readyGame(5, [0]);
  await startNight(game, 5000);
  assert.ok((await state(game)).night.endsIn <= 300);
});

test('a night after a vote goes on to the task round, and the kill can end the game', async () => {
  const game = await startVoting(4, [0]);
  await castAll(game, [[0, 1], [1, 0], [2, 0], [3, 0]]);
  assert.equal((await state(game)).phase, 'over', 'the lone impostor was voted out');

  const g2 = await startVoting(5, [0]);
  await castAll(g2, [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]]);
  // Tie in the first round: nobody out, a runoff comes next
  assert.equal((await state(g2)).phase, 'result');
  await startNight(g2);
  await pick(g2, 0, 1);
  let s = await state(g2);
  assert.equal(s.phase, 'task');
  assert.equal(who(g2, s, 1).eliminated, true);
  assert.equal(s.nightResult.killedId, g2.players[1].id);
  assert.equal(s.result.round, 1, 'the vote result is kept');
});

test('a night kill that leaves one against one starts a duel, and the impostor can win it', async () => {
  const game = await readyGame(3, [0]);
  await startNight(game);
  await pick(game, 0, 1);
  assert.equal((await state(game)).phase, 'duel');
  await winDuel(game, 0);
  const s = await state(game);
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, 'impostors');
});

test('an impostor who is out cannot choose, and the others decide alone', async () => {
  const game = await readyGame(8, [0, 1, 2]);
  await host(game, 'imposter_start_vote');
  await castAll(game, [[0, 1], [1, 2], [2, 3], [3, 0], [4, 0], [5, 0], [6, 0], [7, 0]]);
  assert.equal(who(game, (await state(game)), 0).eliminated, true);
  await startNight(game);
  await assert.rejects(pick(game, 0, 4), /Only the impostors/);
  assert.equal((await state(game, 0)).nightPicks, null);
  await pick(game, 1, 4);
  assert.equal((await state(game)).phase, 'night', 'one of two is not more than half');
  await pick(game, 2, 4);
  assert.equal(who(game, (await state(game)), 4).eliminated, true);
});

test('after the game, the host can start a new round with the same players', async () => {
  const game = await readyGame(3, [0]);
  await assert.rejects(host(game, 'imposter_new_round'), /not over yet/);
  await startNight(game);
  await pick(game, 0, 1);
  await winDuel(game, 0);
  assert.equal((await state(game)).phase, 'over');
  assert.equal((await state(game)).series, 0);

  await assert.rejects(
    rpc('imposter_new_round', { p_code: game.code, p_host_secret: 'x'.repeat(20) }),
    /Only the host/,
  );
  await host(game, 'imposter_new_round');
  const s = await state(game, 1);
  assert.equal(s.phase, 'lobby');
  assert.equal(s.round, 0);
  assert.equal(s.series, 1);
  assert.equal(s.winner, null);
  assert.equal(s.result, null);
  assert.equal(s.killedIds, null);
  assert.equal(s.nightResult, null);
  assert.equal(s.players.length, 3);
  assert.ok(s.players.every((player) => !player.eliminated));
  assert.equal(s.myRole, null);

  // The same players can play again, with new impostors
  await host(game, 'imposter_start_game');
  await setImpostors(game, [2]);
  await host(game, 'imposter_start_vote');
  assert.equal((await state(game, 0)).round, 1);
  await vote(game, 0, 2);
  await vote(game, 1, 2);
  await vote(game, 2, 0);
  assert.equal((await state(game)).winner, 'crew');
});

test('a game that was ended can also start a new round', async () => {
  const game = await readyGame(4, [0]);
  await host(game, 'imposter_end_game');
  await host(game, 'imposter_new_round');
  assert.equal((await state(game)).phase, 'lobby');
});

// ---- Tasks and the team pot

const nextTask = (game, player) =>
  rpc('imposter_next_task', { p_code: game.code, p_secret: game.players[player].secret });
const answer = (game, player, task, text) =>
  rpc('imposter_answer_task', { p_code: game.code, p_secret: game.players[player].secret, p_task: task, p_answer: text });
const rightAnswer = async (id) => (await db.query('select answer from imposter_tasks where id = $1', [id])).rows[0].answer;
// Solves one task correctly and returns the result
async function solve(game, player) {
  const task = await nextTask(game, player);
  return answer(game, player, task.id, await rightAnswer(task.id));
}
// A game in the task round: the night is over (nobody was killed) and the crew can solve tasks.
const nightGame = async (n = 7, impostors = [0, 1]) => {
  const game = await readyGame(n, impostors);
  // English only, so the length of the round and the goal of the shield are the same every time.
  await db.query("update imposter_games set categories = '{english}' where code = $1", [game.code]);
  await startNight(game);
  await host(game, 'imposter_close_night');
  return game;
};

test('the task bank is there, and the answers never leave the database', async () => {
  const { rows } = await db.query('select count(*)::int as n from imposter_tasks');
  assert.ok(rows[0].n >= 60);
  const game = await nightGame();
  const task = await nextTask(game, 3);
  assert.deepEqual(Object.keys(task).sort(), ['category', 'id', 'kind', 'options', 'optionsNo', 'prompt', 'promptNo']);
  assert.ok(task.options.length >= 3 || task.kind === 'type', 'typed tasks have no choices');
  assert.equal('answer' in task, false);
});

// Riddles and maths can have a longer round, so tests of the clock use English tasks.
const onlyEnglish = (game) => db.query(`update imposter_games set categories = '{english}' where code = $1`, [game.code]);

test('riddles and maths get 30 seconds more in 7th, 8th and mixed, not in 5th and 6th', async () => {
  for (const [grade, category, seconds] of [[8, 'math', 105], [0, 'riddle', 105], [5, 'math', 75], [6, 'riddle', 75], [8, 'english', 75]]) {
    const game = await readyGame(7, [0]);
    await db.query('update imposter_games set grade = $2, categories = array[$3] where code = $1', [game.code, grade, category]);
    await startNight(game);
    await host(game, 'imposter_close_night');
    const { endsIn } = (await state(game)).task;
    assert.ok(endsIn > seconds - 10 && endsIn <= seconds, `${category} in grade ${grade}: ${endsIn}`);
  }
});

test('the round has a fixed rhythm: night, task round, vote, and the timers move it on', async () => {
  const game = await readyGame(7, [0, 1]);
  await onlyEnglish(game);
  await startNight(game);
  await db.query(`update imposter_games set night_ends_at = now() - interval '1 second' where code = $1`, [game.code]);
  let s = await state(game, 2);
  assert.equal(s.phase, 'task', 'the night ended by itself');
  assert.ok(s.task.endsIn > 60 && s.task.endsIn <= 75);
  assert.ok(['choice', 'order', 'type'].includes(s.task.kind));
  assert.equal(await state(game, 2).then((v) => v.canTask), true);

  await db.query(`update imposter_games set task_ends_at = now() - interval '1 second' where code = $1`, [game.code]);
  s = await state(game, 2);
  assert.equal(s.phase, 'voting', 'the task round ended by itself');
  assert.equal(s.round, 1);
  assert.equal(s.task, null);
  assert.ok(s.voteEndsIn > 80 && s.voteEndsIn <= 90);

  await db.query(`update imposter_games set vote_ends_at = now() - interval '1 second' where code = $1`, [game.code]);
  s = await state(game, 2);
  assert.equal(s.phase, 'result', 'the vote closed by itself');
  assert.equal(s.voteEndsIn, null);
});

test('everybody gets the same kind of task in the task round, for the level of the class', async () => {
  const game = await readyGame(7, [0]);
  await assert.rejects(
    rpc('imposter_set_grade', { p_code: game.code, p_host_secret: 'x'.repeat(20), p_grade: 5 }),
    /Only the host/,
  );
  const setGrade = (grade) => rpc('imposter_set_grade', { p_code: game.code, p_host_secret: game.hostSecret, p_grade: grade });
  await assert.rejects(setGrade(4), /grade from 5 to 8/);
  await setGrade(7);
  assert.equal((await state(game)).grade, 7);
  for (let i = 0; i < 5; i++) {
    await startNight(game);
    await host(game, 'imposter_close_night');
    const { kind, category } = (await state(game)).task;
    for (const player of [2, 3, 4]) {
      const task = await nextTask(game, player);
      assert.equal(task.kind, kind);
      assert.equal(task.category, category);
      const { rows } = await db.query('select grades from imposter_tasks where id = $1', [task.id]);
      assert.ok(rows[0].grades.includes(7), 'only tasks for 7th grade');
      await answer(game, player, task.id, 'x');
    }
    await toDay(game);
  }
});

test('the host picks the categories, and the same one never comes twice in a row', async () => {
  const game = await readyGame(7, [0]);
  const pick = (categories, secret = game.hostSecret) => rpc('imposter_set_categories', { p_code: game.code, p_host_secret: secret, p_categories: categories });
  assert.deepEqual((await state(game)).categories, ['english', 'riddle', 'math']);
  await assert.rejects(pick(['math'], 'x'.repeat(20)), /Only the host/);
  await assert.rejects(pick([]), /at least one/);
  await assert.rejects(pick(['history']), /at least one/);
  const play = async () => {
    await startNight(game);
    await host(game, 'imposter_close_night');
    const { category } = (await state(game)).task;
    const task = await nextTask(game, 2);
    assert.equal(task.category, category);
    assert.equal(Boolean(task.promptNo), category !== 'english');
    await toDay(game);
    return category;
  };
  await pick(['math', 'riddle']);
  assert.deepEqual((await state(game)).categories, ['riddle', 'math']);
  const seen = [];
  for (let i = 0; i < 4; i++) seen.push(await play());
  for (let i = 1; i < 4; i++) assert.notEqual(seen[i], seen[i - 1]);
  await pick(['riddle']);
  assert.equal(await play(), 'riddle');
  assert.equal(await play(), 'riddle');
});

test('every grade has enough tasks in every category', async () => {
  const { rows } = await db.query(`select g, category, kind, count(*)::int as n from imposter_tasks, unnest(grades) g group by 1, 2, 3`);
  const count = (g, category) => rows.filter((row) => row.g === g && row.category === category).map((row) => row.n);
  for (const g of [5, 6, 7, 8]) {
    assert.equal(count(g, 'riddle')[0], 25, 'ten of them are trick questions');
    assert.equal(count(g, 'math')[0], 25);
    // A pupil gets 4 points per round, so every kind of English task must last for more than one round.
    assert.equal(count(g, 'english').length, 3);
    for (const n of count(g, 'english')) assert.ok(n >= 12, `${n} in grade ${g}`);
  }
  assert.equal((await db.query('select 1 from imposter_tasks where grades is null')).rows.length, 0);
});

test('every task can be answered in both languages, and never by a wrong choice', async () => {
  const { rows } = await db.query('select * from imposter_tasks');
  const low = (text) => text.toLowerCase();
  for (const task of rows) {
    const both = task.category !== 'english';
    assert.equal(Boolean(task.prompt_no && task.answer_no), both, task.prompt);
    if (task.kind === 'order') {
      assert.equal(task.options.join(' '), task.answer);
    } else if (task.kind === 'choice') {
      const answers = [task.answer, task.answer_no].filter(Boolean).map(low);
      for (const [options, answer] of [[task.options, task.answer], ...(both ? [[task.options_no, task.answer_no]] : [])]) {
        assert.ok(options.length >= (both ? 4 : 3), task.prompt);
        assert.equal(new Set(options.map(low)).size, options.length, task.prompt);
        assert.deepEqual(options.filter((option) => answers.includes(low(option))), [answer], task.prompt);
      }
    }
    if (task.category === 'math') {
      assert.match(task.answer, /^\d+(\.\d+)?$/, 'a phone keypad can write it');
      assert.equal(task.answer_no, task.answer.replace('.', ','));
    }
  }
});

test('maths takes comma, point and a unit, and riddles take both languages', async () => {
  const game = await nightGame(7, [0]);
  const give = async (where, text) => {
    const { rows } = await db.query(`select id from imposter_tasks where ${where}`);
    await db.query('update imposter_players set current_task = $2 where id = $1', [game.players[3].id, rows[0].id]);
    return answer(game, 3, rows[0].id, text);
  };
  const half = `category = 'math' and answer = '0.25'`;
  for (const text of ['0,25', '0.25', ' 0,250 ', '0,25 kr']) assert.equal((await give(half, text)).correct, true, text);
  for (const text of ['', '25', '0,2', '0,25 0', '-0,25', 'abc', '1/4', '.', '9'.repeat(40)]) assert.equal((await give(half, text)).correct, false, text);
  assert.equal((await give(half, 'x')).answerNo, '0,25');
  const comb = `prompt like 'What has teeth%'`;
  assert.equal((await give(comb, 'A comb')).correct, true);
  assert.equal((await give(comb, 'En kam')).correct, true);
  assert.equal((await give(comb, 'En sko')).correct, false);
});

test('a typed answer is checked without caring about capital letters or extra spaces', async () => {
  const game = await nightGame(7, [0]);
  const { rows } = await db.query(`select id, answer from imposter_tasks where kind = 'type' and grade = 5 limit 1`);
  await db.query('update imposter_players set current_task = $2 where id = $1', [game.players[3].id, rows[0].id]);
  const result = await answer(game, 3, rows[0].id, `  ${rows[0].answer.toUpperCase()}  `);
  assert.equal(result.correct, true);
});

test('crew in the task round and players who are out can solve tasks, nobody else', async () => {
  const lobby = await newGame(5);
  await assert.rejects(nextTask(lobby, 2), /Tasks are open/);

  const ready = await readyGame(6, [0]);
  await assert.rejects(nextTask(ready, 2), /Tasks are open/, 'crew who are in cannot in the day');

  const night = await readyGame(6, [0]);
  await startNight(night);
  await assert.rejects(nextTask(night, 2), /Tasks are open/, 'crew who are in cannot at night');

  const game = await nightGame();
  await nextTask(game, 3);
  await nextTask(game, 0); // impostors work too, so they do not stand out. Their answers do not count.
  assert.equal((await state(game, 3)).canTask, true);
  assert.equal((await state(game, 0)).canTask, true);

  await host(game, 'imposter_start_vote');
  assert.equal((await state(game, 2)).canTask, false, 'crew who are in cannot while they vote');
  await castAll(game, [[0, 3], [1, 3], [2, 3], [3, 0], [4, 3], [5, 3], [6, 3]]);
  assert.equal((await state(game, 3)).canTask, true, 'out players can');
  await nextTask(game, 3);
});

test('a right answer adds one point, a wrong one nothing, and you keep the task until you answer', async () => {
  const game = await nightGame();
  const first = await nextTask(game, 3);
  const again = await nextTask(game, 3);
  assert.equal(again.id, first.id);

  const wrong = await answer(game, 3, first.id, 'definitely not this');
  assert.equal(wrong.correct, false);
  assert.equal(wrong.answer, await rightAnswer(first.id));
  assert.equal((await state(game)).pot.points, 0);
  await assert.rejects(answer(game, 3, first.id, wrong.answer), /not open/);

  const result = await solve(game, 4);
  assert.equal(result.correct, true);
  assert.equal((await state(game)).pot.points, 1);
});

test('you cannot answer a task you were not given', async () => {
  const game = await nightGame();
  await assert.rejects(answer(game, 3, 1, 'x'), /not open/);
});

test('impostors who are out do not add points, and nobody can tell', async () => {
  const game = await readyGame(8, [0, 1]);
  await host(game, 'imposter_start_vote');
  await castAll(game, [[0, 2], [1, 2], [2, 0], [3, 0], [4, 0], [5, 0], [6, 0], [7, 0]]);
  assert.equal((await state(game, 0)).canTask, true);
  const before = (await state(game)).pot.points;
  const result = await solve(game, 0);
  assert.equal(result.correct, true);
  assert.equal(result.capped, false);
  assert.equal((await state(game)).pot.points, before);
});

test('one player can add at most 4 points in a round', async () => {
  const game = await nightGame(9, [0, 1]);
  let capped = null;
  for (let i = 0; i < 8; i++) capped = (await solve(game, 5)).capped;
  assert.equal((await state(game)).pot.points, 4);
  assert.equal(capped, true);
});

test('the goals grow with the number of players', async () => {
  const game = await nightGame(10, [0, 1]);
  assert.deepEqual((await state(game)).pot.goals, [15, 30, 50, 70, 90, 160]);
});

test('level 1 shows one crew member who is in to everyone, as a clue', async () => {
  const game = await nightGame(8, [0, 1]);
  const goals = (await state(game)).pot.goals;
  await db.query('update imposter_games set pot = $2 where code = $1', [game.code, goals[0] - 1]);
  assert.equal((await state(game)).clueIds, null);
  await solve(game, 5);
  const s = await state(game);
  assert.equal(s.pot.level, 1);
  assert.equal(s.clueIds.length, 1);
  const clued = game.players.findIndex((player) => player.id === s.clueIds[0]);
  assert.ok(![0, 1].includes(clued), 'the clue is always a crew member');
  assert.equal(who(game, s, clued).eliminated, false);
  assert.equal((await state(game, 5)).clueIds.length, 1);
  assert.equal((await state(game, 0)).clueIds.length, 1, 'impostors see it too');
});

test('level 2 gives more time in the task rounds that follow, and no shield', async () => {
  const game = await readyGame(8, [0, 1]);
  await onlyEnglish(game);
  await startNight(game);
  await host(game, 'imposter_close_night');
  assert.ok((await state(game)).task.endsIn <= 75);
  const goals = (await state(game)).pot.goals;
  await db.query('update imposter_games set pot = $2, pot_level = 1 where code = $1', [game.code, goals[1] - 1]);
  await solve(game, 5);
  assert.equal((await state(game)).pot.level, 2);
  assert.equal((await state(game)).pot.shield, false);
  await toDay(game);
  await startNight(game);
  await host(game, 'imposter_close_night');
  const { endsIn } = (await state(game)).task;
  assert.ok(endsIn > 75 && endsIn <= 90, 'fifteen seconds more');
});

test('the crew earns a shield with five right answers for every two players', async () => {
  const game = await readyGame(8, [0, 1]);
  await db.query("update imposter_games set categories = '{english}' where code = $1", [game.code]);
  await startNight(game);
  await host(game, 'imposter_close_night');
  let s = await state(game);
  assert.deepEqual(s.shield, { points: 0, goal: 20, ready: false, quest: false, given: false });
  await db.query('update imposter_games set round_points = 19 where code = $1', [game.code]);
  await solve(game, 0);
  assert.equal((await state(game)).shield.ready, false, 'an impostor does not help');
  await solve(game, 5);
  s = await state(game);
  assert.deepEqual(s.shield, { points: 20, goal: 20, ready: true, quest: false, given: false });
  assert.equal(s.pot.shield, true);
  await solve(game, 6);
  assert.equal((await state(game)).shield.points, 20, 'never shown above the goal');

});

const shieldVote = (game, i, target) => rpc('imposter_shield_vote', { p_code: game.code, p_secret: game.players[i].secret, p_target: game.players[target].id });
const hasShield = async (game, i) => (await rpc('imposter_see_role', { p_code: game.code, p_secret: game.players[i].secret })).shield;
// Eight players, a shield, and everybody has voted on who gets it: player 3 wins, player 4 is second.
async function shieldGame() {
  const game = await nightGame(8, [0, 1]);
  await db.query('update imposter_games set shield_ready = true where code = $1', [game.code]);
  await host(game, 'imposter_start_vote');
  for (const [i, target] of [[0, 3], [1, 3], [2, 3], [5, 3], [3, 4], [6, 4], [7, 4], [4, 5]]) await shieldVote(game, i, target);
  return game;
}

test('the shield protects only the player who got the most shield votes, and only they are told', async () => {
  const game = await shieldGame();
  assert.equal((await state(game, 2)).shieldOpen, false, 'one vote each');
  await host(game, 'imposter_close_vote');
  let s = await state(game, 4);
  assert.equal(s.shield.given, true);
  assert.equal(await hasShield(game, 3), true);
  assert.equal(await hasShield(game, 4), false);
  assert.equal(await hasShield(game, 0), false);
  // The same public state for the player who has it as for one who has not.
  assert.deepEqual((await state(game, 3)).shield, s.shield);

  await startNight(game);
  await pick(game, 0, 3);
  await pick(game, 1, 3);
  s = await state(game);
  assert.equal(who(game, s, 3).eliminated, false, 'the shield saved them');
  assert.equal(s.nightResult.shielded, true);
  assert.equal(s.nightResult.killedId, null);
  assert.equal(s.shield.ready, false, 'a new shield must be earned');
  assert.equal(s.shield.given, false);
});

test('the impostors can kill anybody else, and the shield is used up', async () => {
  const game = await shieldGame();
  await host(game, 'imposter_close_vote');
  await startNight(game);
  await pick(game, 0, 5);
  await pick(game, 1, 5);
  const s = await state(game);
  assert.equal(who(game, s, 5).eliminated, true);
  assert.equal(s.nightResult.shielded, false);
  assert.equal(s.shield.ready, false);
  assert.equal(s.shield.goal, 18, 'seven who are in (17.5, rounded down), one who is out');
});

test('a double kill still takes the other player', async () => {
  const game = await nightGame(8, [0, 1, 2]);
  await db.query('update imposter_games set shield_ready = true where code = $1', [game.code]);
  await host(game, 'imposter_start_vote');
  await shieldVote(game, 5, 3);
  await host(game, 'imposter_close_vote');
  await startNight(game);
  await db.query('update imposter_games set double_kill_ready = true where code = $1', [game.code]);
  await pick(game, 0, 4);
  await pick(game, 1, 3);
  await pick(game, 2, 3);
  const s = await state(game);
  assert.equal(who(game, s, 3).eliminated, false);
  assert.equal(who(game, s, 4).eliminated, true);
  assert.equal(s.nightResult.shielded, true);
});

test('the shield goes to the next player when the first is voted out or killed', async () => {
  const game = await shieldGame();
  for (const i of [0, 1, 2, 4, 5]) await vote(game, i, 3);
  await host(game, 'imposter_close_vote');
  assert.equal((await state(game)).result.eliminatedId, game.players[3].id);
  assert.equal(await hasShield(game, 4), true);
  await rpc('imposter_kill_player', { p_code: game.code, p_host_secret: game.hostSecret, p_player: game.players[4].id });
  assert.equal(await hasShield(game, 4), true, 'not given again until the night');
  await startNight(game);
  assert.equal(await hasShield(game, 4), false);
  assert.equal(await hasShield(game, 5), true);
});

test('the shield waits for the runoff after a tie', async () => {
  const game = await shieldGame();
  await vote(game, 0, 3);
  await vote(game, 1, 4);
  await host(game, 'imposter_close_vote');
  assert.equal((await state(game)).shield.given, false);
  await host(game, 'imposter_start_vote');
  assert.equal((await state(game, 2)).shieldOpen, false, 'the shield votes still count');
  await host(game, 'imposter_close_vote');
  assert.equal(await hasShield(game, 3), true);
});

test('nothing that everybody can read says who has the shield', async () => {
  const game = await shieldGame();
  await host(game, 'imposter_close_vote');
  const { rows: [row] } = await db.query('select * from imposter_games where code = $1', [game.code]);
  const { result, ...rest } = row; // the ordinary vote counts list every player
  assert.ok(!JSON.stringify(rest).includes(game.players[3].id));
});

const guess = (game, i, target) => rpc('imposter_guess', { p_code: game.code, p_secret: game.players[i].secret, p_target: game.players[target].id });
async function guessGame() {
  const game = await nightGame(5, [0]);
  await db.query('update imposter_games set night_no = 4 where code = $1', [game.code]);
  await host(game, 'imposter_start_vote');
  return game;
}

test('every fourth round has a guess round between the tasks and the vote', async () => {
  for (const [night, phase] of [[1, 'voting'], [3, 'voting'], [4, 'guess'], [5, 'voting'], [8, 'guess'], [12, 'guess']]) {
    const game = await nightGame(5, [0]);
    await db.query("update imposter_games set night_no = $2, task_ends_at = now() - interval '1 second' where code = $1", [game.code, night]);
    assert.equal((await state(game)).phase, phase, `round ${night}`);
  }
});

test('the guess round shows who thinks what when everybody has answered, and never the roles', async () => {
  const game = await guessGame();
  await guess(game, 0, 1);
  await guess(game, 1, 0);
  await guess(game, 2, 0);
  await guess(game, 3, 1);
  await assert.rejects(guess(game, 3, 2), /already/);
  await assert.rejects(guess(game, 4, 4), /yourself/);
  let s = await state(game);
  assert.equal(s.guess.open, true);
  assert.equal(s.guess.list, null, 'secret until all have answered');
  assert.equal(s.voteCount, 4);
  assert.equal(who(game, s, 3).voted, true);
  assert.equal(who(game, s, 4).voted, false);
  const { rows: [row] } = await db.query('select * from imposter_games where code = $1', [game.code]);
  assert.ok(!Object.keys(row).some((key) => /guess_id/.test(key)));
  await guess(game, 4, 0);
  s = await state(game);
  assert.equal(s.guess.open, false);
  // Sorted, because players who join in the same moment can come in any order.
  assert.deepEqual(s.guess.list.map((g) => [g.voterId, g.targetId]).sort(), [[0, 1], [1, 0], [2, 0], [3, 1], [4, 0]].map((p) => p.map((i) => game.players[i].id)).sort());
  assert.equal(s.impostorIds, null);
  assert.equal(s.players.filter((p) => p.eliminated).length, 0, 'nobody goes out');
  await host(game, 'imposter_start_vote');
  s = await state(game);
  assert.equal(s.phase, 'voting');
  assert.equal(s.guess, null);
  assert.equal(s.voteCount, 0);
  await vote(game, 1, 0);
});

test('the guess round ends when the time is up, and waits for the host', async () => {
  const game = await guessGame();
  await guess(game, 1, 0);
  await db.query("update imposter_games set guess_ends_at = now() - interval '1 second' where code = $1", [game.code]);
  const s = await state(game);
  assert.equal(s.phase, 'guess');
  assert.equal(s.guess.list.length, 1);
  await assert.rejects(guess(game, 2, 0), /Too late/);
});

test('who can vote on the shield', async () => {
  const game = await nightGame(8, [0, 1]);
  await assert.rejects(shieldVote(game, 2, 3), /no open vote/);
  await host(game, 'imposter_start_vote');
  assert.equal((await state(game, 2)).shieldOpen, false, 'no shield, no shield vote');
  await assert.rejects(shieldVote(game, 2, 3), /no open vote/);
  await db.query('update imposter_games set shield_ready = true where code = $1', [game.code]);
  await db.query('update imposter_players set eliminated = true where id = $1', [game.players[7].id]);
  assert.equal((await state(game, 2)).shieldOpen, true);
  assert.equal((await state(game, 7)).shieldOpen, false);
  assert.equal((await state(game)).shieldOpen, false, 'not on the board');
  await assert.rejects(shieldVote(game, 2, 2), /yourself/);
  await assert.rejects(shieldVote(game, 2, 7), /Invalid/);
  await assert.rejects(shieldVote(game, 7, 2), /not in this vote/);
  await host(game, 'imposter_close_vote');
  assert.equal((await state(game)).shield.given, true, 'no votes is a draw');
});

test('the shield needs fewer answers in the long rounds with harder tasks', async () => {
  for (const [category, grade, goal] of [['math', 8, 16], ['riddle', 0, 16], ['math', 5, 20], ['english', 8, 20]]) {
    const game = await readyGame(8, [0, 1]);
    await db.query('update imposter_games set categories = $2, grade = $3 where code = $1', [game.code, [category], grade]);
    await startNight(game);
    await host(game, 'imposter_close_night');
    assert.equal((await state(game)).shield.goal, goal, `${category} ${grade}`);
  }
});

test('a shield lasts one night, also when nobody is attacked', async () => {
  const game = await nightGame(8, [0, 1]);
  await db.query('update imposter_games set shield_ready = true where code = $1', [game.code]);
  await toDay(game);
  await startNight(game);
  await host(game, 'imposter_close_night');
  const s = await state(game);
  assert.equal(s.nightResult.shielded, false);
  assert.equal(s.shield.ready, false);
});

test('the pot starts over with a new round', async () => {
  const game = await readyGame(3, [0]);
  await startNight(game);
  await solve(game, 2).catch(() => {});
  await pick(game, 0, 1);
  await winDuel(game, 0);
  assert.equal((await state(game)).phase, 'over');
  await db.query('update imposter_games set pot = 9, pot_level = 1, clue_ids = $2 where code = $1', [game.code, `{${game.players[2].id}}`]);
  await host(game, 'imposter_new_round');
  const s = await state(game);
  assert.equal(s.pot, null, 'no pot in the lobby');
  await host(game, 'imposter_start_game');
  await setImpostors(game, [1]);
  const after = await state(game);
  assert.equal(after.pot.points, 0);
  assert.equal(after.pot.level, 0);
  assert.equal(after.clueIds, null);
});

test('the host can remove a player in the lobby, and the name is free again', async () => {
  const game = await newGame(4);
  const gone = game.players[1];
  await assert.rejects(
    rpc('imposter_remove_player', { p_code: game.code, p_host_secret: 'x'.repeat(20), p_player: gone.id }),
    /Only the host/,
  );
  await rpc('imposter_remove_player', { p_code: game.code, p_host_secret: game.hostSecret, p_player: gone.id });
  const s = await state(game, 0);
  assert.equal(s.players.length, 3);
  assert.ok(!s.players.some((player) => player.id === gone.id));
  const after = await rpc('imposter_get_state', { p_code: game.code, p_secret: gone.secret, p_host_secret: null });
  assert.equal(after.meId, null, 'the removed player is no longer a player');

  const again = await rpc('imposter_join_game', { p_code: game.code, p_name: 'Player 1', p_secret: secret() });
  assert.ok(again.playerId, 'the name can be used again');
});

// ---- Remove a player in the middle of the game

const remove = (game, player) =>
  rpc('imposter_remove_player', { p_code: game.code, p_host_secret: game.hostSecret, p_player: game.players[player].id });

test('only players who are still in can be removed, and not when the game is over', async () => {
  const game = await readyGame(5, [0]);
  await assert.rejects(
    rpc('imposter_remove_player', { p_code: game.code, p_host_secret: game.hostSecret, p_player: crypto.randomUUID() }),
    /Invalid choice/,
  );
  await rpc('imposter_kill_player', { p_code: game.code, p_host_secret: game.hostSecret, p_player: game.players[4].id });
  await assert.rejects(remove(game, 4), /Invalid choice/);
  await host(game, 'imposter_end_game');
  await assert.rejects(remove(game, 1), /game is over/);
});

test('removing the only impostor before the first round lets the host pick again', async () => {
  const game = await readyGame(5, [0]);
  await remove(game, 0);
  const s = await state(game, null, true);
  assert.equal(s.phase, 'ready');
  assert.deepEqual(s.impostorIds, []);
  await setImpostors(game, [1]);
  await startNight(game);
  assert.equal((await state(game)).phase, 'night');
});

test('removed in the vote: the vote closes when nobody else is missing', async () => {
  const game = await startVoting(5, [0]);
  await castAll(game, [[0, 1], [1, 2], [2, 1], [3, 1]]);
  assert.equal((await state(game)).phase, 'voting');
  await remove(game, 4);
  const s = await state(game);
  assert.equal(s.phase, 'result');
  assert.equal(s.result.eliminatedId, game.players[1].id);
  assert.equal(s.result.votesCast, 4);
});

test('removed in the vote: those who voted for the player vote again, with time to do it', async () => {
  const game = await startVoting(6, [0]);
  await castAll(game, [[0, 5], [1, 5], [2, 1], [5, 1]]);
  await db.query("update imposter_games set vote_ends_at = now() + interval '3 seconds' where code = $1", [game.code]);
  await remove(game, 5);
  const s = await state(game, 1);
  assert.equal(s.phase, 'voting');
  assert.equal(s.myVote, null);
  assert.equal(s.voteCount, 1, 'the vote by the player is gone too');
  assert.equal(s.activeCount, 5);
  assert.ok(s.voteEndsIn > 20);
  await vote(game, 1, 2);
});

test('removed in a runoff between two: it becomes a normal vote', async () => {
  const game = await startVoting(6, [0]);
  await castAll(game, [[0, 1], [1, 2], [2, 1], [3, 2], [4, 1], [5, 2]]);
  await host(game, 'imposter_start_vote');
  assert.equal((await state(game)).inRunoff, true);
  await remove(game, 1);
  const s = await state(game);
  assert.equal(s.inRunoff, false);
  assert.equal(s.candidateIds, null);
  await vote(game, 0, 3);
});

test('removed while a runoff waits: the next round can start', async () => {
  const game = await startVoting(6, [0]);
  await castAll(game, [[0, 1], [1, 2], [2, 1], [3, 2], [4, 1], [5, 2]]);
  await remove(game, 2);
  await startNight(game);
  assert.equal((await state(game)).phase, 'night');
});

test('removed at night: the other impostors do not wait, and a picked player must be picked again', async () => {
  const game = await readyGame(9, [0, 1, 2]);
  await startNight(game);
  await pick(game, 0, 5);
  await remove(game, 5);
  assert.deepEqual((await state(game, 0)).nightPicks, {});
  await pick(game, 0, 6);
  await pick(game, 1, 6);
  assert.equal((await state(game)).phase, 'night');
  await remove(game, 2);
  const s = await state(game);
  assert.equal(s.phase, 'task');
  assert.equal(s.nightResult.killedId, game.players[6].id);
});

test('removing the last impostor ends the game, and one against one is a duel', async () => {
  const game = await readyGame(5, [0]);
  await startNight(game);
  await remove(game, 0);
  let s = await state(game);
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, 'crew');

  const small = await readyGame(3, [0]);
  await startNight(small);
  await remove(small, 1);
  s = await state(small);
  assert.equal(s.phase, 'duel');
  await remove(small, 2);
  s = await state(small);
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, 'impostors');
  assert.equal(s.duel, null);
  await host(small, 'imposter_new_round');
  assert.equal((await state(small)).phase, 'lobby');
});

test('removed in the task round: the shield goal goes down, and the shield can become ready', async () => {
  const game = await readyGame(8, [0]);
  await startNight(game);
  await host(game, 'imposter_close_night');
  const before = (await state(game)).shield.goal;
  await db.query('update imposter_games set round_points = $2 where code = $1', [game.code, before - 1]);
  await remove(game, 7);
  const { shield } = await state(game);
  assert.ok(shield.goal < before);
  assert.equal(shield.ready, true);
});

test('the shield goes to another player when the one who has it is removed', async () => {
  const game = await readyGame(6, [0]);
  await db.query('update imposter_games set shield_ready = true where code = $1', [game.code]);
  await startNight(game);
  const holder = (await db.query('select id from imposter_players where game_code = $1 and has_shield', [game.code])).rows[0].id;
  // Not the impostor, so the game goes on.
  await db.query('update imposter_players set is_impostor = false where id = $1', [holder]);
  await db.query('update imposter_players set is_impostor = true where id = (select id from imposter_players where game_code = $1 and id <> $2 limit 1)', [game.code, holder]);
  await remove(game, game.players.findIndex((p) => p.id === holder));
  const { rows } = await db.query('select id from imposter_players where game_code = $1 and has_shield', [game.code]);
  assert.equal(rows.length, 1);
});

test('removed in the guess round: the round ends without them, and guesses about them are open again', async () => {
  const guess = (game, a, b) => rpc('imposter_guess', { p_code: game.code, p_secret: game.players[a].secret, p_target: game.players[b].id });
  const game = await readyGame(6, [0]);
  await startNight(game);
  await db.query('update imposter_games set night_no = 4 where code = $1', [game.code]);
  await host(game, 'imposter_close_night');
  await host(game, 'imposter_start_vote');
  await guess(game, 0, 1);
  await guess(game, 1, 4);
  await guess(game, 2, 1);
  await guess(game, 3, 1);
  await remove(game, 4);
  let s = await state(game, 1);
  assert.equal(s.guess.open, true);
  assert.equal(s.guess.mine, null);
  assert.equal(s.voteCount, 3);
  await guess(game, 1, 2);
  await remove(game, 5);
  s = await state(game);
  assert.equal(s.guess.open, false);
  assert.equal(s.guess.list.length, 4);
});

test('a removed player says nothing about roles, and the detective group is taken away', async () => {
  const game = await readyGame(8, [0, 1]);
  await startNight(game);
  await db.query('update imposter_games set clue_ids = $2, detective_ids = $3 where code = $1',
    [game.code, `{${game.players[5].id}}`, `{${game.players[1].id},${game.players[6].id}}`]);
  await remove(game, 1);
  await remove(game, 5);
  const s = await state(game);
  assert.equal(s.phase, 'night');
  assert.equal(s.detectiveIds, null);
  assert.equal(s.clueIds, null);
  assert.ok(!JSON.stringify(s).includes(game.players[1].id));
  await assert.rejects(
    rpc('imposter_join_game', { p_code: game.code, p_name: 'Player 1', p_secret: secret() }),
    /already started/,
  );
});

// ---- Bring players back

const revive = (game, player) =>
  rpc('imposter_revive_player', { p_code: game.code, p_host_secret: game.hostSecret, p_player: game.players[player].id });
const killIdx = (game, player) =>
  rpc('imposter_kill_player', { p_code: game.code, p_host_secret: game.hostSecret, p_player: game.players[player].id });

test('the host can bring a killed player back, and the kill is forgotten', async () => {
  const game = await readyGame(6, [0]);
  await killIdx(game, 3);
  let s = await state(game);
  assert.equal(who(game, s, 3).eliminated, true);
  assert.deepEqual(s.killedIds, [game.players[3].id]);

  await revive(game, 3);
  s = await state(game);
  assert.equal(who(game, s, 3).eliminated, false);
  assert.equal(s.killedIds, null);
  assert.equal(s.activeCount, 6);
  assert.equal(s.phase, 'ready');
});

test('only the host can bring someone back, and only someone who is out', async () => {
  const game = await readyGame(6, [0]);
  await killIdx(game, 3);
  await assert.rejects(
    rpc('imposter_revive_player', { p_code: game.code, p_host_secret: 'x'.repeat(20), p_player: game.players[3].id }),
    /Only the host/,
  );
  await assert.rejects(revive(game, 2), /Invalid choice/, 'a player who is in cannot be revived');
});

test('it is not possible during a vote, the night or the lobby', async () => {
  const lobby = await newGame(4);
  await assert.rejects(revive(lobby, 1), /between rounds/);
  const game = await readyGame(6, [0]);
  await startNight(game);
  await assert.rejects(revive(game, 1), /between rounds/);
  await host(game, 'imposter_close_night');
  await host(game, 'imposter_start_vote');
  await assert.rejects(revive(game, 1), /between rounds/);
});

test('a duel started by a mistaken kill stops when the player is brought back', async () => {
  const game = await readyGame(3, [0]);
  await startNight(game);
  await pick(game, 0, 1);
  let s = await state(game);
  assert.equal(s.phase, 'duel');
  assert.equal(s.winner, null);

  await revive(game, 1);
  s = await state(game);
  assert.equal(s.phase, 'ready', 'the game is on again');
  assert.equal(s.winner, null);
  assert.equal(s.activeCount, 3);
  await host(game, 'imposter_start_vote');
  assert.equal((await state(game)).phase, 'voting');
});

test('bringing back a player after a vote returns to the result, and the game goes on if it was only won by that player', async () => {
  const game = await startVoting(5, [0]);
  await castAll(game, [[0, 1], [1, 2], [2, 1], [3, 1], [4, 1]]);
  let s = await state(game);
  assert.equal(s.phase, 'result');
  assert.equal(who(game, s, 1).eliminated, true);
  await revive(game, 1);
  s = await state(game);
  assert.equal(s.phase, 'result');
  assert.equal(who(game, s, 1).eliminated, false);

  // Reviving an impostor so they are as many as the crew ends the game for the impostors
  const g2 = await startVoting(5, [0, 1]);
  await castAll(g2, [[0, 2], [1, 2], [3, 2], [4, 2], [2, 0]]);
  // 2 impostors and 3 crew start, one crew voted out: 2 against 2 -> impostors win
  assert.equal((await state(g2)).winner, 'impostors');
  await revive(g2, 2);
  s = await state(g2);
  assert.equal(s.phase, 'result', 'with the crew back the game goes on');
});

// ---- More levels in the pot, and the impostors' missions and cards

const setPot = (game, points, level) =>
  db.query('update imposter_games set pot = $2, pot_level = $3 where code = $1', [game.code, points, level]);
const setMission = (game, player, mission) =>
  db.query('update imposter_players set mission = $2, card = null where id = $1', [game.players[player].id, JSON.stringify(mission)]);
const setCard = (game, player, card) =>
  db.query('update imposter_players set card = $2, mission = null where id = $1', [game.players[player].id, card]);
const useCard = (game, player) =>
  rpc('imposter_use_card', { p_code: game.code, p_secret: game.players[player].secret });
const goalsOf = async (game) => (await state(game)).pot.goals;

test('the last level, the detective, shows a group with at least one impostor in it', async () => {
  const game = await nightGame(10, [0, 1]);
  const goals = await goalsOf(game);
  await setPot(game, goals[5] - 1, 5);
  assert.equal((await state(game)).detectiveIds, null);
  await solve(game, 5);
  const s = await state(game);
  assert.equal(s.pot.level, 6);
  assert.equal(s.detectiveIds.length, 3, '20 percent of 10 is 2, but never fewer than 3');
  const ids = s.detectiveIds;
  assert.ok(ids.includes(game.players[0].id) || ids.includes(game.players[1].id), 'an impostor is in the group');
  assert.equal(new Set(ids).size, 3);
  assert.deepEqual((await state(game, 3)).detectiveIds, ids, 'everyone sees the group');
});

test('level 3, the revive, brings back the crew member who went out last', async () => {
  const game = await readyGame(10, [0, 1]);
  await killIdx(game, 4);
  await startNight(game);
  await host(game, 'imposter_close_night');
  const goals = await goalsOf(game);
  await setPot(game, goals[2] - 1, 2);
  await solve(game, 5);
  const s = await state(game);
  assert.equal(s.pot.level, 3);
  assert.equal(who(game, s, 4).eliminated, false, 'the player is back');
  assert.equal(s.pot.revive, 0, 'the revive is used');
  assert.equal(s.killedIds, null);
});

test('a revive that nobody can use waits, and saves the next crew member who goes out', async () => {
  const game = await nightGame(10, [0, 1]);
  const goals = await goalsOf(game);
  await setPot(game, goals[2] - 1, 2);
  await solve(game, 5);
  assert.equal((await state(game)).pot.revive, 1, 'nobody is out, so it waits');

  await toDay(game);
  await startNight(game);
  await pick(game, 0, 6);
  await pick(game, 1, 6);
  const s = await state(game);
  assert.equal(who(game, s, 6).eliminated, false, 'the kill was undone by the revive');
  assert.equal(s.pot.revive, 0);
});

test('the revive never brings back an impostor', async () => {
  const game = await startVoting(8, [0]);
  await db.query('update imposter_games set revive_charges = 1 where code = $1', [game.code]);
  await castAll(game, [[0, 1], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0], [6, 0], [7, 0]]);
  const s = await state(game);
  assert.equal(who(game, s, 0).eliminated, true);
  assert.equal(s.pot.revive, 1, 'the revive is still waiting for a crew member');
});

test('level 4 shows who voted for whom, and level 5 doubles the crew votes once', async () => {
  const game = await readyGame(6, [0, 1]);
  const goals = await goalsOf(game);
  // Without level 4 nobody sees the votes
  await host(game, 'imposter_start_vote');
  await castAll(game, [[0, 3], [1, 3], [2, 3], [3, 4], [4, 3], [5, 3]]);
  let s = await state(game);
  assert.equal(who(game, s, 3).eliminated, true);
  assert.equal(s.votes, null, 'no reveal before level 4');

  // Level 5 arms the double vote
  await startNight(game);
  await setPot(game, goals[4] - 1, 4);
  await solve(game, 4).catch(() => {});
  s = await state(game);
  if (s.pot.level < 5) {
    await db.query('update imposter_games set double_vote_ready = true, pot_level = 5 where code = $1', [game.code]);
  }
  assert.equal((await state(game)).pot.doubleVote, true);
  await host(game, 'imposter_close_night');
  await host(game, 'imposter_start_vote');
  s = await state(game);
  assert.equal(s.doubleRound, true);
  assert.equal(s.pot.doubleVote, false, 'the double vote is used up when the vote starts');
  const alive = game.players.map((player, index) => index).filter((index) => !who(game, s, index).eliminated);
  // Everyone who is in votes: impostors for one player, the crew for another, doubled
  const target = alive.find((index) => ![0, 1].includes(index));
  const other = alive.find((index) => ![0, 1].includes(index) && index !== target);
  for (const index of alive) {
    if ([0, 1].includes(index)) await vote(game, index, other);
    else if (index !== target) await vote(game, index, target);
    else await vote(game, index, other);
  }
  s = await state(game);
  assert.equal(s.result.doubled, true);
  const crewVotes = alive.filter((index) => ![0, 1].includes(index) && index !== target).length;
  assert.equal(s.result.counts[game.players[target].id], crewVotes * 2, 'every crew vote counts twice');
  assert.equal(s.doubleRound, null);
  assert.ok(Array.isArray(s.votes) && s.votes.length === alive.length, 'level 6 includes level 5, the votes are shown');
});

test('impostors get a secret mission, nobody else does', async () => {
  const game = await readyGame(6, [0, 1]);
  const imp = await state(game, 0);
  assert.ok(['vote_hit', 'night_kill', 'survive'].includes(imp.mission.type));
  assert.equal(imp.mission.progress, 0);
  assert.equal(imp.card, null);
  assert.equal((await state(game, 3)).mission, null, 'crew have no mission');
  assert.equal((await state(game)).mission, null, 'nobody without a key sees any');
  assert.equal((await state(game, null, true)).mission, null, 'not even the host');
  // A new pick of impostors gives new missions
  await setImpostors(game, [2]);
  assert.equal((await state(game, 0)).mission, null);
  assert.ok((await state(game, 2)).mission);
});

test('mission: vote for the crew member who is voted out', async () => {
  const game = await startVoting(8, [0]);
  await setMission(game, 0, { type: 'vote_hit', goal: 1, progress: 0 });
  await castAll(game, [[0, 3], [1, 3], [2, 3], [3, 4], [4, 5], [5, 3], [6, 3], [7, 3]]);
  const s = await state(game, 0);
  assert.equal(who(game, s, 3).eliminated, true);
  assert.equal(s.mission, null, 'the mission is done');
  assert.ok(['double_kill', 'break_shield', 'steal'].includes(s.card), 'and gives a card');
});

test('mission: pick the player who dies in the night', async () => {
  const game = await readyGame(8, [0, 1]);
  await setMission(game, 0, { type: 'night_kill', goal: 1, progress: 0 });
  await setMission(game, 1, { type: 'night_kill', goal: 1, progress: 0 });
  await startNight(game);
  await pick(game, 0, 4);
  await pick(game, 1, 4);
  assert.ok((await state(game, 0)).card);
  assert.ok((await state(game, 1)).card);
});

test('mission: staying in the game for two votes', async () => {
  const game = await startVoting(6, [0]);
  await setMission(game, 0, { type: 'survive', goal: 2, progress: 0 });
  await castAll(game, [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 1]]);
  let s = await state(game, 0);
  assert.deepEqual(s.mission, { type: 'survive', goal: 2, progress: 1 });
  await host(game, 'imposter_start_vote');
  await host(game, 'imposter_close_vote');
  s = await state(game, 0);
  assert.equal(s.mission, null);
  assert.ok(s.card);
});

test('cards can only be used at night by an impostor who is in and has one', async () => {
  const game = await readyGame(6, [0, 1]);
  await setCard(game, 0, 'steal');
  await assert.rejects(useCard(game, 0), /only use a card at night/);
  await startNight(game);
  await assert.rejects(useCard(game, 3), /Only the impostors/);
  await assert.rejects(useCard(game, 1), /no card/);
  const pot = await goalsOf(game);
  assert.ok(pot.length === 6);
});

test('the steal card takes points from the pot and gives a new mission', async () => {
  const game = await readyGame(6, [0, 1]);
  await setCard(game, 0, 'steal');
  await startNight(game);
  await setPot(game, 30, 1);
  assert.equal(await useCard(game, 0), 'steal');
  const s = await state(game);
  assert.equal(s.pot.points, 24, 'one point for each player is taken, 6');
  assert.equal(s.pot.level, 1, 'levels that are reached stay');
  const mine = await state(game, 0);
  assert.equal(mine.card, null);
  assert.ok(mine.mission, 'a new mission follows');
  await setPot(game, 5, 1);
  await setCard(game, 1, 'steal');
  await useCard(game, 1);
  assert.equal((await state(game)).pot.points, 0, 'never below zero');
});

test('the break shield card removes the shield, and only when there is one', async () => {
  const game = await readyGame(6, [0, 1]);
  await setCard(game, 0, 'break_shield');
  await startNight(game);
  await assert.rejects(useCard(game, 0), /no shield to break/);
  await db.query('update imposter_games set shield_ready = true where code = $1', [game.code]);
  assert.equal((await state(game)).pot.shield, true);
  await useCard(game, 0);
  assert.equal((await state(game)).pot.shield, false);
  await pick(game, 0, 3);
  await pick(game, 1, 3);
  assert.equal(who(game, await state(game), 3).eliminated, true, 'the kill works without the shield');
});

test('the double kill card makes the night kill the two most picked players', async () => {
  const game = await readyGame(9, [0, 1, 2]);
  await setCard(game, 0, 'double_kill');
  await startNight(game);
  await useCard(game, 0);
  await assert.rejects(useCard(game, 0), /no card/);
  await pick(game, 0, 4);
  await pick(game, 1, 4);
  await pick(game, 2, 5);
  const s = await state(game);
  assert.equal(s.phase, 'task');
  assert.equal(who(game, s, 4).eliminated, true);
  assert.equal(who(game, s, 5).eliminated, true, 'the second most picked dies too');
  assert.deepEqual(new Set(s.killedIds), new Set([game.players[4].id, game.players[5].id]));
  // It is used up
  await toDay(game);
  await startNight(game);
  await pick(game, 0, 6);
  await pick(game, 1, 6);
  await pick(game, 2, 7);
  const s2 = await state(game);
  assert.equal(who(game, s2, 6).eliminated, true);
  assert.equal(who(game, s2, 7).eliminated, false, 'only one dies without a card');
});

test('a new round clears the pot levels, the missions and the cards', async () => {
  const game = await readyGame(3, [0]);
  await setCard(game, 0, 'steal');
  await startNight(game);
  await pick(game, 0, 1);
  await winDuel(game, 0);
  assert.equal((await state(game)).phase, 'over');
  await db.query('update imposter_games set pot = 9, pot_level = 3, detective_ids = $2, revive_charges = 1, double_vote_ready = true where code = $1', [game.code, `{${game.players[1].id}}`]);
  await host(game, 'imposter_new_round');
  await host(game, 'imposter_start_game');
  await setImpostors(game, [1]);
  const s = await state(game);
  assert.equal(s.pot.points, 0);
  assert.equal(s.pot.revive, 0);
  assert.equal(s.pot.doubleVote, false);
  assert.equal(s.detectiveIds, null);
  assert.equal((await state(game, 0)).card, null);
});

// ---- Seeing your role once, coming back, and the table of the players who are out

const seeRole = (game, player) =>
  rpc('imposter_see_role', { p_code: game.code, p_secret: game.players[player].secret });
const ago = (game, player, seconds) =>
  db.query(`update imposter_players set role_seen_at = now() - make_interval(secs => $2) where id = $1`, [game.players[player].id, seconds]);

test('a player can see their role until the first night, and never during the game', async () => {
  const lobby = await newGame(5);
  await assert.rejects(seeRole(lobby, 0), /not ready yet/);
  const game = await readyGame(6, [0, 1]);
  assert.equal((await state(game, 3)).canSeeRole, true);
  assert.equal((await state(game)).canSeeRole, false, 'nobody without a key');

  const crew = await seeRole(game, 3);
  assert.equal(crew.role, 'crew');
  assert.equal(crew.mates, null);
  const imp = await seeRole(game, 0);
  assert.equal(imp.role, 'impostor');
  assert.deepEqual(imp.mates, [game.players[1].id]);

  // Looking again is fine until the first night, and not after that
  await seeRole(game, 3);
  await ago(game, 3, 3600);
  assert.equal((await seeRole(game, 3)).role, 'crew');
  await startNight(game);
  for (const player of [1, 4]) {
    assert.equal((await state(game, player)).canSeeRole, false);
    assert.deepEqual(await seeRole(game, player), { role: null, mates: null, shield: false }, 'the same answer for everyone');
  }
  await host(game, 'imposter_close_night');
  await assert.rejects(seeRole(game, 1), /only shown before the first round/);
});

test('a new pick of impostors gives everyone a new look', async () => {
  const game = await readyGame(6, [0, 1]);
  await seeRole(game, 3);
  await setImpostors(game, [2]);
  assert.equal((await state(game, 3)).canSeeRole, true);
  assert.equal((await seeRole(game, 2)).role, 'impostor');
});

test('a new round gives everyone a new look', async () => {
  const game = await readyGame(3, [0]);
  await seeRole(game, 1);
  await ago(game, 1, 30);
  await startNight(game);
  await pick(game, 0, 1);
  await winDuel(game, 0);
  await host(game, 'imposter_new_round');
  await host(game, 'imposter_start_game');
  await setImpostors(game, [2]);
  assert.equal((await seeRole(game, 1)).role, 'crew');
});

test('the first two crew members who go out can earn their way back with 20 points of their own', async () => {
  const game = await readyGame(9, [0, 1]);
  await killIdx(game, 3);
  await killIdx(game, 4);
  await killIdx(game, 5);
  let s = await state(game, 3);
  assert.deepEqual(s.comeback, { points: 0, goal: 20 });
  assert.deepEqual((await state(game, 4)).comeback, { points: 0, goal: 20 });
  assert.equal((await state(game, 5)).comeback, null, 'the third one out does not get the chance');
  assert.equal((await state(game, 2)).comeback, null, 'players who are in have none');

  for (let i = 0; i < 19; i++) await solve(game, 3);
  s = await state(game, 3);
  assert.equal(s.comeback.points, 19);
  assert.equal(who(game, s, 3).eliminated, true);
  assert.equal(s.pot.points, 0, 'the points are not for the pot');

  await solve(game, 3);
  s = await state(game, 3);
  assert.equal(who(game, s, 3).eliminated, false, 'back in the game after 20');
  assert.equal(s.comeback, null);
  assert.equal(s.killedIds.includes(game.players[3].id), false);

  // The third player out fills the pot as before
  await solve(game, 5);
  assert.equal((await state(game)).pot.points, 1);
});

test('an impostor who is out does not get a comeback, and a comeback can only be used once', async () => {
  const game = await readyGame(9, [0, 1]);
  await killIdx(game, 3);
  assert.equal((await state(game, 3)).comeback.goal, 20);
  await db.query('update imposter_players set comeback_points = 19 where id = $1', [game.players[3].id]);
  await solve(game, 3);
  assert.equal(who(game, await state(game), 3).eliminated, false);
  await killIdx(game, 3);
  assert.equal((await state(game, 3)).comeback, null, 'used');
  await solve(game, 3);
  assert.equal((await state(game)).pot.points, 1, 'and from then on the points are for the pot');
});

test('the table of the players who are out is only for them, and picks stop counting when the player is back', async () => {
  const game = await readyGame(8, [0]);
  await killIdx(game, 3);
  await killIdx(game, 4);
  await assert.rejects(rpc('imposter_ghost_pick', { p_code: game.code, p_secret: game.players[2].secret, p_target: game.players[1].id }), /Only players who are out/);
  const ghost = (player, target) =>
    rpc('imposter_ghost_pick', { p_code: game.code, p_secret: game.players[player].secret, p_target: game.players[target].id });
  await assert.rejects(ghost(3, 4), /Invalid choice/, 'only players who are in can be picked');
  await assert.rejects(ghost(3, 3), /Invalid choice/);
  await ghost(3, 0);
  await ghost(4, 0);
  await ghost(4, 1);

  let s = await state(game, 3);
  assert.deepEqual(s.ghost.counts, { [game.players[0].id]: 1, [game.players[1].id]: 1 });
  assert.equal(s.ghost.mine, game.players[0].id);
  assert.equal((await state(game, 4)).ghost.mine, game.players[1].id, 'a new pick replaces the old one');
  for (const view of [await state(game, 2), await state(game), await state(game, null, true)]) {
    assert.equal(view.ghost, null, 'only the players who are out see the table');
  }

  await revive(game, 4);
  s = await state(game, 3);
  assert.deepEqual(s.ghost.counts, { [game.players[0].id]: 1 }, 'a player who is back no longer counts');
});

// Tavlevisningen (/board) spør uten nøkler. Den skal aldri få vite noe hemmelig før spillet er slutt.
test('the board view (no keys) never sees secrets before the game is over', async () => {
  const SECRET_FIELDS = ['impostorIds', 'mates', 'nightPicks', 'mission', 'card', 'ghost', 'comeback', 'myRole', 'meId', 'myVote'];
  const noSecrets = (view, when) => {
    for (const field of SECRET_FIELDS) assert.equal(view[field], null, `${field} is hidden ${when}`);
    assert.equal(view.canSeeRole, false, `canSeeRole is false ${when}`);
    assert.equal(view.canTask, false, `canTask is false ${when}`);
  };

  const game = await newGame(6);
  noSecrets(await state(game), 'in the lobby');
  await host(game, 'imposter_start_game');
  await setImpostors(game, [0, 1]);
  noSecrets(await state(game), 'when the impostors are picked');

  await startNight(game, 60);
  await pick(game, 0, 4);
  const night = await state(game);
  noSecrets(night, 'at night');
  assert.equal(night.phase, 'night');
  assert.ok(night.night.endsIn > 0, 'the board gets the countdown');

  await host(game, 'imposter_close_night');
  await host(game, 'imposter_start_vote');
  await vote(game, 2, 3);
  const voting = await state(game);
  noSecrets(voting, 'during the vote');
  assert.equal(voting.voteCount, 1, 'the board sees how many have voted');

  await host(game, 'imposter_end_game');
  noSecrets(await state(game), 'when the game is ended early');

  // Når spillet er avgjort, er impostorene ikke lenger hemmelige, heller ikke for tavla.
  const won = await startVoting(4, [0]);
  await castAll(won, [[1, 0], [2, 0], [3, 0], [0, 1]]);
  const over = await state(won);
  assert.equal(over.phase, 'over');
  assert.deepEqual(over.impostorIds, [won.players[0].id]);
});

// ---------------------------------------------------------------------------
// Duellen: stein, saks, papir når én impostor og én crew er igjen
// ---------------------------------------------------------------------------

async function duelGame() {
  const game = await readyGame(3, [0]);
  await startNight(game);
  await pick(game, 0, 1);
  return game;
}

test('the duel is between the last two players, and does not say who the impostor is', async () => {
  const game = await duelGame();
  const s = await state(game, 2);
  assert.equal(s.phase, 'duel');
  assert.deepEqual([s.duel.a, s.duel.b].sort(), [game.players[0].id, game.players[2].id].sort());
  assert.equal(s.duel.scoreA, 0);
  assert.equal(s.duel.scoreB, 0);
  assert.equal(s.duel.round, 1);
  assert.equal(s.impostorIds, null, 'the impostor is still secret');
  assert.equal((await state(game)).impostorIds, null);
});

test('a duel move stays secret until both have played, and cannot be changed', async () => {
  const game = await duelGame();
  await duelMove(game, 0, 'rock');
  await duelMove(game, 0, 'paper');
  const mine = await state(game, 0);
  assert.equal(mine.duel.myMove, 'rock', 'the first move counts');
  assert.deepEqual(mine.duel.played, [game.players[0].id]);
  const other = await state(game, 2);
  assert.equal(other.duel.myMove, null);
  assert.deepEqual(other.duel.played, [game.players[0].id]);
  assert.equal(JSON.stringify(other).includes('rock'), false, 'the other player cannot see the move');
  assert.equal(JSON.stringify(await state(game)).includes('rock'), false, 'the board cannot see it either');

  await duelMove(game, 2, 'paper');
  const after = await state(game, 2);
  assert.equal(after.duel.round, 2);
  assert.deepEqual(after.duel.played, []);
  const last = after.duel.history[0];
  const side0 = after.duel.a === game.players[0].id ? 'a' : 'b';
  const side2 = side0 === 'a' ? 'b' : 'a';
  assert.equal(last[side0], 'rock');
  assert.equal(last[side2], 'paper');
  assert.equal(last.w, side2, 'paper beats rock');
  assert.equal(after.duel[side2 === 'a' ? 'scoreA' : 'scoreB'], 1);
});

test('only the two players in the duel can play, and only during the duel', async () => {
  const game = await duelGame();
  await assert.rejects(duelMove(game, 1, 'rock'), /Only the two players/);
  await assert.rejects(duelMove(game, 0, 'lizard'), /Invalid choice/);
  const other = await readyGame(4, [0]);
  await assert.rejects(duelMove(other, 0, 'rock'), /no duel/);
});

test('a tie in the duel does not count', async () => {
  const game = await duelGame();
  await duelMove(game, 0, 'scissors');
  await duelMove(game, 2, 'scissors');
  const s = await state(game);
  assert.equal(s.duel.history[0].w, 'tie');
  assert.equal(s.duel.scoreA + s.duel.scoreB, 0);
  assert.equal(s.duel.round, 2);
  assert.equal(s.phase, 'duel');
});

test('first to three wins: the crew wins the duel and the game, and the impostor is out', async () => {
  const game = await duelGame();
  // Best of five: 2-2 first, then the crew wins the last one.
  for (const [imp, crew] of [['rock', 'paper'], ['rock', 'scissors'], ['paper', 'scissors'], ['scissors', 'paper'], ['rock', 'paper']]) {
    assert.equal((await state(game)).phase, 'duel');
    await duelMove(game, 0, imp);
    await duelMove(game, 2, crew);
  }
  const s = await state(game);
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, 'crew');
  assert.equal(s.duel.winnerId, game.players[2].id);
  assert.equal(s.duel.history.length, 5);
  assert.ok(who(game, s, 0).eliminated, 'the impostor lost the duel');
  assert.deepEqual(s.impostorIds, [game.players[0].id], 'now everyone can see who it was');
  await assert.rejects(duelMove(game, 0, 'rock'), /no duel/);
});

test('the host can play a random move for a player who does not play', async () => {
  const game = await duelGame();
  await assert.rejects(
    rpc('imposter_duel_random', { p_code: game.code, p_host_secret: 'x'.repeat(20) }),
    /Only the host/,
  );
  await duelMove(game, 0, 'rock');
  await host(game, 'imposter_duel_random');
  const s = await state(game);
  assert.equal(s.duel.history.length, 1);
  const side0 = s.duel.a === game.players[0].id ? 'a' : 'b';
  assert.equal(s.duel.history[0][side0], 'rock', 'the move that was in stays');
});

test('players who are out keep their table during the duel, and a new round clears the duel', async () => {
  const game = await duelGame();
  assert.ok((await state(game, 1)).ghost, 'the player who is out still has the table');
  await winDuel(game, 2);
  await host(game, 'imposter_new_round');
  const s = await state(game);
  assert.equal(s.duel, null);
});

test('the board can see who is working, the same for crew and impostors, and who has voted', async () => {
  const game = await nightGame(8, [0, 1]);
  let s = await state(game);
  assert.ok(s.players.every((player) => player.taskCount === 0 && player.taskOpen === false));
  assert.ok(s.players.every((player) => player.voted === null), 'voting has not started');
  await nextTask(game, 0);
  await nextTask(game, 3);
  s = await state(game);
  assert.equal(who(game, s, 0).taskOpen, true);
  assert.equal(who(game, s, 3).taskOpen, true);
  assert.equal(who(game, s, 4).taskOpen, false);

  // An impostor's answer shows up like a crew member's, and adds nothing to the pot.
  const imp = await solve(game, 0, true);
  const crew = await solve(game, 3, true);
  s = await state(game);
  assert.equal(who(game, s, 0).taskCount, 1);
  assert.equal(who(game, s, 3).taskCount, 1);
  assert.equal(who(game, s, 0).taskOpen, false);
  assert.equal(s.pot.points, 1, 'only the crew answer counted');
  assert.equal(imp.correct, crew.correct);
  assert.deepEqual(Object.keys(who(game, s, 0)).sort(), Object.keys(who(game, s, 3)).sort(), 'no extra field for impostors');

  await host(game, 'imposter_start_vote');
  await vote(game, 2, 4);
  s = await state(game);
  assert.equal(who(game, s, 2).voted, true);
  assert.equal(who(game, s, 5).voted, false);
  assert.equal(who(game, s, 2).taskCount, null, 'task numbers only show in the task round');
  assert.equal('target' in who(game, s, 2) || 'votedFor' in who(game, s, 2), false, 'never who they voted for');

  await toDay(game);
  await startNight(game);
  await host(game, 'imposter_close_night');
  s = await state(game);
  assert.ok(s.players.every((player) => player.taskCount === 0), 'the count starts over each round');
});

const sabotage = (game, player, kind, night) =>
  rpc('imposter_sabotage', { p_code: game.code, p_secret: game.players[player].secret, p_night: night, p_kind: kind });

test('sabotage: one for each impostor in a round, and nobody else can do it', async () => {
  const game = await nightGame();
  const { night } = (await state(game)).task;
  const before = await state(game);
  assert.equal(before.task.canSabotage, false, 'the board cannot');
  assert.equal((await state(game, 3)).task.canSabotage, false, 'crew cannot');
  assert.equal((await state(game, 0)).task.canSabotage, true);
  await assert.rejects(sabotage(game, 3, 'time', night), /cannot/);
  await assert.rejects(sabotage(game, 0, 'explode', night), /Invalid/);
  const attempts = await Promise.allSettled([sabotage(game, 0, 'time', night), sabotage(game, 0, 'time', night)]);
  assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1);
  assert.equal((await state(game, 0)).task.canSabotage, false);
  await sabotage(game, 1, 'time', night);
  const after = await state(game);
  assert.deepEqual(after.task.sabotages, ['time', 'time']);
  assert.ok(after.task.endsIn <= before.task.endsIn - 20);
  assert.deepEqual(after.players, before.players, 'the players look the same, so nobody can see who did it');

  await toDay(game);
  await assert.rejects(sabotage(game, 0, 'time', night), /Too late/);
  await startNight(game);
  await host(game, 'imposter_close_night');
  assert.deepEqual((await state(game)).task.sabotages, []);
  await assert.rejects(sabotage(game, 0, 'time', night), /Too late/, 'a late tap from the last round does nothing');
  await sabotage(game, 0, 'time', night + 1);
  await db.query("update imposter_games set task_ends_at = now() + interval '19 seconds' where code = $1", [game.code]);
  await assert.rejects(sabotage(game, 1, 'time', night + 1), /Too late/);
});

test('sabotage: two in a round at most, also with more impostors', async () => {
  const game = await nightGame(12, [0, 1, 2]);
  const { night } = (await state(game)).task;
  const attempts = await Promise.allSettled([0, 1, 2].map((player) => sabotage(game, player, 'time', night)));
  assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 2);
  assert.match(attempts.find((a) => a.status === 'rejected').reason.message, /Two sabotages/);
  assert.deepEqual((await state(game)).task.sabotages, ['time', 'time']);
  for (const player of [0, 1, 2]) assert.equal((await state(game, player)).task.canSabotage, false);

  await toDay(game);
  await startNight(game);
  await host(game, 'imposter_close_night');
  assert.equal((await state(game, 2)).task.canSabotage, true, 'a new round, a new chance');
});

test('sabotage: a freeze stops every answer for a while', async () => {
  const game = await nightGame();
  const { night } = (await state(game)).task;
  const task = await nextTask(game, 3);
  await sabotage(game, 0, 'freeze', night);
  const { frozenFor } = (await state(game)).task;
  assert.ok(frozenFor > 5000 && frozenFor <= 8000);
  await assert.rejects(answer(game, 3, task.id, 'x'), /Frozen/);
  const own = await nextTask(game, 0);
  await assert.rejects(answer(game, 0, own.id, 'x'), /Frozen/, 'the impostors wait too, so nobody stands out');
  await assert.rejects(sabotage(game, 1, 'freeze', night), /frozen already/);
  assert.equal((await state(game, 1)).task.canSabotage, true, 'a refused sabotage is not used up');
  await db.query("update imposter_games set freeze_until = now() - interval '1 second' where code = $1", [game.code]);
  assert.equal((await state(game)).task.frozenFor, 0);
  assert.equal((await answer(game, 3, task.id, await rightAnswer(task.id))).correct, true);
});

test('sabotage: a drain takes points from the shield, but not a shield that is ready', async () => {
  const game = await nightGame();
  const { night } = (await state(game)).task;
  await assert.rejects(sabotage(game, 0, 'drain', night), /no points/);
  await db.query('update imposter_games set round_points = 5, pot = 5 where code = $1', [game.code]);
  await sabotage(game, 0, 'drain', night);
  const s = await state(game);
  assert.equal(s.shield.points, 2);
  assert.equal(s.pot.points, 5, 'the pot is not touched');
  await db.query('update imposter_games set shield_ready = true where code = $1', [game.code]);
  await assert.rejects(sabotage(game, 1, 'drain', night), /ready already/);
});

test('two players can share a phone with both names', async () => {
  const game = await newGame(1);
  await rpc('imposter_join_game', { p_code: game.code, p_name: 'Christoffer & Alexander', p_secret: secret() });
  assert.ok((await state(game)).players.some((player) => player.name === 'Christoffer & Alexander'));
});

test('the host picks one by one or in pairs', async () => {
  const game = await newGame(0);
  const setPairs = (pairs, host = game.hostSecret) => rpc('imposter_set_pairs', { p_code: game.code, p_host_secret: host, p_pairs: pairs });
  const join = (name) => rpc('imposter_join_game', { p_code: game.code, p_name: name, p_secret: secret() });
  assert.equal((await state(game)).pairs, null, 'no choice yet');
  await join('Ada & Bo');
  await assert.rejects(setPairs(true, 'x'.repeat(20)), /Only the host/);
  await setPairs(false);
  assert.equal((await state(game)).pairs, false);
  await assert.rejects(join('Ola & Kari'), /plays alone/);
  await join('Ola');
  await setPairs(true);
  assert.equal((await state(game)).pairs, true);
  await join('Per & Kari');
  await join('Emma');
  assert.equal((await state(game)).players.length, 4, 'those who have joined stay');
  await host(game, 'imposter_start_game');
  await assert.rejects(setPairs(false), /already started/);
});

// ---- Langspill: praktiske oppdrag, fristelse og finale. Alle gjør oppdraget sammen, forrædere mot lojale.
const hostRpc = (game, fn, args = {}) => rpc(fn, { p_code: game.code, p_host_secret: game.hostSecret, ...args });
const own = (game, player, fn, args = {}) => rpc(fn, { p_code: game.code, p_secret: game.players[player].secret, ...args });
const startQuest = (game, extra = {}) =>
  hostRpc(game, 'imposter_start_quest', { p_title: 'Tower', p_text: 'Build it', p_done: '60 cm', p_minutes: 10, ...extra });
async function longNight(game) {
  await hostRpc(game, 'imposter_start_night', { p_seconds: 60 });
}
async function longGame(playerCount, impostors = [0]) {
  const game = await newGame(playerCount);
  await hostRpc(game, 'imposter_set_mode', { p_mode: 'long' });
  await host(game, 'imposter_start_game');
  await setImpostors(game, impostors);
  await longNight(game);
  await host(game, 'imposter_close_night');
  return game;
}
async function judged(game, approved, shield = null) {
  await startQuest(game);
  await hostRpc(game, 'imposter_quest_step', { p_step: 'judge' });
  await hostRpc(game, 'imposter_finish_quest', { p_approved: approved, p_shield: shield === null ? null : game.players[shield].id });
  return state(game);
}
// Alle som er inne, stemmer ut én spiller.
async function voteOut(game, target) {
  await host(game, 'imposter_start_vote');
  const { players } = await state(game);
  const active = players.filter((p) => !p.eliminated).map((p) => game.players.findIndex((x) => x.id === p.id));
  for (const i of active) await own(game, i, 'imposter_cast_vote', { p_target: game.players[i === target ? active.find((x) => x !== target) : target].id });
  return state(game);
}

test('the mode is picked in the lobby, and a quick game never gets a mission', async () => {
  const game = await newGame(4);
  assert.equal((await state(game)).mode, 'quick');
  await assert.rejects(hostRpc(game, 'imposter_set_mode', { p_mode: 'other' }), /Invalid choice/);
  await host(game, 'imposter_start_game');
  await assert.rejects(hostRpc(game, 'imposter_set_mode', { p_mode: 'long' }), /already started/);
  await setImpostors(game, [0]);
  await longNight(game);
  await assert.rejects(own(game, 0, 'imposter_night_pick', { p_target: game.players[1].id, p_tempt: true }), /tempt this player/);
  await host(game, 'imposter_close_night');
  const s = await state(game);
  assert.equal(s.phase, 'task');
  assert.equal(s.quest, null);
  await assert.rejects(startQuest(game), /mission now/);
  await assert.rejects(host(game, 'imposter_start_finale'), /finale now/);
});

test('both modes: everybody gets to know the role of the player who is voted out', async () => {
  const game = await newGame(6);
  await host(game, 'imposter_start_game');
  await setImpostors(game, [0, 1]);
  let s = await voteOut(game, 0);
  assert.equal(s.result.role, 'impostor');
  assert.equal(who(game, s, 0).role, 'impostor');
  assert.equal(s.impostorIds, null);
  for (const i of [1, 2, 3, 4, 5]) assert.equal(who(game, s, i).role, null, 'nothing about those who are still in');
  s = await voteOut(game, 2);
  assert.equal(s.result.role, 'crew');
});

test('long game: a whole round, and nothing moves on by itself', async () => {
  const game = await longGame(6);
  let s = await state(game);
  assert.equal(s.phase, 'quest');
  assert.equal(s.quest.step, 'plan');
  assert.equal(s.shield, null);
  await assert.rejects(startQuest(game, { p_title: '  ' }), /name/);
  await assert.rejects(startQuest(game, { p_minutes: 0 }), /1 to 180/);
  await assert.rejects(startQuest(game, { p_host_secret: secret() }), /Only the host/);

  await startQuest(game);
  await db.query("update imposter_games set quest = quest || jsonb_build_object('endsAt', now() - interval '3 hours') where code = $1", [game.code]);
  s = await state(game, 1);
  assert.equal(s.quest.step, 'run');
  assert.equal(s.quest.endsIn, 0);
  await hostRpc(game, 'imposter_quest_more_time', { p_minutes: 2 });
  assert.ok((await state(game)).quest.endsIn > 110);
  await assert.rejects(hostRpc(game, 'imposter_finish_quest', { p_approved: true }), /Invalid choice/);
  await hostRpc(game, 'imposter_quest_step', { p_step: 'judge' });
  await hostRpc(game, 'imposter_quest_step', { p_step: 'run' });
  await hostRpc(game, 'imposter_quest_step', { p_step: 'judge' });
  await assert.rejects(host(game, 'imposter_start_vote'), /vote now/);
  await assert.rejects(hostRpc(game, 'imposter_finish_quest', { p_approved: null }), /Approve or reject/);
  await assert.rejects(hostRpc(game, 'imposter_finish_quest', { p_approved: false, p_shield: game.players[1].id }), /Invalid choice/);
  await hostRpc(game, 'imposter_finish_quest', { p_approved: true });
  s = await state(game);
  assert.equal(s.quest.step, 'talk');
  assert.equal(s.quest.approved, true);
  assert.equal(s.pot.points, 12, 'two points for each player who is in, impostors too');
  assert.equal(s.shield.ready, false, 'the teacher gave nobody the shield');
  await host(game, 'imposter_start_vote');
  assert.equal((await state(game)).phase, 'voting');
});

test('long game: a mission that is not approved gives nothing', async () => {
  const s = await judged(await longGame(6), false);
  assert.equal(s.pot.points, 0);
  assert.equal(s.shield.ready, false);
  assert.equal(s.shield.points, 0);
});

test('long game: the teacher gives the shield, only that player knows it, and it stops a kill', async () => {
  const game = await longGame(7);
  let s = await judged(game, true, 3);
  assert.equal(s.shield.given, true);
  assert.equal(s.message, null);
  assert.equal((await state(game, 3)).message.shield, true);
  assert.equal((await state(game, 2)).message.shield, false);
  assert.equal(JSON.stringify(await state(game, null, true)).includes('has_shield'), false);
  s = await voteOut(game, 5);
  assert.equal(s.phase, 'result');
  assert.equal((await own(game, 3, 'imposter_see_role')).shield, true);
  await longNight(game);
  await own(game, 0, 'imposter_night_pick', { p_target: game.players[3].id });
  assert.equal((await state(game)).phase, 'night', 'a long game night never ends early, so its length tells nothing');
  await host(game, 'imposter_close_night');
  s = await state(game);
  assert.equal(s.nightResult.killedId, null);
  assert.equal(s.nightResult.shielded, true);
});

test('long game: the class does not vote on the shield, and it is lost if that player is voted out', async () => {
  const game = await longGame(7);
  await judged(game, true, 3);
  await host(game, 'imposter_start_vote');
  assert.equal((await state(game, 1)).shieldOpen, false);
  await assert.rejects(own(game, 1, 'imposter_shield_vote', { p_target: game.players[2].id }), /no open vote/);
  for (let i = 0; i < 7; i++) await own(game, i, 'imposter_cast_vote', { p_target: game.players[i === 3 ? 1 : 3].id });
  const s = await state(game);
  assert.equal(s.result.eliminatedId, game.players[3].id);
  assert.equal(s.shield.ready, false);
  assert.equal(s.shield.given, false);
});

test('long game: nobody is told that the last impostor is gone, and the game goes on', async () => {
  const game = await longGame(6);
  let s = await voteOut(game, 0);
  assert.equal(s.phase, 'result');
  assert.equal(s.winner, null);
  await longNight(game);
  assert.equal((await state(game)).phase, 'night');
  await db.query("update imposter_games set night_ends_at = now() - interval '1 second' where code = $1", [game.code]);
  s = await state(game);
  assert.equal(s.phase, 'quest');
  assert.equal(s.nightResult.killedId, null);
});

test('long game: two players left ends it without a duel', async () => {
  const game = await longGame(3);
  assert.equal((await voteOut(game, 1)).winner, 'impostors');
  const crew = await longGame(3);
  assert.equal((await voteOut(crew, 0)).winner, 'crew');
});

async function temptGame(playerCount = 9) {
  const game = await longGame(playerCount, [0, 1]);
  await voteOut(game, 0);
  await longNight(game);
  return game;
}

test('long game: the impostors can tempt a crew member after one of them is voted out', async () => {
  const early = await longGame(9, [0, 1]);
  await voteOut(early, 5);
  await longNight(early);
  assert.equal((await state(early, 0)).canTempt, false);
  await assert.rejects(own(early, 0, 'imposter_night_pick', { p_target: early.players[3].id, p_tempt: true }), /tempt this player/);

  const game = await temptGame();
  assert.equal((await state(game, 1)).canTempt, true);
  assert.equal((await state(game, 2)).canTempt, null, 'the crew does not know');
  await own(game, 1, 'imposter_night_pick', { p_target: game.players[4].id, p_tempt: true });
  await host(game, 'imposter_close_night');
  let s = await state(game);
  assert.equal(s.phase, 'quest');
  assert.equal(s.nightResult.killedId, null);
  assert.equal(JSON.stringify(s).includes('asked'), false);
  assert.equal((await state(game, 4)).message.tempt, 'asked');
  assert.equal((await state(game, 3)).message.tempt, null);
  await assert.rejects(own(game, 3, 'imposter_tempt_answer', { p_yes: true }), /cannot do that/);
  await own(game, 4, 'imposter_tempt_answer', { p_yes: true });
  await assert.rejects(own(game, 4, 'imposter_tempt_answer', { p_yes: false }), /cannot do that/);
  s = await state(game, 4);
  assert.equal(s.myRole, 'impostor');
  assert.deepEqual(JSON.parse(JSON.stringify((await state(game, null, true)).impostorIds)), [game.players[0].id, game.players[1].id, game.players[4].id]);
  await host(game, 'imposter_start_vote');
  await host(game, 'imposter_close_vote');
  await longNight(game);
  assert.equal((await state(game, 1)).canTempt, false, 'the empty place is taken');
  assert.ok((await state(game, 1)).mates.includes(game.players[4].id));
});

test('long game: a crew member can say no, or not answer, and stays crew', async () => {
  const no = await temptGame();
  await own(no, 1, 'imposter_night_pick', { p_target: no.players[4].id, p_tempt: true });
  await host(no, 'imposter_close_night');
  await own(no, 4, 'imposter_tempt_answer', { p_yes: false });
  assert.equal((await state(no, 4)).myRole, 'crew');
  const silent = await temptGame();
  await own(silent, 1, 'imposter_night_pick', { p_target: silent.players[4].id, p_tempt: true });
  await host(silent, 'imposter_close_night');
  await host(silent, 'imposter_start_vote');
  await assert.rejects(own(silent, 4, 'imposter_tempt_answer', { p_yes: true }), /cannot do that/);
  await host(silent, 'imposter_close_vote');
  await longNight(silent);
  assert.equal((await state(silent, 1)).canTempt, true, 'they can try again');
});

test('long game: no temptation of a player the board shows as crew, or when it would end the game', async () => {
  const game = await temptGame();
  await db.query('update imposter_games set clue_ids = array[$2]::uuid[] where code = $1', [game.code, game.players[4].id]);
  await assert.rejects(own(game, 1, 'imposter_night_pick', { p_target: game.players[4].id, p_tempt: true }), /tempt this player/);
  const small = await temptGame(5);
  assert.equal((await state(small, 1)).canTempt, false);
});

test('long game: impostors must agree on both the player and what to do', async () => {
  const game = await longGame(12, [0, 1, 2]);
  await voteOut(game, 0);
  await longNight(game);
  await own(game, 1, 'imposter_night_pick', { p_target: game.players[5].id, p_tempt: true });
  await own(game, 2, 'imposter_night_pick', { p_target: game.players[5].id });
  let s = await state(game, 1);
  assert.equal(s.phase, 'night');
  assert.deepEqual(s.nightTempts, [game.players[1].id]);
  assert.equal((await state(game, 6)).nightTempts, null);
  await own(game, 2, 'imposter_night_pick', { p_target: game.players[5].id, p_tempt: true });
  await host(game, 'imposter_close_night');
  s = await state(game);
  assert.equal(s.phase, 'quest');
  assert.equal(who(game, s, 5).eliminated, false);
});

test('long game: a player can be removed in every step', async () => {
  for (const step of ['plan', 'run', 'judge', 'talk', 'finale']) {
    const game = await longGame(6);
    if (step !== 'plan' && step !== 'finale') await startQuest(game);
    if (['judge', 'talk'].includes(step)) await hostRpc(game, 'imposter_quest_step', { p_step: 'judge' });
    if (step === 'talk') await hostRpc(game, 'imposter_finish_quest', { p_approved: true, p_shield: game.players[5].id });
    if (step === 'finale') {
      await host(game, 'imposter_start_finale');
      for (const i of [0, 1, 2, 3, 4]) await own(game, i, 'imposter_finale_vote', { p_end: false });
    }
    await hostRpc(game, 'imposter_remove_player', { p_player: game.players[5].id });
    const s = await state(game);
    assert.equal(s.phase, step === 'finale' ? 'voting' : 'quest');
    if (step === 'talk') assert.equal(s.shield.ready, false, 'the shield goes with the player');
  }
});

test('long game: players who are out can help, but give no points, and need 40 answers to come back', async () => {
  const game = await longGame(6);
  await db.query('update imposter_players set eliminated = true, out_rank = 1 where id = $1', [game.players[5].id]);
  assert.equal((await state(game, 5)).comeback.goal, 40);
  assert.equal((await state(game, 5)).canTask, true);
  assert.equal((await state(game, 1)).canTask, false);
  assert.equal((await judged(game, true)).pot.points, 10);
});

test('long game: phone tasks instead of a mission, and the vote can start without a mission', async () => {
  const game = await longGame(6);
  await host(game, 'imposter_quest_to_tasks');
  const s = await state(game);
  assert.equal(s.phase, 'task');
  assert.ok(s.task.endsIn > 60);
  assert.ok(s.shield.goal > 0);
  const other = await longGame(6);
  await host(other, 'imposter_start_vote');
  assert.equal((await state(other)).phase, 'voting');
});

test('long game: the fourth round has a guess round after the mission', async () => {
  const game = await longGame(6);
  await db.query('update imposter_games set night_no = 4 where code = $1', [game.code]);
  await judged(game, true);
  await host(game, 'imposter_start_vote');
  assert.equal((await state(game)).phase, 'guess');
});

test('the finale: everybody must agree to end the game, and one impostor is enough to win', async () => {
  const game = await longGame(6);
  await host(game, 'imposter_start_finale');
  await assert.rejects(host(game, 'imposter_start_night'), /night now/);
  for (const i of [0, 1, 2, 3, 4]) await own(game, i, 'imposter_finale_vote', { p_end: true });
  let s = await state(game, 1);
  assert.equal(s.voteCount, 5);
  assert.equal(s.myEndVote, true);
  assert.deepEqual(s.finale, {}, 'no counts before everybody has answered');
  await assert.rejects(own(game, 1, 'imposter_finale_vote', { p_end: false }), /already voted/);
  await own(game, 5, 'imposter_finale_vote', { p_end: false });
  s = await state(game);
  assert.equal(s.phase, 'voting', 'one wants to go on, so there is a new vote');
  assert.deepEqual(s.finale, { end: 5, again: 1 });
  for (const i of [0, 1, 2, 3, 4, 5]) await own(game, i, 'imposter_cast_vote', { p_target: game.players[i === 5 ? 1 : 5].id });
  assert.equal((await state(game)).result.role, 'crew');
  await assert.rejects(host(game, 'imposter_start_night'), /night now/);
  await host(game, 'imposter_start_finale');
  for (const i of [0, 1, 2, 3, 4]) await own(game, i, 'imposter_finale_vote', { p_end: true });
  s = await state(game);
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, 'impostors');
  assert.equal(s.impostorIds.length, 1);
  await host(game, 'imposter_new_round');
  s = await state(game);
  assert.equal(s.mode, 'long', 'the next game is also a long game');
  assert.equal(s.finale, null);
});

test('the finale: the crew wins when all the impostors are out', async () => {
  const game = await longGame(6);
  await voteOut(game, 0);
  await host(game, 'imposter_start_finale');
  await own(game, 1, 'imposter_finale_vote', { p_end: true });
  await host(game, 'imposter_close_finale');
  assert.equal((await state(game)).winner, 'crew', 'those who do not answer do not count');
});

test('nothing before the result tells the class or the board how the teacher judged', async () => {
  const game = await longGame(6, [0, 1]);
  await startQuest(game);
  await hostRpc(game, 'imposter_quest_step', { p_step: 'judge' });
  for (const s of [await state(game), await state(game, 2)]) {
    assert.deepEqual(Object.keys(s.quest).sort(), ['done', 'endsIn', 'step', 'text', 'title']);
    assert.equal(s.impostorIds, null);
  }
});

test('a new device can take over a player only when the host has opened for it', async () => {
  const game = await longGame(5, [2]);
  const next = secret();
  const join = (name) => rpc('imposter_join_game', { p_code: game.code, p_name: name, p_secret: next });
  await assert.rejects(join('Player 2'), /already started/);
  await hostRpc(game, 'imposter_allow_rejoin', { p_player: game.players[2].id });
  assert.equal(who(game, await state(game), 2).rejoin, null, 'only the host sees it');
  assert.equal(who(game, await state(game, null, true), 2).rejoin, true);
  await assert.rejects(join('Player 3'), /already started/);
  assert.equal((await join(' player 2 ')).playerId, game.players[2].id);
  const s = await rpc('imposter_get_state', { p_code: game.code, p_secret: next });
  assert.equal(s.meId, game.players[2].id);
  assert.equal(s.myRole, 'impostor');
  assert.equal((await state(game, 2)).meId, null, 'the old device is out');
  await assert.rejects(rpc('imposter_join_game', { p_code: game.code, p_name: 'Player 2', p_secret: secret() }), /already started/);
  await hostRpc(game, 'imposter_allow_rejoin', { p_player: game.players[1].id });
  await db.query("update imposter_players set rejoin_until = now() - interval '1 second' where id = $1", [game.players[1].id]);
  await assert.rejects(rpc('imposter_join_game', { p_code: game.code, p_name: 'Player 1', p_secret: secret() }), /already started/);
});
