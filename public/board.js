// Tavlevisningen (/board): viser et spill live på prosjektor eller TV.
// Tavla er bare tilskuer. Den sender aldri lærerens eller en elevs nøkkel, så databasen gir den bare
// det alle får vite: hvem som er med, hvem som er ute, antall stemmer og resultatet.
// Hvem som er impostor, kommer først når spillet er slutt.
(() => {
  const RECENT_KEY = 'imposter-board';
  const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{4}$/;
  // Keep one sentence on screen long enough for both partners to speak.
  function starter(grade, round) {
    const prompts = grade === 7
      ? ['I think it’s … because …', 'I agree with … because …', 'I trust … because …']
      : ['I think it’s …', 'I trust …', 'I agree with …'];
    return prompts[(round - 1) % prompts.length];
  }

  const api = window.ImposterApi;
  const fx = window.ImposterFx;
  const snd = window.ImposterSound;
  const stage = window.ImposterStage;
  const $ = (id) => document.getElementById(id);

  let code = null;
  let state = null;
  let photos = {};
  let watcher = null;
  let lastKey = '';
  let stageKey = '';
  let nightEnd = 0;
  let taskEnd = 0; // når oppgaverunden eller avstemmingen slutter
  let series = null;
  let lastPhase = null;
  let lastCount = 0;
  let lastVotes = 0;
  let lastPot = null;
  let lastOut = null;
  let effectsReady = false;
  const played = new Set();
  const seen = new Set();

  function esc(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const cleanCode = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

  function avatarHtml(player) {
    const photo = photos[player.id];
    return photo ? `<img src="${esc(photo)}" alt="">` : esc(player.avatar);
  }

  function makeQr(url) {
    const qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true }).replace('fill="black"', 'fill="#3A211B"');
  }

  // Sist viste koder, så læreren kan trykke seg tilbake til et spill.
  function recent() {
    try { return (JSON.parse(localStorage.getItem(RECENT_KEY)) || []).filter((c) => CODE_PATTERN.test(c)).slice(0, 5); } catch { return []; }
  }
  function remember(next) {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify([next, ...recent().filter((c) => c !== next)].slice(0, 5))); } catch { /* privat modus */ }
  }
  function forget(old) {
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent().filter((c) => c !== old))); } catch { /* privat modus */ }
  }

  // ---------------------------------------------------------------- Kodeinngang
  function showEnter(error = '') {
    if (watcher) watcher.stop();
    watcher = null;
    code = null;
    state = null;
    lastKey = '';
    stageKey = '';
    document.body.className = 'board-page day';
    $('board').hidden = true;
    $('enter').hidden = false;
    $('offline').hidden = true;
    $('enter-error').textContent = error || (api.isReady ? '' : api.NOT_SET_UP);
    const codes = recent();
    $('recent').hidden = !codes.length;
    $('recent').innerHTML = codes.length ? `<span>Recent:</span>${codes.map((c) => `<a href="?code=${c}" data-code="${c}">${c}</a>`).join('')}` : '';
    history.replaceState(null, '', location.pathname);
    $('enter-code').focus();
  }

  $('enter-code').addEventListener('input', (event) => {
    event.target.value = cleanCode(event.target.value);
    $('enter-error').textContent = '';
  });
  $('enter-form').addEventListener('submit', (event) => {
    event.preventDefault();
    snd.unlock();
    const next = cleanCode($('enter-code').value);
    if (!CODE_PATTERN.test(next)) {
      $('enter-error').textContent = 'The code has 4 letters or numbers, like K7PM.';
      return;
    }
    open(next);
  });
  $('recent').addEventListener('click', (event) => {
    const link = event.target.closest('[data-code]');
    if (!link) return;
    event.preventDefault();
    snd.unlock();
    open(link.dataset.code);
  });
  $('leave-btn').addEventListener('click', () => showEnter());

  // ---------------------------------------------------------------- Følg et spill
  function open(next) {
    if (watcher) watcher.stop();
    code = next;
    state = null;
    photos = {};
    lastKey = '';
    stageKey = '';
    series = null;
    effectsReady = false;
    played.clear();
    seen.clear();
    $('enter-btn').disabled = true;
    history.replaceState(null, '', `${location.pathname}?code=${code}`);

    let first = true;
    watcher = api.watchGame({ code, secret: null, hostSecret: null }, {
      onState(next) {
        if (first) {
          first = false;
          remember(code);
          $('enter').hidden = true;
          $('board').hidden = false;
          $('enter-btn').disabled = false;
          $('enter-code').value = '';
        }
        $('offline').hidden = true;
        if (next.night) {
          // Tiden telles ned her. Databasen avslutter natten selv når tiden er ute.
          nightEnd = Date.now() + next.night.endsIn * 1000;
          next = { ...next, night: { no: next.night.no } };
        }
        if (next.task) {
          taskEnd = Date.now() + next.task.endsIn * 1000;
          next = { ...next, task: { kind: next.task.kind, secondsLost: next.task.secondsLost } };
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
        forget(code);
        $('enter-btn').disabled = false;
        showEnter(first ? `We could not find a game with the code ${code}.` : 'This game is gone. Type the code of a new game.');
      },
    });

    // Gir beskjed om nettet er borte lenge, men tavla fortsetter å prøve.
    const startedAt = Date.now();
    clearInterval(open.check);
    open.check = setInterval(() => {
      if (!watcher || code !== next) return clearInterval(open.check);
      if (first && Date.now() - startedAt > 8000) {
        $('enter-btn').disabled = false;
        $('enter-error').textContent = 'No answer yet. Check the code and the internet connection.';
      }
    }, 1000);
  }

  // ---------------------------------------------------------------- Effekter (som på lærerskjermen)
  function once(key, play) {
    if (played.has(key)) return;
    played.add(key);
    if (effectsReady) play();
  }

  function playEffects(killed, byId) {
    const { phase, result } = state;
    for (const player of killed) {
      once(`kill-${player.id}`, () => {
        if (stage) stage.play('kill', { id: player.id });
        snd.sfx('kill');
        fx.kill({ avatar: avatarHtml(player), title: `${player.name} was killed` });
      });
    }
    if ((phase === 'result' || phase === 'duel' || phase === 'over') && result) {
      once(`result-${result.round}`, () => {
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
      once(`level${level}`, () => { snd.sfx(level === 1 ? 'clue' : 'level'); fx.banner(LEVEL_TEXT[level]()); });
    }
    if (effectsReady && lastPot && pot) {
      if (lastPot.shield && !pot.shield && !(state.nightResult && state.nightResult.shielded)) { snd.sfx('kill'); fx.banner('💥 The shield was broken!'); }
      if (pot.points < lastPot.points) fx.banner('🕳️ Someone stole points from the pot!');
    }
    lastPot = pot ? { shield: pot.shield, points: pot.points } : null;
    if (phase === 'voting' && state.doubleRound) once(`double-${state.round}`, () => { snd.sfx('vote'); fx.banner('⚖️ Double vote! Crew votes count twice.'); });
    if (['ready', 'task', 'result'].includes(phase) && state.nightResult && state.nightResult.shielded) {
      once(`shield-${state.nightResult.night}`, () => snd.sfx('shield') || fx.banner('🛡️ The shield saved someone!'));
    }
    if (phase === 'night') once(`night-${state.night.no}`, () => snd.sfx('night') || fx.banner('🌙 Night falls'));
    if (['ready', 'task', 'result'].includes(phase) && state.nightResult && !state.nightResult.killedId && !state.nightResult.shielded) {
      once(`morning-${state.nightResult.night}`, () => snd.sfx('morning') || fx.banner('☀️ Morning. Nobody was killed.'));
    }
    if (phase === 'task' && state.nightResult && state.nightResult.killedId) {
      const gone = state.players.find((player) => player.id === state.nightResult.killedId);
      once(`killed-${state.nightResult.night}`, () => snd.sfx('kill') || fx.banner(`💀 ${gone ? gone.name : 'Someone'} was killed in the night.`));
    }
    fx.duelEffects({ state, once, keyPrefix: '', avatarHtml, sound: (name) => snd.sfx(name) });
    if (phase === 'over') once('over', () => {
      const crew = state.winner === 'crew';
      fx.then(() => snd.sfx(crew ? 'fanfare' : 'lose'));
      fx.confetti({ dark: !crew });
      fx.winner({ crew, title: crew ? 'The crew wins!' : 'The impostors win!', text: crew ? 'All the impostors are out.' : 'The impostors fooled everyone!' });
    });
  }

  // ---------------------------------------------------------------- Scenene
  const nameList = (players) => {
    const names = players.map((player) => player.name);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] || '';
  };

  function killNote(killed) {
    if (!['ready', 'task', 'voting', 'result'].includes(state.phase)) return '';
    const quiet = Boolean(state.nightResult && !state.nightResult.killedId);
    const quietText = state.nightResult && state.nightResult.shielded ? '🛡️ The shield saved someone last night.' : '☀️ Nobody was killed last night.';
    if (killed.length) return `<div class="b-note">💀 ${esc(nameList(killed))} ${killed.length > 1 ? 'were' : 'was'} killed.${quiet ? ` ${quietText}` : ''}</div>`;
    return quiet ? `<div class="b-note">${quietText}</div>` : '';
  }

  function ring(count, total) {
    const r = 54;
    const length = 2 * Math.PI * r;
    const part = total ? Math.min(1, count / total) : 0;
    return `<div class="b-ring">
      <svg viewBox="0 0 120 120" aria-hidden="true"><circle class="track" cx="60" cy="60" r="${r}"/><circle class="fill" id="ring-fill" cx="60" cy="60" r="${r}" stroke-dasharray="${length}" stroke-dashoffset="${length * (1 - part)}"/></svg>
      <div class="b-ring-text"><b id="ring-count">${count}</b><span id="ring-total">of ${total} have voted</span></div>
    </div>`;
  }

  function stageHtml(byId, killed) {
    const { phase, result, round } = state;
    const joinUrl = `${location.origin}/?code=${state.code}`;
    switch (phase) {
      case 'lobby':
        return `<div class="b-scene">
          <h2 class="b-title">Scan to join!</h2>
          <div class="b-qr">${makeQr(joinUrl)}</div>
          <div class="b-code">${esc(state.code)}</div>
          <div class="b-url">${esc(joinUrl)}</div>
        </div>`;
      case 'ready':
        return `<div class="b-scene">
          ${killNote(killed)}
          <div class="b-big-emoji">🎭</div>
          <h2 class="b-title">${round === 0 ? 'Who is the impostor?' : 'Talk it over'}</h2>
          <p class="b-text">${round === 0
            ? 'When your teacher says so, hold the button on your phone to see your role. Keep it secret!'
            : 'Who do you trust? Say it in English before the next vote.'}</p>
        </div>`;
      case 'night':
        return `<div class="b-scene">
          <div class="b-moon">🌙</div>
          <h2 class="b-title">Night ${state.night ? state.night.no : ''}</h2>
          <div class="b-clock" id="clock">–:––</div>
          <p class="b-text">Heads down and keep quiet. The impostors are choosing.</p>
        </div>`;
      case 'task':
        return `<div class="b-scene">
          ${killNote(killed)}
          <div class="b-big-emoji">🧩</div>
          <h2 class="b-title" id="task-message" aria-live="polite">Task round</h2>
          <div class="b-clock" id="clock">–:––</div>
          <p class="b-text">Solve tasks on your phone to fill the team pot.</p>
        </div>`;
      case 'voting': {
        const runoff = state.inRunoff ? state.players.filter((player) => (state.candidateIds || []).includes(player.id)) : [];
        return `<div class="b-scene">
          ${killNote(killed)}
          <h2 class="b-title">${state.inRunoff ? 'Vote again!' : `Talk &amp; vote`}</h2>
          ${runoff.length ? `<div class="b-faces">${runoff.map((player) => `<div class="b-face"><div class="avatar big">${avatarHtml(player)}</div>${esc(player.name)}</div>`).join('<div class="b-face" style="align-self:center;font-size:2rem">VS</div>')}</div>` : ''}
          ${ring(state.voteCount, state.activeCount)}
          <div class="b-starter" id="starter">“${esc(starter(state.grade, round))}”</div>
          <p class="b-text">${state.inRunoff ? 'Pick one of these players.' : 'Talk to a partner. Then vote on your phone.'}</p>
        </div>`;
      }
      case 'result': {
        const out = result && result.eliminatedId ? byId.get(result.eliminatedId) : null;
        let tied = result && result.runoffIds ? state.players.filter((player) => result.runoffIds.includes(player.id) && !player.eliminated) : [];
        if (tied.length < 2) tied = [];
        const counts = Object.entries((result && result.counts) || {})
          .map(([id, n]) => ({ player: byId.get(id), n }))
          .filter((row) => row.player && row.n > 0)
          .sort((a, b) => b.n - a.n)
          .slice(0, 4);
        const max = Math.max(1, ...counts.map((row) => row.n));
        const bars = counts.map((row, i) => `<div class="b-bar${i === 0 && out ? ' top' : ''}">
            <div class="avatar">${avatarHtml(row.player)}</div>
            <div class="b-bar-track"><div class="b-bar-fill" style="width:${(row.n / max) * 100}%;animation-delay:${i * 120}ms"></div><div class="b-bar-name">${esc(row.player.name)}</div></div>
            <b>${row.n}</b></div>`).join('');
        const head = out
          ? `<div class="b-out-face"><div class="avatar">${avatarHtml(out)}</div></div><h2 class="b-title">${esc(out.name)} is out!</h2>`
          : tied.length
            ? `<div class="b-faces">${tied.map((player) => `<div class="b-face"><div class="avatar big">${avatarHtml(player)}</div>${esc(player.name)}</div>`).join('')}</div><h2 class="b-title">Tie! Runoff next</h2>`
            : '<div class="b-big-emoji">🤝</div><h2 class="b-title">Tie. Nobody is out.</h2>';
        return `<div class="b-scene">
          ${killNote(killed)}
          ${head}
          ${bars ? `<div class="b-bars">${bars}</div>` : ''}
        </div>`;
      }
      case 'duel':
        return `<div class="b-scene">
          <h2 class="b-title">⚔️ Duel!</h2>
          <p class="b-text">One impostor and one crew are left. Rock, paper, scissors on the phones!</p>
          ${fx.duelHtml(state, avatarHtml)}
        </div>`;
      case 'over': {
        const crew = state.winner === 'crew';
        const impostors = state.players.filter((player) => (state.impostorIds || []).includes(player.id));
        return `<div class="b-scene">
          <div class="b-big-emoji">${crew ? '🏆' : '🕵️'}</div>
          <h2 class="b-title b-winner">${crew ? 'The crew wins!' : 'The impostors win!'}</h2>
          ${state.duel && state.duel.winnerId ? `<div class="b-duel-note">⚔️ ${esc((byId.get(state.duel.winnerId) || {}).name || '')} won the duel ${Math.max(state.duel.scoreA, state.duel.scoreB)}–${Math.min(state.duel.scoreA, state.duel.scoreB)}!</div>` : ''}
          <p class="b-text">${impostors.length === 1 ? 'The impostor was' : 'The impostors were'} …</p>
          <div class="b-faces b-reveal">${impostors.map((player, i) => `<div class="b-face" style="--i:${i}"><div class="avatar">${avatarHtml(player)}</div>${esc(player.name)}</div>`).join('')}</div>
        </div>`;
      }
      default:
        return `<div class="b-scene">
          <div class="b-big-emoji">👋</div>
          <h2 class="b-title">Thanks for playing!</h2>
          <p class="b-text">The game has ended.</p>
        </div>`;
    }
  }

  // ---------------------------------------------------------------- Spillerne
  function tilesHtml() {
    const { phase, result } = state;
    const showImpostors = phase === 'over';
    const ordered = [...state.players].sort((a, b) => Number(a.eliminated) - Number(b.eliminated));
    return ordered.map((player, index) => {
      const key = `${state.series}:${player.id}`;
      const fresh = !seen.has(key);
      seen.add(key);
      const impostor = showImpostors && (state.impostorIds || []).includes(player.id);
      const classes = ['b-tile'];
      if (fresh) classes.push('fresh');
      if (player.eliminated && !impostor) classes.push('out');
      if (impostor) classes.push('imp');
      if (!player.connected && phase === 'lobby') classes.push('offline');
      let tag = '';
      if (!player.eliminated && phase === 'voting') tag = player.voted ? '<span class="tag ok">✓</span>' : '';
      else if (!player.eliminated && phase === 'task') tag = `<span class="tag${player.taskOpen ? '' : ' ok'}">${player.taskCount || 0}</span>`;
      else if (impostor) tag = '<span class="tag imp">🎭</span>';
      else if (phase === 'result' && result && result.counts && result.counts[player.id] > 0) {
        tag = `<span class="tag${player.id === result.eliminatedId ? ' out' : ''}">${result.counts[player.id]}</span>`;
      } else if (!player.eliminated && (state.clueIds || []).includes(player.id)) tag = '<span class="tag ok">✅ Crew</span>';
      else if (!player.eliminated && (state.detectiveIds || []).includes(player.id)) tag = '<span class="tag">🕵️</span>';
      return `<li class="${classes.join(' ')}" style="--i:${index}"><div class="avatar">${avatarHtml(player)}</div><div class="n">${esc(player.name)}</div>${tag}</li>`;
    }).join('');
  }

  // ---------------------------------------------------------------- Tegning
  const PHASE_LABEL = { duel: '⚔️ Duel', lobby: '👋 Lobby', ready: '🎭 Get ready', night: '🌙 Night', task: '🧩 Task round', voting: '🗳️ Voting', result: '📊 Result', over: '🏁 Game over', ended: '👋 Ended' };

  function render() {
    if (state.series !== series) {
      // Ny runde med de samme spillerne: effekter og inngangsanimasjoner starter på nytt.
      if (series !== null) { played.clear(); seen.clear(); }
      series = state.series;
      lastOut = null;
      lastPot = null;
    }
    const { phase } = state;
    const byId = new Map(state.players.map((player) => [player.id, player]));
    const killed = state.players.filter((player) => (state.killedIds || []).includes(player.id));

    const theme = phase === 'night' ? 'night' : phase === 'voting' ? 'vote' : phase === 'duel' ? 'duel' : phase === 'over' ? (state.winner === 'crew' ? 'win' : 'lose') : 'day';
    document.body.className = `board-page ${theme}`;

    // Fasestripe: klassen ser hvor vi er i rytmen Night, Task, Vote, Result
    const STEP_OF = { night: 0, task: 1, voting: 2, result: 3, duel: 3 };
    const stepNo = STEP_OF[phase];
    $('b-phase').classList.toggle('strip', stepNo !== undefined);
    $('b-phase').innerHTML = stepNo === undefined ? esc(PHASE_LABEL[phase] || phase)
      : ['🌙 Night', '✏️ Task', '🗳️ Vote', '📣 Result'].map((label, i) => `<b class="${i === stepNo ? 'on' : i < stepNo ? 'done' : ''}">${label}</b>`).join('<i>›</i>');
    $('b-round').hidden = !state.round || !['result', 'ready'].includes(phase);
    $('b-round').textContent = `Round ${state.round}`;
    $('b-game').textContent = state.code;
    $('b-game').hidden = phase === 'lobby';

    // Scenen tegnes bare på nytt når noe stort skjer, så animasjonene ikke starter om igjen.
    const runoffKey = state.inRunoff ? (state.candidateIds || []).join(',') : '';
    const photoKey = Object.keys(photos).sort().join(',');
    const nextStageKey = JSON.stringify([phase, state.round, state.series, state.result, state.winner, runoffKey, state.killedIds, state.nightResult, state.night, phase === 'over' ? state.impostorIds : null, photoKey, state.duel ? [state.duel.a, state.duel.b, state.duel.winnerId] : null]);
    if (nextStageKey !== stageKey) {
      stageKey = nextStageKey;
      $('stage').innerHTML = stageHtml(byId, killed);
      lastVotes = state.voteCount;
      tickNight();
    } else if (phase === 'duel') {
      // Bare arenaen oppdateres (hvem som har valgt, poengene), så inngangen ikke spilles på nytt.
      const arena = $('stage').querySelector('.duel-arena');
      if (arena) arena.outerHTML = fx.duelHtml(state, avatarHtml, { calm: true });
    } else if (phase === 'voting') {
      const total = state.activeCount;
      const length = 2 * Math.PI * 54;
      const fill = $('ring-fill');
      const count = $('ring-count');
      if (fill) fill.setAttribute('stroke-dashoffset', String(length * (1 - (total ? Math.min(1, state.voteCount / total) : 0))));
      if (count) {
        count.textContent = state.voteCount;
        if (state.voteCount > lastVotes) {
          count.classList.remove('bump');
          void count.offsetWidth; // starter animasjonen på nytt
          count.classList.add('bump');
        }
      }
      if ($('ring-total')) $('ring-total').textContent = `of ${total} have voted`;
      lastVotes = state.voteCount;
    }

    if (phase === 'task' && state.task.secondsLost) {
      $('task-message').textContent = `⏱ Sabotage! ${state.task.secondsLost} seconds lost`;
    }

    // Spillerne
    const count = state.players.length;
    $('b-count').textContent = phase === 'lobby' || phase === 'ready' ? `${count} joined` : `${state.activeCount} left of ${count}`;
    const grid = $('b-players');
    grid.innerHTML = tilesHtml();
    fitGrid();

    // Potten
    const showPot = Boolean(state.pot) && ['ready', 'night', 'voting', 'result'].includes(phase);
    $('b-pot').hidden = !showPot;
    $('b-pot').innerHTML = showPot ? fx.potHtml(state.pot) : '';

    // Noen er tilbake i spillet
    const outNow = new Set(state.players.filter((player) => player.eliminated).map((player) => player.id));
    if (effectsReady && lastOut) {
      const back = state.players.filter((player) => lastOut.has(player.id) && !outNow.has(player.id));
      if (back.length) {
        snd.sfx('revive');
        fx.banner(`💚 ${nameList(back)} ${back.length > 1 ? 'are' : 'is'} back!`);
      }
    }
    lastOut = outNow;
    playEffects(killed, byId);

    // Musikk og lyder ved fasebytte (bare live, ikke når tavla åpnes midt i et spill).
    snd.setMood({ lobby: 'day', ready: 'day', result: 'day', night: 'night', voting: 'vote', duel: 'vote', over: state.winner === 'crew' ? 'win' : 'lose' }[phase] || null);
    if (effectsReady) {
      if (phase === 'lobby' && count > lastCount) snd.sfx('join');
      if (lastPhase === 'lobby' && phase === 'ready') snd.sfx('start');
      if (lastPhase !== 'voting' && phase === 'voting') snd.sfx('vote');
    }
    lastPhase = phase;
    lastCount = count;
    effectsReady = true;
    if (stage) stage.update(state, photos);
  }

  // Spillerne skal alltid få plass uten scrolling: prøv større fliser først og gå ned til kompakte rader.
  const DENSITY = ['', 'dense', 'denser', 'list', 'list tight'];
  function fitGrid() {
    const grid = $('b-players');
    const count = grid.children.length;
    let level = count > 24 ? 2 : count > 12 ? 1 : 0;
    const apply = () => { grid.className = `b-grid ${DENSITY[level]}`.trim(); };
    apply();
    // På en smal skjerm (stablet visning) kan siden scrolle, så der trengs ingen tilpasning.
    if (window.matchMedia('(max-aspect-ratio: 1/1)').matches) return;
    while (level < DENSITY.length - 1 && grid.scrollHeight > grid.clientHeight + 1) {
      level++;
      apply();
    }
  }
  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(fitGrid, 150); });

  function view() {
    if (!state || !code) return;
    const photoKey = Object.entries(photos).map(([id, photo]) => `${id}:${photo.length}`).sort().join(',');
    const key = `${JSON.stringify(state)}|${photoKey}`;
    if (key === lastKey) return;
    lastKey = key;
    render();
  }

  function tickNight() {
    const clock = $('clock');
    if (!clock || !state || (state.phase !== 'night' && state.phase !== 'task')) return;
    const left = Math.max(0, Math.ceil(((state.phase === 'task' ? taskEnd : nightEnd) - Date.now()) / 1000));
    clock.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    clock.classList.toggle('low', left <= 10);
    // Når tiden er ute, spør vi straks, så morgenen kommer med en gang.
    if (left === 0 && watcher && !tickNight.asked) {
      tickNight.asked = true;
      watcher.refresh();
      setTimeout(() => { tickNight.asked = false; }, 2000);
    }
  }
  setInterval(tickNight, 500);

  // Viser «Reconnecting» hvis vi ikke har hørt noe på lenge.
  window.addEventListener('offline', () => { if (code) $('offline').hidden = false; });
  window.addEventListener('online', () => { $('offline').hidden = true; if (watcher) watcher.refresh(); });

  fx.setupFullscreen($('fs-btn'));
  snd.setupButton($('snd-btn'));
  if (stage) {
    stage.setupButton($('scene-btn'));
    stage.mount($('phaser'), $('stagewrap'));
  }
  fx.keepAwake();

  const fromUrl = cleanCode(new URLSearchParams(location.search).get('code'));
  if (api.isReady && CODE_PATTERN.test(fromUrl)) {
    $('enter-code').value = fromUrl;
    $('recent').hidden = true;
    open(fromUrl);
  } else {
    showEnter();
  }
})();
