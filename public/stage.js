// Scenen på tavla (/board): en levende visning tegnet med Phaser, bak teksten og tallene.
// Scenen er bare en visning av spillets tilstand. Den får samme tilstand som tavla, som aldri kjenner
// hemmelige nøkler. Her brukes derfor aldri impostor-lister: ingen kan se hvem som er impostor før spillet er slutt.
// Hvis Phaser ikke laster, eller scenen er slått av, fungerer resten av siden som vanlig.
window.ImposterStage = (() => {
  const KEY = 'imposter-scene';
  const MAX_AVATARS = 40;
  const FONT = "-apple-system, BlinkMacSystemFont, Inter, 'Segoe UI', sans-serif";
  const { t } = window.ImposterI18n;
  let on = true;
  try { on = localStorage.getItem(KEY) !== 'off'; } catch { /* privat modus */ }
  const reduceMotion = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  let container = null;
  let wrap = null;
  let game = null;
  let scene = null;
  let loading = null;
  let latest = null; // { state, photos }
  const textures = new Set();
  const members = new Map(); // spiller-id -> { box, label, ghost, home }

  function load() {
    if (window.Phaser) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/vendor/phaser.min.js';
      script.onload = resolve;
      script.onerror = () => reject(new Error('Phaser did not load'));
      document.head.appendChild(script);
    });
    return loading;
  }

  // ---- avatarer: en sirkel med emoji eller bilde, tegnet til en tekstur
  function avatarTexture(player, photo) {
    const key = `av-${player.id}-${photo ? photo.length : 'e'}`;
    if (scene.textures.exists(key)) return key;
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#3a3a3c';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `${size * 0.56}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(player.avatar, size / 2, size / 2 + 6);
    scene.textures.addCanvas(key, canvas);
    textures.add(key);
    if (photo) {
      const image = new Image();
      image.onload = () => {
        const crop = document.createElement('canvas');
        crop.width = size;
        crop.height = size;
        const c = crop.getContext('2d');
        c.beginPath();
        c.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
        c.clip();
        c.drawImage(image, 0, 0, size, size);
        const photoKey = `${key}-photo`;
        if (!scene.textures.exists(photoKey)) scene.textures.addCanvas(photoKey, crop);
        const member = members.get(player.id);
        if (member) member.sprite.setTexture(photoKey);
      };
      image.src = photo;
    }
    return key;
  }

  // ---- små tegnede teksturer (ingen bildefiler)
  function makeTextures(s) {
    const g = s.make.graphics({ x: 0, y: 0, add: false });
    g.fillStyle(0xffffff, 1);
    g.fillCircle(8, 8, 8);
    g.generateTexture('dot', 16, 16);
    g.clear();
    // hake på grønn bunn: har stemt
    g.fillStyle(0x30d158, 1);
    g.fillCircle(32, 32, 32);
    g.lineStyle(7, 0x0b0b0f, 1);
    g.beginPath().moveTo(18, 33).lineTo(28, 43).lineTo(46, 22).strokePath();
    g.generateTexture('check', 64, 64);
    g.clear();
    // tre prikker: jobber med en oppgave
    g.fillStyle(0xf5f5f7, 1);
    g.fillRoundedRect(0, 0, 72, 40, 20);
    g.fillStyle(0x62626a, 1);
    for (const x of [20, 36, 52]) g.fillCircle(x, 20, 5);
    g.generateTexture('bubble', 72, 40);
    g.clear();
    // pult med skjerm
    g.fillStyle(0x48484a, 1);
    g.fillRoundedRect(0, 34, 160, 14, 7);
    g.fillRect(16, 46, 8, 22);
    g.fillRect(136, 46, 8, 22);
    g.fillStyle(0x2c2c2e, 1);
    g.fillRoundedRect(104, 4, 40, 30, 5);
    g.fillStyle(0x0a84ff, 1);
    g.fillRoundedRect(108, 8, 32, 22, 3);
    g.generateTexture('desk', 160, 70);
    g.destroy();
  }

  function build(s) {
    scene = s;
    makeTextures(s);
    const { width, height } = s.scale;
    s.cameras.main.setBackgroundColor('rgba(0,0,0,0)');

    s.ground = s.add.rectangle(0, 0, width, 2, 0x48484a, 1).setOrigin(0, 0.5).setDepth(0);
    layout();
    s.scale.on('resize', layout);
    sync();
  }

  // Gulvet følger fasen: i oppgaverunden står pultene i et rutenett, og da er det ingen gulvlinje.
  function placeGround(m) {
    scene.ground.setPosition(0, m.cy + m.size / 2 - 2).setSize(scene.scale.width, 2).setVisible(!m.task);
  }

  function layout() {
    if (!scene) return;
    if (latest) sync();
    else placeGround({ cy: scene.scale.height * 0.85, size: 40 });
    for (const member of members.values()) place(member, false);
  }

  // Et bånd nederst er til avatarene. Teksten og tallene i tavla får resten (bredden i --band).
  function metrics() {
    const { width, height } = scene.scale;
    const lobby = latest && latest.state.phase === 'lobby';
    const count = Math.max(1, latest ? Math.min(MAX_AVATARS, latest.state.players.length) : 1);
    if (latest && latest.state.phase === 'task') {
      // Oppgaverunden: scenen blir høy, og hver avatar får en egen pult i et rutenett.
      const band = Math.round(height * 0.7);
      const areaW = width * 0.94;
      const areaH = band - 30;
      const cols = Math.min(count, Math.max(1, Math.round(Math.sqrt((count * areaW) / areaH))));
      const rows = Math.ceil(count / cols);
      const cellW = areaW / cols;
      const cellH = areaH / rows;
      const size = Math.max(26, Math.min(80, cellW * 0.6, cellH * 0.46));
      return { width, height, band, size, cy: height - 20, lobby: false, task: { cols, rows, cellW, cellH, x0: width * 0.03, y0: height - band + 10 } };
    }
    const band = lobby ? 64 : Math.round(height * 0.22);
    const fit = width / (count + 1.2);
    const size = lobby ? Math.min(40, fit) : Math.max(30, Math.min(84, band * 0.55, fit));
    const cy = height - band + (lobby ? band / 2 : 14 + size / 2);
    return { width, height, band, size, cy, lobby };
  }

  // Hvor en spiller står i hver fase
  function target(member, index, count) {
    const m = metrics();
    const phase = latest.state.phase;
    const slot = (index + 0.5) / Math.max(1, count);
    const x = m.width * (0.07 + slot * 0.86);
    if (phase === 'task' && m.task) {
      const col = index % m.task.cols;
      const row = Math.floor(index / m.task.cols);
      return { x: m.task.x0 + (col + 0.5) * m.task.cellW, y: m.task.y0 + (row + 0.42) * m.task.cellH };
    }
    if (phase === 'lobby') return { x: m.width * (0.08 + Math.random() * 0.84), y: m.cy - Math.random() * 10 };
    if (['voting', 'guess', 'finale'].includes(phase)) return { x, y: m.cy - (index % 2) * 8 - (member.voted ? 22 : 0) };
    if (phase === 'over') return { x, y: m.cy - (index % 3) * 6 };
    return { x, y: m.cy };
  }

  function place(member, animate) {
    const to = target(member, member.index, member.count);
    member.home = to;
    // En gammel bevegelse stoppes, ellers kan den dra avataren til et sted som gjaldt før scenen skiftet størrelse.
    if (member.move) member.move.stop();
    member.move = null;
    if (!animate || reduceMotion) {
      member.box.setPosition(to.x, to.y);
      return;
    }
    member.move = scene.tweens.add({ targets: member.box, x: to.x, y: to.y, duration: 900 + Math.random() * 500, ease: 'Sine.easeInOut' });
  }

  function sync() {
    if (!scene || !latest || !on) return;
    const { state, photos } = latest;
    const players = state.players.slice(0, MAX_AVATARS);
    const phase = state.phase;
    const m = metrics();
    const size = m.size;
    placeGround(m);
    if (wrap) {
      wrap.style.setProperty('--band', `${m.band}px`);
      wrap.dataset.phase = phase;
    }
    const keep = new Set(players.map((player) => player.id));

    for (const [id, member] of members) {
      if (!keep.has(id)) {
        member.box.destroy();
        members.delete(id);
      }
    }

    players.forEach((player, index) => {
      let member = members.get(player.id);
      const photo = photos && photos[player.id];
      if (!member) {
        const key = avatarTexture(player, photo);
        const shadow = scene.add.image(0, 0, 'dot').setTint(0x000000).setAlpha(0.35);
        const sprite = scene.add.image(0, 0, key);
        const label = scene.add.text(0, 0, player.name, { fontFamily: FONT, fontSize: '14px', fontStyle: '500', color: '#f5f5f7' }).setOrigin(0.5, 0);
        const zzz = scene.add.text(0, 0, 'z z', { fontFamily: FONT, fontSize: '18px', fontStyle: '600', color: '#a1a1a6' }).setOrigin(0.5, 1).setVisible(false);
        // Til oppgaverunden: pult, fremdriftsring, tenkeboble. Til avstemmingen: hake.
        const desk = scene.add.image(0, 0, 'desk').setVisible(false);
        const ring = scene.add.graphics().setVisible(false);
        const bubble = scene.add.image(0, 0, 'bubble').setVisible(false);
        const check = scene.add.image(0, 0, 'check').setVisible(false);
        const box = scene.add.container(scene.scale.width / 2, scene.scale.height * 0.8, [shadow, ring, sprite, desk, label, zzz, bubble, check]).setDepth(3);
        member = { box, sprite, shadow, label, zzz, desk, ring, bubble, check, index, count: players.length, ghost: false, bob: null, answers: 0, voted: false, thinking: null };
        members.set(player.id, member);
        // spretter inn
        box.setScale(0);
        scene.tweens.add({ targets: box, scale: 1, duration: 350, ease: 'Cubic.easeOut' });
        place(member, false);
      }
      member.index = index;
      member.count = players.length;
      member.sprite.setDisplaySize(size, size);
      member.label.setY(m.task ? size * 0.92 : size / 2 + 4).setFontSize(Math.max(12, Math.min(20, size * 0.26)));
      const labelSpace = m.task ? m.task.cellW : 0;
      // Navnene vises bare ved pultene. Ellers står de i listen til høyre. Lange navn kortes ned.
      let name = player.name;
      member.label.setVisible(Boolean(m.task)).setText(name);
      while (m.task && member.label.width > labelSpace - 6 && name.length > 3) {
        name = name.slice(0, -1).trim();
        member.label.setText(`${name}…`);
      }
      member.shadow.setVisible(!m.task).setPosition(0, size / 2 - 2).setDisplaySize(size * 0.9, size * 0.22);
      member.zzz.setY(-size / 2 - 2);

      // spøkelse når man er ute
      const ghost = Boolean(player.eliminated);
      if (ghost !== member.ghost) {
        member.ghost = ghost;
        scene.tweens.add({ targets: member.box, alpha: ghost ? 0.38 : 1, duration: 600 });
      }
      member.zzz.setVisible(phase === 'night' && !ghost);
      decorate(member, player, phase, size);

      // liten hopping eller flyting så scenen lever
      if (!reduceMotion && !member.bob) {
        member.bob = scene.tweens.add({ targets: member.sprite, y: -3, duration: 1200 + (index % 5) * 120, yoyo: true, repeat: -1, ease: 'Sine.easeInOut', delay: index * 70 });
      }
    });

    setPhase(phase, players);
  }

  // Oppgaverunden og avstemmingen: bare det som er åpent for alle (antall svar, om en oppgave er åpen, hvem som har stemt).
  function decorate(member, player, phase, size) {
    const task = phase === 'task';
    const answers = task ? player.taskCount || 0 : 0;
    member.desk.setVisible(task).setPosition(0, size * 0.56).setDisplaySize(size * 1.7, size * 0.74);
    member.bubble.setVisible(task && Boolean(player.taskOpen) && !player.eliminated).setPosition(size * 0.6, -size * 0.5).setDisplaySize(size * 0.6, size * 0.33);
    if (task && player.taskOpen && !reduceMotion && !member.thinking) {
      member.thinking = scene.tweens.add({ targets: member.bubble, y: member.bubble.y - 5, duration: 450, yoyo: true, repeat: -1 });
    } else if ((!task || !player.taskOpen) && member.thinking) {
      member.thinking.stop();
      member.thinking = null;
    }
    // Ringen fylles når eleven svarer (4 er det mest hver kan gi potten på en runde)
    member.ring.setVisible(task).clear();
    if (task) {
      const r = size * 0.62;
      member.ring.lineStyle(4, 0xffffff, 0.14).strokeCircle(0, 0, r);
      if (answers > 0) {
        member.ring.lineStyle(5, 0x30d158, 1).beginPath().arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, answers / 4), false).strokePath();
      }
      if (answers > member.answers && !reduceMotion) {
        scene.tweens.add({ targets: member.box, scale: 1.1, duration: 160, yoyo: true, ease: 'Sine.easeOut' });
        rise(member, size);
      }
    }
    member.answers = answers;

    const voted = (phase === 'voting' || phase === 'finale' || (phase === 'guess' && latest.state.guess.open)) && Boolean(player.voted) && !player.eliminated;
    member.check.setVisible(voted).setPosition(size * 0.36, -size * 0.36).setDisplaySize(size * 0.36, size * 0.36);
    if (voted !== member.voted) {
      member.voted = voted;
      place(member, true);
      if (voted && !reduceMotion) scene.tweens.add({ targets: member.box, scale: 1.08, duration: 140, yoyo: true });
    }

    // Under natten ligger avatarene og sover.
    const sleeping = phase === 'night' && !player.eliminated;
    const angle = sleeping ? 80 : 0;
    if (member.sprite.angle !== angle) {
      if (reduceMotion) member.sprite.setAngle(angle);
      else scene.tweens.add({ targets: member.sprite, angle, duration: 700, ease: 'Sine.easeInOut' });
    }
  }

  // En blå prikk stiger når noen har svart. Den viser at noe skjer, ikke om svaret var riktig.
  function rise(member, size) {
    const dot = scene.add.image(member.box.x, member.box.y - size * 0.6, 'dot').setTint(0x0a84ff).setDisplaySize(12, 12).setDepth(6);
    scene.tweens.add({ targets: dot, y: dot.y - 44, alpha: 0, duration: 900, ease: 'Sine.easeOut', onComplete: () => dot.destroy() });
  }

  let shown = null;
  function setPhase(phase, players) {
    const key = `${phase}:${players.length}`;
    const changed = shown !== key;
    shown = key;
    if (changed) players.forEach((player) => { const member = members.get(player.id); if (member) place(member, true); });
    if (phase === 'lobby' && !reduceMotion) {
      clearInterval(setPhase.wander);
      setPhase.wander = setInterval(() => {
        if (!latest || latest.state.phase !== 'lobby') return clearInterval(setPhase.wander);
        const list = [...members.values()];
        const member = list[Math.floor(Math.random() * list.length)];
        if (member) place(member, true);
      }, 1100);
    } else {
      clearInterval(setPhase.wander);
    }
    if (phase === 'over' && changed && !reduceMotion) {
      // jubel: alle hopper
      for (const member of members.values()) {
        scene.tweens.add({ targets: member.box, y: member.home.y - 22, duration: 280, yoyo: true, repeat: 3, delay: Math.random() * 400 });
      }
    }
  }

  let forceCanvas = false;

  // Phaser må ikke starte før området har en størrelse. Tavla er skjult til en kode er skrevet inn, og da
  // blir størrelsen 0 og tegningen feiler. Vi venter derfor til området vises.
  function tryStart() {
    if (!on || game || !window.Phaser || !container) return;
    if (container.clientWidth < 100 || container.clientHeight < 100) return;
    start();
  }

  function start() {
    const Phaser = window.Phaser;
    try {
      game = new Phaser.Game({
        type: forceCanvas ? Phaser.CANVAS : Phaser.AUTO,
        parent: container,
        transparent: true,
        width: container.clientWidth,
        height: container.clientHeight,
        scale: { mode: Phaser.Scale.RESIZE },
        fps: { target: 30, limit: 30 },
        render: { antialias: true, pixelArt: false },
        scene: { create() { build(this); } },
      });
    } catch {
      game = null;
      if (!forceCanvas) {
        forceCanvas = true;
        setTimeout(tryStart, 0);
      }
      return;
    }
    // Hvis tegningen ikke kommer i gang (for eksempel feil i WebGL), prøver vi igjen med enklere tegning.
    setTimeout(() => {
      if (scene || !game) return;
      game.destroy(true);
      game = null;
      if (!forceCanvas) {
        forceCanvas = true;
        tryStart();
      }
    }, 4000);
  }

  function showWrap() {
    if (wrap) wrap.classList.toggle('scene-on', on);
  }

  // Tavla gir oss et element å tegne i. Phaser lastes først etter at siden er tegnet.
  function mount(el, wrapper) {
    container = el;
    wrap = wrapper;
    showWrap();
    if (on) load().then(tryStart).catch(() => { on = false; showWrap(); });
    // Når tavla blir synlig (kode skrevet inn), får området en størrelse, og scenen kan starte.
    if (window.ResizeObserver) new ResizeObserver(() => tryStart()).observe(container);
  }

  function update(state, photos) {
    latest = { state, photos };
    if (!on) return;
    if (scene) sync();
    else tryStart();
  }

  // Hendelser fra spillet. De gir en kort ekstra effekt i scenen.
  function play(name, data = {}) {
    if (!on || !scene || reduceMotion) return;
    const member = data.id && members.get(data.id);
    if (name === 'kill' && member) {
      const { x, y } = member.box;
      const flash = scene.add.circle(x, y, 10, 0xd70015, 0.7).setDepth(5);
      scene.tweens.add({ targets: flash, radius: 120, alpha: 0, duration: 700, onComplete: () => flash.destroy() });
    }
  }

  function toggle() {
    on = !on;
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* privat modus */ }
    showWrap();
    if (on) {
      load().then(() => {
        if (!game) tryStart();
        else if (scene) sync();
      }).catch(() => { on = false; showWrap(); });
    } else if (game) {
      game.destroy(true);
      game = null;
      scene = null;
      members.clear();
      shown = null;
    }
    return on;
  }

  function setupButton(button) {
    if (!button) return;
    const draw = () => {
      button.innerHTML = window.ImposterIcons.icon('sparkles');
      button.classList.toggle('off', !on);
      button.setAttribute('aria-label', on ? t('Animation on') : t('Animation off'));
      button.title = t('{label}. Tap to change.', { label: on ? t('Animation on') : t('Animation off') });
    };
    draw();
    button.hidden = false;
    button.addEventListener('click', () => { toggle(); draw(); });
  }

  return { mount, update, play, setupButton, isOn: () => on, status: () => ({ on, running: Boolean(scene), avatars: members.size, h: scene ? scene.scale.height : 0, y: members.size ? Math.round(members.values().next().value.box.y) : null, home: members.size ? Math.round(members.values().next().value.home.y) : null }) };
})();
