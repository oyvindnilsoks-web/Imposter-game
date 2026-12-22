// Langspillet på lærersiden: velg oppdrag, godkjenn, gi skjoldet og vis resultatet.
// Utkastet (skjemaet og godkjenningen) ligger bare i nettleseren til læreren sender det.
window.ImposterQuestPanel = (() => {
  const { t, lang } = window.ImposterI18n;
  const { icon } = window.ImposterIcons;
  const fx = window.ImposterFx;
  const $ = (id) => document.getElementById(id);
  const DRAFT_KEY = 'imposter-quest';
  const SAVED_KEY = 'imposter-my-missions';
  const FIELDS = ['title', 'text', 'done', 'minutes'];
  const LIMITS = { title: 80, text: 800, done: 300 };

  const esc = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

  // Et oppdrag fra en fil eller fra nettleseren kan inneholde hva som helst, så alt vaskes.
  function clean(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const text = (name) => (typeof raw[name] === 'string' ? raw[name].trim().slice(0, LIMITS[name]) : '');
    const minutes = Math.round(Number(raw.minutes));
    const mission = { title: text('title'), text: text('text'), done: text('done'), minutes: minutes >= 1 && minutes <= 180 ? minutes : 10 };
    return mission.title ? mission : null;
  }
  const saved = () => { const list = read(SAVED_KEY); return (Array.isArray(list) ? list : []).map(clean).filter(Boolean).slice(0, 200); };
  // Samme navn erstatter det gamle oppdraget.
  function keep(missions) {
    const names = new Set(missions.map((m) => m.title.toLowerCase()));
    return write(SAVED_KEY, [...missions, ...saved().filter((m) => !names.has(m.title.toLowerCase()))].slice(0, 200));
  }

  function create({ call, toast, avatarHtml, startVote }) {
    let state = null;
    let end = 0;
    let draft = null;
    let tab = 'mine';
    let drawn = '';
    let busy = false;

    const store = () => write(DRAFT_KEY, draft);
    const active = () => state.players.filter((player) => !player.eliminated);

    // Utkastet hører til én runde. Etter en omlasting hentes det fram igjen.
    function openDraft() {
      const key = `${state.code}:${state.series}:${state.roundNo}`;
      if (!draft || draft.key !== key) {
        const old = read(DRAFT_KEY);
        draft = old && old.key === key && old.form ? old : { key, form: { title: '', text: '', done: '', minutes: 10 }, approved: null, shield: null };
        for (const name of FIELDS) $(`quest-${name}`).value = draft.form[name];
        store();
      }
      // Den som skulle få skjoldet, kan være fjernet.
      if (!active().some((player) => player.id === draft.shield)) draft.shield = null;
    }

    const member = (player) => `<span class="avatar">${avatarHtml(player)}</span>${esc(player.name)}`;

    function checkForm() {
      const ready = Boolean($('quest-title').value.trim());
      $('quest-start').disabled = !ready || busy;
      $('quest-save').disabled = !ready;
    }

    function liveHtml() {
      const { quest } = state;
      const about = `<h2>${esc(quest.title)}</h2>${quest.text ? `<p class="q-text">${esc(quest.text)}</p>` : ''}${quest.done ? `<p class="q-done"><b>${t('To be approved:')}</b> ${esc(quest.done)}</p>` : ''}`;
      if (quest.step === 'run') {
        return `${about}<div class="big-clock" id="quest-clock" role="timer"></div>
          <button type="button" class="btn" data-step="judge">${t('Stop and judge')}</button>
          <button type="button" class="btn secondary" data-more>${t('2 more minutes')}</button>`;
      }
      if (quest.step === 'judge') {
        const yes = draft.approved === true;
        const no = draft.approved === false;
        return `${about}<div class="q-judge" role="group" aria-label="${t('Judge the mission')}">
            <button type="button" data-judge data-yes aria-pressed="${yes}">${icon('check')}${t('Approved')}</button>
            <button type="button" data-judge aria-pressed="${no}">${icon('x')}${t('Not approved')}</button></div>
          ${yes ? `<h3>${t('Who gets the shield?')}</h3><p class="field-note">${t('Pick one who did something extra. Only that phone gets to know. The shield stops a kill tonight, but not the vote.')}</p>
          <div class="q-members"><button type="button" class="q-member" data-shield="" aria-pressed="${!draft.shield}">&nbsp;${t('Nobody')}</button>${active().map((player) => `<button type="button" class="q-member" data-shield="${esc(player.id)}" aria-pressed="${draft.shield === player.id}">${member(player)}</button>`).join('')}</div>` : ''}
          <p class="hint">${t('You can still change your mind. The class sees nothing yet.')}</p>
          <button type="button" class="btn" data-finish ${yes || no ? '' : 'disabled'}>${t('Show the result')}</button>
          <button type="button" class="btn plain" data-step="run">${t('Back to the mission')}</button>`;
      }
      return `<h2>${t('Round table')}</h2><p class="lead">${t('Let the class talk. Who helped, and who made it harder? Take the time you need.')}</p>
        <p><span class="pill ${quest.approved ? 'ok' : 'out'}">${icon(quest.approved ? 'check' : 'x')}${quest.approved ? t('Approved') : t('Not approved')}</span></p>
        <p class="hint">${t('{n} points to the team pot.', { n: quest.points })}</p>
        <button type="button" class="btn" data-vote>${t('Start the vote')}</button>`;
    }

    function render(next, questEnd) {
      state = next;
      end = questEnd;
      const on = Boolean(state && state.phase === 'quest' && state.quest);
      $('quest-box').hidden = !on;
      $('screen-game').classList.toggle('questing', on);
      if (!on) { closeModal(); drawn = ''; return; }
      openDraft();
      const plan = state.quest.step === 'plan';
      if (!plan) closeModal();
      $('quest-plan').hidden = !plan;
      $('quest-live').hidden = plan;
      if (plan) {
        drawn = '';
        checkForm();
      } else {
        drawLive();
      }
    }

    function drawLive() {
      const html = liveHtml();
      if (html !== drawn) {
        const active = document.activeElement;
        const spot = active && $('quest-live').contains(active) ? [...$('quest-live').querySelectorAll('button')].indexOf(active) : -1;
        const step = drawLive.step === state.quest.step;
        $('quest-live').innerHTML = html;
        drawn = html;
        const button = step && spot >= 0 && $('quest-live').querySelectorAll('button')[spot];
        if (button) button.focus();
      }
      drawLive.step = state.quest.step;
      tick();
    }

    function tick() {
      const clock = $('quest-clock');
      if (!clock || !state || !state.quest) return;
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      clock.textContent = fx.clock(left);
      clock.classList.toggle('low', left <= 10);
    }
    setInterval(tick, 500);

    async function send(fn, args) {
      if (busy) return false;
      busy = true;
      const ok = await call(fn, args);
      busy = false;
      if (state && state.quest && state.quest.step === 'plan') checkForm();
      return ok;
    }

    // ---- Skjemaet
    function fill(mission) {
      for (const name of FIELDS) $(`quest-${name}`).value = mission[name];
      readForm();
      closeModal();
      $('quest-title').focus();
    }
    function readForm() {
      draft.form = Object.fromEntries(FIELDS.map((name) => [name, $(`quest-${name}`).value]));
      store();
      checkForm();
    }
    $('quest-plan').addEventListener('input', () => { if (draft) readForm(); });
    $('quest-plan').addEventListener('submit', (event) => {
      event.preventDefault();
      if (!state || $('quest-start').disabled) return;
      const minutes = Math.round(Number(draft.form.minutes));
      draft.approved = null;
      draft.shield = null;
      store();
      $('quest-start').disabled = true;
      send('imposter_start_quest', { p_title: draft.form.title, p_text: draft.form.text, p_done: draft.form.done, p_minutes: minutes });
    });
    $('quest-save').addEventListener('click', () => {
      const mission = clean(draft.form);
      if (mission) toast(keep([mission]) ? t('Saved in this browser.') : t('This browser does not let us save.'));
    });
    $('quest-tasks').addEventListener('click', () => send('imposter_quest_to_tasks'));

    // ---- Underveis
    $('quest-live').addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (!button || !state) return;
      if (button.dataset.step) send('imposter_quest_step', { p_step: button.dataset.step });
      else if ('more' in button.dataset) send('imposter_quest_more_time', { p_minutes: 2 });
      else if ('vote' in button.dataset) startVote();
      else if ('finish' in button.dataset) send('imposter_finish_quest', { p_approved: draft.approved, p_shield: draft.approved ? draft.shield : null });
      else {
        if ('judge' in button.dataset) draft.approved = 'yes' in button.dataset;
        else if ('shield' in button.dataset) draft.shield = button.dataset.shield || null;
        else return;
        store();
        drawLive();
      }
    });

    // ---- Dine oppdrag og inspirasjon
    const ideas = (kind) => window.ImposterQuests[kind].map(([minutes, no, en]) => {
      const [title, text, gear, done] = lang === 'no' ? no : en;
      return { title, text: `${text}\n${t('You need: {gear}.', { gear: gear.charAt(0).toLowerCase() + gear.slice(1) })}`, done, minutes };
    });
    const listed = () => (tab === 'mine' ? saved() : ideas(tab));

    function drawModal() {
      for (const button of $('quest-tabs').children) {
        const on = button.dataset.tab === tab;
        button.classList.toggle('on', on);
        button.setAttribute('aria-pressed', on);
      }
      const rows = listed().map((mission, index) => `<li class="q-row"><button type="button" class="row pick" data-pick="${index}"><div class="name">${esc(mission.title)}<small>${esc(mission.text)}</small></div><span class="pill soft">${t('{n} min', { n: mission.minutes })}</span></button>
        ${tab === 'mine' ? `<button type="button" class="remove-btn" data-delete="${index}" aria-label="${esc(t('Delete {name}', { name: mission.title }))}">${icon('x')}</button>` : ''}</li>`).join('');
      $('quest-list').innerHTML = rows || `<li class="field-note">${t('You have not saved any missions yet. Write one and tap Save to my missions.')}</li>`;
      $('quest-files').hidden = tab !== 'mine';
      $('quest-export').disabled = !saved().length;
    }
    function closeModal() { $('quest-modal').hidden = true; }
    $('quest-find').addEventListener('click', () => {
      if (tab === 'mine' && !saved().length) tab = 'build';
      drawModal();
      $('quest-modal').hidden = false;
      $('quest-tabs').querySelector('.on').focus();
    });
    $('quest-close').addEventListener('click', () => { closeModal(); $('quest-find').focus(); });
    $('quest-tabs').addEventListener('click', (event) => {
      const button = event.target.closest('[data-tab]');
      if (!button) return;
      tab = button.dataset.tab;
      drawModal();
      $('quest-list').scrollTop = 0;
    });
    $('quest-list').addEventListener('click', (event) => {
      const pick = event.target.closest('[data-pick]');
      const drop = event.target.closest('[data-delete]');
      if (pick) return fill(listed()[Number(pick.dataset.pick)]);
      if (!drop) return;
      const all = saved();
      const [gone] = all.splice(Number(drop.dataset.delete), 1);
      if (!gone || !confirm(t('Delete {name}?', { name: gone.title }))) return;
      write(SAVED_KEY, all);
      drawModal();
    });
    $('quest-export').addEventListener('click', () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(saved(), null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = t('missions.json');
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    });
    $('quest-import').addEventListener('click', () => $('quest-file').click());
    $('quest-file').addEventListener('change', async (event) => {
      const [file] = event.target.files;
      event.target.value = '';
      if (!file) return;
      let list = [];
      try { list = JSON.parse(await file.text()); } catch { /* ikke en oppdragsfil */ }
      const missions = (Array.isArray(list) ? list : []).map(clean).filter(Boolean).slice(0, 200);
      if (!missions.length) return toast(t('We found no missions in that file.'));
      toast(keep(missions) ? t('{n} missions added.', { n: missions.length }) : t('This browser does not let us save.'));
      drawModal();
    });

    // Tiden er ikke med i det som sammenlignes, så den settes også når ingenting annet har endret seg.
    return { render, closeModal, setEnd(next) { end = next; } };
  }

  return { create };
})();
