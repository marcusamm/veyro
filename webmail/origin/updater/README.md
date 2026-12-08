# Automatiske udgivelser af Veyro Mail API

Linux-gæsten kontrollerer GitHub hvert tiende minut. Arbejdsgangen er `Udgiv Veyro Mail` i `marcusamm/veyro` (repository-ID `1424161959`, workflow-ID `431141669`). Gæsten bruger offentlig HTTPS til GitHub. Worker-udgivelsen sker i den eksisterende GitHub Actions-arbejdsgang. Mail-API'ens systemd-timer kører uafhængigt af udviklerens computer.

## Første installation på mailgæsten

Installér de tre gennemgåede filer som root via den eksisterende administrationsadgang. Forudsætningerne er Python 3.9 eller nyere, Docker med Compose-plugin, systemd samt fungerende DNS og HTTPS til GitHub, GitHub Raw og den offentlige webmail. Kør fra mappen med de gennemgåede filer.

```sh
install -d -o root -g root -m 0755 /usr/local/lib/veyro-mail-api-updater
install -o root -g root -m 0755 update.py /usr/local/lib/veyro-mail-api-updater/update.py
install -o root -g root -m 0644 veyro-mail-api-update.service veyro-mail-api-update.timer /etc/systemd/system/
/usr/bin/python3 -I /usr/local/lib/veyro-mail-api-updater/update.py bootstrap --commit 9cec6c77e958ede2ded02b9cd585862211e590c9
/usr/bin/python3 -I /usr/local/lib/veyro-mail-api-updater/update.py check
systemctl daemon-reload
systemctl enable --now veyro-mail-api-update.timer
systemctl list-timers veyro-mail-api-update.timer
```

Bootstrap kontrollerer den installerede kildekode, Git-objekterne på `main`, det kørende image, filerne under `/app`, Compose-konfigurationens identitet og hash, containerens bruger og mounts samt API-, broker- og mailtransportstatus. Der er to særskilt registrerede produktionsafvigelser.

- Den lokale `/etc/veyro-webmail-api/compose.yaml` har sin egen SHA-256. Den opløste Compose-konfiguration for `api` skal samtidig svare til den kørende container.
- `snooze.py` på gæstens disk har SHA-256 `2c9fb7db90944c1bd2f64d1ffbdeb7585d252fb6c46df044b096e30a441bcb78`. Den kørende `/app/snooze.py` har SHA-256 `d1c64bfc3a2105fa7a047ee35786aa720727106949455bbf662c2c4abf96dcad`. Bygningen arver denne fil fra det oprindelige image. Ændringer af filen kræver særskilt afstemning.

Den angivne revision indeholder webpush. På en gæst med en ældre baseline kræver overgangen en gennemgået installation af de nye Python-pakker og moduler, backup af det eksisterende image og updaterens tilstand samt kontrol af API og mailtransport. De efterfølgende kildeopdateringer bruger den samme timer.

En vellykket bootstrap fastholder det oprindelige Docker-image som `veyro-api-updater:base` og gemmer tilstanden under `/var/lib/veyro-mail-api-updater/` med adgang for root. Driftsfiler, updater og systemd-enheder installeres gennem den særskilte administrationsadgang ved senere ændringer. Gæsten henter aldrig en ny udgave af updater-programmet automatisk.

## Hvilke revisioner kan køre?

Updateren læser den fastlåste arbejdsgangs seneste kørsler og vælger en afsluttet, vellykket `push` på `main` for samme repository. Den kontrollerer Git-historikken i begge retninger. Kandidaten skal være efter den senest accepterede revision og fortsat findes på den aktuelle `main`. Derved kan ændringer uden for webmail efter den testede revision ligge på `main` uden at ændre den valgte API-version.

For hver tilladt kildefil hentes byteindholdet fra commit-SHA'en. Updateren beregner Git-blob-ID'et igen og sammenholder det med revisionens træ. Den accepterer ændringer af eksisterende, eksplicit tilladte Python-moduler. Ændringer i driftsfiler, afhængigheder, privilegeret broker, ukendte filer og database-DDL kræver operatørgennemgang. Testfiler og Markdown medfører ingen runtime-ændring. Planlæg også særskilt udrulning af ændringer, der omskriver eksisterende data eller ændrer deres format inkompatibelt. Kun de almindelige DDL-udtryk i strengkonstanter kontrolleres maskinelt.

Ved en kildeændring opbygger gæsten et nyt image fra sit kendte basisimage med en lokalt genereret Dockerfile og de tilladte Python-moduler. Byggekonteksten indeholder kun disse moduler og den lokale Dockerfile. En isoleret container kompilerer Python-koden og importerer Flask-applikationen med en fiktiv konfiguration. Ved overgangen genopretter updateren kun `api` i det eksisterende Compose-projekt. Den kontrollerer image-ID, filhash, containerens sundhedsstatus, offentlig og lokal HTTP-status samt at broker, Postfix og Dovecot stadig har samme container og starttid.

Det byggede image indeholder den fulde Git-SHA i `VEYRO_MAIL_RELEASE`. Efter den første understøttede API-udgivelse kan den kørende revision aflæses uden login med en GET-forespørgsel. En vellykket webmail-ændring uden API-ændringer kan flytte updaterens checkpoint frem, mens headeren fortsat viser den seneste revision, der faktisk byggede et API-image.

```sh
curl -sS -A 'veyro-mail-updater/1' -D - -o /dev/null https://mail.veyro.dk/api/session
```

Forvent HTTP 401 og `X-Veyro-Mail-Revision` med en 40-tegns Git-SHA, når det mærkede image er i drift. I journalen kan operatøren se, om en kontrolleret revision havde ændrede backendfiler.

## Drift og tilbagerulning

```sh
systemctl list-timers veyro-mail-api-update.timer
journalctl -u veyro-mail-api-update.service -n 50 --no-pager
/usr/bin/python3 -I /usr/local/lib/veyro-mail-api-updater/update.py check
systemctl start veyro-mail-api-update.service
```

`check` læser releaseplanen og kontrollerer den kørende baseline. Selve `update` henter og validerer kildeindholdet og udfører byggetesten før overgangen. Et vellykket check kan derfor stadig efterfølges af en afvist bygning eller en særskilt skemakontrol. Jobs og manuelle kommandoer tager samme lås.

Inden ændringer af filer eller image-tag gemmer updateren en holdbar journal og de oprindelige filer. Ved et fejlet sundhedstjek gendannes det forrige image og de oprindelige filer, og det fejlede runtime-indhold sættes i bero. Hvis gæsten eller processen blev afbrudt, færdiggør næste `update` gendannelsen før opslag hos GitHub. Samtidige manuelle filændringer registreres og kræver operatørgennemgang.

For at rulle den seneste gennemførte API-udgivelse tilbage manuelt køres følgende på gæsten.

```sh
/usr/bin/python3 -I /usr/local/lib/veyro-mail-api-updater/update.py rollback
```

En nyere testet rettelse kan efterfølgende udrulles af timeren. En revision med samme backendindhold som den tilbageholdte release forbliver i bero. `blocked.json` dokumenterer den tilbageholdte revision og indholdets signatur. `pending.json` markerer en uafsluttet overgang, `previous.json` den seneste mulighed for tilbagerulning og `state.json` det accepterede checkpoint. Bevar journalen og det fastholdte basisimage ved fejlsøgning. Ved planlagt manuelt vedligehold kan operatøren standse timeren med `systemctl stop veyro-mail-api-update.timer` og afvente en eventuel aktiv oneshot-service.

## Lokal test

```sh
python3 -m unittest discover -s webmail/origin/updater -p 'test_*.py'
```

Testene benytter midlertidige kildefiler og simulerede GitHub- og Docker-svar, herunder en afbrydelse midt i overgangen og en ændring udført af en anden operatør. De kan køre uden netværk eller adgang til mailgæsten.
