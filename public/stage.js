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
    layout();
    s.scale.on('resize', layout);
    sync();
  }

  function layout() {
    if (!scene) return;
    const { width, height } = scene.scale;
    scene.nightShade.setSize(width, height);
    const m = latest ? metrics() : { cy: height * 0.85, size: 40 };
    scene.ground.setPosition(0, m.cy + m.size / 2 - 2).setSize(width, 4);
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
    if (phase === 'lobby') return { x: m.width * (0.08 + Math.random() * 0.84), y: m.cy - Math.random() * 10 };
    if (phase === 'voting') return { x, y: m.cy - (index % 2) * 8 };
    if (phase === 'over') return { x, y: m.cy - (index % 3) * 6 };
    return { x, y: m.cy };
  }

  function place(member, animate) {
    const to = target(member, member.index, member.count);
    member.home = to;
    if (!animate || reduceMotion) {
      member.box.setPosition(to.x, to.y);
      return;
    }
    scene.tweens.add({ targets: member.box, x: to.x, y: to.y, duration: 900 + Math.random() * 500, ease: 'Sine.easeInOut' });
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
        const box = scene.add.container(scene.scale.width / 2, scene.scale.height * 0.8, [shadow, sprite, label, zzz]).setDepth(3);
        member = { box, sprite, shadow, label, zzz, index, count: players.length, ghost: false, bob: null };
        members.set(player.id, member);
        // spretter inn
        box.setScale(0);
        scene.tweens.add({ targets: box, scale: 1, duration: 450, ease: 'Back.easeOut' });
        place(member, false);
      }
      member.index = index;
      member.count = players.length;
      member.sprite.setDisplaySize(size, size);
      member.label.setY(size / 2 + 2).setFontSize(Math.max(11, Math.min(16, size * 0.24))).setVisible(!m.lobby);
      member.shadow.setPosition(0, size / 2 - 2).setDisplaySize(size * 0.9, size * 0.22);
      member.zzz.setY(-size / 2 - 2);

      // spøkelse når man er ute
      const ghost = Boolean(player.eliminated);
      if (ghost !== member.ghost) {
        member.ghost = ghost;
        scene.tweens.add({ targets: member.box, alpha: ghost ? 0.38 : 1, duration: 600 });
      }
      member.zzz.setVisible(phase === 'night' && !ghost);

      // liten hopping eller flyting så scenen lever
      if (!reduceMotion && !member.bob) {
        member.bob = scene.tweens.add({ targets: member.sprite, y: -6, duration: 900 + (index % 5) * 120, yoyo: true, repeat: -1, ease: 'Sine.easeInOut', delay: index * 70 });
      }
    });

    setPhase(phase, players);
  }

  let shown = null;
  function setPhase(phase, players) {
    const key = `${phase}:${players.length}`;
    const changed = shown !== key;
    shown = key;
    scene.tweens.add({ targets: scene.night, alpha: phase === 'night' ? 1 : 0, duration: 900 });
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

  return { mount, update, play, setupButton, isOn: () => on, status: () => ({ on, running: Boolean(scene), avatars: members.size }) };
})();
