// Effekter og små hjelpere: avsløring av hvem som er ute, drap, konfetti, fullskjerm og skjerm som ikke slukner.
// Ingenting her blokkerer knapper, og alt slås av for de som har «reduser bevegelse» på.
window.ImposterFx = (() => {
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

  function enqueue(play, ms) {
    if (reduceMotion()) return;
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
    const faces = avatars.map((avatar) => `<div class="fx-avatar">${avatar}</div>`).join('<div class="fx-vs">VS</div>');
    enqueue(() => overlay('fx-reveal', `<div class="fx-card"><div class="fx-faces">${faces}</div><div class="fx-title">${esc(title)}</div><div class="fx-text">${esc(text)}</div></div>`, 3200), 3200);
  }

  // Spenning før avsløringen: «The votes are in …» med trommer. `sound` spilles samtidig.
  // Med «reduser bevegelse» hoppes overlegget over, men lyden spilles fortsatt.
  function suspense({ title = 'The votes are in…', sound } = {}) {
    if (reduceMotion()) {
      if (sound) sound();
      return;
    }
    enqueue(() => {
      if (sound) sound();
      overlay('fx-suspense', `<div class="fx-card"><div class="fx-drum">🥁</div><div class="fx-title">${esc(title)}</div><div class="fx-dots"><i></i><i></i><i></i></div></div>`, 2300);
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
  const RPS_NAME = { rock: 'Rock', paper: 'Paper', scissors: 'Scissors' };

  // Stor intro når duellen starter
  function duelIntro({ a, b }) {
    enqueue(() => overlay('fx-duel-intro', `<div class="fx-card">
      <div class="fx-title duel-word">⚔️ DUEL!</div>
      <div class="fx-faces duel-faces">
        <div class="duel-in left"><div class="fx-avatar">${a.avatar}</div><b>${esc(a.name)}</b></div>
        <div class="fx-vs">VS</div>
        <div class="duel-in right"><div class="fx-avatar">${b.avatar}</div><b>${esc(b.name)}</b></div>
      </div>
      <div class="fx-text">One impostor. One crew. Rock, paper, scissors: first to 3 wins!</div>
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
      <div class="rps-chant"><span>Rock</span><span>Paper</span><span>Scissors</span><span class="shoot">Shoot!</span></div>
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
      const status = d.winnerId ? (d.winnerId === id ? '🏆 Winner' : '') : played.has(id) ? '✅ Ready' : '🤔 Choosing…';
      return `<div class="duel-fighter ${who}${cls}${played.has(id) && !d.winnerId ? ' ready' : ''}">
        <div class="avatar duel-av">${avatarHtml(player)}</div>
        <b class="duel-name">${esc(player.name)}${id === meId ? ' (you)' : ''}</b>
        <div class="duel-pips" aria-label="${score} points">${pips(score)}</div>
        <div class="duel-status">${status}</div>
      </div>`;
    };
    return `<div class="duel-arena${calm ? ' calm' : ''}">
      <div class="duel-row">${fighter(d.a, d.scoreA, 'a')}<div class="duel-vs">VS</div>${fighter(d.b, d.scoreB, 'b')}</div>
      <div class="duel-sub">${d.winnerId ? 'The duel is over' : `Round ${d.round} · First to 3 wins`}</div>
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
      const title = round.w === 'tie' ? 'Tie! Go again' : `${(round.w === 'a' ? a : b).name} wins round ${round.round}!`;
      once(`${keyPrefix}duel-${d.a}-${d.b}-${round.round}`, () => {
        then(() => sound('rps'));
        duelRound({ a, b, aMove: round.a, bMove: round.b, w: round.w, title, score });
      });
    }
  }

  // Vinnershow når spillet er slutt
  function winner({ crew, title, text }) {
    const cls = crew ? 'crew' : 'imp';
    enqueue(() => overlay(`fx-winner ${cls}`, `<div class="fx-card"><div class="fx-trophy">${crew ? '🏆' : '🎭'}</div><div class="fx-title">${esc(title)}</div><div class="fx-text">${esc(text)}</div></div>`, 3800), 3800);
  }

  function kill({ avatar, title }) {
    enqueue(() => overlay('fx-kill', `<div class="fx-card"><div class="fx-skull">💀</div><div class="fx-faces"><div class="fx-avatar">${avatar}</div></div><div class="fx-title">${esc(title)}</div></div>`, 3000), 3000);
  }

  function banner(text) {
    enqueue(() => {
      const el = document.createElement('div');
      el.className = 'fx-banner';
      el.textContent = text;
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 1800);
    }, 1800);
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

      const colors = dark ? ['#b8165c', '#4a1fb0', '#23153f', '#c78a00'] : ['#ffcc33', '#ff3d8b', '#7b3cff', '#2de2e6', '#ffffff', '#ffe9a8'];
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
      button.textContent = active() ? '✕' : '⛶';
      button.setAttribute('aria-label', active() ? 'Exit fullscreen' : 'Fullscreen');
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

  // Det felles potten: en stolpe med to nivåmerker. Brukes av både elev- og vertssiden.
  const LEVELS = ['🔎 Clue', '🛡️ Shield', '🕵️ Detective', '💚 Revive', '🗳️ Vote reveal', '⚖️ Double vote'];
  function potHtml(pot) {
    if (!pot) return '';
    const max = pot.goals[pot.goals.length - 1];
    const next = pot.level < LEVELS.length ? `Next: ${LEVELS[pot.level]} at ${pot.goals[pot.level]}` : 'All help is unlocked';
    const marks = pot.goals.map((goal, index) => `<span class="pot-mark${pot.level > index ? ' on' : ''}" style="left:${(goal / max) * 100}%" title="${LEVELS[index]}">${LEVELS[index].split(' ')[0]}</span>`).join('');
    const shield = `${pot.shield ? '<span class="pill ok">🛡️ Shield ready</span> ' : ''}${pot.revive > 0 ? '<span class="pill ok">💚 Revive waiting</span> ' : ''}${pot.doubleVote ? '<span class="pill ok">⚖️ Double vote ready</span>' : ''}`;
    return `<div class="pot-head"><strong>Team pot</strong><span>${pot.points} points</span></div>
      <div class="pot-track"><div class="pot-fill" style="width:${Math.min(100, (pot.points / max) * 100)}%"></div>${marks}</div>
      <div class="pot-next">${next} ${shield}</div>`;
  }

  return { reveal, suspense, then, winner, duelIntro, duelRound, duelHtml, duelEffects, RPS, RPS_NAME, kill, banner, confetti, setupFullscreen, keepAwake, potHtml };
})();
