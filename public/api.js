// Felles kode for elev- og vertssiden: snakker med Supabase.
window.ImposterApi = (() => {
  const { t } = window.ImposterI18n;
  const config = window.IMPOSTER_CONFIG || {};
  const isReady = Boolean(config.supabaseUrl && config.supabaseKey && window.supabase);
  const client = isReady
    ? window.supabase.createClient(config.supabaseUrl, config.supabaseKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

  const NOT_SET_UP = t('The game is not set up yet. Please ask your teacher.');
  const GENERIC_ERROR = t('Something went wrong. Please try again.');

  // Bilder av spillerne kommer fra andre enheter, så vi godtar bare små JPEG-bilder i riktig format.
  const PHOTO_PATTERN = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
  const isPhoto = (value) => typeof value === 'string' && value.length < 30000 && PHOTO_PATTERN.test(value);

  // Feilmeldingene vi selv lager i SQL (kode P0001) er skrevet for mennesker.
  // Alt annet, som nettverksfeil, får en vanlig melding.
  async function rpc(name, args) {
    if (!client) throw new Error(NOT_SET_UP);
    let result;
    try {
      result = await client.rpc(name, args);
    } catch {
      throw new Error(GENERIC_ERROR);
    }
    if (result.error) {
      const known = result.error.code === 'P0001';
      const error = new Error(known ? t(result.error.message) : GENERIC_ERROR);
      // Koden sjekker den engelske teksten, siden meldingen kan være oversatt.
      error.key = known ? result.error.message : '';
      error.gone = /game not found/i.test(error.key);
      throw error;
    }
    return result.data;
  }

  // crypto.randomUUID finnes ikke på http://<ip>, så vi bruker getRandomValues.
  function newSecret() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Følger et spill. Realtime gir raske oppdateringer, og en sjekk hvert 3. sekund er sikkerhetsnett
  // hvis Realtime er av eller nettet hakker.
  //
  // Bilder deles med Realtime Presence: de ligger bare i minnet hos Supabase mens spilleren er
  // koblet til, og skrives aldri til databasen. Uten Realtime vises emoji-avatarene som vanlig.
  function watchGame({ code, secret, hostSecret, presenceKey, photo }, { onState, onGone, onPhotos, onVotes }) {
    let stopped = false;
    let busy = false;
    let again = false;
    let myPhoto = photo || null;
    let subscribed = false;

    async function refresh() {
      if (stopped) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        const state = await rpc('imposter_get_state', {
          p_code: code,
          p_secret: secret || null,
          p_host_secret: hostSecret || null,
        });
        if (!stopped) onState(state);
      } catch (error) {
        if (!stopped && error.gone) onGone(error);
      } finally {
        busy = false;
        if (again && !stopped) {
          again = false;
          refresh();
        }
      }
    }

    // En stemme endrer bare antallet stemmer på spillraden. Da holder det å sende tallet videre
    // i stedet for at alle skjermer henter hele tilstanden på nytt. Alt annet henter vi som før.
    // Supabase garanterer ikke at hendelsene kommer i rekkefølge, så et lavere tall enn det vi
    // allerede har sett er en forsinket hendelse, og den ignoreres.
    let lastSignature = null;
    let lastVotes = null;
    function onChange(payload) {
      const row = payload && payload.new;
      if (!row) return refresh();
      const { vote_count: votes, updated_at: ignored, ...rest } = row;
      const signature = JSON.stringify(rest);
      if (onVotes && typeof votes === 'number' && lastSignature === signature && lastVotes !== null) {
        if (votes > lastVotes) {
          lastVotes = votes;
          return onVotes(votes);
        }
        if (votes < lastVotes) return;
      }
      lastSignature = signature;
      lastVotes = typeof votes === 'number' ? votes : null;
      refresh();
    }

    let channel = null;
    function track() {
      if (channel && subscribed && myPhoto) channel.track({ photo: myPhoto }).catch(() => {});
    }

    if (client) {
      channel = client
        .channel(`imposter-${code}`, { config: { presence: { key: presenceKey || `viewer-${newSecret().slice(0, 12)}` } } })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'imposter_games', filter: `code=eq.${code}` }, onChange)
        .on('presence', { event: 'sync' }, () => {
          if (!onPhotos) return;
          const photos = {};
          for (const [id, entries] of Object.entries(channel.presenceState())) {
            const candidate = entries[0] && entries[0].photo;
            if (isPhoto(candidate)) photos[id] = candidate;
          }
          onPhotos(photos);
        })
        .subscribe((status) => {
          subscribed = status === 'SUBSCRIBED';
          track();
        });
    }
    const timer = setInterval(refresh, 3000);
    const onVisible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    refresh();

    return {
      refresh,
      setPhoto(next) {
        myPhoto = next;
        track();
      },
      stop() {
        stopped = true;
        clearInterval(timer);
        document.removeEventListener('visibilitychange', onVisible);
        if (channel) client.removeChannel(channel);
      },
    };
  }

  return { isReady, isPhoto, NOT_SET_UP, rpc, watchGame, newSecret };
})();
