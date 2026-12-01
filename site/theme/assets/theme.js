/*
 * Veyro – tema-JavaScript
 * Ingen afhængigheder. Alt er progressiv forbedring: siden virker uden JS.
 * Moduler: header, lagerdemo, designkoncepter, FAQ, formularer, cookies, varianter.
 */
(() => {
  'use strict';

  const strings = (() => {
    try {
      return JSON.parse(document.getElementById('ThemeStrings')?.textContent || '{}');
    } catch (e) {
      return {};
    }
  })();
  const fmt = (tpl = '', vars = {}) => tpl.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : ''));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ---------- Header og mobilmenu ---------- */
  function initHeader() {
    const header = document.querySelector('[data-header]');
    if (!header) return;

    // „Scrollet“-tilstand uden scroll-lytter: en usynlig markør 8 px nede på siden
    // (ingen tvungen layoutberegning ved start og intet arbejde pr. scroll-hændelse)
    if ('IntersectionObserver' in window) {
      const marker = document.createElement('div');
      marker.setAttribute('aria-hidden', 'true');
      marker.style.cssText = 'position:absolute;top:8px;left:0;width:1px;height:1px;pointer-events:none;';
      document.body.prepend(marker);
      new IntersectionObserver(([e]) => header.classList.toggle('is-scrolled', !e.isIntersecting)).observe(marker);
    }

    const toggle = header.querySelector('[data-nav-toggle]');
    const panel = header.querySelector('[data-mobile-nav]');
    if (!toggle || !panel) return;
    const label = toggle.querySelector('[data-nav-toggle-label]');

    const setOpen = (open, returnFocus = true) => {
      toggle.setAttribute('aria-expanded', String(open));
      panel.hidden = !open;
      document.documentElement.classList.toggle('nav-open', open);
      document.querySelectorAll('main, .site-footer, [data-cookie]').forEach((el) => { el.inert = open; });
      if (label) label.textContent = open ? strings.close : strings.menu;
      if (open) {
        panel.querySelector('a')?.focus();
      } else if (returnFocus) {
        toggle.focus();
      }
    };

    toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !panel.hidden) setOpen(false);
      if (e.key === 'Tab' && !panel.hidden) {
        const items = [...header.querySelectorAll('a[href], button:not([disabled])')].filter(el => el.getClientRects().length);
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    });
    panel.addEventListener('click', (e) => {
      if (e.target.closest('a')) setOpen(false, false);
    });
    window.matchMedia('(min-width: 990px)').addEventListener('change', (e) => {
      if (e.matches && !panel.hidden) setOpen(false, false);
    });
  }

  const motionAllowed = () => document.body.classList.contains('has-motion') && !reducedMotion.matches;

  /* ---------- Drift-demo: „Registrér forbrug“ ----------
   * Ændrer kun tallene på siden (fysisk og disponibel; reserveret er uændret). Intet gemmes eller sendes. */
  function initDemo(root = document) {
    root.querySelectorAll('[data-demo-try]').forEach((bar) => {
      if (bar.dataset.demoReady) return;
      const figure = bar.closest('.demo__figure');
      const row = figure?.querySelector('[data-demo-row]');
      const physicalEl = row?.querySelector('[data-demo-physical]');
      const reservedEl = row?.querySelector('[data-demo-reserved]');
      const availableEl = row?.querySelector('[data-demo-available]');
      const btn = bar.querySelector('[data-demo-play]');
      const status = bar.querySelector('[data-demo-status]');
      const log = figure?.querySelector('[data-demo-log]');
      if (!physicalEl || !reservedEl || !availableEl || !btn || !status) return;
      bar.dataset.demoReady = 'true';

      const qty = parseInt(bar.dataset.qty, 10) || 3;
      const start = { physical: parseInt(physicalEl.textContent, 10), reserved: parseInt(reservedEl.textContent, 10) };
      const playLabel = btn.textContent.trim();
      const resetLabel = btn.dataset.labelReset || playLabel;
      let played = false;
      let timers = [];
      const numbers = [physicalEl, reservedEl, availableEl];
      // Afbrydes en overgang (hurtige klik), sættes tallene straks til deres sidste værdi
      const clearTimers = () => {
        timers.forEach(clearTimeout);
        timers = [];
        numbers.forEach((el) => {
          if (el.dataset.target) el.textContent = el.dataset.target;
          el.classList.remove('is-changing');
        });
      };
      const later = (fn, ms) => (motionAllowed() ? timers.push(setTimeout(fn, ms)) : fn());

      // Kort overgang: tallet toner ud, skiftes og toner ind (ingen rullende tal)
      const setNumber = (el, value) => {
        el.dataset.target = value;
        if (el.textContent === String(value)) return;
        if (!motionAllowed()) {
          el.textContent = value;
          return;
        }
        el.classList.add('is-changing');
        timers.push(
          setTimeout(() => {
            el.textContent = el.dataset.target;
            el.classList.remove('is-changing');
          }, 160)
        );
      };
      const render = (physical) => {
        setNumber(physicalEl, physical);
        setNumber(reservedEl, start.reserved);
        setNumber(availableEl, physical - start.reserved);
      };

      let logItem;
      const showLog = (show) => {
        if (!log) return;
        if (show && !logItem) {
          logItem = document.createElement('li');
          logItem.className = 'demo__log-new';
          const a = document.createElement('span');
          a.textContent = strings.usageRecorded;
          const b = document.createElement('em');
          b.textContent = fmt(strings.glovesUsed, { qty });
          logItem.append(a, b);
          log.prepend(logItem);
          if (log.lastElementChild !== logItem) log.lastElementChild.hidden = true;
        } else if (!show && logItem) {
          logItem.remove();
          logItem = null;
          Array.from(log.children).forEach((li) => (li.hidden = false));
        }
      };

      // Kører en overgang, når demoen forlader skærmen eller fanen skjules, springes den til slutningen
      const settle = () => {
        if (!timers.length) return;
        clearTimers();
        if (played) {
          render(start.physical - qty);
          showLog(true);
          status.textContent = fmt(strings.stockUpdated, { qty });
          status.classList.add('is-shown');
        }
        row.classList.remove('is-highlight');
      };
      document.addEventListener('visibilitychange', () => document.hidden && settle());
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(([e]) => !e.isIntersecting && settle()).observe(figure);
      }

      btn.addEventListener('click', () => {
        clearTimers();
        row.classList.remove('is-highlight');
        status.classList.remove('is-shown');
        if (!played) {
          played = true;
          btn.textContent = resetLabel;
          row.classList.add('is-highlight');
          later(() => render(start.physical - qty), 280);
          later(() => {
            showLog(true);
            status.textContent = fmt(strings.stockUpdated, { qty });
            status.classList.add('is-shown');
          }, 520);
          later(() => row.classList.remove('is-highlight'), 1600);
        } else {
          played = false;
          btn.textContent = playLabel;
          render(start.physical);
          showLog(false);
          status.textContent = strings.exampleReset;
          status.classList.add('is-shown');
        }
      });

      bar.hidden = false;
    });
  }

  /* ---------- FAQ: svar åbner og lukker blødt ----------
   * <details> virker uden JS; her animeres kun højden. Åben/lukket status følger altid elementet. */
  function initFaq(root = document) {
    root.querySelectorAll('details.faq__item').forEach((item) => {
      if (item.dataset.faqReady) return;
      const summary = item.querySelector('summary');
      const answer = item.querySelector('.faq__answer');
      if (!summary || !answer || typeof answer.animate !== 'function') return;
      item.dataset.faqReady = 'true';
      let anim = null;

      const run = (opening) => {
        const style = getComputedStyle(answer);
        const full = { height: `${answer.scrollHeight}px`, paddingBottom: style.paddingBottom, opacity: 1 };
        const from = anim ? { height: style.height, paddingBottom: style.paddingBottom, opacity: style.opacity } : opening ? { height: '0px', paddingBottom: '0px', opacity: 0 } : full;
        const to = opening ? full : { height: '0px', paddingBottom: '0px', opacity: 0 };
        if (anim) anim.cancel();
        answer.style.overflow = 'hidden';
        anim = answer.animate([from, to], { duration: 200, easing: 'cubic-bezier(.2, .7, .2, 1)' });
        anim.onfinish = () => {
          anim = null;
          answer.style.overflow = '';
          if (!opening) item.open = false;
          item.classList.remove('is-closing');
        };
      };

      summary.addEventListener('click', (e) => {
        if (!motionAllowed()) return;
        e.preventDefault();
        if (item.open && !item.classList.contains('is-closing')) {
          item.classList.add('is-closing');
          run(false);
        } else {
          item.classList.remove('is-closing');
          item.open = true;
          run(true);
        }
      });
    });
  }

  /* ---------- Formularvalidering (dansk) ---------- */
  // „Custom Shopify-løsning“ -> „custom-shopify-loesning“ (bruges til ?ydelse=)
  const slugify = (s) =>
    s
      .toLowerCase()
      .replace(/æ/g, 'ae')
      .replace(/ø/g, 'oe')
      .replace(/å/g, 'aa')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

  const ALIASES = {
    'book-en-demo': 'aftal-en-demo',
    'pakke-basis': 'pakke-hjemmeside',
    webshop: 'pakke-webshop',
    hjemmeside: 'pakke-hjemmeside',
    booking: 'pakke-booking',
    'almindelig-hjemmeside-eller-landingsside': 'pakke-hjemmeside',
    'gratis-vurdering-af-min-hjemmeside': 'website-optimering',
    'custom-shopify-loesning': 'shopify-specialudvikling',
    'web-og-webshopdesign': 'aftal-en-demo',
    'vedligeholdelse-af-eksisterende-hjemmeside': 'hosting-og-vedligeholdelse',
    'optimering-fejlfinding-eller-vedligeholdelse': 'fejlfinding-og-teknisk-hjaelp',
    tilkoeb: 'tilkoeb-eller-stoerre-aendring',
  };

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const URL_RE = /^(https?:\/\/)?([a-z0-9æøå-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i;

  function fieldLabel(el) {
    return el.dataset.label || el.closest('[data-label]')?.dataset.label || el.name;
  }

  function validateField(el) {
    if (el.disabled) return '';
    const value = (el.value || '').trim();
    const label = fieldLabel(el);
    if (el.type === 'checkbox') return el.required && !el.checked ? strings.consentMissing : '';
    if (el.required && !value) return el.tagName === 'SELECT' ? fmt(strings.selectMissing, { field: label }) : fmt(strings.valueMissing, { field: label });
    if (!value) return '';
    if (el.type === 'email' && !EMAIL_RE.test(value)) return strings.typeEmail;
    if (el.dataset.type === 'url' && !URL_RE.test(value)) return strings.typeUrl;
    if (el.minLength > 0 && value.length < el.minLength) return fmt(strings.tooShort, { field: label, min: el.minLength });
    if (el.maxLength > 0 && value.length > el.maxLength) return fmt(strings.tooLong, { field: label, max: el.maxLength });
    return '';
  }

  function showError(target, errorEl, message) {
    if (!errorEl) return;
    errorEl.textContent = message;
    errorEl.hidden = !message;
    target.toggleAttribute('aria-invalid', !!message);
    if (message) target.setAttribute('aria-invalid', 'true');
    target.closest('.field')?.classList.toggle('has-error', !!message);
  }

  function errorElFor(el) {
    const id = (el.getAttribute('aria-describedby') || '').split(' ').find((x) => x.endsWith('-error'));
    return id ? document.getElementById(id) : null;
  }

  function initForms(root = document) {
    root.querySelectorAll('form.js-validate').forEach((form) => {
      if (form.dataset.validateReady) return;
      form.dataset.validateReady = 'true';
      const summary = form.querySelector('[data-error-summary]');
      const fields = () => Array.from(form.querySelectorAll('input:not([type="hidden"]):not([type="radio"]), select, textarea'));
      const groups = () => Array.from(form.querySelectorAll('[data-required-group]'));

      const checkGroup = (group) => {
        const checked = group.querySelector('input:checked');
        const msg = checked ? '' : fmt(strings.valueMissing, { field: group.dataset.label });
        showError(group, errorElFor(group), msg);
        return msg;
      };

      form.addEventListener('submit', (e) => {
        const errors = [];
        fields().forEach((el) => {
          const msg = validateField(el);
          showError(el, errorElFor(el), msg);
          if (msg) errors.push({ el, msg });
        });
        groups().forEach((g) => {
          const msg = checkGroup(g);
          if (msg) errors.push({ el: g.querySelector('input'), msg });
        });

        if (errors.length) {
          e.preventDefault();
          if (summary) {
            summary.innerHTML = '';
            const h = document.createElement('p');
            h.className = 'form__error-title';
            h.textContent = strings.errorSummary || strings.errorHeading;
            const ul = document.createElement('ul');
            errors.forEach(({ el, msg }) => {
              const li = document.createElement('li');
              const a = document.createElement('a');
              a.href = `#${el.id || ''}`;
              a.textContent = msg;
              a.addEventListener('click', (ev) => {
                ev.preventDefault();
                el.focus();
              });
              li.appendChild(a);
              ul.appendChild(li);
            });
            summary.append(h, ul);
            summary.hidden = false;
            summary.focus();
          } else {
            errors[0].el.focus();
          }
          return;
        }

        if (summary) summary.hidden = true;
        // Normalisér webshop-URL'er uden protokol, så linket virker i e-mailen
        form.querySelectorAll('[data-type="url"]').forEach((el) => {
          const v = el.value.trim();
          if (v && !/^https?:\/\//i.test(v)) el.value = `https://${v}`;
        });
        const btn = form.querySelector('[data-submit]');
        if (btn) {
          btn.disabled = true;
          btn.setAttribute('aria-busy', 'true');
          const span = btn.querySelector('span');
          if (span) span.textContent = strings.sending;
        }
      });

      // Ryd fejl, når feltet rettes
      form.addEventListener('input', (e) => {
        const el = e.target;
        if (el.type === 'radio') {
          const g = el.closest('[data-required-group]');
          if (g) checkGroup(g);
          return;
        }
        if (el.getAttribute('aria-invalid') === 'true') showError(el, errorElFor(el), validateField(el));
      });
      form.addEventListener(
        'blur',
        (e) => {
          const el = e.target;
          if (!el.matches || !el.matches('input, select, textarea') || el.type === 'radio') return;
          if (el.value && el.value.trim()) showError(el, errorElFor(el), validateField(el));
        },
        true
      );
    });

    // Forvælg ydelse fra URL (?ydelse=handle). Gamle nøgler fra tidligere links og mails virker stadig.
    const params = new URLSearchParams(window.location.search);
    root.querySelectorAll('select[data-preselect]').forEach((select) => {
      if (select.hasAttribute('data-preserved-choice')) return;
      const raw = params.get(select.dataset.preselect);
      if (!raw) return;
      const key = ALIASES[raw] || raw;
      const opt = Array.from(select.options).find((o) => o.value && (o.dataset.key === key || slugify(o.value) === key));
      if (opt) select.value = opt.value;
    });

    // A webshop tier is an enquiry preference only. Keep it editable and do not submit it for other services.
    root.querySelectorAll('[data-webshop-enquiry]').forEach((wrap) => {
      const form = wrap.closest('form');
      const service = form?.querySelector('select[name="contact[Ydelse]"]');
      const tier = wrap.querySelector('[data-webshop-enquiry-select]');
      if (!service || !tier) return;
      const raw = params.get('webshop_niveau');
      if (!service.hasAttribute('data-preserved-choice') && raw && [...tier.options].some(option => option.value === raw)) tier.value = raw;
      const sync = () => {
        const enabled = service.value === 'Pakke: Webshop';
        wrap.hidden = !enabled;
        tier.disabled = !enabled;
      };
      service.addEventListener('change', sync);
      sync();
    });

    // Flyt fokus til succes-/fejlbesked efter afsendelse
    const status = root.querySelector('[data-form-success], [data-form-error]');
    if (status) {
      status.scrollIntoView({ block: 'center', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
      status.focus({ preventScroll: true });
    }
  }

  /* ---------- Cookiesamtykke (gemmes i browseren) ---------- */
  function initCookies() {
    const banner = document.querySelector('[data-cookie]');
    if (!banner) return;
    const preview = document.body.classList.contains('beta-preview');
    let opener = null;
    const prefs = banner.querySelector('[data-cookie-prefs]');
    const btn = (a) => banner.querySelector(`[data-cookie-action="${a}"]`);
    const status = banner.querySelector('[data-cookie-status]');
    const STORE_KEY = 'theme-cookie-consent';
    const MAX_AGE = 1000 * 60 * 60 * 24 * 365;
    const privacySignal = () => navigator.globalPrivacyControl === true ||
      navigator.doNotTrack === '1' || window.doNotTrack === '1';
    const stored = () => {
      try {
        const d = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
        const age = Date.now() - d?.t;
        return d && d.consent && Number.isFinite(d.t) && age >= 0 && age < MAX_AGE ? d : null;
      } catch (e) {
        return null;
      }
    };

    const open = (customize = false) => {
      banner.hidden = false;
      document.documentElement.classList.add('cookie-open');
      if (customize) showPrefs(true);
    };
    const close = () => {
      const ownedFocus = banner.contains(document.activeElement);
      const keyboardFocus = ownedFocus && document.activeElement.matches(':focus-visible');
      banner.hidden = true;
      document.documentElement.classList.remove('cookie-open');
      if (preview && ownedFocus) {
        const next = opener || (keyboardFocus && document.querySelector('.site-header .logo'));
        if (next) next.focus({ preventScroll: true });
      }
      opener = null;
    };
    const showPrefs = (show) => {
      prefs.hidden = !show;
      btn('save').hidden = !show;
      btn('customize').hidden = show;
      btn('customize').setAttribute('aria-expanded', String(show));
      if (show) {
        const record = stored();
        const c = record?.consent || {};
        prefs.querySelectorAll('[data-consent]').forEach((input) => {
          const analytics = input.dataset.consent === 'analytics';
          input.checked = analytics ? record?.v === 2 && c.analytics === true && !privacySignal() : !!c[input.dataset.consent];
          if (analytics) input.disabled = privacySignal();
        });
      }
      if (show) prefs.querySelector('[data-consent]:not(:disabled)')?.focus();
    };

    const save = (choice) => {
      const consent = {
        analytics: !!choice.analytics && !privacySignal(),
        marketing: !!choice.marketing,
        tiktok: banner.hasAttribute('data-tiktok-consent') && !!choice.marketing && !privacySignal(),
        preferences: !!choice.preferences,
        sale_of_data: !!choice.marketing,
      };
      let persisted = false;
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify({ v: 2, t: Date.now(), consent }));
        persisted = true;
      } catch (e) {
        // If storage is blocked, an old acceptance must not override a new rejection.
        try { localStorage.removeItem(STORE_KEY); } catch (_) {}
      }
      window.__veyroConsentStorageFailed = !persisted;
      const done = () => {
        const error = banner.querySelector('[data-cookie-error]');
        if (error) error.hidden = persisted;
        if (persisted) {
          if (status) status.textContent = strings.cookiesSaved || '';
          close();
        }
        document.dispatchEvent(new CustomEvent('theme:consent', {
          detail: persisted ? consent : { analytics: false, marketing: false, preferences: false, sale_of_data: false },
        }));
      };
      done();
    };

    btn('accept').addEventListener('click', () => save({ analytics: true, marketing: true, preferences: true }));
    btn('reject').addEventListener('click', () => save({}));
    btn('customize').addEventListener('click', () => showPrefs(true));
    btn('save').addEventListener('click', () => {
      const choice = {};
      prefs.querySelectorAll('[data-consent]').forEach((i) => (choice[i.dataset.consent] = i.checked));
      save(choice);
    });
    document.querySelectorAll('[data-cookie-open]').forEach((el) => el.addEventListener('click', () => {
      opener = el;
      open(true);
    }));

    const sync = () => {
      const record = stored();
      const note = banner.querySelector('[data-cookie-privacy-signal]');
      if (note) note.hidden = !privacySignal();
      // Version 1 did not disclose visitor statistics. Ask for a fresh choice.
      if (record?.v !== 2 || (banner.hasAttribute('data-tiktok-consent') && record?.consent?.marketing && !Object.hasOwn(record.consent, 'tiktok'))) open();
      else close();
    };
    window.addEventListener('storage', (event) => {
      if (event.key === STORE_KEY || event.key === null) {
        window.__veyroConsentStorageFailed = false;
        sync();
        if (!prefs.hidden) showPrefs(true);
        document.dispatchEvent(new CustomEvent('theme:consent', { detail: stored()?.consent || {} }));
      }
    });
    document.addEventListener('theme:consent-expired', sync);
    sync();
  }

  /* ---------- Produktvarianter (pakker) ---------- */
  function initVariants() {
    document.querySelectorAll('[data-variant-select]').forEach((select) => {
      const price = select.closest('.product__info')?.querySelector('.product__price-current');
      select.addEventListener('change', () => {
        const opt = select.selectedOptions[0];
        if (price && opt?.dataset.price) price.textContent = opt.dataset.price;
        const url = new URL(window.location.href);
        url.searchParams.set('variant', select.value);
        window.history.replaceState({}, '', url);
      });
    });
  }

  /* ---------- Init ---------- */
  function initSection(root) {
    initDemo(root);
    initFaq(root);
    initForms(root);
  }

  // Gamle ankre på Ydelser peger nu på de nye sider. Fx /pages/ydelser?pakke=drift#testkunde → Drift-siden.
  const OLD_ANCHORS = {
    '#testkunde': '/pages/drift',
    '#webdesign': '/pages/priser',
    '#pakke-basis': '/pages/priser',
  };
  const NEW_HASH = { '#pakke-basis': '#pakke-hjemmeside', '#webdesign': '' };
  function redirectOldAnchors() {
    const { pathname, hash, search } = window.location;
    const language = document.documentElement.lang;
    const swedishDomain = ['veyro.se', 'www.veyro.se'].includes(window.location.hostname);
    const prefix = ['en', 'sv'].includes(language) && !(language === 'sv' && swedishDomain) ? '/' + language : '';
    if (pathname !== prefix + '/pages/ydelser' || !OLD_ANCHORS[hash]) return;
    window.location.replace(prefix + OLD_ANCHORS[hash] + search + (hash in NEW_HASH ? NEW_HASH[hash] : hash));
  }

  // Deferred scripts can wire the consent controls as soon as the document is parsed.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initCookies, { once: true });
  else initCookies();

  document.addEventListener('DOMContentLoaded', () => {
    redirectOldAnchors();
    initHeader();
    initSection(document);
    initVariants();
  });
})();
