# 🎭 The Impostor

**Et live sosialt deduksjonsspill for engelsktimen.** Elevene scanner en QR-kode med mobilen, får en hemmelig rolle, og prøver å avsløre hvem i klassen som er *forræder* før det er for sent. Underveis løser de korte oppgaver i engelsk og matte, og gåter, for å hjelpe laget sitt. Du styrer alt fra din egen skjerm.

Oppgavene er for 5. til 8. trinn. Læreren velger mellom engelsk, gåter og matte. Knapper og regler er på norsk, og kan byttes til engelsk. Da bytter gåtene og matteoppgavene også. Du trenger ingen innlogging, og elevene trenger bare en nettleser.

**Spill nå:** åpne **[imposter-game-klassen.netlify.app/host](https://imposter-game-klassen.netlify.app/host)** på din egen maskin, og **[/board](https://imposter-game-klassen.netlify.app/board)** på storskjermen.

**Spillmanual for elever og lærere:** [imposter-game-klassen.netlify.app/manual](https://imposter-game-klassen.netlify.app/manual). Den kan skrives ut på A4.

**Regelvideo for elever (3 minutter):** trykk **Vis regelvideoen** på lærersiden eller på tavla.

<p>
  <img src="public/manual/laerer-lobby.webp" alt="Lærerskjermen med QR-kode og spillerne som har blitt med" width="62%">
  <img src="public/manual/elev-oppgave.webp" alt="Elevens mobil i oppgaverunden" width="22%">
</p>

---

## Innhold

- [Kort fortalt](#kort-fortalt)
- [Kom i gang](#kom-i-gang)
- [Slik går en runde](#slik-går-en-runde)
- [Langspill](#langspill)
- [Skjold, pott og sabotasje](#skjold-pott-og-sabotasje)
- [For de som er ute](#for-de-som-er-ute)
- [Lærerens valg](#lærerens-valg)
- [Personvern](#personvern)
- [For utviklere](#for-utviklere)

---

## Kort fortalt

| | |
|---|---|
| **Hvem** | 6–40 lag, 5.–8. trinn. Et lag er én elev, eller to som deler mobil. |
| **Tid** | Hurtigspill: fra 20 minutter. En runde tar 4–6 minutter. Langspill: fra 60 minutter til en hel dag. |
| **Utstyr** | En skjerm for læreren, en storskjerm for `/board`, og én mobil per lag. |
| **Språk** | Norsk er standard. Knappen **English** øverst bytter. Gåter og matte følger språket. Engelskoppgavene er alltid på engelsk. På engelsk heter rollene *impostor* og *crew*. |
| **Mål** | De lojale stemmer ut alle forræderne. Forræderne vinner når de er like mange som de lojale. |

---

## Kom i gang

1. Åpne `/host` på din egen maskin, velg **Hurtigspill** eller **Langspill** og **Én og én** eller **I par**, og trykk **Lag nytt spill**.
2. Åpne `/board` på storskjermen og skriv koden. **Ikke vis `/host` på storskjermen: den viser hvem som er forræder.**
3. Elevene skanner QR-koden og skriver navnet. Har du valgt **I par**, skriver de to navn. Et par har én rolle og én stemme. Ved oddetall velger den siste **Bare meg**.
4. Velg nivå (5, 6, 7, 8 eller blandet), slå oppgavetypene av eller på (engelsk, gåter, matte), og trykk **Start spillet**. Mellom rundene kan du endre det under **Flere valg**.
5. Velg forrædere: 1 for 6–9 lag, 2 for 10–15, 3 for 16–22, 4 for flere.
6. Elevene holder inne knappen for å se rollen sin. Det går bare fram til første natt. Trykk **Start runde 1**.

---

## Slik går en runde

| Steg | Hva skjer | Slutter når |
|---|---|---|
| **Natt** | Forræderne velger i skjul. Mer enn halvparten må velge samme spiller. | de er enige, eller tiden er ute |
| **Oppgave** | Alle løser korte oppgaver av samme type (75 s). Gåter og matte på 7., 8. og blandet nivå får 30 s mer, og Ekstra tid gir 15 s mer. | tiden er ute |
| **Snakk og stem** | Elevene bruker en setning fra tavla og stemmer (90 s). | alle har stemt, eller tiden er ute |
| **Resultat** | Flest stemmer er ute, og alle får se rollen. Likt gir omstemning. Likt igjen: ingen er ute. | læreren trykker |

<p>
  <img src="public/manual/tavle-natt.webp" alt="Natten på tavla" width="49%">
  <img src="public/manual/tavle-oppgave.webp" alt="Oppgaverunden på tavla" width="49%">
  <img src="public/manual/tavle-stem.webp" alt="Avstemningen på tavla" width="49%">
  <img src="public/manual/tavle-resultat.webp" alt="Resultatet på tavla" width="49%">
</p>

Er bare én forræder og én lojal igjen, avgjør en duell i stein, saks, papir. Først til 3.

---

## Langspill

Som i TV-serien Forræder. Hele klassen gjør ett praktisk oppdrag i hver runde, og læreren godkjenner det eller ikke.

| Steg | Hva skjer | Slutter når |
|---|---|---|
| **Natt** | Forræderne velger i skjul. Natten varer tiden ut, så lengden røper ingenting. | tiden er ute, eller læreren trykker |
| **Oppdrag** | Læreren skriver et oppdrag, henter et lagret eller velger blant 24 forslag. Kan byttes med oppgaver på mobilen. | læreren trykker |
| **Vurdering** | Godkjent gir 2 poeng per lag som er med. Læreren kan gi skjoldet til én i hemmelighet. | læreren trykker |
| **Rundebord og avstemning** | Klassen diskuterer uten klokke og stemmer så ut én. Rollen vises. | alle har stemt, eller tiden er ute |

- **Fristelse:** For hver forræder som er stemt ut, kan resten friste én lojal i stedet for å drepe, så lenge det er minst tre flere lojale enn forrædere. Eleven svarer under **Hemmelig beskjed**.
- **Finale:** Læreren starter den. Alle som er igjen, må ville avslutte, ellers stemmes én til ut. Er det en forræder igjen til slutt, vinner forræderne.
- Spillet sier ikke fra når alle forræderne er ute. Det slutter av seg selv når forræderne er like mange som de lojale, eller når to er igjen. Ingen duell.
- Egne oppdrag lagres i nettleseren og kan lagres til fil.

---

## Skjold, pott og sabotasje

**Skjoldet** må tjenes hver runde: 2,5 riktige svar per lag som er med, og 1 per lag som er ute. I gåter og matte på 7., 8. og blandet nivå er det 2 per lag. Er skjoldet tjent, stemmer alle på hvem det skal beskytte, før den vanlige avstemningen. Den som får flest stemmer og fortsatt er med, er trygg neste natt. Bare den som har skjoldet, får vite det (hold inne rolleknappen). Velger forræderne noen andre, blir drapet som vanlig.

**Mistankerunden** kommer etter oppgavene i runde 4, 8, 12 og så videre. Alle velger hvem de mistenker. Når alle har svart, eller etter 60 sekunder, viser tavla hvem som tror hva. Ingen blir stemt ut, og tavla sier ikke hvem som har rett. Læreren starter den vanlige avstemningen etterpå.

**Fellespotten** varer hele spillet. Hvert lag kan gi 4 poeng per runde. Grensene er 1,5, 3, 5, 7, 9 og 16 poeng per lag:
Spor, Ekstra tid, Gjenoppliving, Åpne stemmer, Dobbel stemme og Detektiv. Detektiven merker noen mistenkte, og er med vilje svært vanskelig å nå.

**Sabotasje:** I oppgaverunden kan hver forræder trykke **Hemmelig** og velge én av tre, fram til 20 sekunder før slutt. Det er høyst to sabotasjer per runde til sammen. Tavla viser hva som skjedde, aldri hvem.

| Sabotasje | Virkning |
|---|---|
| Stjel tid | 10 sekunder mindre |
| Frys | ingen kan svare på 8 sekunder |
| Tapp skjoldet | 3 poeng mindre til skjoldet |

**Oppdrag og kort:** Om natten får forræderne hemmelige oppdrag. Et fullført oppdrag gir et kort: Dobbelt drap, Knus skjoldet eller Stjel poeng.

Svar fra forrædere teller aldri. Fasiten sendes ikke til nettleseren før eleven har svart. Oppgavene ligger nederst i `supabase/schema.sql`.

---

## For de som er ute

De to første lojale som går ut, kan kjempe seg tilbake med 20 riktige svar (40 i langspill). Andre lojale tjener poeng til laget. Alle som er ute, kan gjette hvem som er forræder, spille i arkaden eller øve på gloser.

---

## Lærerens valg

Du har én blå hovedknapp om gangen. Under **Flere valg** ligger: lengde på natten, avslutt natten, hopp til avstemningen, lukk avstemningen, marker at noen er drept, hent noen tilbake og avslutt spillet.

Krøller en enhet seg, kan du fjerne eleven med krysset ved navnet, også midt i en runde. Ingen venter på en som er fjernet, og rollen blir ikke avslørt. Tar du ut den siste forræderen, vinner de lojale (ikke i langspill, der spillet går videre).

Er en mobil tom for strøm, trykker du **Bytt enhet** ved navnet. Eleven kan da bli med på en annen enhet med samme navn innen 5 minutter og beholde rollen.

Rollene er skjult på lærersiden. Trykk **Vis roller** for å se dem. De skjules igjen når neste del av runden starter.

Opplegg for timen og hjelp når noe stopper, står i [spillmanualen](https://imposter-game-klassen.netlify.app/manual).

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
- **Utseendet:** `styles.css` har farger, skrift og oppsett, `show.css` har effekter, duell og arkade, og `board.css` har tavla. Systemskrift, ellers Inter. Ikonene ligger i `icons.js`.
- **Språk:** `i18n.js`. Den engelske teksten er nøkkelen. `npm test` feiler hvis en tekst mangler norsk.
- **Langspillet:** `quest-panel.js` er lærerens oppdragspanel, og `quests.js` har forslagene. Begge lastes bare på lærersiden.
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
- `public/manual.html`, `public/manual/` – spillmanualen og skjermbildene, tatt fra et spill i den lokale testversjonen
- `public/video/`, `public/video.js` – regelvideoen med stemme og undertekster, og spilleren som viser den på lærersiden og tavla
- Lisenser for skrift og ikoner: `public/vendor/LICENSES.md`
