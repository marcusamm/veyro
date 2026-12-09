import type { NativeWidget } from '../lib/agreement-native-evidence';
import { html } from 'hono/html';
import { csrfField, type H } from './layout';

export const signingCanvasJs = `(() => {
  const form = document.querySelector('[data-signature-form]');
  if (!form) return;
  const canvas = form.querySelector('canvas'), ctx = canvas.getContext('2d');
  if (!ctx) return;
  const pen = form.querySelector('[value="drawn"]'), file = form.querySelector('input[type="file"]');
  const sketch = form.querySelector('[data-sketch]'), image = form.querySelector('[data-image]');
  const drawn = form.querySelector('[name="drawing"]'), hint = form.querySelector('[data-ink-status]');
  let pointer = null, ink = false;
  function reset() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ink = false; drawn.value = ''; hint.textContent = '';
  }
  function select() {
    sketch.hidden = !pen.checked; image.hidden = pen.checked;
    file.required = !pen.checked; file.disabled = pen.checked;
  }
  function point(e) {
    const rect = canvas.getBoundingClientRect();
    return [(e.clientX-rect.left)*canvas.width/rect.width, (e.clientY-rect.top)*canvas.height/rect.height];
  }
  canvas.addEventListener('pointerdown', e => {
    if (pointer !== null || e.button !== 0) return;
    pointer=e.pointerId; canvas.setPointerCapture(pointer);
    ctx.strokeStyle='#171717'; ctx.fillStyle='#171717'; ctx.lineWidth=4; ctx.lineCap='round'; ctx.lineJoin='round';
    const [x,y]=point(e);
    ctx.beginPath(); ctx.arc(x,y,2,0,Math.PI*2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x,y); ink=true;
  });
  canvas.addEventListener('pointermove', e => {
    if(e.pointerId!==pointer) return;
    ctx.lineTo(...point(e)); ctx.stroke();
  });
  canvas.addEventListener('lostpointercapture', () => {pointer=null;});
  form.querySelector('[data-clear]').addEventListener('click', reset);
  form.querySelectorAll('[name="method"]').forEach(r=>r.addEventListener('change',select));
  form.addEventListener('submit', e => {
    if(!pen.checked) return;
    if(!ink) { e.preventDefault(); hint.textContent='Tegn din underskrift i feltet, eller vælg et billede.'; return; }
    drawn.value=canvas.toDataURL('image/png').split(',')[1];
  });
  form.querySelector('[data-pen-choice]').hidden=false; select();
})();`;

export function pdfViewer(url: string, label: string): H {
  return html`<section class="stack" aria-label="${label}">
    <a class="btn btn-secondary" href="${url}" target="_blank" rel="noopener noreferrer">${label} i nyt vindue</a>
    <iframe
      src="${url}"
      title="${label}"
      style="width:100%;height:min(65vh,52rem);border:1px solid currentColor;border-radius:.5rem"
    ></iframe>
  </section>`;
}
export function signatureInput(args: {
  base: string;
  csrf: string;
  hash: string;
  title: string;
  version: number;
  recipient: string;
  evidence: string[];
  name?: string;
}): H {
  return html`<div class="stack-lg">
    <header>
      <h1>${args.title}</h1>
      <p>Version ${args.version} · ${args.recipient}</p>
    </header>
    ${args.evidence.map((e) => html`<p>${e}</p>`)} ${pdfViewer(args.base + '/pdf', 'Åbn hele aftalen')}
    <form method="post" action="${args.base}/vis" enctype="multipart/form-data" class="card stack" data-signature-form>
      ${csrfField(args.csrf)}<input type="hidden" name="version_hash" value="${args.hash}" />
      <label class="field"
        >Dit fulde navn<input name="name" autocomplete="name" required maxlength="120" value="${args.name || ''}"
      /></label>
      <fieldset class="stack">
        <legend>Din underskrift</legend>
        <label><input type="radio" name="method" value="uploaded" checked /> Upload et billede</label>
        <label data-pen-choice hidden><input type="radio" name="method" value="drawn" /> Tegn med finger eller mus</label>
        <div data-image>
          <label class="field"
            >Billede af underskrift (PNG eller JPG)<input type="file" name="signature" accept="image/png,image/jpeg" required
          /></label>
        </div>
        <div data-sketch hidden>
          <canvas
            width="840"
            height="280"
            aria-label="Tegnefelt til underskrift"
            style="display:block;width:100%;max-width:42rem;aspect-ratio:3/1;background:white;border:1px solid #777;touch-action:none"
          ></canvas>
          <button type="button" class="btn btn-secondary" data-clear>Ryd tegningen</button><span data-ink-status role="status"></span>
        </div>
      </fieldset>
      <input type="hidden" name="drawing" />
      <button class="btn btn-primary" type="submit">Vis underskrift i dokumentet</button>
    </form>
    <script src="/static/agreement-signing.js" defer></script>
  </div>`;
}
export function confirmSignature(args: {
  base: string;
  csrf: string;
  preview: string;
  name: string;
  title: string;
  version: number;
  email: string;
  otpSent?: boolean;
  devCode?: string | null;
  error?: string;
}): H {
  const base = args.base + '/vis/' + args.preview;
  return html`<div class="stack-lg">
    <h1>Gennemse og underskriv</h1>
    <p>${args.title} · Version ${args.version} · ${args.name}</p>
    ${pdfViewer(base + '/pdf', 'Åbn aftalen med din underskrift')}
    <a href="${args.base}">Udskift billedet eller ret dit navn</a>
    <form method="post" action="${base}/kode" class="card stack">
      ${csrfField(args.csrf)}
      <p>Vi sender en engangskode til ${args.email}.</p>
      <button class="btn btn-secondary">Send engangskode</button> ${args.otpSent ? html`<p role="status">Engangskoden er sendt.</p>` : ''}
      ${args.devCode ? html`<p>Testkode: ${args.devCode}</p>` : ''}
    </form>
    <form method="post" action="${base}/bekraeft" class="card stack">
      ${csrfField(args.csrf)} ${args.error ? html`<p role="alert">${args.error}</p>` : ''}
      <label class="field"
        >Engangskode fra mail<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required
      /></label>
      <label
        ><input type="checkbox" name="read" value="1" required /> Jeg har læst hele denne dokumentversion og ønsker at underskrive
        den.</label
      >
      <label><input type="checkbox" name="authorized" value="1" required /> Jeg har ret til at underskrive på partens vegne.</label>
      <button class="btn btn-primary">Underskriv dokument</button>
    </form>
  </div>`;
}

export function nativeSignatureControls(widget: NativeWidget | null | undefined): H {
  if (!widget) return html``;
  if (!widget.selection) return html`<p><a class="btn btn-secondary" href="${widget.base}">Vælg eller tegn din underskrift</a></p>`;
  return html`<div class="stack">
    ${pdfViewer(widget.base + '/vis/' + widget.selection.id + '/pdf', 'Se dokumentet med din underskrift')}
    <p>${widget.selection.name} · <a href="${widget.base}">Udskift underskriftsbilledet</a></p>
    <input type="hidden" name="signature_preview" value="${widget.selection.id}" />
  </div>`;
}
