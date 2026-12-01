(() => {
  'use strict';
  const gsap = window.gsap;
  const motion = gsap?.matchMedia();
  const fineMotion = '(prefers-reduced-motion: no-preference)';

  function positionOutline(outline, target) {
    outline.hidden = false;
    outline.style.width = target.offsetWidth + 'px';
    outline.style.height = target.offsetHeight + 'px';
    outline.style.transform = 'translate(' + target.offsetLeft + 'px, ' + target.offsetTop + 'px)';
  }

  // Price strings already carry the canonical currency, units and punctuation for this locale.
  function rollPrice(display, label) {
    const signature = label.replace(/\d/g, '#');
    if (signature !== display.dataset.layout) {
      display.dataset.layout = signature;
      display.replaceChildren();
      for (const char of label) {
        if (!/\d/.test(char)) {
          display.append(char);
          continue;
        }
        const digit = document.createElement('span');
        const roll = document.createElement('span');
        digit.className = 'beta-digit';
        roll.className = 'beta-digit__roll';
        for (let i = 0; i <= 9; i++) {
          const glyph = document.createElement('span');
          glyph.textContent = i;
          roll.append(glyph);
        }
        digit.append(roll);
        display.append(digit);
      }
    }
    const digits = label.match(/\d/g) || [];
    display.querySelectorAll('.beta-digit__roll').forEach((roll, index) => {
      roll.style.transform = 'translateY(-' + digits[index] + 'em)';
    });
  }

  function buildTierButtons(select) {
    if (!select) return;
    const choices = document.createElement('div');
    choices.className = 'beta-tiers__choices';
    choices.setAttribute('role', 'group');
    const label = select.labels[0];
    label.id = select.id + '-label';
    choices.setAttribute('aria-labelledby', label.id);
    const indicator = document.createElement('i');
    indicator.className = 'beta-tiers__indicator';
    indicator.setAttribute('aria-hidden', 'true');
    const buttons = Array.from(select.options, option => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', option.textContent);
      const capacity = document.createElement('span');
      capacity.textContent = option.textContent.split('—')[0].trim();
      const price = document.createElement('b');
      price.textContent = option.dataset.price;
      button.append(capacity, price);
      choices.append(button);
      button.addEventListener('click', () => {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      return button;
    });
    choices.append(indicator);
    select.after(choices);
    select.hidden = true;
    const update = () => {
      buttons.forEach((button, index) => button.setAttribute('aria-pressed', String(index === select.selectedIndex)));
      positionOutline(indicator, buttons[select.selectedIndex]);
    };
    select.addEventListener('change', update);
    new ResizeObserver(update).observe(choices);
    update();
  }

  function setupEnquiry() {
    const section = document.querySelector('[data-beta-contact]');
    const form = section?.querySelector('form');
    const service = form?.querySelector('[data-preselect="ydelse"]');
    if (!service) return;
    const tier = form.querySelector('[data-webshop-enquiry-select]');
    const pilot = form.querySelector('[data-pilot-enquiry]');
    const pilotSelect = pilot.querySelector('select');
    const syncPilot = () => {
      const active = service.selectedOptions[0]?.dataset.key === 'testkunde';
      pilot.hidden = !active;
      pilotSelect.disabled = !active;
    };
    service.addEventListener('change', syncPilot);
    syncPilot();

    function apply(key, tierId, pilotKey) {
      const option = Array.from(service.options).find(item => item.dataset.key === key);
      if (!option) return false;
      service.value = option.value;
      service.dispatchEvent(new Event('change', { bubbles: true }));
      if (tierId && Array.from(tier.options).some(item => item.value === tierId)) tier.value = tierId;
      if (pilotKey) pilotSelect.value = pilotKey === 'alt-inkl' ? 'Alt inkl.' : 'Drift';
      return true;
    }

    document.addEventListener('click', event => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest('a[href]');
      if (!link || link.target || link.hasAttribute('download')) return;
      const url = new URL(link.href, location.href);
      if (url.origin !== location.origin) return;
      const isContact = /\/pages\/kontakt\/?$/.test(url.pathname);
      const pilotKey = link.dataset.pilotChoice;
      const key = pilotKey ? 'testkunde' : link.dataset.betaService || (isContact && url.searchParams.get('ydelse'));
      if (!key || !apply(key, url.searchParams.get('webshop_niveau'), pilotKey)) return;
      event.preventDefault();
      if (location.hash !== '#' + section.id) history.pushState(null, '', '#' + section.id);
      form.setAttribute('tabindex', '-1');
      form.focus({ preventScroll: true });
      if (window.veyroLenis) window.veyroLenis.scrollTo(form, { offset: -(document.querySelector('.site-header')?.offsetHeight || 0) - 16 });
      else form.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
    return apply;
  }

  function setupPricing(picker, setEnquiry) {
    const summary = picker.querySelector('[data-plan-summary]');
    const list = summary.querySelector('[data-summary-deliverables]');
    const total = summary.querySelector('[data-summary-total]');
    const display = summary.querySelector('[data-beta-odometer]');
    const outline = picker.querySelector('[data-plan-highlight]');
    const cards = Array.from(picker.querySelectorAll('[data-plan-card]'));
    let active;
    let animateScope;
    const select = picker.querySelector('[data-webshop-tier]');
    buildTierButtons(select);
    function show(card, announce) {
      active = card;
      positionOutline(outline, card);
      picker.classList.add('has-highlight');
      rollPrice(display, card.dataset.planPrice);
      total.classList.add('visually-hidden');
      display.hidden = false;
      list.replaceChildren(card.querySelector('[data-plan-deliverables]').content.cloneNode(true));
      if (announce) {
        animateScope?.();
        const url = new URL(card.dataset.planLink, location.href);
        setEnquiry?.(url.searchParams.get('ydelse'), url.searchParams.get('webshop_niveau'));
      }
    }
    picker.addEventListener('veyro:plan-change', event => show(event.detail.card, event.detail.announce));
    const size = new ResizeObserver(() => active && positionOutline(outline, active));
    cards.forEach(card => {
      size.observe(card);
      card.addEventListener('click', event => {
        if (event.target.closest('a, button, select, label, input, details, [data-webshop-picker]') || window.getSelection()?.toString()) return;
        card.querySelector('[data-plan-radio]').click();
      });
    });
    if (picker.classList.contains('is-ready')) show(picker.querySelector('.is-selected') || cards[0], false);
    motion?.add(fineMotion, () => {
      picker.classList.add('beta-details-motion');
      let tween;
      animateScope = () => {
        tween?.kill();
        tween = gsap.fromTo(list.children, { opacity: .4, y: 3 }, { opacity: 1, y: 0, duration: .27, stagger: .033, ease: 'power2.out', clearProps: 'transform,opacity' });
      };
      return () => {
        animateScope = null;
        tween?.progress(1).kill();
        picker.classList.remove('beta-details-motion');
      };
    });
  }

  function setupProcess(section) {
    const track = section.querySelector('.beta-process-track');
    const nodes = Array.from(section.querySelectorAll('.steps__num'));
    if (nodes.length < 2) { track.hidden = true; return; }
    const sequence = track.parentElement;
    const mobile = matchMedia('(max-width: 749px)');
    let stops = [];
    let progress = 1;
    const paint = () => {
      track.firstElementChild.style.transform = (mobile.matches ? 'scaleY(' : 'scaleX(') + progress + ')';
      nodes.forEach((node, i) => node.closest('li').classList.toggle('is-reached', progress + .001 >= stops[i]));
    };
    const measure = () => {
      const bounds = sequence.getBoundingClientRect();
      const centers = nodes.map(node => {
        const rect = node.getBoundingClientRect();
        return { x: rect.x + rect.width / 2 - bounds.x, y: rect.y + rect.height / 2 - bounds.y };
      });
      const first = centers[0];
      const axis = mobile.matches ? 'y' : 'x';
      const span = Math.max(1, centers[centers.length - 1][axis] - first[axis]);
      track.style.left = first.x + 'px';
      track.style.top = first.y + 'px';
      track.style.width = (mobile.matches ? 1 : span) + 'px';
      track.style.height = (mobile.matches ? span : 1) + 'px';
      stops = centers.map(center => (center[axis] - first[axis]) / span);
      paint();
    };
    new ResizeObserver(measure).observe(sequence);
    measure();
    if (!window.ScrollTrigger || !motion) return;
    motion.add(fineMotion, () => {
      const drawing = { position: 0 };
      section.classList.add('is-drawn');
      gsap.to(drawing, {
        position: 1, ease: 'none',
        scrollTrigger: { trigger: sequence, start: 'top 80%', end: 'bottom 35%', scrub: .3, onRefresh: measure },
        onUpdate() { progress = drawing.position; paint(); },
      });
      progress = 0;
      paint();
      return () => { section.classList.remove('is-drawn'); progress = 1; paint(); };
    });
  }

  function boot() {
    const setEnquiry = setupEnquiry();
    document.querySelectorAll('[data-beta-pricing]').forEach(picker => setupPricing(picker, setEnquiry));
    document.querySelectorAll('[data-beta-process]').forEach(setupProcess);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
