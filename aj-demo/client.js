(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const all = selector => [...document.querySelectorAll(selector)];
  const toggle = $('#nav-toggle');
  const nav = $('#demo-navigation');
  const openMenu = open => {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Luk menu' : 'Åbn menu');
    nav.classList.toggle('open', open);
  };
  toggle.addEventListener('click', () => openMenu(!nav.classList.contains('open')));
  document.addEventListener('click', e => { if (!toggle.contains(e.target)) openMenu(false); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && nav.classList.contains('open')) { openMenu(false); toggle.focus(); }
  });
  if (!$('#hero-form')) return;

  // Demo forms never submit to a server. They use method=dialog, a CSP that
  // disallows submissions and this local handler. Never put contact data in URLs.
  const price = $('#price-form'), trade = $('#trade-form'), drive = $('#drive-form');
  const heroPlate = $('#hero-plate'), pricePlate = $('#price-plate');
  const panel = $('#pris');
  const tabs = [$('#work-tab'), $('#trade-tab')];
  const scroll = el => el.scrollIntoView({block:'start'});
  const focus = el => el.focus({preventScroll:true});
  function selectTab(isTrade) {
    for (const [i, tab] of tabs.entries()) {
      const current = i === Number(isTrade);
      tab.setAttribute('aria-selected', String(current));
      tab.tabIndex = current ? 0 : -1;
      [price, trade][i].hidden = !current;
    }
  }
  tabs.forEach((tab,i) => {
    tab.addEventListener('click', () => selectTab(i === 1));
    tab.addEventListener('keydown', e => {
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
      e.preventDefault();
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? 1 : 1-i;
      selectTab(next === 1); tabs[next].focus();
    });
  });
  function goToPrice(isTrade, job) {
    selectTab(isTrade);
    if (!isTrade) {
      if (heroPlate.value.trim()) pricePlate.value = heroPlate.value.trim().toUpperCase();
      if (job) price.elements.job.value = job;
      $('#price-status').hidden = true;
    }
    scroll(panel);
    focus(tabs[Number(isTrade)]);
  }
  for (const link of all('a[href="/#vaerksted"],a[href="/#byttebil"],a[href="#byttebil"]')) {
    link.addEventListener('click', e => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      goToPrice(link.hash === '#byttebil');
    });
  }
  for (const btn of all('[data-job]')) btn.addEventListener('click', () => goToPrice(false,btn.dataset.job));
  const plateValid = input => {
    input.setCustomValidity(input.value.replace(/[\s-]/g,'').length >= 2 ? '' : 'Indtast nummerpladen.');
  };
  for (const input of all('.plate input')) {
    input.addEventListener('input', () => {
      plateValid(input);
      if(input === pricePlate) heroPlate.value = input.value;
    });
    input.addEventListener('blur', () => { input.value = input.value.trim().toUpperCase(); });
  }
  for (const link of all('a[href="/booking"]')) link.addEventListener('click', () => {
    try {
      const value = (heroPlate.value || pricePlate.value).trim();
      if (value && heroPlate.validity.valid) sessionStorage.setItem('aj-demo-plate',value);
      else sessionStorage.removeItem('aj-demo-plate');
    } catch { /* Optional, only for the next booking page in this tab. */ }
  });
  $('#hero-form').addEventListener('submit', event => { event.preventDefault(); goToPrice(false); });

  const cards = all('#stock-rail article'), rail = $('#stock-rail');
  const prev = $('#stock-prev'), next = $('#stock-next');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  function arrows() {
    prev.disabled = rail.scrollLeft < 2;
    next.disabled = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 2;
  }
  function move(step) {
    const first = cards.find(c=> !c.hidden);
    if (!first) return;
    rail.scrollBy({left:step * (first.offsetWidth + parseFloat(getComputedStyle(rail).columnGap)),behavior:reduced.matches?'instant':'smooth'});
  }
  next.addEventListener('click',()=>move(1)); prev.addEventListener('click',()=>move(-1));
  rail.addEventListener('scroll', arrows,{passive:true});
  new ResizeObserver(arrows).observe(rail);
  function filter(key) {
    for (const btn of all('[data-filter]')) btn.setAttribute('aria-pressed',String(btn.dataset.filter===key));
    for (const c of cards) {
      const {fuel,gear} = c.dataset;
      c.hidden = !({all:true,petrol:fuel==='Benzin',green:['El','Hybrid'].includes(fuel),auto:gear==='Automat'})[key];
    }
    rail.scrollLeft = 0;
    $('#no-matches').hidden = cards.some(c=>!c.hidden);
    arrows();
  }
  for (const b of all('[data-filter]')) b.addEventListener('click',()=>filter(b.dataset.filter));
  for (const b of all('[data-reset]')) b.addEventListener('click',()=>filter('all'));
  arrows();

  const cars = JSON.parse($('#catalogue').textContent);
  const dialog = $('#car-dialog'), gallery = $('#gallery');
  const status = $('#drive-status'), start = $('#try-car');
  let current, index;
  function showPhoto(delta) {
    const total = current.photos.length;
    gallery.hidden = !total;
    if (!total) return;
    index = (index + delta + total) % total;
    $('#car-image').src = current.photos[index];
    $('#car-image').alt = current.title + ', billede ' + (index + 1);
    $('#photo-count').textContent = (index+1) + ' / ' + total;
    gallery.querySelector('.arrows').hidden = total === 1;
  }
  function openCar(id) {
    const chosen = cars.find(c=>c.id === Number(id));
    if (!chosen) return;
    current = chosen; index = 0;
    drive.reset(); drive.hidden = true;
    for(const input of drive.querySelectorAll('input')) input.setCustomValidity('');
    start.hidden = false; status.hidden = true;
    dialog.dataset.carId = current.id;
    $('#car-title').textContent = current.title;
    $('#car-price').textContent = current.price || 'Ring for pris';
    $('#car-spec').textContent = [current.year,current.km,current.fuel,current.gear].filter(Boolean).join(' • ');
    $('#car-extra').textContent = [current.badge,current.description].filter(Boolean).join(' · ');
    showPhoto(0);
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  for (const b of all('[data-open-car]')) b.addEventListener('click',()=>openCar(b.dataset.openCar));
  $('#photo-next').addEventListener('click',()=>showPhoto(1));
  $('#photo-prev').addEventListener('click',()=>showPhoto(-1));
  let touch = 0;
  gallery.addEventListener('touchstart',e=>{touch=e.touches[0].clientX;},{passive:true});
  gallery.addEventListener('touchend',e=>{
    const distance = touch-e.changedTouches[0].clientX;
    if(Math.abs(distance)>45) showPhoto(Math.sign(distance));
  },{passive:true});
  dialog.addEventListener('keydown',e=>{
    if (!drive.hidden) return;
    if (e.key==='ArrowRight') showPhoto(1);
    if (e.key==='ArrowLeft') showPhoto(-1);
  });
  dialog.addEventListener('click',e=>{ if (e.target===dialog || e.target.closest('.close')) dialog.close(); });
  dialog.addEventListener('close',()=>{
    if(location.hash.startsWith('#bil-')) history.replaceState(null,'','/#biler');
  });
  const date = drive.elements.date;
  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Copenhagen'}).format(new Date());
  date.min = new Date(Date.parse(today)+86400000).toISOString().slice(0,10);
  date.addEventListener('input',()=>{
    const weekend = [0,6].includes(date.valueAsDate?.getUTCDay());
    date.setCustomValidity(weekend?'Vælg en hverdag. I weekenden er der åbent efter aftale på telefon.':'');
  });
  start.addEventListener('click',()=>{
    start.hidden = true; drive.hidden = false;
    focus(date);
    $('#car-title').scrollIntoView({block:'start'});
  });
  for (const form of [price,trade,drive]) {
    const receipt = form.querySelector('[role=status]') || status;
    const phone = form.elements.phone;
    form.addEventListener('input',()=>{ receipt.hidden = true; });
    phone.addEventListener('input',()=>{
      const digits = phone.value.replace(/\s/g,'');
      phone.setCustomValidity(/^(?:\+45)?\d{8}$/.test(digits)?'':'Skriv et telefonnummer med otte cifre.');
    });
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if (!form.reportValidity()) return;
      if (form===drive) {
        const day = date.valueAsDate.toLocaleDateString('da-DK',{timeZone:'UTC'});
        receipt.textContent = 'Demo · Prøvetur i '+current.title+' ('+[current.year, current.price].filter(Boolean).join(', ')+') den '+day+' kl. '+drive.elements.time.value+'. Der er ikke bestilt en tid.';
        drive.hidden = true;
      } else {
        const task = form === price ? form.elements.job.value : 'Vurdering af byttebil';
        receipt.textContent = 'Demo · '+task+' til '+form.elements.plate.value.toUpperCase()+'. Der er ikke sendt en henvendelse.';
      }
      receipt.hidden = false;
      receipt.focus();
    });
  }
  function openLink() {
    if (location.hash==='#byttebil' || location.hash==='#vaerksted') goToPrice(location.hash==='#byttebil');
    if (/^#bil-\d+$/.test(location.hash)) openCar(location.hash.slice(5));
  }
  window.addEventListener('hashchange',openLink);
  openLink();
})();
