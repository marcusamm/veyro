# AJ Auto · hjemmeside og booking

AJ Auto bruger Veyros eksisterende Worker, Hono, D1 og Resend. Kundedomænet `ajauto-slagelse.dk` deler hjemmeside, kalender, aftaler og administration med `aj.veyro.dk` og `aj-auto-slagelse.dk`. Værkstedets data ligger i `aj_*`-tabellerne. Begge `www`-adresser viderestiller til deres eget hoveddomæne.

## Leverance

Forside, ydelser, om os, booking og kontakt bruger AJ Autos originale logo på hvid baggrund. Siderne er udformet uden fotos. Den primære handling følger kalenderens bookingstatus, også når JavaScript er slået fra.

Booking har vedvarende lagring, valg af ydelse/tid/kalender, oplysninger, gennemgang og bekræftelse. Kunden får et 256-bit personligt link til at flytte eller aflyse. Administration på `/admin` har login via engangslink, aftaleoversigt, månedskalender, ydelser, varigheder, ugentlige bookingintervaller, blokeringer, op til tre aktive personer inklusive ejer, kontaktindbakke, mailstatus/genforsøg og redigerbar kampagne.

Værkstedets ejer kan åbne **Kalender → Virksomhedskalender** på `/admin?view=calendar`, kontrollere medarbejdernes mailadresser og forbinde `ajauto-slagelse.dk`. Fra da af viser Veyro Mail værkstedets bookinger for indloggede postkasser på det domæne. **Alles tider** viser tidspunkt, ydelse og medarbejder på tværs af værkstedet. **Mine tider** viser medarbejderens egne bookinger. En fællespostkasse uden tildelt medarbejder kan bruge **Alles tider**. Personlige aftaler tilhører den enkelte postkasse. Flytninger og aflysninger følger bookingsystemet.

I Veyros kundepanel viser `/konto/kalender` måned og dagsaftaler for den indloggede bookingkunde med en aktiv aftale eller prøveaftale. Ejeren kan se alle medarbejderes bookinger. Medarbejdere har adgang til deres egen kalender og kan bruge den fælles oversigt, når deres virksomhedsdomæne er forbundet. På hver booking følger adgang til kundens kontaktoplysninger de eksisterende værkstedsrettigheder.

Kalenderkoblingen til eksterne kalenderapps er et revokerbart ICS-abonnement. Den viser aftaler og aflysninger i en kalenderapp; ændringer foretages altid i bookingsystemet. Kalenderappens eget opdateringsinterval gælder. Der er ingen tovejssynkronisering, SMS, påmindelser, betaling, webshop eller chatbot.

## Kundeoplysninger før aktivering

AJ Auto har bekræftet 45 minutter til olieskift og én kalender mandag–fredag kl. 09.00–16.00 i dansk tid. Sidste start er 15.15. Lørdag og søndag er efter aftale på telefon. Migration 0022 åbner den eksisterende ejerkalender på disse betingelser. På en ny installation uden ejer er booking lukket. Værkstedets modtagermail kan tilføjes senere.

I `/admin` skal ejer/Veyro indtaste:

1. Aktiv medarbejder med bekræftet login, højst tre inklusive ejer.
2. Bekræftet varighed på den aktive ydelse.
3. De ugedage og tidsrum, hvor kunder må booke, og eventuelle pauser.
4. Aktivering af onlinebooking.
5. Værkstedets modtagermail kan tilføjes senere. Kundens bekræftelse sendes via Resend, mens værkstedets kopi venter i køen, indtil adressen er sat op.
6. Kun hvis kunden bekræfter det: kampagnens pris, indhold og udløbsdato, plus de separate bekræftelses- og visningsfelter. Den kendte pris på 900 kr. er gemt som kladde og aldrig en dokumenteret fast pris. Kampagnen skjules automatisk efter dansk udløbsdato.

Kontaktformularen gemmer beskeder allerede før mailbox-konfiguration. Den siger udtrykkeligt, når e-mail endnu ikke er tilkoblet, og henviser til telefon. De gemte beskeder findes i admin. Udskudte notifikationer kan sendes efter opsætning; de fremstilles aldrig som afsendte, før mailudbyderen har accepteret dem.

## Virksomhed, booking og privatliv

Den registrerede virksomhed er Aj auto, CVR 46100964, Sorøvej 5, kl., 4200 Slagelse. Den offentlige kontakt er 60 64 41 43 og ajauto4200@gmail.com. Virksomheden blev oprindeligt registreret den 15. december 2025 under navnet Jarada Auto. Den nuværende registrering som Aj auto er fra 11. februar 2026. De fælles oplysninger ligger i `src/aj/business.ts`. [CVR på Virk](https://datacvr.virk.dk/enhed/virksomhed/46100964) · [registreringshistorik](https://virmo.dk/firma/46100964-aj-auto).

På hjemmesiden findes `/privatlivspolitik`, `/cookiepolitik` og `/bookingvilkaar`. De beskriver tidsreservation, personlig aftale om arbejde og pris samt bilannoncer med henvendelse til værkstedet. Hvis siden fremover skal indgå betalte forbrugeraftaler online, skal bestilling, prisoplysninger, aftalebekræftelse og håndtering af fortrydelse tilpasses, inden funktionen åbner.

AJ Auto skal i praksis håndtere indsigts- og sletteanmodninger på kontaktadressen. Gennemgå beskeder og aftaler i bookingadministrationen, mailboksen og eventuelle kalenderkopier. Dokumentér, hvornår nødvendige oplysninger skal slettes, hvem der gør det, og hvornår en reklamation eller lovpligtig opbevaring begrunder en undtagelse. Værkstedets adgang og databehandleraftalen med Veyro samt vilkårene for den anvendte mail- og kalenderløsning skal være på plads hos virksomheden. Offentliggørelse af en mailadresse konfigurerer ikke en ny modtager i bookingadministrationen.

Hvis en forbrugerklage afvises helt eller delvist, skal værkstedet desuden give kunden relevant klagevejledning på et varigt medium, fx i svaret pr. e-mail. Opdatér oplysningerne om cookies, og indhent eventuelt nødvendigt samtykke, før nye indlejrede kort, sporingsværktøjer eller reklamer tages i brug.

## Drift og adgang

- Veyros driftsmedarbejdere har opsætningsadgang via `ADMIN_EMAILS`. Mekanikernes login og kalendere ligger i `aj_staff`. Værkstedets ejer og Veyros driftsmedarbejdere kan også tildele og fjerne særskilt administratoradgang i værkstedslogin under **Medarbejdere**. Adresserne ligger i `aj_workshop_admins` og logger ind med det sædvanlige engangslink. En administrator kan håndtere værkstedets aftaler, beskeder og indstillinger. Ejer og drift styrer adgangen.
- `RESEND_API_KEY` og `EMAIL_FROM` genbruges. Afsenderen er den eksisterende verificerede Veyro-afsender; AJ Autos modtagermail sættes i administrationen og bruges som svaradresse til kundemails.
- Anbefalet før første rigtige booking: sæt en separat, stabil `AJ_OUTBOX_KEY` med `wrangler secret put AJ_OUTBOX_KEY`. Brug en tilfældig hemmelighed på mindst 32 bytes. Uden den udledes krypteringsnøglen af den eksisterende Resend-hemmelighed. Skift aldrig den anvendte nøgle, mens krypterede, uafsendte beskeder ligger i køen; tøm køen eller migrér krypteringen først. Nøgler må ikke committes.
- Mailoprettelse og bookingmutation sker i én D1-transaktion. Fejl fra udbyderen bliver synlige i admin og genforsøges af eksisterende cron hvert tiende minut. Køen bruger leveringslås. I sjældne tilfælde, hvor udbyderen accepterer en mail umiddelbart før et Worker-stop, kan en mail blive leveret to gange ved genforsøg.
- Kundens adgangstoken gemmes kun som SHA-256-hash. Mailkøens indhold er AES-GCM-krypteret og ryddes efter afsendelse. Login- og sessionscookies er værtsspecifikke, HttpOnly, Secure på HTTPS og SameSite Strict. Loginlinks udløber efter 15 minutter og er engangslinks; sessioner udløber efter 12 timer. Aktiv rolle valideres på hvert admin-kald.
- Kundens og loginlinkets token står i URL-fragmentet. Kundens læsekald bruger `X-AJ-Token`; skrivninger sender token i JSON. ICS bruger et hemmeligt, roterbart URL-token, fordi kalenderapps kræver et abonnementslink. Del aldrig kalenderlinket.
- D1-triggere validerer overlap, aktivering, varighed, åbningstider og blokeringer ved skrivning. Optimistisk versionskontrol beskytter samtidige flytninger/aflysninger. Tidszonen er `Europe/Copenhagen`; data gemmes i UTC. Ledige tider beregnes med hensyn til sommer-/vintertid.
- Kontakt- og bookingdata opbevares indtil særskilt sletning. Der er ingen automatisk kundedata-retention eller eksport-/sletteknap i denne leverance; aftal en slettefrist med kunden og håndtér indsigt/sletning administrativt. Udløbne loginlinks/sessioner og afsendte maillogs ryddes automatisk.

## Test og lokal forhåndsvisning

`npm run typecheck`

`npx vitest run tests/aj-domain.test.mjs tests/aj-time.test.mjs tests/aj-booking.test.mjs`

Testene starter separat lokal D1 og mock Resend med `.test`-adresser. De dækker lukket standardopsætning, engangslogin, CSRF, roller, medarbejdergrænse, kampagneudløb, booking/flyt/aflys, samtidige overlap, flere kalendere, blokeringer, databasefejl med rollback, mailfejl/genforsøg, sikre/roterbare kalenderlinks, dansk tidszone/sommertid og komplette browserforløb på mobil/computer. Ingen testmail sendes til rigtige modtagere.

Ved lokal drift sættes `AJ_HOSTS=127.0.0.1,localhost`; fjern custom-domain-routes fra den lokale konfigurationskopi, da Wrangler ellers omskriver værtsnavnet. Brug en separat lokal persist-mappe og kør migrationer lokalt. `DEV_MODE=0` er standard. Der er ingen testbookinger i produktions-seed.

## Udgivelse

Ruterne for `ajauto-slagelse.dk` og `www.ajauto-slagelse.dk` udgives med produktions-Workeren via `wrangler.toml`. Begge navne bruger proxiede webposter i Cloudflare-zonen `ajauto-slagelse.dk`. Efter en vellykket `Deploy kundepanel` fra `main` vedligeholder workflowet `Klargør AJ Autos webdomæne` separat de to ruter for `aj-auto-slagelse.dk` med bindestreg efter `aj`. Efter navneserverskift og udstedelse af HTTPS-certifikatet kontrolleres forsiden, `/booking` og viderestillingen fra `www`. Eksisterende aftalelinks på `aj.veyro.dk` virker under skiftet.

Begge AJ-workflows kan bruge GitHub-hemmeligheden `AJ_AUTO_DNS_API_TOKEN` med Cloudflare-rettigheden **Zone → DNS → Edit** begrænset til `aj-auto-slagelse.dk`. Uden den bruges `CLOUDFLARE_API_TOKEN` også til DNS. Det fælles token læser zonen og Worker-domænerne og skal have **Zone → Workers Routes → Edit** for at oprette de to ruter.

Filen `ops/aj-auto-domain-proof.txt` kan importeres under DNS → Records → Import i Cloudflare. Den indeholder de to proxiede webadresser og den offentlige TXT-post til Veyro Mail. Workflowet `Publicér AJ Autos domænebevis til Veyro Mail` kan også oprette TXT-posten. Hvis beviset udløber inden delegeringen, hentes en ny værdi i mailadministrationen. Opret organisationen efter DNS-verificeringen, og brug den returnerede DKIM-nøgle til domænet.

`Deploy kundepanel` tager et D1-bogmærke, anvender migrationerne og udgiver Workeren fra `main`. Efter udgivelsen kontrolleres de offentlige sider, `/api/config`, adgangskontrollen på `/api/admin/data` (401) og den forventede bookingstatus.

Rollback: vælg forrige Worker-deployment. De nye `aj_*`-tabeller kan blive liggende; de ændrer ikke andre systemers tabeller. Slet eller gendan ikke produktionsdata uden en konkret aftale.

### Køresedler

Kør migration `0032_aj_test_drives.sql`, og verificér værkstedets afsenderdomæne i Resend til `kontakt@ajauto-slagelse.dk`. Aktivér derefter køresedler i det ønskede Worker-miljø ved at sætte `AJ_TEST_DRIVES_ENABLED` til `true`. Hvert miljø aktiveres særskilt. Uden aktivering er menupunktet skjult, og kundelinks og API svarer med 404.
