// Arkaden: små engelske ordspill for de som er ute av spillet, mens de venter.
// Alt skjer bare på elevens egen skjerm. Ingenting sendes til databasen, og det gir ingen poeng i spillet.
// Stjernene er bare for moro og forsvinner når siden lukkes.
window.ImposterArcade = (() => {
  const { t } = window.ImposterI18n;
  const { icon } = window.ImposterIcons;
  // Enkle engelske ord (A1–A2) med et bilde som hint
  const WORDS = [
    ['apple', '🍎'], ['house', '🏠'], ['water', '💧'], ['happy', '😀'], ['green', '🟢'], ['sun', '☀️'], ['moon', '🌙'],
    ['tree', '🌳'], ['book', '📖'], ['bread', '🍞'], ['fish', '🐟'], ['horse', '🐴'], ['music', '🎵'], ['school', '🏫'],
    ['friend', '🤝'], ['pizza', '🍕'], ['train', '🚆'], ['rabbit', '🐰'], ['banana', '🍌'], ['orange', '🍊'], ['flower', '🌸'],
    ['winter', '❄️'], ['summer', '🏖️'], ['bicycle', '🚲'], ['teacher', '🧑‍🏫'], ['kitchen', '🍳'], ['window', '🪟'], ['clock', '🕒'],
    ['pencil', '✏️'], ['cheese', '🧀'], ['cloud', '☁️'], ['rain', '🌧️'], ['chair', '🪑'], ['mountain', '⛰️'], ['rocket', '🚀'],
    ['guitar', '🎸'], ['butter', '🧈'], ['carrot', '🥕'], ['monkey', '🐵'], ['spider', '🕷️'], ['island', '🏝️'], ['bridge', '🌉'],
    ['dog', '🐶'], ['cat', '🐱'], ['ball', '⚽'], ['car', '🚗'], ['star', '⭐'], ['heart', '❤️'], ['snow', '⛄'], ['egg', '🥚'],
    ['milk', '🥛'], ['shoe', '👟'], ['hat', '🎩'], ['bird', '🐦'], ['frog', '🐸'], ['cake', '🎂'], ['key', '🔑'], ['boat', '⛵'],
  ];

  const GAMES = [
    { id: 'hangman', icon: 'key', name: t('Hangman'), text: t('Guess the word') },
    { id: 'scramble', icon: 'shuffle', name: t('Word Scramble'), text: t('Fix the mixed letters') },
    { id: 'memory', icon: 'layers', name: t('Memory Match'), text: t('Find the pairs') },
    { id: 'emoji', icon: 'help', name: t('Emoji Quiz'), text: t('Pick the right word') },
  ];

  let stars = 0;
  const shuffle = (list) => {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };
  const pick = (count, filter = () => true) => shuffle(WORDS.filter(filter)).slice(0, count);
  const esc = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Menyen med spill. Vises i boksen for de som er ute.
  function menuHtml() {
    return `<div class="arcade-head"><h3>${t('Arcade')}</h3><span class="arcade-stars" aria-label="${t('Stars')}">${icon('star')}<b>${stars}</b></span></div>
      <p>${t('Play while you wait. Just for fun, no points.')}</p>
      <div class="arcade-tiles">${GAMES.map((game) => `<button type="button" class="arcade-tile" data-game="${game.id}">
        <span class="arcade-icon">${icon(game.icon)}</span><b>${game.name}</b><small>${game.text}</small></button>`).join('')}</div>`;
  }

  // ---- Spillene. Hvert spill tegner seg selv i `root` og kaller `win()` når en runde er klart.
  let root = null;
  let current = null;
  let busy = null;

  function win(count = 1) {
    stars += count;
    const badge = root && root.querySelector('.arcade-stars');
    if (badge) {
      badge.querySelector('b').textContent = stars;
      badge.classList.remove('bump');
      void badge.offsetWidth;
      badge.classList.add('bump');
    }
  }

  function frame(title, lead, body) {
    root.innerHTML = `<div class="arcade-head"><h2>${title}</h2><span class="arcade-stars" aria-label="${t('Stars')}">${icon('star')}<b>${stars}</b></span></div>
      <p class="lead">${lead}</p><div class="arcade-game">${body}</div>
      <div class="task-feedback" id="arc-msg"></div>
      <button class="btn" id="arc-next" hidden>${t('Next')}</button>`;
  }

  function say(text, good) {
    const message = root.querySelector('#arc-msg');
    message.className = `task-feedback${good === true ? ' good' : good === false ? ' bad' : ''}`;
    message.textContent = text;
  }

  function showNext(run) {
    const next = root.querySelector('#arc-next');
    next.hidden = false;
    next.onclick = run;
  }

  // Ordkrøll: trykk bokstavene i riktig rekkefølge
  function scramble() {
    const [[word, hint]] = pick(1, ([w]) => w.length >= 3 && w.length <= 7);
    let letters = shuffle([...word]);
    if (letters.join('') === word) letters = [...word].reverse();
    let typed = [];
    frame(t('Word Scramble'), t('Tap the letters in the right order.'), `<div class="hm-hint">${hint}</div>
      <div class="arc-answer" id="arc-answer"></div><div class="arc-letters" id="arc-letters"></div>
      <button type="button" class="link-btn" id="arc-undo">${t('Undo')}</button>`);
    const draw = () => {
      root.querySelector('#arc-answer').innerHTML = [...word].map((_, i) => `<span>${typed[i] !== undefined ? esc(letters[typed[i]].toUpperCase()) : ''}</span>`).join('');
      root.querySelector('#arc-letters').innerHTML = letters.map((letter, i) => `<button type="button" data-i="${i}" ${typed.includes(i) ? 'disabled' : ''}>${esc(letter.toUpperCase())}</button>`).join('');
    };
    draw();
    root.querySelector('#arc-letters').onclick = (event) => {
      const button = event.target.closest('[data-i]');
      if (!button || button.disabled || typed.length >= word.length) return;
      typed.push(Number(button.dataset.i));
      draw();
      if (typed.length === word.length) {
        const guess = typed.map((i) => letters[i]).join('');
        if (guess === word) {
          say(t('Yes! {word}', { word: word.toUpperCase() }), true);
          root.querySelector('#arc-answer').classList.add('good');
          win();
          showNext(scramble);
        } else {
          say(t('Not quite. Try again!'), false);
          root.querySelector('#arc-answer').classList.add('shake');
          setTimeout(() => {
            typed = [];
            draw();
            root.querySelector('#arc-answer').classList.remove('shake');
            say('');
          }, 900);
        }
      }
    };
    root.querySelector('#arc-undo').onclick = () => {
      if (typed.length && typed.length < word.length) typed.pop();
      draw();
    };
  }

  // Huskespill: finn bildet og ordet som hører sammen
  function memory() {
    const pairs = pick(6);
    const cards = shuffle(pairs.flatMap(([word, emoji]) => [{ key: word, face: emoji, kind: 'emoji' }, { key: word, face: word, kind: 'word' }]));
    const found = new Set();
    let open = [];
    let tries = 0;
    frame(t('Memory Match'), t('Find the picture and the word that go together.'), `<div class="arc-memory" id="arc-memory">${cards.map((card, i) => `<button type="button" class="arc-card ${card.kind}" data-i="${i}"><span>${esc(card.face)}</span></button>`).join('')}</div>`);
    const grid = root.querySelector('#arc-memory');
    grid.onclick = (event) => {
      const button = event.target.closest('[data-i]');
      if (!button || busy || open.includes(button) || button.classList.contains('done')) return;
      button.classList.add('open');
      open.push(button);
      if (open.length < 2) return;
      tries += 1;
      const [a, b] = open.map((el) => cards[Number(el.dataset.i)]);
      if (a.key === b.key && a.kind !== b.kind) {
        open.forEach((el) => el.classList.add('done'));
        found.add(a.key);
        open = [];
        if (found.size === pairs.length) {
          say(t('All pairs in {n} tries!', { n: tries }), true);
          win(tries <= 9 ? 3 : tries <= 13 ? 2 : 1);
          showNext(memory);
        }
      } else {
        busy = setTimeout(() => {
          open.forEach((el) => el.classList.remove('open'));
          open = [];
          busy = null;
        }, 900);
      }
    };
  }

  // Emoji-quiz: hvilket ord passer til bildet?
  function emoji() {
    const options = pick(3);
    const [word, hint] = options[Math.floor(Math.random() * options.length)];
    frame(t('Emoji Quiz'), t('Which word matches the picture?'), `<div class="hm-hint arc-big">${hint}</div>
      <div class="arc-options" id="arc-options">${options.map(([option]) => `<button type="button" class="btn secondary" data-word="${esc(option)}">${esc(option)}</button>`).join('')}</div>`);
    root.querySelector('#arc-options').onclick = (event) => {
      const button = event.target.closest('[data-word]');
      if (!button || root.querySelector('#arc-options').dataset.done) return;
      root.querySelector('#arc-options').dataset.done = '1';
      const right = button.dataset.word === word;
      root.querySelectorAll('#arc-options button').forEach((el) => {
        el.disabled = true;
        if (el.dataset.word === word) el.classList.add('right');
      });
      if (!right) button.classList.add('wrong');
      say(right ? t('Correct!') : t('It was {word}.', { word: word.toUpperCase() }), right);
      if (right) win();
      showNext(emoji);
    };
  }

  const RUN = { scramble, memory, emoji };

  // Start et spill i `container`. Hangman har egen skjerm i player.js.
  function start(id, container) {
    root = container;
    current = id;
    clearTimeout(busy);
    busy = null;
    if (RUN[id]) RUN[id]();
  }

  function stop() {
    clearTimeout(busy);
    busy = null;
    current = null;
  }

  return { WORDS, GAMES, menuHtml, start, stop, win, get current() { return current; } };
})();
