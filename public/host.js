(() => {
  const STORE_KEY = 'imposter-host';
  const api = window.ImposterApi;
  const fx = window.ImposterFx;
  const snd = window.ImposterSound;
  const $ = (id) => document.getElementById(id);

  let state = null;
  let photos = {}; // spillerens id -> bilde, delt live og aldri lagret
  let info = null; // { code, secret, joinUrl, qr }
  let watcher = null;
  let lastKey = '';
  let nightEnd = 0;
  let taskEnd = 0; // når oppgaverunden eller avstemmingen slutter, på denne enhetens klokke
  let series = 0;
  let lastPhase = null; // for lyder ved fasebytte
  let lastCount = 0;
  let nightNo = 0;
  let closing = false;
  let picker = { open: false, shown: false, random: false, draft: new Set() }; // impostor-dialogen, skjult til læreren trykker Show
  let reviver = { open: false, target: null }; // dialogen for hvem som kommer tilbake
  let lastPot = null; // potten sist, for å se at noe blir ødelagt
  let lastOut = null; // hvem som var ute sist, for å se at noen kommer tilbake
  let killer = { open: false, target: null }; // dialogen for hvem som ble drept
  const seen = new Set();
  let pendingSeen = [];

  function loadCreds() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || null; } catch { return null; }
  }
  function saveCreds() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ code: info.code, secret: info.secret })); } catch { /* ignorer */ }
  }
  function clearCreds() {
    if (watcher) watcher.stop();
    watcher = null;
    info = null;
    state = null;
    photos = {};
    lastKey = '';
    closePicker();
    closeKiller();
    closeReviver();
    try { localStorage.removeItem(STORE_KEY); } catch { /* ignorer */ }
  }

  function esc(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Bildet hvis spilleren har delt et, ellers emoji-avataren.
  function avatarHtml(player) {
    const photo = photos[player.id];
    return photo ? `<img src="${esc(photo)}" alt="">` : esc(player.avatar);
  }

  let toastTimer;
  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
  }

  function setHero(color, eyebrow, title, sub) {
    $('hero').className = `hero ${color}`;
    $('hero-eyebrow').textContent = eyebrow;
    $('hero-title').textContent = title;
    $('hero-sub').textContent = sub;
  }

  function showCreate(error = '') {
    $('screen-create').hidden = false;
    $('screen-game').hidden = true;
    setHero('', 'Teacher view', 'Create a game', 'Students scan a QR code to join.');
    $('setup-warn').hidden = api.isReady;
    $('create-btn').disabled = !api.isReady;
    $('create-error').textContent = error;
  }

  function makeQr(url) {
    const qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true }).replace('fill="black"', 'fill="#3A211B"');
  }

  async function act(fn) {
    try {
      await api.rpc(fn, { p_code: info.code, p_host_secret: info.secret });
    } catch (error) {
      toast(error.message);
    }
    if (watcher) watcher.refresh();
  }

  // Rader som vises for første gang i en fase eller runde får en liten inngangsanimasjon.
  function isFresh(id) {
    const key = `${state.phase}:${state.round}:${id}`;
    if (seen.has(key)) return false;
    pendingSeen.push(key);
    return true;
  }

  // Vote reveal (nivå 5): hvem som stemte på hvem i runden som er ferdig.
  function votersOf(player) {
    if (!state.votes || !['result', 'over'].includes(state.phase)) return '';
    const byId = new Map(state.players.map((p) => [p.id, p]));
    const chips = state.votes
      .filter((vote) => vote.targetId === player.id)
      .map((vote) => byId.get(vote.voterId))
      .filter(Boolean)
      .map((voter) => `<span class="voter"><span class="avatar">${avatarHtml(voter)}</span>${esc(voter.name)}</span>`)
      .join('');
    return chips ? `<small class="voters">${chips}</small>` : '';
  }

  function playerRow(player, index, { result, showImpostors }) {
    const impostor = showImpostors && (state.impostorIds || []).includes(player.id);
    const classes = ['row'];
    if (isFresh(player.id)) classes.push('fresh');
    if (player.eliminated) classes.push('out');
    if (impostor) classes.push('imp');
    if (!player.connected && state.phase === 'lobby') classes.push('offline');

    let bar = '';
    let pill = '';
    if (state.phase === 'result' && result && player.id in result.counts) {
      const max = Math.max(1, ...Object.values(result.counts));
      bar = `<div class="bar" style="width:${(result.counts[player.id] / max) * 100}%"></div>`;
      const out = player.id === result.eliminatedId;
      pill = `<span class="pill${out ? ' out' : ' soft'}">${result.counts[player.id]} ${result.counts[player.id] === 1 ? 'vote' : 'votes'}</span>`;
    } else if (player.eliminated) {
      pill = '<span class="pill out">Out</span>';
    } else if (state.phase === 'voting') {
      pill = player.voted ? '<span class="pill ok">✓ Voted</span>' : '<span class="pill soft">Thinking…</span>';
    } else if (state.phase === 'task') {
      pill = `<span class="pill ${player.taskOpen ? 'sus' : 'soft'}">${player.taskOpen ? '✏️ Working' : '⏸ Idle'} · ${player.taskCount || 0}</span>`;
    } else if (!player.connected) {
      pill = '<span class="pill soft">Offline</span>';
    }
    if (impostor) pill += '<span class="pill imp">🎭 Impostor</span>';
    else if (!player.eliminated && (state.clueIds || []).includes(player.id)) pill += '<span class="pill ok">✅ Crew</span>';
    else if (!player.eliminated && (state.detectiveIds || []).includes(player.id)) pill += '<span class="pill sus">🕵️ Suspect</span>';

    const inner = `${bar}
      <div class="num">${String(index + 1).padStart(2, '0')}</div>
      <div class="avatar">${avatarHtml(player)}</div>
      <div class="name"><span class="t">${esc(player.name)}</span>${votersOf(player)}</div>${pill}${state.phase === 'lobby' ? `<button type="button" class="remove-btn" data-remove="${esc(player.id)}" aria-label="Remove ${esc(player.name)}">✕</button>` : ''}`;

    return `<li class="${classes.join(' ')}" style="--i:${index}">${inner}</li>`;
  }

  // Effekter når noe skjer live (på tavla). Første tegning, for eksempel etter en omlasting, spilles ikke av.
  const played = new Set();
  let effectsReady = false;
  function once(key, play) {
    if (played.has(key)) return;
    played.add(key);
    if (effectsReady) play();
  }

  function playEffects(killed) {
    const { phase, result } = state;
    const byId = new Map(state.players.map((player) => [player.id, player]));

    for (const player of killed) {
      once(`kill-${state.code}-${player.id}`, () => snd.sfx('kill') || fx.kill({ avatar: avatarHtml(player), title: `${player.name} was killed` }));
    }
    if ((phase === 'result' || phase === 'duel' || phase === 'over') && result) {
      once(`result-${state.code}-${result.round}`, () => {
        const out = result.eliminatedId ? byId.get(result.eliminatedId) : null;
        const tied = state.players.filter((player) => (result.runoffIds || []).includes(player.id) && !player.eliminated);
        fx.suspense({ sound: () => snd.sfx('drumroll') });
        fx.then(() => snd.sfx(out ? 'out' : 'tie'));
        if (out) fx.reveal({ avatars: [avatarHtml(out)], title: `${out.name} is out!`, text: `Got the most votes (${result.counts[out.id]})` });
        else if (tied.length >= 2) fx.reveal({ avatars: tied.map((player) => avatarHtml(player)), title: 'Tie!', text: 'A runoff vote is next' });
        else fx.reveal({ avatars: ['🤝'], title: 'Tie', text: 'Nobody was voted out' });
      });
    }
    const pot = state.pot;
    const names = (ids) => (ids || []).map((id) => (byId.get(id) || {}).name).filter(Boolean).join(', ');
    const LEVEL_TEXT = {
      1: () => { const clue = byId.get((state.clueIds || [])[0]); return clue ? `🔎 Clue! ${clue.name} is crew.` : '🔎 Clue unlocked'; },
      2: () => '🛡️ Shield ready. The next kill will fail.',
      3: () => `🕵️ Detective! At least one impostor is among: ${names(state.detectiveIds)}.`,
      4: () => '💚 Revive ready. The next crew member who goes out comes back.',
      5: () => '🗳️ Vote reveal! Now you can see who voted for whom.',
      6: () => '⚖️ Double vote ready. Crew votes count twice in the next vote.',
    };
    for (let level = 1; pot && level <= pot.level && level <= 6; level++) {
      if (level === 3 && !state.detectiveIds) continue;
      once(`level${level}-${state.code}`, () => { snd.sfx(level === 1 ? 'clue' : 'level'); fx.banner(LEVEL_TEXT[level]()); });
    }
    // Noen har ødelagt noe fra potten
    if (lastPot && pot) {
      if (lastPot.shield && !pot.shield && !(state.nightResult && state.nightResult.shielded)) { snd.sfx('kill'); fx.banner('💥 The shield was broken!'); }
      if (pot.points < lastPot.points) fx.banner('🕳️ Someone stole points from the pot!');
    }
    lastPot = pot ? { shield: pot.shield, points: pot.points } : null;
    if (phase === 'voting' && state.doubleRound) once(`double-${state.code}-${state.round}`, () => { snd.sfx('vote'); fx.banner('⚖️ Double vote! Crew votes count twice.'); });
    if (['ready', 'task', 'result'].includes(phase) && state.nightResult && state.nightResult.shielded) {
      once(`shield-${state.code}-${state.nightResult.night}`, () => snd.sfx('shield') || fx.banner('🛡️ The shield saved someone!'));
    }
    if (phase === 'night') once(`night-${state.code}-${state.night.no}`, () => snd.sfx('night') || fx.banner('🌙 Night falls'));
    if (['ready', 'task', 'result'].includes(phase) && state.nightResult && !state.nightResult.killedId && !state.nightResult.shielded) {
      once(`morning-${state.code}-${state.nightResult.night}`, () => snd.sfx('morning') || fx.banner('☀️ Morning. Nobody was killed.'));
    }
    if (phase === 'task' && state.nightResult && state.nightResult.killedId) {
      const gone = state.players.find((player) => player.id === state.nightResult.killedId);
      once(`killed-${state.code}-${state.nightResult.night}`, () => snd.sfx('kill') || fx.banner(`💀 ${gone ? gone.name : 'Someone'} was killed in the night.`));
    }
    fx.duelEffects({ state, once, keyPrefix: `${state.code}-`, avatarHtml, sound: (name) => snd.sfx(name) });
    if (phase === 'over') once(`over-${state.code}`, () => {
      const crew = state.winner === 'crew';
      fx.then(() => snd.sfx(crew ? 'fanfare' : 'lose'));
      fx.confetti({ dark: !crew });
      fx.winner({ crew, title: crew ? 'The crew wins!' : 'The impostors win!', text: crew ? 'All the impostors are out.' : 'The impostors fooled everyone!' });
    });
  }

  function render() {
    if (!state || !info) return;
    // Ny runde med de samme spillerne: effektene og inngangsanimasjonene starter på nytt.
    if (state.series !== series) {
      series = state.series;
      played.clear();
      seen.clear();
      lastOut = null;
      lastPot = null;
    }
    pendingSeen = [];
    $('screen-create').hidden = true;
    $('screen-game').hidden = false;

    const { phase, round, result } = state;
    const byId = new Map(state.players.map((player) => [player.id, player]));
    const impostorIds = state.impostorIds || [];
    const crewWon = state.winner === 'crew';
    // I rekkefølgen spillerne ble med, så teksten alltid er lik for alle.
    let tied = result && result.runoffIds ? state.players.filter((player) => result.runoffIds.includes(player.id) && !player.eliminated) : [];
    if (tied.length < 2) tied = []; // en drept spiller kan ha tatt plassen i omavstemmingen

    // Læreren ser alltid hvem impostorene er, når de er lagret. Tavla (/board) og elevene får aldri vite det.
    const showImpostors = phase !== 'lobby' && impostorIds.length > 0;

    const validPick = impostorIds.length >= 1 && impostorIds.length < state.players.length - impostorIds.length;
    const enoughToStart = state.players.length >= state.minPlayers;
    const canVote = state.activeCount >= 2 && (phase !== 'ready' || validPick);

    // Header
    if (phase === 'lobby') setHero('', `Game ${state.code}`, 'Lobby', 'Waiting for students to scan the QR code.');
    else if (phase === 'ready') setHero('', `Game ${state.code}`, 'The game is on', validPick ? 'Check your role. Keep it secret.' : 'Pick the impostors in secret.');
    else if (phase === 'night') setHero('night', `Game ${state.code}`, 'Night', 'The impostors are choosing.');
    else if (phase === 'task') setHero('orange', `Game ${state.code}`, 'Task round', 'The crew solves tasks on their phones.');
    else if (phase === 'voting') setHero('orange', `Game ${state.code}`, state.inRunoff ? `Round ${round} · Runoff` : `Round ${round}`, 'The vote is open.');
    else if (phase === 'result') setHero(result.eliminatedId ? 'sage' : 'orange', `Game ${state.code}`, `Round ${round}`, 'Result');
    else if (phase === 'duel') setHero('orange', `Game ${state.code}`, '⚔️ Duel!', 'Rock, paper, scissors. First to 3 wins.');
    else if (phase === 'over') setHero(crewWon ? 'sage' : 'orange', `Game ${state.code}`, crewWon ? 'Crew wins!' : 'Impostors win!', 'The game is over.');
    else setHero('', `Game ${state.code}`, 'The game has ended', 'Thanks for playing!');

    // Hvem som er drept før denne avstemmingen
    const killed = state.players.filter((player) => (state.killedIds || []).includes(player.id));
    const quietNight = Boolean(state.nightResult && !state.nightResult.killedId);
    const quietText = state.nightResult && state.nightResult.shielded ? '🛡️ The shield saved someone last night.' : '☀️ Nobody was killed last night.';
    $('kill-note').hidden = !(killed.length || quietNight) || !['ready', 'voting', 'result'].includes(phase);
    if (killed.length) {
      const names = killed.map((player) => player.name);
      const who = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
      $('kill-note').textContent = `💀 ${who} ${names.length > 1 ? 'were' : 'was'} killed.${quietNight ? ` ${quietText}` : ''}`;
    } else if (quietNight) {
      $('kill-note').textContent = quietText;
    }
    // Noen er tilbake i spillet
    const outNow = new Set(state.players.filter((player) => player.eliminated).map((player) => player.id));
    if (effectsReady && lastOut) {
      const back = state.players.filter((player) => lastOut.has(player.id) && !outNow.has(player.id));
      if (back.length) {
        snd.sfx('revive');
        fx.banner(`💚 ${back.map((player) => player.name).join(' and ')} ${back.length > 1 ? 'are' : 'is'} back!`);
      }
    }
    lastOut = outNow;
    playEffects(killed);

    // Musikk følger fasen. Lyder ved fasebytte spilles bare live, ikke ved omlasting.
    snd.setMood({ lobby: 'day', ready: 'day', result: 'day', task: 'day', night: 'night', voting: 'vote', duel: 'vote', over: state.winner === 'crew' ? 'win' : 'lose' }[phase] || null);
    if (effectsReady) {
      if (phase === 'lobby' && state.players.length > lastCount) snd.sfx('join');
      if (lastPhase === 'lobby' && phase === 'ready') snd.sfx('start');
      if (lastPhase !== 'voting' && phase === 'voting') snd.sfx('vote');
    }
    if (lastPhase !== phase) $('more-box').open = false;
    lastPhase = phase;
    lastCount = state.players.length;

    // QR vises i lobbyen
    $('qr-block').hidden = phase !== 'lobby';
    $('qr-img').innerHTML = info.qr;
    $('qr-code').textContent = info.code;
    $('qr-url').textContent = info.joinUrl;

    // Tavlevisning: læreren kan styre fra mobil eller PC og vise spillet på prosjektoren uten knappene.
    const boardUrl = `${location.origin}/board?code=${info.code}`;
    $('board-link').hidden = phase === 'ended';
    $('board-link').href = boardUrl;
    $('board-url').textContent = boardUrl.replace(/^https?:\/\//, '');

    // Det felles potten
    const showPot = Boolean(state.pot) && ['ready', 'night', 'task', 'voting', 'result'].includes(phase);
    $('pot').hidden = !showPot;
    $('pot').innerHTML = showPot ? fx.potHtml(state.pot) : '';

    // Resultat og vinner
    $('result-banner').hidden = phase !== 'result' && phase !== 'over' && phase !== 'night' && phase !== 'task';
    $('result-banner').classList.toggle('night-banner', phase === 'night');
    if (phase === 'task') {
      $('banner-avatar').textContent = '🧩';
      $('banner-title').textContent = 'Task round';
      tickTask();
    } else if (phase === 'night') {
      $('banner-avatar').textContent = '🌙';
      $('banner-title').textContent = 'Night';
      tickNight();
    } else if (phase === 'result') {
      const out = result.eliminatedId ? byId.get(result.eliminatedId) : null;
      $('banner-avatar').innerHTML = out ? avatarHtml(out) : '🤝';
      if (out) {
        $('banner-title').textContent = `${out.name} is out!`;
        $('banner-text').textContent = `Got the most votes (${result.counts[out.id]}) and is crossed out.`;
      } else if (tied.length) {
        $('banner-title').textContent = 'Tie!';
        $('banner-text').textContent = `Next: a runoff vote between ${tied.map((player) => player.name).join(' and ')}.`;
      } else {
        $('banner-title').textContent = 'Tie';
        $('banner-text').textContent = 'Nobody was voted out this round.';
      }
    } else if (phase === 'over') {
      $('banner-avatar').textContent = crewWon ? '🏆' : '🕵️';
      $('banner-title').textContent = crewWon ? 'The crew wins!' : 'The impostors win!';
      $('banner-text').textContent = crewWon ? 'All the impostors are out.' : 'The impostors have taken over.';
    }

    // Duellen
    $('duel-box').hidden = phase !== 'duel';
    if (phase === 'duel') {
      const fresh = !$('duel-box').querySelector('.duel-arena');
      $('duel-box').innerHTML = `<div class="section-title">One against one</div>${fx.duelHtml(state, avatarHtml, { calm: !fresh })}`;
    } else {
      $('duel-box').innerHTML = '';
    }

    // Fremdrift under avstemming
    $('vote-progress').hidden = phase !== 'voting';
    if (phase === 'voting') {
      $('vote-progress-text').textContent = `${state.voteCount} of ${state.activeCount} have voted`;
      $('vote-progress-bar').style.width = `${state.activeCount ? (state.voteCount / state.activeCount) * 100 : 0}%`;
    }

    // Spillerliste
    $('list-title').textContent = 'Players';
    $('list-count').textContent = phase === 'lobby' || phase === 'ready'
      ? `${state.players.length} joined`
      : `${state.activeCount} left of ${state.players.length}`;
    // De som er igjen ligger øverst, de som er ute nederst (ellers i den rekkefølgen de ble med).
    const ordered = [...state.players].sort((a, b) => Number(a.eliminated) - Number(b.eliminated));
    $('players').innerHTML = ordered
      .map((player, index) => playerRow(player, index, { result, showImpostors }))
      .join('');

    // Knapper
    const finished = phase === 'ended' || phase === 'over';
    $('start-btn').hidden = phase !== 'lobby';
    $('start-btn').disabled = !enoughToStart;
    const runoff = phase === 'result' && tied.length >= 2;
    const nightReady = state.activeCount >= 3 && !runoff && (phase === 'result' || (phase === 'ready' && validPick));
    const voteReady = canVote && !nightReady && ['ready', 'result'].includes(phase);
    $('vote-btn').hidden = !voteReady;
    $('vote-btn').textContent = runoff ? 'Vote again · tied players only' : 'Start vote';
    $('night-btn').textContent = phase === 'result' ? '🌙 Next round · Start night' : '🌙 Start night';
    $('night-btn').disabled = !nightReady;
    $('grade-pick').hidden = phase !== 'lobby' && phase !== 'ready';
    for (const chip of $('grade-pick').querySelectorAll('[data-grade]')) chip.classList.toggle('on', Number(chip.dataset.grade) === state.grade);
    $('vote-btn').disabled = !canVote;
    $('close-btn').hidden = phase !== 'voting';
    $('duel-random-btn').hidden = phase !== 'duel';
    $('imp-btn').hidden = phase !== 'ready';
    $('imp-btn').textContent = validPick ? 'Change impostors' : 'Pick impostors';
    $('imp-btn').classList.toggle('secondary', validPick);
    $('night-start').hidden = !nightReady;
    $('night-end-btn').hidden = phase !== 'night';
    $('revive-btn').hidden = !(['ready', 'result', 'duel', 'over'].includes(phase) && state.players.some((player) => player.eliminated));
    $('kill-btn').hidden = !((phase === 'ready' && validPick) || phase === 'result');
    $('end-btn').hidden = finished || phase === 'night' || phase === 'task';
    $('more-box').hidden = ['kill-btn', 'revive-btn', 'end-btn', 'night-end-btn', 'close-btn'].every((id) => $(id).hidden);
    $('again-btn').hidden = !finished;
    $('new-btn').hidden = !finished;

    // Neste steg: én knapp lyser, så læreren alltid ser hva som er lurt å trykke på
    let nextId = null;
    if (phase === 'lobby') nextId = 'start-btn';
    else if (phase === 'ready') nextId = validPick ? (nightReady ? 'night-btn' : 'vote-btn') : 'imp-btn';
    else if (phase === 'result') nextId = canVote ? (nightReady ? 'night-btn' : 'vote-btn') : 'end-btn';
    else if (finished) nextId = 'again-btn';
    for (const id of ['start-btn', 'imp-btn', 'night-btn', 'vote-btn', 'again-btn']) $(id).classList.toggle('next-step', id === nextId);
    const step = { lobby: 'lobby', ready: validPick ? 'night' : 'pick', night: 'night', task: 'task', voting: 'vote', result: 'result', duel: 'result', over: 'result', ended: 'result' }[phase];
    for (const li of $('steps').children) {
      li.classList.toggle('on', li.dataset.step === step);
    }
    $('steps').hidden = finished;

    let hint = '';
    if (phase === 'lobby' && !enoughToStart) hint = `You need at least ${state.minPlayers} players to start (${state.players.length}/${state.minPlayers}).`;
    else if (phase === 'ready') {
      hint = validPick
        ? 'Ask everyone to check their role in secret. Then start the night.'
        : 'Pick the impostors in secret.';
    } else if (phase === 'task') hint = 'Everyone works on their phone. The vote opens automatically.';
    else if (phase === 'night') hint = 'Keep quiet. Tasks start when the impostors agree or time runs out.';
    else if (phase === 'voting') hint = state.inRunoff
      ? 'Vote again. Choose only from the tied players.'
      : 'Ask pairs to use the sentence on the board. Then vote. The vote closes automatically.';
    else if (runoff) hint = 'Tie! Vote again before the next night.';
    else if (phase === 'result' && nightReady) hint = 'Read the result together. Start the next night when everyone is ready.';
    else if (phase === 'duel') hint = 'The two players choose on their phones. Show the board so everyone can watch! If a phone is off, use the random button.';
    else if (phase === 'result' && !canVote) hint = 'Not enough players are left for another vote.';
    $('action-hint').textContent = hint;

    effectsReady = true;
    for (const key of pendingSeen) seen.add(key);
    pendingSeen = [];
  }

  // Nedtellingen går for seg selv. Når tiden er ute, avslutter vi natten (databasen gjør det også selv).
  function tickNight() {
    if (!state || state.phase !== 'night') return;
    const left = Math.max(0, Math.ceil((nightEnd - Date.now()) / 1000));
    $('banner-text').textContent = `The impostors are choosing. ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    if (left === 0 && !closing) {
      closing = true;
      act('imposter_close_night').finally(() => { closing = false; });
    }
  }
  setInterval(tickNight, 500);

  // Nedtelling i oppgaverunden. Databasen åpner avstemmingen selv når tiden er ute.
  function tickTask() {
    if (!state || state.phase !== 'task') return;
    const left = Math.max(0, Math.ceil((taskEnd - Date.now()) / 1000));
    $('banner-text').textContent = `The crew is solving tasks. ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    if (left === 0 && watcher) watcher.refresh();
  }
  setInterval(tickTask, 500);

  $('grade-pick').addEventListener('click', async (event) => {
    const chip = event.target.closest('[data-grade]');
    if (!chip) return;
    try {
      await api.rpc('imposter_set_grade', { p_code: info.code, p_host_secret: info.secret, p_grade: Number(chip.dataset.grade) });
    } catch (error) {
      toast(error.message);
    }
    if (watcher) watcher.refresh();
  });

  // Tegner bare på nytt når noe faktisk har endret seg, så animasjonene ikke starter om igjen.
  function view() {
    if (!state || !info) return;
    const photoKey = Object.entries(photos).map(([id, photo]) => `${id}:${photo.length}`).sort().join(',');
    const key = `${JSON.stringify(state)}|${photoKey}`;
    if (key === lastKey) return;
    lastKey = key;
    render();
  }

  function follow() {
    if (watcher) watcher.stop();
    watcher = api.watchGame({ code: info.code, secret: null, hostSecret: info.secret }, {
      onState(next) {
        if (next.night) {
          // Tiden går for seg selv, så den hører ikke med i tilstanden som sammenlignes.
          nightNo = next.night.no;
          nightEnd = Date.now() + next.night.endsIn * 1000;
          next = { ...next, night: { no: next.night.no } };
        }
        if (next.task) {
          taskEnd = Date.now() + next.task.endsIn * 1000;
          next = { ...next, task: { kind: next.task.kind } };
        }
        if (next.voteEndsIn != null) {
          taskEnd = Date.now() + next.voteEndsIn * 1000;
          next = { ...next, voteEndsIn: 1 };
        }
        state = next;
        view();
      },
      onVotes(count) {
        if (!state) return;
        state = { ...state, voteCount: count };
        view();
      },
      onPhotos(next) {
        photos = next;
        view();
      },
      onGone() {
        clearCreds();
        showCreate('That game is gone. You can create a new one.');
      },
    });
  }

  function adopt(code, secret) {
    const joinUrl = `${location.origin}/?code=${code}`;
    info = { code, secret, joinUrl, qr: makeQr(joinUrl) };
    saveCreds();
    follow();
  }

  $('create-btn').addEventListener('click', async () => {
    $('create-btn').disabled = true;
    try {
      const secret = api.newSecret();
      const code = await api.rpc('imposter_create_game', { p_host_secret: secret });
      $('create-error').textContent = '';
      adopt(code, secret);
    } catch (error) {
      $('create-error').textContent = error.message;
    }
    $('create-btn').disabled = !api.isReady;
  });

  // Dialog for å velge impostorer. Listen vises uten blur (Hide skjuler den om andre ser skjermen),
  // og valget sendes først når læreren trykker Save.
  function validDraft() {
    const count = picker.draft.size;
    return count >= 1 && count < state.players.length - count;
  }

  function renderPicker() {
    $('imp-modal').hidden = !picker.open;
    if (!picker.open || !state) return;
    $('imp-stage').classList.toggle('blurred', !picker.shown);
    $('imp-show').hidden = picker.shown;
    $('imp-hide').hidden = !picker.shown;
    // Er listen skjult med Hide, tegnes ingen valg, så ingenting kan skimtes gjennom uskarpheten.
    $('imp-list').innerHTML = state.players.map((player, index) => {
      const marked = picker.shown && picker.draft.has(player.id);
      return `<li><button type="button" class="row pick${marked ? ' imp' : ''}" style="--i:${index}" data-id="${esc(player.id)}" tabindex="${picker.shown ? 0 : -1}">
        <div class="avatar">${avatarHtml(player)}</div>
        <div class="name"><span class="t">${esc(player.name)}</span></div>
        ${marked ? '<span class="pill imp">🎭 Impostor</span>' : ''}</button></li>`;
    }).join('');
    const count = picker.draft.size;
    // Tilfeldig trekning: 1 til 4, men alltid færre impostorer enn crew.
    $('imp-random-btns').innerHTML = [1, 2, 3, 4].map((n) => {
      const ok = n < state.players.length - n;
      const on = picker.random && count === n;
      return `<button type="button" class="chip${on ? ' on' : ''}" data-n="${n}" ${ok ? '' : 'disabled'}>${n}</button>`;
    }).join('');
    if (!picker.shown && picker.random && validDraft()) {
      $('imp-hint').textContent = `${count} random ${count === 1 ? 'impostor' : 'impostors'} picked. Tap Save, or pick again.`;
    } else if (!picker.shown) $('imp-hint').textContent = '';
    else if (count === 0) $('imp-hint').textContent = 'Tap the players who are the impostors.';
    else if (validDraft()) $('imp-hint').textContent = `${count} picked. Tap Save when you are done.`;
    else $('imp-hint').textContent = 'There must be more crew than impostors.';
    $('imp-save').disabled = !(picker.shown || picker.random) || !validDraft();
  }

  function openPicker() {
    picker = { open: true, shown: true, random: false, draft: new Set((state && state.impostorIds) || []) };
    renderPicker();
  }

  function closePicker() {
    picker = { open: false, shown: false, random: false, draft: new Set() };
    $('imp-modal').hidden = true;
  }

  $('imp-btn').addEventListener('click', openPicker);
  // Trekker n tilfeldige spillere. Listen er fortsatt sløret, så ingen ser hvem det ble.
  function randomPick(n) {
    const ids = state.players.map((player) => player.id);
    const bytes = new Uint32Array(ids.length);
    crypto.getRandomValues(bytes);
    for (let i = ids.length - 1; i > 0; i--) {
      const j = bytes[i] % (i + 1);
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    return new Set(ids.slice(0, n));
  }
  $('imp-random-btns').addEventListener('click', (event) => {
    const button = event.target.closest('[data-n]');
    if (!button || button.disabled) return;
    picker.draft = randomPick(Number(button.dataset.n));
    picker.random = true;
    renderPicker();
  });
  $('imp-show').addEventListener('click', () => {
    picker.shown = true;
    renderPicker();
  });
  $('imp-hide').addEventListener('click', () => {
    picker.shown = false;
    renderPicker();
  });
  $('imp-cancel').addEventListener('click', closePicker);
  $('imp-list').addEventListener('click', (event) => {
    const button = event.target.closest('.pick');
    if (!button || !picker.shown) return;
    const id = button.dataset.id;
    if (picker.draft.has(id)) picker.draft.delete(id);
    else picker.draft.add(id);
    picker.random = false;
    renderPicker();
  });
  $('imp-save').addEventListener('click', async () => {
    if (!validDraft()) return;
    $('imp-save').disabled = true;
    try {
      await api.rpc('imposter_set_impostors', { p_code: info.code, p_host_secret: info.secret, p_ids: [...picker.draft] });
      closePicker();
    } catch (error) {
      toast(error.message);
      renderPicker();
    }
    if (watcher) watcher.refresh();
  });

  // Dialog for å markere hvem som ble drept før avstemmingen. Navnet er ikke hemmelig, siden alle får se det.
  function renderKiller() {
    $('kill-modal').hidden = !killer.open;
    if (!killer.open || !state) return;
    $('kill-list').innerHTML = state.players
      .filter((player) => !player.eliminated)
      .map((player, index) => `<li><button type="button" class="row pick${killer.target === player.id ? ' imp' : ''}" style="--i:${index}" data-id="${esc(player.id)}">
        <div class="avatar">${avatarHtml(player)}</div>
        <div class="name"><span class="t">${esc(player.name)}</span></div>
        ${killer.target === player.id ? '<span class="pill imp">💀 Killed</span>' : ''}</button></li>`)
      .join('');
    $('kill-confirm').disabled = !killer.target;
  }

  function openKiller() {
    killer = { open: true, target: null };
    renderKiller();
  }

  function closeKiller() {
    killer = { open: false, target: null };
    $('kill-modal').hidden = true;
  }

  // Dialog for å hente en spiller tilbake.
  function renderReviver() {
    $('revive-modal').hidden = !reviver.open;
    if (!reviver.open || !state) return;
    $('revive-list').innerHTML = state.players
      .filter((player) => player.eliminated)
      .map((player, index) => `<li><button type="button" class="row pick${reviver.target === player.id ? ' imp' : ''}" style="--i:${index}" data-id="${esc(player.id)}">
        <div class="avatar">${avatarHtml(player)}</div>
        <div class="name"><span class="t">${esc(player.name)}</span></div>
        ${reviver.target === player.id ? '<span class="pill ok">💚 Back</span>' : ''}</button></li>`)
      .join('');
    $('revive-confirm').disabled = !reviver.target;
  }
  function openReviver() {
    reviver = { open: true, target: null };
    renderReviver();
  }
  function closeReviver() {
    reviver = { open: false, target: null };
    $('revive-modal').hidden = true;
  }
  $('revive-btn').addEventListener('click', openReviver);
  $('revive-cancel').addEventListener('click', closeReviver);
  $('revive-list').addEventListener('click', (event) => {
    const button = event.target.closest('.pick');
    if (!button) return;
    reviver.target = button.dataset.id;
    renderReviver();
  });
  $('revive-confirm').addEventListener('click', async () => {
    if (!reviver.target) return;
    $('revive-confirm').disabled = true;
    try {
      await api.rpc('imposter_revive_player', { p_code: info.code, p_host_secret: info.secret, p_player: reviver.target });
      closeReviver();
    } catch (error) {
      toast(error.message);
      renderReviver();
    }
    if (watcher) watcher.refresh();
  });

  $('kill-btn').addEventListener('click', openKiller);
  $('kill-cancel').addEventListener('click', closeKiller);
  $('kill-list').addEventListener('click', (event) => {
    const button = event.target.closest('.pick');
    if (!button) return;
    killer.target = button.dataset.id;
    renderKiller();
  });
  $('kill-confirm').addEventListener('click', async () => {
    if (!killer.target) return;
    $('kill-confirm').disabled = true;
    try {
      await api.rpc('imposter_kill_player', { p_code: info.code, p_host_secret: info.secret, p_player: killer.target });
      closeKiller();
    } catch (error) {
      toast(error.message);
      renderKiller();
    }
    if (watcher) watcher.refresh();
  });

  // Fjern en spiller fra lobbyen (for eksempel en som er med to ganger).
  $('players').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-remove]');
    if (!button || !state) return;
    const player = state.players.find((p) => p.id === button.dataset.remove);
    if (!player || !confirm(`Remove ${player.name} from the game?`)) return;
    try {
      await api.rpc('imposter_remove_player', { p_code: info.code, p_host_secret: info.secret, p_player: player.id });
    } catch (error) {
      toast(error.message);
    }
    if (watcher) watcher.refresh();
  });

  $('start-btn').addEventListener('click', () => act('imposter_start_game'));
  $('vote-btn').addEventListener('click', () => act('imposter_start_vote'));
  $('close-btn').addEventListener('click', () => act('imposter_close_vote'));
  $('duel-random-btn').addEventListener('click', () => act('imposter_duel_random'));
  $('night-btn').addEventListener('click', async () => {
    try {
      await api.rpc('imposter_start_night', { p_code: info.code, p_host_secret: info.secret, p_seconds: Number($('night-secs').value) });
    } catch (error) {
      toast(error.message);
    }
    if (watcher) watcher.refresh();
  });
  $('night-end-btn').addEventListener('click', () => act('imposter_close_night'));
  $('end-btn').addEventListener('click', () => {
    if (confirm('End the game for everyone?')) act('imposter_end_game');
  });
  $('again-btn').addEventListener('click', () => act('imposter_new_round'));
  $('new-btn').addEventListener('click', () => {
    clearCreds();
    showCreate();
  });

  fx.setupFullscreen($('fs-btn'));
  snd.setupButton($('snd-btn'));
  fx.keepAwake();
  showCreate();
  const saved = loadCreds();
  if (saved && api.isReady) adopt(saved.code, saved.secret);
})();
