import { AJ_ADDRESS, AJ_CVR, AJ_PHONE, AJ_TEST_DRIVE_SENDER } from './business';

// This code runs within the existing workshop admin script and uses its API and session.
export const testDriveAdminJs = String.raw`
    function renderTestDrives(el) {
        el.innerHTML = head('Køresedler') + '<div data-drives><p>Henter køresedler …</p></div>';
        const view = $('[data-drives]', el);
        const base = 'koeresedler/cases';
        const names = { pending: 'Afventer kunden', submitted: 'Udfyldt', revoked: 'Annulleret', expired: 'Udløbet', closed: 'Afsluttet' };
        const localMinute = new Intl.DateTimeFormat('sv-SE', { timeZone:'Europe/Copenhagen', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
        const wallTime = t => localMinute.format(t).replace(' ', 'T');
        const stamp = t => tzDate(t) + ' kl. ' + tzTime(t);
        const span = r => stamp(r.startAt) + ' – ' + (isoDay(r.endAt) === isoDay(r.startAt) ? tzTime(r.endAt) : stamp(r.endAt));
        function run(action) {
            if (view.isConnected && !view.hasAttribute('aria-busy')) return busy(view, action);
        }
        function button(label, action, secondary = true) {
            return '<button type="button" class="adm-button' + (secondary ? ' adm-secondary' : '') + '" data-drive-action="' + action + '">' + label + '</button>';
        }
        function on(action, fn) {
            const control = $('[data-drive-action="' + action + '"]', view);
            if (control) control.onclick = () => run(fn);
        }
        function timeField(name, label, value) {
            return '<div><label>' + label + '<input required type="datetime-local" name="' + name + '" value="' + value + '"></label>' +
                '<label hidden data-fold="' + name + '">Tid ved urændring<select name="' + name + 'Fold"><option value="0">Første gang · sommertid</option><option value="1">Anden gang · vintertid</option></select></label></div>';
        }
        function bindTime(form, name) {
            const input = form.elements.namedItem(name), fold = $('[data-fold="' + name + '"]', form);
            const choice = form.elements.namedItem(name + 'Fold');
            function matches() {
                const utc = Date.parse(input.value + ':00Z');
                return Number.isFinite(utc) ? [utc-7200000, utc-3600000].filter(t => wallTime(t) === input.value) : [];
            }
            function update() { fold.hidden = matches().length !== 2; choice.selectedIndex = 0; }
            input.addEventListener('input', update); update();
            return () => {
                const candidates = matches();
                return candidates.length === 2 ? new Date(candidates[choice.selectedIndex]).toISOString() : copenhagenISO(input.value);
            };
        }
        function item(label, value) {
            return '<div><dt>' + esc(label) + '</dt><dd>' + esc(value === null || value === undefined || value === '' ? '–' : value) + '</dd></div>';
        }
        function focusHeading() {
            const heading = $('h3', view);
            if (heading) { heading.tabIndex = -1; heading.focus(); }
        }
        async function list() {
            const result = await api(base);
            if (!view.isConnected) return;
            view.innerHTML = '<div class="adm-actions">' + button('Ny køreseddel','new',false) + '</div>' +
                (result.cases.length ? '<ul class="adm-cars-list">' + result.cases.map(r =>
                    '<li><div><strong>' + esc(r.vehicle) + '</strong><p class="adm-hint">' + esc(span(r)) + ' · ' + esc(r.plate) + ' · ' + esc(names[r.status]) + '</p></div>' +
                    '<button type="button" class="adm-button adm-secondary adm-small" data-drive-id="' + esc(r.id) + '" aria-label="Åbn køreseddel for ' + esc(r.vehicle) + '">Åbn</button></li>'
                ).join('') + '</ul>' : empty('Her vises prøvekørslerne, når du har oprettet den første køreseddel.'));
            on('new', createForm);
            view.querySelectorAll('[data-drive-id]').forEach(control => {
                control.onclick = () => run(async () => detail((await api(base + '/' + encodeURIComponent(control.dataset.driveId))).case));
            });
        }
        function createForm() {
            const start = Math.ceil((Date.now() + 60000) / 900000) * 900000;
            view.innerHTML = '<form class="adm-card adm-form" data-drive-new><h3>Ny køreseddel</h3>' +
                '<div class="adm-form-grid"><label>Bilens mærke og model<input name="vehicle" maxlength="160" required placeholder="Fx Toyota Yaris"></label>' +
                '<label>Prøveskilt<input name="plate" value="KT 83" maxlength="20" required></label></div>' +
                '<details><summary>Flere biloplysninger</summary><div class="adm-form-grid">' +
                '<label>Kilometerstand<input type="number" min="0" max="9999999" step="1" name="km"></label>' +
                '<label>Første registrering<input type="date" name="firstRegistration"></label>' +
                '<label>Produktionsmåned<input type="month" name="productionMonth"></label>' +
                '<label>Modelår<input type="number" min="1886" max="2100" step="1" name="modelYear"></label></div></details>' +
                '<div class="adm-form-grid">' + timeField('startAt','Prøvekørsel fra',wallTime(start)) + timeField('endAt','Prøvekørsel til',wallTime(start+3600000)) + '</div>' +
                '<p class="adm-hint">Dansk tid. Ved kørsel på egen hånd må prøveturen højst vare tre timer.</p>' +
                '<div class="adm-actions"><button type="submit" class="adm-button">Opret engangslink</button>' + button('Til oversigten','list') + '</div></form>';
            on('list', list);
            const form = $('[data-drive-new]', view);
            const startTime = bindTime(form, 'startAt'), endTime = bindTime(form, 'endAt');
            form.onsubmit = event => {
                event.preventDefault();
                const data = Object.fromEntries(new FormData(event.currentTarget));
                run(async () => {
                    const startAt = startTime(), endAt = endTime();
                    const minutes = (Date.parse(endAt) - Date.parse(startAt)) / 60000;
                    if (minutes < 1 || minutes > 180 || Date.parse(endAt) <= Date.now())
                        throw new Error('Vælg en periode på mellem ét minut og tre timer med et sluttidspunkt i fremtiden.');
                    const result = await api(base, 'POST', { vehicle:data.vehicle, plate:data.plate, firstRegistration:data.firstRegistration, productionMonth:data.productionMonth, modelYear:data.modelYear, startAt, endAt, km:data.km === '' ? null : Number(data.km) });
                    detail(result.case, result.token);
                });
            };
            focusHeading();
        }
        function printDetails(r) {
            const drivers = (r.drivers || []).map((d,i) => '<section><h4>Fører ' + (i+1) + '</h4><dl class="adm-drive-data">' +
                item('Navn',d.name) + item('Adresse',d.address + ', ' + d.postalCode + ' ' + d.city) + item('Telefon',d.phone) + item('E-mail',d.email) +
                item('Kørekortnummer',d.licence) + item('Indtastet underskrift',d.signature) + '</dl></section>').join('');
            const forPrint = r.status === 'submitted' || r.status === 'closed';
            return '<article class="adm-card' + (forPrint ? ' adm-drive-print' : '') + '"><header class="adm-drive-paper"><h3>Udfyldningsgrundlag til godkendt køreseddel</h3>' +
                '<p>AJ AUTO · ${AJ_ADDRESS} · CVR ${AJ_CVR}<br>${AJ_PHONE} · Anas@AJAUTO-Slagelse.dk</p>' +
                '<p>Overfør oplysningerne til den godkendte blanket, og udlever den inden prøvekørsel på egen hånd.</p></header>' +
                '<h3>' + esc(r.vehicle) + '</h3><dl class="adm-drive-data">' + item('Status',names[r.status]) + item('Prøveperiode',span(r)) + item('Prøveskilt',r.plate) +
                item('Kilometerstand',r.km == null ? '' : r.km.toLocaleString('da-DK') + ' km') + item('Første registrering',r.firstRegistration) +
                item('Produktionsmåned',r.productionMonth) + item('Modelår',r.modelYear) + (r.submittedAt ? item('Indsendt',stamp(r.submittedAt)) : '') +
                (r.endedAt ? item('Faktisk tilbagekomst',stamp(r.endedAt)) : '') + '</dl>' + drivers +
                '<div class="adm-drive-paper"><p>Før kørslen · dato, klokkeslæt, underskrift og stempel</p><hr><p>Efter kørslen · dato, klokkeslæt, underskrift og stempel</p><hr></div></article>';
        }
        function detail(r, token) {
            if (!view.isConnected) return;
            const path = base + '/' + encodeURIComponent(r.id);
            const pending = r.status === 'pending';
            const canPrint = r.status === 'submitted' || r.status === 'closed';
            const url = token && pending ? new URL('/koereseddel', location.origin).href + '#t=' + encodeURIComponent(token) : '';
            const delivered = r.emailDelivery;
            view.innerHTML = '<div class="adm-actions">' + button('Til oversigten','list') + '</div>' + printDetails(r) +
                (delivered ? '<p class="adm-note" role="status">Mailen til <strong>' + esc(delivered.recipient) + '</strong> blev accepteret til afsendelse ' + esc(stamp(delivered.acceptedAt)) + '.</p>' : '') +
                (url && !delivered ? '<form data-drive-send class="adm-form adm-card"><h3>Send køreseddel</h3><label>Kundens e-mailadresse<input name="recipient" type="email" autocomplete="off" autocapitalize="none" maxlength="254" required></label>' +
                    '<p class="adm-hint">Kunden får sit personlige engangslink fra ${AJ_TEST_DRIVE_SENDER}.</p><div><button class="adm-button" type="submit">Send til kunden</button></div></form>' : '') +
                (url ? '<div class="adm-form adm-card"><label>Personligt engangslink<input data-drive-url readonly value="' + esc(url) + '"></label><div>' + button('Kopiér link','copy') + '</div></div>' : '') +
                (pending && !url ? '<p class="adm-hint">Skal kunden have et nyt link, kan du udstede et her. Det lukker det tidligere link.</p>' : '') +
                '<div class="adm-actions">' + (canPrint ? button('Udskriv udfyldningsgrundlag','print') : '') +
                (pending ? button('Opdatér status','refresh') + button('Udsted nyt link','renew') + button('Annuller køreseddel','revoke') : '') + '</div>' +
                (r.status === 'submitted' ? '<form class="adm-card adm-form" data-drive-close><h3>Registrér tilbagekomst</h3>' + timeField('returned','Faktisk slut i dansk tid',wallTime(Date.now())) + '<div><button class="adm-button" type="submit">Afslut prøvekørsel</button></div></form>' : '');
            on('list', list);
            on('refresh', async () => detail((await api(path)).case, token));
            on('print', () => window.print());
            on('copy', async () => {
                try { await navigator.clipboard.writeText(url); message('Linket er kopieret.'); }
                catch { $('[data-drive-url]', view).select(); message('Linket er markeret. Kopiér det med tastaturet.'); }
            });
            on('renew', async () => {
                if (!confirm('Udsted et nyt link? Kundens tidligere link bliver lukket.')) return;
                const response = await api(path + '/reissue', 'POST', {});
                detail(response.case, response.token);
            });
            on('revoke', async () => {
                if (!confirm('Annullér prøvekørslen og luk kundens link?')) return;
                detail((await api(path + '/revoke', 'POST', {})).case);
            });
            const send = $('[data-drive-send]', view);
            if (send) send.onsubmit = event => {
                event.preventDefault();
                const recipient = new FormData(send).get('recipient').trim();
                run(async () => {
                    const emailDelivery = await api(path + '/send-email', 'POST', { recipient, token });
                    detail({ ...r, emailDelivery }, token);
                });
            };
            const close = $('[data-drive-close]', view);
            const returnedAt = close && bindTime(close, 'returned');
            if (close) close.onsubmit = event => {
                event.preventDefault();
                run(async () => {
                    const endedAt = returnedAt();
                    detail((await api(path + '/close', 'POST', { endedAt })).case);
                });
            };
            const heading = $('.adm-card > h3', view);
            if (heading) { heading.tabIndex = -1; heading.focus(); }
        }
        run(list);
    }
`;

export const testDriveAdminCss = `
[data-drives] .adm-card,[data-drives] > .adm-actions{margin-bottom:18px}
[data-drives] summary{cursor:pointer}
[data-drives] details[open] > .adm-form-grid{margin-top:12px}
.adm-drive-data{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:12px 20px;margin:12px 0 20px}
.adm-drive-data dt{font-weight:650;font-size:.92em}.adm-drive-data dd{margin:4px 0 0;overflow-wrap:anywhere}
.adm-drive-paper{display:none}
@media print{
 .page-admin:has(.adm-drive-print) :is(.site-header,.site-footer,.skip,.adm-top,.adm-toolbar,.adm-nav,.adm-nav-toggle,#adm-message,#adm-login){display:none!important}
 .page-admin:has(.adm-drive-print) #adm-content > :not([data-drives]), [data-drives]:has(.adm-drive-print) > :not(.adm-drive-print){display:none!important}
 .page-admin:has(.adm-drive-print) :is(.adm-layout,.adm-content,.aj-admin){display:block;max-width:none;padding:0;margin:0}
 .adm-drive-print.adm-card{border:0;padding:0;color:black}.adm-drive-print .adm-drive-paper{display:block}.adm-drive-print section,.adm-drive-print hr{break-inside:avoid}.adm-drive-print hr{margin:32px 0}
}
`;
