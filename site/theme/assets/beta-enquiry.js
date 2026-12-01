(() => {
  'use strict';
  const canMove = () => document.body.matches('.has-motion:not(.effects-paused)') && matchMedia('(prefers-reduced-motion: no-preference)').matches;
  const locale = document.documentElement.lang;
  const numbers = new Intl.NumberFormat(locale);
  const numberParts = numbers.formatToParts(12345.6);
  const group = numberParts.find(part => part.type === 'group')?.value || '';
  const decimal = numberParts.find(part => part.type === 'decimal').value;

  const amountPattern = /\d(?:[\d.,\s]*\d)?/;
  function numericPrice(price) {
    const amount = price.match(amountPattern)?.[0];
    return amount ? Number(amount.replaceAll(group, '').replace(/\s/g, '').replace(decimal, '.')) : NaN;
  }

  // Keep the accessible amount current throughout an optional, short number transition.
  function receiptPrice(total) {
    const drawing = document.createElement('strong');
    drawing.setAttribute('aria-hidden', 'true');
    drawing.className = 'plan-addons__counter';
    drawing.hidden = true;
    total.after(drawing);
    let frame = 0;
    let visibleAmount = NaN;
    function finish() {
      drawing.hidden = true;
      total.classList.remove('visually-hidden');
      frame = 0;
    }
    return (base, extra, animate) => {
      const amount = numericPrice(base) + extra;
      const formatted = extra && Number.isFinite(amount) ? base.replace(amountPattern, numbers.format(amount)) : base;
      total.textContent = formatted;
      cancelAnimationFrame(frame);
      if (!animate || !canMove() || !Number.isFinite(visibleAmount) || !Number.isFinite(amount) || visibleAmount === amount) {
        visibleAmount = amount;
        finish();
        return formatted;
      }
      const from = visibleAmount;
      const start = performance.now();
      drawing.hidden = false;
      total.classList.add('visually-hidden');
      function draw(now) {
        const progress = canMove() ? Math.min((now - start) / 230, 1) : 1;
        visibleAmount = Math.round(from + (amount - from) * (1 - (1 - progress) ** 3));
        drawing.textContent = formatted.replace(amountPattern, numbers.format(visibleAmount));
        if (progress === 1) finish();
        else frame = requestAnimationFrame(draw);
      }
      draw(start);
      return formatted;
    };
  }

  function setupPicker(picker) {
    const options = picker.querySelector('[data-plan-addons]');
    const checkboxes = Array.from(options.querySelectorAll('input[name="tilvalg"]'));
    const summary = picker.querySelector('[data-plan-summary]');
    const link = summary.querySelector('[data-summary-link]');
    const total = summary.querySelector('[data-summary-total]');
    const list = options.querySelector('[data-addon-lines]');
    const status = summary.querySelector('[data-summary-status]');
    const setPrice = receiptPrice(total);

    function update(announce = false) {
      const card = picker.querySelector('[data-plan-card].is-selected');
      if (!card) return;
      const key = summary.dataset.plan;
      checkboxes.forEach(input => {
        input.disabled = input.value === 'team' && key !== 'booking';
        input.closest('label').hidden = input.disabled;
        if (input.disabled) input.checked = false;
      });
      const chosen = checkboxes.filter(input => input.checked && !input.disabled);
      const extra = chosen.reduce((sum, input) => sum + Number(input.dataset.addonAmount), 0);
      const next = setPrice(card.dataset.planPrice, extra, announce);
      list.hidden = !chosen.length;
      list.querySelector('span').textContent = chosen.map(input => input.dataset.addonLabel).join(', ');
      const url = new URL(card.dataset.planLink, location.href);
      chosen.forEach(input => url.searchParams.append('tilvalg', input.value));
      link.setAttribute('href', url.pathname + url.search + url.hash);
      if (announce) status.textContent = card.dataset.planTitle + '. ' + options.dataset.totalLabel + ' ' + next + options.dataset.interval + '. ' + list.querySelector('span').textContent;
    }
    options.addEventListener('change', () => update(true));
    picker.addEventListener('veyro:plan-selected', event => update(event.detail.announce));
    update();
    // A native GET from the no-script chooser can be reopened in a script-enabled browser.
    const params = new URLSearchParams(location.search);
    if (params.get('ydelse')?.startsWith('pakke-')) {
      const card = Array.from(picker.querySelectorAll('[data-plan-card]')).find(el => new URL(el.dataset.planLink, location.href).searchParams.get('ydelse') === params.get('ydelse'));
      if (card) {
        const requested = params.getAll('tilvalg').join(',').split(',');
        checkboxes.forEach(input => input.checked = requested.includes(input.value));
        const tier = card.querySelector('[data-webshop-tier]');
        if (tier && Array.from(tier.options).some(option => option.value === params.get('webshop_niveau'))) {
          tier.value = params.get('webshop_niveau');
          tier.dispatchEvent(new Event('change', { bubbles: true }));
        } else card.querySelector('[data-plan-radio]').click();
        update();
      }
    }
  }

  function setupContact(note) {
    const form = note.form;
    const service = form.querySelector('[data-preselect="ydelse"]');
    const tier = form.querySelector('[data-webshop-enquiry-select]');
    const pilot = form.querySelector('[data-pilot-choice] select');
    const choices = form.querySelector('[data-enquiry-addons]');
    const description = form.querySelector('textarea[name="contact[body]"]');
    let syncing = false;
    function fields() {
      const selected = service.selectedOptions[0];
      const key = selected.dataset.key;
      const isPilot = key === 'testkunde';
      pilot.disabled = !isPilot;
      pilot.closest('[data-pilot-choice]').hidden = !isPilot;
      if (!isPilot) pilot.value = '';
      const allowed = key === 'pakke-booking' ? ['language', 'team', 'seo'] : ['pakke-hjemmeside', 'pakke-webshop'].includes(key) ? ['language', 'seo'] : [];
      const addons = allowed.filter(id => choices.value.split(',').includes(id));
      choices.value = addons.join(',');
      if (isPilot) {
        const chosen = pilot.value ? ' · ' + pilot.selectedOptions[0].textContent : '';
        return selected.textContent + chosen + '\n' + note.dataset.nonbinding;
      }
      if (!allowed.length) return '';
      const lines = [selected.textContent];
      if (key === 'pakke-webshop') lines.push(note.dataset.tier + ' · ' + tier.selectedOptions[0].textContent);
      if (addons.length) lines.push(note.dataset.label + ' · ' + addons.map(id => note.dataset[id]).join(', '));
      return lines.join('\n');
    }
    function syncDescription() {
      const next = fields();
      const previous = note.value;
      const existing = description.value;
      // Remove only an intact, generated prefix. Preserve edited or pasted visitor text verbatim.
      let personal = existing;
      if (previous && existing === previous) personal = '';
      else if (previous && existing.startsWith(previous + '\n\n')) personal = existing.slice(previous.length + 2);
      const text = [next, personal].filter(Boolean).join('\n\n');
      if (text.length <= description.maxLength) {
        description.value = text;
        note.value = next;
      }
      document.dispatchEvent(new Event('veyro:enquiry-change'));
    }
    fields();
    form.addEventListener('change', event => {
      if (!syncing && [service, tier, pilot].includes(event.target)) syncDescription();
    });

    document.addEventListener('click', event => {
      if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const link = event.target.closest('a[href]');
      if (!link || link.target || link.hasAttribute('download')) return;
      const url = new URL(link.href, location.href);
      const key = url.searchParams.get('ydelse');
      if (url.origin !== location.origin || (!link.hasAttribute('data-summary-link') && !(key === 'testkunde' && link.closest('.coming')))) return;
      const option = Array.from(service.options).find(item => item.dataset.key === key);
      if (!option) return;
      event.preventDefault();
      syncing = true;
      service.value = option.value;
      choices.value = url.searchParams.getAll('tilvalg').join(',');
      if (key === 'pakke-webshop') tier.value = url.searchParams.get('webshop_niveau') || '60';
      if (key === 'testkunde') pilot.value = url.searchParams.get('pilot') || '';
      service.dispatchEvent(new Event('change', { bubbles: true }));
      syncing = false;
      syncDescription();
      const hash = '#' + form.closest('.contact').id;
      if (location.hash !== hash) history.pushState(null, '', hash);
      const offset = (document.querySelector('[data-header]')?.offsetHeight || 0) + 16;
      form.tabIndex = -1;
      form.focus({ preventScroll: true });
      if (window.veyroLenis && canMove()) window.veyroLenis.scrollTo(form, { offset: -offset });
      else window.scrollTo({ top: form.getBoundingClientRect().top + scrollY - offset, behavior: canMove() ? 'smooth' : 'instant' });
    });
  }

  function init() {
    document.querySelectorAll('[data-plan-addons]').forEach(form => setupPicker(form.closest('[data-plan-picker]')));
    document.querySelectorAll('[data-enquiry-note]').forEach(setupContact);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
