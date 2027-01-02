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

  // === BUILT-IN AUTO GUARD ENGINE (Activates automatically when BATTLE_ACTIVE starts!) ===
  // Runs 100% locally in browser RAM: zero audio/photo recorded or uploaded.
  const autoGuard = {
    micStream: null,
    camStream: null,
    audioCtx: null,
    analyser: null,
    micRaf: null,
    camTimer: null,
    hiddenVideo: null,
    hiddenCanvas: null,
    active: false,
    battleStarted: false,
    noiseFloor: 14,
    speechStartMs: 0,
    lastWarnMs: 0,
    darkStreak: 0,
    lightStreak: 0,
    warnCount: 0,
    pillEl: null
  };

  function setGuardPill(label, color) {
    if (!autoGuard.pillEl) return;
    autoGuard.pillEl.textContent = label;
    if (color) autoGuard.pillEl.style.borderColor = color;
  }

  function getSpeechEnergy() {
    if (!autoGuard.analyser || !autoGuard.audioCtx) return 0;
    const freq = new Uint8Array(autoGuard.analyser.frequencyBinCount);
    autoGuard.analyser.getByteFrequencyData(freq);
    const binHz = (autoGuard.audioCtx.sampleRate / 2) / freq.length;
    const lo = Math.max(1, Math.floor(300 / binHz));
    const hi = Math.min(freq.length - 1, Math.ceil(3000 / binHz));
    let sum = 0, cnt = 0;
    for (let i = lo; i <= hi; i++) { sum += freq[i]; cnt++; }
    return cnt ? (sum / cnt) * (100 / 180) : 0;
  }

  function micMonitorLoop() {
    if (!autoGuard.active || !autoGuard.analyser) return;
    const lvl = getSpeechEnergy();
    const trig = Math.min(92, autoGuard.noiseFloor + 22);
    const now = Date.now();
    if (lvl >= trig) {
      if (!autoGuard.speechStartMs) autoGuard.speechStartMs = now;
      if ((now - autoGuard.speechStartMs) >= 1800 && (now - autoGuard.lastWarnMs) >= 7000) {
        autoGuard.lastWarnMs = now;
        autoGuard.speechStartMs = 0;
        autoGuard.warnCount++;
        const me = getActivePlayer() || 'p1';
        showGuardWarningBanner(`🔇 No Talking Warning #${autoGuard.warnCount}`);
        fetch('/api/guard/warning', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ player: me, type: 'talking', level: Math.round(lvl) })
        }).catch(() => {});
      }
    } else {
      autoGuard.speechStartMs = 0;
    }
    autoGuard.micRaf = requestAnimationFrame(micMonitorLoop);
  }

  function sampleAutoBrightness() {
    if (!autoGuard.active || !autoGuard.hiddenVideo || autoGuard.hiddenVideo.readyState < 2) return;
    const ctx = autoGuard.hiddenCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(autoGuard.hiddenVideo, 0, 0, 32, 24);
    const data = ctx.getImageData(0, 0, 32, 24).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const lum = Math.round(sum / (data.length / 4));
    if (Date.now() > (window.__duelManualThemeUntil || 0)) {
      if (lum < 65) {
        autoGuard.darkStreak++; autoGuard.lightStreak = 0;
        if (autoGuard.darkStreak >= 2 && document.documentElement.getAttribute('data-theme') !== 'dark') {
          applyTheme('dark', true);
        }
      } else if (lum > 125) {
        autoGuard.lightStreak++; autoGuard.darkStreak = 0;
        if (autoGuard.lightStreak >= 2 && document.documentElement.getAttribute('data-theme') !== 'light') {
          applyTheme('light', true);
        }
      } else {
        autoGuard.darkStreak = 0; autoGuard.lightStreak = 0;
      }
    }
    document.documentElement.style.filter = lum < 45 ? 'brightness(0.90)' : (lum < 65 ? 'brightness(0.95)' : '');
  }

  async function startAutoBrightnessAlwaysOn() {
    if (autoGuard.camTimer || autoGuard.camStream) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    try {
      autoGuard.camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 160 }, height: { ideal: 120 } },
        audio: false
      });
      if (!autoGuard.hiddenVideo) {
        autoGuard.hiddenVideo = document.createElement('video');
        autoGuard.hiddenVideo.playsInline = true;
        autoGuard.hiddenVideo.muted = true;
        autoGuard.hiddenVideo.style.display = 'none';
        document.body.appendChild(autoGuard.hiddenVideo);
        autoGuard.hiddenCanvas = document.createElement('canvas');
        autoGuard.hiddenCanvas.width = 32;
        autoGuard.hiddenCanvas.height = 24;
      }
      autoGuard.hiddenVideo.srcObject = autoGuard.camStream;
      await autoGuard.hiddenVideo.play();
      const prevActive = autoGuard.active;
      autoGuard.active = true;
      sampleAutoBrightnessLoop();
      autoGuard.camTimer = setInterval(sampleAutoBrightnessLoop, 700);
      if (!prevActive) setGuardPill('🛡️ Auto-Lux 📷 ON', '#10b981');
    } catch (_) {
      // Camera unavailable or permission not yet granted (phone SSE still works!)
    }
  }

  function pushThemeToRoom(theme, lum) {
    // Only broadcast if theme changed OR every ~4s for brightness dim updates
    const now = Date.now();
    if (theme && theme === autoGuard.lastBroadcastTheme && (now - (autoGuard.lastBroadcastAt || 0)) < 4000) {
      return;
    }
    autoGuard.lastBroadcastTheme = theme || autoGuard.lastBroadcastTheme;
    autoGuard.lastBroadcastAt = now;
    const me = getActivePlayer() || 'p1';
    fetch('/api/guard/sensor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        player: me,
        sync_both: true, // Same-room sync: phone camera drives BOTH phone & PC instantly!
        theme: theme || document.documentElement.getAttribute('data-theme') || 'light',
        brightness: lum,
        cam_active: true
      })
    }).catch(() => {});
  }

  function sampleAutoBrightnessLoop() {
    if (!autoGuard.hiddenVideo || autoGuard.hiddenVideo.readyState < 2) return;
    const ctx = autoGuard.hiddenCanvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(autoGuard.hiddenVideo, 0, 0, 32, 24);
    const data = ctx.getImageData(0, 0, 32, 24).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const lum = Math.round(sum / (data.length / 4));
    const current = document.documentElement.getAttribute('data-theme') || 'light';

    if (Date.now() > (window.__duelManualThemeUntil || 0)) {
      let desired = null;
      if (lum < 68) {
        desired = 'dark';
      } else if (lum > 118) {
        desired = 'light';
      }
      if (desired && desired !== current) {
        applyTheme(desired, true);
        pushThemeToRoom(desired, lum);
      } else if (desired) {
        pushThemeToRoom(desired, lum);
      }
    }
    document.documentElement.style.filter = lum < 45 ? 'brightness(0.90)' : (lum < 68 ? 'brightness(0.95)' : '');
  }

  function stopMicOnly() {
    if (autoGuard.micRaf) { cancelAnimationFrame(autoGuard.micRaf); autoGuard.micRaf = null; }
    if (autoGuard.micStream) { autoGuard.micStream.getTracks().forEach(t => t.stop()); autoGuard.micStream = null; }
    if (autoGuard.audioCtx) { try { autoGuard.audioCtx.close(); } catch (_) {} autoGuard.audioCtx = null; }
    autoGuard.analyser = null;
    if (autoGuard.camStream) {
      setGuardPill('🛡️ Auto-Lux 📷 ON', '#10b981');
    } else {
      autoGuard.active = false;
      setGuardPill('🛡️ Guard: Standby', 'rgba(148,163,184,0.35)');
    }
  }

  function stopAutoGuard() {
    stopMicOnly();
    autoGuard.active = false;
    if (autoGuard.camTimer) { clearInterval(autoGuard.camTimer); autoGuard.camTimer = null; }
    if (autoGuard.camStream) { autoGuard.camStream.getTracks().forEach(t => t.stop()); autoGuard.camStream = null; }
    document.documentElement.style.filter = '';
    setGuardPill('🛡️ Guard: Standby', 'rgba(148,163,184,0.35)');
  }

  async function startAutoGuard() {
    if (autoGuard.active) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setGuardPill('🛡️ Guard: No Sensor', 'rgba(245,158,11,0.5)');
      return;
    }
    autoGuard.active = true;
    let micOk = false, camOk = false;

    // 1. Microphone for No-Talking Warning
    try {
      autoGuard.micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false }
      });
      autoGuard.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const src = autoGuard.audioCtx.createMediaStreamSource(autoGuard.micStream);
      autoGuard.analyser = autoGuard.audioCtx.createAnalyser();
      autoGuard.analyser.fftSize = 512;
      autoGuard.analyser.smoothingTimeConstant = 0.4;
      src.connect(autoGuard.analyser);
      micOk = true;
      micMonitorLoop();
      // Quick 3s silent baseline calibration
      setTimeout(() => {
        if (!autoGuard.active || !autoGuard.analyser) return;
        const lvl = getSpeechEnergy();
        autoGuard.noiseFloor = Math.max(8, Math.min(40, lvl + 4));
      }, 3000);
    } catch (_) {}

    // 2. Front Camera for Auto Brightness (if device has a camera; skips gracefully on camera-less PC)
    try {
      autoGuard.camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 160 }, height: { ideal: 120 } },
        audio: false
      });
      if (!autoGuard.hiddenVideo) {
        autoGuard.hiddenVideo = document.createElement('video');
        autoGuard.hiddenVideo.playsInline = true;
        autoGuard.hiddenVideo.muted = true;
        autoGuard.hiddenVideo.style.display = 'none';
        document.body.appendChild(autoGuard.hiddenVideo);
        autoGuard.hiddenCanvas = document.createElement('canvas');
        autoGuard.hiddenCanvas.width = 32;
        autoGuard.hiddenCanvas.height = 24;
      }
      autoGuard.hiddenVideo.srcObject = autoGuard.camStream;
      await autoGuard.hiddenVideo.play();
      camOk = true;
      sampleAutoBrightness();
      autoGuard.camTimer = setInterval(sampleAutoBrightness, 2500);
    } catch (_) {}

    if (micOk || camOk) {
      const parts = [micOk ? '🎤' : '', camOk ? '📷' : ''].filter(Boolean).join('+');
      setGuardPill(`🛡️ Guard ${parts} LIVE`, '#10b981');
    } else {
      autoGuard.active = false;
      setGuardPill('🛡️ Tap to Enable Guard', '#f59e0b');
    }
  }

  function handleBattleStateForGuard(st) {
    if (!st) return;
    // Auto-Brightness is ALWAYS ON across Waiting Arena, Active Duel, Results, and Wheel!
    if (!autoGuard.camStream) startAutoBrightnessAlwaysOn();

    const isLive = st === 'BATTLE_ACTIVE' || st === 'SUDDEN_DEATH';
    const isDone = st === 'COMPLETED' || st === 'RESULTS_LOCKED' || st === 'PUNISHMENT_SPIN';
    if (isLive && !autoGuard.battleStarted) {
      autoGuard.battleStarted = true;
      startAutoGuard();
    } else if (isDone && autoGuard.battleStarted) {
      // Only stop Microphone when test finishes; keep Auto-Brightness ON for results & wheel!
      autoGuard.battleStarted = false;
      stopMicOnly();
    }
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

      es.addEventListener('state_change', (ev) => {
        try {
          const data = JSON.parse(ev.data || '{}');
          handleBattleStateForGuard(data.state || (data.runtimeBattleState && data.runtimeBattleState.state));
        } catch (_) {}
      });

      es.addEventListener('battle_started', () => handleBattleStateForGuard('BATTLE_ACTIVE'));
      es.addEventListener('battle_completed', () => handleBattleStateForGuard('COMPLETED'));

      // Initial check if battle is already active when page opens
      fetch('/api/state')
        .then(r => r.json())
        .then(j => { if (j && j.state) handleBattleStateForGuard(j.state.state); })
        .catch(() => {});

      // Start Auto-Brightness immediately on Waiting Arena / Results / Wheel / every page!
      startAutoBrightnessAlwaysOn();

      window.addEventListener('pagehide', stopAutoGuard);
      window.addEventListener('beforeunload', stopAutoGuard);
    } catch (_) {}
  }

  function mountToggleButton() {
    if (document.getElementById('duelThemeToggleBtn')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'duelThemeToggleBtn';
    btn.addEventListener('click', toggleTheme);
    document.body.appendChild(btn);

    if (!window.location.pathname.endsWith('/guard.html')) {
      const gp = document.createElement('button');
      gp.type = 'button';
      gp.id = 'duelGuardPillBtn';
      gp.style.cssText = 'position:fixed;bottom:16px;right:104px;z-index:9998;border:1px solid rgba(148,163,184,0.35);background:rgba(15,23,42,0.82);color:#e2e8f0;padding:7px 11px;border-radius:999px;font-size:11px;font-weight:700;cursor:pointer;backdrop-filter:blur(8px);transition:all 0.2s;';
      gp.textContent = '🛡️ Guard: Auto';
      gp.title = 'Click to pre-allow Mic & Auto-Brightness (also auto-starts with test!)';
      gp.addEventListener('click', () => autoGuard.active ? stopAutoGuard() : startAutoGuard());
      document.body.appendChild(gp);
      autoGuard.pillEl = gp;
    }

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
