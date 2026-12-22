// Effekter og små hjelpere: avsløring av hvem som er ute, drap, konfetti, fullskjerm og skjerm som ikke slukner.
// Ingenting her blokkerer knapper, og alt slås av for de som har «reduser bevegelse» på.
window.ImposterFx = (() => {
  const { t, list } = window.ImposterI18n;
  const { icon } = window.ImposterIcons;
  const reduceMotion = () => Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function esc(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // Effektene spilles av etter hverandre, så de aldri kolliderer.
  const queue = [];
  let playing = false;

  function next() {
    const step = queue.shift();
    if (!step) {
      playing = false;
      return;
    }
    playing = true;
    step.play();
    setTimeout(next, step.ms);
  }

  function enqueue(play, ms, always = false) {
    if (reduceMotion() && !always) return;
    queue.push({ play, ms });
    if (!playing) next();
  }

  function overlay(className, html, ms) {
    const el = document.createElement('div');
    el.className = `fx-overlay ${className}`;
    el.innerHTML = html;
    document.body.appendChild(el);
    setTimeout(() => el.classList.add('leaving'), ms - 350);
    setTimeout(() => el.remove(), ms);
  }

  // Avatarene er ferdig HTML fra siden (bilde eller emoji). Tittel og tekst er vanlig tekst.
  function reveal({ avatars, title, text }) {
    const faces = avatars.map((avatar) => `<div class="fx-avatar">${avatar}</div>`).join('');
    enqueue(() => overlay('fx-reveal', `<div class="fx-card"><div class="fx-faces">${faces}</div><div class="fx-title">${esc(title)}</div><div class="fx-text">${esc(text)}</div></div>`, 3200), 3200);
  }

  // Spenning før avsløringen: «The votes are in …» med trommer. `sound` spilles samtidig.
  // Med «reduser bevegelse» hoppes overlegget over, men lyden spilles fortsatt.
  function suspense({ title = t('The votes are in …'), sound } = {}) {
    if (reduceMotion()) {
      if (sound) sound();
      return;
    }
    enqueue(() => {
      if (sound) sound();
      overlay('fx-suspense', `<div class="fx-card"><div class="fx-title">${esc(title)}</div><div class="fx-dots"><i></i><i></i><i></i></div></div>`, 2300);
    }, 2300);
  }

  // Kjør noe (for eksempel en lyd) i rett rekkefølge i køen.
  function then(run) {
    if (reduceMotion()) {
      run();
      return;
    }
    enqueue(run, 0);
  }


  // ---- Duellen: stein, saks, papir
  const RPS = { rock: '✊', paper: '✋', scissors: '✌️' };
  const RPS_NAME = { rock: t('Rock'), paper: t('Paper'), scissors: t('Scissors') };

  // Stor intro når duellen starter
  function duelIntro({ a, b }) {
    enqueue(() => overlay('fx-duel-intro', `<div class="fx-card">
      <div class="fx-title duel-word">${t('Duel!')}</div>
      <div class="fx-faces duel-faces">
        <div class="duel-in left"><div class="fx-avatar">${a.avatar}</div><b>${esc(a.name)}</b></div>
        <div class="fx-vs">${icon('duel')}</div>
        <div class="duel-in right"><div class="fx-avatar">${b.avatar}</div><b>${esc(b.name)}</b></div>
      </div>
      <div class="fx-text">${t('One impostor. One crew. First to 3 wins!')}</div>
    </div>`, 4200), 4200);
  }

  // Én runde: «Rock, paper, scissors, shoot!», så vises trekkene og hvem som vant
  function duelRound({ a, b, aMove, bMove, w, title, score }) {
    const side = (who, player, move) => `<div class="rps-side ${who}${w === who ? ' win' : w !== 'tie' ? ' lose' : ''}">
        <div class="rps-hand"><span class="rps-fist">✊</span><span class="rps-move">${RPS[move] || '❔'}</span></div>
        <div class="rps-move-name">${RPS_NAME[move] || ''}</div>
        <div class="fx-avatar">${player.avatar}</div>
        <b>${esc(player.name)}</b>
      </div>`;
    enqueue(() => overlay(`fx-rps${w === 'tie' ? ' tie' : ''}`, `<div class="fx-card">
      <div class="rps-chant">${t('Rock, paper, scissors, shoot!').split(', ').map((word, i) => `<span${i === 3 ? ' class="shoot"' : ''}>${word}</span>`).join('')}</div>
      <div class="rps-row">${side('a', a, aMove)}<div class="rps-score">${esc(score)}</div>${side('b', b, bMove)}</div>
      <div class="fx-title">${esc(title)}</div>
    </div>`, 4300), 4300);
  }

  // Arenaen som vises på tavla, lærerskjermen og mobilene mens duellen pågår
  function duelHtml(state, avatarHtml, { meId = null, calm = false } = {}) {
    const d = state.duel;
    if (!d) return '';
    const byId = new Map(state.players.map((player) => [player.id, player]));
    const played = new Set(d.played || []);
    const pips = (n) => [0, 1, 2].map((i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('');
    const fighter = (id, score, who) => {
      const player = byId.get(id) || { name: '?', avatar: '❔' };
      const cls = d.winnerId ? (d.winnerId === id ? ' win' : ' lose') : '';
      const status = d.winnerId ? (d.winnerId === id ? t('Winner') : '') : played.has(id) ? `${icon('check')}${t('Ready')}` : t('Choosing …');
      return `<div class="duel-fighter ${who}${cls}${played.has(id) && !d.winnerId ? ' ready' : ''}">
        <div class="avatar duel-av">${avatarHtml(player)}</div>
        <b class="duel-name">${esc(id === meId ? t('{name} (you)', { name: player.name }) : player.name)}</b>
        <div class="duel-pips" role="img" aria-label="${t('{n} points in the duel', { n: score })}">${pips(score)}</div>
        <div class="duel-status">${status}</div>
      </div>`;
    };
    return `<div class="duel-arena${calm ? ' calm' : ''}">
      <div class="duel-row">${fighter(d.a, d.scoreA, 'a')}<div class="duel-vs">${icon('duel')}</div>${fighter(d.b, d.scoreB, 'b')}</div>
      <div class="duel-sub">${d.winnerId ? t('The duel is over') : t('Round {n}. First to 3 wins.', { n: d.round })}</div>
    </div>`;
  }

  // Spiller av duelleffektene som ikke er vist ennå. `once` hindrer at noe spilles to ganger.
  function duelEffects({ state, once, keyPrefix, avatarHtml, sound = () => {} }) {
    const d = state.duel;
    if (!d) return;
    const byId = new Map(state.players.map((player) => [player.id, player]));
    const info = (id) => {
      const player = byId.get(id) || { name: '?', avatar: '❔' };
      return { name: player.name, avatar: avatarHtml(player) };
    };
    const a = info(d.a);
    const b = info(d.b);
    once(`${keyPrefix}duel-${d.a}-${d.b}`, () => {
      then(() => sound('duel'));
      duelIntro({ a, b });
    });
    let sa = 0;
    let sb = 0;
    for (const round of d.history || []) {
      if (round.w === 'a') sa += 1;
      if (round.w === 'b') sb += 1;
      const score = `${sa} – ${sb}`;
      const title = round.w === 'tie' ? t('Tie! Go again') : t('{name} wins round {n}!', { name: (round.w === 'a' ? a : b).name, n: round.round });
      once(`${keyPrefix}duel-${d.a}-${d.b}-${round.round}`, () => {
        then(() => sound('rps'));
        duelRound({ a, b, aMove: round.a, bMove: round.b, w: round.w, title, score });
      });
    }
  }

  // Vinnershow når spillet er slutt
  function winner({ crew, title, text }) {
    const cls = crew ? 'crew' : 'imp';
    enqueue(() => overlay(`fx-winner ${cls}`, `<div class="fx-card"><div class="fx-trophy">${icon(crew ? 'trophy' : 'mask')}</div><div class="fx-title">${esc(title)}</div><div class="fx-text">${esc(text)}</div></div>`, 3800), 3800);
  }

  function kill({ avatar, title }) {
    if (reduceMotion()) return void banner(title, 'skull');
    enqueue(() => overlay('fx-kill', `<div class="fx-card"><div class="fx-faces"><div class="fx-avatar">${avatar}</div></div><div class="fx-title">${esc(title)}</div></div>`, 2800), 2800);
  }

  // Korte beskjeder vises også med «reduser bevegelse», bare uten animasjon.
  const BANNER_MS = 4000;
  function banner(text, name = '') {
    enqueue(() => {
      const el = document.createElement('div');
      el.className = 'fx-banner';
      el.setAttribute('role', 'status');
      el.innerHTML = `${name ? icon(name) : ''}<span>${esc(text)}</span>`;
      document.body.appendChild(el);
      setTimeout(() => el.remove(), BANNER_MS);
    }, BANNER_MS, true);
  }

  // Hintene fra fellespotten må rekke å bli lest høyt. De har egen kø og egen plass under de andre
  // beskjedene, så de aldri forsinker natt, drap eller sabotasje. Et trykk lukker hintet.
  const HINT_MS = 10000;
  const hints = [];
  function nextHint() {
    const [text, name] = hints[0];
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'fx-banner fx-hint';
    el.innerHTML = `${icon(name)}<span role="status">${esc(text)}</span>${icon('x')}`;
    document.body.appendChild(el);
    let timer = null;
    const close = () => {
      clearTimeout(timer);
      el.remove();
      hints.shift();
      if (hints.length) nextHint();
    };
    timer = setTimeout(close, HINT_MS);
    el.addEventListener('click', close);
  }
  function hint(text, name) {
    hints.push([text, name]);
    if (hints.length === 1) nextHint();
  }

  // Konfetti i lyse farger, eller færre og mørkere biter når impostorene vinner.
  function confetti({ dark = false } = {}) {
    enqueue(() => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      const ratio = window.devicePixelRatio || 1;
      const canvas = document.createElement('canvas');
      canvas.className = 'fx-confetti';
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      document.body.appendChild(canvas);
      const ctx = canvas.getContext('2d');
      ctx.scale(ratio, ratio);

      const colors = dark ? ['#d70015', '#8e8e93', '#48484a'] : ['#0a84ff', '#30d158', '#ffd60a', '#ff9f0a', '#64d2ff', '#ffffff'];
      const pieces = Array.from({ length: dark ? 70 : 150 }, () => ({
        x: Math.random() * width,
        y: -20 - Math.random() * height * 0.6,
        vx: (Math.random() - 0.5) * 3,
        vy: 2 + Math.random() * 4,
        size: 7 + Math.random() * 9,
        angle: Math.random() * Math.PI * 2,
        spin: (Math.random() - 0.5) * 0.3,
        color: colors[Math.floor(Math.random() * colors.length)],
      }));

      const start = performance.now();
      (function frame(now) {
        ctx.clearRect(0, 0, width, height);
        for (const piece of pieces) {
          piece.x += piece.vx;
          piece.y += piece.vy;
          piece.vy += 0.04;
          piece.angle += piece.spin;
          ctx.save();
          ctx.translate(piece.x, piece.y);
          ctx.rotate(piece.angle);
          ctx.fillStyle = piece.color;
          ctx.fillRect(-piece.size / 2, -piece.size / 4, piece.size, piece.size / 2);
          ctx.restore();
        }
        if (now - start < 5500) requestAnimationFrame(frame);
        else canvas.remove();
      })(start);
    }, 0);
  }

  // Fullskjerm-knapp. Vises bare der nettleseren støtter det og siden ikke allerede er en app.
  function setupFullscreen(button) {
    if (!button) return;
    const root = document.documentElement;
    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone;
    if (!request || !exit || standalone) return;
    const active = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    const update = () => {
      button.innerHTML = icon(active() ? 'window' : 'fullscreen');
      button.setAttribute('aria-label', active() ? t('Exit fullscreen') : t('Fullscreen'));
    };
    button.hidden = false;
    update();
    button.addEventListener('click', async () => {
      try {
        if (active()) await exit.call(document);
        else await request.call(root);
      } catch { /* nettleseren sa nei */ }
    });
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('webkitfullscreenchange', update);
  }

  // Holder skjermen våken mens siden er åpen, så den ikke slukner midt i en runde.
  function keepAwake() {
    if (!('wakeLock' in navigator)) return;
    let lock = null;
    async function request() {
      try {
        lock = await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => { lock = null; });
      } catch { /* ikke tillatt akkurat nå */ }
    }
    request();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && !lock) request();
    });
  }

  // Skjoldet i denne runden. Målet er felles. Så stemmer alle på hvem det beskytter, og bare den som får det, vet det.
  // En eldre database sender ikke `shield`. Da vises ingenting.
  function shieldHtml(state) {
    const shield = state.shield;
    if (!shield) return '';
    const box = (cls, name, title, side, rest) => `<div class="shield ${cls}">${icon(name)}<div class="shield-body"><div class="shield-head"><strong>${title}</strong><span>${side}</span></div>${rest}</div></div>`;
    if (shield.given && state.phase === 'quest') return box('ready', 'shield-check', t('The shield is given out'), '', `<p>${t('One of you is safe tonight. It is a secret who.')}</p>`);
    if (shield.given) return box('ready', 'shield-check', t('The shield is given out'), '', `<p>${state.players.some((p) => p.id === state.meId && !p.eliminated) ? t('One of you is safe tonight. Hold the button to see if it is you.') : t('One of you is safe tonight. It is a secret who.')}</p>`);
    if (shield.ready) return box('ready', 'shield-check', t('Shield is ready'), '', `<p>${t('A vote decides who it protects tonight.')}</p>`);
    const values = { n: shield.points, total: shield.goal };
    if (state.phase !== 'task') return box('none', 'shield', t('No shield tonight'), '', `<p>${shield.quest ? t('Nobody got the shield in this mission.') : t('The crew got {n} of {total} right answers.', values)}</p>`);
    const left = shield.goal - shield.points;
    return box('', 'shield', t('Shield'), t('{n} of {total}', values), `<div class="progress"><div style="width:${(shield.points / shield.goal) * 100}%"></div></div>
      <p>${left === 1 ? t('One more right answer charges it.') : t('{n} more right answers charge it.', { n: left })}</p>`);
  }

  // Fellespotten: en stolpe med seks nivåer. Brukes av elev-, lærer- og tavlesiden.
  const LEVELS = [
    ['search', t('Clue')], ['clock', t('Extra time')], ['detective', t('Detective')],
    ['heart', t('Revive')], ['vote', t('Vote reveal')], ['scale', t('Double vote')],
  ];
  function potHtml(pot) {
    if (!pot) return '';
    const max = pot.goals[pot.goals.length - 1];
    const next = pot.level < LEVELS.length ? t('Next: {level} at {n}', { level: LEVELS[pot.level][1], n: pot.goals[pot.level] }) : t('All help is unlocked');
    const marks = pot.goals.map((goal, index) => `<span class="pot-mark${pot.level > index ? ' on' : ''}" style="left:${(goal / max) * 100}%" title="${LEVELS[index][1]}">${icon(LEVELS[index][0])}</span>`).join('');
    const pills = `${pot.revive > 0 ? `<span class="pill ok">${t('Revive waiting')}</span>` : ''}${pot.doubleVote ? `<span class="pill ok">${t('Double vote ready')}</span>` : ''}`;
    return `<div class="pot-head"><strong>${t('Team pot')}</strong><span>${t('{n} points', { n: pot.points })}</span></div>
      <div class="pot-track"><div class="pot-fill" style="width:${Math.min(100, (pot.points / max) * 100)}%"></div>${marks}</div>
      <div class="pot-next"><span>${next}</span>${pills}</div>`;
  }

  // ---- Hendelsene i spillet, like på elevens mobil, lærerskjermen og tavla.
  // `once` spiller hver hendelse én gang. `memory` husker potten og hvem som var ute sist.
  const SABOTAGE = {
    time: ['clock', t('Sabotage! 10 seconds are gone.')],
    freeze: ['freeze', t('Sabotage! Someone froze the tasks.')],
    drain: ['drain', t('Sabotage! The shield lost 3 points.')],
  };

  function gameEffects({ state, killed, memory, live, once, avatarHtml, meId = null, sfx = () => {}, onKill = () => {} }) {
    const { phase, result, pot, night, nightResult, shield } = state;
    const byId = new Map(state.players.map((player) => [player.id, player]));
    const nameOf = (id) => (byId.get(id) || {}).name;
    const key = (text) => `${text}-${state.code}`;
    const say = (id, sound, name, text) => once(key(id), () => { if (sound) sfx(sound); banner(text(), name); });

    // Noen er tilbake i spillet
    const out = new Set(state.players.filter((player) => player.eliminated).map((player) => player.id));
    if (live && memory.out) {
      const back = state.players.filter((player) => memory.out.has(player.id) && !out.has(player.id));
      if (back.length) {
        const names = list(back.map((player) => player.name));
        sfx('revive');
        banner(back.some((player) => player.id === meId) ? t('You are back in the game!') : back.length > 1 ? t('{names} are back!', { names }) : t('{names} is back!', { names }), 'heart');
      }
    }
    memory.out = out;

    for (const player of killed) {
      once(key(`kill-${player.id}`), () => {
        onKill(player);
        sfx('kill');
        kill({ avatar: avatarHtml(player), title: player.id === meId ? t('You were killed') : t('{name} was killed', { name: player.name }) });
      });
    }

    if (['result', 'duel', 'over'].includes(phase) && result) {
      once(key(`result-${result.round}`), () => {
        const gone = result.eliminatedId ? byId.get(result.eliminatedId) : null;
        const tied = state.players.filter((player) => (result.runoffIds || []).includes(player.id) && !player.eliminated);
        suspense({ sound: () => sfx('drumroll') });
        then(() => sfx(gone ? 'out' : 'tie'));
        if (gone) {
          reveal({ avatars: [avatarHtml(gone)], title: gone.id === meId ? t('You are out!') : t('{name} is out!', { name: gone.name }), text: t('Got the most votes ({n})', { n: result.counts[gone.id] }) });
          if (result.role) {
            const bad = result.role === 'impostor';
            suspense({ title: t('{name} was …', { name: gone.name }), sound: () => sfx('drumroll') });
            then(() => sfx(bad ? 'shield' : 'lose'));
            reveal({ avatars: [icon(bad ? 'mask' : 'user')], title: bad ? t('An impostor!') : t('Crew!'), text: bad ? t('Well spotted.') : t('That was a mistake.') });
          }
        }
        else if (tied.length >= 2) reveal({ avatars: tied.map((player) => avatarHtml(player)), title: t('Tie!'), text: t('A runoff vote is next') });
        else reveal({ avatars: [icon('tie')], title: t('Tie'), text: t('Nobody was voted out') });
      });
    }

    // Nivåene i potten
    const level = pot ? pot.level : 0;
    const levels = [
      ['clue', 'search', () => { const name = nameOf((state.clueIds || [])[0]); return name ? t('Clue! {name} is crew.', { name }) : t('Clue unlocked'); }],
      ['level', 'clock', () => (state.mode === 'long' ? t('Extra time! One more minute for every mission.') : t('Extra time! 15 more seconds in every task round.'))],
      ['level', 'detective', () => t(state.mode === 'long' ? 'Detective! Look closer at: {names}.' : 'Detective! At least one impostor is among: {names}.', { names: list((state.detectiveIds || []).map(nameOf).filter(Boolean)) })],
      ['level', 'heart', () => t('Revive ready. The next crew member who goes out comes back.')],
      ['level', 'vote', () => t('Vote reveal! Now you can see who voted for whom.')],
      ['level', 'scale', () => t('Double vote ready. Crew votes count twice in the next vote.')],
    ];
    levels.slice(0, level).forEach(([sound, name, text], index) => {
      if (index === 2 && !state.detectiveIds) return;
      once(key(`level${index + 1}`), () => { sfx(sound); hint(text(), name); });
    });

    // Skjoldet og sabotasjene i oppgaverunden. Alle får vite hva som skjedde, aldri hvem som gjorde det.
    if (phase === 'task' && state.task) {
      const round = nightResult ? nightResult.night : state.task.night;
      (state.task.sabotages || []).forEach((kind, index) => {
        if (SABOTAGE[kind]) say(`sabotage-${round}-${index}`, 'tie', SABOTAGE[kind][0], () => SABOTAGE[kind][1]);
      });
      if (shield && shield.ready) say(`shield-ready-${round}`, 'shield', 'shield-check', () => t('The shield is ready! Soon you vote on who gets it.'));
    }

    // Oppdraget i langspillet
    if (phase === 'quest' && state.quest.step === 'run') say(`quest-run-${state.roundNo}`, 'start', 'target', () => t('The mission starts now!'));
    if (phase === 'quest' && state.quest.step === 'talk') {
      once(key(`quest-talk-${state.roundNo}`), () => {
        const { approved, points } = state.quest;
        suspense({ title: t('The teacher has decided …'), sound: () => sfx('drumroll') });
        then(() => sfx(approved ? 'shield' : 'tie'));
        reveal({ avatars: [icon(approved ? 'check' : 'x')], title: approved ? t('The mission is approved!') : t('The mission is not approved'), text: approved ? t('{n} points to the team pot.', { n: points }) : t('No points this time.') });
      });
    }

    // Kortene til impostorene brukes om natten
    if (live && memory.pot && pot) {
      if (phase === 'night' && memory.phase === 'night' && memory.pot.shield && !pot.shield) { sfx('kill'); banner(t('The shield was broken!'), 'shield'); }
      if (pot.points < memory.pot.points) banner(t('Someone stole points from the pot!'), 'minus');
    }
    memory.pot = pot ? { shield: pot.shield, points: pot.points } : null;
    memory.phase = phase;

    if (phase === 'night') say(`night-${night.no}`, 'night', 'moon', () => t('Night falls'));
    if (['ready', 'task', 'quest', 'result'].includes(phase) && nightResult && !nightResult.killedId) {
      if (nightResult.shielded) say(`shielded-${nightResult.night}`, 'shield', 'shield-check', () => t('The shield saved someone!'));
      else say(`morning-${nightResult.night}`, 'morning', 'sun', () => t('Morning. Nobody was killed.'));
    }
    if (phase === 'result' && shield && shield.given) say(`shield-given-${state.round}`, 'shield', 'shield-check', () => t('The shield is given out in secret.'));
    if (phase === 'finale') say(`finale-${state.round}`, 'vote', 'trophy', () => t('The finale!'));
    if (phase === 'guess') say(`guess-${night ? night.no : state.roundNo}`, 'vote', 'eye', () => t('Guess round! Who do you suspect?'));
    if (phase === 'voting') {
      if (state.doubleRound) say(`double-${state.round}`, 'vote', 'scale', () => t('Double vote! Crew votes count twice.'));
      else say(`vote-${state.round}`, null, 'vote', () => (state.inRunoff ? t('Runoff vote!') : t('Time to vote!')));
    }

    duelEffects({ state, once, keyPrefix: key(''), avatarHtml, sound: sfx });

    if (phase === 'over') {
      once(key('over'), () => {
        const crew = state.winner === 'crew';
        then(() => sfx(crew ? 'fanfare' : 'lose'));
        confetti({ dark: !crew });
        winner({ crew, title: crew ? t('The crew wins!') : t('The impostors win!'), text: crew ? t('All the impostors are out.') : t('The impostors fooled everyone!') });
      });
    }
  }

  // Hvem som ble drept i natt, som én linje. Tom når det ikke er noe å si.
  function nightNote(state, killed) {
    const quiet = Boolean(state.nightResult && !state.nightResult.killedId);
    const quietText = !quiet ? '' : state.nightResult.shielded ? t('The shield saved someone last night.') : t('Nobody was killed last night.');
    if (!killed.length) return quietText;
    const names = list(killed.map((player) => player.name));
    return `${killed.length > 1 ? t('{names} were killed.', { names }) : t('{names} was killed.', { names })} ${quietText}`.trim();
  }

  // Runden på skjermen følger nettene. Avstemmingene teller for seg selv i databasen, fordi en omstemning er en egen avstemning.
  // En eldre database sender ikke roundNo.
  const roundNo = (state) => state.roundNo || (state.nightResult && state.nightResult.night) || 0;

  // To på samme mobil heter «Ola & Kari».
  const isPair = (player) => / & /.test(player.name);
  function joinedText(players) {
    const pairs = players.filter(isPair).length;
    return pairs ? t('{n} teams, {p} pupils', { n: players.length, p: players.length + pairs }) : t('{n} joined', { n: players.length });
  }

  // Gjetterunden: hvem som tror hva, samlet per mistenkt. Flest øverst.
  function guessGroups(state) {
    const byId = new Map(state.players.map((player) => [player.id, player]));
    const groups = new Map();
    for (const { voterId, targetId } of (state.guess && state.guess.list) || []) {
      const voter = byId.get(voterId);
      if (!voter || !byId.has(targetId)) continue;
      if (!groups.has(targetId)) groups.set(targetId, { player: byId.get(targetId), voters: [] });
      groups.get(targetId).voters.push(voter);
    }
    return [...groups.values()].sort((a, b) => b.voters.length - a.voters.length);
  }

  const clock = (left) => (left >= 3600 ? `${Math.floor(left / 3600)}:${String(Math.floor(left / 60) % 60).padStart(2, '0')}` : `${Math.floor(left / 60)}`) + `:${String(left % 60).padStart(2, '0')}`;

  return { clock, guessGroups, reveal, suspense, then, winner, duelHtml, RPS_NAME, kill, banner, confetti, setupFullscreen, keepAwake, potHtml, shieldHtml, gameEffects, nightNote, roundNo, isPair, joinedText, SABOTAGE };
})();
