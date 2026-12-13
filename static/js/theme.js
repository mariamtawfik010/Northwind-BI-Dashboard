/* Northwind BI — theme manager. The initial theme is applied by an inline script in <head>. */
(function (NW) {
  'use strict';
  const KEY = 'nw-theme';
  const root = document.documentElement;

  const current = () => (root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

  function syncButton() {
    const btn = document.getElementById('themeBtn');
    if (!btn) return;
    const dark = current() === 'dark';
    // Sun shows in light mode, moon in dark mode (the current state).
    btn.querySelector('[data-theme-icon="light"]').hidden = dark;
    btn.querySelector('[data-theme-icon="dark"]').hidden = !dark;
    btn.setAttribute('aria-pressed', String(dark));
    const next = dark ? 'light' : 'dark';
    btn.setAttribute('aria-label', 'Switch to ' + next + ' mode');
    btn.title = 'Switch to ' + next + ' mode';
  }

  function apply(theme, persist) {
    root.classList.add('theme-transition');
    root.setAttribute('data-theme', theme);
    if (persist) NW.store.set(KEY, theme);
    syncButton();
    NW.emit('nw:themechange', { theme });
    clearTimeout(apply.t);
    apply.t = setTimeout(() => root.classList.remove('theme-transition'), 320);
  }

  NW.theme = { current, set: (t) => apply(t === 'dark' ? 'dark' : 'light', true) };

  document.addEventListener('DOMContentLoaded', () => {
    syncButton();
    document.getElementById('themeBtn').addEventListener('click', () => apply(current() === 'dark' ? 'light' : 'dark', true));
  });
})(window.NW);
