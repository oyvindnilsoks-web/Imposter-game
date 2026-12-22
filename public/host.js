(() => {
  const STORE_KEY = 'imposter-host';
  const api = window.ImposterApi;
  const fx = window.ImposterFx;
  const snd = window.ImposterSound;
  const { t, list } = window.ImposterI18n;
  const { icon } = window.ImposterIcons;
  const $ = (id) => document.getElementById(id);

  let state = null;
  let photos = {}; // spillerens id -> bilde, delt live og aldri lagret
  let info = null; // { code, secret, joinUrl, qr }
  let watcher = null;
  let lastKey = '';
  let nightEnd = 0;
  let questEnd = 0; // når tiden til oppdraget er ute. Da skjer ingenting av seg selv.
  let taskEnd = 0; // når oppgaverunden eller avstemmingen slutter, på denne enhetens klokke
  let series = 0;
  let lastPhase = null; // for lyder ved fasebytte
  let lastCount = 0;
  let nightNo = 0;
  let closing = false;
  let picker = { open: false, shown: false, random: false, draft: new Set() }; // impostor-dialogen, skjult til læreren trykker Show
  let reviver = { open: false, target: null }; // dialogen for hvem som kommer tilbake
  let memory = {}; // det effektene trenger å huske fra forrige tilstand (potten og hvem som var ute)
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
    memory = {};
    closePicker();
    closeKiller();
    closeReviver();
    panel.render(null, 0);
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

  let rolesShown = false;
  let toastTimer;
  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
  }

  function setHero(eyebrow, title, sub) {
    $('hero-eyebrow').textContent = eyebrow;
    $('hero-title').textContent = title;
    $('hero-sub').textContent = sub;
  }

  function showCreate(error = '') {
    $('screen-create').hidden = false;
    $('screen-game').hidden = true;
    $('steps').hidden = true;
    setHero(t('Teacher view'), t('Create a game'), t('Students scan a QR code to join.'));
    $('setup-warn').hidden = api.isReady;
    $('create-btn').disabled = !api.isReady;
    $('create-error').textContent = error;
  }

  function makeQr(url) {
    const qr = window.qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    return qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true }).replace('fill="black"', 'fill="#1d1d1f"');
  }

  async function act(fn, args = {}) {
    let ok = true;
    try {
      await api.rpc(fn, { p_code: info.code, p_host_secret: info.secret, ...args });
    } catch (error) {
      ok = false;
      toast(error.message);
    }
    if (watcher) watcher.refresh();
    return ok;
  }

  // Oppdragene i langspillet
  const panel = window.ImposterQuestPanel.create({ call: act, toast, avatarHtml, startVote: () => act('imposter_start_vote') });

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
    const pills = [];
    const pill = (cls, text, name) => pills.push(`<span class="pill ${cls}">${name ? icon(name) : ''}${text}</span>`);
    if (state.phase === 'result' && result && player.id in result.counts) {
      const n = result.counts[player.id];
      bar = `<div class="bar" style="width:${(n / Math.max(1, ...Object.values(result.counts))) * 100}%"></div>`;
      pill(player.id === result.eliminatedId ? 'out' : 'soft', n === 1 ? t('{n} vote', { n }) : t('{n} votes', { n }));
      if (player.eliminated && player.role && !impostor) pill(player.role === 'impostor' ? 'imp' : 'soft', player.role === 'impostor' ? t('Impostor') : t('Crew'));
    } else if (player.eliminated) {
      pill('out', t('Out'));
      if (player.role && !impostor) pill(player.role === 'impostor' ? 'imp' : 'soft', player.role === 'impostor' ? t('Impostor') : t('Crew'));
    } else if (state.phase === 'voting' || state.phase === 'finale' || (state.phase === 'guess' && state.guess.open)) {
      if (player.voted) pill('ok', ['guess', 'finale'].includes(state.phase) ? t('Ready') : t('Voted'), 'check');
      else pill('soft', player.connected ? t('Thinking …') : t('Offline'));
    } else if (state.phase === 'task') {
      if (!player.connected) pill('soft', t('Offline'));
      else pill(player.taskOpen ? 'info' : 'soft', `${player.taskOpen ? t('Working') : t('Waiting')} · ${player.taskCount || 0}`);
    } else if (!player.connected) {
      pill('soft', t('Offline'));
    }
    if (impostor) pill('imp', t('Impostor'), 'mask');
    else if (!player.eliminated && (state.clueIds || []).includes(player.id)) pill('ok', t('Crew'), 'check');
    else if (!player.eliminated && (state.detectiveIds || []).includes(player.id)) pill('sus', t('Suspect'), 'detective');

    // Er mobilen gått tom, kan en ny enhet ta over plassen.
    if (player.rejoin) pill('info', t('Waiting for a new device'));
    const swap = !player.connected && !player.rejoin && player.rejoin !== undefined && !['lobby', 'over', 'ended'].includes(state.phase)
      ? `<button type="button" class="chip swap-btn" data-swap="${esc(player.id)}" aria-label="${esc(t('New device for {name}', { name: player.name }))}">${t('New device')}</button>` : '';
    const remove = !player.eliminated && !['over', 'ended'].includes(state.phase) ? `<button type="button" class="remove-btn" data-remove="${esc(player.id)}" aria-label="${esc(t('Remove {name}', { name: player.name }))}">${icon('x')}</button>` : '';
    return `<li class="${classes.join(' ')}" style="--i:${index}">${bar}
      <div class="avatar">${avatarHtml(player)}</div>
      <div class="name"><span class="t">${esc(player.name)}</span>${pills.length ? `<span class="pills">${pills.join('')}</span>` : ''}${votersOf(player)}</div>${swap}${remove}</li>`;
  }

  // Effekter når noe skjer live (på tavla). Første tegning, for eksempel etter en omlasting, spilles ikke av.
  const played = new Set();
  let effectsReady = false;
  function once(key, play) {
    if (played.has(key)) return;
    played.add(key);
    if (effectsReady) play();
  }

  function render() {
    if (!state || !info) return;
    // Ny runde med de samme spillerne: effektene og inngangsanimasjonene starter på nytt.
    if (state.series !== series) {
      series = state.series;
      played.clear();
      seen.clear();
      memory = {};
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

    // Rollene er skjult også for læreren, siden skjermen kan stå på storskjerm. De vises bare etter et trykk på
    // «Vis roller», og skjules igjen når fasen skifter. Tavla (/board) og elevene får aldri vite det.
    if (lastPhase !== phase) rolesShown = false;
    const showImpostors = impostorIds.length > 0 && (phase === 'over' || (rolesShown && phase !== 'lobby'));
    $('roles-btn').hidden = !impostorIds.length || ['lobby', 'over', 'ended'].includes(phase);
    $('roles-btn').innerHTML = `${icon('eye')}${rolesShown ? t('Hide roles') : t('Show roles')}`;
    $('roles-btn').setAttribute('aria-pressed', rolesShown);

    const validPick = impostorIds.length >= 1 && impostorIds.length < state.players.length - impostorIds.length;
    const enoughToStart = state.players.length >= state.minPlayers;
    const canVote = state.activeCount >= 2 && (phase !== 'ready' || validPick);

    const game = t('Game {code}', { code: state.code });
    const roundText = `${game} · ${t('Round {n}', { n: fx.roundNo(state) || 1 })}`;
    if (phase === 'lobby') setHero(game, t('Lobby'), t('Waiting for students to scan the QR code.'));
    else if (phase === 'ready') setHero(game, t('The game is on'), validPick ? t('Check your role. Keep it secret.') : t('Pick the impostors in secret.'));
    else if (phase === 'night') setHero(roundText, t('Night'), t('The impostors are choosing.'));
    else if (phase === 'task') setHero(roundText, t('Task round'), {
      english: t('The class solves English tasks on their phones.'), riddle: t('The class solves riddles on their phones.'), math: t('The class solves maths on their phones.'),
    }[state.task.category] || t('The class solves tasks on their phones.'));
    else if (phase === 'quest') setHero(roundText, {
      plan: t('Pick a mission'), run: t('The mission is on'), judge: t('Judge the mission'), talk: t('Round table'),
    }[state.quest.step], {
      plan: t('Take the time you need. The board says that a mission is coming.'), run: t('Nothing happens by itself when the time is up.'),
      judge: t('Only you see this.'), talk: t('The board shows if the mission was approved.'),
    }[state.quest.step]);
    else if (phase === 'finale') setHero(roundText, t('The finale'), t('Everyone who is left chooses on their phone.'));
    else if (phase === 'guess') setHero(roundText, t('Guess round'), state.guess.open ? t('Everyone says who they suspect.') : t('The board shows who thinks what.'));
    else if (phase === 'voting') setHero(roundText, state.inRunoff ? t('Runoff vote') : t('Talk & vote'), t('The vote is open.'));
    else if (phase === 'result') setHero(roundText, t('Result'), '');
    else if (phase === 'duel') setHero(game, t('Duel!'), t('Rock, paper, scissors. First to 3 wins!'));
    else if (phase === 'over') setHero(game, crewWon ? t('Crew wins!') : t('Impostors win!'), t('The game is over.'));
    else setHero(game, t('The game has ended'), t('Thanks for playing!'));

    // Hvem som er drept før denne avstemmingen
    const killed = state.players.filter((player) => (state.killedIds || []).includes(player.id));
    const note = ['ready', 'task', 'quest', 'voting', 'result'].includes(phase) ? fx.nightNote(state, killed) : '';
    $('kill-note').hidden = !note;
    $('kill-note').textContent = note;
    $('kill-note').classList.toggle('calm', !killed.length);
    fx.gameEffects({ state, killed, memory, live: effectsReady, once, avatarHtml, sfx: (name) => snd.sfx(name) });

    // Musikk følger fasen. Lyder ved fasebytte spilles bare live, ikke ved omlasting.
    snd.setMood({ lobby: 'day', ready: 'day', result: 'day', task: 'day', quest: 'day', finale: 'vote', guess: 'vote', night: 'night', voting: 'vote', duel: 'vote', over: state.winner === 'crew' ? 'win' : 'lose' }[phase] || null);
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
    $('qr-url').textContent = `${location.host}/?code=${info.code}`;

    // Tavlevisning: læreren kan styre fra mobil eller PC og vise spillet på prosjektoren uten knappene.
    const boardUrl = `${location.origin}/board?code=${info.code}&lang=${window.ImposterI18n.lang}`;
    $('board-link').hidden = phase === 'ended';
    $('video-link').hidden = phase !== 'lobby' && phase !== 'ready';
    $('board-link').href = boardUrl;
    $('board-url').textContent = `${location.host}/board?code=${info.code}`;

    // Det felles potten
    const showPot = Boolean(state.pot) && ['ready', 'night', 'task', 'quest', 'finale', 'guess', 'voting', 'result'].includes(phase);
    $('pot').hidden = !showPot;
    $('pot').innerHTML = showPot ? fx.shieldHtml(state) + fx.potHtml(state.pot) : '';

    // Resultat og vinner
    $('result-banner').hidden = phase !== 'result' && phase !== 'over' && phase !== 'night' && phase !== 'task';
    $('banner-clock').hidden = phase !== 'night' && phase !== 'task';
    if (phase === 'task') {
      $('banner-avatar').innerHTML = icon('pencil');
      $('banner-title').textContent = '';
      $('banner-text').textContent = '';
      tickClock();
    } else if (phase === 'night') {
      $('banner-avatar').innerHTML = icon('moon');
      $('banner-title').textContent = '';
      $('banner-text').textContent = '';
      tickClock();
    } else if (phase === 'result') {
      const out = result.eliminatedId ? byId.get(result.eliminatedId) : null;
      $('banner-avatar').innerHTML = out ? avatarHtml(out) : icon('tie');
      $('banner-title').textContent = out ? t('{name} is out!', { name: out.name }) : tied.length ? t('Tie!') : t('Tie');
      $('banner-text').textContent = out ? `${result.role ? `${result.role === 'impostor' ? t('Was an impostor') : t('Was crew')}. ` : ''}${t('Got the most votes ({n})', { n: result.counts[out.id] })}`
        : tied.length ? t('Next: a runoff vote between {names}.', { names: list(tied.map((player) => player.name)) })
          : t('Nobody was voted out this round.');
    } else if (phase === 'over') {
      $('banner-avatar').innerHTML = icon(crewWon ? 'trophy' : 'mask');
      $('banner-title').textContent = crewWon ? t('The crew wins!') : t('The impostors win!');
      $('banner-text').textContent = crewWon ? t('All the impostors are out.') : t('The impostors have taken over.');
    }

    panel.render(state, questEnd);

    // Duellen
    $('duel-box').hidden = phase !== 'duel';
    if (phase === 'duel') {
      const fresh = !$('duel-box').querySelector('.duel-arena');
      $('duel-box').innerHTML = `${fx.duelHtml(state, avatarHtml, { calm: !fresh })}`;
    } else {
      $('duel-box').innerHTML = '';
    }

    // Fremdrift under avstemming
    const guessing = phase === 'guess' && state.guess.open;
    const ending = phase === 'finale';
    $('vote-progress').hidden = phase !== 'voting' && !guessing && !ending;
    if (phase === 'voting' || guessing || ending) {
      $('vote-progress-text').textContent = t(guessing || ending ? '{n} of {total} have answered.' : '{n} of {total} have voted.', { n: state.voteCount, total: state.activeCount });
      $('vote-progress-bar').style.width = `${state.activeCount ? (state.voteCount / state.activeCount) * 100 : 0}%`;
    }

    // Spillerliste
    $('list-count').textContent = phase === 'lobby' || phase === 'ready'
      ? fx.joinedText(state.players)
      : t('{n} left of {total}', { n: state.activeCount, total: state.players.length });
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
    const nightReady = state.activeCount >= 3 && !runoff && !state.finale && (phase === 'result' || (phase === 'ready' && validPick));
    const voteReady = canVote && !nightReady && (!state.finale || runoff) && (['ready', 'result'].includes(phase) || (phase === 'guess' && !state.guess.open));
    $('vote-btn').hidden = !voteReady;
    $('vote-btn').textContent = runoff ? t('Vote again, tied players only') : t('Start vote');
    $('night-btn').textContent = t('Start round {n}', { n: fx.roundNo(state) + 1 });
    $('night-btn').disabled = !nightReady;
    // Mellom rundene ligger nivå og oppgavetyper under «Flere valg», så hovedknappen står alene.
    $('grade-pick').hidden = !['lobby', 'ready', 'result'].includes(phase);
    if (phase === 'result') {
      if (!$('more-box').contains($('grade-pick'))) $('more-box').querySelector('summary').after($('grade-pick'));
    } else if ($('more-box').contains($('grade-pick'))) $('start-btn').before($('grade-pick'));
    // Mangler «categories», er databasen eldre enn oppgavetypene og nivå 6 og 8.
    const categories = state.categories;
    for (const chip of $('grade-pick').querySelectorAll('[data-grade]')) {
      const on = Number(chip.dataset.grade) === state.grade;
      chip.classList.toggle('on', on);
      chip.setAttribute('aria-pressed', on);
      if (['6', '8'].includes(chip.dataset.grade)) chip.hidden = !categories;
    }
    $('category-pick').hidden = !categories;
    for (const chip of $('category-pick').querySelectorAll('[data-category]')) chip.setAttribute('aria-pressed', Boolean(categories && categories.includes(chip.dataset.category)));
    // Mangler «mode», er databasen eldre enn langspillet.
    $('mode-pick').hidden = phase !== 'lobby' || !state.mode;
    for (const chip of $('mode-pick').querySelectorAll('[data-mode]')) {
      const on = chip.dataset.mode === state.mode;
      chip.classList.toggle('on', on);
      chip.setAttribute('aria-pressed', on);
    }
    // Mangler «pairs», er databasen eldre enn valget.
    $('pairs-pick').hidden = phase !== 'lobby' || state.pairs === undefined;
    for (const chip of $('pairs-pick').querySelectorAll('[data-pairs]')) {
      const on = state.pairs === (chip.dataset.pairs === 'yes');
      chip.classList.toggle('on', on);
      chip.setAttribute('aria-pressed', on);
    }
    $('vote-btn').disabled = !canVote;
    $('close-btn').hidden = phase !== 'voting' && phase !== 'finale';
    $('close-btn').textContent = phase === 'finale' ? t('Go on without those who are missing') : t('Close the vote now');
    $('duel-random-btn').hidden = phase !== 'duel';
    $('imp-btn').hidden = phase !== 'ready';
    $('imp-btn').textContent = validPick ? t('Change impostors') : t('Pick impostors');
    $('imp-btn').classList.toggle('secondary', validPick);
    $('night-btn').hidden = !nightReady;
    $('night-secs-row').hidden = !nightReady;
    // Vil læreren videre med en gang, kan natten eller resten av oppgavetiden hoppes over.
    $('skip-btn').hidden = !(phase === 'task' || guessing || (nightReady && canVote) || (phase === 'quest' && state.quest.step === 'plan' && canVote));
    // Finalen i langspillet: hovedknappen når den er i gang, ellers under «Flere valg».
    const inFinale = Boolean(state.finale) && phase === 'result' && !runoff;
    $('finale-btn').hidden = state.mode !== 'long' || runoff || !(phase === 'result' || (phase === 'quest' && ['plan', 'talk'].includes(state.quest.step)));
    $('finale-btn').textContent = inFinale ? t('Ask again: end the game?') : t('Start the finale');
    $('finale-btn').classList.toggle('secondary', !inFinale);
    if (phase === 'result') $('again-btn').before($('finale-btn'));
    else $('end-btn').before($('finale-btn'));
    $('night-end-btn').hidden = phase !== 'night';
    $('revive-btn').hidden = !(['ready', 'result', 'duel', 'over'].includes(phase) && state.players.some((player) => player.eliminated));
    $('kill-btn').hidden = !((phase === 'ready' && validPick) || phase === 'result');
    $('end-btn').hidden = finished || phase === 'night' || phase === 'task';
    $('more-box').hidden = ['kill-btn', 'revive-btn', 'end-btn', 'night-end-btn', 'close-btn', 'skip-btn', 'finale-btn'].every((id) => $(id).hidden || !$('more-box').contains($(id)));
    $('again-btn').hidden = !finished;
    $('new-btn').hidden = !finished;

    const step = { finale: 'vote', lobby: 'lobby', ready: validPick ? 'night' : 'pick', night: 'night', task: 'task', quest: phase === 'quest' && state.quest.step === 'talk' ? 'vote' : 'task', guess: 'vote', voting: 'vote', result: 'result', duel: 'result', over: 'result', ended: 'result' }[phase];
    for (const li of $('steps').children) {
      li.classList.toggle('on', li.dataset.step === step);
      if (li.dataset.step === 'task') li.textContent = state.mode === 'long' ? t('Mission') : t('Task');
    }
    $('steps').hidden = finished;

    let hint = '';
    if (phase === 'lobby' && !enoughToStart) hint = t('You need at least {n} players to start. {have} joined.', { n: state.minPlayers, have: state.players.length });
    else if (phase === 'ready' && validPick) hint = t('Ask everyone to check their role in secret. They can not see it after the first night starts.');
    else if (phase === 'task') hint = t('Everyone works on their phone. The vote opens automatically.');
    else if (phase === 'quest') hint = { plan: t('You can also skip the mission and go straight to the vote, under More options.'), run: t('Walk around and watch. You do not need to know who the impostors are.'), judge: t('Judge only what the class made, not who you think is an impostor.'), talk: '' }[state.quest.step];
    else if (phase === 'guess') hint = state.guess.open ? t('Nobody goes out. The board shows the guesses when all have answered.')
      : t('Let some pupils say why. Then start the vote.');
    else if (phase === 'night') hint = state.mode === 'long' ? t('Keep quiet. The night lasts until the time is up, so nobody can tell if there are impostors left.') : t('Keep quiet. Tasks start when the impostors agree or time runs out.');
    else if (phase === 'voting') hint = state.inRunoff
      ? t('Vote again. Choose only from the tied players.')
      : t('Ask pairs to use the sentence on the board. Then vote. The vote closes automatically.');
    else if (phase === 'finale') hint = t('If everyone wants to end it, the game is over and the board shows the impostors. If not, there is one more vote.');
    else if (runoff) hint = t('Tie! Vote again before the next round.');
    else if (phase === 'result' && state.finale) hint = t('Talk about the result. Then ask again.');
    else if (phase === 'result' && nightReady) hint = t('Read the result together. Start the next round when everyone is ready.');
    else if (phase === 'duel') hint = t('The two players choose on their phones. Show the board so everyone can watch. If a phone is off, use the random button.');
    else if (phase === 'result' && !canVote) hint = t('Not enough players are left for another vote.');
    $('action-hint').textContent = hint;

    effectsReady = true;
    for (const key of pendingSeen) seen.add(key);
    pendingSeen = [];
  }

  // Nedtellingen går for seg selv. Når tiden er ute, går spillet videre (databasen gjør det også selv).
  function tickClock() {
    if (state && state.phase === 'guess' && state.guess.open && Date.now() > taskEnd && watcher) return watcher.refresh();
    if (!state || !['night', 'task'].includes(state.phase)) return;
    const left = Math.max(0, Math.ceil(((state.phase === 'night' ? nightEnd : taskEnd) - Date.now()) / 1000));
    $('banner-clock').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    $('banner-clock').classList.toggle('low', left <= 10);
    if (left > 0) return;
    if (state.phase === 'task') {
      if (watcher) watcher.refresh();
    } else if (!closing) {
      closing = true;
      act('imposter_close_night').finally(() => { closing = false; });
    }
  }
  setInterval(tickClock, 500);

  $('mode-pick').addEventListener('click', (event) => {
    const chip = event.target.closest('[data-mode]');
    if (chip && chip.dataset.mode !== state.mode) act('imposter_set_mode', { p_mode: chip.dataset.mode });
  });

  $('pairs-pick').addEventListener('click', async (event) => {
    const chip = event.target.closest('[data-pairs]');
    if (!chip) return;
    const pairs = chip.dataset.pairs === 'yes';
    if (pairs === state.pairs) return;
    try {
      await api.rpc('imposter_set_pairs', { p_code: info.code, p_host_secret: info.secret, p_pairs: pairs });
      if (state.players.length) toast(t('Players who have joined stay as they are.'));
    } catch (error) {
      toast(error.message);
    }
    if (watcher) watcher.refresh();
  });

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

  $('category-pick').addEventListener('click', async (event) => {
    const chip = event.target.closest('[data-category]');
    if (!chip || !state || !state.categories) return;
    const { category } = chip.dataset;
    const next = state.categories.includes(category) ? state.categories.filter((c) => c !== category) : [...state.categories, category];
    if (!next.length) return toast(t('Pick at least one kind of task.'));
    // Vises med en gang, så to raske trykk ikke bygger på en gammel liste.
    state = { ...state, categories: next };
    view();
    try {
      await api.rpc('imposter_set_categories', { p_code: info.code, p_host_secret: info.secret, p_categories: next });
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
        panel.setEnd(questEnd);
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
        showCreate(t('That game is gone. You can create a new one.'));
      },
    });
  }

  function adopt(code, secret) {
    // Språket følger med i QR-koden, så elevene får samme språk som læreren. De kan bytte selv.
    const joinUrl = `${location.origin}/?code=${code}&lang=${window.ImposterI18n.lang}`;
    info = { code, secret, joinUrl, qr: makeQr(joinUrl) };
    saveCreds();
    follow();
  }

  const wantsMode = () => $('create-mode').querySelector('input:checked').value;
  function showModeNote() {
    $('mode-note').textContent = wantsMode() === 'long'
      ? t('Practical missions for the whole class, and you approve them. From 60 minutes to a whole day.')
      : t('Short tasks on the phones. Fits in one lesson.');
  }
  $('create-mode').addEventListener('change', showModeNote);
  showModeNote();

  const wantsPairs = () => $('create-pairs').querySelector('input:checked').value === 'yes';
  function showPairsNote() {
    $('pairs-note').textContent = wantsPairs()
      ? t('Two students share one phone, one secret role and one vote. If one is left over, that student can play alone.')
      : t('Each student has their own phone and their own secret role.');
  }
  $('create-pairs').addEventListener('change', showPairsNote);
  showPairsNote();

  $('create-btn').addEventListener('click', async () => {
    $('create-btn').disabled = true;
    try {
      const secret = api.newSecret();
      const code = await api.rpc('imposter_create_game', { p_host_secret: secret });
      $('create-error').textContent = '';
      // Går dette galt, virker spillet likevel, og valget kan tas i lobbyen.
      await api.rpc('imposter_set_pairs', { p_code: code, p_host_secret: secret, p_pairs: wantsPairs() }).catch((error) => toast(error.message));
      if (wantsMode() === 'long') await api.rpc('imposter_set_mode', { p_code: code, p_host_secret: secret, p_mode: 'long' }).catch((error) => toast(error.message));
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
        ${marked ? `<span class="pill imp">${icon('mask')}${t('Impostor')}</span>` : ''}</button></li>`;
    }).join('');
    const count = picker.draft.size;
    // Tilfeldig trekning: 1 til 4, men alltid færre impostorer enn crew.
    $('imp-random-btns').innerHTML = [1, 2, 3, 4].map((n) => {
      const ok = n < state.players.length - n;
      const on = picker.random && count === n;
      return `<button type="button" class="chip${on ? ' on' : ''}" data-n="${n}" ${ok ? '' : 'disabled'}>${n}</button>`;
    }).join('');
    if (!picker.shown && picker.random && validDraft()) {
      $('imp-hint').textContent = t('{n} picked at random. Tap Save, or pick again.', { n: count });
    } else if (!picker.shown) $('imp-hint').textContent = '';
    else if (count === 0) $('imp-hint').textContent = t('Tap the players who are the impostors.');
    else if (validDraft()) $('imp-hint').textContent = t('{n} picked. Tap Save when you are done.', { n: count });
    else $('imp-hint').textContent = t('There must be more crew than impostors.');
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
        ${killer.target === player.id ? `<span class="pill imp">${t('Killed')}</span>` : ''}</button></li>`)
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
        ${reviver.target === player.id ? `<span class="pill ok">${icon('check')}</span>` : ''}</button></li>`)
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

  // Sier fra hvis spillet tar slutt når spilleren fjernes. Bare læreren ser dette.
  function removeWarning(player) {
    const impostorIds = state.impostorIds || [];
    if (['lobby', 'ready'].includes(state.phase) || !impostorIds.length) return '';
    // Er rollene skjult, skal ikke spørsmålet røpe dem.
    if (!rolesShown) return t('This can decide the game. Tap Show roles first if you want to check.');
    const left = state.players.filter((p) => !p.eliminated && p.id !== player.id);
    const impostors = left.filter((p) => impostorIds.includes(p.id)).length;
    const crew = left.length - impostors;
    if (!impostors) return t('Then the game is over, and the crew wins.');
    if (impostors === 1 && crew === 1) return t('Then the last two players go to a duel.');
    return impostors >= crew ? t('Then the game is over, and the impostors win.') : '';
  }

  // Fjern en spiller, i lobbyen eller midt i en runde (for eksempel når en enhet krøller seg).
  $('players').addEventListener('click', async (event) => {
    const swap = event.target.closest('[data-swap]');
    if (swap && state) {
      const player = state.players.find((p) => p.id === swap.dataset.swap);
      if (!player || !confirm(t('Open for a new device for {name}? Join with the same code and exactly the same name within 5 minutes. The role stays the same.', { name: player.name }))) return;
      return void act('imposter_allow_rejoin', { p_player: player.id });
    }
    const button = event.target.closest('[data-remove]');
    if (!button || !state) return;
    const player = state.players.find((p) => p.id === button.dataset.remove);
    if (!player) return;
    const text = [t('Remove {name} from the game?', { name: player.name })];
    if (state.phase !== 'lobby') text.push(t('The player can not come back in this game.'), removeWarning(player));
    if (!confirm(text.filter(Boolean).join('\n\n'))) return;
    try {
      await api.rpc('imposter_remove_player', { p_code: info.code, p_host_secret: info.secret, p_player: player.id });
    } catch (error) {
      toast(error.message);
    }
    if (watcher) watcher.refresh();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    closePicker();
    closeKiller();
    closeReviver();
    panel.closeModal();
  });

  $('roles-btn').addEventListener('click', () => {
    rolesShown = !rolesShown;
    render();
  });

  $('start-btn').addEventListener('click', () => act('imposter_start_game'));
  $('vote-btn').addEventListener('click', () => act('imposter_start_vote'));
  $('skip-btn').addEventListener('click', () => act('imposter_start_vote'));
  $('close-btn').addEventListener('click', () => act(state.phase === 'finale' ? 'imposter_close_finale' : 'imposter_close_vote'));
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
    if (confirm(t('End the game for everyone?'))) act('imposter_end_game');
  });
  $('finale-btn').addEventListener('click', () => {
    if ((state && state.finale) || confirm(t('Start the finale? Everyone who is left chooses: end the game, or vote one more out. There are no more nights or missions.'))) act('imposter_start_finale');
  });
  $('again-btn').addEventListener('click', () => act('imposter_new_round'));
  $('new-btn').addEventListener('click', () => {
    clearCreds();
    showCreate();
  });

  fx.setupFullscreen($('fs-btn'));
  window.ImposterI18n.setupButton($('lang-btn'));
  snd.setupButton($('snd-btn'));
  fx.keepAwake();
  showCreate();
  const saved = loadCreds();
  if (saved && api.isReady) adopt(saved.code, saved.secret);
})();
