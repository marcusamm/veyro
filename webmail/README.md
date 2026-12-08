# Veyro Mail

På `mail.veyro.dk` udgiver Cloudflare Veyros brugerflade og formidler kald til postkassen. Browseren indlæser HTML, CSS og JavaScript fra samme domæne. Mailcow på VPS’en opbevarer mailen og håndterer IMAP og SMTP.

## Flere postkasser i browseren

Vælg kontomenuen øverst i indbakken og **Tilføj postkasse**. Du kan vælge en Veyro-postkasse, Gmail/Google Workspace, Outlook/Microsoft 365 eller en anden udbyder. Hver postkasse har sin egen webadresse og kan åbnes i sin egen fane. Afsender, vedhæftninger og logout følger den valgte konto. Virksomhedens team, administration og AI er knyttet til Veyro-postkassen.

For iCloud, Yahoo og Fastmail bruges udbyderens appadgangskode. One.com bruger postkassens adgangskode. Andre udbydere kan forbindes med deres offentlige IMAP-server på port 993 og SMTP på 465 (TLS) eller 587 (STARTTLS), hvis udbyderen tillader login med adgangskode. Google- og Microsoft-knapperne følger de webklienter, som Veyro har aktiveret. Nogle arbejds- og skolekonti kræver også godkendelse fra organisationens administrator.

De eksterne forbindelser går gennem Veyros mailserver. **Forbliv logget ind** gemmer login krypteret på serveren i op til 30 dage. Browseren får en sikker sessionscookie for den enkelte konto.

## Notifikationer om ny mail

Åbn den ønskede postkasse og vælg **Indstillinger → Slå baggrundsnotifikationer til**. Giv tilladelse, når browseren spørger. Tilvalget gælder den enkelte postkasse på denne enhed. Du kan slå det fra samme sted. En notifikation fortæller, at der er ny mail, og åbner postkassen, når du trykker på den. Afsender, emne og mailtekst bliver i postkassen.

På iPhone med iOS 16.4 eller nyere skal du først vælge **Del → Føj til hjemmeskærm** i browseren. Åbn Veyro Mail fra ikonet, log ind, og slå baggrundsnotifikationer til der. I **Indstillinger → Notifikationer → Veyro Mail** på iPhone kan du vælge **Låst skærm**. Fokus og planlagt resume kan udsætte visningen. [Apples vejledning til Web Push](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

Mailserveren kontrollerer indbakken, mens tilmeldingen og dit login er gyldige. Vælg **Forbliv logget ind** for at få beskeder i op til 30 dage fra login. Ved udlogning ophører beskederne for den pågældende session.

## Udgiv webmailen

1. Installér filerne fra `backend/` i den administratorbeskyttede mappe `/etc/veyro-webmail-api` på mailserveren. Kør `sh stage.sh` dér. API'et lytter på `127.0.0.1:18082`.
2. Forbind API'et med Cloudflare Workerens hemmelighed `VEYRO_MAIL_ORIGIN_TOKEN`. GitHub-opgaven *Klargør forbindelsen til webmailens API* opretter Workerens nøgle ved første kørsel. Jobbet forsegler en kopi med VPS’ens offentlige RSA-nøgle. På gæsten dekrypteres kopien til filen `secrets/origin-token` med rettigheder `0440` og ejer `root:65532`. Opbevar den private RSA-nøgle i serverens beskyttede backup.
3. Kør `sh origin/publish.sh` på gæsten. Caddy sender `/webmail-api/api/` på `post.veyro.dk` til den lokale API. API'et kontrollerer Workerens nøgle og brugerens session.
4. GitHub-opgaven *Udgiv Veyro Mail* tester og udgiver Worker og aktiver. `WEBMAIL_ENABLED` styrer vedligeholdelsessiden. Prøv login, åbn en mail, og send en besked til samme testpostkasse. Kontrollér også Sendt og udlogning.

Kunder og medarbejdere bruger login til deres egen aktive Veyro Mail-postkasse. Browserens sessionscookie er markeret HttpOnly og Secure. Ændringer kræver den korrekte oprindelse og et CSRF-token efter login. Scripts i modtagne mails kan ikke køre. Eksterne billeder indlæses kun efter **Vis billeder** i den åbne mail; tilladelsen gemmes ikke til andre mails. Hentede vedhæftninger leveres som downloads.

Vælg **Forbliv logget ind** ved login for at huske den aktuelle browser i 30 dage fra login. Valget er frivilligt og ikke markeret på forhånd. Det huskede login overlever browserlukning og genstart af mailens API. **Log ud**, ændring/nulstilling af adgangskoden eller fjernet postkasseadgang afslutter adgangen. Uden markeringen udløber login fortsat efter 30 minutters inaktivitet eller højst otte timer. Private browservinduer og sletning af cookies kan fjerne browserens login tidligere.

Loginvisningen kan afprøves lokalt med `node webmail/preview.mjs --login`; den lokale visning tager ikke imod rigtige loginoplysninger.

## Mailens layout og billeder

Mailens rensede HTML, layouttabeller, typografi og farver vises i `/message-frame`, en isoleret ramme uden adgang til mailappens dokument eller session. Rammen har en separat CSP; selve Veyro-appens CSP er fortsat streng. Kun det faste rammescript kan køre. Mailindhold overføres via en kilde- og tokenvalideret besked, aldrig i URL'en. Indlejrede CID-billeder kommer fra mailens egne validerede rastervedhæftninger. Eksterne HTTPS-billeder er skjult, indtil brugeren vælger **Vis billeder**. Billedserveren kan da registrere indlæsningen; der sendes ingen referrer. **Vis som tekst** er altid tilgængelig, og mails vurderet farlige vises som tekst med deaktiverede links.

En lokal forhåndsvisning med udelukkende fiktive maildata startes fra repoets rod med `node webmail/preview.mjs` og åbnes på `http://127.0.0.1:58901`. Den bruger den faktiske Worker og frontend, men ingen rigtig postkasse. Indlejrede testbilleder er selvstændige; den eksterne `.test`-adresse simuleres kun i browserregressionstesten. CI afprøver mobil/desktop, layout og knapper, billedsamtykke, isolering og forfalskede rammebeskeder, før en PR kan udgives. PR-kørsler udgiver aldrig til produktion.

For at skifte adgangskode skal medarbejderen vælge sin mailadresse øverst til højre og derefter **Skift adgangskode**. Mailcow kontrollerer den nuværende kode og kravene til den nye. Når skiftet er gennemført, skal medarbejderen logge ind igen på alle enheder i Veyros webmail.

Under **Gendannelsesmail** i samme menu kan medarbejderen tilknytte en ekstern adresse. Indtast postkassens nuværende adgangskode og bekræft koden fra den eksterne indbakke. Brug en adresse, som du også kan åbne, hvis du mister adgangen til din Veyro-postkasse.

Vælg **Glemt adgangskode?** på loginsiden, og indtast din Veyro-mailadresse. Mailcow sender et tidsbegrænset nulstillingslink til den tilknyttede gendannelsesmail. Følg linket til `post.veyro.dk`, vælg en ny adgangskode, og log ind på `mail.veyro.dk`. Hvis du er låst ude uden adgang til en tilknyttet gendannelsesmail, skal Veyros mailadministrator hjælpe dig.

## Maillevering

MX gælder hele `@veyro.dk`. Før et aftalt skift skal virksomhedens postkasser, grupper og aliaser være klar til at modtage mail. Webmailen kan læse mail, der allerede ligger i Mailcow, og levere interne beskeder mellem postkasserne.

## Administration af virksomheder

Log ind på `mail.veyro.dk` som `marcus@veyro.dk` med postkassens egen adgangskode. Åbn kontomenuen og vælg **Mailadministration**. Hver organisation har ét maildomæne. Vælg virksomheden for at se og filtrere dens aktive og inaktive postkasser. Når du opretter eller ændrer en postkasse, godkender du handlingen med din egen adgangskode. Deaktivering bevarer beskederne, så postkassen senere kan aktiveres igen.

1. Vælg **Tilføj organisation**, og indtast virksomhedens navn og eget maildomæne.
2. Bed kunden tilføje den viste TXT-post hos sin DNS-udbyder. Vælg **Kontrollér DNS** i panelet, når posten er publiceret.
3. Opret kundens postkasser. Under **DNS til maillevering** kan du hente domænets MX-post og offentlige DKIM-nøgle. Planlæg skift af MX med kunden, og afstem SPF og DMARC med de tjenester, kunden bruger til at sende mail.
