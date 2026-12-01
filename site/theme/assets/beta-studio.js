/* One animation clock for wheel input, scroll choreography and pointer response. */
(() => {
  const { gsap, ScrollTrigger, Lenis } = window;
  if (!gsap || !ScrollTrigger || !Lenis || !document.body.classList.contains('has-motion')) return;
  gsap.registerPlugin(ScrollTrigger);
  const media = gsap.matchMedia();
  const canMove = '(prefers-reduced-motion: no-preference)';

  media.add(canMove, () => {
    const header = document.querySelector('[data-header]');
    const lenis = new Lenis({
      lerp: 0.08,
      wheelMultiplier: 0.95,
      smoothWheel: true,
      anchors: { offset: -(header?.offsetHeight || 72) - 12 },
      prevent: (element) => element.matches('select, textarea, [data-mobile-nav], [data-lenis-prevent]'),
    });
    window.veyroLenis = lenis;
    lenis.on('scroll', ScrollTrigger.update);
    const tick = (seconds) => lenis.raf(seconds * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);

    document.querySelectorAll('.beta-divider').forEach((divider) => {
      gsap.from(divider, {
        scaleX: 0, duration: 0.9, ease: 'power3.out',
        scrollTrigger: { trigger: divider, start: 'top 99%', once: true },
      });
    });
    document.fonts?.ready.then(() => {
      if (window.veyroLenis === lenis) ScrollTrigger.refresh();
    });
    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
      delete window.veyroLenis;
    };
  });

  media.add(`${canMove} and (hover: hover) and (pointer: fine)`, () => {
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    const clampUnit = gsap.utils.clamp(-1, 1);
    document.querySelectorAll('a.btn--primary').forEach((button) => {
      let label = button.querySelector(':scope > .beta-button-label');
      if (!label) {
        label = document.createElement('span');
        label.className = 'beta-button-label';
        label.append(...button.childNodes);
        button.append(label);
      }
      const axes = [button, label].map((element) => {
        const tween = { duration: 0.4, ease: 'power3.out' };
        return { x: gsap.quickTo(element, 'x', tween), y: gsap.quickTo(element, 'y', tween) };
      });
      let bounds;
      let spring;
      button.addEventListener('mouseenter', () => {
        bounds = button.getBoundingClientRect();
        spring?.kill();
      }, options);
      button.addEventListener('mousemove', (event) => {
        if (!bounds?.width || !bounds.height) return;
        const x = clampUnit((event.clientX - bounds.left) / bounds.width * 2 - 1);
        const y = clampUnit((event.clientY - bounds.top) / bounds.height * 2 - 1);
        // Keep even the corner displacement inside the six-pixel radius.
        const norm = Math.max(1, Math.hypot(x, y));
        axes[0].x(6 * x / norm); axes[0].y(6 * y / norm);
        axes[1].x(2.5 * x / norm); axes[1].y(2.5 * y / norm);
      }, options);
      button.addEventListener('mouseleave', () => {
        axes.forEach(({ x, y }) => { x.tween.pause(); y.tween.pause(); });
        spring = gsap.to([button, label], { x: 0, y: 0, duration: 0.65, ease: 'elastic.out(1, 0.45)' });
      }, options);
    });
    return () => {
      listeners.abort();
      document.querySelectorAll('a.btn--primary, .beta-button-label').forEach((el) => {
        gsap.killTweensOf(el);
        el.style.removeProperty('transform');
      });
    };
  });
})();
