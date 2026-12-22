// Tavlevisningen (/board): viser et spill live på prosjektor eller TV.
// Tavla er bare tilskuer. Den sender aldri lærerens eller en elevs nøkkel, så databasen gir den bare
// det alle får vite: hvem som er med, hvem som er ute, antall stemmer og resultatet.
// Hvem som er impostor, kommer først når spillet er slutt.
(() => {
  const RECENT_KEY = 'imposter-board';
  const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{4}$/;
  // Keep one sentence on screen long enough for both partners to speak.
  function starter(grade, round) {
    const prompts = grade >= 7
      ? ['I think it’s … because …', 'I agree with … because …', 'I trust … because …']
      : ['I think it’s …', 'I trust …', 'I agree with …'];
    return prompts[(round - 1) % prompts.length];
  }

  const api = window.ImposterApi;
  const fx = window.ImposterFx;
  const snd = window.ImposterSound;
  const stage = window.ImposterStage;
  const { t, list } = window.ImposterI18n;
  const { icon } = window.ImposterIcons;
  const $ = (id) => document.getElementById(id);

  let code = null;
  let state = null;
  let photos = {};
  let watcher = null;
  let lastKey = '';
  let stageKey = '';
  let nightEnd = 0;
  let taskEnd = 0; // når oppgaverunden eller avstemmingen slutter
  let questEnd = 0; // når tiden til oppdraget er ute
  let series = null;
  let lastPhase = null;
  let lastCount = 0;
  let lastVotes = 0;
  let memory = {}; // det effektene trenger å huske fra forrige tilstand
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
    return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true }).replace('fill="black"', 'fill="#1d1d1f"');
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
    document.body.className = 'board-page';
    $('board').hidden = true;
    $('enter').hidden = false;
    $('offline').hidden = true;
    $('enter-error').textContent = error || (api.isReady ? '' : api.NOT_SET_UP);
    const codes = recent();
    $('recent').hidden = !codes.length;
    $('recent').innerHTML = codes.length ? `<span>${t('Recent')}</span>${codes.map((c) => `<a href="?code=${c}" data-code="${c}">${c}</a>`).join('')}` : '';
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
      $('enter-error').textContent = t('The code has 4 letters or numbers, like K7PM.');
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
          next = { ...next, task: { kind: next.task.kind, category: next.task.category, night: next.task.night, sabotages: next.task.sabotages } };
        }
        if (next.quest) {
          questEnd = Date.now() + (next.quest.endsIn || 0) * 1000;
          const { endsIn, ...quest } = next.quest;
          next = { ...next, quest };
        }
        if (next.guess) {
          taskEnd = Date.now() + next.guess.endsIn * 1000;
          next = { ...next, guess: { open: next.guess.open, mine: next.guess.mine, list: next.guess.list } };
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
        showEnter(first ? t('We could not find a game with the code {code}.', { code }) : t('This game is gone. Type the code of a new game.'));
      },
    });

    // Gir beskjed om nettet er borte lenge, men tavla fortsetter å prøve.
    const startedAt = Date.now();
    clearInterval(open.check);
    open.check = setInterval(() => {
      if (!watcher || code !== next) return clearInterval(open.check);
      if (first && Date.now() - startedAt > 8000) {
        $('enter-btn').disabled = false;
        $('enter-error').textContent = t('No answer yet. Check the code and the internet connection.');
      }
    }, 1000);
  }

  // ---------------------------------------------------------------- Effekter (som på lærerskjermen)
  function once(key, play) {
    if (played.has(key)) return;
    played.add(key);
    if (effectsReady) play();
  }

  // ---------------------------------------------------------------- Scenene
  function killNote(killed) {
    const text = ['ready', 'task', 'quest', 'voting', 'result'].includes(state.phase) ? fx.nightNote(state, killed) : '';
    return text ? `<div class="b-note${killed.length ? '' : ' calm'}">${esc(text)}</div>` : '';
  }

  const face = (player) => `<div class="b-face"><div class="avatar">${avatarHtml(player)}</div>${esc(player.name)}</div>`;

  function ring(count, total) {
    const r = 54;
    const length = 2 * Math.PI * r;
    const part = total ? Math.min(1, count / total) : 0;
    const label = t(state.phase === 'guess' ? 'of {total} have answered' : 'of {total} have voted', { total });
    return `<div class="b-ring">
      <svg viewBox="0 0 120 120" aria-hidden="true"><circle class="track" cx="60" cy="60" r="${r}"/><circle class="fill" id="ring-fill" cx="60" cy="60" r="${r}" stroke-dasharray="${length}" stroke-dashoffset="${length * (1 - part)}"/></svg>
      <div class="b-ring-text"><b id="ring-count">${count}</b><span id="ring-total">${label}</span></div>
    </div>`;
  }

  // Langspillet: oppdraget og klokka. Tavla viser aldri hva læreren har trykket før resultatet er klart.
  function questHtml(killed) {
    const { quest } = state;
    if (quest.step === 'plan') {
      return `<div class="b-scene">
        ${killNote(killed)}
        <div class="b-icon">${icon('target')}</div>
        <h2 class="b-title">${t('A mission is coming')}</h2>
        <p class="b-text">${t('Check the secret message on your phone. Then talk: what happened last night?')}</p>
      </div>`;
    }
    if (quest.step === 'talk') {
      return `<div class="b-scene">
        <div class="b-verdict ${quest.approved ? 'yes' : 'no'}">${icon(quest.approved ? 'check' : 'x')}<div><b>${quest.approved ? t('Approved') : t('Not approved')}</b><span>${esc(quest.title)}</span></div></div>
        <h2 class="b-title">${t('Round table')}</h2>
        <p class="b-text">${t('Who helped? Who made it harder? Talk before you vote.')}</p>
        <div class="b-starter" lang="en">“I suspect … because in the mission …”</div>
      </div>`;
    }
    return `<div class="b-scene b-quest">
      <h2 class="b-title">${esc(quest.title)}</h2>
      ${quest.text ? `<p class="b-text b-quest-text">${esc(quest.text)}</p>` : ''}
      ${quest.done ? `<p class="b-text b-quest-done"><b>${t('To be approved:')}</b> ${esc(quest.done)}</p>` : ''}
      ${quest.step === 'run' ? '<div class="b-clock" id="clock">–:––</div>' : `<div class="b-quest-judge">${icon('eye')}${t('The teacher is judging')}</div>`}
      <p class="b-quest-rule">${icon('shield-check')}${t('Do not break anything, and do not do anything dangerous.')}</p>
    </div>`;
  }

  // Rollen til en som er stemt ut. En eldre database sender den ikke.
  const roleHtml = (role) => (role ? `<div class="b-role ${role === 'impostor' ? 'imp' : 'ok'}">${icon(role === 'impostor' ? 'mask' : 'user')}${role === 'impostor' ? t('Was an impostor') : t('Was crew')}</div>` : '');

  function stageHtml(byId, killed) {
    const { phase, result, round } = state;
    switch (phase) {
      case 'lobby':
        return `<div class="b-scene b-lobby">
          <div class="b-qr">${makeQr(`${location.origin}/?code=${state.code}&lang=${window.ImposterI18n.lang}`)}</div>
          <div class="b-lobby-text">
            <h2 class="b-title">${t('Scan to join')}</h2>
            <p class="b-text">${t('Alone, or two together on one phone.')}</p>
            <div class="b-code">${esc(state.code)}</div>
            <div class="b-url">${esc(location.host)}</div>
            <button type="button" class="b-video" data-video>${icon('play')}${t('Show the rules video')}</button>
          </div>
        </div>`;
      case 'ready':
        return `<div class="b-scene">
          ${killNote(killed)}
          <div class="b-icon">${icon('eye')}</div>
          <h2 class="b-title">${round === 0 ? t('Check your role') : t('Talk it over')}</h2>
          <p class="b-text">${round === 0
            ? t('Hold the button on your phone to see your role. You can not see it later!')
            : t('Who do you trust? Say it in English before the next vote.')}</p>
        </div>`;
      case 'night':
        return `<div class="b-scene">
          <h2 class="b-title">${t('Night {n}', { n: state.night ? state.night.no : '' })}</h2>
          <div class="b-clock" id="clock">–:––</div>
          <p class="b-text">${t('Heads down and keep quiet. The impostors are choosing.')}</p>
        </div>`;
      case 'task':
        return `<div class="b-scene b-task">
          <div><h2 class="b-title">${{
            english: t('Solve English tasks on your phone'), riddle: t('Solve riddles on your phone'), math: t('Solve maths on your phone'),
          }[state.task.category] || t('Solve tasks on your phone')}</h2>
          <p class="b-text" id="task-message">${esc(fx.nightNote(state, killed))}</p></div>
          <div class="b-clock" id="clock">–:––</div>
        </div>`;
      case 'quest':
        return questHtml(killed);
      case 'guess': {
        if (state.guess.open) {
          return `<div class="b-scene">
            <h2 class="b-title">${t('Who do you suspect?')}</h2>
            <div class="b-vote">${ring(state.voteCount, state.activeCount)}
            <div><div class="b-clock b-guess-clock" id="clock">–:––</div>
            <p class="b-text">${t('Guess on your phone. Nobody goes out now. Soon everyone sees who thinks what.')}</p></div></div>
          </div>`;
        }
        // Hvem tror hva: én rute per mistenkt, med dem som mistenker. Flest først.
        const groups = fx.guessGroups(state);
        const most = groups.length ? groups[0].voters.length : 0;
        return `<div class="b-scene b-guess">
          <div><h2 class="b-title">${t('Who thinks what?')}</h2>
          <p class="b-text">${t('These are only guesses. They can be wrong.')}</p></div>
          ${groups.length ? `<ul class="b-guess-list">${groups.map(({ player, voters }, i) => `<li class="${voters.length === most && most > 1 ? 'top' : ''}" style="--i:${i}">
            <div class="b-guess-head"><div class="avatar">${avatarHtml(player)}</div><b>${esc(player.name)}</b><span>${voters.length}</span></div>
            <p><small>${t('Suspected by')}</small> ${voters.map((voter) => `<span class="voter">${esc(voter.name)}</span>`).join('')}</p></li>`).join('')}</ul>` : `<p class="b-text">${t('Nobody guessed this time.')}</p>`}
          <div class="b-starter" lang="en">“I think it’s … because …”</div>
        </div>`;
      }
      case 'finale':
        return `<div class="b-scene">
          <h2 class="b-title">${t('The finale')}</h2>
          <p class="b-text">${t('Are all the impostors out? Choose on your phone: end the game, or vote one more out.')}</p>
          <div class="b-vote">${ring(state.voteCount, state.activeCount)}
          <p class="b-text">${t('Everyone must want to end it. If one impostor is still here, the impostors win.')}</p></div>
        </div>`;
      case 'voting': {
        const runoff = state.inRunoff ? state.players.filter((player) => (state.candidateIds || []).includes(player.id)) : [];
        return `<div class="b-scene">
          ${killNote(killed)}
          <h2 class="b-title">${state.inRunoff ? t('Vote again!') : t('Talk & vote')}</h2>
          ${state.finale && state.finale.end !== undefined && !state.inRunoff ? `<div class="b-note calm">${t('End the game: {n}. One more vote: {m}. So the game goes on!', { n: state.finale.end, m: state.finale.again })}</div>` : ''}
          ${runoff.length ? `<div class="b-faces">${runoff.map(face).join('')}</div>` : ''}
          <div class="b-vote">${ring(state.voteCount, state.activeCount)}
          <div><div class="b-starter" lang="en">“${esc(starter(state.grade, round))}”</div>
          <p class="b-text">${state.inRunoff ? t('Pick one of these players.') : t('Talk to a partner. Then vote on your phone.')}</p></div></div>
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
          ? `<div class="b-out-face"><div class="avatar">${avatarHtml(out)}</div></div><h2 class="b-title">${esc(t('{name} is out!', { name: out.name }))}</h2>${roleHtml(result.role)}`
          : tied.length
            ? `<div class="b-faces">${tied.map(face).join('')}</div><h2 class="b-title">${t('Tie! Runoff next')}</h2>`
            : `<div class="b-icon">${icon('tie')}</div><h2 class="b-title">${t('Tie. Nobody is out.')}</h2>`;
        return `<div class="b-scene">
          ${killNote(killed)}
          ${head}
          ${bars ? `<div class="b-bars">${bars}</div>` : ''}
        </div>`;
      }
      case 'duel':
        return `<div class="b-scene">
          <h2 class="b-title">${t('Duel!')}</h2>
          <p class="b-text">${t('One impostor and one crew are left. Rock, paper, scissors on the phones!')}</p>
          ${fx.duelHtml(state, avatarHtml)}
        </div>`;
      case 'over': {
        const crew = state.winner === 'crew';
        const impostors = state.players.filter((player) => (state.impostorIds || []).includes(player.id));
        return `<div class="b-scene">
          <div class="b-icon">${icon(crew ? 'trophy' : 'mask')}</div>
          <h2 class="b-title b-winner">${crew ? t('The crew wins!') : t('The impostors win!')}</h2>
          ${state.duel && state.duel.winnerId ? `<div class="b-duel-note">${esc(t('{name} won the duel {score}.', { name: (byId.get(state.duel.winnerId) || {}).name || '', score: `${Math.max(state.duel.scoreA, state.duel.scoreB)}–${Math.min(state.duel.scoreA, state.duel.scoreB)}` }))}</div>` : ''}
          <p class="b-text">${impostors.length === 1 ? t('The impostor was') : t('The impostors were')} …</p>
          <div class="b-faces b-reveal">${impostors.map((player, i) => `<div class="b-face" style="--i:${i}"><div class="avatar">${avatarHtml(player)}</div>${esc(player.name)}</div>`).join('')}</div>
        </div>`;
      }
      default:
        return `<div class="b-scene">
          <div class="b-icon">${icon('party')}</div>
          <h2 class="b-title">${t('Thanks for playing!')}</h2>
          <p class="b-text">${t('The game has ended.')}</p>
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
      const gone = player.eliminated && player.role;
      if (impostor) classes.push('imp');
      if (!player.connected && phase === 'lobby') classes.push('offline');
      let tag = '';
      if (!player.eliminated && (phase === 'voting' || (phase === 'guess' && state.guess.open) || phase === 'finale')) tag = player.voted ? `<span class="tag ok">${icon('check')}</span>` : '';
      else if (!player.eliminated && phase === 'task') tag = `<span class="tag${player.taskCount && !player.taskOpen ? ' ok' : ''}">${player.taskCount || 0}</span>`;
      else if (impostor) tag = `<span class="tag imp">${icon('mask')}</span>`;
      else if (phase === 'result' && result && result.counts && result.counts[player.id] > 0) {
        tag = `<span class="tag${player.id === result.eliminatedId ? ' out' : ''}">${result.counts[player.id]}</span>`;
      } else if (gone) tag = `<span class="tag${gone === 'impostor' ? ' imp' : ''}">${gone === 'impostor' ? t('Impostor') : t('Crew')}</span>`;
      else if (!player.eliminated && (state.clueIds || []).includes(player.id)) tag = `<span class="tag ok">${t('Crew')}</span>`;
      else if (!player.eliminated && (state.detectiveIds || []).includes(player.id)) tag = `<span class="tag sus">${icon('detective')}</span>`;
      return `<li class="${classes.join(' ')}" style="--i:${index}"><div class="avatar">${avatarHtml(player)}</div><div class="n">${esc(player.name)}</div>${tag}</li>`;
    }).join('');
  }

  // ---------------------------------------------------------------- Tegning
  const PHASE_LABEL = { duel: t('Duel'), lobby: t('Lobby'), ready: t('Get ready'), over: t('Game over'), ended: t('Ended') };
  const stepNames = () => [t('Night'), state.mode === 'long' ? t('Mission') : t('Task'), t('Vote'), t('Result')];

  function render() {
    if (state.series !== series) {
      // Ny runde med de samme spillerne: effekter og inngangsanimasjoner starter på nytt.
      if (series !== null) { played.clear(); seen.clear(); }
      series = state.series;
      memory = {};
    }
    const { phase } = state;
    const byId = new Map(state.players.map((player) => [player.id, player]));
    const killed = state.players.filter((player) => (state.killedIds || []).includes(player.id));

    const theme = phase === 'night' ? 'night' : phase === 'voting' || phase === 'guess' ? 'vote' : phase === 'duel' ? 'duel' : phase === 'over' ? (state.winner === 'crew' ? 'win' : 'lose') : '';
    document.body.className = `board-page ${theme}`;

    // Fasestripe: klassen ser hvor vi er i rytmen Night, Task, Vote, Result
    const STEP_OF = { finale: 2, night: 0, task: 1, quest: phase === 'quest' && state.quest.step === 'talk' ? 2 : 1, guess: 2, voting: 2, result: 3, duel: 3 };
    const stepNo = STEP_OF[phase];
    $('b-phase').classList.toggle('strip', stepNo !== undefined);
    $('b-phase').innerHTML = stepNo === undefined ? esc(PHASE_LABEL[phase] || phase)
      : stepNames().map((label, i) => `<b class="${i === stepNo ? 'on' : i < stepNo ? 'done' : ''}">${label}</b>`).join('');
    const roundNo = fx.roundNo(state);
    $('b-round').hidden = !roundNo || stepNo === undefined;
    $('b-round').textContent = t('Round {n}', { n: roundNo });
    $('b-game').textContent = state.code;
    $('b-game').hidden = phase === 'lobby';

    // Scenen tegnes bare på nytt når noe stort skjer, så animasjonene ikke starter om igjen.
    const runoffKey = state.inRunoff ? (state.candidateIds || []).join(',') : '';
    const photoKey = Object.keys(photos).sort().join(',');
    const nextStageKey = JSON.stringify([phase, state.round, state.series, state.result, state.winner, runoffKey, state.killedIds, state.nightResult, state.night, phase === 'over' ? state.impostorIds : null, photoKey, phase === 'guess' ? state.guess.list : null, state.quest, state.duel ? [state.duel.a, state.duel.b, state.duel.winnerId] : null]);
    if (nextStageKey !== stageKey) {
      stageKey = nextStageKey;
      $('stage').innerHTML = stageHtml(byId, killed);
      lastVotes = state.voteCount;
      tickNight();
    } else if (phase === 'duel') {
      // Bare arenaen oppdateres (hvem som har valgt, poengene), så inngangen ikke spilles på nytt.
      const arena = $('stage').querySelector('.duel-arena');
      if (arena) arena.outerHTML = fx.duelHtml(state, avatarHtml, { calm: true });
    } else if (phase === 'voting' || phase === 'guess') {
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
      if ($('ring-total')) $('ring-total').textContent = t(phase === 'guess' ? 'of {total} have answered' : 'of {total} have voted', { total });
      lastVotes = state.voteCount;
    }

    // Den siste sabotasjen blir stående på tavla, også etter at banneret er borte.
    const sabotages = (phase === 'task' && state.task.sabotages) || [];
    const last = fx.SABOTAGE[sabotages[sabotages.length - 1]];
    if (last) {
      $('task-message').className = 'b-text alert';
      $('task-message').innerHTML = `${icon(last[0])}${last[1]}`;
    }

    // Spillerne
    const count = state.players.length;
    $('b-count').textContent = phase === 'lobby' || phase === 'ready' ? fx.joinedText(state.players) : t('{n} left of {total}', { n: state.activeCount, total: count });
    const grid = $('b-players');
    grid.innerHTML = tilesHtml();

    // Skjoldet og fellespotten nederst
    const showPot = Boolean(state.pot) && ['ready', 'night', 'task', 'quest', 'finale', 'guess', 'voting', 'result'].includes(phase);
    const shield = showPot ? fx.shieldHtml(state) : '';
    $('b-foot').hidden = !showPot;
    $('b-shield').innerHTML = shield;
    $('b-shield').hidden = !shield;
    $('b-pot').innerHTML = showPot ? fx.potHtml(state.pot) : '';
    // Etter bunnfeltet, for det tar av høyden.
    fitGrid();
    fitGuess();

    fx.gameEffects({
      state, killed, memory, live: effectsReady, once, avatarHtml,
      sfx: (name) => snd.sfx(name),
      onKill: (player) => { if (stage) stage.play('kill', { id: player.id }); },
    });

    // Musikk og lyder ved fasebytte (bare live, ikke når tavla åpnes midt i et spill).
    snd.setMood({ lobby: 'day', ready: 'day', result: 'day', quest: 'day', finale: 'vote', night: 'night', guess: 'vote', voting: 'vote', duel: 'vote', over: state.winner === 'crew' ? 'win' : 'lose' }[phase] || null);
    if (effectsReady) {
      if (phase === 'lobby' && count > lastCount) snd.sfx('join');
      if (lastPhase === 'lobby' && phase === 'ready') snd.sfx('start');
      if (lastPhase !== 'voting' && phase === 'voting') snd.sfx('vote');
    }
    // Regelvideoen viker når runden går videre, så ingen går glipp av natten.
    if (lastPhase && lastPhase !== phase && phase !== 'ready') window.ImposterVideo.close();
    lastPhase = phase;
    lastCount = count;
    effectsReady = true;
    if (stage) stage.update(state, photos);
    fitGuess(); // scenen setter hvor mye plass dyrene tar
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
  // Oversikten i mistankerunden vises så stort som mulig, og mindre når mange er mistenkt.
  function fitGuess() {
    const quest = $('stage').querySelector('.b-quest');
    if (quest) {
      const style = getComputedStyle($('stage'));
      const room = $('stagewrap').clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      for (const size of ['', 'small', 'small tiny', 'small tiny line']) {
        quest.className = `b-scene b-quest ${size}`;
        if (quest.scrollHeight <= room) return;
      }
      return;
    }
    const scene = $('stage').querySelector('.b-guess');
    if (!scene) return;
    for (const size of ['', 'small', 'small tiny', 'small tiny line']) {
      scene.className = `b-scene b-guess ${size}`;
      if (scene.scrollHeight <= $('stagewrap').clientHeight - 2 * parseFloat(getComputedStyle($('stage')).paddingTop)) return;
    }
  }

  let resizeTimer;
  window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { fitGrid(); fitGuess(); }, 150); });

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
    if (!clock || !state || !['night', 'task', 'guess', 'quest'].includes(state.phase)) return;
    if (state.phase === 'quest') {
      // Oppdraget går ikke videre av seg selv, så her trengs ingen ny henting når tiden er ute.
      const rest = Math.max(0, Math.ceil((questEnd - Date.now()) / 1000));
      clock.textContent = fx.clock(rest);
      clock.classList.toggle('low', rest <= 10);
      return;
    }
    const left = Math.max(0, Math.ceil(((state.phase === 'night' ? nightEnd : taskEnd) - Date.now()) / 1000));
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
  window.ImposterI18n.setupButton($('lang-btn'));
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
