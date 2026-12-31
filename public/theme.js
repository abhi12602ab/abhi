/**
 * DAILY SIBLING DUEL — GLOBAL DARK / LIGHT THEME TOGGLE
 * Zero-flash boot, localStorage persistence, cross-tab sync, fullscreen-safe.
 */
(function () {
  const STORAGE_KEY = 'duel_theme';

  function getSavedTheme() {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      if (v === 'dark' || v === 'light') return v;
    } catch (_) {}
    return 'light';
  }

  function applyTheme(theme, animate) {
    const t = theme === 'dark' ? 'dark' : 'light';
    const root = document.documentElement;
    if (animate) {
      root.classList.add('duel-theme-anim');
      setTimeout(() => root.classList.remove('duel-theme-anim'), 280);
    }
    root.setAttribute('data-theme', t);
    try {
      localStorage.setItem(STORAGE_KEY, t);
    } catch (_) {}
    const btn = document.getElementById('duelThemeToggleBtn');
    if (btn) {
      btn.setAttribute('aria-pressed', t === 'dark' ? 'true' : 'false');
      btn.setAttribute('title', t === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode');
      btn.innerHTML = t === 'dark' ? '<span>☀️</span><span>Light</span>' : '<span>🌙</span><span>Dark</span>';
    }
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    applyTheme(current === 'dark' ? 'light' : 'dark', true);
  }

  function mountToggleButton() {
    if (document.getElementById('duelThemeToggleBtn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'duelThemeToggleBtn';
    btn.addEventListener('click', toggleTheme);
    document.body.appendChild(btn);
    applyTheme(getSavedTheme(), false);
  }

  // Apply immediately in <head> to prevent white flash in dark mode
  applyTheme(getSavedTheme(), false);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountToggleButton);
  } else {
    mountToggleButton();
  }

  // Cross-tab instant sync
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY && (e.newValue === 'dark' || e.newValue === 'light')) {
      applyTheme(e.newValue, true);
    }
  });

  // Expose helper for programmatic testing/control
  window.duelTheme = {
    get: () => document.documentElement.getAttribute('data-theme') || 'light',
    set: (t) => applyTheme(t, true),
    toggle: toggleTheme
  };
})();
