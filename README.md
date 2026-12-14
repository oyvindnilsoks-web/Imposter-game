# 🎭 The Impostor

**Et live sosialt deduksjonsspill for engelsktimen.** Elevene scanner en QR-kode med mobilen, får en hemmelig rolle, og prøver å avsløre hvem i klassen som er *impostor* før det er for sent. Underveis løser de korte engelskoppgaver for å hjelpe laget sitt. Du styrer alt fra tavla.

Alt elevene ser er på enkel engelsk (A1–A2), så de øver på å lese, forklare og argumentere på engelsk mens de spiller. Du trenger ingen innlogging, og elevene trenger bare en nettleser.

**Spill nå:** åpne **[imposter-game-klassen.netlify.app/host](https://imposter-game-klassen.netlify.app/host)** på tavla.

<p>
  <img src="docs/skjermbilder/laerer-lobby.webp" alt="Lærerskjermen med QR-kode og spillerne som har blitt med" width="62%">
  <img src="docs/skjermbilder/elev-lobby.webp" alt="Elevens mobil i lobbyen" width="22%">
</p>

---

## Innhold

- [Kort fortalt](#kort-fortalt)
- [Kom i gang på fem minutter](#kom-i-gang-på-fem-minutter)
- [Slik går en runde, steg for steg](#slik-går-en-runde-steg-for-steg)
- [Felles pott og belønninger](#felles-pott-og-belønninger)
- [Oppdrag og kort for impostorene](#oppdrag-og-kort-for-impostorene)
- [For de som er ute](#for-de-som-er-ute)
- [Eksempler: slik kan du bruke det i timen](#eksempler-slik-kan-du-bruke-det-i-timen)
- [Tavlevisning på prosjektor eller TV](#tavlevisning-på-prosjektor-eller-tv)
- [Lærerens verktøykasse](#lærerens-verktøykasse)
- [Ofte stilte spørsmål](#ofte-stilte-spørsmål)
- [Personvern](#personvern)
- [For utviklere](#for-utviklere)

---

## Kort fortalt

| | |
|---|---|
| **Hvem** | 6–40 elever, fra ca. 5. trinn. Fungerer best med 8 eller flere. |
| **Tid** | 20–45 minutter. En runde tar 3–5 minutter. |
| **Utstyr** | Tavla/prosjektor for læreren, mobil, nettbrett eller Chromebook for elevene. |
| **Språk** | Spillet er på engelsk. Denne veiledningen er på norsk. |
| **Mål** | Crew skal stemme ut alle impostorene. Impostorene vinner når de er like mange som crew. Er det én mot én, avgjør en duell i stein, saks, papir. |
| **Fag** | Engelsk: lese instruksjoner, argumentere («I think it's Noah, because…»), ordforråd og setningsbygging. |

To lag spiller mot hverandre:

- **👥 Crew** (de fleste). Finn impostorene og stem dem ut. Løs engelskoppgaver for å fylle lagets pott.
- **🎭 Impostor** (1–4 elever). Ikke bli avslørt. Velg hvem som forsvinner om natten, og fullfør hemmelige oppdrag.

---

## Kom i gang på fem minutter

1. **Åpne lærersiden** på tavla: `/host`, og trykk **Create new game**. En QR-kode og en firebokstavs spillkode vises.
2. **Elevene scanner QR-koden** (eller går til nettsiden og skriver koden), skriver fornavnet sitt og trykker **Join**. Bilde er valgfritt.
3. **Når alle er med**, trykker du **Start game**.
4. **Velg impostorer**: trykk **Pick the impostors**. Lista er sløret til du trykker **Show**, så ingen ser hvem du velger. Du kan også trykke **🎲 Pick at random** og et tall, og lagre uten å se.
5. **Elevene sjekker rollen sin** ved å holde inne **«Hold to see your role»**. Blå sirkel = crew, rød sirkel = impostor.
6. **Start natten** eller **den første avstemmingen**, og spill!

| Elevene blir med | Elevene venter i lobbyen |
|---|---|
| <img src="docs/skjermbilder/elev-bli-med.webp" alt="Påmelding med spillkode, bilde og navn" width="260"> | <img src="docs/skjermbilder/elev-lobby.webp" alt="Lobbyen på elevens mobil" width="260"> |

> **Tips:** Lærerskjermen viser aldri hvem som er impostor før spillet er slutt, så den er trygg å ha oppe på tavla hele tiden.

---

## Slik går en runde, steg for steg

### 1. Velg impostorene i det skjulte

Trykk **Pick the impostors**. Dialogen er sløret til du trykker **Show** (og **Hide** for å skjule igjen). Velg spillere, og trykk **Save**. Det må være minst én impostor, og flere crew enn impostorer.

| Sløret til du trykker «Show» | Etter «Show»: to impostorer valgt |
|---|---|
| <img src="docs/skjermbilder/laerer-velg-skjult.webp" alt="Sløret valg av impostorer" width="420"> | <img src="docs/skjermbilder/laerer-velg-vist.webp" alt="Valg av impostorer vist" width="420"> |

**Hvor mange impostorer?**

| Antall elever | Impostorer |
|---|---|
| 6–9 | 1 |
| 10–15 | 2 |
| 16–22 | 3 |
| 23+ | 4 |

### 2. Elevene ser rollen sin, én gang

Hver elev holder inne **«Hold to see your role»** nederst på skjermen. De ser bare en farget sirkel, uten tekst, så ingen kan lese rollen over skulderen:

| 🔵 Blå = crew | 🔴 Rød = impostor |
|---|---|
| <img src="docs/skjermbilder/elev-rolle-crew.webp" alt="Blå sirkel betyr crew" width="260"> | <img src="docs/skjermbilder/elev-rolle-impostor.webp" alt="Rød sirkel betyr impostor" width="260"> |

Rollen kan bare ses **én gang, før første avstemming**. Databasen passer på dette, så det hjelper ikke å laste siden på nytt. De får ti sekunder ekstra hvis titten ble avbrutt. Blått og rødt skilles også av dem som ikke ser forskjell på rødt og grønt.

### 3. Natten 🌙

Trykk **Start the night** og velg tid (30 sekunder til 2 minutter). Tavla og crew ser bare «Night falls».

- **Impostorene** som fortsatt er med, velger hvem som skal bort, ser hvem lagkameratene har valgt, og ser sitt hemmelige oppdrag.
- **Crew** får en skjerm som ser nesten lik ut, der de kan notere hvem de mistenker, og løse oppgaver for potten. Slik kan ingen se på en mobil hvem som er impostor.
- **Flertallet bestemmer:** mer enn halvparten av impostorene må velge samme spiller, ellers blir ingen drept.
- Natten slutter når alle har valgt og er enige, når tiden går ut, eller når du trykker **End the night now**.

| Impostorens natt | Crew sin natt | Tavla om natten |
|---|---|---|
| <img src="docs/skjermbilder/elev-natt-impostor.webp" alt="Impostorens nattskjerm med hemmelig oppdrag" width="230"> | <img src="docs/skjermbilder/elev-natt-crew.webp" alt="Crew sin nattskjerm" width="230"> | <img src="docs/skjermbilder/laerer-natt.webp" alt="Tavla viser natten" width="330"> |

Om morgenen ser alle hvem som er drept, eller «Nobody was killed last night». Den som er drept, er ute.

<img src="docs/skjermbilder/laerer-morgen.webp" alt="Tavla om morgenen: Liam was killed" width="560">

> Spiller dere uten mobiler om natten? Trykk **Someone was killed** og velg den som er drept.

### 4. Diskusjon og avstemming 🗳️

Nå er det lurt å la elevene diskutere **på engelsk** før du trykker **Start round 1 vote**. Alle som er med får opp en liste og stemmer på den de tror er impostor. Hver elev har én stemme og kan ikke stemme på seg selv.

| Eleven stemmer | Resultatet på mobilen | Resultatet på tavla |
|---|---|---|
| <img src="docs/skjermbilder/elev-stem.webp" alt="Avstemming på mobilen" width="230"> | <img src="docs/skjermbilder/elev-resultat.webp" alt="Resultat: Noah is out" width="230"> | <img src="docs/skjermbilder/laerer-resultat.webp" alt="Tavla viser hvem som er ute" width="330"> |

- Avstemmingen lukkes av seg selv når alle har stemt. Den med flest stemmer er ute.
- **Uavgjort:** ingen blir kastet ut. Neste runde er en omavstemming (**Start runoff vote**) mellom dem som sto likt. Blir også den uavgjort, er neste runde en vanlig avstemming.
- Har noen mistet nettet og avstemmingen står fast, trykk **Close vote now**.

### 5. Ny natt, ny avstemming, til noen vinner

Fortsett med natt og avstemming. **Spillet er slutt** når alle impostorene er ute (crew vinner), eller når impostorene er like mange som crew (impostorene vinner). Da ser alle hvem som var impostor.

### ⚔️ Duell: én mot én

Når det bare er **to igjen, og den ene er impostor**, blir det duell i **stein, saks, papir**, best av fem (først til 3). Duellen viser ikke hvem som er impostor før den er avgjort.

- De to i duellen velger ✊ Rock, ✋ Paper eller ✌️ Scissors på mobilen. Valget kan ikke endres, og ingen ser det før begge har valgt.
- Tavla, lærerskjermen og mobilene viser «Rock … Paper … Scissors … Shoot!» med trommer, hendene som vises samtidig, og hvem som vant runden. Uavgjort teller ikke.
- Den som vinner duellen, vinner spillet for laget sitt: vinner crew, vinner crew. Den som taper, er ute.
- Er en mobil av, kan du trykke **🎲 Random move for anyone who has not chosen** på lærerskjermen.
- De som er ute ser duellen på mobilen og kan spille i arkaden mens de venter.

Etterpå: **New round, same players** sender alle tilbake til lobbyen med de samme spillerne. **Create new game** lager et helt nytt spill med ny kode.

---

## Felles pott og belønninger

Crew og de som er ute kan løse korte engelskoppgaver: velg riktig ord, fyll inn, eller sett ordene i rekkefølge. Hvert riktig svar gir **1 poeng** til en felles pott som alle ser, også på tavla. Ingen kan se hvem som bidrar.

<img src="docs/skjermbilder/elev-oppgave.webp" alt="Oppgave: sett ordene i riktig rekkefølge" width="260">

- **Crew som er med** kan løse oppgaver **bare om natten**. **De som er ute** kan løse oppgaver når som helst.
- Impostorer som er med har ingen oppgaver. Impostorer som er ute får oppgaver, men svarene teller ikke.
- Hver spiller kan gi maks 4 poeng per runde.

Potten har seks nivåer. Grensene skalerer med antall spillere (3, 6, 10, 15, 21 og 28 poeng per spiller):

| Nivå | Belønning | Eksempel: 25 elever |
|---|---|---|
| 🔎 **Clue** | Én tilfeldig crew-spiller vises som «Crew» for alle. | 75 poeng |
| 🛡️ **Shield** | Neste drap om natten mislykkes, én gang. | 150 poeng |
| 🕵️ **Detective** | Ca. 20 % av spillerne (minst 3) merkes «Suspect». Minst én impostor er blant dem. | 250 poeng |
| 💚 **Revive** | Den siste crew-spilleren som gikk ut, kommer tilbake. | 375 poeng |
| 🗳️ **Vote reveal** | Etter hver avstemming ser alle hvem som stemte på hvem. | 525 poeng |
| ⚖️ **Double vote** | I neste avstemming teller crew-stemmene dobbelt. | 700 poeng |

Oppgavene ligger i tabellen `imposter_tasks` nederst i `supabase/schema.sql`. Fasiten sendes aldri til nettleseren, og du kan legge til egne oppgaver der.

---

## Oppdrag og kort for impostorene

Hver impostor får et **hemmelig oppdrag** på nattskjermen. Når oppdraget er klart, får impostoren et **kort** som kan brukes om natten, og så et nytt oppdrag.

| Oppdrag (eksempler) | Kort |
|---|---|
| Stem på en crew som blir stemt ut | 💀💀 **Double kill**: neste nattdrap tar to |
| Velg den som blir drept om natten | 💥 **Break shield**: fjerner skjoldet til crew |
| Bli i spillet i to avstemminger | 🕳️ **Steal points**: tar poeng fra potten |

---

## For de som er ute

Ingen sitter og kjeder seg. De som er ute, enten stemt ut eller drept, kan:

<img src="docs/skjermbilder/elev-ute.webp" alt="Elev som er ute: You were killed" width="260">

- **📝 Earn points for the team**: løse oppgaver som fyller potten.
- **👻 Who is the impostor?**: gjette hvem som er impostor sammen med de andre som er ute, i en live oversikt. Den påvirker ikke spillet, og de som er med ser den aldri.
- **🎮 Arcade**: fire små engelske ordspill rett på mobilen, bare for moro og uten poeng i spillet: **Hangman** (gjett ordet), **Word Scramble** (sett bokstavene i riktig rekkefølge), **Memory Match** (finn bildet og ordet som hører sammen) og **Emoji Quiz** (velg ordet som passer til bildet). Eleven samler ⭐ stjerner for moro skyld. Ingenting sendes til databasen, og stjernene forsvinner når siden lukkes.
- **Earn your way back**: de **to første crew-spillerne** som går ut, kan komme tilbake ved å løse 20 riktige oppgaver. Det gjelder ikke impostorer, og bare én gang per spiller.
- **Glosemester**: en lenke til glosetrening mens de venter.

Du kan også hente noen tilbake med **💚 Bring someone back** på lærerskjermen, mellom runder eller etter at spillet er slutt.

---

## Eksempler: slik kan du bruke det i timen

### Eksempel 1: Første gang (30 minutter, 7. trinn)

| Tid | Hva |
|---|---|
| 0–5 min | Vis tavla. Forklar reglene kort, og øv på setningene under. |
| 5–8 min | Elevene blir med via QR. Velg 2 impostorer med 🎲 tilfeldig. |
| 8–25 min | Spill 2–3 runder med natt (1 min), diskusjon (2 min) og avstemming. |
| 25–30 min | Avslutt. Hvem var impostor? Hvilke spor brukte dere? |

**Setninger elevene kan bruke i diskusjonen:**

- *I think it's **Noah**, because he voted for **Sara**.*
- *I'm not the impostor! I was solving tasks all night.*
- *Who did you vote for last round?*
- *That's suspicious. Why did you change your vote?*
- *I agree with Emma. / I don't agree. I think it's Ella.*

Skriv dem gjerne på tavla før dere starter.

### Eksempel 2: Kort fredagsrunde (15 minutter)

Bruk **New round, same players** i stedet for å lage nytt spill. Da er alle med fra forrige gang, og du trenger bare å velge nye impostorer. Sett natten til 30 sekunder.

### Eksempel 3: Liten gruppe (6–8 elever)

Velg **1 impostor**. Hopp over natten de første rundene og la diskusjonen ta mer tid. Bruk **Someone was killed** hvis du vil styre selv hvem som er ute.

### Eksempel 4: Uten mobiler om natten

Alle legger hodet ned. Du peker på impostorene, som stille peker på et offer. Trykk **Someone was killed** og velg den som er drept. Avstemmingen skjer fortsatt på mobilene.

---

## Tavlevisning på prosjektor eller TV

Vil du styre spillet fra mobilen eller PC-en og vise det på storskjermen uten knappene? Bruk tavlevisningen.

1. Lag spillet på **`/host`** på mobilen eller PC-en som vanlig.
2. Åpne **[imposter-game-klassen.netlify.app/board](https://imposter-game-klassen.netlify.app/board)** i nettleseren på prosjektoren eller TV-en, skriv spillkoden og trykk **Show live ▶**. Lærersiden har også en lenke, **📺 Show the game on the board**, med koden ferdig utfylt.
3. Trykk **⛶** for fullskjerm. Skjermen holdes våken.

Tavla er bare tilskuer: den bruker ingen nøkler, så den kan aldri vise hvem som er impostor før spillet er slutt, og den blir ikke med som spiller. Den viser QR-koden i lobbyen, natten med nedtelling, avstemmingen med hvor mange som har stemt og setningsstartere på engelsk, resultatet med stemmene, potten og hvem som vinner. Den fyller skjermen uten scrolling, også med 40 spillere. Spillet virker akkurat som før uten tavlevisningen.

**Lyd:** tavla kan også spille musikk og effekter (🔊). Slå lyden på bare ett sted, ellers dobbelt opp.

**Gameshow-effekter:** før resultatet vises kommer en trommevirvel med «The votes are in…», og avsløringen skjer i lyskasterne. Når spillet er slutt kommer et vinnershow med pokal og konfetti. De siste ti sekundene av natten blir nedtellingen stor og rød og slår i takt. Har maskinen «reduser bevegelse» på, hoppes animasjonene over.

<p>
  <img src="docs/skjermbilder/tavle-lobby.webp" alt="Tavlevisningen i lobbyen med stor QR-kode" width="49%">
  <img src="docs/skjermbilder/tavle-natt.webp" alt="Tavlevisningen om natten med nedtelling" width="49%">
  <img src="docs/skjermbilder/tavle-stemming.webp" alt="Tavlevisningen under avstemmingen" width="49%">
  <img src="docs/skjermbilder/tavle-slutt.webp" alt="Tavlevisningen når crew vinner, med impostorene avslørt" width="49%">
</p>

---

## Lærerens verktøykasse

Øverst på lærerskjermen viser en stegviser hvor i runden dere er (**1. Join → 2. Pick → 3. Night → 4. Vote → 5. Result**), og knappen som er det naturlige neste steget lyser og pulserer. Du kan fortsatt trykke på de andre knappene.

| Knapp | Hva den gjør |
|---|---|
| **🎲 Pick at random** | Trekker 1–4 tilfeldige impostorer. Du kan lagre uten å se hvem det ble. |
| **Start the night** | Starter natten. Velg 30 s, 1 min, 1,5 min eller 2 min. |
| **End the night now** | Avslutter natten med en gang. |
| **Someone was killed** | Velg selv hvem som er drept (for natt uten mobiler). |
| **💚 Bring someone back** | Henter en spiller tilbake. Kill-meldingen om spilleren forsvinner. |
| **Close vote now** | Lukker en avstemming som står fast. |
| **✕ ved en spiller** | Fjerner en spiller i lobbyen, for eksempel et dobbelt navn eller et navn som ikke passer. |
| **🔊 Lyd** | Bytter mellom av, lavt og på. Musikken skifter med dag, natt og avstemming. |
| **⛶ Fullskjerm** | Viser lærerskjermen i fullskjerm. |

**Lyd:** bare lærerskjermen og tavlevisningen spiller musikk og lydeffekter. Elevenes mobiler er stille. Nettleseren starter lyden først etter at du har trykket på siden. På iPad må ringebryteren ikke stå på stille.

---

## Ofte stilte spørsmål

**En elev kommer ikke inn.**
Sjekk at spillkoden stemmer, og at mobilen har nett. Navnet kan være tatt. Fjern det gamle med ✕ i lobbyen.

**En elev lastet siden på nytt.**
Mobilen husker eleven, så den kommer rett tilbake til spillet med samme navn og rolle. Rollen kan likevel ikke ses på nytt etter første avstemming.

**Avstemmingen står fast.**
Noen har nok mistet nettet. Trykk **Close vote now**.

**Kan jeg spille uten at noen ser rollene på tavla?**
Ja. Tavla viser aldri hvem som er impostor før spillet er slutt.

**Kan noen bli med etter at spillet har startet?**
Nei, bare i lobbyen. Kommer noen for sent, kan de bli med i neste runde: trykk **New round, same players**, så åpner lobbyen igjen. Det er plass til 40 spillere.

---

## Personvern

- Elevene skriver bare inn fornavn. Det trengs ingen innlogging eller e-post.
- **Bilder** (valgfrie, 128×128 piksler) lagres bare i nettleseren mens fanen er åpen, og **aldri** i databasen. De deles med de andre spillerne bare mens eleven er koblet til, og forsvinner når siden lukkes. Uten bilde brukes en dyre-emoji. Sjekk gjerne skolens regler for bilder av elever.
- Spill som er eldre enn ett døgn slettes automatisk.

---

## For utviklere

### Slik er det bygget

- **Nettsiden** (`public/`) er rene statiske filer uten byggesteg, publisert på Netlify.
- **Databasen** er Supabase. All spillogikk ligger som SQL-funksjoner i `supabase/schema.sql`: hvem som får bli med, roller, stemmetelling, natt, pott, oppdrag og utkastelse. Nettleseren kan ikke lese hemmeligheter, andres stemmer eller endre tabeller direkte.
- **Live-oppdatering** går via Supabase Realtime, og sidene sjekker i tillegg hvert 3. sekund. Spillet fungerer derfor også om Realtime skulle være av.
- **Utseendet** ligger i `styles.css` (oppsett) og `show.css` (gameshow-temaet: farger, skrifttypen Bungee, lyskastere, lyspærer og 3D-knapper). `board.css` er tavlevisningen.
- **Arkaden** for de som er ute ligger i `arcade.js` og kjører bare i nettleseren.
- **Duellen** (én mot én) avgjøres i databasen (`imposter_duel_move`), så ingen kan se den andres trekk eller jukse med poengene.
- Tabeller og funksjoner heter `imposter_…`, så de kan ligge i et Supabase-prosjekt som brukes til andre ting.

### Sette opp

1. **Supabase:** kjør hele `supabase/schema.sql` i SQL Editor. Den kan kjøres på nytt uten skade, også oppå en eldre versjon, og beholder data.
2. **Koble siden:** legg prosjekt-URL og publiserbar nøkkel i `public/config.js`.
3. **Netlify (autodeploy):** koble repoet én gang, så deployes hver merge til `main` av seg selv.
   Netlify → prosjektet → **Project configuration → Build & deploy → Continuous deployment → Link repository** → GitHub →
   `oyvindnilsoks-web/Imposter-game`, production branch `main`, **build command tom**, **publish directory `public`**
   (`netlify.toml` har dette allerede). Slå gjerne på **Deploy Previews**, så hver pull request får en egen testadresse
   (den bruker samme Supabase, så bruk den bare til å se på utseende).

Endringer i `supabase/schema.sql` deployes ikke av Netlify. Lim dem inn i SQL Editor **før** du merger kode som trenger dem.

### Prøve lokalt (uten Supabase)

```bash
npm install
npm run local
```

Åpner en testversjon på `http://localhost:3000/host`. Den bruker en innebygd Postgres med nøyaktig samme SQL, så du kan teste hele spillet uten konto. Tilstanden forsvinner når du stopper den. Åpne elevsiden i flere vinduer (`http://localhost:3000/?code=KODE`) for å spille med deg selv.

### Utvikling

```bash
npm test          # SQL-reglene kjøres mot en lokal Postgres
npm run vendor    # kopierer nettleserbibliotekene til public/vendor etter oppdatering
```

- `supabase/schema.sql` – tabeller, sikkerhet og spillregler
- `public/` – elevside (`index.html`, `player.js`), lærerside (`host.html`, `host.js`), tavlevisning (`board.html`, `board.js`, `board.css`), felles kode (`api.js`), lyd (`sound.js`), effekter (`fx.js`) og bibliotekene i `vendor/`
- `scripts/` – lokal testversjon og hjelpeskript
- `docs/skjermbilder/` – skjermbildene i denne README-en, tatt fra et ekte spill i den lokale testversjonen
