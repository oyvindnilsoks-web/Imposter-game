// Scenen på tavla (/board): en levende visning tegnet med Phaser, bak teksten og tallene.
// Scenen er bare en visning av spillets tilstand. Den får samme tilstand som tavla, som aldri kjenner
// hemmelige nøkler. Her brukes derfor aldri impostor-lister: ingen kan se hvem som er impostor før spillet er slutt.
// Hvis Phaser ikke laster, eller scenen er slått av, fungerer resten av siden som vanlig.
window.ImposterStage = (() => {
  const KEY = 'imposter-scene';
  const MAX_AVATARS = 40;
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
    ctx.fillStyle = '#f9ddb0';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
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
        c.lineWidth = 6;
        c.strokeStyle = '#ffffff';
        c.beginPath();
        c.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2);
        c.stroke();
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
    // en flamme
    g.fillStyle(0xffb347, 1);
    g.fillCircle(12, 12, 12);
    g.generateTexture('flame', 24, 24);
    g.clear();
    // stjerne
    g.fillStyle(0xffffff, 1);
    g.fillCircle(3, 3, 3);
    g.generateTexture('star', 6, 6);
    g.clear();
    // måne
    g.fillStyle(0xfff3c4, 1);
    g.fillCircle(60, 60, 60);
    g.fillStyle(0xf0e0a8, 1);
    g.fillCircle(40, 48, 10);
    g.fillCircle(78, 74, 14);
    g.fillCircle(70, 38, 6);
    g.generateTexture('moon', 120, 120);
    g.destroy();
  }

  function build(s) {
    scene = s;
    makeTextures(s);
    const { width, height } = s.scale;
    s.cameras.main.setBackgroundColor('rgba(0,0,0,0)');

    // natt: mørkt slør, måne og stjerner
    s.night = s.add.container(0, 0).setDepth(1).setAlpha(0);
    s.nightShade = s.add.rectangle(0, 0, width, height, 0x0b0f3a, 0.55).setOrigin(0);
    s.stars = [];
    for (let i = 0; i < 40; i++) {
      const star = s.add.image(Math.random() * width, Math.random() * height * 0.7, 'star').setAlpha(0.3 + Math.random() * 0.7);
      s.stars.push(star);
      if (!reduceMotion) s.tweens.add({ targets: star, alpha: 0.1, duration: 800 + Math.random() * 1600, yoyo: true, repeat: -1, delay: Math.random() * 1500 });
    }
    s.night.add([s.nightShade, ...s.stars]);

    // leirbål i lobbyen
    s.fire = s.add.particles(0, 0, 'flame', {
      lifespan: 900,
      speedY: { min: -70, max: -30 },
      speedX: { min: -15, max: 15 },
      scale: { start: 0.9, end: 0 },
      alpha: { start: 0.9, end: 0 },
      tint: [0xffd166, 0xff9f1c, 0xef476f],
      blendMode: 'ADD',
      frequency: 60,
      emitting: false,
    }).setDepth(2);
    s.glow = s.add.circle(0, 0, 90, 0xff9f1c, 0.16).setDepth(0).setVisible(false);

    s.ground = s.add.rectangle(0, 0, width, 6, 0xffffff, 0.12).setOrigin(0, 0.5).setDepth(0);
    buildJar(s);
    layout();
    s.scale.on('resize', layout);
    sync();
  }

  // Pottekrukka vises i oppgaverunden. Den fylles mot neste nivå, og viser bare det felles tallet.
  function buildJar(s) {
    const g = s.add.graphics();
    const fill = s.add.graphics();
    const label = s.add.text(0, 0, '', { fontFamily: 'Poppins, sans-serif', fontSize: '18px', fontStyle: '700', color: '#fff3c4', stroke: '#000000', strokeThickness: 4 }).setOrigin(0.5, 0);
    const title = s.add.text(0, 0, '🍯', { fontSize: '30px' }).setOrigin(0.5, 1);
    s.jar = s.add.container(0, 0, [fill, g, title, label]).setDepth(4).setAlpha(0);
    s.jar.parts = { g, fill, label, title, w: 90, h: 120 };
    s.jar.shownPoints = 0;
  }

  function drawJar() {
    const { jar } = scene;
    const { state } = latest;
    const { g, fill, label, w, h } = jar.parts;
    const pot = state.pot;
    const goal = pot && pot.goals ? pot.goals[Math.min(pot.level, pot.goals.length - 1)] : 1;
    const part = pot ? Math.min(1, pot.points / Math.max(1, goal)) : 0;
    g.clear();
    g.lineStyle(5, 0xffffff, 0.85);
    g.strokeRoundedRect(-w / 2, -h / 2, w, h, 16);
    fill.clear();
    fill.fillStyle(0xffd166, 0.9);
    const fh = Math.max(0, (h - 10) * part);
    if (fh > 0) fill.fillRoundedRect(-w / 2 + 5, h / 2 - 5 - fh, w - 10, fh, 10);
    label.setText(pot ? `${pot.points} / ${goal}` : '').setY(h / 2 + 6);
    jar.parts.title.setY(-h / 2 - 2);
  }

  function layout() {
    if (!scene) return;
    const { width, height } = scene.scale;
    scene.nightShade.setSize(width, height);
    const m = latest ? metrics() : { cy: height * 0.85, size: 40 };
    scene.ground.setPosition(0, m.cy + m.size / 2 - 2).setSize(width, 4).setVisible(!m.task);
    scene.jar.setPosition(width - Math.max(70, width * 0.09), height - m.band + 70 + (m.task ? 40 : 0));
    scene.fire.setPosition(width * 0.5, m.cy);
    scene.glow.setPosition(width * 0.5, m.cy - 10);
    if (latest) sync();
    for (const member of members.values()) place(member, false);
  }

  // Et bånd nederst er til avatarene. Teksten og tallene i tavla får resten (bredden i --band).
  function metrics() {
    const { width, height } = scene.scale;
    const lobby = latest && latest.state.phase === 'lobby';
    const count = Math.max(1, latest ? Math.min(MAX_AVATARS, latest.state.players.length) : 1);
    if (latest && latest.state.phase === 'task') {
      // Oppgaverunden: scenen blir høy, og hver avatar får en egen pult i et rutenett.
      const band = Math.round(height * 0.64);
      const areaW = width * 0.78;
      const areaH = band - 30;
      const cols = Math.min(count, Math.max(1, Math.round(Math.sqrt((count * areaW) / areaH))));
      const rows = Math.ceil(count / cols);
      const cellW = areaW / cols;
      const cellH = areaH / rows;
      const size = Math.max(26, Math.min(80, cellW * 0.6, cellH * 0.46));
      return { width, height, band, size, cy: height - 20, lobby: false, task: { cols, rows, cellW, cellH, x0: width * 0.04, y0: height - band + 10 } };
    }
    const band = lobby ? 64 : Math.round(height * 0.25);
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
    if (phase === 'voting') return { x, y: m.cy - (index % 2) * 8 - (member.voted ? 22 : 0) };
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
        const shadow = scene.add.image(0, 0, 'dot').setTint(0x000000).setAlpha(0.28);
        const sprite = scene.add.image(0, 0, key);
        const label = scene.add.text(0, 0, player.name, { fontFamily: 'Poppins, sans-serif', fontSize: '14px', fontStyle: '600', color: '#ffffff', stroke: '#000000', strokeThickness: 3 }).setOrigin(0.5, 0);
        const zzz = scene.add.text(0, 0, '💤', { fontSize: '20px' }).setOrigin(0.5, 1).setVisible(false);
        // Til oppgaverunden: pult, ikon for oppgaven, fremdriftsring, tenkeboble. Til avstemmingen: hake.
        const desk = scene.add.rectangle(0, 0, 10, 10, 0x6d4cff, 0.4).setVisible(false);
        const ring = scene.add.graphics().setVisible(false);
        const icon = scene.add.text(0, 0, '', { fontSize: '24px' }).setOrigin(0.5).setVisible(false);
        const bubble = scene.add.text(0, 0, '💭', { fontSize: '22px' }).setOrigin(0.5, 1).setVisible(false);
        const check = scene.add.text(0, 0, '✅', { fontSize: '22px' }).setOrigin(0.5, 1).setVisible(false);
        const box = scene.add.container(scene.scale.width / 2, scene.scale.height * 0.8, [shadow, desk, ring, sprite, label, zzz, icon, bubble, check]).setDepth(3);
        member = { box, sprite, shadow, label, zzz, desk, ring, icon, bubble, check, index, count: players.length, ghost: false, bob: null, answers: 0, voted: false, thinking: null };
        members.set(player.id, member);
        // spretter inn
        box.setScale(0);
        scene.tweens.add({ targets: box, scale: 1, duration: 450, ease: 'Back.easeOut' });
        place(member, false);
      }
      member.index = index;
      member.count = players.length;
      member.sprite.setDisplaySize(size, size);
      member.label.setY(size / 2 + 2).setFontSize(Math.max(11, Math.min(16, size * 0.24)));
      const labelSpace = m.task ? m.task.cellW : m.width * 0.86 / players.length;
      member.label.setVisible(!m.lobby && member.label.width + 4 <= labelSpace);
      member.shadow.setPosition(0, size / 2 - 2).setDisplaySize(size * 0.9, size * 0.22);
      member.zzz.setY(-size / 2 - 2);

      // spøkelse når man er ute
      const ghost = Boolean(player.eliminated);
      if (ghost !== member.ghost) {
        member.ghost = ghost;
        scene.tweens.add({ targets: member.box, alpha: ghost ? 0.38 : 1, duration: 600 });
      }
      member.zzz.setVisible(phase === 'night' && !ghost);
      decorate(member, player, phase, size, state);

      // liten hopping eller flyting så scenen lever
      if (!reduceMotion && !member.bob) {
        member.bob = scene.tweens.add({ targets: member.sprite, y: -6, duration: 900 + (index % 5) * 120, yoyo: true, repeat: -1, ease: 'Sine.easeInOut', delay: index * 70 });
      }
    });

    setPhase(phase, players);
  }

  // Oppgaverunden og avstemmingen: bare det som er åpent for alle (antall svar, om en oppgave er åpen, hvem som har stemt).
  const KIND_ICON = { type: '🔐', choice: '❓', order: '🧱' };
  function decorate(member, player, phase, size, state) {
    const task = phase === 'task';
    const answers = task ? player.taskCount || 0 : 0;
    member.desk.setVisible(task).setPosition(0, size * 0.5).setSize(size * 1.7, size * 0.34).setDisplaySize(size * 1.7, size * 0.34);
    member.icon.setVisible(task).setText(KIND_ICON[state.task && state.task.kind] || '🧩').setFontSize(Math.round(size * 0.46)).setPosition(size * 0.62, -size * 0.5);
    member.bubble.setVisible(task && Boolean(player.taskOpen) && !player.eliminated).setPosition(-size * 0.5, -size * 0.55).setFontSize(Math.round(size * 0.42));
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
      member.ring.lineStyle(4, 0xffffff, 0.25).strokeCircle(0, 0, r);
      if (answers > 0) {
        member.ring.lineStyle(5, 0xffd166, 1).beginPath().arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, answers / 4), false).strokePath();
      }
      if (answers > member.answers && !reduceMotion) {
        scene.tweens.add({ targets: member.box, scale: 1.22, duration: 160, yoyo: true, ease: 'Sine.easeOut' });
        const spark = scene.add.text(member.box.x, member.box.y - size * 0.7, '✨', { fontSize: `${Math.round(size * 0.5)}px` }).setOrigin(0.5).setDepth(6);
        scene.tweens.add({ targets: spark, y: spark.y - 40, alpha: 0, duration: 900, onComplete: () => spark.destroy() });
      }
    }
    member.answers = answers;

    const voted = phase === 'voting' && Boolean(player.voted) && !player.eliminated;
    member.check.setVisible(voted).setPosition(0, -size * 0.55).setFontSize(Math.round(size * 0.4));
    if (voted !== member.voted) {
      member.voted = voted;
      place(member, true);
      if (voted && !reduceMotion) scene.tweens.add({ targets: member.box, scale: 1.18, duration: 140, yoyo: true });
    }

    // Under natten ligger avatarene og sover.
    const sleeping = phase === 'night' && !player.eliminated;
    const angle = sleeping ? 80 : 0;
    if (member.sprite.angle !== angle) {
      if (reduceMotion) member.sprite.setAngle(angle);
      else scene.tweens.add({ targets: member.sprite, angle, duration: 700, ease: 'Sine.easeInOut' });
    }
  }

  // Stjerner flyr fra noen som arbeider til krukka når potten vokser. De velges tilfeldig, så de sier ingenting om hvem som svarte hva.
  function potStars(points) {
    const jar = scene.jar;
    const gained = points - jar.shownPoints;
    jar.shownPoints = points;
    if (gained <= 0 || reduceMotion || latest.state.phase !== 'task') return;
    const list = [...members.values()].filter((member) => !member.ghost);
    for (let i = 0; i < Math.min(6, gained); i++) {
      const from = list[Math.floor(Math.random() * list.length)];
      if (!from) return;
      const star = scene.add.text(from.box.x, from.box.y, '⭐', { fontSize: '26px' }).setOrigin(0.5).setDepth(7);
      scene.tweens.add({ targets: star, x: jar.x, y: jar.y, scale: 0.6, duration: 900 + i * 150, delay: i * 120, ease: 'Sine.easeIn', onComplete: () => star.destroy() });
    }
  }

  let shown = null;
  function setPhase(phase, players) {
    const key = `${phase}:${players.length}`;
    const changed = shown !== key;
    shown = key;
    scene.tweens.add({ targets: scene.night, alpha: phase === 'night' ? 1 : 0, duration: 900 });
    scene.tweens.add({ targets: scene.jar, alpha: phase === 'task' ? 1 : 0, duration: 500 });
    if (latest.state.pot) potStars(latest.state.pot.points);
    drawJar();
    scene.fire.emitting = false;
    scene.glow.setVisible(false);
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
        scene.tweens.add({ targets: member.box, y: member.home.y - 34, duration: 280, yoyo: true, repeat: 3, delay: Math.random() * 400 });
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
      const flash = scene.add.circle(x, y, 10, 0xb5553a, 0.8).setDepth(5);
      scene.tweens.add({ targets: flash, radius: 120, alpha: 0, duration: 700, onComplete: () => flash.destroy() });
      const skull = scene.add.text(x, y - 40, '💀', { fontSize: '48px' }).setOrigin(0.5).setDepth(6);
      scene.tweens.add({ targets: skull, y: y - 130, alpha: 0, duration: 1400, onComplete: () => skull.destroy() });
      scene.cameras.main.shake(250, 0.004);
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
      button.textContent = on ? '✨' : '▫️';
      button.setAttribute('aria-label', on ? 'Scene on' : 'Scene off');
      button.title = on ? 'Scene on. Tap to turn off.' : 'Scene off. Tap to turn on.';
    };
    draw();
    button.hidden = false;
    button.addEventListener('click', () => { toggle(); draw(); });
  }

  return { mount, update, play, setupButton, isOn: () => on, status: () => ({ on, running: Boolean(scene), avatars: members.size, h: scene ? scene.scale.height : 0, y: members.size ? Math.round(members.values().next().value.box.y) : null, home: members.size ? Math.round(members.values().next().value.home.y) : null }) };
})();
