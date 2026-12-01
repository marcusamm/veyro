/* Enhance the public homepage's existing artwork, typography and native controls. */
(() => {
  const { gsap, ScrollTrigger, Lenis } = window;
  if (!gsap || !ScrollTrigger || !Lenis) return;
  const body = document.body;
  if (!body.matches('.beta-preview.template-index.has-motion')) return;
  gsap.registerPlugin(ScrollTrigger);
  const completed = new WeakSet();
  const heading = document.querySelector('.studio-stage h1');
  const words = Array.from(heading?.querySelectorAll('.hero-word') || []);
  // The original script creates the word shells, particle canvas and wordmark.
  // Change only the text's timing, using the browser's actual wrapped lines.
  if (words.length) heading.classList.add('beta-line-reveal');
  let heroPlayed = false;
  let media;

  function enable() {
    media = gsap.matchMedia();
    media.add('(prefers-reduced-motion: no-preference)', () => {
      const lenis = new Lenis({
        lerp: .085,
        smoothWheel: true,
        syncTouch: false,
        prevent: el => el.matches('.cookie, .mobile-nav, .language-switch__options, select, textarea, input, [contenteditable="true"]'),
        virtualScroll: () => !document.documentElement.classList.contains('nav-open'),
      });
      window.veyroLenis = lenis;
      lenis.on('scroll', ScrollTrigger.update);
      const tick = seconds => lenis.raf(seconds * 1000);
      gsap.ticker.add(tick);
      const menu = document.querySelector('[data-mobile-nav]');
      const menuObserver = new MutationObserver(() => {
        if (!menu.hidden) lenis.scrollTo(window.scrollY, { immediate: true, force: true });
      });
      if (menu) menuObserver.observe(menu, {attributes: true, attributeFilter: ['hidden']});

      const heroTimeline = gsap.timeline({paused: true});
      function revealHero() {
        if (heroPlayed || !words.length) return;
        heroPlayed = true;
        if (heading.getBoundingClientRect().bottom <= 0) return;
        const lines = new Map();
        for (const word of words) {
          const top = word.parentElement.offsetTop;
          if (!lines.has(top)) lines.set(top, []);
          lines.get(top).push(word);
        }
        let delay = 0;
        for (const line of lines.values()) {
          heroTimeline.from(line, {y: 24, opacity: 0, duration: .8, ease: 'power3.out', clearProps: 'transform,opacity'}, delay);
          delay += .075;
        }
        heroTimeline.play(0);
      }
      window.addEventListener('veyro:entrance-reveal', revealHero);
      if (document.documentElement.dataset.entrance !== 'opening') revealHero();

      // ScrollTrigger owns only each element's first reveal. Gallery geometry,
      // interactive hit areas and the ongoing homepage scroll effects stay native.
      const elements = body.querySelectorAll([
        '.studio-introduction h2', '.project-gallery__intro h2', '.studio-capabilities__head h2',
        '.booking-flow__copy h2', '.packages__head h2', '.steps__head h2',
        '.coming__head h2', '.faq__intro h2', '.contact__aside .head__title',
        '.capability__figure img', '.booking-flow__figure img',
      ].join(','));
      for (const element of elements) {
        if (completed.has(element)) continue;
        if (element.getBoundingClientRect().top <= window.innerHeight) {
          completed.add(element);
          continue;
        }
        element.setAttribute('data-beta-reveal', '');
        gsap.from(element, {
          y: 18, opacity: 0, duration: .8, ease: 'power3.out', clearProps: 'transform,opacity',
          scrollTrigger: {trigger: element, start: 'top 97%', once: true},
          onStart: () => completed.add(element),
        });
      }
      return () => {
        window.removeEventListener('veyro:entrance-reveal', revealHero);
        // Tweens created by the original intro event can begin outside the media context.
        heroTimeline.revert();
        menuObserver.disconnect();
        gsap.ticker.remove(tick);
        lenis.destroy();
        delete window.veyroLenis;
      };
    });
  }

  function sync() {
    if (body.classList.contains('effects-paused') || !body.classList.contains('has-motion')) {
      if (media) media.revert();
      media = null;
    } else if (!media) enable();
  }
  // motion.js applies the persisted pause choice and keeps it in sync on BFCache restore.
  new MutationObserver(sync).observe(body, {attributes: true, attributeFilter: ['class']});
  sync();
})();
