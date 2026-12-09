import { AJ_ADDRESS, AJ_CVR, AJ_EMAIL, AJ_LEGAL_NAME, AJ_PHONE, AJ_TELEPHONE } from './business';

const emailLink = `<a href="mailto:${AJ_EMAIL}">${AJ_EMAIL}</a>`;

export function privacyPolicy(): string {
  return `<article class="container legal-page">
    <header class="page-heading"><h1>Privatlivspolitik</h1>
      <p class="lead">Her kan du se, hvad der sker med dine oplysninger, når du besøger hjemmesiden, skriver til værkstedet eller booker en tid.</p></header>
    <section><h2>Hvem har ansvaret?</h2>
      <p>${AJ_LEGAL_NAME} (AJ Auto), CVR ${AJ_CVR}, ${AJ_ADDRESS}, er dataansvarlig. Du kan skrive til ${emailLink} eller ringe på <a href="${AJ_TELEPHONE}">${AJ_PHONE}</a>, også hvis du vil bruge dine rettigheder.</p></section>
    <section><h2>Når du skriver eller booker</h2>
      <p><strong>Kontakt.</strong> I kontaktformularen skal vi bruge dit navn, din e-mail og din besked for at kunne svare. Telefonnummer er valgfrit. Vi behandler almindelige henvendelser ud fra vores legitime interesse i at besvare spørgsmål (GDPR artikel 6, stk. 1, litra f). Beder du om et tilbud eller en aftale, bruger vi oplysningerne til at tage de skridt, du beder om, før en aftale indgås (litra b).</p>
      <p><strong>Booking.</strong> For at reservere, bekræfte, flytte eller aflyse en tid skal vi bruge dit navn, din e-mail, dit telefonnummer samt den valgte ydelse, tid og mekaniker. Vi gemmer også aftalens status. Nummerplade og bemærkninger er valgfri. Grundlaget er at administrere din aftale (artikel 6, stk. 1, litra b). Du kan også bestille tid pr. telefon.</p>
      <p>Oplysningerne kommer fra dig og fra værkstedets behandling af din henvendelse eller aftale. Det personlige link i en bookingbekræftelse giver adgang til at se og ændre aftalen. Del kun linket med en person, der må gøre det på dine vegne.</p></section>
    <section><h2>Når du udfylder en køreseddel</h2>
      <p>AJ Auto bruger navn, adresse, kørekortnummer, kontaktoplysninger og indtastet underskrift til at forberede dokumentationen for den aftalte prøvekørsel. Oplysningerne knyttes til bil, prøveskilt og prøvetidspunkt. Kundemailen indeholder et personligt link. Kørekortnummer og underskrift vises kun i værkstedets adgangsbeskyttede panel efter indsendelse.</p>
      <p>Vi gemmer også mailadressaten og tidspunktet, når mailtjenesten accepterer invitationen. Systemet rydder dagligt op i køresedler, når der er gået tre kalendermåneder fra prøvekørslens afslutning eller, hvis bilen ikke er registreret tilbage, fra det planlagte sluttidspunkt. Spørgsmål om din køreseddel kan sendes til <a href="mailto:Anas@AJAUTO-Slagelse.dk">Anas@AJAUTO-Slagelse.dk</a>.</p></section>
    <section><h2>Drift, misbrug og regnskab</h2>
      <p>Ved et besøg modtager vores hostingudbyder tekniske oplysninger, herunder din IP-adresse. For at beskytte formularer og medarbejderlogin mod misbrug begrænser systemet gentagne forsøg med tidsbegrænsede tællere knyttet til en hash af IP-adressen eller loginadressen. Grundlaget er vores legitime interesse i en sikker og tilgængelig hjemmeside (artikel 6, stk. 1, litra f).</p>
      <p>Hvis en opgave fører til en faktura, behandler vi de nødvendige oplysninger for at overholde bogføringsloven (artikel 6, stk. 1, litra c). Ved en konkret reklamation eller tvist kan vi opbevare den relevante korrespondance for at dokumentere forløbet og håndtere retskrav (litra f).</p></section>
    <section><h2>Hvem kan modtage oplysningerne?</h2>
      <p>Værkstedets medarbejdere har adgang efter deres rolle. Veyro driver hjemmesiden og bookingsystemet. Cloudflare leverer hosting, sikkerhed og database. Resend leverer systemets e-mails, fx din bookingbekræftelse. Skriver du direkte til vores e-mailadresse, modtages din besked via Gmail (Google).</p>
      <p>Hvis værkstedet tilslutter en kalenderapp til sin bookingkalender, kan kalenderudbyderen modtage navn, telefon, eventuel nummerplade samt oplysninger om ydelse og tidspunkt.</p>
      <p>Leverandørerne kan behandle oplysninger uden for EU/EØS. Resend oplyser, at den primære behandling sker i USA. Cloudflare og Resend beskriver brugen af EU-Kommissionens standardkontraktbestemmelser ved overførsler. Google beskriver bl.a. EU-USA-databeskyttelsesrammen for dækkede overførsler. Du kan kontakte os om de relevante garantier og få en kopi. <a href="https://www.cloudflare.com/cloudflare-customer-dpa/">Cloudflares vilkår</a> · <a href="https://resend.com/legal/dpa">Resends vilkår</a> · <a href="https://policies.google.com/privacy/frameworks?hl=da">Googles overførselsgrundlag</a>.</p></section>
    <section><h2>Hvor længe gemmes oplysningerne?</h2>
      <p>For henvendelser og bookinger vurderes slettefristen ud fra, om vi fortsat skal svare dig, udføre aftalen eller dokumentere en reklamation eller et retskrav. Sletning i værkstedets indbakke og bookingoversigt håndteres manuelt. Fakturaer og andre regnskabsbilag gemmes i fem år fra udgangen af det regnskabsår, som bilaget vedrører.</p>
      <p>Systemet rydder løbende op i udløbne loginoplysninger og tællere til beskyttelse mod misbrug. Afsendte poster i systemets mailkø ryddes efter 90 dage. Den frist gælder mailkøen. En kopi i en mailindbakke følger formålet med den enkelte besked.</p></section>
    <section><h2>Dine rettigheder</h2>
      <p>Du kan bede om indsigt og en kopi af dine oplysninger, få fejl rettet og i visse tilfælde få oplysninger slettet eller behandlingen begrænset. Når grundlaget er en aftale og behandlingen sker automatisk, kan du bede om de oplysninger, du selv har givet, i et almindeligt maskinlæsbart format (dataportabilitet).</p>
      <p><strong>Du kan gøre indsigelse</strong> af grunde, der vedrører din situation, når behandlingen bygger på vores legitime interesser. Skriv til ${emailLink}. Vi svarer som udgangspunkt inden for en måned. Du kan også <a href="https://www.datatilsynet.dk/borger/klage">klage til Datatilsynet</a>.</p></section>
  </article>`;
}

export function cookiePolicy(): string {
  return `<article class="container legal-page">
    <header class="page-heading"><h1>Cookiepolitik</h1>
      <p class="lead">Du kan se biler, skrive til os og booke en tid uden at acceptere statistik eller markedsføring.</p></header>
    <section><h2>Når du besøger hjemmesiden</h2>
      <p>Siden bruger ingen statistik- eller reklamecookies. Booking og kontaktformularen kræver ingen kundelogin eller kundecookie. Google Maps og Instagram åbnes først, når du følger et link. På deres egne sider gælder deres egne cookieindstillinger.</p></section>
    <section><h2>Medarbejderlogin</h2>
      <p>Ved login på værkstedets administration sætter AJ Auto cookien <code>__Host-aj_session</code> på det domæne, medarbejderen bruger. Den indeholder en tilfældig sessionsnøgle, så serveren kan kontrollere adgang mellem sidevisninger. Den er nødvendig for det valgte login, udløber efter 12 timer og fjernes ved logout.</p></section>
    <section><h2>Tekniske fejlrapporter</h2>
      <p>Cloudflare hjælper med at levere hjemmesiden. Din browser kan gemme en teknisk rapporteringsinstruks fra Cloudflare i op til syv dage efter dit seneste besøg. Den kan sende Cloudflare oplysninger om forbindelsesfejl, fx når siden ikke kan nås. Det bruges til at finde driftsfejl. <a href="https://developers.cloudflare.com/network-error-logging/">Om Cloudflares netværksfejlrapporter</a>.</p></section>
    <section><h2>Dine valg</h2>
      <p>Du kan slette hjemmesidens data i din browsers indstillinger. Sletter eller blokerer du logincookien, skal du tillade den og logge ind igen for at bruge administrationen.</p>
      <p>Spørgsmål om cookies kan sendes til ${emailLink}. <a href="/privatlivspolitik">Læs, hvordan AJ Auto behandler personoplysninger</a>.</p></section>
  </article>`;
}
