(() => {
  const STORE_KEY = 'imposter-player';
  const PHOTO_KEY = 'imposter-photo';
  const api = window.ImposterApi;
  const fx = window.ImposterFx;
  const { t, list, lang } = window.ImposterI18n;
  const { icon } = window.ImposterIcons;
  const $ = (id) => document.getElementById(id);
  const SCREENS = ['join', 'wait', 'vote', 'night', 'task', 'hangman', 'arcade', 'duel', 'result'];

  let state = null; // tilstanden fra databasen
  let photos = {}; // spillerens id -> bilde, delt live og aldri lagret
  let selected = null;
  let questEnd = 0; // når tiden til oppdraget er ute. Da skjer ingenting av seg selv.
  let taskEnd = 0; // når oppgaverunden eller avstemmingen slutter, på denne enhetens klokke
  let taskAutoDone = false; // oppgaveskjermen er åpnet av seg selv i denne runden
  let nightEnd = 0; // når natten slutter, målt på denne enhetens klokke
  let nightMax = 1; // lengste gjenstående tid vi har sett i natten, til fremdriftsstolpen
  let nightNo = 0;
  let series = 0;
  let memory = {}; // det effektene trenger å huske fra forrige tilstand (potten og hvem som var ute)
  let freezeEnd = 0; // sabotasjen Freeze: ingen kan svare før dette
  let taskOpen = false; // oppgaveskjermen er åpen
  let task = null; // oppgaven som vises
  let built = []; // ordene eleven har trykket inn (setninger)
  let answering = false;
  let holding = false;
  let hangmanOpen = false;
  let arcadeOpen = false; // et av de andre arkadespillene er åpent
  // Duellen
  let duelRounds = -1;
  let duelLockUntil = 0;
  let duelSending = false;
  let duelTimer = null;
  const arcade = window.ImposterArcade;
  let suspectPick = null; // crew: den du mistenker i natt (bare lokalt, sendes aldri)
  let usedIndexes = []; // hvilke ordknapper som er brukt, i samme rekkefølge som built
  let watcher = null;
  let lastKey = '';
  const seen = new Set();
  let pendingSeen = [];
  let session = loadSession(); // { code, secret, name, playerId } når jeg er med i et spill
  let myPhoto = loadPhoto(); // mitt eget bilde, bare i denne nettleserøkten

  function loadSession() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || null; } catch { return null; }
  }
  function saveSession() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(session)); } catch { /* privat modus */ }
  }
  function clearSession() {
    session = null;
    try { localStorage.removeItem(STORE_KEY); } catch { /* privat modus */ }
  }
  function loadPhoto() {
    try {
      const value = sessionStorage.getItem(PHOTO_KEY);
      return api.isPhoto(value) ? value : null;
    } catch {
      return null;
    }
  }
  function savePhoto(value) {
    try { sessionStorage.setItem(PHOTO_KEY, value); } catch { /* privat modus */ }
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

  function show(name) {
    for (const screen of SCREENS) $(`screen-${screen}`).hidden = screen !== name;
  }

  function setHero(mood, eyebrow, title, sub) {
    document.body.classList.toggle('night', mood === 'night');
    $('hero-eyebrow').textContent = eyebrow;
    $('hero-title').textContent = title;
    $('hero-sub').textContent = sub;
  }

  function showJoin(error = '') {
    $('out-note').hidden = true;
    $('ghost-box').hidden = true;
    hangmanOpen = false;
    arcadeOpen = false;
    arcade.stop();
    $('role-bar').hidden = true;
    document.body.classList.remove('has-peek');
    hideRole();
    closeSecret();
    $('pot').hidden = true;
    $('kill-note').hidden = true;
    $('task-btn').hidden = true;
    memory = {};
    if (watcher) watcher.stop();
    watcher = null;
    state = null;
    photos = {};
    lastKey = '';
    selected = null;
    setHero('', t('Join with a code'), t('Join the game'), t('Scan the QR code from your teacher, or type the game code.'));
    show('join');
    $('join-btn').disabled = !api.isReady;
    $('join-error').textContent = api.isReady ? error : api.NOT_SET_UP;
  }

  // Rader som vises for første gang i en fase eller runde får en liten inngangsanimasjon.
  function isFresh(list, id) {
    const key = `${list}:${state.phase}:${state.round}:${id}`;
    if (seen.has(key)) return false;
    pendingSeen.push(key);
    return true;
  }

  const isClue = (player) => Boolean(state.clueIds && state.clueIds.includes(player.id) && !player.eliminated);
  const isDetective = (player) => Boolean(state.detectiveIds && state.detectiveIds.includes(player.id) && !player.eliminated && !isClue(player));
  const susPill = `<span class="pill sus">${icon('detective')}${t('Suspect')}</span>`;
  const cluePill = `<span class="pill ok">${icon('check')}${t('Crew')}</span>`;
  const isImpostor = (player) => Boolean(state.impostorIds && state.impostorIds.includes(player.id));

  function playerRow(player, index, extra = {}) {
    const classes = ['row'];
    if (isFresh(extra.list || 'rows', player.id)) classes.push('fresh');
    if (player.id === state.meId) classes.push('me');
    if (player.eliminated) classes.push('out');
    if (isImpostor(player)) classes.push('imp');
    if (!player.connected && state.phase === 'lobby') classes.push('offline');
    const pill = extra.pill || (isImpostor(player) ? `<span class="pill imp">${icon('mask')}${t('Impostor')}</span>` : player.eliminated && player.role ? `<span class="pill ${player.role === 'impostor' ? 'imp' : 'soft'}">${player.role === 'impostor' ? t('Impostor') : t('Crew')}</span>` : isClue(player) ? cluePill : isDetective(player) ? susPill : '');
    return `<li class="${classes.join(' ')}" style="--i:${index}">
      ${extra.bar ? `<div class="bar" style="width:${extra.bar}%"></div>` : ''}
      <div class="avatar">${avatarHtml(player)}</div>
      <div class="name"><span class="t">${esc(player.name)}</span>${player.id === state.meId ? `<small>${t('You')}</small>` : ''}${extra.below || ''}</div>
      ${pill}
    </li>`;
  }

  // Når spillet får en ny fase (som duellen) mens en elev har siden åpen, kjenner ikke
  // den gamle koden fasen. Da lastes siden på nytt, høyst én gang per minutt.
  function reloadForNewVersion(phase) {
    const key = 'imposter-reloaded';
    try {
      const last = Number(sessionStorage.getItem(key) || 0);
      if (Date.now() - last < 60000) return false;
      sessionStorage.setItem(key, String(Date.now()));
    } catch {
      return false;
    }
    console.info('Unknown phase, loading the newest version:', phase);
    location.reload();
    return true;
  }

  // avatar er ferdig HTML: enten et bilde/emoji fra avatarHtml, eller et ikon.
  function showWait({ avatar, title, text, progress, rows, count, photoButton }) {
    show('wait');
    $('wait-avatar').innerHTML = avatar;
    $('wait-title').textContent = title;
    $('wait-text').textContent = text;
    // Eleven kan legge til eller bytte bilde mens hen venter (der avataren er hens egen).
    $('wait-photo-btn').hidden = !photoButton;
    $('wait-photo-btn').innerHTML = `${icon('camera')}${myPhoto ? t('Change photo') : t('Add a photo')}`;

    $('wait-progress').hidden = progress == null;
    if (progress != null) $('wait-progress-bar').style.width = `${progress}%`;

    $('wait-list-wrap').hidden = !rows;
    if (rows) {
      $('wait-count').textContent = count || fx.joinedText(state.players);
      // De som er igjen ligger øverst.
      const ordered = [...state.players].sort((a, b) => Number(a.eliminated) - Number(b.eliminated));
      $('wait-list').innerHTML = ordered.map((player, index) => playerRow(player, index, { list: rows })).join('');
    }
  }

  function renderVote(self) {
    show('vote');
    // Har de lojale tjent skjoldet, velger alle først hvem det skal beskytte. Så kommer den vanlige avstemningen.
    const shield = Boolean(state.shieldOpen);
    const guess = state.phase === 'guess';
    const candidates = state.players.filter((player) => (
      !player.eliminated
      && player.id !== self.id
      && (shield || guess || !state.candidateIds || state.candidateIds.includes(player.id))
    ));
    if (!candidates.some((player) => player.id === selected)) selected = null;

    $('vote-title').textContent = shield ? t('Who should the shield protect?') : guess ? t('Who do you suspect?') : state.inRunoff ? t('Vote again') : t('Who is the impostor?');
    $('vote-btn').textContent = shield ? t('Give the shield') : guess ? t('Send my guess') : t('Vote');
    $('vote-lead').textContent = shield ? t('The player with the most votes is safe tonight. Only they get to know.') : guess ? t('Nobody goes out now. Afterwards the board shows what everyone thinks.') : state.inRunoff
      ? t('It’s a tie. Pick one of these players.')
      : state.doubleRound
        ? t('Double vote! The crew votes count twice this round.')
        : fx.isPair(self)
          ? t('Agree on one name together. Then tap it and vote.')
          : t('Talk to a partner. Then tap a name and vote.');

    $('vote-list').innerHTML = candidates
      .map((player, index) => `<li><button class="row choice${isFresh(shield ? 'shield' : guess ? 'guess' : 'vote', player.id) ? ' fresh' : ''}${player.id === selected ? ' selected' : ''}" style="--i:${index}" data-id="${esc(player.id)}">
        <div class="avatar">${avatarHtml(player)}</div>
        <div class="name">${esc(player.name)}</div>
        ${isClue(player) ? cluePill : isDetective(player) ? susPill : ''}
        <span class="radio"></span>
      </button></li>`)
      .join('');
    $('vote-btn').disabled = !selected;
  }

  // Vote reveal (nivå 5): hvem som stemte på hvem i runden som er ferdig.
  function votersOf(player) {
    if (!state.votes) return '';
    const byId = new Map(state.players.map((p) => [p.id, p]));
    const chips = state.votes
      .filter((vote) => vote.targetId === player.id)
      .map((vote) => byId.get(vote.voterId))
      .filter(Boolean)
      .map((voter) => `<span class="voter"><span class="avatar">${avatarHtml(voter)}</span>${esc(voter.name)}</span>`)
      .join('');
    return chips ? `<small class="voters">${chips}</small>` : '';
  }

  function renderResult(self) {
    show('result');
    const { result } = state;
    const byId = new Map(state.players.map((player) => [player.id, player]));
    const out = result.eliminatedId ? byId.get(result.eliminatedId) : null;
    // I rekkefølgen spillerne ble med, så teksten alltid er lik for alle.
    const tied = state.players.filter((player) => (result.runoffIds || []).includes(player.id));

    $('result-status').className = `status card${out && out.id === self.id ? ' alert' : ''}`;
    if (out) {
      const me = out.id === self.id;
      $('result-avatar').innerHTML = avatarHtml(out);
      $('result-title').textContent = me ? t('You are out!') : t('{name} is out!', { name: out.name });
      $('result-text').textContent = me ? t('You got the most votes and are out of the game.') : t('Most votes. Waiting for the next round.');
      const bad = result.role === 'impostor';
      $('result-role').innerHTML = result.role ? `<span class="role-tag ${bad ? 'imp' : 'ok'}">${icon(bad ? 'mask' : 'user')}${bad ? t('Was an impostor') : t('Was crew')}</span>` : '';
    } else {
      $('result-role').innerHTML = '';
      $('result-avatar').innerHTML = icon('tie');
      $('result-title').textContent = tied.length ? t('Tie!') : t('Tie');
      $('result-text').textContent = tied.length
        ? t('Next: a runoff vote between {names}.', { names: list(tied.map((player) => player.name)) })
        : t('Nobody was voted out this round.');
    }

    $('result-round').textContent = t('Round {n}', { n: fx.roundNo(state) || result.round });
    const max = Math.max(1, ...Object.values(result.counts));
    $('result-list').innerHTML = state.players
      .filter((player) => player.id in result.counts)
      .sort((a, b) => result.counts[b.id] - result.counts[a.id])
      .map((player, index) => playerRow(player, index, {
        list: 'result',
        bar: (result.counts[player.id] / max) * 100,
        pill: `<span class="pill${player.id === result.eliminatedId ? ' out' : ' soft'}">${result.counts[player.id]}</span>`,
        below: votersOf(player),
      }))
      .join('');
  }

  // Oppdrag og kort for impostorene. Bare impostorer ser natt-skjermen, så dette er privat.
  const MISSIONS = {
    vote_hit: t('Vote for a crew member who then gets voted out.'),
    night_kill: t('Pick the player who is killed in the night.'),
    survive: t('Stay in the game for 2 votes.'),
  };
  const CARDS = {
    double_kill: [t('Double kill'), t('The next night kill takes two players.')],
    break_shield: [t('Break shield'), t("Removes the crew's shield.")],
    steal: [t('Steal points'), t('Takes points from the team pot.')],
  };

  function teamText(mates) {
    const byId = new Map(state.players.map((player) => [player.id, player]));
    const names = (mates || []).map((id) => (byId.get(id) || {}).name).filter(Boolean);
    return names.length ? t('Your team: {names}', { names: list(names) }) : t('You are the only impostor.');
  }

  // Samme oppbygning for crew og impostorer, så skjermene ligner på avstand.
  function missionHtml({ title, text, percent, note, button = '' }) {
    return `<strong>${title}</strong><div class="mission-text">${text}</div>${percent == null ? '' : `<div class="progress"><div style="width:${percent}%"></div></div>`}<p>${note}</p>${button}`;
  }

  function renderMission() {
    const { mission, card } = state;
    $('mission-box').hidden = false;
    if (card) {
      const [title, text] = CARDS[card] || [card, ''];
      $('mission-box').innerHTML = missionHtml({ title: t('Your card'), text: esc(title), note: esc(text), button: `<button type="button" class="btn" id="card-btn">${t('Use it now')}</button>` });
    } else if (mission) {
      $('mission-box').innerHTML = missionHtml({
        title: t('Your secret mission'), text: esc(MISSIONS[mission.type] || mission.type),
        percent: (mission.progress / mission.goal) * 100,
        note: t('{n} of {total}. Finish it to get a card.', { n: mission.progress, total: mission.goal }),
      });
    } else {
      $('mission-box').innerHTML = missionHtml({ title: t('Your secret mission'), text: t('Waiting for a new mission.'), note: '' });
    }
  }

  // To valg over lista om natten i langspillet. Lojale har også to, så skjermene ligner på avstand.
  let temptOn = false;
  function drawNightKind(names, second, locked) {
    const box = $('night-kind');
    box.hidden = state.mode !== 'long';
    box.innerHTML = names.map((name, i) => `<button type="button" data-kind="${i}" class="${Boolean(i) === second ? 'on' : ''}" aria-pressed="${Boolean(i) === second}" ${i && locked ? 'disabled' : ''}>${name}</button>`).join('');
  }

  function renderNight(self) {
    show('night');
    const mates = new Set(state.mates || []);
    const picks = state.nightPicks || {};
    const byId = new Map(state.players.map((player) => [player.id, player]));
    const targets = state.players.filter((player) => !player.eliminated && player.id !== self.id && !mates.has(player.id));

    // Hvem har valgt hvem. De som har fått flest valg ligger øverst, ellers i den vanlige rekkefølgen.
    const pickers = new Map(); // mål -> impostorene som har valgt det
    for (const [impostor, target] of Object.entries(picks)) {
      if (!pickers.has(target)) pickers.set(target, []);
      pickers.get(target).push(impostor);
    }
    // I langspillet kan forræderne også friste en lojal. Da må de være enige om både hvem og hva.
    const tempts = new Set(state.nightTempts || []);
    const kindVotes = (player, tempt) => (pickers.get(player.id) || []).filter((id) => tempts.has(id) === tempt).length;
    const votesFor = (player) => Math.max(kindVotes(player, false), kindVotes(player, true));
    const picked = Boolean(picks[self.id]);
    if (!state.canTempt) temptOn = false;
    else if (picked) temptOn = tempts.has(self.id);
    drawNightKind([t('Kill'), t('Tempt')], temptOn, !state.canTempt);
    const order = new Map(targets.map((player, index) => [player.id, index]));
    const sorted = [...targets].sort((a, b) => votesFor(b) - votesFor(a) || order.get(a.id) - order.get(b.id));

    // Hvor mange som må være enige: mer enn halvparten av impostorene som er med.
    const alive = 1 + (state.mates || []).filter((id) => byId.get(id) && !byId.get(id).eliminated).length;
    const need = Math.floor(alive / 2) + 1;
    const top = sorted.length ? votesFor(sorted[0]) : 0;
    const leader = top > 0 ? sorted[0] : null;
    const status = $('night-status');
    status.className = `night-status${top >= need ? ' agreed' : ''}`;
    if (top >= need) status.textContent = t(state.mode === 'long' ? '{name} has {top} of {total} votes. You agree. You can still change your mind.' : '{name} has {top} of {total} votes. The night ends when everyone has chosen.', { name: leader.name, top, total: alive });
    else if (top > 0) status.textContent = t('No majority yet. {need} of {total} must pick the same player. {name} has {top}.', { need, total: alive, name: leader.name, top });
    else status.textContent = t('Tap a player to suggest who to kill.');

    renderMission();
    $('night-lead').textContent = temptOn ? t('Tap a player. If most of you agree, that player is asked in secret to join you. Then nobody is killed tonight.')
      : t('Tap a player. If most of you pick the same one, that player is out. If you do not agree, nobody is killed.');

    $('night-list').innerHTML = sorted.map((player, index) => {
      const who = (pickers.get(player.id) || []).map((id) => (id === self.id ? { you: true } : byId.get(id))).filter(Boolean);
      const count = who.length;
      const chips = who.map((voter) => (voter.you
        ? `<span class="voter you">${t('You')}</span>`
        : `<span class="voter"><span class="avatar">${avatarHtml(voter)}</span>${esc(voter.name)}${tempts.has(voter.id) ? ` · ${t('Tempt')}` : ''}</span>`)).join('');
      const classes = ['row', 'choice'];
      if (isFresh('night', player.id)) classes.push('fresh');
      if (picks[self.id] === player.id) classes.push('selected');
      if (count) classes.push('voted');
      if (votesFor(player) >= need) classes.push('majority');
      return `<li><button class="${classes.join(' ')}" style="--i:${index}" data-id="${esc(player.id)}">
        <div class="avatar">${avatarHtml(player)}</div>
        <div class="name">${esc(player.name)}${count ? `<small class="voters">${chips}</small>` : ''}</div>
        ${count ? `<span class="pill vote-count">${count === 1 ? t('{n} vote', { n: count }) : t('{n} votes', { n: count })}</span>` : ''}
        <span class="radio"></span>
      </button></li>`;
    }).join('');
    tickNight();
  }

  // Crew ser nesten den samme skjermen som impostorene om natten, så ingen kan se på en telefon hvem som er impostor.
  // Valget til crew er bare et notat til deg selv. Det sendes aldri, og påvirker ingenting.
  function renderNightCrew(self) {
    show('night');
    drawNightKind([t('I suspect'), t('I trust')], temptOn, false);
    $('night-lead').textContent = temptOn ? t('Tap a player you trust. Only you can see your pick.') : t('Tap a player you suspect. Only you can see your pick.');
    const status = $('night-status');
    status.className = 'night-status';
    status.textContent = t('This is only for you. Nobody else sees who you pick.');
    $('mission-box').hidden = false;
    $('mission-box').innerHTML = missionHtml(state.mode === 'long' ? {
      title: t('Next: a mission'), text: t('The whole class works together.'), note: t('The teacher decides if it is approved.'),
    } : {
      title: t('Next: the task round'), text: t('Tasks open when the night is over.'), note: t('Right answers charge the shield.'),
    });
    const others = state.players.filter((player) => !player.eliminated && player.id !== self.id);
    if (!others.some((player) => player.id === suspectPick)) suspectPick = null;
    $('night-list').innerHTML = others.map((player, index) => `<li><button class="row choice${isFresh('night', player.id) ? ' fresh' : ''}${suspectPick === player.id ? ' selected' : ''}" style="--i:${index}" data-id="${esc(player.id)}">
      <div class="avatar">${avatarHtml(player)}</div>
      <div class="name">${esc(player.name)}${isClue(player) ? `<small class="voters">${cluePill}</small>` : ''}</div>
      <span class="radio"></span>
    </button></li>`).join('');
    tickNight();
  }

  // Nedtellingen går for seg selv, uten at siden tegnes på nytt.
  function tickNight() {
    if (!state || state.phase !== 'night') return;
    const left = Math.max(0, Math.ceil((nightEnd - Date.now()) / 1000));
    const percent = Math.min(100, (left / nightMax) * 100);
    $('night-time').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    $('night-bar').style.width = `${percent}%`;
    $('wait-progress-bar').style.width = `${percent}%`;
    if (left === 0 && watcher) watcher.refresh();
  }
  setInterval(tickNight, 500);

  // Nedtellingen i oppgaverunden og avstemmingen, og sabotasjen Freeze.
  function tickPhase() {
    tickFreeze();
    const el = $('phase-timer');
    if (state && state.phase === 'quest' && state.quest.step === 'run') {
      const rest = Math.max(0, Math.ceil((questEnd - Date.now()) / 1000));
      el.hidden = false;
      el.textContent = fx.clock(rest);
      el.classList.toggle('low', rest <= 10);
      return;
    }
    const live = state && (state.phase === 'task' || (state.phase === 'guess' && state.guess.open) || (state.phase === 'voting' && state.voteEndsIn != null)) && taskEnd;
    el.hidden = !live;
    if (!live) return;
    const left = Math.max(0, Math.ceil((taskEnd - Date.now()) / 1000));
    el.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    el.classList.toggle('low', left <= 10);
    if (left === 0 && watcher) watcher.refresh();
  }
  setInterval(tickPhase, 500);

  // Databasen avviser svar mens oppgavene er frosset. Her viser vi hvorfor, og hvor lenge.
  function tickFreeze() {
    const left = state && state.phase === 'task' ? Math.ceil((freezeEnd - Date.now()) / 1000) : 0;
    const frozen = left > 0;
    if ($('freeze').hidden === frozen) {
      $('freeze').hidden = !frozen;
      for (const child of $('task-card').children) if (child !== $('freeze')) child.inert = frozen;
    }
    if (frozen) $('freeze-text').textContent = t('You can answer again in {n} s', { n: left });
  }

  function pct() {
    return state.activeCount ? (state.voteCount / state.activeCount) * 100 : 0;
  }

  // Effekter når noe skjer live. Første tegning (for eksempel etter en omlasting) spilles ikke av.
  const played = new Set();
  let effectsReady = false;
  function once(key, play) {
    if (played.has(key)) return;
    played.add(key);
    if (effectsReady) play();
  }

  function render() {
    const self = state && state.players.find((player) => player.id === state.meId);
    if (!self) {
      // Læreren har fjernet deg, eller spillet har ikke deg. Du kan melde deg på igjen.
      clearSession();
      return showJoin(state && !['lobby', 'ended'].includes(state.phase)
        ? t('You are out of this game. Follow it on the board. You can join the next one.')
        : t('You are not in this game. You can join again, or ask your teacher.'));
    }
    // Ny runde med de samme spillerne: effektene og inngangsanimasjonene starter på nytt.
    if (state.series !== series) {
      series = state.series;
      played.clear();
      seen.clear();
      memory = {};
    }
    pendingSeen = [];

    const phase = state.phase;
    $('quest-card').hidden = true;
    if (phase !== 'duel') duelRounds = -1;
    const killedSelf = self.eliminated && (state.killedIds || []).includes(self.id);

    // Hvem som er drept før denne avstemmingen
    const killed = state.players.filter((player) => (state.killedIds || []).includes(player.id));
    const note = ['ready', 'quest', 'voting', 'result'].includes(phase) ? fx.nightNote(state, killed) : '';
    $('kill-note').hidden = !note;
    $('kill-note').textContent = note;
    $('kill-note').classList.toggle('calm', !killed.length);
    fx.gameEffects({ state, killed, memory, live: effectsReady, once, avatarHtml, meId: self.id });
    // De som er ute får en lenke til Glosemester, mens spillet pågår
    $('out-note').hidden = !(self.eliminated && ['ready', 'night', 'task', 'quest', 'guess', 'voting', 'finale', 'result', 'duel'].includes(phase));

    // Rollen vises bare når den er delt ut, fram til første natt, så ingen kan vise den til andre underveis.
    // Etterpå viser knappen bare om du har skjoldet. I oppgaverunden åpner den det hemmelige arket, likt for alle.
    const mode = peekMode();
    const secretMode = mode === 'secret';
    $('role-bar').hidden = !mode;
    document.body.classList.toggle('has-peek', Boolean(mode));
    $('role-peek').innerHTML = secretMode ? `${icon('lock')}${t('Secret')}`
      : mode === 'message' ? `${icon('lock')}${t('Secret message')}`
      : mode === 'shield' ? `${icon('shield')}${t('Hold to see if you have the shield')}` : `${icon('eye')}${t('Hold to see your role')}`;
    if (mode !== holdMode) hideRole();
    holdMode = mode;
    if (!secretMode && mode !== 'message') closeSecret();
    else if (mode === 'message' && $('secret').open && !messageBusy) drawMessage();
    if (mode === 'role') once(`roles-${state.code}`, () => fx.banner(t('Roles are ready. Hold the button to see yours.'), 'eye'));

    const game = t('Game {code}', { code: state.code });
    const step = (n) => t('Step {n} of 4', { n });
    const outTitle = killedSelf ? t('You were killed') : t('You are out');
    const outOfGame = t('You are out of the game');
    if (phase === 'lobby') {
      setHero('', game, t("You're in!"), t('Hi, {name}', { name: self.name }));
      showWait({ avatar: avatarHtml(self), title: t('Waiting to start'), text: t('Your teacher will start the game soon.'), rows: 'lobby', photoButton: true });
    } else if (phase === 'ready') {
      setHero('', game, t('The game is on'), t('Hi, {name}', { name: self.name }));
      showWait({
        avatar: avatarHtml(self),
        title: self.eliminated ? outTitle : t('The game has started'),
        text: self.eliminated ? t('You can watch while the others play.') : state.canSeeRole ? t('Check your role now. You can not see it later.') : t('Wait for your role.'),
        photoButton: true,
      });
    } else if (phase === 'night') {
      setHero('night', step(1), t('Night'), self.eliminated ? outOfGame : t('Stay quiet'));
      if (state.myRole === 'impostor' && !self.eliminated) {
        renderNight(self);
      } else if (state.myRole === 'crew' && !self.eliminated) {
        renderNightCrew(self);
      } else {
        showWait({
          avatar: icon('moon'),
          title: t('Night falls'),
          text: self.eliminated ? t('You can watch while the others play.') : t('Close your eyes and stay quiet. The impostors are choosing.'),
          progress: 100,
        });
        tickNight();
      }
    } else if (phase === 'task') {
      // Alle ser det samme her. Impostorene får oppgaver som alle andre, så de ikke skiller seg ut på tavla.
      setHero('', step(2), t('Task round'), self.eliminated ? outOfGame : t('Right answers charge the shield.'));
      showWait({
        avatar: self.eliminated ? avatarHtml(self) : icon('pencil'),
        title: self.eliminated ? outTitle : t('Task time'),
        text: self.eliminated ? t('You can watch while the others work.') : t('Open the task and solve it.'),
      });
    } else if (phase === 'quest') {
      renderQuest(self, step, outOfGame);
    } else if (phase === 'finale') {
      renderFinale(self, step, outOfGame);
    } else if (phase === 'guess') {
      setHero('', step(3), t('Guess round'), self.eliminated ? outOfGame : t('Who do you think is the impostor?'));
      if (!state.guess.open) showWait({ avatar: icon('eye'), title: t('Look at the board'), text: t('Who thinks what? Talk about it before you vote.') });
      else if (self.eliminated) showWait({ avatar: avatarHtml(self), title: outTitle, text: t('You can watch while the others guess.'), progress: pct() });
      else if (state.guess.mine) showWait({ avatar: icon('check'), title: t('Guess sent'), text: t('{n} of {total} have answered.', { n: state.voteCount, total: state.activeCount }), progress: pct() });
      else renderVote(self);
    } else if (phase === 'voting') {
      const heroTitle = state.inRunoff ? t('Runoff vote') : t('Vote');
      if (self.eliminated) {
        setHero('', step(3), heroTitle, outOfGame);
        showWait({ avatar: avatarHtml(self), title: outTitle, text: t('You can watch while the others vote.'), progress: pct() });
      } else if (state.myVote) {
        setHero('', step(3), heroTitle, t('Your vote is in'));
        showWait({
          avatar: icon('check'),
          title: t('Vote sent'),
          text: t('{n} of {total} have voted.', { n: state.voteCount, total: state.activeCount }),
          progress: pct(),
        });
      } else {
        setHero('', step(3), state.shieldOpen ? t('Shield') : heroTitle, state.shieldOpen ? t('First: the shield. Then: the vote.') : t('Who do you think is the impostor?'));
        renderVote(self);
      }
    } else if (phase === 'result') {
      setHero('', step(4), t('Result'), self.eliminated ? outOfGame : t('You are still in'));
      renderResult(self);
    } else if (phase === 'duel') {
      renderDuel(self);
    } else if (phase === 'over') {
      const crewWon = state.winner === 'crew';
      setHero('', game, crewWon ? t('Crew wins!') : t('Impostors win!'), t('The game is over.'));
      showWait({
        avatar: icon(crewWon ? 'trophy' : 'mask'),
        title: crewWon ? t('The crew wins!') : t('The impostors win!'),
        text: crewWon ? t('All the impostors are out.') : t('The impostors have taken over.'),
        rows: 'over',
        count: t('The impostors are marked'),
      });
    } else if (phase !== 'ended' && reloadForNewVersion(phase)) {
      // En fase denne versjonen ikke kjenner: siden er gammel, så den lastes inn på nytt.
      return;
    } else {
      setHero('', game, t('The game is over'), t('Thanks for playing!'));
      showWait({ avatar: icon('party'), title: t('Thanks for playing!'), text: t('Your teacher has ended the game.') });
    }
    // Det felles potten og oppgavene
    const showPot = Boolean(state.pot) && ['ready', 'night', 'task', 'quest', 'finale', 'guess', 'voting', 'result'].includes(phase);
    // I oppgaverunden åpnes oppgaven av seg selv for crew som er inne.
    if (phase !== 'task') taskAutoDone = false;
    else if (!taskAutoDone && state.canTask && !self.eliminated && !taskOpen && !hangmanOpen && !arcadeOpen) {
      taskAutoDone = true;
      taskOpen = true;
      usedIndexes = [];
      loadTask();
    }
    $('pot').hidden = !showPot || taskOpen || hangmanOpen || arcadeOpen;
    $('pot').innerHTML = showPot ? fx.shieldHtml(state) + fx.potHtml(state.pot) : '';
    if (taskOpen && !state.canTask) closeTask();
    $('task-btn').hidden = !state.canTask || taskOpen || !$('screen-night').hidden || hangmanOpen || arcadeOpen;
    $('task-btn').textContent = state.comeback ? t('Earn your way back') : t('Earn points for the team');
    if (taskOpen) {
      $('task-pot').innerHTML = comebackHtml() || (phase === 'task' && fx.shieldHtml(state)) || fx.potHtml(state.pot);
      show('task');
    }
    // De som er ute: tabellen, veien tilbake og galgespill
    if ((hangmanOpen || arcadeOpen) && !self.eliminated) closeArcade(false);
    renderGhostBox(self);
    if (hangmanOpen) show('hangman');
    if (arcadeOpen) show('arcade');
    $('out-note').hidden = $('out-note').hidden || hangmanOpen || arcadeOpen;
    effectsReady = true;
    for (const key of pendingSeen) seen.add(key);
    pendingSeen = [];
  }

  // Langspillet: oppdraget. Alle ser det samme, så mobilen røper aldri hvem som er forræder.
  function renderQuest(self, step, outOfGame) {
    const { quest } = state;
    const talk = quest.step === 'talk';
    setHero('', step(talk ? 3 : 2), talk ? t('Round table') : t('Mission'), self.eliminated ? outOfGame : { plan: t('A mission is coming'), run: t('Work together'), judge: t('The teacher is judging'), talk: t('Talk together') }[quest.step]);
    if (quest.step === 'plan') return showWait({ avatar: icon('target'), title: t('A mission is coming'), text: self.eliminated ? t('You are out, but you can help the class.') : t('Open your secret message at the bottom. Do not say what it says.') });
    if (talk) {
      return showWait({
        avatar: icon(quest.approved ? 'check' : 'x'),
        title: quest.approved ? t('The mission is approved!') : t('The mission is not approved'),
        text: `${t('Who helped? Who made it harder? Talk before you vote.')}${self.eliminated ? '' : ` ${t('Check your secret message again.')}`}`,
      });
    }
    showWait({ avatar: icon(quest.step === 'run' ? 'target' : 'eye'), title: quest.title, text: self.eliminated ? t('You are out, but you can help the class.') : quest.step === 'run' ? '' : t('Wait for the result on the board.') });
    $('quest-card').hidden = !(quest.text || quest.done);
    $('quest-card').innerHTML = `${quest.text ? `<p class="q-text">${esc(quest.text)}</p>` : ''}${quest.done ? `<p class="q-done"><b>${t('To be approved:')}</b> ${esc(quest.done)}</p>` : ''}`;
  }

  // Finalen: alle som er igjen, velger det samme eller ikke. Skjermen er lik for alle.
  function renderFinale(self, step, outOfGame) {
    const answered = state.myEndVote !== null && state.myEndVote !== undefined;
    setHero('', step(4), t('The finale'), self.eliminated ? outOfGame : t('Are all the impostors out?'));
    if (self.eliminated || answered) {
      return showWait({ avatar: icon(answered ? 'check' : 'trophy'), title: answered ? t('Your choice is in') : t('The finale'), text: t('{n} of {total} have answered.', { n: state.voteCount, total: state.activeCount }), progress: pct() });
    }
    showWait({ avatar: icon('trophy'), title: t('End the game now?'), text: t('Everyone must want to end it. If one impostor is still here, the impostors win.') });
    $('quest-card').hidden = false;
    $('quest-card').innerHTML = `<button type="button" class="btn" data-end="yes">${t('End the game')}</button>
      <button type="button" class="btn secondary" data-end="no">${t('Vote one more out')}</button>`;
  }
  $('quest-card').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-end]');
    if (!button || button.disabled) return;
    for (const other of $('quest-card').querySelectorAll('button')) other.disabled = true;
    try {
      await api.rpc('imposter_finale_vote', { p_code: session.code, p_secret: session.secret, p_end: button.dataset.end === 'yes' });
    } catch (error) {
      toast(error.message);
      for (const other of $('quest-card').querySelectorAll('button')) other.disabled = false;
    }
    watcher.refresh();
  });

  // Tegner bare på nytt når noe faktisk har endret seg, så animasjonene ikke starter om igjen.
  function view() {
    if (!state) return;
    const photoKey = Object.entries(photos).map(([id, photo]) => `${id}:${photo.length}`).sort().join(',');
    const key = `${JSON.stringify(state)}|${photoKey}`;
    if (key === lastKey) return;
    lastKey = key;
    if (!['voting', 'guess'].includes(state.phase)) selected = null;
    render();
  }

  function follow() {
    if (watcher) watcher.stop();
    watcher = api.watchGame({ code: session.code, secret: session.secret, presenceKey: session.playerId, photo: myPhoto }, {
      onState(next) {
        if (next.night) {
          // Tiden går for seg selv, så den hører ikke med i tilstanden som sammenlignes.
          if (next.night.no !== nightNo) { nightNo = next.night.no; nightMax = 1; }
          nightEnd = Date.now() + next.night.endsIn * 1000;
          nightMax = Math.max(nightMax, next.night.endsIn);
          next = { ...next, night: { no: next.night.no } };
        }
        // Samme med oppgaverunden og avstemmingen: tiden hører ikke med i det som sammenlignes.
        if (next.task) {
          taskEnd = Date.now() + next.task.endsIn * 1000;
          freezeEnd = Date.now() + (next.task.frozenFor || 0);
          const { kind, category, night, canSabotage, sabotages } = next.task;
          next = { ...next, task: { kind, category, night, canSabotage, sabotages } };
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
        // Mens eleven velger, tegner vi ikke listen på nytt (et trykk kan gå tapt).
        if (!$('screen-vote').hidden) return;
        view();
      },
      onPhotos(next) {
        photos = next;
        view();
      },
      onGone() {
        clearSession();
        showJoin(t('That game is no longer there. Ask your teacher for a new code.'));
      },
    });
  }

  async function join(code, name, secret) {
    $('join-btn').disabled = true;
    try {
      const joined = await api.rpc('imposter_join_game', { p_code: code, p_name: name, p_secret: secret });
      session = { code: joined.code, secret, name, playerId: joined.playerId };
      saveSession();
      $('join-error').textContent = '';
      follow();
    } catch (error) {
      $('join-error').textContent = error.message;
      $('join-btn').disabled = false;
    }
  }

  // Etter en omlasting: finn plassen din igjen. Ved ukjent spill tømmes økten.
  async function resume() {
    try {
      if (!session.playerId) {
        const joined = await api.rpc('imposter_join_game', { p_code: session.code, p_name: session.name, p_secret: session.secret });
        session.playerId = joined.playerId;
        saveSession();
      }
      follow();
    } catch (error) {
      if (error.gone) clearSession();
      showJoin(error.message);
    }
  }

  // Beskjærer bildet til et lite kvadrat. Det blir bare noen få KB, og lagres ikke på noen server.
  function shrinkPhoto(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        const size = 128;
        const side = Math.min(image.naturalWidth, image.naturalHeight);
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        canvas.getContext('2d').drawImage(
          image,
          (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side,
          0, 0, size, size,
        );
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(t('Could not read that photo. Try another one.')));
      };
      image.src = url;
    });
  }

  function showPhotoPreview() {
    $('photo-preview').innerHTML = myPhoto ? `<img src="${esc(myPhoto)}" alt="${t('Your photo')}">` : icon('camera');
    $('photo-btn').classList.toggle('has-photo', Boolean(myPhoto));
  }

  // ---- De som er ute
  function comebackHtml() {
    const comeback = state && state.comeback;
    if (!comeback) return '';
    return `<div class="pot-head"><strong>${t('Your way back')}</strong><span>${t('{n} of {total}', { n: comeback.points, total: comeback.goal })}</span></div>
      <div class="progress"><div style="width:${Math.min(100, (comeback.points / comeback.goal) * 100)}%"></div></div>
      <div class="pot-next">${t('Every right answer is a point for you. At {n} you are back in the game.', { n: comeback.goal })}</div>`;
  }

  // ---- Duellen: de to som er igjen spiller stein, saks, papir. De andre ser på.

  function renderDuel(self) {
    const d = state.duel;
    if (!d) return;
    const inDuel = !self.eliminated && [d.a, d.b].includes(self.id);
    const other = state.players.find((player) => [d.a, d.b].includes(player.id) && player.id !== self.id);
    setHero('', t('Game {code}', { code: state.code }), t('Duel!'), inDuel ? t('Rock, paper, scissors. First to 3 wins!') : t('Two players are left. Watch the duel!'));
    show('duel');

    // Når en runde er avgjort, vent til animasjonen er ferdig før neste valg.
    const rounds = (d.history || []).length;
    if (duelRounds >= 0 && rounds > duelRounds) duelLockUntil = Date.now() + 4600;
    // Duellen startet akkurat nå: vent til introen er vist.
    if (duelRounds < 0 && rounds === 0 && effectsReady) duelLockUntil = Date.now() + 7500;
    duelRounds = rounds;
    const waiting = Date.now() < duelLockUntil;
    clearTimeout(duelTimer);
    if (waiting) duelTimer = setTimeout(() => { lastKey = ''; view(); }, duelLockUntil - Date.now() + 50);

    const fresh = !$('duel-arena').querySelector('.duel-arena');
    $('duel-arena').innerHTML = fx.duelHtml(state, avatarHtml, { meId: self.id, calm: !fresh });
    $('duel-play').hidden = !inDuel;
    const mine = d.myMove;
    for (const button of $('rps-buttons').querySelectorAll('.rps-btn')) {
      button.classList.toggle('picked', button.dataset.move === mine);
      button.disabled = Boolean(mine) || waiting || duelSending;
    }
    const wait = $('duel-wait');
    wait.classList.toggle('locked', Boolean(mine));
    if (!inDuel) wait.textContent = t('The winner wins the game for their team. Look at the board!');
    else if (waiting) wait.textContent = t('Get ready for the next round …');
    else if (mine) wait.textContent = t('Locked in! Waiting for {name} …', { name: other ? other.name : t('the other player') });
    else wait.textContent = t('Round {n}: choose fast, and keep it secret!', { n: d.round });
  }

  $('rps-buttons').addEventListener('click', async (event) => {
    const button = event.target.closest('[data-move]');
    if (!button || button.disabled || !state || !state.duel || state.duel.myMove) return;
    duelSending = true;
    // Vis valget med en gang
    state = { ...state, duel: { ...state.duel, myMove: button.dataset.move, played: [...(state.duel.played || []), state.meId] } };
    lastKey = '';
    view();
    try {
      await api.rpc('imposter_duel_move', { p_code: session.code, p_secret: session.secret, p_move: button.dataset.move });
    } catch (error) {
      toast(error.message);
    }
    duelSending = false;
    watcher.refresh();
  });

  // Tabellen: de som er ute velger hvem de tror er impostor og ser en live oversikt. Ingen andre ser den.
  function renderGhostBox(self) {
    const box = $('ghost-box');
    const visible = Boolean(state.ghost) && self.eliminated && !taskOpen && !hangmanOpen && !arcadeOpen;
    box.hidden = !visible;
    if (!visible) return;
    const counts = state.ghost.counts || {};
    const max = Math.max(1, ...Object.values(counts));
    const targets = state.players
      .filter((player) => !player.eliminated && player.id !== self.id)
      .sort((a, b) => (counts[b.id] || 0) - (counts[a.id] || 0));
    const comeback = state.comeback
      ? `<div class="comeback">${comebackHtml() ? `<div class="pot">${comebackHtml()}</div>` : ''}</div>`
      : '';
    box.innerHTML = `<div class="arcade-menu">${arcade.menuHtml()}</div>
      <h3>${t('Who is the impostor?')}</h3>
      <p>${t('Only players who are out can see this table. It does not change the game.')}</p>
      ${comeback}
      <ul class="list grid" id="ghost-list">${targets.map((player, index) => `<li><button type="button" class="row choice${state.ghost.mine === player.id ? ' selected' : ''}" style="--i:${index}" data-id="${esc(player.id)}">
        <div class="bar" style="width:${((counts[player.id] || 0) / max) * 100}%"></div>
        <div class="avatar">${avatarHtml(player)}</div>
        <div class="name">${esc(player.name)}</div>
        ${counts[player.id] ? `<span class="pill soft">${counts[player.id]}</span>` : ''}
        <span class="radio"></span>
      </button></li>`).join('')}</ul>`;
  }

  $('ghost-box').addEventListener('click', async (event) => {
    const tile = event.target.closest('[data-game]');
    if (tile) return openArcade(tile.dataset.game);
    const button = event.target.closest('#ghost-list .choice');
    if (!button || !state || !state.ghost) return;
    const target = button.dataset.id;
    const before = state;
    // Vis valget med en gang. Går noe galt, ruller vi tilbake.
    const counts = { ...(state.ghost.counts || {}) };
    if (state.ghost.mine) counts[state.ghost.mine] = Math.max(0, (counts[state.ghost.mine] || 1) - 1);
    counts[target] = (counts[target] || 0) + 1;
    state = { ...state, ghost: { counts, mine: target } };
    lastKey = '';
    view();
    try {
      await api.rpc('imposter_ghost_pick', { p_code: session.code, p_secret: session.secret, p_target: target });
    } catch (error) {
      state = before;
      lastKey = '';
      view();
      toast(error.message);
    }
    watcher.refresh();
  });

  // ---- Galgespill (bare for moro, ingen poeng)
  const HANGMAN_WORDS = arcade.WORDS;
  const hangman = { word: '', hint: '', guessed: new Set(), wrong: 0, last: -1 };
  const LIVES = 6;

  function newHangmanWord() {
    let index;
    do { index = Math.floor(Math.random() * HANGMAN_WORDS.length); } while (index === hangman.last && HANGMAN_WORDS.length > 1);
    hangman.last = index;
    [hangman.word, hangman.hint] = HANGMAN_WORDS[index];
    hangman.guessed = new Set();
    hangman.wrong = 0;
    drawHangman();
  }

  function drawHangman() {
    const done = [...hangman.word].every((letter) => hangman.guessed.has(letter));
    const lost = hangman.wrong >= LIVES;
    $('hm-lives').innerHTML = `${'<i class="on"></i>'.repeat(LIVES - hangman.wrong)}${'<i></i>'.repeat(hangman.wrong)}<span>${t('{n} tries left', { n: LIVES - hangman.wrong })}</span>`;
    $('hm-hint').textContent = hangman.hint;
    $('hm-word').textContent = [...hangman.word].map((letter) => (hangman.guessed.has(letter) || lost ? letter.toUpperCase() : '_')).join(' ');
    $('hm-keys').innerHTML = 'abcdefghijklmnopqrstuvwxyz'.split('').map((letter) => {
      const tried = hangman.guessed.has(letter);
      const hit = tried && hangman.word.includes(letter);
      return `<button type="button" data-letter="${letter}" class="${tried ? (hit ? 'hit' : 'miss') : ''}" ${tried || done || lost ? 'disabled' : ''}>${letter.toUpperCase()}</button>`;
    }).join('');
    const message = $('hm-msg');
    message.className = `task-feedback${done ? ' good' : lost ? ' bad' : ''}`;
    message.textContent = done ? t('You got it!') : lost ? t('The word was {word}.', { word: hangman.word.toUpperCase() }) : '';
    $('hm-next').hidden = !(done || lost);
  }

  function openHangman() {
    hangmanOpen = true;
    newHangmanWord();
    lastKey = '';
    view();
  }

  function closeHangman() {
    closeArcade();
  }

  // De andre arkadespillene tegnes av arcade.js i sin egen skjerm
  function openArcade(id) {
    if (id === 'hangman') return openHangman();
    arcadeOpen = true;
    arcade.start(id, $('arcade-root'));
    lastKey = '';
    view();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function closeArcade(redraw = true) {
    hangmanOpen = false;
    arcadeOpen = false;
    arcade.stop();
    if (!redraw) return;
    lastKey = '';
    view();
  }
  $('arcade-back').addEventListener('click', () => closeArcade());

  $('hm-keys').addEventListener('click', (event) => {
    const button = event.target.closest('[data-letter]');
    if (!button || button.disabled) return;
    const letter = button.dataset.letter;
    hangman.guessed.add(letter);
    if (!hangman.word.includes(letter)) hangman.wrong += 1;
    drawHangman();
    if ([...hangman.word].every((l) => hangman.guessed.has(l))) arcade.win();
  });
  $('hm-next').addEventListener('click', newHangmanWord);
  $('hm-back').addEventListener('click', closeHangman);

  // ---- Oppgaver
  function closeTask() {
    taskOpen = false;
    task = null;
    lastKey = '';
    view();
  }

  async function loadTask() {
    answering = false;
    built = [];
    $('task-feedback').textContent = '';
    $('task-feedback').className = 'task-feedback';
    $('task-next').hidden = true;
    $('task-prompt').textContent = t('Loading …');
    // Fjern det forrige svaret med en gang, så man ikke kan trykke på en gammel oppgave mens neste hentes.
    $('task-options').innerHTML = '';
    $('task-built').hidden = true;
    $('task-check').hidden = true;
    $('task-input').hidden = true;
    try {
      task = await api.rpc('imposter_next_task', { p_code: session.code, p_secret: session.secret });
    } catch (error) {
      toast(error.message);
      return closeTask();
    }
    drawTask();
  }

  function drawTask() {
    // Gåter og matte finnes på begge språk. Engelskoppgavene er alltid på engelsk.
    const norwegian = lang === 'no' && Boolean(task.promptNo);
    const options = (norwegian && task.optionsNo) || task.options;
    for (const id of ['task-prompt', 'task-built', 'task-options']) $(id).lang = norwegian ? 'nb' : 'en';
    $('task-prompt').textContent = norwegian ? task.promptNo : task.prompt;
    const order = task.kind === 'order';
    const typed = task.kind === 'type';
    $('task-built').hidden = !order;
    $('task-check').hidden = !order && !typed;
    $('task-input').hidden = !typed;
    if (typed) {
      const number = task.category === 'math';
      $('task-input').inputMode = number ? 'decimal' : 'text';
      $('task-input').placeholder = number ? t('Type the number') : t('Type your answer');
      $('task-input').value = '';
      $('task-input').disabled = false;
      $('task-check').disabled = false;
      $('task-options').className = 'list grid';
      $('task-options').innerHTML = '';
      setTimeout(() => $('task-input').focus(), 50);
    } else if (order) {
      $('task-built').innerHTML = built.map((word, index) => `<button type="button" class="chip" data-built="${index}">${esc(word)}</button>`).join('');
      $('task-options').className = 'task-bank';
      $('task-options').innerHTML = task.options
        .map((word, index) => `<button type="button" class="chip" data-index="${index}" ${usedIndexes.includes(index) ? 'hidden' : ''}>${esc(word)}</button>`)
        .join('');
      $('task-check').disabled = built.length !== task.options.length || answering;
    } else {
      $('task-options').className = 'list grid';
      $('task-options').innerHTML = options.map((option) => `<button type="button" class="row choice" data-option="${esc(option)}"><div class="name">${esc(option)}</div></button>`).join('');
    }
  }

  async function sendAnswer(text) {
    if (answering || !task) return;
    answering = true;
    $('task-check').disabled = true;
    try {
      const result = await api.rpc('imposter_answer_task', { p_code: session.code, p_secret: session.secret, p_task: task.id, p_answer: text });
      const right = (lang === 'no' && result.answerNo) || result.answer;
      const box = $('task-feedback');
      if (result.correct) {
        box.className = 'task-feedback good';
        box.textContent = result.capped ? t('Right! You have given the most points you can this round.') : t('Right!');
      } else {
        box.className = 'task-feedback bad';
        box.textContent = t('The answer is: {answer}', { answer: right });
      }
      for (const el of $('task-options').querySelectorAll('.choice')) {
        el.disabled = true;
        if (el.dataset.option === right) el.classList.add('right');
        else if (el.dataset.option === text) el.classList.add('wrong');
      }
      $('task-next').hidden = false;
      $('task-input').disabled = true;
      $('task-check').hidden = true;
      if (watcher) watcher.refresh();
    } catch (error) {
      toast(error.message);
      answering = false;
      if (task) $('task-check').disabled = task.kind === 'order' && built.length !== task.options.length;
      if (/not open|Tasks are open/i.test(error.key)) closeTask();
    }
  }

  $('task-btn').addEventListener('click', () => {
    taskOpen = true;
    usedIndexes = [];
    lastKey = '';
    view();
    loadTask();
  });
  $('task-back').addEventListener('click', closeTask);
  $('task-next').addEventListener('click', () => { usedIndexes = []; loadTask(); });
  $('task-options').addEventListener('click', (event) => {
    if (!task || answering) return;
    const choice = event.target.closest('[data-option]');
    if (choice) return void sendAnswer(choice.dataset.option);
    const word = event.target.closest('[data-index]');
    if (word) {
      const index = Number(word.dataset.index);
      usedIndexes.push(index);
      built.push(task.options[index]);
      drawTask();
    }
  });
  $('task-built').addEventListener('click', (event) => {
    if (!task || answering) return;
    const chip = event.target.closest('[data-built]');
    if (!chip) return;
    const position = Number(chip.dataset.built);
    built.splice(position, 1);
    usedIndexes.splice(position, 1);
    drawTask();
  });
  $('task-check').addEventListener('click', () => sendAnswer(task && task.kind === 'type' ? $('task-input').value : built.join(' ')));
  $('task-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && task && task.kind === 'type' && $('task-input').value.trim()) sendAnswer($('task-input').value);
  });

  $('photo-btn').addEventListener('click', () => $('photo-input').click());
  $('wait-photo-btn').addEventListener('click', () => $('photo-input').click());

  // ---- Rollen
  // Rollen vises bare før første natt, og bare mens knappen holdes inne, så ingen ser den over skulderen.
  // Crew ser en blå prikk. Impostorer ser et rødt kort med laget sitt. Teksten finnes også for skjermlesere.
  let holdMode = null;
  function peekMode() {
    if (usesSecret()) return 'secret';
    if (!state) return null;
    if (state.phase === 'ready' && state.canSeeRole) return 'role';
    if (state.phase === 'quest') return state.message ? 'message' : null;
    const self = state.players.find((player) => player.id === state.meId);
    return ['result', 'night'].includes(state.phase) && self && !self.eliminated && state.shield && state.shield.given ? 'shield' : null;
  }

  function usesSecret() {
    const self = state && state.players.find((player) => player.id === state.meId);
    return Boolean(state && state.phase === 'task' && self && !self.eliminated);
  }

  function roleTitle(role) {
    const pair = fx.isPair(state.players.find((player) => player.id === state.meId));
    if (role === 'impostor') return pair ? t('You are both impostors') : t('You are an impostor');
    return pair ? t('You are both crew') : t('You are crew');
  }

  async function seeRole() {
    try {
      return await api.rpc('imposter_see_role', { p_code: session.code, p_secret: session.secret });
    } catch (error) {
      toast(error.message);
      lastKey = '';
      if (watcher) watcher.refresh();
      return null;
    }
  }

  async function showRole() {
    const mode = peekMode();
    if (!['role', 'shield'].includes(mode) || !session) return;
    holding = true;
    const seen = await seeRole();
    if (!seen || !holding || peekMode() !== mode) return void (holding = false); // du slapp før svaret kom
    const sheet = $('role-sheet');
    if (mode === 'shield') {
      sheet.className = `role-sheet shield${seen.shield ? ' mine' : ''}`;
      sheet.innerHTML = `${icon(seen.shield ? 'shield-check' : 'shield')}<strong>${seen.shield ? t('The shield protects you tonight') : t('You do not have the shield')}</strong>`;
    } else {
      const title = roleTitle(seen.role);
      sheet.className = `role-sheet ${seen.role}`;
      sheet.innerHTML = seen.role === 'impostor'
        ? `<strong>${title}</strong><span>${esc(teamText(seen.mates))}</span>`
        : `<span class="sr-only">${title}</span>`;
    }
    sheet.hidden = false;
  }

  function hideRole() {
    holding = false;
    const sheet = $('role-sheet');
    sheet.hidden = true;
    sheet.innerHTML = '';
  }

  // ---- Det hemmelige arket i oppgaverunden. Det er helt likt for alle og sier ingenting om rollen,
  // så ingen kan bruke det til å vise hva de er. Bare impostorer får noe til å skje.
  const SABOTAGES = [
    ['time', 'clock', t('Steal time'), t('10 seconds less for everyone')],
    ['freeze', 'freeze', t('Freeze'), t('Nobody can answer for 8 seconds')],
    ['drain', 'drain', t('Drain'), t('3 points less for the shield')],
  ];
  let secretUsed = null; // runden jeg har trykket i

  // Den hemmelige beskjeden i langspillet. Alle har knappen og må åpne den, så ingen røper seg ved å se på mobilen.
  let messageBusy = false;
  let welcome = false; // vises én gang, rett etter et ja
  function drawMessage() {
    const { tempt, shield } = state.message;
    const mates = (state.mates || []);
    const card = (name, title, text, buttons = '') => `${icon(name)}<h2 id="secret-title">${title}</h2><p>${text}</p>${buttons}`;
    let html;
    if (welcome) html = card('mask', t('You are an impostor now'), `${esc(teamText(mates))}. ${t('Do not tell anyone.')}`);
    else if (tempt === 'asked') {
      html = card('mask', t('The impostors want you'), t('Will you change sides and become an impostor? Then you win with them. If you say no, you stay crew. The impostors know that they asked you, but the game tells nobody else.'), `
        <button type="button" class="btn" data-tempt="yes">${t('Yes, I will join them')}</button><button type="button" class="btn" data-tempt="no">${t('No, I stay crew')}</button>`);
    } else if (shield) html = card('shield-check', t('You have the shield'), t('You can not be killed tonight. You can still be voted out. Keep it a secret, or tell. It is up to you.'));
    else html = card('lock', t('No message for you now'), t('Act as if you got one. Then nobody knows who did.'));
    $('secret').innerHTML = `<div class="secret-message">${html}</div><button type="button" class="btn secondary" data-close>${t('Close')}</button>`;
  }
  async function answerTempt(yes) {
    messageBusy = true;
    for (const button of $('secret').querySelectorAll('[data-tempt]')) button.disabled = true;
    try {
      await api.rpc('imposter_tempt_answer', { p_code: session.code, p_secret: session.secret, p_yes: yes });
      const fresh = await api.rpc('imposter_get_state', { p_code: session.code, p_secret: session.secret });
      state = { ...state, message: fresh.message, mates: fresh.mates, myRole: fresh.myRole };
      welcome = yes;
    } catch (error) {
      toast(error.message);
    }
    messageBusy = false;
    if ($('secret').open && state.message) drawMessage();
    watcher.refresh();
  }

  function openSecret() {
    if (peekMode() === 'message' && !$('secret').open) {
      drawMessage();
      return void $('secret').showModal();
    }
    if (!usesSecret() || !session || $('secret').open) return;
    drawSecret();
    $('secret').showModal();
  }

  // Regner bare med det alle kan se, og om du har trykket. Reglene for impostorer sjekkes i databasen.
  function drawSecret() {
    const full = (state.task.sabotages || []).length >= 2;
    const ready = !full && secretUsed !== `${state.series}:${state.task.night}` && taskEnd - Date.now() > 20000;
    const noDrain = !state.shield || state.shield.ready || !state.shield.points;
    const rows = SABOTAGES.map(([kind, name, title, text]) => `<button type="button" class="secret-row" data-sabotage="${kind}" ${ready && !(kind === 'drain' && noDrain) ? '' : 'disabled'}>${icon(name)}<span><b>${title}</b><small>${text}</small></span></button>`).join('');
    $('secret').innerHTML = `<h2 id="secret-title">${t('Sabotage')}</h2>
      <p>${t('Everyone has this page. Only the impostors can sabotage. If you are crew, nothing happens.')}</p>
      <p class="secret-note">${ready ? t('Pick one sabotage. Nobody sees that it was you.')
    : full ? t('Two sabotages are used in this round.') : t('You have made your pick, or there is too little time left.')}</p>${rows}
      <button type="button" class="btn secondary" data-close>${t('Close')}</button>`;
  }

  function closeSecret() {
    if ($('secret').open) $('secret').close();
    welcome = false;
    $('secret').innerHTML = '';
  }

  $('secret').addEventListener('click', async (event) => {
    if (event.target === $('secret') || event.target.closest('[data-close]')) return closeSecret();
    const answer = event.target.closest('[data-tempt]');
    if (answer) return void answerTempt(answer.dataset.tempt === 'yes');
    const button = event.target.closest('[data-sabotage]');
    if (!button || button.disabled || !state.task) return;
    const { night } = state.task;
    secretUsed = `${state.series}:${night}`;
    closeSecret();
    // Samme kall for alle, også crew: databasen sier nei uten at noe vises på skjermen.
    await api.rpc('imposter_sabotage', { p_code: session.code, p_secret: session.secret, p_night: night, p_kind: button.dataset.sabotage }).catch(() => {});
    if (watcher) watcher.refresh();
  });
  $('secret').addEventListener('close', closeSecret);

  const peek = $('role-peek');
  peek.addEventListener('click', openSecret);
  peek.addEventListener('pointerdown', (event) => {
    if (usesSecret() || peekMode() === 'message') return;
    event.preventDefault();
    try { peek.setPointerCapture(event.pointerId); } catch { /* ikke alle nettlesere */ }
    showRole();
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) peek.addEventListener(type, hideRole);
  // Med tastatur: hold mellomrom eller Enter inne.
  peek.addEventListener('keydown', (event) => {
    if (usesSecret() || peekMode() === 'message' || event.repeat || ![' ', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    showRole();
  });
  peek.addEventListener('keyup', hideRole);
  peek.addEventListener('contextmenu', (event) => event.preventDefault());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    hideRole();
    closeSecret();
  });
  $('photo-input').addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      myPhoto = await shrinkPhoto(file);
      savePhoto(myPhoto);
      showPhotoPreview();
      if (watcher) watcher.setPhoto(myPhoto);
      // Bytt avataren med en gang, uten å vente på at Realtime sender bildet tilbake.
      if (session && session.playerId) {
        photos = { ...photos, [session.playerId]: myPhoto };
        lastKey = '';
        view();
      }
    } catch (error) {
      toast(error.message);
    }
  });

  // Alene, eller to på samme mobil. Et par er én spiller i databasen og heter «Ola & Kari».
  const clean = (value) => value.replace(/&/g, ' ').replace(/\s+/g, ' ').trim();
  function setTeam(two) {
    $('join-form').elements.team.value = two ? 'two' : 'one';
    $('name2-wrap').hidden = !two;
    $('team-note').hidden = !two;
    $('name-label').textContent = two ? t('First name') : t('Your name');
    $('name').maxLength = two ? 13 : 20;
    if (two) $('name').value = $('name').value.slice(0, 13);
  }
  for (const radio of $('join-form').elements.team) radio.addEventListener('change', () => setTeam(radio.value === 'two'));

  // Læreren velger én og én eller par. Skjemaet følger valget når koden er kjent.
  // undefined = ikke spurt ennå, null = spillet har ikke noe valg, og eleven velger selv.
  let pairs;
  async function followPairs() {
    const code = $('code').value.trim().toUpperCase();
    if (code.length !== 4 || !api.isReady) return false;
    let next = null;
    try {
      const game = await api.rpc('imposter_get_state', { p_code: code });
      if (typeof game.pairs === 'boolean') next = game.pairs;
    } catch { /* ukjent kode eller dårlig nett: påmeldingen sier fra */ }
    if (code !== $('code').value.trim().toUpperCase() || next === pairs) return false;
    pairs = next;
    $('team-pick').hidden = pairs === false;
    if (pairs !== null) setTeam(pairs);
    return pairs !== null;
  }
  $('code').addEventListener('input', followPairs);

  $('join-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const code = $('code').value.trim().toUpperCase();
    const two = $('join-form').elements.team.value === 'two';
    const first = clean($('name').value);
    const second = clean($('name2').value);
    const name = two ? `${first} & ${second}` : first;
    if (code.length !== 4) return void ($('join-error').textContent = t('The game code has 4 characters.'));
    if (two && !(first && second)) return void ($('join-error').textContent = t('Please enter both names.'));
    if (!first) return void ($('join-error').textContent = t('Please enter your name.'));
    $('join-error').textContent = '';
    // Har læreren byttet mens skjemaet sto åpent, får eleven se det nye skjemaet før navnet sendes.
    $('join-btn').disabled = true;
    const changed = await followPairs();
    $('join-btn').disabled = false;
    if (changed && pairs !== two) {
      return void ($('join-error').textContent = pairs ? t('Your teacher picked pairs. Write both names.') : t('In this game everybody plays alone.'));
    }
    // Samme enhet og samme spill: bruk den gamle nøkkelen, så du får plassen din tilbake.
    const secret = session && session.code === code ? session.secret : api.newSecret();
    join(code, name, secret);
  });

  $('vote-list').addEventListener('click', (event) => {
    const button = event.target.closest('.choice');
    if (!button) return;
    selected = button.dataset.id;
    for (const el of $('vote-list').querySelectorAll('.choice')) el.classList.toggle('selected', el === button);
    $('vote-btn').disabled = false;
  });

  $('mission-box').addEventListener('click', async (event) => {
    if (!event.target.closest('#card-btn')) return;
    event.target.disabled = true;
    try {
      await api.rpc('imposter_use_card', { p_code: session.code, p_secret: session.secret });
      toast(t('Card used.'));
    } catch (error) {
      toast(error.message);
    }
    watcher.refresh();
  });

  $('night-kind').addEventListener('click', (event) => {
    const button = event.target.closest('[data-kind]');
    if (!button || button.disabled || !state || state.phase !== 'night') return;
    temptOn = button.dataset.kind === '1';
    const mine = state.myRole === 'impostor' && state.nightPicks && state.nightPicks[state.meId];
    if (mine) return void pickTonight(mine);
    lastKey = '';
    view();
  });
  $('night-list').addEventListener('click', (event) => {
    const button = event.target.closest('.choice');
    if (!button || !state || state.phase !== 'night') return;
    pickTonight(button.dataset.id, button);
  });
  async function pickTonight(target, button) {
    // Crew: bare et notat til deg selv. Ingenting sendes.
    if (state.myRole !== 'impostor') {
      suspectPick = target;
      for (const el of $('night-list').querySelectorAll('.choice')) el.classList.toggle('selected', el === button);
      return;
    }
    const before = state;
    // Vis valget med en gang. Går noe galt, ruller vi tilbake.
    const others = (state.nightTempts || []).filter((id) => id !== state.meId);
    state = { ...state, nightPicks: { ...(state.nightPicks || {}), [state.meId]: target }, nightTempts: temptOn ? [...others, state.meId] : others };
    lastKey = '';
    view();
    try {
      await api.rpc('imposter_night_pick', { p_code: session.code, p_secret: session.secret, p_target: target, ...(temptOn ? { p_tempt: true } : {}) });
    } catch (error) {
      state = before;
      lastKey = '';
      view();
      toast(error.message);
    }
    watcher.refresh();
  }

  $('vote-btn').addEventListener('click', async () => {
    if (!selected) return;
    $('vote-btn').disabled = true;
    // Vis «Vote sent» med en gang, uten å vente på nettet. Går noe galt, ruller vi tilbake.
    const target = selected;
    const before = state;
    if (state.shieldOpen || state.phase === 'guess') {
      const guess = state.phase === 'guess';
      selected = null;
      state = guess ? { ...state, guess: { ...state.guess, mine: target }, voteCount: state.voteCount + 1 } : { ...state, shieldOpen: false };
      lastKey = '';
      view();
      scrollTo(0, 0);
      try {
        await api.rpc(guess ? 'imposter_guess' : 'imposter_shield_vote', { p_code: session.code, p_secret: session.secret, p_target: target });
      } catch (error) {
        state = before;
        lastKey = '';
        view();
        toast(error.message);
      }
      return void watcher.refresh();
    }
    state = { ...state, myVote: target, voteCount: state.voteCount + 1 };
    lastKey = '';
    view();
    try {
      await api.rpc('imposter_cast_vote', { p_code: session.code, p_secret: session.secret, p_target: target });
    } catch (error) {
      state = before;
      lastKey = '';
      view();
      toast(error.message);
      $('vote-btn').disabled = false;
    }
    watcher.refresh();
  });

  const urlCode = (new URLSearchParams(location.search).get('code') || '').toUpperCase().slice(0, 4);
  if (session && urlCode && session.code !== urlCode) clearSession();

  if (urlCode) $('code').value = urlCode;
  else if (session) $('code').value = session.code;
  if (session) {
    const [first, second] = session.name.split(' & ');
    $('name').value = first;
    $('name2').value = second || '';
    setTeam(Boolean(second));
  }

  followPairs();

  fx.setupFullscreen($('fs-btn'));
  window.ImposterI18n.setupButton($('lang-btn'));
  fx.keepAwake();
  showPhotoPreview();
  showJoin();
  if (session && api.isReady) resume();
  if (!session) $('name').focus();
})();
