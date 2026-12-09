import { carListPath } from './cars';

export function bookingTerms(): string {
  return `
<article class="container legal-page">
  <h1>Booking, bilhandel og klager</h1>
  <section>
    <h2>Hvad reserverer du?</h2>
    <p>Når du vælger en ydelse og bekræfter en tid i <a href="/booking">værkstedets kalender</a>, reserverer du tiden til din bil. Du aftaler særskilt med AJ Auto, hvilket arbejde der skal udføres, og hvad det skal koste, før arbejdet begynder.</p>
    <p>Starttidspunktet fremgår af bekræftelsen. Den viste varighed er et skøn. Spørg værkstedet, hvis du har brug for at vide, hvornår bilen kan hentes.</p>
  </section>
  <section>
    <h2>Flyt eller aflys en tid</h2>
    <p>Du kan flytte eller aflyse en kommende tid via det personlige link, du får ved bookingen. Har du mistet linket, eller kan du ikke finde en ny tid, så <a href="/kontakt">kontakt værkstedet</a>.</p>
  </section>
  <section>
    <h2>Køb, salg og bytte af bil</h2>
    <p>På siden <a href="${carListPath}">Biler til salg</a> kan du se bilerne og kontakte AJ Auto om en fremvisning eller et tilbud. En henvendelse om en annonce forpligter dig ikke til at købe bilen. Pris, eventuel byttebil og levering aftales ved bilhandlen.</p>
    <p>Køber du som privatkunde en bil af AJ Auto, har du to års reklamationsret fra leveringen. En mangel kan vise sig senere, selv om årsagen var til stede ved leveringen. Bilens alder, pris og kilometerstand har betydning for, hvilken stand du med rimelighed kan forvente. <a href="https://forbrug.dk/emner/biler/koeb-af-brugt-bil">Læs om dine rettigheder på forbrug.dk</a>.</p>
  </section>
  <section>
    <h2>Fortrydelse ved fjernsalg</h2>
    <p>Indgår du senere en aftale som forbruger ved fjernsalg eller uden for værkstedets forretningssted, kan du som udgangspunkt fortryde inden for 14 dage. Ved en tjenesteydelse regnes fristen fra aftalens indgåelse og ved et bilkøb fra modtagelsen. Ved en sådan aftale skal du inden købet have oplysninger om den fortrydelsesret, der gælder for dig, og hvordan du bruger den. <a href="https://forbrug.dk/regler/fortrydelsesret">Læs mere om fortrydelsesret</a>.</p>
  </section>
  <section>
    <h2>Hvis du vil klage</h2>
    <p><a href="/kontakt">Kontakt AJ Auto</a>, og fortæl, hvad der er gået galt, og hvordan du ønsker det løst. Oplys gerne dato og fakturanummer, så vi kan finde din sag.</p>
    <p>Kan vi ikke finde en løsning, kan du som privat bilejer klage til <strong>Ankenævn for biler</strong>, Lautrupvang 2, 2750 Ballerup. Nævnet behandler blandt andet sager om køb af bil for mere end 10.000 kr. og reparation eller service, hvor prisen eller skadens omfang overstiger 3.000 kr. Bilen skal være en privatejet person- eller varebil på højst 3.500 kg i registreret totalvægt.</p>
    <p><a href="https://www.bilklage.dk/FAQ">Se klagebetingelserne</a> eller <a href="https://www.bilklage.dk/">indgiv din klage på bilklage.dk</a>.</p>
  </section>
</article>`;
}
