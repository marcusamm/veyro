# Veyro Mail til Android

Android-betaen åbner `https://mail.veyro.dk/` som en Trusted Web Activity. Android-browseren håndterer webmailens session, kontoskift, Google-login og filvælger. Browseren kan vise sin adresselinje ved login på andre domæner, og hvis den ikke kan bekræfte Veyro-domænet. Betaversionen kræver Android 7.0 eller nyere og en browser installeret på enheden.

Vælg notifikationer i webmailen for at få Androids tilladelsesdialog på Android 13 og nyere. Langtryk på appikonet og vælg **Notifikationer** for at ændre valget. På Android 7.0 ligger det samme valg under Androids appoplysninger. Et verificeret domæne og en browser med TWA-notifikationsunderstøttelse giver notifikationer på Veyro Mails Android-kanal. I browserens reservevisning bruger notifikationer browserens egne tilladelser.

Når du vedhæfter dokumenter eller billeder, giver systemvælgeren webmailen adgang til de valgte filer.

## Byg en opdatering

Brug JDK 17, Android SDK Platform 36 og Build Tools 36.0.0. Angiv `JAVA_HOME` og `ANDROID_HOME`. Opdatér `versionName` og øg `versionCode` i `build.gradle` for hver ny APK.

Kør `./build-release.sh` fra denne mappe. Scriptet bygger en release, underskriver med den eksisterende Android-nøgle og kontrollerer signatur, certifikat og justering før APK'en lægges i `webmail/assets/veyro-mail-android-beta.apk`. `VEYRO_ANDROID_SIGNING_DIR` kan sættes til en beskyttet mappe med `beta-signing.p12` og `beta-signing.password`. På udgivelses-Mac'en bruges mappen `~/Library/Application Support/Veyro Release/Android/`.

Webmailen udstiller APK'en på `/download/android` og domænetilknytningen på `/.well-known/assetlinks.json`. En installeret beta kan opdateres med en ny APK med samme pakkenavn, samme signeringsnøgle og højere versionskode. Webmailens brugerflade opdateres sammen med hjemmesiden.
