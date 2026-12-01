(() => {
  'use strict';

  const washes = ['#E3ECEB', '#EFE3E6', '#ECECE1'];
  const gsap = window.gsap;
  const trigger = window.ScrollTrigger;
  const motion = document.body.classList.contains('has-motion') ? gsap?.matchMedia() : null;
  const allowMotion = '(prefers-reduced-motion: no-preference)';
  if (gsap && trigger) gsap.registerPlugin(trigger);

  function initializeSwitcher(root) {
    const gallery = root.dataset.betaSwitcher === 'gallery';
    const list = root.querySelector('[data-beta-tabs]');
    const tabs = Array.from(list.querySelectorAll('[data-beta-tab]'));
    const panels = Array.from(root.querySelectorAll('[data-beta-panel]'));
    const reel = root.querySelector('[data-beta-reel]');
    let active = 0;
    let animate = false;
    let pin;
    let manualProgress = null;

    function select(index, fromTab = false) {
      if (index < 0 || index >= tabs.length) return;
      const previous = active;
      active = index;
      root.dataset.activeConcept = tabs[index].dataset.betaTab;
      tabs.forEach((tab, i) => {
        const selected = i === index;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        panels[i].classList.toggle('is-current', selected);
        panels[i].setAttribute('aria-hidden', String(!selected));
        panels[i].inert = !selected;
      });
      if (gallery) root.style.setProperty('--gallery-wash', washes[index]);

      if (previous !== index && animate) {
        gsap.killTweensOf(panels);
        gsap.set(panels, {clearProps: 'opacity,visibility,zIndex'});
        const oldPanel = panels[previous];
        const newPanel = panels[index];
        gsap.fromTo(oldPanel, {autoAlpha: 1}, {autoAlpha: 0, duration: .32, clearProps: 'opacity,visibility'});
        gsap.fromTo(newPanel, {autoAlpha: 0, zIndex: 1}, {autoAlpha: 1, duration: .45, clearProps: 'opacity,visibility,zIndex'});
        const artwork = newPanel.querySelector(gallery ? '.beta-gallery__plate' : '.beta-atlas__photo');
        gsap.fromTo(artwork, {scale: 1.04}, {scale: 1, duration: .65, ease: 'power3.out', overwrite: true, clearProps: 'transform'});
        if (gallery) gsap.fromTo(root, {'--gallery-wash': washes[previous]}, {'--gallery-wash': washes[index], duration: .5, overwrite: 'auto'});
        gsap.to(reel, {y: -index + 'em', duration: .48, ease: 'power3.out', overwrite: true});
      } else {
        reel.style.transform = 'translateY(-' + index + 'em)';
      }

      if (fromTab && pin) {
        // Before the pin starts, a click changes only the preview. Within the pin
        // its corresponding scroll position makes the next wheel stroke continuous.
        if (window.scrollY >= pin.start && window.scrollY <= pin.end) {
          const progress = (index + .5) / tabs.length;
          const destination = pin.start + (pin.end - pin.start) * progress;
          if (window.veyroLenis) window.veyroLenis.scrollTo(destination, { immediate: true, force: true });
          else window.scrollTo({top: destination, behavior: 'instant'});
          manualProgress = null;
        } else {
          manualProgress = Math.max(0, Math.min(1, (window.scrollY - pin.start) / (pin.end - pin.start)));
        }
      }
    }

    list.setAttribute('role', 'tablist');
    if (gallery) list.setAttribute('aria-orientation', 'vertical');
    tabs.forEach((tab, i) => {
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', panels[i].id);
      panels[i].setAttribute('role', 'tabpanel');
      panels[i].setAttribute('aria-labelledby', tab.id);
      tab.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        select(i, true);
      });
      tab.addEventListener('keydown', event => {
        let destination;
        if (event.key === 'Home') destination = 0;
        else if (event.key === 'End') destination = tabs.length - 1;
        else if (event.key === ' ') destination = i;
        else if (event.key === (gallery ? 'ArrowDown' : 'ArrowRight')) destination = (i + 1) % tabs.length;
        else if (event.key === (gallery ? 'ArrowUp' : 'ArrowLeft')) destination = (i + tabs.length - 1) % tabs.length;
        else return;
        event.preventDefault();
        tabs[destination].focus({preventScroll: true});
        select(destination, true);
      });
    });
    select(0);
    root.classList.add('is-enhanced');
    motion?.add(allowMotion, () => {
      animate = true;
      return () => {
        animate = false;
        gsap.killTweensOf([root, reel, ...panels]);
        gsap.set(panels, {clearProps: 'opacity,visibility,zIndex'});
        if (gallery) root.style.setProperty('--gallery-wash', washes[active]);
        gsap.set(reel, {clearProps: 'transform'});
        reel.style.transform = 'translateY(-' + active + 'em)';
      };
    });

    if (gallery && motion && trigger) {
      motion.add(allowMotion + ' and (min-width: 1000px) and (min-height: 640px)', () => {
        const spread = root.querySelector('[data-beta-pin]');
        const header = document.querySelector('.site-header');
        const headerHeight = () => Math.ceil(header?.getBoundingClientRect().height || 72);
        // Keep all controls reachable with zoom, large type, or a short viewport.
        if (spread.offsetHeight + headerHeight() + 16 > window.innerHeight) return;
        pin = trigger.create({
          trigger: spread,
          pin: true,
          start: () => 'top top+=' + (headerHeight() + 2),
          end: () => '+=' + Math.round(window.innerHeight * 1.45),
          invalidateOnRefresh: true,
          onUpdate(self) {
            if (manualProgress !== null && Math.abs(self.progress - manualProgress) < .02) return;
            manualProgress = null;
            if (panels[active].contains(document.activeElement)) return;
            const index = Math.min(tabs.length - 1, Math.floor(self.progress * tabs.length));
            if (index !== active) select(index);
          }
        });
        return () => { pin = null; manualProgress = null; };
      });
    }
  }

  document.querySelectorAll('[data-beta-switcher]').forEach(initializeSwitcher);
  document.addEventListener('veyro:demo-slot', event => {
    const detail = event.detail;
    if (typeof detail?.time !== 'string' || typeof detail.available !== 'boolean') return;
    for (const badge of document.querySelectorAll('[data-slot-badges] [data-slot]')) {
      if (badge.dataset.slot === detail.time) badge.hidden = !detail.available;
    }
  });

  motion?.add(allowMotion, () => {
    const hero = document.querySelector('[data-beta-hero]');
    if (!hero) return;
    const timeline = gsap.timeline({defaults: {clearProps: 'transform,opacity'}});
    timeline.from(hero.querySelector('[data-hero-eyebrow]'), {y: 12, opacity: 0, duration: .5, ease: 'power3.out'})
      .from(hero.querySelectorAll('.beta-hero__line'), {yPercent: 110, duration: 1.1, stagger: .085, ease: 'power4.out'}, .1)
      .from(hero.querySelectorAll('[data-hero-reveal]'), {y: 10, opacity: 0, duration: .55, stagger: .08, ease: 'power3.out'}, .45);
    if (trigger) gsap.fromTo(hero.querySelector('[data-hero-parallax]'), {yPercent: -4}, {
      yPercent: 4, ease: 'none',
      scrollTrigger: {trigger: hero.querySelector('.beta-atlas__canvas'), start: 'top bottom', end: 'bottom top', scrub: true}
    });
  });

  motion?.add(allowMotion + ' and (hover: hover) and (pointer: fine)', () => {
    const cursor = document.createElement('span');
    cursor.className = 'beta-demo-cursor';
    cursor.setAttribute('aria-hidden', 'true');
    document.body.append(cursor);
    const x = gsap.quickTo(cursor, 'x', {duration: .22, ease: 'power3.out'});
    const y = gsap.quickTo(cursor, 'y', {duration: .22, ease: 'power3.out'});
    const rotation = gsap.quickTo(cursor, 'rotation', {duration: .25, ease: 'power3.out'});
    const fallbackLabel = document.querySelector('[data-demo-cursor]')?.dataset.demoCursor;
    let over;
    let lastX;
    let lastTime;

    function targetAt(element) {
      const explicit = element?.closest?.('[data-demo-cursor]');
      if (explicit) return explicit;
      if (element?.closest?.('img, picture')) return element.closest('a[href*="/demo/"]');
      return null;
    }
    function hide() { over = null; cursor.style.display = 'none'; }
    function move(event) {
      const next = targetAt(event.target);
      if (!next || event.pointerType === 'touch') { if (over) hide(); return; }
      const left = Math.min(event.clientX + 16, window.innerWidth - 125);
      const top = Math.min(event.clientY + 16, window.innerHeight - 40);
      if (over !== next) {
        over = next;
        cursor.textContent = next.dataset.demoCursor || fallbackLabel;
        gsap.set(cursor, {x: left, y: top, rotation: 0});
        cursor.style.display = 'block';
      } else {
        const velocity = (event.clientX - lastX) / Math.max(8, event.timeStamp - lastTime);
        x(left); y(top); rotation(Math.max(-4, Math.min(4, velocity * 4)));
      }
      lastX = event.clientX; lastTime = event.timeStamp;
    }
    document.addEventListener('pointermove', move, {passive: true});
    document.addEventListener('scroll', hide, {passive: true});
    document.documentElement.addEventListener('pointerleave', hide);
    window.addEventListener('blur', hide);
    return () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('scroll', hide);
      document.documentElement.removeEventListener('pointerleave', hide);
      window.removeEventListener('blur', hide);
      cursor.remove();
    };
  });

  if (trigger && document.fonts?.ready) document.fonts.ready.then(() => trigger.refresh());
})();
