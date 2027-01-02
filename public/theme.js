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
    // Respect manual toggle for 10 minutes before Phone Guard auto-switches again
    window.__duelManualThemeUntil = Date.now() + 10 * 60 * 1000;
    applyTheme(current === 'dark' ? 'light' : 'dark', true);
  }

  function getActivePlayer() {
    try {
      const qp = new URLSearchParams(window.location.search).get('player') || new URLSearchParams(window.location.search).get('role');
      if (qp === 'p1' || qp === 'p2') return qp;
      const stored = localStorage.getItem('duel_player') || sessionStorage.getItem('duel_player') || localStorage.getItem('player_id');
      if (stored === 'p1' || stored === 'p2') return stored;
    } catch (_) {}
    return null;
  }

  function showGuardWarningBanner(text) {
    let el = document.getElementById('duelGuardWarnBanner');
    if (!el) {
      el = document.createElement('div');
      el.id = 'duelGuardWarnBanner';
      el.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:99999;background:rgba(225,29,72,0.95);color:#fff;padding:12px 20px;border-radius:14px;font-weight:700;font-size:14px;font-family:system-ui,sans-serif;box-shadow:0 12px 32px rgba(225,29,72,0.45);border:1px solid rgba(255,255,255,0.28);backdrop-filter:blur(10px);transition:opacity 0.25s ease;pointer-events:none;max-width:92vw;text-align:center;';
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.style.opacity = '1';
    clearTimeout(el.__hideTimer);
    el.__hideTimer = setTimeout(() => { el.style.opacity = '0'; }, 4800);
  }

  function connectGuardSSE() {
    // Skip listener on guard.html itself
    if (window.location.pathname.endsWith('/guard.html')) return;
    if (typeof EventSource === 'undefined') return;
    if (window.__duelGuardSSE) return;
    try {
      const es = new EventSource('/api/events');
      window.__duelGuardSSE = es;

      es.addEventListener('guard_update', (ev) => {
        try {
          const data = JSON.parse(ev.data || '{}');
          const me = getActivePlayer();
          const appliesToMe = data.sync_both === true || !me || data.player === me;
          if (!appliesToMe) return;

          if ((data.theme === 'dark' || data.theme === 'light') && Date.now() > (window.__duelManualThemeUntil || 0)) {
            if (document.documentElement.getAttribute('data-theme') !== data.theme) {
              applyTheme(data.theme, true);
            }
          }
          // Subtle eye-care dim when room is very dark
          if (typeof data.brightness === 'number') {
            if (data.brightness < 45) {
              document.documentElement.style.filter = 'brightness(0.90)';
            } else if (data.brightness < 65) {
              document.documentElement.style.filter = 'brightness(0.95)';
            } else {
              document.documentElement.style.filter = '';
            }
          }
        } catch (_) {}
      });

      es.addEventListener('guard_warning', (ev) => {
        try {
          const data = JSON.parse(ev.data || '{}');
          const who = data.player === 'p2' ? 'Anjali (P2)' : 'Abhishek (P1)';
          showGuardWarningBanner(`🔇 No Talking Warning #${data.warnings || 1} — ${who}`);
        } catch (_) {}
      });
    } catch (_) {}
  }

  function mountToggleButton() {
    if (document.getElementById('duelThemeToggleBtn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'duelThemeToggleBtn';
    btn.addEventListener('click', toggleTheme);
    document.body.appendChild(btn);
    applyTheme(getSavedTheme(), false);
    connectGuardSSE();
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
