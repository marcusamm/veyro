/* Playable samples use local page state. Each card also links to the full Danish demo. */
(() => {
  function prepareWebsite(root) {
    const card = root.querySelector('.proof-web');
    const desktop = card.querySelector('.proof-device__desktop');
    const mobile = card.querySelector('.proof-device__mobile');
    for (const input of card.querySelectorAll('[data-proof-view]')) {
      const update = () => {
        card.dataset.viewport = input.value;
        desktop.setAttribute('aria-hidden', String(input.value !== 'desktop'));
        mobile.setAttribute('aria-hidden', String(input.value !== 'mobile'));
      };
      input.addEventListener('change', update);
      if (input.checked) update();
    }
  }

  function prepareBooking(root) {
    const card = root.querySelector('.proof-booking');
    const treatment = card.querySelector('[data-proof-treatment]');
    const times = card.querySelector('[data-proof-times]');
    const confirm = card.querySelector('[data-proof-confirm]');
    const confirmLabel = card.querySelector('[data-proof-confirm-label]');
    const resetLabel = card.querySelector('[data-proof-reset-label]');
    const result = card.querySelector('[data-proof-result]');
    const selectedTime = () => times.querySelector('input:checked');
    let booked = '';

    function update() {
      times.disabled = !treatment.value || Boolean(booked);
      treatment.disabled = Boolean(booked);
      confirm.disabled = !booked && (!treatment.value || !selectedTime());
      confirmLabel.hidden = Boolean(booked);
      resetLabel.hidden = !booked;
      result.textContent = booked ? result.dataset.label : '';
    }

    treatment.addEventListener('change', () => {
      const previous = selectedTime();
      if (previous) previous.checked = false;
      update();
    });
    times.addEventListener('change', update);
    confirm.addEventListener('click', () => {
      const time = selectedTime();
      if (!time || !treatment.value) return;
      const available = Boolean(booked);
      const slot = time.value;
      booked = available ? '' : slot;
      if (available) {
        time.checked = false;
        treatment.value = '';
      }
      update();
      document.dispatchEvent(new CustomEvent('veyro:demo-slot', { detail: { time: slot, available } }));
      if (available) treatment.focus();
    });
    update();
  }

  function prepareShop(root) {
    const card = root.querySelector('.proof-shop');
    const name = card.querySelector('[data-proof-glaze-name]');
    const quantity = card.querySelector('[data-proof-quantity]');
    const less = card.querySelector('[data-proof-less]');
    const more = card.querySelector('[data-proof-more]');
    const totals = Array.from(card.querySelectorAll('[data-proof-total]'));
    let count = 1;

    function updateQuantity(change) {
      count = Math.max(1, Math.min(totals.length, count + change));
      quantity.textContent = String(count);
      less.disabled = count === 1;
      more.disabled = count === totals.length;
      for (const total of totals) total.hidden = Number(total.dataset.proofTotal) !== count;
    }

    for (const input of card.querySelectorAll('[data-proof-glaze]')) {
      const update = () => {
        card.dataset.glaze = input.value;
        name.textContent = input.getAttribute('aria-label');
      };
      input.addEventListener('change', update);
      if (input.checked) update();
    }
    less.addEventListener('click', () => updateQuantity(-1));
    more.addEventListener('click', () => updateQuantity(1));
    updateQuantity(0);
  }

  for (const root of document.querySelectorAll('[data-studio-proof]')) {
    prepareWebsite(root);
    prepareBooking(root);
    prepareShop(root);
    for (const control of root.querySelectorAll('[data-proof-control]')) control.hidden = false;
  }
})();
