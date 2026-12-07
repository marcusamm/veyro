(() => {
  const key = 'veyro-mail-theme';
  const choices = ['dark', 'light', 'system'];
  const root = document.documentElement;
  const hosted = /\bVeyroMailDesktop\/\d+/.test(navigator.userAgent);
  const darkSystem = window.matchMedia('(prefers-color-scheme: dark)');
  const meta = document.querySelector('meta[name="theme-color"]');
  let preference = 'dark';

  function savedTheme(value) {
    return choices.includes(value) ? value : 'dark';
  }

  function apply() {
    const theme = hosted || preference === 'system' ? (darkSystem.matches ? 'dark' : 'light') : preference;
    root.dataset.mailTheme = theme;
    if (meta) meta.content = theme === 'dark' ? '#20211f' : '#f4f2ec';
    const control = document.querySelector('#mail-theme-choice');
    if (control) control.value = preference;
  }

  if (!hosted) {
    try { preference = savedTheme(localStorage.getItem(key)); } catch {}
    window.addEventListener('storage', event => {
      if (event.key !== key && event.key !== null) return;
      preference = savedTheme(event.newValue);
      apply();
    });
  }
  darkSystem.addEventListener('change', apply);
  apply();

  document.addEventListener('DOMContentLoaded', () => {
    const dialog = document.querySelector('#mail-settings');
    if (!dialog || hosted) return;
    const select = dialog.querySelector('#mail-theme-choice');
    select.value = preference;
    select.addEventListener('change', () => {
      preference = savedTheme(select.value);
      apply();
      try { localStorage.setItem(key, preference); } catch {}
    });
    for (const button of document.querySelectorAll('[data-mail-settings]')) {
      button.hidden = false;
      button.addEventListener('click', () => {
        dialog.showModal();
        select.focus();
      });
    }
  });
})();
