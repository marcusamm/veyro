import { js as workshopClient } from '../src/aj/client';
import { formValidation } from '../src/aj/form-validation';
import { AJ_PHONE, AJ_TELEPHONE } from '../src/aj/business';

export function bookingContent(): string {
  return `<main id="main" class="demo-booking">
    <div class="wrap">
      <a class="booking-home" href="/"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5m7 7-7-7 7-7"/></svg>Til forsiden</a>
      <h1>Book tid på værkstedet</h1>
      <p class="booking-preview"><strong>Demo</strong> Prøv at vælge en tid. Vi reserverer den ikke og sender ingen e-mail.</p>
      <div class="booking-panel">
        <ol class="booking-steps" aria-label="Bookingtrin" hidden>
          <li aria-current="step"><span>1</span>Ydelse</li>
          <li><span>2</span>Tid</li>
          <li><span>3</span>Oplysninger</li>
          <li><span>4</span>Oversigt</li>
        </ol>
        <div id="booking-root" aria-live="polite">
          <p class="loading">Henter ydelser…</p>
        </div>
        <noscript>Slå JavaScript til for at prøve bookingforløbet.</noscript>
      </div>
      <p class="booking-help">Vil du aftale en tid med AJ Auto? <a href="${AJ_TELEPHONE}">Ring på ${AJ_PHONE}</a></p>
    </div>
  </main>`;
}

// Never let an unhandled form fall back to the browser's default GET submission.
const bookingClient = workshopClient.replace('<form id="details-form">', '<form id="details-form" method="dialog" autocomplete="off">');

// Reuse the workshop's actual service, date, slot, form and review steps. Give the
// client a read-only transport scoped to this closure, never a global fetch hook.
// Ignore real management tokens, even if a visitor opens an old bookmarked URL.
export const bookingScript = formValidation + String.raw`
(() => {
  const root = document.getElementById('booking-root');
  if (!root) return;
  const location = { search: '', hash: '' };
  const fetch = (path, options) => {
    if (options?.method !== 'GET' || (path !== '/api/config' &&
      !/^\/api\/slots\?serviceId=\d+&date=\d{4}-\d{2}-\d{2}&staffId=\d*$/.test(path))) {
      throw new Error('Demoen kan kun hente ydelser og ledige tider.');
    }
    return window.fetch('/demo' + path, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
  };

  let plate = '';
  try {
    plate = (sessionStorage.getItem('aj-demo-plate') || '').trim().toUpperCase().slice(0, 15);
    sessionStorage.removeItem('aj-demo-plate');
  } catch { /* Booking works when browser storage is disabled. */ }

  // Refresh only when the workshop client renders another step.
  new MutationObserver(() => {
    const form = root.querySelector('#details-form');
    if (form) {
      form.querySelector('p.fineprint').textContent =
        'Brug opdigtede oplysninger i demoen. De bliver i denne fane.';
      form.querySelectorAll('input,textarea').forEach(field => field.autocomplete = 'off');
      form.elements.namedItem('phone').pattern = '[+]?[0-9 ]{6,30}';
      if (plate) {
        form.elements.namedItem('registration').value = plate;
        plate = '';
      }
    }
    const finish = root.querySelector('#confirm-booking');
    if (finish) {
      root.querySelector('h2').textContent = 'Din prøvebooking';
      root.querySelector('.booking-context').textContent = 'Tjek dit valg og dine oplysninger.';
      const terms = root.querySelector('a[href="/bookingvilkaar"]');
      if (terms) terms.closest('p').textContent = 'Demoen opretter ingen aftale hos AJ Auto.';
      finish.textContent = 'Afslut demo';
    }
    const contact = root.querySelector('.booking-by-agreement p');
    if (contact) contact.innerHTML = 'Aftal andre opgaver direkte med mekanikeren. ' +
      '<a href="${AJ_TELEPHONE}">Ring på ${AJ_PHONE}</a> eller <a href="/#kontakt">se åbningstider</a>.';
    const closed = root.querySelector('.empty-state');
    if (closed) {
      closed.querySelector('p:last-of-type').textContent = 'Onlinebooking er lukket lige nu. Du kan aftale en tid på telefon.';
      closed.querySelector('a').textContent = 'Ring på ${AJ_PHONE}';
    }
  }).observe(root, { childList: true });

  // Prevent native form navigation and intercept the final action before the
  // live client's handler. Personal details never enter a request or receipt.
  root.addEventListener('submit', event => event.preventDefault(), true);
  root.addEventListener('click', event => {
    if (!event.target.closest('#confirm-booking')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    document.querySelector('.booking-steps').hidden = true;
    root.innerHTML = '<div class="booking-done"><h2 tabindex="-1">Demoen er gennemført</h2>' +
      '<p>Der er ikke reserveret en tid. Vi har hverken gemt dine oplysninger eller sendt en besked.</p>' +
      '<div class="booking-controls"><a class="btn primary" href="/">Til forsiden</a>' +
      '<a class="back-button" href="/booking">Prøv igen</a></div></div>';
    root.querySelector('h2').focus();
  }, true);

  ${bookingClient}
})();
`;
