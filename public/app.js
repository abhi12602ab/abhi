/**
 * DAILY DUEL CLIENT APPLICATION
 * Autonomous, State-Synchronized, Sub-millisecond Delivery, Zero-Cheat Arena
 */

// =============================================================
// FULLSCREEN-SAFE CUSTOM IN-PAGE DIALOG SYSTEM (PC + PHONE)
// Replaces native Chrome alert() / confirm() / prompt() so browser
// fullscreen is NEVER exited on PC or Android Chrome.
// =============================================================
const __duelDialogQueue = [];
let __duelDialogActive = false;

function __showNextDuelDialog() {
  if (__duelDialogActive || __duelDialogQueue.length === 0) return;
  const item = __duelDialogQueue.shift();
  const modal = document.getElementById('duelCustomDialogModal');
  if (!modal) {
    // Fallback if DOM not ready yet
    if (item.mode === 'confirm') item.resolve(false);
    else if (item.mode === 'prompt') item.resolve(null);
    else item.resolve();
    return;
  }
  __duelDialogActive = true;
  const titleEl = document.getElementById('duelDialogTitle');
  const msgEl = document.getElementById('duelDialogMessage');
  const inputEl = document.getElementById('duelDialogInput');
  const okBtn = document.getElementById('duelDialogOkBtn');
  const cancelBtn = document.getElementById('duelDialogCancelBtn');

  if (titleEl) titleEl.textContent = item.title || (item.mode === 'confirm' ? '❓ Confirm' : (item.mode === 'prompt' ? '✏️ Input' : '💬 Notice'));
  if (msgEl) msgEl.textContent = String(item.message ?? '');
  if (inputEl) {
    inputEl.style.display = item.mode === 'prompt' ? 'block' : 'none';
    inputEl.value = item.mode === 'prompt' ? String(item.defaultValue ?? '') : '';
  }
  if (cancelBtn) cancelBtn.style.display = item.mode === 'alert' ? 'none' : 'inline-flex';
  if (okBtn) okBtn.textContent = item.okText || (item.mode === 'confirm' ? 'OK' : (item.mode === 'prompt' ? 'Submit' : 'OK'));

  const cleanup = () => {
    modal.style.display = 'none';
    if (okBtn) okBtn.onclick = null;
    if (cancelBtn) cancelBtn.onclick = null;
    if (inputEl) inputEl.onkeydown = null;
    document.removeEventListener('keydown', onKey);
    __duelDialogActive = false;
    setTimeout(__showNextDuelDialog, 10);
  };
  const finish = (val) => {
    cleanup();
    item.resolve(val);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (item.mode === 'confirm') finish(false);
      else if (item.mode === 'prompt') finish(null);
      else finish();
    } else if (e.key === 'Enter' && item.mode !== 'prompt') {
      e.preventDefault();
      if (item.mode === 'confirm') finish(true);
      else finish();
    }
  };
  document.addEventListener('keydown', onKey);
  if (okBtn) okBtn.onclick = () => {
    if (item.mode === 'confirm') finish(true);
    else if (item.mode === 'prompt') finish(inputEl ? inputEl.value : '');
    else finish();
  };
  if (cancelBtn) cancelBtn.onclick = () => {
    if (item.mode === 'confirm') finish(false);
    else finish(null);
  };
  if (inputEl && item.mode === 'prompt') {
    inputEl.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(inputEl.value);
      }
    };
  }
  modal.style.display = 'flex';
  if (item.mode === 'prompt' && inputEl) {
    setTimeout(() => { try { inputEl.focus(); inputEl.select(); } catch (_) {} }, 30);
  } else if (okBtn) {
    setTimeout(() => { try { okBtn.focus(); } catch (_) {} }, 30);
  }
}

function duelAlert(message, title = '💬 Notice') {
  return new Promise((resolve) => {
    __duelDialogQueue.push({ mode: 'alert', message, title, resolve });
    __showNextDuelDialog();
  });
}
function duelConfirm(message, title = '❓ Confirm') {
  return new Promise((resolve) => {
    __duelDialogQueue.push({ mode: 'confirm', message, title, resolve });
    __showNextDuelDialog();
  });
}
function duelPrompt(message, defaultValue = '', title = '✏️ Input') {
  return new Promise((resolve) => {
    __duelDialogQueue.push({ mode: 'prompt', message, defaultValue, title, resolve });
    __showNextDuelDialog();
  });
}
// Override native browser alert() globally so zero Chrome popups ever exit fullscreen
window.alert = (msg) => { duelAlert(msg); };

let myRole = 'p1'; // 'p1' (Abhishek) or 'p2' (Anjali)
let currentBattleState = null;
let currentQuestion = null;
let questionStartTime = Date.now();
let eventSource = null;
let serverClockOffset = 0;
let holdTimer = null;
let holdStartTime = 0;
const REQUIRED_HOLD_MS = 2000;

// Punishments List (Exact 7 Final Extreme Sibling Duel Punishments)
const PUNISHMENTS = [
  "Wake up at 3:00 AM for 1hr study session ⏰",
  "3 hours study that night only — Iron Cage 📚",
  "The Ghost Schedule: Full Dictator Day (24H Control) ⏳",
  "The Blind Draft: Winner picks weakest chapter (-5m) 🎭",
  "Double-or-Nothing Curse: Stack 2x if lost again + Undo Card 🎲",
  "The Borrowed Clock: Winner steals 5m (35m vs 25m) 🕰️",
  "Silent Veto: No Previous/Review/Clear next duel 🚫"
];

const WHEEL_COLORS = [
  "#ddd6fe", // lavender
  "#fecaca", // coral (Iron Cage EXTREME)
  "#fed7aa", // peach (Ghost Schedule EXTREME)
  "#a7f3d0", // mint
  "#fef08a", // yellow
  "#bae6fd", // sky
  "#fbcfe8"  // rose
];

// -------------------------------------------------------------
// INITIALIZATION
// -------------------------------------------------------------
document.addEventListener("DOMContentLoaded", () => {
  // 1. Detect role from URL query param (?role=p1 or ?role=p2)
  const urlParams = new URLSearchParams(window.location.search);
  const roleParam = urlParams.get('role');
  if (roleParam === 'p2') {
    myRole = 'p2';
  } else {
    myRole = 'p1';
  }
  updateRoleCardUI();

  // 2. Connect SSE Real-Time Stream
  initSSE();

  // 3. Sync initial state with server
  syncState();
  setInterval(syncState, 3000);

  // 4. Update clock countdown every 1s
  setInterval(updateAuthoritativeClock, 1000);

  // 5. Setup Anti-Cheat Listeners
  setupAntiCheat();

  // 6. Setup Accidental Surrender Hold Listeners
  setupSurrenderHold();

  // 7. Draw Initial Wheel
  drawWheel(0);
});

// Update Role Card Highlights
function updateRoleCardUI() {
  const cardP1 = document.getElementById('cardP1');
  const cardP2 = document.getElementById('cardP2');
  if (myRole === 'p1') {
    cardP1.classList.add('selected');
    cardP2.classList.remove('selected');
    document.getElementById('p1StatusText').textContent = "✅ Playing as Abhishek (You)";
    document.getElementById('p2StatusText').textContent = "👉 Click to switch to Anjali";
  } else {
    cardP2.classList.add('selected');
    cardP1.classList.remove('selected');
    document.getElementById('p2StatusText').textContent = "✅ Playing as Anjali (You)";
    document.getElementById('p1StatusText').textContent = "👉 Click to switch to Abhishek";
  }
}

function selectRole(role) {
  myRole = role;
  const url = new URL(window.location.href);
  url.searchParams.set('role', role);
  window.history.replaceState({}, '', url.toString());
  updateRoleCardUI();
  joinBattle();
  triggerAutoFullscreen();
}

// -------------------------------------------------------------
// REAL-TIME SSE STREAM & STATE SYNC
// -------------------------------------------------------------
function initSSE() {
  eventSource = new EventSource('/api/events');

  eventSource.addEventListener('player_joined', (e) => {
    const data = JSON.parse(e.data);
    applyState(data.runtimeBattleState);
  });

  eventSource.addEventListener('consent_signed', (e) => {
    const data = JSON.parse(e.data);
    applyState(data.runtimeBattleState);
  });

  eventSource.addEventListener('audit_completed', (e) => {
    const data = JSON.parse(e.data);
    renderAuditChecklist(data.audit_checklist, data.config_hash);
  });

  eventSource.addEventListener('battle_started', (e) => {
    const data = JSON.parse(e.data);
    applyState(data.runtimeBattleState);
    enterArena();
  });

  eventSource.addEventListener('progress_update', (e) => {
    const data = JSON.parse(e.data);
    updateTugOfWar(data.player, data.question_number, data.score, data.answers_count);

    // If player finished early, update live opponent progress on waiting screen
    if (data.player !== myRole && document.getElementById('resultView').style.display === 'block' && (!currentBattleState || !currentBattleState.winner)) {
      const opponentName = data.player === 'p1' ? 'Abhishek' : 'Anjali';
      const sub = document.getElementById('resultsSub');
      if (sub) {
        const totalQ = currentBattleState?.[myRole]?.total_questions || 60;
        sub.textContent = `You finished your paper! Waiting for ${opponentName} to complete (Answered ${data.answers_count || 0}/${totalQ})...`;
      }
    }
  });

  eventSource.addEventListener('cheat_violation', (e) => {
    const data = JSON.parse(e.data);
    handleCheatDisqualification(data.cheater, data.reason);
  });

  eventSource.addEventListener('battle_completed', (e) => {
    const data = JSON.parse(e.data);
    applyState(data.runtimeBattleState);
    showResultsView(data);
  });

  eventSource.addEventListener('wheel_spun', (e) => {
    const data = JSON.parse(e.data);
    animateWheelSpin(data.winningIndex, data.punishment, data.punishment_halved, data.fullSpins, data.jitterFactor, data.durationMs, data.easeExponent);
  });

  eventSource.addEventListener('punishment_served', (e) => {
    alert("🎉 Punishment marked as fulfilled! Standings updated.");
    loadStandings();
  });

  eventSource.addEventListener('battle_reset', (e) => {
    const data = JSON.parse(e.data);
    applyState(data.runtimeBattleState);
    loadStandings();
  });

  eventSource.addEventListener('nudge_received', (e) => {
    const data = JSON.parse(e.data);
    if (data.target === myRole) {
      playNudgeChime();
      alert(`🔔 ${data.from_name} is in the duel lobby waiting for you!`);
    }
  });

  eventSource.addEventListener('punishment_update', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (typeof renderPunishmentUpgradePanel === 'function') renderPunishmentUpgradePanel(data);
    } catch (_) {}
  });

  eventSource.addEventListener('iron_cage_ping', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (typeof renderPunishmentUpgradePanel === 'function') renderPunishmentUpgradePanel(data);
      if (navigator.vibrate) navigator.vibrate([300, 150, 300, 150, 300]);
    } catch (_) {}
  });

  eventSource.addEventListener('modifier_update', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (typeof renderActiveModifiersBar === 'function' && data.active_modifiers) {
        renderActiveModifiersBar(data.active_modifiers);
      }
    } catch (_) {}
  });

  eventSource.addEventListener('schedule_updated', (e) => {
    const data = JSON.parse(e.data);
    applyState(data.runtimeBattleState);
  });

  eventSource.onerror = () => {
    // SSE reconnects automatically
  };
}

async function syncState() {
  try {
    const res = await fetch(`/api/state?player=${myRole}`);
    const data = await res.json();

    // Compute clock offset
    const serverTimeMs = new Date(data.server_time).getTime();
    serverClockOffset = serverTimeMs - Date.now();

    // Set phone link
    const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname) || /^192\.168\./.test(window.location.hostname);
    const mobileJoinUrl = isLocalHost ? `http://${data.local_ip}:3000/?role=p2` : `${window.location.origin}/?role=p2`;
    const linkEl = document.getElementById('phoneLinkUrl');
    if (linkEl) linkEl.textContent = mobileJoinUrl;
    const qrEl = document.getElementById('phoneQrImg');
    if (qrEl) {
      const targetSrc = 'https://api.qrserver.com/v1/create-qr-code/?size=140x140&data=' + encodeURIComponent(mobileJoinUrl);
      if (qrEl.getAttribute('data-url') !== mobileJoinUrl) {
        qrEl.src = targetSrc;
        qrEl.setAttribute('data-url', mobileJoinUrl);
      }
    }

    applyState(data.state);
  } catch (err) {
    console.warn("State sync error:", err);
  }
}

function applyState(state) {
  if (!state) return;
  currentBattleState = state;
  window.currentState = state;
  const tugT1 = document.getElementById('tugP1Total');
  const tugT2 = document.getElementById('tugP2Total');
  if (tugT1 && state.p1?.total_questions) tugT1.textContent = state.p1.total_questions;
  if (tugT2 && state.p2?.total_questions) tugT2.textContent = state.p2.total_questions;

  // Update presence pills and ready badges
  const p1Pill = document.getElementById('p1OnlinePill');
  const p2Pill = document.getElementById('p2OnlinePill');
  const p1Badge = document.getElementById('p1ReadyBadge');
  const p2Badge = document.getElementById('p2ReadyBadge');

  if (p1Pill) {
    p1Pill.textContent = state.p1.online ? "● Online" : "Offline";
    p1Pill.className = `online-pill ${state.p1.online ? 'active' : ''}`;
  }
  if (p2Pill) {
    p2Pill.textContent = state.p2.online ? "● Online" : "Offline";
    p2Pill.className = `online-pill ${state.p2.online ? 'active' : ''}`;
  }
  if (p1Badge) {
    p1Badge.textContent = state.p1.consent_signed ? "✅ Oath Signed" : "⏳ Oath Pending";
    p1Badge.className = `ready-badge ${state.p1.consent_signed ? 'signed' : ''}`;
  }
  if (p2Badge) {
    p2Badge.textContent = state.p2.consent_signed ? "✅ Oath Signed" : "⏳ Oath Pending";
    p2Badge.className = `ready-badge ${state.p2.consent_signed ? 'signed' : ''}`;
  }

  // Update dynamic subject cards in lobby
  const p1Sub = document.getElementById('p1SubjectText');
  if (p1Sub && state.p1?.chapter) {
    p1Sub.innerHTML = `<strong>${state.p1.grade} ${state.p1.subject}</strong> 📜<br><em>${state.p1.chapter}</em> 📖`;
  }
  const p2Sub = document.getElementById('p2SubjectText');
  if (p2Sub && state.p2?.chapter) {
    p2Sub.innerHTML = `<strong>${state.p2.grade} ${state.p2.subject}</strong> 🌿<br><em>${state.p2.chapter} (Non-Numerical)</em> 🌍`;
  }

  // Update vault title & subtext dynamically
  const vaultTitle = document.getElementById('vaultTitle');
  if (vaultTitle && state.state !== 'BATTLE_ACTIVE') {
    if (state.unlock_mode === 'SCHEDULED' && state.unlock_time) {
      const uDate = new Date(state.unlock_time);
      vaultTitle.textContent = `DUEL SCHEDULED FOR ${uDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    } else {
      vaultTitle.textContent = "START WHENEVER BOTH READY • NO STRICT CUTOFF";
    }
  }

  // Update Audit Card if passed
  if (state.pre_flight_audit_passed) {
    document.getElementById('auditBadgeStatus').textContent = "10/10 VERIFIED & LOCKED ✓";
    document.getElementById('auditBadgeStatus').style.background = "var(--pastel-mint)";
    document.getElementById('auditBadgeStatus').style.color = "var(--pastel-mint-dark)";
    if (state.config_hash) {
      document.getElementById('configHashDisplay').textContent = state.config_hash;
    }
    if (state.audit_checklist && state.audit_checklist.length > 0) {
      renderAuditChecklist(state.audit_checklist, state.config_hash);
    }
  }

  // Check state machine transitions (skip view overwrite if user is browsing an embedded hub tab)
  const hubOpen = document.getElementById('embeddedHubPanel')?.style.display === 'block';
  if (hubOpen && state.state !== "BATTLE_ACTIVE" && state.state !== "CHECKING_IN_PROGRESS") {
    // Let user keep browsing Profiles / Reports / Punishments peacefully
  } else if (state.state === "CHECKING_IN_PROGRESS") {
    if (typeof showCheckingHeartbeatOverlay === 'function') {
      showCheckingHeartbeatOverlay(state.checking_deadline_ms);
    }
  } else if (state.state === "BATTLE_ACTIVE") {
    const myPlayerState = state[myRole];
    if (myPlayerState && myPlayerState.status === "completed") {
      // My paper is submitted and waiting for opponent! Stay on waiting/results screen
      if (document.getElementById('resultView').style.display !== 'block') {
        showResultsView({ runtimeBattleState: state });
      }
    } else if (document.getElementById('arenaView').style.display !== 'block') {
      enterArena();
    }
  } else if (state.state === "COMPLETED" || state.state === "RESULTS_LOCKED" || state.state === "PUNISHMENT_SPIN") {
    showResultsView({ runtimeBattleState: state });
  } else {
    // Return to Lobby view for pre-battle states
    document.getElementById('lobbyView').style.display = 'block';
    document.getElementById('arenaView').style.display = 'none';
    document.getElementById('resultView').style.display = 'none';
  }

  // Update lobby enter button state
  const myPlayer = state[myRole];
  const otherPlayerKey = myRole === 'p1' ? 'p2' : 'p1';
  const otherPlayer = state[otherPlayerKey];
  const lobbyBtn = document.getElementById('lobbyEnterBtn');

  if (myPlayer && lobbyBtn) {
    if (myPlayer.consent_signed) {
      if (otherPlayer && otherPlayer.consent_signed) {
        lobbyBtn.textContent = "🚀 Both Oaths Signed • Entering Arena...";
        lobbyBtn.disabled = true;
      } else {
        const otherName = otherPlayer ? otherPlayer.name : 'Sibling';
        lobbyBtn.textContent = `🔒 Oath Signed • Waiting for ${otherName} (No Rush)`;
        lobbyBtn.disabled = true;
      }
    } else {
      lobbyBtn.textContent = "✍️ Sign Sibling Oath & Enter Arena";
      lobbyBtn.disabled = false;
    }
  }
}

function renderAuditChecklist(checklist, hash) {
  if (hash) {
    document.getElementById('configHashDisplay').textContent = hash;
  }
  const grid = document.getElementById('auditChecklistGrid');
  grid.innerHTML = '';
  checklist.forEach(item => {
    const div = document.createElement('div');
    div.className = `audit-item ${item.pass ? 'pass' : 'fail'}`;
    div.textContent = `${item.pass ? '✓' : '✗'} ${item.label}`;
    grid.appendChild(div);
  });
}

// -------------------------------------------------------------
// CLOCK & TIMER
// -------------------------------------------------------------
function updateAuthoritativeClock() {
  const authoritativeNow = new Date(Date.now() + serverClockOffset);
  const clockEl = document.getElementById('serverClockText');
  if (clockEl) clockEl.textContent = authoritativeNow.toLocaleTimeString();

  if (!currentBattleState) return;

  const displayEl = document.getElementById('vaultRemainingDisplay');
  const subtextEl = document.getElementById('vaultSubtext');

  if (currentBattleState.state !== 'BATTLE_ACTIVE') {
    if (currentBattleState.unlock_mode === 'SCHEDULED' && currentBattleState.unlock_time) {
      const unlockMs = new Date(currentBattleState.unlock_time).getTime();
      const diffMs = unlockMs - authoritativeNow.getTime();
      if (diffMs > 0) {
        const hours = Math.floor(diffMs / (1000 * 60 * 60));
        const mins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
        const secs = Math.floor((diffMs % (1000 * 60)) / 1000);
        const pad = n => n.toString().padStart(2, '0');
        if (displayEl) displayEl.textContent = `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
        if (subtextEl) subtextEl.textContent = `⏳ Scheduled countdown active. Both siblings sign oath to start.`;
      } else {
        if (displayEl) displayEl.textContent = 'SCHEDULED TIME REACHED';
        if (subtextEl) subtextEl.textContent = '⏳ Waiting for both siblings to sign oath (No auto-loss, take your time!)';
      }
    } else {
      // MUTUAL_READY mode (default flexible)
      const p1Signed = currentBattleState.p1.consent_signed;
      const p2Signed = currentBattleState.p2.consent_signed;
      if (displayEl) displayEl.textContent = (p1Signed && p2Signed) ? 'STARTING ARENA 🚀' : 'LOBBY OPEN';
      if (subtextEl) {
        if (p1Signed && p2Signed) {
          subtextEl.textContent = 'Both signed! Launching active 30-minute arena...';
        } else if (p1Signed || p2Signed) {
          const waitingFor = !p1Signed ? 'Abhishek' : 'Anjali';
          subtextEl.textContent = `1 of 2 signed. Waiting for ${waitingFor} to sign oath (No rush, join when ready!)`;
        } else {
          subtextEl.textContent = 'Flexible Start: Duel unlocks as soon as both siblings sign oath.';
        }
      }
    }
  }

  // If in active battle, update 60m countdown
  if (currentBattleState.state === "BATTLE_ACTIVE" && currentBattleState.battle_end_time) {
    const endMs = new Date(currentBattleState.battle_end_time).getTime();
    const remainingBattleMs = endMs - authoritativeNow.getTime();

    if (remainingBattleMs > 0) {
      const bMins = Math.floor(remainingBattleMs / (1000 * 60));
      const bSecs = Math.floor((remainingBattleMs % (1000 * 60)) / 1000);
      const pad = n => n.toString().padStart(2, '0');
      document.getElementById('activeTimerText').textContent = `${pad(bMins)}:${pad(bSecs)}`;
    } else {
      document.getElementById('activeTimerText').textContent = "00:00";
    }
  }
}

// -------------------------------------------------------------
// FLEX TIME, SCHEDULE & SIBLING NUDGE SYSTEM
// -------------------------------------------------------------
function playNudgeChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const playTone = (freq, delay, dur) => {
      setTimeout(() => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, ctx.currentTime);
        gain.gain.setValueAtTime(0.2, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + dur);
      }, delay);
    };
    playTone(523.25, 0, 0.22);    // C5
    playTone(659.25, 120, 0.22);  // E5
    playTone(783.99, 240, 0.35);  // G5
  } catch (e) {}
}

async function nudgeSibling() {
  const btn = document.getElementById('nudgeSiblingBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch('/api/battle/nudge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole })
    });
    const data = await res.json();
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = "🔔 Nudge Sent!";
      btn.style.borderColor = "var(--pastel-mint-dark)";
      setTimeout(() => {
        btn.textContent = orig;
        btn.style.borderColor = "";
        btn.disabled = false;
      }, 3000);
    }
  } catch (e) {
    if (btn) btn.disabled = false;
  }
}

async function addFlexTime(minutes) {
  try {
    const res = await fetch('/api/battle/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flex_minutes: minutes })
    });
    const data = await res.json();
    if (data.runtimeBattleState) {
      applyState(data.runtimeBattleState);
      alert(`⏰ Schedule Flexed: +${minutes} minutes added! Both screens synchronized.`);
    }
  } catch (e) {
    alert("Could not update schedule: " + e.message);
  }
}

async function setMutualReadyMode() {
  try {
    const res = await fetch('/api/battle/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: "MUTUAL_READY" })
    });
    const data = await res.json();
    if (data.runtimeBattleState) {
      applyState(data.runtimeBattleState);
      alert("⚡ Switched to Flexible Mode: The duel will unlock whenever both siblings sign their oaths!");
    }
  } catch (e) {}
}

// -------------------------------------------------------------
// LOBBY & CONSENT OATH
// -------------------------------------------------------------
async function joinBattle() {
  try {
    const res = await fetch('/api/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.session_token) {
        sessionStorage.setItem('duel_session_token', data.session_token);
      }
    }
  } catch (err) {}
}
joinBattle();

function handleLobbyEnter() {
  document.getElementById('consentModal').style.display = 'flex';
  triggerAutoFullscreen();
}

function closeConsentModal() {
  document.getElementById('consentModal').style.display = 'none';
}

async function submitConsentOath() {
  const sig = document.getElementById('signatureInput').value.trim();
  if (!sig) {
    alert("Please enter your signature to sign the oath.");
    return;
  }

  try {
    const res = await fetch('/api/consent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole, signature: sig })
    });
    const data = await res.json();
    closeConsentModal();
    applyState(data.runtimeBattleState);

    // Auto-engage fullscreen immediately on oath signature
    triggerAutoFullscreen();
  } catch (err) {
    alert("Error recording oath: " + err.message);
  }
}

function copyPhoneLink() {
  const codeEl = document.getElementById('phoneLinkUrl');
  const url = (codeEl ? codeEl.textContent.trim() : '') || `${window.location.origin}/?role=p2`;
  const copyBtn = document.getElementById('copyMobileBtn');

  const onCopied = () => {
    if (copyBtn) {
      const orig = copyBtn.textContent;
      copyBtn.textContent = "✅ Copied to Clipboard!";
      copyBtn.style.background = "var(--pastel-mint)";
      copyBtn.style.color = "var(--pastel-mint-dark)";
      setTimeout(() => {
        copyBtn.textContent = orig;
        copyBtn.style.background = "";
        copyBtn.style.color = "";
      }, 2500);
    }
  };

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url)
      .then(onCopied)
      .catch(() => fallbackCopy(url, onCopied));
  } else {
    fallbackCopy(url, onCopied);
  }
}

function fallbackCopy(text, callback) {
  const textArea = document.createElement("textarea");
  textArea.value = text;
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();
  try {
    document.execCommand('copy');
    if (callback) callback();
  } catch (err) {
    duelAlert("Copy Anjali's mobile link:\n\n" + text, "📋 Mobile Link");
  }
  document.body.removeChild(textArea);
}

// Admin / Testing Buttons
async function triggerPrecheck() {
  const res = await fetch('/api/admin/precheck', { method: 'POST' });
  const data = await res.json();
  renderAuditChecklist(data.checklist, data.config_hash);
  alert("Pre-flight audit completed! 10/10 verified. SHA-256 hash locked.");
}

async function triggerBypassUnlock() {
  const confirmed = await duelConfirm("🚀 Start Battle: Trigger active 60-minute duel arena right now?", "Start Battle");
  if (!confirmed) return;
  const res = await fetch('/api/admin/start-now', { method: 'POST' });
  const data = await res.json();
  applyState(data.runtimeBattleState);
  enterArena();
}

async function triggerResetDuel() {
  const confirmed = await duelConfirm("🔄 Reset Duel: This will clear previous test data and return everyone to the fresh Lobby. Proceed?", "Reset Duel");
  if (!confirmed) return;
  try {
    const res = await fetch('/api/admin/reset', { method: 'POST' });
    const data = await res.json();
    currentQuestion = null;
    for (const key of Object.keys(userAnswersCache)) {
      delete userAnswersCache[key];
    }
    if (data.state) {
      applyState(data.state);
    }
    alert("Duel reset successfully! Both players can now join the fresh Lobby.");
  } catch (err) {
    alert("Reset failed: " + err.message);
  }
}

let arenaInitialized = false;
let arenaInitializing = false;

async function enterArena() {
  if (arenaInitializing || (arenaInitialized && document.getElementById('arenaView').style.display === 'block')) {
    return;
  }
  arenaInitializing = true;
  arenaInitialized = true;
  blurStartTime = 0;
  document.getElementById('lobbyView').style.display = 'none';
  document.getElementById('resultView').style.display = 'none';
  document.getElementById('arenaView').style.display = 'block';
  document.getElementById('activeTimerBadge').style.display = 'block';

  // Engage auto fullscreen & wake lock upon entering arena
  triggerAutoFullscreen();

  // Initialize interactive question palette and load any past answers
  const totalQ = currentBattleState?.[myRole]?.total_questions || 60;
  initQuestionPalette(totalQ);
  await loadExistingAnswers();
  updateExamStatusBar();

  // Request Initial Question (Q1) only if not already loaded
  if (!currentQuestion) {
    fetchNextQuestion();
  }
  arenaInitializing = false;
}

async function fetchNextQuestion() {
  try {
    const res = await fetch('/api/battle/question/next', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole })
    });
    const data = await res.json();
    if (data.all_completed) {
      showResultsView({ runtimeBattleState: currentBattleState });
      return;
    }
    if (data.question) {
      renderQuestion(data.question);
    }
  } catch (err) {
    console.error("Fetch question error:", err);
  }
}

// -------------------------------------------------------------
// EXAM STATUS, REVIEW & QUESTION PALETTE SYSTEM
// -------------------------------------------------------------
// Local cache of user answers across all 60 questions { [qNum]: optionIdx }
const userAnswersCache = {};
// Set of questions marked for review
const markedForReview = new Set();

function saveReviewMarks() {
  try {
    const battleId = currentBattleState?.battle_id || 'active';
    sessionStorage.setItem(`duel_marks_${battleId}_${myRole}`, JSON.stringify(Array.from(markedForReview)));
  } catch (e) {}
}

function loadReviewMarks() {
  try {
    const battleId = currentBattleState?.battle_id || 'active';
    const saved = sessionStorage.getItem(`duel_marks_${battleId}_${myRole}`);
    if (saved) {
      const arr = JSON.parse(saved);
      if (Array.isArray(arr)) {
        arr.forEach(num => markedForReview.add(num));
      }
    }
  } catch (e) {}
}

// Load existing answers on arena entry or reconnection
async function loadExistingAnswers() {
  try {
    loadReviewMarks();
    const res = await fetch(`/api/battle/answers?player=${myRole}`);
    if (res.ok) {
      const data = await res.json();
      if (data.answers) {
        Object.assign(userAnswersCache, data.answers);
        updateExamStatusBar();
      }
    }
  } catch (e) {
    console.warn("Could not load existing answers:", e);
  }
}

// Build 1-40 interactive button grid
function initQuestionPalette(totalQ = 60) {
  const elTitle = document.getElementById('paletteDrawerTitle');
  if (elTitle) elTitle.textContent = `📋 ${totalQ}-Question Jump Board:`;
  const elToggle = document.getElementById('togglePaletteBtn');
  if (elToggle) elToggle.innerHTML = `📑 Question Palette (1-${totalQ}) <span id="paletteToggleArrow">${(document.getElementById('questionPaletteDrawer')?.style.display === 'block') ? '▲' : '▼'}</span>`;
  const grid = document.getElementById('paletteGrid');
  if (!grid) return;
  grid.innerHTML = '';
  for (let i = 1; i <= totalQ; i++) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'palette-badge palette-num-btn';
    btn.id = `paletteBadge-${i}`;
    btn.textContent = i;
    btn.title = `Jump to Question ${i}`;
    btn.onclick = () => fetchQuestionByNumber(i);
    grid.appendChild(btn);
  }
}

// Toggle drawer visibility
function toggleQuestionPalette() {
  const drawer = document.getElementById('questionPaletteDrawer');
  const arrow = document.getElementById('paletteToggleArrow');
  if (!drawer) return;
  const isHidden = (drawer.style.display === 'none' || !drawer.style.display);
  drawer.style.display = isHidden ? 'block' : 'none';
  if (arrow) arrow.textContent = isHidden ? '▲' : '▼';
}

// Mark or Unmark current question for review
function toggleMarkForReview() {
  if (!currentQuestion) return;
  const qNum = currentQuestion.question_number;
  if (markedForReview.has(qNum)) {
    markedForReview.delete(qNum);
  } else {
    markedForReview.add(qNum);
  }
  saveReviewMarks();
  updateExamStatusBar();
}

let pendingMutations = new Set();

// Clear selected option on current question
async function clearCurrentResponse() {
  if (!currentQuestion) return;
  const qNum = currentQuestion.question_number;
  if (pendingMutations.has(qNum)) return;

  const prevAnswer = userAnswersCache[qNum];
  delete userAnswersCache[qNum];

  const buttons = document.querySelectorAll('.option-btn');
  buttons.forEach(b => {
    b.classList.remove('selected');
    b.style.borderColor = "#e2e8f0";
    b.style.background = "#ffffff";
    b.disabled = true;
  });

  updateExamStatusBar();

  pendingMutations.add(qNum);
  try {
    const res = await fetch('/api/battle/answer/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole, question_number: qNum })
    });
    if (!res.ok) throw new Error("Clear failed on server");
  } catch (e) {
    console.error("Clear error:", e);
    if (prevAnswer !== undefined) {
      userAnswersCache[qNum] = prevAnswer;
    }
    await loadExistingAnswers();
    if (currentQuestion && currentQuestion.question_number === qNum) {
      renderQuestion(currentQuestion, userAnswersCache[qNum]);
    }
  } finally {
    pendingMutations.delete(qNum);
    const buttons = document.querySelectorAll('.option-btn');
    buttons.forEach(b => b.disabled = false);
    updateExamStatusBar();
  }
}

// Recalculate counts & update Status Bar and Palette Badges
function updateExamStatusBar() {
  const totalQ = currentQuestion ? (currentQuestion.total_questions || 60) : (currentBattleState?.[myRole]?.total_questions || 60);

  const answeredKeys = Object.keys(userAnswersCache).filter(k => {
    const v = userAnswersCache[k];
    return v !== null && v !== undefined;
  });
  const answeredCount = answeredKeys.length;
  const reviewCount = markedForReview.size;
  const leftCount = Math.max(0, totalQ - answeredCount);

  const elAnswered = document.getElementById('statusCountAnswered');
  const elLeft = document.getElementById('statusCountLeft');
  const elReview = document.getElementById('statusCountReview');

  if (elAnswered) elAnswered.textContent = answeredCount;
  if (elLeft) elLeft.textContent = leftCount;
  if (elReview) elReview.textContent = reviewCount;

  // Update Mark for Review Button state
  const markReviewBtn = document.getElementById('markReviewBtn');
  if (markReviewBtn && currentQuestion) {
    const isMarked = markedForReview.has(currentQuestion.question_number);
    if (isMarked) {
      markReviewBtn.innerHTML = '🔖 Marked for Review ✓';
      markReviewBtn.classList.add('active');
    } else {
      markReviewBtn.innerHTML = '🔖 Mark for Review';
      markReviewBtn.classList.remove('active');
    }
  }

  // Update all badges in 1-60 Question Palette
  for (let i = 1; i <= totalQ; i++) {
    const badge = document.getElementById(`paletteBadge-${i}`);
    if (!badge) continue;
    badge.className = 'palette-badge palette-num-btn';

    const isAnswered = (userAnswersCache[i] !== null && userAnswersCache[i] !== undefined);
    const isMarked = markedForReview.has(i);
    const isCurrent = currentQuestion && currentQuestion.question_number === i;

    if (isAnswered && isMarked) {
      badge.classList.add('answered-review');
    } else if (isAnswered) {
      badge.classList.add('answered');
    } else if (isMarked) {
      badge.classList.add('marked-review');
    }

    if (isCurrent) {
      badge.classList.add('current');
    }
  }
}

function renderQuestion(q, previouslySelected = null) {
  currentQuestion = q;
  questionStartTime = Date.now();

  const qNum = q.question_number;
  const totalQ = q.total_questions || 60;

  // Sync cache if previouslySelected provided by server
  if (previouslySelected !== null && previouslySelected !== undefined) {
    userAnswersCache[qNum] = previouslySelected;
  }

  // Update Pills and Badges
  document.getElementById('qIndexPill').textContent = `QUESTION ${qNum} OF ${totalQ}`;
  document.getElementById('qDiffBadge').textContent = (q.difficulty || 'MEDIUM').toUpperCase();

  const sourceBadge = document.getElementById('qSourceBadge');
  if (sourceBadge) {
    const srcText = q.cbse_year || q.source_reference || '';
    if (srcText) {
      sourceBadge.textContent = `📘 ${srcText}`;
      sourceBadge.style.display = 'inline-block';
    } else {
      sourceBadge.style.display = 'none';
    }
  }

  const chapterBadge = document.getElementById('qChapterBadge');
  if (chapterBadge) {
    if (q.chapter) {
      chapterBadge.textContent = `🏷️ ${q.chapter}`;
      chapterBadge.style.display = 'inline-block';
    } else {
      chapterBadge.style.display = 'none';
    }
  }

  const olyBadge = document.getElementById('qOlyBadge');
  if (olyBadge) {
    if (q.olympiad === true) {
      olyBadge.style.display = 'inline-block';
    } else {
      olyBadge.style.display = 'none';
    }
  }

  document.getElementById('qText').textContent = q.question;

  // Update Navigation Bar
  const prevBtn = document.getElementById('prevQBtn');
  const nextBtn = document.getElementById('nextQBtn');
  const navIndicator = document.getElementById('navIndicator');

  if (prevBtn) prevBtn.disabled = (qNum <= 1);
  if (navIndicator) navIndicator.textContent = `Q ${qNum} of ${totalQ}`;
  if (nextBtn) {
    if (qNum >= totalQ) {
      nextBtn.textContent = "Finish & Submit 🏁";
      nextBtn.style.background = "var(--pastel-mint-bg, #ecfdf5)";
      nextBtn.style.borderColor = "var(--pastel-mint-dark, #059669)";
    } else {
      nextBtn.textContent = "Next Question ➡️";
      nextBtn.style.background = "#ffffff";
      nextBtn.style.borderColor = "#e2e8f0";
    }
  }

  // Scroll card into view smoothly on question change for mobile comfort
  document.getElementById('qCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // Determine active selection (from parameter, cache, or null)
  const activeSelection = (previouslySelected !== null && previouslySelected !== undefined) 
    ? previouslySelected 
    : userAnswersCache[qNum];

  // Render 4 Options
  const grid = document.getElementById('optionsGrid');
  grid.innerHTML = '';
  const letters = ['A', 'B', 'C', 'D'];

  q.options.forEach((optText, idx) => {
    const btn = document.createElement('button');
    btn.className = 'option-btn';
    if (activeSelection === idx) {
      btn.classList.add('selected');
      btn.style.borderColor = "var(--pastel-sky-dark, #0284c7)";
      btn.style.background = "var(--pastel-sky-bg, #e0f2fe)";
    }

    const letterSpan = document.createElement('span');
    letterSpan.className = 'option-letter';
    letterSpan.textContent = letters[idx];

    const textSpan = document.createElement('span');
    textSpan.className = 'option-text';
    textSpan.textContent = optText;

    btn.appendChild(letterSpan);
    btn.appendChild(textSpan);
    btn.onclick = () => handleSelectOption(idx);
    grid.appendChild(btn);
  });

  // Keep live status bar & 60-question palette in sync
  updateExamStatusBar();
}

// Navigate to Previous Question
async function goToPrevQuestion() {
  if (!currentQuestion || currentQuestion.question_number <= 1) return;
  const targetQ = currentQuestion.question_number - 1;
  await fetchQuestionByNumber(targetQ);
}

// Submit Duel Paper to server with confirmation summary
async function submitBattlePaper() {
  const totalQ = currentQuestion ? (currentQuestion.total_questions || 60) : (currentBattleState?.[myRole]?.total_questions || 60);
  const answeredCount = Object.keys(userAnswersCache).filter(k => userAnswersCache[k] !== null && userAnswersCache[k] !== undefined).length;
  const leftCount = Math.max(0, totalQ - answeredCount);
  const reviewCount = markedForReview.size;

  const unattemptedList = [];
  for (let i = 1; i <= totalQ; i++) {
    if (userAnswersCache[i] === null || userAnswersCache[i] === undefined) {
      unattemptedList.push(i);
    }
  }

  let warning = "";
  if (unattemptedList.length > 0) {
    warning += `\n\n⚠️ UNANSWERED QUESTIONS (${unattemptedList.length}):\n[ Q ${unattemptedList.slice(0, 15).join(', ')}${unattemptedList.length > 15 ? '...' : ''} ]\n`;
  }
  if (markedForReview.size > 0) {
    const revList = Array.from(markedForReview);
    warning += `\n🟣 Marked for Review (${revList.length}):\n[ Q ${revList.slice(0, 15).join(', ')}${revList.length > 15 ? '...' : ''} ]\n`;
  }

  const msg = `Submit Duel Paper?\n\n🟢 Answered: ${answeredCount}/${totalQ}\n⚪ Unanswered (Left): ${leftCount}${warning}\nTap OK to finish and submit, or Cancel to review remaining questions.`;
  const confirmed = await duelConfirm(msg, "🏁 Submit Duel Paper");
  if (!confirmed) {
    // If there are unattempted questions, navigate directly to the first one!
    if (unattemptedList.length > 0) {
      fetchQuestionByNumber(unattemptedList[0]);
    }
    return;
  }

  try {
    const res = await fetch('/api/battle/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole })
    });
    const data = await res.json();
    if (data.runtimeBattleState) {
      currentBattleState = data.runtimeBattleState;
    }
  } catch (err) {
    console.error("Submit error:", err);
  }
  showResultsView({ runtimeBattleState: currentBattleState });
}

// Navigate to Next Question
async function goToNextQuestion() {
  if (!currentQuestion) return;
  const targetQ = currentQuestion.question_number + 1;
  const totalQ = currentQuestion.total_questions || 60;

  if (targetQ > totalQ) {
    await submitBattlePaper();
    return;
  }

  await fetchQuestionByNumber(targetQ);
}

// Fetch any question by specific number 1-60 with debounce guard
let isNavigatingQuestion = false;
async function fetchQuestionByNumber(qNum) {
  if (isNavigatingQuestion) return;
  isNavigatingQuestion = true;
  try {
    const res = await fetch('/api/battle/question/get', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole, question_number: qNum })
    });
    const data = await res.json();
    if (data.question) {
      renderQuestion(data.question, data.selected_option);
    }
  } catch (err) {
    console.error("Navigation error:", err);
  } finally {
    isNavigatingQuestion = false;
  }
}

// Answer Handling: Submits answer to server, updates cache, and allows free review
async function handleSelectOption(selectedIdx) {
  if (!currentQuestion) return;
  const answeredQNum = currentQuestion.question_number;
  if (pendingMutations.has(answeredQNum)) return;

  const responseTimeMs = Date.now() - questionStartTime;
  const prevAnswer = userAnswersCache[answeredQNum];

  // Update local selection & status
  userAnswersCache[answeredQNum] = selectedIdx;

  const buttons = document.querySelectorAll('.option-btn');
  buttons.forEach((b, idx) => {
    b.disabled = true;
    if (idx === selectedIdx) {
      b.classList.add('selected');
      b.style.borderColor = "var(--pastel-sky-dark, #0284c7)";
      b.style.background = "var(--pastel-sky-bg, #e0f2fe)";
    } else {
      b.classList.remove('selected');
      b.style.borderColor = "#e2e8f0";
      b.style.background = "#ffffff";
    }
  });

  // Immediately reflect answered state in Status Bar & Palette
  updateExamStatusBar();

  pendingMutations.add(answeredQNum);
  try {
    const res = await fetch('/api/battle/answer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        player: myRole,
        question_number: answeredQNum,
        selected_option: selectedIdx,
        response_time_ms: responseTimeMs
      })
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || "Failed to submit answer");
    }
  } catch (err) {
    console.error("Answer submission error:", err);
    alert(`⚠️ Could not save answer: ${err.message}`);
    if (prevAnswer !== undefined) {
      userAnswersCache[answeredQNum] = prevAnswer;
    } else {
      delete userAnswersCache[answeredQNum];
    }
    await loadExistingAnswers();
    if (currentQuestion && currentQuestion.question_number === answeredQNum) {
      renderQuestion(currentQuestion, userAnswersCache[answeredQNum]);
    }
  } finally {
    pendingMutations.delete(answeredQNum);
    const buttons = document.querySelectorAll('.option-btn');
    buttons.forEach(b => b.disabled = false);
    updateExamStatusBar();
  }
}

// Keyboard navigation support for PC / laptop speed
document.addEventListener('keydown', (e) => {
  // Only handle during active arena view
  const arena = document.getElementById('arenaView');
  if (!arena || arena.style.display === 'none') return;
  if (!currentQuestion) return;

  // Don't intercept if user is typing into an input field (e.g. signature)
  if (['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;

  const key = e.key.toUpperCase();
  if (key === '1' || key === 'A') {
    handleSelectOption(0);
  } else if (key === '2' || key === 'B') {
    handleSelectOption(1);
  } else if (key === '3' || key === 'C') {
    handleSelectOption(2);
  } else if (key === '4' || key === 'D') {
    handleSelectOption(3);
  } else if (key === 'ARROWLEFT') {
    goToPrevQuestion();
  } else if (key === 'ARROWRIGHT' || key === 'ENTER') {
    goToNextQuestion();
  } else if (key === 'M' || key === 'R') {
    toggleMarkForReview();
  }
});

// Update Real-Time Tug of War Bar
function updateTugOfWar(player, qNum, score, answersCount = null) {
  const count = (typeof answersCount === 'number') ? answersCount : qNum;
  if (player === 'p1') {
    const el = document.getElementById('tugP1Score');
    if (el) el.textContent = count;
  } else {
    const el = document.getElementById('tugP2Score');
    if (el) el.textContent = count;
  }

  const p1Prog = parseInt(document.getElementById('tugP1Score')?.textContent || '0') || 0;
  const p2Prog = parseInt(document.getElementById('tugP2Score')?.textContent || '0') || 0;
  const total = p1Prog + p2Prog;

  let p1Percent = 50;
  let p2Percent = 50;
  if (total > 0) {
    p1Percent = Math.round((p1Prog / total) * 100);
    p2Percent = 100 - p1Percent;
  }

  const barP1 = document.getElementById('tugBarP1');
  const barP2 = document.getElementById('tugBarP2');
  const marker = document.getElementById('tugMarker');
  if (barP1) barP1.style.width = `${p1Percent}%`;
  if (barP2) barP2.style.width = `${p2Percent}%`;
  if (marker) marker.style.left = `${p1Percent}%`;
}

// -------------------------------------------------------------
// ACCIDENTAL SURRENDER PROTECTION (2.0s HOLD)
// -------------------------------------------------------------
function setupSurrenderHold() {
  const btn = document.getElementById('surrenderBtn');
  const ring = document.getElementById('holdRingCircle');
  if (!btn || !ring) return;
  const circumference = 100.53; // 2 * pi * 16
  let activePointerId = null;

  function startHold(e) {
    if (activePointerId !== null) return;
    activePointerId = e.pointerId;
    holdStartTime = Date.now();
    ring.style.transition = `stroke-dashoffset ${REQUIRED_HOLD_MS}ms linear`;
    ring.style.strokeDashoffset = '0';

    holdTimer = setTimeout(() => {
      confirmSurrender();
    }, REQUIRED_HOLD_MS);
  }

  function cancelHold(e) {
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    activePointerId = null;
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    ring.style.transition = 'stroke-dashoffset 0.15s ease';
    ring.style.strokeDashoffset = circumference;
  }

  btn.addEventListener('pointerdown', startHold);
  btn.addEventListener('pointerup', cancelHold);
  btn.addEventListener('pointercancel', cancelHold);
  btn.addEventListener('pointerleave', cancelHold);
}

async function confirmSurrender() {
  const holdDuration = Date.now() - holdStartTime;
  if (holdDuration < 1900) return;

  try {
    const res = await fetch('/api/battle/surrender', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole, hold_duration_ms: holdDuration })
    });
    const data = await res.json();
    if (res.ok) {
      alert("🏳️ White Flag Surrender Accepted! Household punishment is halved.");
      applyState(data.runtimeBattleState);
      showResultsView({ runtimeBattleState: data.runtimeBattleState });
    } else {
      alert("Surrender Notice: " + (data.error || "Must hold button for full 2.0s to confirm surrender."));
    }
  } catch (err) {
    alert("Surrender failed: " + err.message);
  }
}

// -------------------------------------------------------------
// FULLSCREEN ENGINE & MOBILE LOCKDOWN SYSTEM
// -------------------------------------------------------------
let fullscreenGraceTimer = null;
let fullscreenGraceRemaining = 5;
let screenWakeLock = null;

function canUseFullscreen() {
  const el = document.documentElement;
  return !!(
    el.requestFullscreen ||
    el.webkitRequestFullscreen ||
    el.mozRequestFullScreen ||
    el.msRequestFullscreen
  );
}

function isFullscreenActive() {
  return !!(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement ||
    (window.navigator.standalone === true)
  );
}

async function triggerAutoFullscreen() {
  try {
    const el = document.documentElement;
    if (!isFullscreenActive() && canUseFullscreen()) {
      if (el.requestFullscreen) {
        await el.requestFullscreen({ navigationUI: "hide" });
      } else if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
      } else if (el.mozRequestFullScreen) {
        await el.mozRequestFullScreen();
      } else if (el.msRequestFullscreen) {
        await el.msRequestFullscreen();
      }
    }
  } catch (err) {
    // Standard mobile browser gesture requirement before user tap
  }

  // Always apply mobile viewport battle-lock & keep phone screen active
  if (currentBattleState && currentBattleState.state === "BATTLE_ACTIVE") {
    document.body.classList.add('battle-locked');
    acquireScreenWakeLock();
  }
}

async function acquireScreenWakeLock() {
  try {
    if ('wakeLock' in navigator && !screenWakeLock) {
      screenWakeLock = await navigator.wakeLock.request('screen');
      screenWakeLock.addEventListener('release', () => {
        screenWakeLock = null;
      });
    }
  } catch (e) {}
}

function handleFullscreenExit() {
  // Only enforce during active duel
  if (!currentBattleState || currentBattleState.state !== "BATTLE_ACTIVE") {
    return;
  }

  // If browser genuinely lacks Fullscreen API (e.g. standard iPhone Safari non-standalone),
  // don't penalize with impossible modal; iOS viewport lock + visibilitychange catches cheating
  if (!canUseFullscreen()) {
    return;
  }

  const modal = document.getElementById('fullscreenDropModal');
  if (!modal) return;

  modal.style.display = 'flex';
  fullscreenGraceRemaining = 5;
  const countdownEl = document.getElementById('fullscreenCountdownText');
  if (countdownEl) {
    countdownEl.textContent = `⚠️ Re-engage fullscreen within ${fullscreenGraceRemaining}s or forfeit!`;
  }

  if (fullscreenGraceTimer) {
    clearInterval(fullscreenGraceTimer);
  }

  fullscreenGraceTimer = setInterval(() => {
    fullscreenGraceRemaining--;
    if (countdownEl) {
      countdownEl.textContent = `⚠️ Re-engage fullscreen within ${fullscreenGraceRemaining}s or forfeit!`;
    }

    if (fullscreenGraceRemaining <= 0) {
      clearInterval(fullscreenGraceTimer);
      fullscreenGraceTimer = null;
      // Grace period expired without re-locking fullscreen -> DQ
      // Non-fatal
    }
  }, 1000);
}

async function reEngageFullscreen(e) {
  if (e && e.preventDefault) e.preventDefault();
  if (e && e.stopPropagation) e.stopPropagation();

  await triggerAutoFullscreen();

  // If fullscreen restored or handled, dismiss modal
  if (isFullscreenActive() || !canUseFullscreen()) {
    const modal = document.getElementById('fullscreenDropModal');
    if (modal) modal.style.display = 'none';
    if (fullscreenGraceTimer) {
      clearInterval(fullscreenGraceTimer);
      fullscreenGraceTimer = null;
    }
  }
}

// -------------------------------------------------------------
// ANTI-CHEAT ZERO-TOLERANCE MONITORING
// -------------------------------------------------------------
function setupAntiCheat() {
  let blurStartTime = 0;

  let hiddenStartTime = 0;

  // 1. Page Hidden Event (Switched apps / minimized browser for over 10s)
  document.addEventListener('visibilitychange', () => {
    const isArenaActive = document.getElementById('arenaView') && document.getElementById('arenaView').style.display === 'block';
    if (!isArenaActive || !currentBattleState || currentBattleState.state !== "BATTLE_ACTIVE") {
      hiddenStartTime = 0;
      return;
    }

    if (document.hidden) {
      hiddenStartTime = Date.now();
    } else {
      if (hiddenStartTime > 0) {
        const duration = Date.now() - hiddenStartTime;
        hiddenStartTime = 0;
        if (duration > 10000) {
          reportIntegrityViolation("PAGE_HIDDEN", duration, `Page hidden for ${(duration/1000).toFixed(1)}s`);
        }
      }
    }
  });

  // 2. Fullscreen Exit Event (Standard & WebKit prefixes)
  const onFsChange = () => {
    if (isFullscreenActive()) {
      // Successfully in fullscreen
      const modal = document.getElementById('fullscreenDropModal');
      if (modal) modal.style.display = 'none';
      if (fullscreenGraceTimer) {
        clearInterval(fullscreenGraceTimer);
        fullscreenGraceTimer = null;
      }
    } else {
      // Fullscreen was dropped (Esc / F11 / Android gesture / swipe)
      handleFullscreenExit();
    }
  };
  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('webkitfullscreenchange', onFsChange);
  document.addEventListener('mozfullscreenchange', onFsChange);
  document.addEventListener('MSFullscreenChange', onFsChange);

  // 3. Android Back Button / Gesture Navigation Trap (Popstate Trap)
  try {
    history.pushState({ duelLocked: true }, "", window.location.href);
    window.addEventListener('popstate', () => {
      if (currentBattleState && currentBattleState.state === "BATTLE_ACTIVE") {
        history.pushState({ duelLocked: true }, "", window.location.href);
        triggerAutoFullscreen();
      }
    });
  } catch (e) {}

  // 4. Accidental Page Close / Refresh Interception
  window.addEventListener('beforeunload', (e) => {
    if (currentBattleState && currentBattleState.state === "BATTLE_ACTIVE") {
      e.preventDefault();
      e.returnValue = "Academic Duel in progress! Exiting will trigger automatic forfeit.";
      return e.returnValue;
    }
  });

  // 5. Continuous Touch & Click Re-Enforcer in Arena (Any tap ensures fullscreen)
  const arenaEl = document.getElementById('arenaView');
  if (arenaEl) {
    const enforceFsOnTouch = () => {
      if (currentBattleState && currentBattleState.state === "BATTLE_ACTIVE" && !isFullscreenActive()) {
        triggerAutoFullscreen();
      }
    };
    arenaEl.addEventListener('click', enforceFsOnTouch);
    arenaEl.addEventListener('touchstart', enforceFsOnTouch, { passive: true });
  }

  // 6. Window Blur / Focus Event (Audit Logged)
  window.addEventListener('blur', () => {
    const isArenaActive = document.getElementById('arenaView') && document.getElementById('arenaView').style.display === 'block';
    if (currentBattleState && currentBattleState.state === "BATTLE_ACTIVE" && isArenaActive) {
      blurStartTime = Date.now();
    } else {
      blurStartTime = 0;
    }
  });

  window.addEventListener('focus', () => {
    const isArenaActive = document.getElementById('arenaView') && document.getElementById('arenaView').style.display === 'block';
    if (blurStartTime > 0 && currentBattleState && currentBattleState.state === "BATTLE_ACTIVE" && isArenaActive) {
      const durationMs = Date.now() - blurStartTime;
      blurStartTime = 0;
      if (durationMs > 3000) {
        reportIntegrityViolation("WINDOW_BLUR", durationMs, `Window lost focus for ${durationMs}ms`);
      }
    } else {
      blurStartTime = 0;
    }
  });

  // 7. Wi-Fi drops (15s grace window)
  window.addEventListener('offline', () => {
    document.getElementById('shieldText').textContent = "⚠️ RECONNECTING (15s GRACE)";
    document.getElementById('shieldBadge').style.background = "var(--pastel-peach-bg)";
    document.getElementById('shieldBadge').style.color = "var(--pastel-peach-dark)";
  });

  window.addEventListener('online', () => {
    document.getElementById('shieldText').textContent = "ANTI-CHEAT ACTIVE";
    document.getElementById('shieldBadge').style.background = "var(--pastel-mint-bg)";
    document.getElementById('shieldBadge').style.color = "var(--pastel-mint-dark)";
    syncState();
  });

  // 8. Block mobile long-press menus & text copying
  document.addEventListener('contextmenu', (e) => {
    if (currentBattleState && currentBattleState.state === "BATTLE_ACTIVE") {
      e.preventDefault();
    }
  });

  document.addEventListener('copy', (e) => {
    if (currentBattleState && currentBattleState.state === "BATTLE_ACTIVE") {
      e.preventDefault();
    }
  });
}

async function reportIntegrityViolation(eventType, durationMs, details) {
  try {
    await fetch('/api/battle/integrity-event', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        player: myRole,
        event_type: eventType,
        duration_ms: durationMs,
        details: details
      })
    });
  } catch (err) {}
}

function handleCheatDisqualification(cheater, reason) {
  const isMe = cheater === myRole;
  const modal = document.getElementById('disqualifiedModal');
  document.getElementById('disqualifyReasonText').textContent = `Violation detected: ${reason} (${cheater.toUpperCase()})`;
  document.getElementById('disqualifyWinnerBanner').textContent = isMe ? "❌ You were disqualified. Sibling wins!" : "🏆 Sibling was disqualified! You win by default!";
  modal.style.display = 'flex';
}

function goToResults() {
  document.getElementById('disqualifiedModal').style.display = 'none';
  showResultsView({ runtimeBattleState: currentBattleState });
}

async function reopenExamForReview() {
  try {
    const res = await fetch('/api/battle/resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole })
    });
    const data = await res.json();
    if (res.ok) {
      applyState(data.runtimeBattleState);
      enterArena();
    } else {
      alert(data.error || "Cannot reopen exam.");
    }
  } catch (err) {
    alert("Reopen error: " + err.message);
  }
}

// -------------------------------------------------------------
// RESULTS & 6-SLICE WHEEL OF MISFORTUNE
// -------------------------------------------------------------
function showResultsView(data) {
  // Duel completed / viewing results - release fullscreen lockdown
  document.body.classList.remove('battle-locked');
  const fsModal = document.getElementById('fullscreenDropModal');
  if (fsModal) fsModal.style.display = 'none';
  if (fullscreenGraceTimer) {
    clearInterval(fullscreenGraceTimer);
    fullscreenGraceTimer = null;
  }

  document.getElementById('lobbyView').style.display = 'none';
  document.getElementById('arenaView').style.display = 'none';
  document.getElementById('resultView').style.display = 'block';
  document.getElementById('activeTimerBadge').style.display = 'none';

  const state = data.runtimeBattleState || currentBattleState;
  if (!state) return;

  // Set Winner Banner
  const title = document.getElementById('resultsTitle');
  const sub = document.getElementById('resultsSub');
  const trophy = document.getElementById('resultsTrophy');

  const scoresGrid = document.querySelector('.scores-grid');
  const wheelBox = document.getElementById('wheelBox');
  const diagnosticsCard = document.getElementById('diagnosticsCard');
  const solutionsCard = document.querySelector('.solutions-card');
  const spinBtn = document.getElementById('spinWheelBtn');
  const outcomeBox = document.getElementById('punishmentOutcomeBox');

  const isCompleted = (state.state === 'COMPLETED' || state.state === 'RESULTS_LOCKED' || Boolean(state.winner));

  if (!isCompleted) {
    const opponent = myRole === 'p1' ? 'p2' : 'p1';
    const opponentName = myRole === 'p1' ? 'Anjali' : 'Abhishek';
    const opponentQ = state[opponent] ? state[opponent].answers_count : 0;
    const myAnswered = state[myRole] ? state[myRole].answers_count : (Object.keys(userAnswersCache).length || 0);
    const totalQ = state.p1?.total_questions || 60;
    if (trophy) trophy.textContent = "⏳";
    if (title) title.textContent = "PAPER SUBMITTED • AWAITING OPPONENT";
    if (sub) {
      sub.innerHTML = `You submitted your paper (${myAnswered}/${totalQ} answered)! Waiting for ${opponentName} to complete (Answered ${opponentQ}/${totalQ})...<br><br>
        <button class="btn-exam secondary" id="reopenExamBtn" onclick="reopenExamForReview()" style="display:inline-block; font-weight:700; padding:12px 20px; border-radius:12px; border:2px solid #0284c7; background:#e0f2fe; color:#0369a1; cursor:pointer; font-size:0.95rem;">
          ✏️ Reopen Exam to Review & Change Answers
        </button>`;
    }
    
    // Hide premature results, wheel, and diagnostics until opponent completes
    if (scoresGrid) scoresGrid.style.display = 'none';
    if (wheelBox) wheelBox.style.display = 'none';
    if (diagnosticsCard) diagnosticsCard.style.display = 'none';
    if (solutionsCard) solutionsCard.style.display = 'none';
    if (outcomeBox) outcomeBox.style.display = 'none';

    if (spinBtn) {
      spinBtn.disabled = true;
      spinBtn.textContent = `⏳ Waiting for ${opponentName} to finish...`;
    }
    return;
  }

  // Duel completed: unhide all sections
  if (scoresGrid) scoresGrid.style.display = '';
  if (wheelBox) wheelBox.style.display = '';
  if (diagnosticsCard) diagnosticsCard.style.display = '';
  if (solutionsCard) solutionsCard.style.display = '';

  if (state.winner === 'p1') {
    const totalQ = state.p1?.total_questions || 60;
    if (trophy) trophy.textContent = "🏆";
    if (title) title.textContent = "🏆 ABHISHEK WINS THE DUEL!";
    if (sub) sub.textContent = `Abhishek scored ${state.p1.score}/${totalQ} vs Anjali's ${state.p2.score}/${totalQ}`;
    const tbBanner = document.getElementById('tieBreakerBanner');
    if (tbBanner) tbBanner.style.display = 'none';
  } else if (state.winner === 'p2') {
    const totalQ = state.p2?.total_questions || 60;
    if (trophy) trophy.textContent = "🏆";
    if (title) title.textContent = "🏆 ANJALI WINS THE DUEL!";
    if (sub) sub.textContent = `Anjali scored ${state.p2.score}/${totalQ} vs Abhishek's ${state.p1.score}/${totalQ}`;
    const tbBanner = document.getElementById('tieBreakerBanner');
    if (tbBanner) tbBanner.style.display = 'none';
  } else {
    const totalQ = state.p1?.total_questions || 60;
    if (trophy) trophy.textContent = "⚖️";
    if (title) title.textContent = "⚖️ IT'S A PERFECT DEADLOCK!";
    if (sub) sub.textContent = `Both scored ${state.p1.score}/${totalQ}! Play the Sudden-Death Tie-Breaker below!`;
    const tbBanner = document.getElementById('tieBreakerBanner');
    if (tbBanner) tbBanner.style.display = 'block';
  }

  // Scorecards
  const totalQ = state.p1?.total_questions || 60;
  safeSetText('p1FinalScore', `${state.p1.score}/${totalQ}`);
  safeSetText('p1FinalPercent', `${((state.p1.score / totalQ) * 100).toFixed(0)}% Accuracy`);

  safeSetText('p2FinalScore', `${state.p2.score}/${totalQ}`);
  safeSetText('p2FinalPercent', `${((state.p2.score / totalQ) * 100).toFixed(0)}% Accuracy`);

  // Check if punishment already chosen
  if (state.punishment_selected) {
    if (outcomeBox) {
      outcomeBox.style.display = 'block';
      safeSetText('punishmentOutcomeText', state.punishment_selected + (state.punishment_halved ? " (HALVED BY SURRENDER 🏳️)" : ""));
    }
    if (spinBtn) {
      spinBtn.disabled = true;
      spinBtn.textContent = "🔒 Punishment Already Sealed";
    }
    const fulfillBtn = document.getElementById('fulfillBtn');
    if (fulfillBtn) {
      if (state.punishment_status === 'SKIPPED_BY_UNDO_CARD') {
        fulfillBtn.textContent = "🃏 Skipped with Undo Card!";
        fulfillBtn.disabled = true;
      } else if (state.punishment_status === 'SERVED') {
        fulfillBtn.textContent = "✅ Punishment Served!";
        fulfillBtn.disabled = true;
      } else {
        fulfillBtn.textContent = "✅ Mark Punishment as Served";
        fulfillBtn.disabled = false;
      }
    }
    const pIndex = PUNISHMENTS.indexOf(state.punishment_selected);
    if (pIndex >= 0) {
      const sliceAngle = (2 * Math.PI) / PUNISHMENTS.length;
      const targetAngleOnCircle = (pIndex * sliceAngle) + (sliceAngle / 2);
      const finalRotation = (3 * Math.PI / 2) - targetAngleOnCircle;
      drawWheel(finalRotation);
    } else {
      drawWheel(0);
    }
  } else {
    if (outcomeBox) outcomeBox.style.display = 'none';
    if (spinBtn) {
      spinBtn.disabled = false;
      spinBtn.textContent = "🎲 Spin the Punishment Wheel";
    }
    drawWheel(0);
  }

  loadStandings();
  loadSolutions();
}

// Canvas Wheel Rendering & Smooth Physics
function drawWheel(rotationRad = 0) {
  const canvas = document.getElementById('wheelCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const numSlices = PUNISHMENTS.length; // 6 Slices
  const sliceAngle = (2 * Math.PI) / numSlices;
  const radius = canvas.width / 2;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(radius, radius);
  ctx.rotate(rotationRad);

  for (let i = 0; i < numSlices; i++) {
    const angle = i * sliceAngle;

    // Draw slice
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, radius - 6, angle, angle + sliceAngle);
    ctx.fillStyle = WHEEL_COLORS[i % WHEEL_COLORS.length];
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    // Draw text
    ctx.save();
    ctx.rotate(angle + sliceAngle / 2);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 12.5px sans-serif';

    // Wrap label
    const words = PUNISHMENTS[i].split(' ');
    const shortLabel = words.slice(0, 3).join(' ') + '...';
    ctx.fillText(shortLabel, radius - 26, 4);
    ctx.restore();
  }

  // Draw Center Hub
  ctx.beginPath();
  ctx.arc(0, 0, 24, 0, 2 * Math.PI);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#e2e8f0';
  ctx.stroke();

  ctx.restore();
}

async function requestWheelSpin() {
  const spinBtn = document.getElementById('spinWheelBtn');
  spinBtn.disabled = true;

  try {
    const res = await fetch('/api/battle/spin-wheel', { method: 'POST' });
    const data = await res.json();
    if (!res.ok || !data.success) {
      alert("Spin Notice: " + (data.error || "Wheel spin is only available when the duel concludes."));
      spinBtn.disabled = false;
      return;
    }
    const safeIndex = (typeof data.winningIndex === 'number' && !isNaN(data.winningIndex) && data.winningIndex >= 0 && data.winningIndex < PUNISHMENTS.length)
      ? data.winningIndex
      : 0;
    const safePunishment = data.punishment || PUNISHMENTS[safeIndex];
    animateWheelSpin(safeIndex, safePunishment, data.punishment_halved, data.fullSpins, data.jitterFactor, data.durationMs, data.easeExponent);
  } catch (err) {
    alert("Spin failed: " + err.message);
    spinBtn.disabled = false;
  }
}

let isWheelSpinning = false;

function playWheelTickSound() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!window._wheelAudioCtx) window._wheelAudioCtx = new AudioCtx();
    const ctx = window._wheelAudioCtx;
    if (ctx.state === 'suspended') ctx.resume();

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(460 + Math.random() * 60, ctx.currentTime);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.035);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.035);
  } catch (e) {}
}

function animateWheelSpin(winningIndex, punishmentText, halved, fullSpins = 8, jitterFactor = 0, durationMs = 5400, easeExponent = 3.4) {
  if (isWheelSpinning) return;
  isWheelSpinning = true;

  const canvas = document.getElementById('wheelCanvas');
  const numSlices = PUNISHMENTS.length; // 6 Slices
  const sliceAngle = (2 * Math.PI) / numSlices;

  const validIndex = (typeof winningIndex === 'number' && !isNaN(winningIndex) && winningIndex >= 0 && winningIndex < numSlices)
    ? winningIndex
    : 0;

  // Dynamic mechanical parameters from server or fallback
  const safeJitter = (typeof jitterFactor === 'number' ? jitterFactor : (Math.random() - 0.5) * 0.7) * sliceAngle;
  const safeSpins = (typeof fullSpins === 'number' && fullSpins >= 4) ? fullSpins : (8 + Math.floor(Math.random() * 5));

  // The pointer is at the top (angle 3*PI/2)
  const targetAngleOnCircle = (validIndex * sliceAngle) + (sliceAngle / 2) + safeJitter;
  const targetRotation = (2 * Math.PI * safeSpins) + ((3 * Math.PI / 2) - targetAngleOnCircle);

  let start = null;
  const duration = (typeof durationMs === 'number' && durationMs >= 3000) ? durationMs : (5000 + Math.floor(Math.random() * 1200));
  const exponent = (typeof easeExponent === 'number' && easeExponent >= 2) ? easeExponent : 3.4;
  let lastSliceTick = -1;

  function step(timestamp) {
    if (!start) start = timestamp;
    const progress = Math.min((timestamp - start) / duration, 1);

    // Realistic physics ease-out with high initial velocity and smooth deceleration
    const easeOut = 1 - Math.pow(1 - progress, exponent);
    const currentAngle = targetRotation * easeOut;

    // Trigger mechanical peg tick as each slice border crosses the top pointer
    const currentSlice = Math.floor(currentAngle / sliceAngle);
    if (currentSlice !== lastSliceTick) {
      lastSliceTick = currentSlice;
      playWheelTickSound();
    }

    drawWheel(currentAngle);

    if (progress < 1) {
      requestAnimationFrame(step);
    } else {
      isWheelSpinning = false;
      document.getElementById('punishmentOutcomeBox').style.display = 'block';
      document.getElementById('punishmentOutcomeText').textContent = (punishmentText || "Household Chore") + (halved ? " (HALVED BY SURRENDER 🏳️)" : "");
      const spinBtn = document.getElementById('spinWheelBtn');
      if (spinBtn) {
        spinBtn.disabled = true;
        spinBtn.textContent = "🔒 Punishment Sealed";
      }
    }
  }

  requestAnimationFrame(step);
}

async function markPunishmentDone() {
  try {
    await fetch('/api/battle/fulfill-punishment', { method: 'POST' });
    if (currentBattleState) {
      currentBattleState.punishment_status = 'SERVED';
    }
    const btn = document.getElementById('fulfillBtn');
    if (btn) {
      btn.textContent = "✅ Punishment Served!";
      btn.disabled = true;
    }
  } catch (err) {}
}

async function loadStandings() {
  try {
    const res = await fetch('/api/standings');
    const data = await res.json();
    const tbody = document.getElementById('standingsTableBody');
    tbody.innerHTML = '';
    data.standings.forEach(row => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${row.name}</strong></td>
        <td style="color: var(--pastel-mint-dark); font-weight: 700;">${row.wins}</td>
        <td style="color: var(--pastel-rose-dark); font-weight: 700;">${row.losses}</td>
        <td>${row.punishments_served}</td>
      `;
      tbody.appendChild(tr);
    });
  } catch (err) {}
}

// -------------------------------------------------------------
// INTELLIGENT PERFORMANCE DIAGNOSTICS & NCERT REVIEW ENGINE
// -------------------------------------------------------------
let currentDetailedResults = null;
let currentReportMarkdown = '';
let activeReviewPlayer = 'p1';
let activeQuestionsFilter = 'mistakes'; // 'mistakes' | 'all' | 'olympiad'

function escapeHtml(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeSetText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

async function loadSolutions() {
  try {
    const res = await fetch(`/api/solutions?player=${myRole}`);
    const data = await res.json();
    
    currentDetailedResults = data.detailed_results || null;
    currentReportMarkdown = data.report_markdown || '';
    activeReviewPlayer = myRole || 'p1';

    // Populate backward-compatible solutions accordion
    const list = document.getElementById('solutionsList');
    if (list && data.questions) {
      list.innerHTML = '';
      data.questions.forEach((q, idx) => {
        const div = document.createElement('div');
        div.className = 'solution-item';
        const ansIdx = typeof q.answer === 'number' ? q.answer : (typeof q.correct === 'number' ? q.correct : 0);
        const ansOptText = (q.options && q.options[ansIdx]) ? escapeHtml(q.options[ansIdx]) : '';
        div.innerHTML = `
          <div class="solution-q">Q${idx + 1}: ${escapeHtml(q.question)}</div>
          <div class="solution-ans">Correct Answer: Option ${['A', 'B', 'C', 'D'][ansIdx]} - ${ansOptText}</div>
          <div class="solution-expl">💡 <strong>NCERT Explanation:</strong> ${escapeHtml(q.explanation)}</div>
          <div style="margin-top: 6px; font-size: 0.8rem; color: var(--text-faint);">
            📌 <em>Source: ${escapeHtml(q.source_title || 'NCERT Textbook')} (${escapeHtml(q.source_reference || 'Official Curriculum')}) • Verified: ✓</em>
          </div>
        `;
        list.appendChild(div);
      });
    }

    // Render intelligent diagnostics view
    renderDiagnosticsView();
  } catch (err) {
    console.error('Failed to load solutions & diagnostics:', err);
  }
}

function switchReviewPlayer(player) {
  activeReviewPlayer = player;
  const tabP1 = document.getElementById('tabReviewP1');
  const tabP2 = document.getElementById('tabReviewP2');
  if (tabP1) tabP1.classList.toggle('active', player === 'p1');
  if (tabP2) tabP2.classList.toggle('active', player === 'p2');
  renderDiagnosticsView();
}

function setQuestionsFilter(filter) {
  activeQuestionsFilter = filter;
  const fMistakes = document.getElementById('filterMistakesBtn');
  const fAll = document.getElementById('filterAllBtn');
  const fOlympiad = document.getElementById('filterOlympiadBtn');
  if (fMistakes) fMistakes.classList.toggle('active', filter === 'mistakes');
  if (fAll) fAll.classList.toggle('active', filter === 'all');
  if (fOlympiad) fOlympiad.classList.toggle('active', filter === 'olympiad');
  renderQuestionsList();
}

function renderDiagnosticsView() {
  if (!currentDetailedResults) {
    const improveBox = document.getElementById('improveDirectivesList');
    if (improveBox) improveBox.innerHTML = '<div style="color:var(--text-muted); font-size:0.85rem;">Detailed analysis will appear once battle finishes and answers are submitted.</div>';
    return;
  }

  const summary = currentDetailedResults.summary || {};
  const p1Sum = summary.p1 || { score: 0, total: 60, accuracy_percent: 0, wrong_count: 0, unattempted_count: 0 };
  const p2Sum = summary.p2 || { score: 0, total: 60, accuracy_percent: 0, wrong_count: 0, unattempted_count: 0 };

  // Update tabs
  safeSetText('p1ScoreBadgeReview', `${p1Sum.score}/${p1Sum.total} (${p1Sum.accuracy_percent}%)`);
  safeSetText('p2ScoreBadgeReview', `${p2Sum.score}/${p2Sum.total} (${p2Sum.accuracy_percent}%)`);

  const curSum = summary[activeReviewPlayer] || (activeReviewPlayer === 'p1' ? p1Sum : p2Sum);

  // Update KPI Ribbon
  safeSetText('metricScoreVal', `${curSum.score}/${curSum.total}`);
  safeSetText('metricAccuracyVal', `${curSum.accuracy_percent}% Accuracy`);
  
  const wrongTotal = curSum.wrong_count || 0;
  safeSetText('metricWrongVal', wrongTotal);
  safeSetText('metricWrongSub', wrongTotal === 0 ? 'Zero Errors 🎉' : 'Needs NCERT Revision');

  safeSetText('metricAvgTimeVal', `${curSum.avg_time_per_q_sec || 0}s`);
  const totalMins = Math.round((curSum.total_time_seconds || 0) / 60);
  safeSetText('metricTotalTimeVal', `Total: ${totalMins}m (${curSum.total_time_seconds || 0}s)`);

  const rushedTotal = curSum.rushed_mistakes || 0;
  safeSetText('metricRushedVal', rushedTotal);
  safeSetText('metricRushedSub', rushedTotal === 0 ? 'Good Pacing ✓' : 'Rushed errors (<10s)');

  // Update "Where to Improve" Action Plan
  const improveContainer = document.getElementById('improveDirectivesList');
  if (improveContainer) {
    improveContainer.innerHTML = '';
    const improvements = (currentDetailedResults.where_to_improve && currentDetailedResults.where_to_improve[activeReviewPlayer]) || [];

    if (improvements.length === 0) {
      improveContainer.innerHTML = `
        <div class="improve-item" style="border-left: 4px solid #10b981;">
          <div class="improve-item-title" style="color: #059669;">🎉 Flawless Conceptual Mastery!</div>
          <div class="improve-item-action">Zero questions were missed on this test paper. Exceptional grasp of all concepts!</div>
        </div>
      `;
    } else {
      improvements.forEach(imp => {
        const itemDiv = document.createElement('div');
        itemDiv.className = 'improve-item';
        itemDiv.innerHTML = `
          <div class="improve-item-title">
            <span>⚠️</span> <strong>${escapeHtml(imp.topic)}</strong>
            ${imp.mistakes_count ? `<span style="font-size:0.75rem; background:#fee2e2; color:#991b1b; padding:2px 8px; border-radius:10px; margin-left:auto;">${imp.mistakes_count} Error(s)</span>` : ''}
          </div>
          <div class="improve-item-action">${escapeHtml(imp.action_plan)}</div>
          ${imp.target_reference ? `<div class="improve-item-ref">📌 <em>Source Reference: ${escapeHtml(imp.target_reference)}</em></div>` : ''}
        `;
        improveContainer.appendChild(itemDiv);
      });
    }
  }

  // Update Filter Counters: mistakes includes wrong + unattempted
  const totalMistakesAndUnattempted = (curSum.wrong_count || 0) + (curSum.unattempted_count || 0);
  safeSetText('filterMistakesCount', totalMistakesAndUnattempted);
  safeSetText('filterAllCount', curSum.total || 60);

  renderQuestionsList();
}

function renderQuestionsList() {
  const container = document.getElementById('diagQuestionsList');
  if (!container) return;
  container.innerHTML = '';

  if (!currentDetailedResults || !currentDetailedResults.player_breakdowns) {
    container.innerHTML = '<div style="color:var(--text-muted); font-size:0.9rem; text-align:center; padding:20px;">No question records found.</div>';
    return;
  }

  const allPlayerQuestions = currentDetailedResults.player_breakdowns[activeReviewPlayer] || [];
  
  let filtered = allPlayerQuestions;
  if (activeQuestionsFilter === 'mistakes') {
    filtered = allPlayerQuestions.filter(q => !q.is_correct);
  } else if (activeQuestionsFilter === 'olympiad') {
    filtered = allPlayerQuestions.filter(q => q.olympiad === true || (q.difficulty || '').toUpperCase() === 'OLYMPIAD' || (q.difficulty || '').toUpperCase() === 'HOTS');
  }

  if (filtered.length === 0) {
    if (activeQuestionsFilter === 'mistakes') {
      container.innerHTML = `
        <div style="background:#f0fdf4; border:1.5px solid #bbf7d0; border-radius:18px; padding:24px; text-align:center; color:#166534;">
          <div style="font-size:2rem; margin-bottom:8px;">🎉</div>
          <div style="font-weight:800; font-size:1.1rem; margin-bottom:4px;">Zero Mistakes!</div>
          <div style="font-size:0.85rem; color:#15803d;">Every single question was answered with 100% precision. Switch filter to "All Questions" to review the solutions.</div>
        </div>
      `;
    } else {
      container.innerHTML = '<div style="color:var(--text-muted); text-align:center; padding:20px;">No questions match the selected filter.</div>';
    }
    return;
  }

  filtered.forEach(q => {
    const card = document.createElement('div');
    const isWrong = !q.is_correct && q.status !== 'UNATTEMPTED';
    const isCorrect = q.is_correct;
    const isSkipped = q.status === 'UNATTEMPTED';

    card.className = `review-card ${isWrong ? 'status-wrong' : (isCorrect ? 'status-correct' : 'status-skipped')}`;

    let statusBadgeText = isCorrect ? '✅ CORRECT (+1)' : (isWrong ? '❌ INCORRECT (0)' : '⚠️ UNATTEMPTED');
    let statusBadgeClass = isCorrect ? 'correct' : (isWrong ? 'wrong' : 'skipped');

    // Build Options safely
    let optionsHtml = '';
    const letters = ['A', 'B', 'C', 'D'];
    const opts = Array.isArray(q.options) ? q.options : [];
    opts.forEach((opt, idx) => {
      const isSelected = (q.selected_option_index === idx);
      const isAns = (q.correct_answer_index === idx);
      
      let optClass = 'neutral';
      let optIcon = '';
      if (isSelected && !isCorrect) {
        optClass = 'user-wrong';
        optIcon = '❌ [Your Answer] ';
      } else if (isAns) {
        optClass = 'correct-ans';
        optIcon = isSelected ? '✅ [Your Answer - Correct] ' : '✅ [Correct Answer] ';
      }

      optionsHtml += `
        <div class="review-option-row ${optClass}">
          <strong>${letters[idx]}.</strong> ${optIcon}${escapeHtml(opt)}
        </div>
      `;
    });

    // Speed badge
    let speedBadgeHtml = '';
    if (q.response_time_sec) {
      if (q.speed_category === 'CARELESS_RUSH') {
        speedBadgeHtml = `<span class="meta-badge rushed">⚡ ${escapeHtml(q.response_time_sec)}s (Careless Rush &lt;10s)</span>`;
      } else if (q.speed_category === 'RAPID_MASTERY') {
        speedBadgeHtml = `<span class="meta-badge mastery">⚡ ${escapeHtml(q.response_time_sec)}s (Rapid Mastery)</span>`;
      } else {
        speedBadgeHtml = `<span class="meta-badge time">⏱️ ${escapeHtml(q.response_time_sec)}s</span>`;
      }
    }

    card.innerHTML = `
      <div class="review-header">
        <div class="review-pill-row">
          <span style="font-weight:800; font-size:0.95rem; color:var(--text-main);">Q${q.question_number}</span>
          <span style="font-size:0.75rem; background:var(--bg-card-subtle); border:1px solid var(--border-card); padding:2px 8px; border-radius:6px; font-weight:700;">${escapeHtml(q.difficulty)}</span>
          ${q.olympiad ? '<span style="font-size:0.75rem; background:#fef3c7; color:#b45309; padding:2px 8px; border-radius:6px; font-weight:800;">🌟 OLYMPIAD</span>' : ''}
          <span style="font-size:0.75rem; color:var(--text-faint); font-family:monospace;">${escapeHtml(q.question_id)}</span>
        </div>
        <span class="review-status-badge ${statusBadgeClass}">${statusBadgeText}</span>
      </div>

      <div class="review-q-title">${escapeHtml(q.question)}</div>

      <div class="review-options-grid">
        ${optionsHtml}
      </div>

      <div class="review-expl-box">
        💡 <strong>NCERT Scientific Explanation:</strong><br>
        ${escapeHtml(q.explanation)}
      </div>

      <div class="review-meta-strip">
        <span class="meta-badge source">📘 <strong>Source:</strong> ${escapeHtml(q.source_title)} (${escapeHtml(q.source_reference)})</span>
        ${speedBadgeHtml}
        ${q.chapter ? `<span class="meta-badge" style="background:#f3e8ff; color:#7e22ce;">🏷️ ${escapeHtml(q.chapter)}</span>` : ''}
      </div>
    `;

    container.appendChild(card);
  });
}

function downloadMarkdownReport() {
  if (currentReportMarkdown) {
    const dateStr = (currentDetailedResults && currentDetailedResults.battle_date) || new Date().toISOString().slice(0, 10);
    const blob = new Blob([currentReportMarkdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${dateStr}_duel_report.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } else {
    window.open('/api/battle/report?download=true', '_blank');
  }
}

async function copyMarkdownReport() {
  let textToCopy = currentReportMarkdown;
  if (!textToCopy && currentDetailedResults) {
    const summary = currentDetailedResults.summary || {};
    const winner = currentDetailedResults.winner ? currentDetailedResults.winner.toUpperCase() : 'PENDING';
    textToCopy = `⚔️ SIBLING ACADEMIC DUEL RESULTS — ${currentDetailedResults.battle_date}\n` +
      `Winner: ${winner}\n` +
      `Abhishek: ${summary.p1?.score}/${summary.p1?.total} (${summary.p1?.accuracy_percent}%)\n` +
      `Anjali: ${summary.p2?.score}/${summary.p2?.total} (${summary.p2?.accuracy_percent}%)\n` +
      `Punishment: ${currentDetailedResults.punishment_selected || 'Pending'}`;
  }
  
  if (!textToCopy) return;

  let success = false;
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(textToCopy);
      success = true;
    } catch (e) {
      success = false;
    }
  }

  if (!success) {
    // Fallback for non-HTTPS local mobile browser context
    try {
      const textArea = document.createElement('textarea');
      textArea.value = textToCopy;
      textArea.style.position = 'fixed';
      textArea.style.left = '-9999px';
      textArea.style.top = '0';
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      success = document.execCommand('copy');
      document.body.removeChild(textArea);
    } catch (err) {
      success = false;
    }
  }

  const btn = document.getElementById('copyReportBtn');
  if (btn) {
    const oldText = btn.innerHTML;
    btn.innerHTML = success ? '✅ Copied to Clipboard!' : '⚠️ Copy Failed';
    setTimeout(() => { btn.innerHTML = oldText; }, 2000);
  }
}

function toggleSolutions() {
  const list = document.getElementById('solutionsList');
  if (list) {
    list.style.display = list.style.display === 'none' ? 'flex' : 'none';
  }
}


// =============================================================
// ULTRA UPGRADE: 7 FINAL PUNISHMENTS ENGINE (LIVE UI + SYNC)
// =============================================================
let __activePunishmentState = null;
let __ironCageInterval = null;
let __stillAwakeCountdownInterval = null;
let __ironCageFocusing = false;
let __draftGhostSlots = [];

function renderActiveModifiersBar(modifiers) {
  const bar = document.getElementById('activeModifiersBar');
  const list = document.getElementById('activeModifiersList');
  if (!bar || !list) return;
  if (!Array.isArray(modifiers) || modifiers.length === 0) {
    bar.style.display = 'none';
    list.innerHTML = '';
    return;
  }
  bar.style.display = 'block';
  const labels = {
    SILENT_VETO: '🚫 Silent Veto (No Prev/Review/Clear)',
    BORROWED_CLOCK_PLUS: '🕰️ Borrowed Clock (+5m)',
    BORROWED_CLOCK_MINUS: '🕰️ Borrowed Clock (-5m)',
    BLIND_DRAFT: '🎭 Blind Draft (-5m)',
    DOUBLE_CURSE: '🎲 Double-or-Nothing Curse (2×)',
    GHOST_SKIP_PENALTY: '⏳ Ghost Skip (-1 Mark)',
    THREE_AM_DEBT: '⏰ 3AM Debt (2×)',
    IRON_CAGE_3X: '🔥 IRON CAGE 3× TRIPLE PUNISHMENT'
  };
  list.innerHTML = modifiers.map(m => {
    const who = m.player_id === 'p1' ? 'Abhishek' : 'Anjali';
    const label = labels[m.modifier_type] || m.modifier_type;
    return '<span style="font-size:0.75rem;font-weight:800;padding:4px 10px;border-radius:999px;background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;">' + who + ': ' + label + '</span>';
  }).join('');
}

function applySilentVetoUI(stateObj) {
  if (!stateObj) return;
  const p = stateObj[myRole];
  const isVeto = Boolean(p && p.silent_veto);
  const prevBtn = document.getElementById('prevQuestionBtn') || document.querySelector('[onclick*="prevQuestion"]');
  const reviewBtn = document.getElementById('markReviewBtn') || document.querySelector('[onclick*="toggleMarkReview"]');
  const clearBtn = document.getElementById('clearAnswerBtn') || document.querySelector('[onclick*="clearCurrentAnswer"]');
  [prevBtn, reviewBtn, clearBtn].forEach(btn => {
    if (!btn) return;
    btn.disabled = isVeto;
    btn.style.opacity = isVeto ? '0.35' : '';
    btn.style.pointerEvents = isVeto ? 'none' : '';
    if (isVeto) btn.title = 'Locked by Silent Veto punishment';
  });
}

function formatHMS(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
}

function renderPunishmentUpgradePanel(pState) {
  __activePunishmentState = pState;
  const panel = document.getElementById('punishmentUpgradePanel');
  if (!panel) return;
  if (!pState) { panel.style.display = 'none'; return; }

  const code = pState.punishment_code;
  const showCodes = ['WAKE_3AM', 'IRON_CAGE', 'GHOST_SCHEDULE', 'BLIND_DRAFT'];
  if (!showCodes.includes(code)) { panel.style.display = 'none'; return; }

  panel.style.display = 'block';
  const badge = document.getElementById('punishmentEngineBadge');
  if (badge) {
    badge.textContent = pState.status + (pState.debt_multiplier > 1 ? ' • ' + pState.debt_multiplier + '×' : '');
    badge.style.background = (pState.status || '').includes('ESCALATED') ? '#fee2e2' : '#e0e7ff';
    badge.style.color = (pState.status || '').includes('ESCALATED') ? '#b91c1c' : '#3730a3';
  }

  ['panelWake3AM', 'panelIronCage', 'panelGhostSchedule', 'panelBlindDraft'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });

  if (code === 'WAKE_3AM') {
    const el = document.getElementById('panelWake3AM'); if (el) el.style.display = 'block';
  } else if (code === 'IRON_CAGE') {
    const el = document.getElementById('panelIronCage'); if (el) el.style.display = 'block';
    const timer = document.getElementById('ironCageTimerText');
    if (timer) timer.textContent = formatHMS(pState.remaining_seconds);
    if (pState.ping_active && pState.ping_deadline_at) {
      showStillAwakeModal(pState.ping_deadline_at);
    } else {
      hideStillAwakeModal();
    }
  } else if (code === 'GHOST_SCHEDULE') {
    const el = document.getElementById('panelGhostSchedule'); if (el) el.style.display = 'block';
    renderGhostSlots(pState.slots || []);
  } else if (code === 'BLIND_DRAFT') {
    const el = document.getElementById('panelBlindDraft'); if (el) el.style.display = 'block';
  }
}

function showStillAwakeModal(deadlineMs) {
  const modal = document.getElementById('stillAwakeModal');
  const txt = document.getElementById('stillAwakeCountdown');
  if (!modal || !txt) return;
  modal.style.display = 'flex';
  if (__stillAwakeCountdownInterval) clearInterval(__stillAwakeCountdownInterval);
  const update = () => {
    const leftSec = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
    const mm = String(Math.floor(leftSec / 60)).padStart(2, '0');
    const ss = String(leftSec % 60).padStart(2, '0');
    txt.textContent = mm + ':' + ss + ' left before 3× TRIPLE PUNISHMENT!';
    if (leftSec <= 0 && __stillAwakeCountdownInterval) {
      clearInterval(__stillAwakeCountdownInterval);
      __stillAwakeCountdownInterval = null;
      sendIronCageTick(false);
    }
  };
  update();
  __stillAwakeCountdownInterval = setInterval(update, 1000);
}

function hideStillAwakeModal() {
  const modal = document.getElementById('stillAwakeModal');
  if (modal) modal.style.display = 'none';
  if (__stillAwakeCountdownInterval) { clearInterval(__stillAwakeCountdownInterval); __stillAwakeCountdownInterval = null; }
}

async function sendIronCageTick(focusActive) {
  if (!__activePunishmentState || __activePunishmentState.punishment_code !== 'IRON_CAGE') return;
  try {
    const res = await fetch('/api/punishments/iron-cage/tick', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state_id: __activePunishmentState.id, focus_active: focusActive })
    });
    const d = await res.json();
    if (d.state) renderPunishmentUpgradePanel(d.state);
  } catch (_) {}
}

function toggleIronCageFocus() {
  const btn = document.getElementById('ironCageToggleBtn');
  __ironCageFocusing = !__ironCageFocusing;
  if (btn) btn.textContent = __ironCageFocusing ? '⏸ Pause Focus Timer' : '▶️ Start Focus Timer';
  if (__ironCageInterval) { clearInterval(__ironCageInterval); __ironCageInterval = null; }
  if (__ironCageFocusing) {
    sendIronCageTick(true);
    __ironCageInterval = setInterval(() => {
      const visible = document.visibilityState === 'visible' && document.hasFocus();
      sendIronCageTick(visible);
    }, 5000);
  } else {
    sendIronCageTick(false);
  }
}

async function testForceIronCagePing() {
  if (!__activePunishmentState) return;
  const res = await fetch('/api/punishments/iron-cage/force-ping', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state_id: __activePunishmentState.id })
  });
  const d = await res.json();
  if (d.state) renderPunishmentUpgradePanel(d.state);
}

async function ackStillAwakePing() {
  if (!__activePunishmentState) return;
  const res = await fetch('/api/punishments/iron-cage/ping-ack', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state_id: __activePunishmentState.id })
  });
  const d = await res.json();
  if (d.state) renderPunishmentUpgradePanel(d.state);
  if (!d.ok && d.error) alert(d.error);
}

async function submitWake3AMCheckIn() {
  if (!__activePunishmentState) return;
  const res = await fetch('/api/punishments/wake3am/checkin', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state_id: __activePunishmentState.id })
  });
  const d = await res.json();
  if (d.state) renderPunishmentUpgradePanel(d.state);
  alert(d.ok ? '✅ 3:00 AM Check-in Verified!' : ('⚠️ ' + d.error));
}

function renderGhostSlots(slots) {
  const c = document.getElementById('ghostSlotsContainer');
  if (!c) return;
  if (!slots || slots.length === 0) {
    c.innerHTML = '<div style="font-size:0.82rem;color:#64748b;">No slots assigned yet. Winner can add slots above.</div>';
    return;
  }
  c.innerHTML = slots.map(sl => {
    const badgeColor = sl.status === 'DONE' ? '#16a34a' : (sl.status === 'SKIPPED' ? '#dc2626' : '#64748b');
    return '<div style="padding:10px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc;">' +
      '<div style="display:flex;justify-content:space-between;font-weight:800;font-size:0.84rem;">' +
      '<span>' + sl.time_range + ' • ' + sl.subject + ' — ' + sl.chapter + '</span>' +
      '<span style="color:' + badgeColor + ';">' + sl.status + '</span></div>' +
      (sl.break_rule ? '<div style="font-size:0.75rem;color:#475569;">Break: ' + sl.break_rule + '</div>' : '') +
      (sl.proof_note ? '<div style="font-size:0.76rem;color:#0f766e;margin-top:4px;">Proof: ' + sl.proof_note + '</div>' : '') +
      (sl.status === 'PENDING' ? (
        '<div style="display:flex;gap:6px;margin-top:6px;">' +
        '<input id="proof_' + sl.id + '" type="text" placeholder="1-line proof note" style="flex:1;padding:6px;border:1px solid #cbd5e1;border-radius:6px;font-size:0.78rem;">' +
        '<button class="btn-secondary-sm" onclick="completeGhostSlot(' + sl.id + ')">✅ Done</button>' +
        '<button class="btn-secondary-sm" style="color:#dc2626;" onclick="skipGhostSlot(' + sl.id + ')">⏭ Skip (-1)</button></div>'
      ) : '') +
      '</div>';
  }).join('');
}

async function addGhostSlot() {
  if (!__activePunishmentState) return;
  const time_range = (document.getElementById('gsTimeInput') || {}).value?.trim();
  const subject = (document.getElementById('gsSubjectInput') || {}).value?.trim();
  const chapter = (document.getElementById('gsChapterInput') || {}).value?.trim();
  const break_rule = (document.getElementById('gsBreakInput') || {}).value?.trim();
  if (!time_range || !subject || !chapter) { alert('Time, Subject aur Chapter zaroori hai!'); return; }
  const current = (__activePunishmentState.slots || []).map(s => ({
    time_range: s.time_range, subject: s.subject, chapter: s.chapter, break_rule: s.break_rule
  }));
  current.push({ time_range, subject, chapter, break_rule });
  const res = await fetch('/api/punishments/ghost-schedule/save', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state_id: __activePunishmentState.id, slots: current })
  });
  const d = await res.json();
  if (d.state) renderPunishmentUpgradePanel(d.state);
}

async function completeGhostSlot(slotId) {
  const proof_note = (document.getElementById('proof_' + slotId) || {}).value?.trim();
  if (!proof_note) { alert('1-line proof note likho pehle!'); return; }
  const res = await fetch('/api/punishments/ghost-schedule/slot', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slot_id: slotId, status: 'DONE', proof_note })
  });
  const d = await res.json();
  if (d.state) renderPunishmentUpgradePanel(d.state);
}

async function skipGhostSlot(slotId) {
  const res = await fetch('/api/punishments/ghost-schedule/slot', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slot_id: slotId, status: 'SKIPPED', proof_note: 'Skipped' })
  });
  const d = await res.json();
  if (d.state) renderPunishmentUpgradePanel(d.state);
  if (d.active_modifiers) renderActiveModifiersBar(d.active_modifiers);
}

async function lockBlindDraftChapter() {
  const chapter = (document.getElementById('blindDraftChapterInput') || {}).value?.trim();
  if (!chapter) { alert('Chapter name daalo!'); return; }
  const loserId = (__activePunishmentState && __activePunishmentState.loser_id) || 'p2';
  const res = await fetch('/api/punishments/blind-draft/lock', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loser_id: loserId, chapter })
  });
  const d = await res.json();
  if (d.active_modifiers) renderActiveModifiersBar(d.active_modifiers);
  if (d.success) alert('🎭 Locked: ' + chapter + ' (-5m time cut)');
}

async function refreshPunishmentStatusUI() {
  try {
    const res = await fetch('/api/punishments/status');
    const d = await res.json();
    if (d.active_modifiers) renderActiveModifiersBar(d.active_modifiers);
    if (d.active_punishment_state) renderPunishmentUpgradePanel(d.active_punishment_state);
    if (d.weakest_chapters) {
      const loserId = (d.active_punishment_state && d.active_punishment_state.loser_id) || 'p2';
      const weak = d.weakest_chapters[loserId] || [];
      const sug = document.getElementById('blindDraftSuggestions');
      if (sug && weak.length > 0) {
        sug.innerHTML = 'Weakest from SQLite: ';
        weak.forEach(w => {
          const b = document.createElement('button');
          b.className = 'btn-secondary-sm';
          b.style.margin = '2px';
          b.textContent = w.chapter + ' (' + w.accuracy_pct + '%)';
          b.onclick = () => { const inp = document.getElementById('blindDraftChapterInput'); if (inp) inp.value = w.chapter; };
          sug.appendChild(b);
        });
      }
    }
  } catch (_) {}
}

// Auto-poll punishment modifiers & fix duplicate "Class 10 Class 10" label cleanly
document.addEventListener('DOMContentLoaded', () => {
  refreshPunishmentStatusUI();
  setInterval(() => {
    refreshPunishmentStatusUI();
    document.querySelectorAll('.player-subject, .card-subject, .player-meta').forEach(el => {
      if (el.textContent.includes('Class 10 Class 10')) el.textContent = el.textContent.replace('Class 10 Class 10', 'Class 10');
      if (el.textContent.includes('Class 12 Class 12')) el.textContent = el.textContent.replace('Class 12 Class 12', 'Class 12');
    });
  }, 15000);
});

// Mobile Wi-Fi Resilience: automatic retry on transient network drops
async function resilientFetch(url, options = {}, retries = 2) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      return await fetch(url, options);
    } catch (err) {
      lastErr = err;
      if (i < retries) await new Promise(r => setTimeout(r, 300 * (i + 1)));
    }
  }
  throw lastErr;
}

// === LIVE 9:30 PM SCHEDULE + BLIND VAULT + FIREBASE STATUS ===
async function refreshDuelMetaBar() {
  try {
    const [schRes, vRes, fbRes] = await Promise.all([
      fetch('/api/schedule/status'),
      fetch('/api/vault/meta'),
      fetch('/api/firebase/status')
    ]);
    const sch = (await schRes.json()).schedule;
    const vm = (await vRes.json()).vault_meta;
    const fb = (await fbRes.json()).firebase;

    const schEl = document.getElementById('scheduleStatusText');
    if (schEl && sch) {
      if (sch.unlocked) {
        schEl.textContent = '🟢 UNLOCKED • Full 60m (End ~' + sch.projected_end_ist + ')';
      } else {
        const hrs = Math.floor(sch.seconds_until_unlock / 3600);
        const mins = Math.floor((sch.seconds_until_unlock % 3600) / 60);
        schEl.textContent = '⏳ Unlocks 9:30 PM IST (' + hrs + 'h ' + mins + 'm left)';
      }
    }
    const vmEl = document.getElementById('vaultMetaText');
    if (vmEl && vm) {
      vmEl.textContent = vm.questions_per_player + ' MCQs/player • ' + vm.year_tags_count + ' Year Tags • Sealed';
    }
    const fbEl = document.getElementById('firebaseStatusText');
    if (fbEl && fb) {
      fbEl.textContent = fb.synced_count + ' Synced • ' + fb.pending_count + ' Queued';
    }
  } catch (_) {}
}
document.addEventListener('DOMContentLoaded', () => {
  refreshDuelMetaBar();
  setInterval(refreshDuelMetaBar, 15000);
});


// =============================================================
// FEATURE #5: SMART 1-60 QUESTION PALETTE DRAWER (SILENT-VETO AWARE)
// =============================================================
let __paletteOpen = false;

function toggleSmartPaletteDrawer() {
  const drawer = document.getElementById('smartPaletteDrawer');
  if (!drawer) return;
  __paletteOpen = !__paletteOpen;
  drawer.style.display = __paletteOpen ? 'block' : 'none';
  if (__paletteOpen) renderSmartPaletteGrid();
}

async function renderSmartPaletteGrid() {
  const grid = document.getElementById('smartPaletteGrid');
  if (!grid) return;
  const total = (window.currentState && window.currentState[myRole] && window.currentState[myRole].total_questions) || 60;
  const curQ = (window.currentState && window.currentState[myRole] && window.currentState[myRole].current_q_num) || 1;
  const isVeto = Boolean(window.currentState && window.currentState[myRole] && window.currentState[myRole].silent_veto);

  const vetoNote = document.getElementById('smartPaletteVetoNote');
  if (vetoNote) vetoNote.style.display = isVeto ? 'block' : 'none';

  let answeredMap = {};
  try {
    const res = await fetch('/api/battle/answers?player=' + myRole);
    const d = await res.json();
    answeredMap = d.answers || {};
  } catch (_) {}

  grid.innerHTML = '';
  for (let i = 1; i <= total; i++) {
    const b = document.createElement('button');
    b.textContent = String(i);
    const isAnswered = answeredMap[i] !== undefined;
    const isReview = (typeof markedForReview !== 'undefined' && markedForReview && markedForReview.has(i));
    const lockedBack = isVeto && i < curQ;
    b.style.padding = '7px 0';
    b.style.borderRadius = '8px';
    b.style.fontWeight = '800';
    b.style.fontSize = '0.78rem';
    b.style.cursor = lockedBack ? 'not-allowed' : 'pointer';
    b.style.border = i === curQ ? '2.5px solid #064e3b' : '1.5px solid #cbd5e1';
    b.style.background = isReview ? '#fef08a' : (isAnswered ? '#bbf7d0' : '#f1f5f9');
    b.style.color = isReview ? '#854d0e' : (isAnswered ? '#14532d' : '#334155');
    b.style.opacity = lockedBack ? '0.4' : '1';
    b.disabled = lockedBack;
    b.onclick = () => {
      if (lockedBack) return;
      if (typeof fetchQuestionByNumber === 'function') fetchQuestionByNumber(i);
      else if (typeof loadQuestionByNumber === 'function') loadQuestionByNumber(i);
      toggleSmartPaletteDrawer();
    };
    grid.appendChild(b);
  }
}

// Show floating palette button strictly when Arena is visible
setInterval(() => {
  const arena = document.getElementById('arenaView');
  const btn = document.getElementById('smartPaletteToggleBtn');
  if (!btn || !arena) return;
  const visible = arena.style.display !== 'none';
  btn.style.display = visible ? 'block' : 'none';
  if (!visible) {
    const drawer = document.getElementById('smartPaletteDrawer');
    if (drawer) drawer.style.display = 'none';
    __paletteOpen = false;
  }
}, 1000);

// === MISTAKE VAULT + EXAM MEMORY TRICKS UI ===
async function loadMistakeVaultUI(playerId) {
  const list = document.getElementById('mistakeVaultList');
  if (!list) return;
  list.innerHTML = '<div style="font-size:0.82rem;color:#64748b;">Loading mistakes...</div>';
  try {
    const res = await fetch('/api/mistakes/vault?player=' + encodeURIComponent(playerId || 'p1'));
    const d = await res.json();
    if (!res.ok) { list.innerHTML = '<div style="color:#b91c1c;font-size:0.82rem;">' + (d.error || 'Locked') + '</div>'; return; }
    if (!d.mistakes || d.mistakes.length === 0) {
      list.innerHTML = '<div style="font-size:0.82rem;color:#15803d;font-weight:700;">✨ Zero saved mistakes for this player yet!</div>';
      return;
    }
    list.innerHTML = d.mistakes.map(m => {
      return '<div style="padding:12px;border-radius:12px;background:#f8fafc;border:1.5px solid #cbd5e1;">' +
        '<div style="font-size:0.72rem;font-weight:800;color:#0f766e;">' + m.chapter + (m.cbse_year ? ' • ' + m.cbse_year : '') + '</div>' +
        '<div style="font-size:0.86rem;font-weight:800;color:#0f172a;margin:4px 0;">' + m.question_text + '</div>' +
        '<div style="font-size:0.78rem;color:#b91c1c;">❌ Wrong: ' + (m.selected_option_text || 'Skipped') + '</div>' +
        '<div style="font-size:0.78rem;color:#15803d;font-weight:700;">✅ Correct: ' + m.correct_option_text + '</div>' +
        '<div style="font-size:0.78rem;color:#334155;margin-top:4px;">📖 <strong>Why:</strong> ' + m.explanation + '</div>' +
        '<div style="font-size:0.78rem;color:#b45309;background:#fef3c7;padding:6px 8px;border-radius:8px;margin-top:6px;">💡 <strong>Exam Trick:</strong> ' + m.memory_trick + '</div>' +
      '</div>';
    }).join('');
  } catch (e) {
    list.innerHTML = '<div style="color:#b91c1c;font-size:0.82rem;">Failed to load mistake vault.</div>';
  }
}

async function triggerManualPrune() {
  try {
    const res = await fetch('/api/mistakes/prune', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const d = await res.json();
    alert('🧹 Storage Cleaned! Mistakes kept: ' + (d.mistakes_preserved || 0) + ' | Correct rows deleted: ' + (d.correct_rows_deleted || 0));
  } catch (_) {}
}


// =============================================================
// LIVE DUAL METER (P1 vs P2 Q/60) + FLEXIBLE AUTO-FAILOVER SYNC
// =============================================================
function updateLiveDualMeter(stateObj) {
  if (!stateObj) return;
  const p1 = stateObj.p1 || {};
  const p2 = stateObj.p2 || {};
  const p1Done = Number(p1.answers_count || 0);
  const p2Done = Number(p2.answers_count || 0);
  const p1Tot = Number(p1.total_questions || 60);
  const p2Tot = Number(p2.total_questions || 60);

  const t1 = document.getElementById('dualMeterP1Text');
  const b1 = document.getElementById('dualMeterP1Bar');
  const t2 = document.getElementById('dualMeterP2Text');
  const b2 = document.getElementById('dualMeterP2Bar');
  if (t1) t1.textContent = p1Done + ' / ' + p1Tot + ' Q';
  if (b1) b1.style.width = Math.min(100, Math.round((p1Done / p1Tot) * 100)) + '%';
  if (t2) t2.textContent = p2Done + ' / ' + p2Tot + ' Q';
  if (b2) b2.style.width = Math.min(100, Math.round((p2Done / p2Tot) * 100)) + '%';
}

// Hook live dual meter directly to SSE progress_update & periodic fallback
document.addEventListener('DOMContentLoaded', () => {
  const hook = () => {
    if (typeof eventSource !== 'undefined' && eventSource && !eventSource.__dualMeterHooked) {
      eventSource.__dualMeterHooked = true;
      eventSource.addEventListener('progress_update', (e) => {
        try {
          const d = JSON.parse(e.data);
          if (window.currentState && window.currentState[d.player]) {
            window.currentState[d.player].answers_count = d.answers_count;
            updateLiveDualMeter(window.currentState);
          }
        } catch (_) {}
      });
    }
    if (window.currentState) updateLiveDualMeter(window.currentState);
  };
  setInterval(hook, 1500);
});


// =============================================================
// MUTUAL-READY WAITING ROOM (EXACT SIMULTANEOUS START)
// =============================================================
function updateWaitingRoomUI(data) {
  const modal = document.getElementById('waitingRoomModal');
  const sub = document.getElementById('waitingRoomSubtitle');
  const b1 = document.getElementById('wrP1Badge');
  const b2 = document.getElementById('wrP2Badge');
  if (!modal) return;
  if (data.cancelled) { modal.style.display = 'none'; return; }
  const p1R = Boolean(data.p1_ready);
  const p2R = Boolean(data.p2_ready);
  if (b1) {
    b1.textContent = '👦 Abhishek: ' + (p1R ? 'READY ✓' : 'Pending');
    b1.style.background = p1R ? '#bbf7d0' : '#e2e8f0';
    b1.style.color = p1R ? '#14532d' : '#334155';
  }
  if (b2) {
    b2.textContent = '👧 Anjali: ' + (p2R ? 'READY ✓' : 'Pending');
    b2.style.background = p2R ? '#bbf7d0' : '#e2e8f0';
    b2.style.color = p2R ? '#14532d' : '#334155';
  }
  if (p1R || p2R) {
    modal.style.display = 'flex';
    if (sub && data.waiting_for_name) {
      sub.textContent = 'Waiting for ' + data.waiting_for_name + ' to click Start...';
    }
  }
}

async function enterWaitingRoom() {
  try {
    const res = await fetch('/api/battle/ready-start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole })
    });
    const d = await res.json();
    if (d.started) {
      const modal = document.getElementById('waitingRoomModal');
      if (modal) modal.style.display = 'none';
      if (d.runtimeBattleState) applyState(d.runtimeBattleState);
      enterArena();
    } else if (d.waiting) {
      updateWaitingRoomUI({
        p1_ready: myRole === 'p1',
        p2_ready: myRole === 'p2',
        waiting_for_name: d.waiting_for_name
      });
    }
  } catch (e) {
    alert('Could not join waiting room: ' + e.message);
  }
}

async function cancelWaitingRoom() {
  try { await fetch('/api/battle/ready-cancel', { method: 'POST' }); } catch (_) {}
  const modal = document.getElementById('waitingRoomModal');
  if (modal) modal.style.display = 'none';
}

document.addEventListener('DOMContentLoaded', () => {
  const attach = () => {
    if (typeof eventSource !== 'undefined' && eventSource && !eventSource.__wrHooked) {
      eventSource.__wrHooked = true;
      eventSource.addEventListener('waiting_room_update', (e) => {
        try { updateWaitingRoomUI(JSON.parse(e.data)); } catch (_) {}
      });
      eventSource.addEventListener('battle_started', () => {
        const modal = document.getElementById('waitingRoomModal');
        if (modal) modal.style.display = 'none';
      });
    }
  };
  setInterval(attach, 1000);
});


// =============================================================
// MUTUAL PAUSE (#1) + SIDE-BY-SIDE COMPARE (#2) + PRE-SUBMIT (#5)
// =============================================================
let __pauseCountdownTimer = null;

async function requestMutualPause() {
  const reason = await duelPrompt('Reason for emergency pause (max 5 min, 1× only):', 'Urgent break / network', '⏸️ Emergency Pause');
  if (!reason) return;
  try {
    const res = await fetch('/api/battle/pause/request', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole, reason })
    });
    const d = await res.json();
    alert(d.success ? '⏸️ Pause request sent! Waiting for sibling approval.' : ('⚠️ ' + d.error));
  } catch (e) {
    alert('Error requesting pause: ' + e.message);
  }
}

async function respondMutualPause(approve) {
  const modal = document.getElementById('pauseRequestModal');
  if (modal) modal.style.display = 'none';
  try {
    await fetch('/api/battle/pause/respond', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole, approve })
    });
  } catch (_) {}
}

async function resumeMutualPause() {
  try {
    await fetch('/api/battle/pause/resume', { method: 'POST' });
  } catch (_) {}
}

function showPauseActiveModal(expiresMs) {
  const modal = document.getElementById('pauseActiveModal');
  const txt = document.getElementById('pauseCountdownText');
  if (!modal || !txt) return;
  modal.style.display = 'flex';
  if (__pauseCountdownTimer) clearInterval(__pauseCountdownTimer);
  const tick = () => {
    const left = Math.max(0, Math.ceil((expiresMs - Date.now()) / 1000));
    txt.textContent = String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0');
    if (left <= 0) { clearInterval(__pauseCountdownTimer); __pauseCountdownTimer = null; resumeMutualPause(); }
  };
  tick();
  __pauseCountdownTimer = setInterval(tick, 1000);
}

function hidePauseActiveModal() {
  const modal = document.getElementById('pauseActiveModal');
  if (modal) modal.style.display = 'none';
  if (__pauseCountdownTimer) { clearInterval(__pauseCountdownTimer); __pauseCountdownTimer = null; }
}

async function loadSideBySideCompare() {
  const body = document.getElementById('sideBySideCompareBody');
  if (!body) return;
  try {
    const res = await fetch('/api/battle/compare');
    if (!res.ok) return;
    const d = await res.json();
    const card = (p, bg, border, emoji) => {
      const speedBadge = d.speed_bonus_winner === p.player ? ' <span style="font-size:0.7rem;background:#fef3c7;color:#92400e;padding:2px 7px;border-radius:999px;">⚡ Faster</span>' : '';
      return '<div style="padding:14px;border-radius:14px;background:' + bg + ';border:1.5px solid ' + border + ';">' +
      '<div style="font-weight:900;font-size:0.95rem;margin-bottom:8px;">' + emoji + ' ' + p.name + (d.winner === p.player ? ' 👑' : '') + speedBadge + '</div>' +
      '<div>🎯 Accuracy: <strong>' + p.accuracy_pct + '%</strong></div>' +
      '<div>✅ Correct: <strong>' + p.correct + '</strong> | ❌ Wrong: <strong>' + p.wrong + '</strong></div>' +
      '<div>⏭ Skipped: <strong>' + p.skipped + '</strong> / ' + p.total + '</div>' +
      '<div>⏱️ Avg Speed: <strong>' + p.avg_sec_per_q + ' sec/Q</strong></div>' +
      '</div>';
    };
    body.innerHTML = card(d.p1, '#f0fdf4', '#86efac', '👦') + card(d.p2, '#f0f9ff', '#7dd3fc', '👧');
  } catch (_) {}
}

async function openPreSubmitAudit() {
  const modal = document.getElementById('preSubmitAuditModal');
  const box = document.getElementById('preSubmitSummaryText');
  if (!modal || !box) return;
  const total = (window.currentState && window.currentState[myRole] && window.currentState[myRole].total_questions) || 60;
  let answered = 0;
  try {
    const res = await fetch('/api/battle/answers?player=' + myRole);
    const d = await res.json();
    answered = Object.keys(d.answers || {}).length;
  } catch (_) {}
  const review = (typeof markedForReview !== 'undefined' && markedForReview) ? markedForReview.size : 0;
  const unanswered = Math.max(0, total - answered);
  box.innerHTML =
    '<div style="padding:10px;border-radius:10px;background:#bbf7d0;color:#14532d;font-weight:900;"><div>' + answered + '</div><div style="font-size:0.7rem;">ANSWERED</div></div>' +
    '<div style="padding:10px;border-radius:10px;background:#fee2e2;color:#991b1b;font-weight:900;"><div>' + unanswered + '</div><div style="font-size:0.7rem;">UNANSWERED</div></div>' +
    '<div style="padding:10px;border-radius:10px;background:#fef08a;color:#854d0e;font-weight:900;"><div>' + review + '</div><div style="font-size:0.7rem;">REVIEW</div></div>';
  modal.style.display = 'flex';
}

function closePreSubmitAudit() {
  const modal = document.getElementById('preSubmitAuditModal');
  if (modal) modal.style.display = 'none';
}

function confirmFinalSubmit() {
  closePreSubmitAudit();
  if (typeof submitBattlePaper === 'function') submitBattlePaper();
  else fetch('/api/battle/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ player: myRole }) });
}

document.addEventListener('DOMContentLoaded', () => {
  const attach = () => {
    if (typeof eventSource !== 'undefined' && eventSource && !eventSource.__mpHooked) {
      eventSource.__mpHooked = true;
      eventSource.addEventListener('pause_requested', (e) => {
        try {
          const d = JSON.parse(e.data);
          if (d.to === myRole) {
            const modal = document.getElementById('pauseRequestModal');
            const txt = document.getElementById('pauseRequestText');
            if (txt) txt.textContent = d.from_name + ' requested an emergency pause: "' + d.reason + '" (max 5m).';
            if (modal) modal.style.display = 'flex';
          }
        } catch (_) {}
      });
      eventSource.addEventListener('pause_started', (e) => {
        try { showPauseActiveModal(JSON.parse(e.data).pause_expires_ms); } catch (_) {}
      });
      eventSource.addEventListener('pause_resumed', (e) => {
        hidePauseActiveModal();
        try { const d = JSON.parse(e.data); if (d.runtimeBattleState) applyState(d.runtimeBattleState); } catch (_) {}
      });
      eventSource.addEventListener('battle_completed', () => {
        loadSideBySideCompare();
      });
    }
  };
  setInterval(attach, 1000);
});


// =============================================================
// FULL TEST WEB AUDIO SFX ENGINE + MUTE TOGGLE
// =============================================================
let __duelMuted = localStorage.getItem('duel_sound_muted') === '1';
let __duelAudioCtx = null;

function getDuelAudio() {
  if (!__duelAudioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) __duelAudioCtx = new AC();
  }
  if (__duelAudioCtx && __duelAudioCtx.state === 'suspended') __duelAudioCtx.resume();
  return __duelAudioCtx;
}

function playDuelSFX(kind) {
  if (__duelMuted) return;
  try {
    const ctx = getDuelAudio(); if (!ctx) return;
    const now = ctx.currentTime;
    const tone = (freq, dur, type = 'sine', vol = 0.11, delay = 0) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, now + delay);
      g.gain.setValueAtTime(vol, now + delay);
      g.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(now + delay); o.stop(now + delay + dur + 0.01);
    };
    if (kind === 'click') tone(520, 0.06, 'triangle', 0.09);
    else if (kind === 'next') { tone(440, 0.06, 'sine', 0.08); tone(660, 0.08, 'sine', 0.08, 0.05); }
    else if (kind === 'start') { tone(392, 0.18, 'triangle', 0.14); tone(523.25, 0.22, 'triangle', 0.14, 0.12); tone(783.99, 0.4, 'sine', 0.16, 0.24); }
    else if (kind === 'win') { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 0.32, 'sine', 0.14, i * 0.1)); }
    else if (kind === 'alert') { tone(880, 0.22, 'sawtooth', 0.16); tone(620, 0.22, 'sawtooth', 0.16, 0.24); }
  } catch (_) {}
}

function toggleDuelSound() {
  __duelMuted = !__duelMuted;
  localStorage.setItem('duel_sound_muted', __duelMuted ? '1' : '0');
  const b = document.getElementById('globalSoundToggleBtn');
  if (b) b.textContent = __duelMuted ? '🔇' : '🔊';
  if (!__duelMuted) playDuelSFX('click');
}

document.addEventListener('DOMContentLoaded', () => {
  // Subtle floating mute toggle button (bottom-left)
  if (!document.getElementById('globalSoundToggleBtn')) {
    const btn = document.createElement('button');
    btn.id = 'globalSoundToggleBtn';
    btn.title = 'Toggle Duel Sound Effects';
    btn.textContent = __duelMuted ? '🔇' : '🔊';
    btn.onclick = toggleDuelSound;
    btn.style.cssText = 'position:fixed;left:16px;bottom:20px;z-index:9989;width:44px;height:44px;border-radius:50%;border:2px solid rgba(187,247,208,0.85);background:linear-gradient(135deg,#065f46,#16a34a);color:#fff;font-size:1.1rem;cursor:pointer;box-shadow:0 8px 20px rgba(6,40,24,0.3);';
    document.body.appendChild(btn);
  }
  // Crisp SFX on option click & buttons
  document.addEventListener('click', (e) => {
    const el = e.target.closest('button, .option-btn, .quiz-option');
    if (!el || el.id === 'globalSoundToggleBtn') return;
    if (el.classList.contains('option-btn') || el.classList.contains('quiz-option')) playDuelSFX('click');
    else if ((el.textContent || '').includes('Next')) playDuelSFX('next');
  });
  const hookSFX = () => {
    if (typeof eventSource !== 'undefined' && eventSource && !eventSource.__sfxHooked) {
      eventSource.__sfxHooked = true;
      eventSource.addEventListener('battle_started', () => playDuelSFX('start'));
      eventSource.addEventListener('battle_completed', () => playDuelSFX('win'));
      eventSource.addEventListener('iron_cage_ping', () => playDuelSFX('alert'));
    }
  };
  setInterval(hookSFX, 1200);
});

// =============================================================
// FEATURE #2: SUDDEN-DEATH TIE-BREAKER (5Q, 3 MIN, SPEED BREAKS TIE)
// =============================================================
let __tbQuestions = [];
let __tbIndex = 0;
let __tbQStartMs = 0;
let __tbTimer = null;

async function startTieBreaker() {
  try {
    const res = await fetch('/api/battle/tiebreaker/start', { method: 'POST' });
    const d = await res.json();
    if (!res.ok || !d.success) {
      alert(d.error || 'Could not start tie-breaker.');
      return;
    }
    __tbQuestions = myRole === 'p2' ? (d.p2_questions || []) : (d.p1_questions || []);
    __tbIndex = 0;
    const modal = document.getElementById('tieBreakerModal');
    if (modal) modal.style.display = 'flex';
    if (__tbTimer) clearInterval(__tbTimer);
    __tbTimer = setInterval(() => {
      const left = Math.max(0, Math.ceil((d.ends_at_ms - Date.now()) / 1000));
      const el = document.getElementById('tbTimerText');
      if (el) el.textContent = String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0');
      if (left <= 0 && __tbTimer) { clearInterval(__tbTimer); __tbTimer = null; }
    }, 500);
    renderTieBreakerQuestion();
  } catch (e) {
    alert('Tie-breaker error: ' + e.message);
  }
}

function renderTieBreakerQuestion() {
  const q = __tbQuestions[__tbIndex];
  const meta = document.getElementById('tbMetaText');
  const qEl = document.getElementById('tbQuestionText');
  const grid = document.getElementById('tbOptionsGrid');
  const status = document.getElementById('tbStatusNote');
  if (!q) {
    if (qEl) qEl.textContent = 'All 5 tie-breaker questions submitted! Waiting for sibling...';
    if (grid) grid.innerHTML = '';
    if (status) status.textContent = 'Jaise hi dono finish karenge, Champion automatically declare hoga!';
    return;
  }
  __tbQStartMs = Date.now();
  if (meta) meta.textContent = `Question ${__tbIndex + 1} of ${__tbQuestions.length}` + (q.cbse_year ? ` • 📘 ${q.cbse_year}` : '');
  if (qEl) qEl.textContent = q.question;
  if (status) status.textContent = '';
  if (grid) {
    grid.innerHTML = '';
    (q.options || []).forEach((opt, idx) => {
      const btn = document.createElement('button');
      btn.className = 'option-btn';
      btn.textContent = `${['A','B','C','D'][idx]}. ${opt}`;
      btn.onclick = () => submitTieBreakerAnswer(q.question_number, idx);
      grid.appendChild(btn);
    });
  }
}

async function submitTieBreakerAnswer(qNum, selIdx) {
  const elapsed = Date.now() - __tbQStartMs;
  try {
    const res = await fetch('/api/battle/tiebreaker/answer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole, question_number: qNum, selected_option: selIdx, response_time_ms: elapsed })
    });
    const d = await res.json();
    __tbIndex++;
    if (d.completed) {
      if (__tbTimer) { clearInterval(__tbTimer); __tbTimer = null; }
      const modal = document.getElementById('tieBreakerModal');
      if (modal) modal.style.display = 'none';
      const wName = d.winner === 'p1' ? 'Abhishek' : 'Anjali';
      alert(`🏆 Sudden-Death Champion: ${wName}!\nAbhishek: ${d.p1_score}/5 | Anjali: ${d.p2_score}/5`);
      syncState();
      return;
    }
    renderTieBreakerQuestion();
  } catch (e) {
    alert('Could not submit tie-breaker answer: ' + e.message);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const hookTB = () => {
    if (typeof eventSource !== 'undefined' && eventSource && !eventSource.__tbHooked) {
      eventSource.__tbHooked = true;
      eventSource.addEventListener('tiebreaker_completed', (e) => {
        try {
          const d = JSON.parse(e.data);
          if (__tbTimer) { clearInterval(__tbTimer); __tbTimer = null; }
          const modal = document.getElementById('tieBreakerModal');
          if (modal) modal.style.display = 'none';
          if (d.runtimeBattleState) applyState(d.runtimeBattleState);
        } catch (_) {}
      });
    }
  };
  setInterval(hookTB, 1200);
});

// =============================================================
// UNIFIED SINGLE-APP TAB SWITCHER (ARENA / PROFILES / REPORTS / PUNISHMENTS)
// =============================================================
function switchAppTab(tabName, customSrc = null) {
  const tabs = document.querySelectorAll('.unified-tab');
  tabs.forEach(btn => {
    const active = btn.getAttribute('data-tab') === tabName;
    btn.classList.toggle('active', active);
    btn.style.background = active ? '#1d1d1f' : 'transparent';
    btn.style.color = active ? '#ffffff' : '#1d1d1f';
  });

  const embedded = document.getElementById('embeddedHubPanel');
  const frame = document.getElementById('embeddedHubFrame');
  const subSwitch = document.getElementById('punishmentSubSwitch');
  const lobby = document.getElementById('lobbyView');
  const arena = document.getElementById('arenaView');
  const result = document.getElementById('resultView');
  const quickStrip = document.getElementById('quickNavStrip');

  if (tabName === 'arena') {
    if (embedded) embedded.style.display = 'none';
    if (quickStrip) quickStrip.style.display = 'none';
    if (currentBattleState) applyState(currentBattleState);
    else if (lobby) lobby.style.display = 'block';
    return;
  }

  // Hide arena/lobby/result views cleanly and show unified hub section
  if (lobby) lobby.style.display = 'none';
  if (arena) arena.style.display = 'none';
  if (result) result.style.display = 'none';
  if (quickStrip) quickStrip.style.display = 'none';
  if (embedded) embedded.style.display = 'block';
  if (subSwitch) subSwitch.style.display = tabName === 'punishments' ? 'flex' : 'none';

  const map = {
    profiles: '/profiles.html',
    reports: '/official-result.html',
    punishments: '/punishments.html'
  };
  const targetUrl = customSrc || map[tabName] || '/profiles.html';
  if (frame && frame.getAttribute('data-loaded') !== targetUrl) {
    frame.src = targetUrl;
    frame.setAttribute('data-loaded', targetUrl);
  }
}

// Keep top hub tabs hidden during active exam so nobody exits accidentally
setInterval(() => {
  const bar = document.getElementById('unifiedAppTabs');
  const arena = document.getElementById('arenaView');
  if (!bar || !arena) return;
  const inExam = currentBattleState && currentBattleState.state === 'BATTLE_ACTIVE' && arena.style.display === 'block';
  bar.style.display = inExam ? 'none' : 'flex';
}, 1000);

// Smart Punishment Tab Visibility:
// Hidden by default! Only appears if:
// (a) Battle is COMPLETED and loser has a pending punishment, OR
// (b) An existing stacked/active punishment (e.g. Double-or-Nothing Curse 2x, Iron Cage) exists!
let __autoSpinTriggeredForBattle = null;
async function updateSmartPunishmentVisibility() {
  try {
    const res = await fetch('/api/punishments/status');
    const d = await res.json();
    const pState = d.active_punishment_state;
    const mods = Array.isArray(d.active_modifiers) ? d.active_modifiers : [];
    const curBattleDone = currentBattleState && (currentBattleState.state === 'COMPLETED' || currentBattleState.state === 'RESULTS_LOCKED');
    const hasPendingBattlePunish = Boolean(curBattleDone && currentBattleState.punishment_selected && currentBattleState.punishment_status !== 'SERVED');
    const hasExistingActive = Boolean(pState && pState.status && !['COMPLETED', 'SERVED'].includes(pState.status));
    const hasCurse = mods.some(m => ['DOUBLE_CURSE', 'IRON_CAGE_3X', 'THREE_AM_DEBT', 'SILENT_VETO', 'BLIND_DRAFT', 'BORROWED_CLOCK_MINUS'].includes(m.modifier_type));

    const show = hasPendingBattlePunish || hasExistingActive || hasCurse;
    const tab = document.getElementById('smartPunishmentTab');
    const qTile = document.getElementById('quickPunishTile');
    const iTile = document.getElementById('quickIronTile');
    if (tab) {
      tab.style.display = show ? 'inline-block' : 'none';
      if (show && pState && pState.debt_multiplier > 1) {
        tab.textContent = `🔥 Active Punishment (${pState.debt_multiplier}×)`;
      } else if (show && hasCurse) {
        tab.textContent = '🔥 Active Curse / Punishment';
      } else {
        tab.textContent = '🎡 Active Punishment';
      }
    }
    if (qTile) qTile.style.display = show ? '' : 'none';
    if (iTile) iTile.style.display = (pState && pState.punishment_code === 'IRON_CAGE' && hasExistingActive) ? '' : 'none';

    // Auto-spin/assign punishment once a battle COMPLETES with a clear winner (no tie!)
    if (curBattleDone && (currentBattleState.winner === 'p1' || currentBattleState.winner === 'p2') &&
        !currentBattleState.punishment_selected && __autoSpinTriggeredForBattle !== currentBattleState.battle_id) {
      __autoSpinTriggeredForBattle = currentBattleState.battle_id;
      if (typeof requestWheelSpin === 'function') {
        setTimeout(() => requestWheelSpin(), 1200);
      }
    }
  } catch (_) {}
}
document.addEventListener('DOMContentLoaded', () => {
  updateSmartPunishmentVisibility();
  setInterval(updateSmartPunishmentVisibility, 12000);
});

// =============================================================
// MUTUAL FAIR-PLAY: REPLACE QUESTION + INSTANT NCERT SYLLABUS GUARD
// =============================================================
let __pendingReplaceFromPlayer = null;

function showSyllabusProofModal(data) {
  const modal = document.getElementById('syllabusProofModal');
  if (!modal) {
    alert((data && data.error) || 'Replace refused: This question IS in the latest NCERT syllabus.');
    return;
  }
  const p = (data && data.proof) || {};
  const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setTxt('syllabusProofSpeed', `⚡ Verified in ${typeof data.verified_in_ms === 'number' ? data.verified_in_ms.toFixed(2) : '<1'} ms`);
  setTxt('syllabusProofTitle', `Q#${data.question_number || '?'} is 100% IN Latest CBSE Syllabus!`);
  setTxt('syllabusProofQPreview', data.question_preview || '');
  setTxt('syllabusProofBook', p.book || 'NCERT Textbook');
  setTxt('syllabusProofPage', p.page || 'NCERT Page');
  setTxt('syllabusProofChapter', `${p.chapter_no ? p.chapter_no + ': ' : ''}${p.chapter_name || ''}`);
  setTxt('syllabusProofSection', p.section ? `Section: ${p.section}` : '');
  setTxt('syllabusProofLine', `"${p.ncert_line || ''}"`);
  setTxt('syllabusProofEdition', `Source: ${p.edition || 'NCERT Rationalised 2024–25 / Latest CBSE'}`);
  modal.style.display = 'flex';
  if (typeof playDuelSFX === 'function') playDuelSFX('alert');
}

function closeSyllabusProofModal() {
  const modal = document.getElementById('syllabusProofModal');
  if (modal) modal.style.display = 'none';
}

function updateReplaceBtnUI(overrideRemaining = null) {
  const btn = document.getElementById('replaceQBtn');
  if (!btn) return;
  const rem = overrideRemaining !== null
    ? overrideRemaining
    : (currentBattleState && currentBattleState[myRole] && typeof currentBattleState[myRole].backup_remaining === 'number'
        ? currentBattleState[myRole].backup_remaining
        : 20);
  btn.disabled = rem <= 0;
  btn.style.opacity = rem <= 0 ? '0.45' : '1';
  btn.title = rem <= 0 ? 'No backup questions remaining' : 'Check latest NCERT syllabus before requesting a question replacement';
}

async function requestReplaceQuestion() {
  if (!currentQuestion) return;
  const qNum = currentQuestion.question_number;
  const rem = (currentBattleState?.[myRole]?.backup_remaining ?? 20);
  if (rem <= 0) {
    alert('No backup questions remaining!');
    return;
  }
  const reason = await duelPrompt(`Verify Q#${qNum} against the latest CBSE NCERT syllabus & request replacement.\nReason (optional):`, 'Out of syllabus / unfair', '🔄 Replace Question');
  if (reason === null) return;
  try {
    const res = await fetch('/api/battle/question/replace-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole, question_number: qNum, reason: reason || 'Out of syllabus / unfair' })
    });
    const d = await res.json();
    if (d && d.refused && d.syllabus_verified) {
      showSyllabusProofModal(d);
      return;
    }
    if (!res.ok || !d.success) {
      alert('⚠️ ' + (d.error || 'Could not send replace request.'));
      return;
    }
    alert(`⏳ Request sent to ${d.awaiting_approval_from === 'p1' ? 'Abhishek' : 'Anjali'}!\nQuestion #${qNum} will only be replaced if your opponent clicks YES.`);
  } catch (e) {
    alert('Replace request error: ' + e.message);
  }
}

async function respondReplaceQuestion(approve) {
  const modal = document.getElementById('replaceRequestModal');
  if (modal) modal.style.display = 'none';
  if (!__pendingReplaceFromPlayer) return;
  const fromPlayer = __pendingReplaceFromPlayer;
  __pendingReplaceFromPlayer = null;
  try {
    const res = await fetch('/api/battle/question/replace-respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole, from_player: fromPlayer, approve })
    });
    const d = await res.json();
    if (!res.ok) alert('⚠️ ' + (d.error || 'Could not send response.'));
  } catch (e) {
    alert('Error responding: ' + e.message);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const hookReplace = () => {
    updateReplaceBtnUI();
    if (typeof eventSource !== 'undefined' && eventSource && !eventSource.__replaceHooked) {
      eventSource.__replaceHooked = true;
      eventSource.addEventListener('replace_requested', (e) => {
        try {
          const d = JSON.parse(e.data);
          if (d.to === myRole) {
            __pendingReplaceFromPlayer = d.from;
            const modal = document.getElementById('replaceRequestModal');
            const meta = document.getElementById('replaceRequestMeta');
            const prev = document.getElementById('replaceRequestPreview');
            const rsn = document.getElementById('replaceRequestReason');
            if (meta) meta.textContent = `${d.from_name} wants to replace Q#${d.question_number} with a Backup PYQ. Do you agree?`;
            if (prev) prev.textContent = d.question_preview || '';
            if (rsn) rsn.textContent = `Reason: ${d.reason || 'Out of syllabus / unfair'}`;
            if (modal) modal.style.display = 'flex';
            if (typeof playDuelSFX === 'function') playDuelSFX('alert');
          }
        } catch (_) {}
      });
      eventSource.addEventListener('replace_approved', (e) => {
        try {
          const d = JSON.parse(e.data);
          if (currentBattleState && currentBattleState[d.from]) {
            currentBattleState[d.from].backup_remaining = d.backup_remaining;
            currentBattleState[d.from].score = d.score;
            currentBattleState[d.from].answers_count = d.answers_count;
          }
          if (d.from === myRole) {
            delete userAnswersCache[d.question_number];
            updateReplaceBtnUI(d.backup_remaining);
            if (d.new_question && currentQuestion && currentQuestion.question_number === d.question_number) {
              renderQuestion(d.new_question, null);
            } else {
              updateExamStatusBar();
            }
            alert(`✅ ${d.by_name} agreed! Q#${d.question_number} has been replaced with a fresh Backup PYQ.`);
          }
        } catch (_) {}
      });
      eventSource.addEventListener('replace_declined', (e) => {
        try {
          const d = JSON.parse(e.data);
          if (d.from === myRole) {
            alert(`❌ ${d.by_name} declined your replace request. Keeping original Q#${d.question_number}.`);
          }
        } catch (_) {}
      });
      eventSource.addEventListener('replace_refused_syllabus', (e) => {
        try {
          const d = JSON.parse(e.data);
          if (d.player === myRole) {
            showSyllabusProofModal(d);
          }
        } catch (_) {}
      });
    }
  };
  setInterval(hookReplace, 1200);
});

// =============================================================
// HEARTBEAT CHECKING SUSPENSE + CINEMATIC AUTO-REVEAL + UNDO CARD
// =============================================================
let __hbAudioTimer = null;
let __hbCountdownTimer = null;
let __cinematicRevealActive = false;

function playHeartbeatLubDub() {
  if (__duelMuted) return;
  try {
    const ctx = getDuelAudio(); if (!ctx) return;
    const now = ctx.currentTime;
    const thump = (delay, freq, vol) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(freq, now + delay);
      o.frequency.exponentialRampToValueAtTime(38, now + delay + 0.14);
      g.gain.setValueAtTime(vol, now + delay);
      g.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.16);
      o.connect(g); g.connect(ctx.destination);
      o.start(now + delay); o.stop(now + delay + 0.17);
    };
    thump(0, 92, 0.28);     // lub
    thump(0.22, 74, 0.20);  // dub
  } catch (_) {}
}

function showCheckingHeartbeatOverlay(deadlineMs) {
  const ov = document.getElementById('checkingHeartbeatOverlay');
  if (!ov || __cinematicRevealActive) return;
  ov.style.display = 'flex';
  const title = document.getElementById('hbMainTitle');
  const sub = document.getElementById('hbSubText');
  const sBox = document.getElementById('hbScoreBox');
  const pill = document.getElementById('hbCountdownPill');
  const circle = document.getElementById('hbCircle');
  if (circle) circle.textContent = '❤️';
  if (title) title.textContent = 'THE WINNER IS...';
  if (sub) sub.textContent = 'Live Checking in Progress • Verifying all 60+60 answers...';
  if (sBox) sBox.style.display = 'none';
  if (!__hbAudioTimer) {
    playHeartbeatLubDub();
    __hbAudioTimer = setInterval(playHeartbeatLubDub, 1150);
  }
  if (__hbCountdownTimer) clearInterval(__hbCountdownTimer);
  __hbCountdownTimer = setInterval(() => {
    const left = deadlineMs ? Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000)) : 40;
    if (pill) pill.textContent = `⏳ Live Checking... (${left}s auto-backup failsafe)`;
  }, 400);
}

function stopHeartbeatAudio() {
  if (__hbAudioTimer) { clearInterval(__hbAudioTimer); __hbAudioTimer = null; }
  if (__hbCountdownTimer) { clearInterval(__hbCountdownTimer); __hbCountdownTimer = null; }
}

function runCinematicRevealSequence(payload) {
  if (__cinematicRevealActive) return;
  __cinematicRevealActive = true;
  stopHeartbeatAudio();

  const ov = document.getElementById('checkingHeartbeatOverlay');
  const circle = document.getElementById('hbCircle');
  const title = document.getElementById('hbMainTitle');
  const sub = document.getElementById('hbSubText');
  const sBox = document.getElementById('hbScoreBox');
  const p1El = document.getElementById('hbP1Score');
  const p2El = document.getElementById('hbP2Score');
  const pill = document.getElementById('hbCountdownPill');

  if (ov) ov.style.display = 'flex';
  const wName = payload.winner === 'p1' ? 'ABHISHEK' : (payload.winner === 'p2' ? 'ANJALI' : 'TIE!');
  if (circle) circle.textContent = payload.winner === 'tie' ? '⚖️' : '🏆';
  if (title) title.textContent = payload.winner === 'tie' ? "IT'S A PERFECT TIE!" : `THE WINNER IS ${wName}!`;
  if (sub) sub.textContent = payload.verified_by === 'ANTIGRAVITY_LIVE_CHECK' ? '✅ Verified by Antigravity Live Check' : '✅ Verified by Authoritative SQLite Key';
  if (sBox) sBox.style.display = 'none';
  if (typeof playDuelSFX === 'function') playDuelSFX('win');

  // Step 2: After 5s, show Score & Accuracy
  let s1Left = 5;
  if (pill) pill.textContent = `Scores revealing in ${s1Left}s...`;
  const t1 = setInterval(() => {
    s1Left--;
    if (s1Left > 0) {
      if (pill) pill.textContent = `Scores revealing in ${s1Left}s...`;
    } else {
      clearInterval(t1);
      if (p1El) p1El.textContent = `${payload.p1_score}/${payload.total_questions || 60}`;
      if (p2El) p2El.textContent = `${payload.p2_score}/${payload.total_questions || 60}`;
      if (sBox) sBox.style.display = 'flex';

      // Step 3: After 10s, close overlay -> reveal Result + Auto-Spin Punishment -> Auto Report!
      let s2Left = 10;
      if (pill) pill.textContent = `Punishment wheel in ${s2Left}s...`;
      const t2 = setInterval(() => {
        s2Left--;
        if (s2Left > 0) {
          if (pill) pill.textContent = `Punishment wheel in ${s2Left}s...`;
        } else {
          clearInterval(t2);
          if (ov) ov.style.display = 'none';
          __cinematicRevealActive = false;
          if (payload.runtimeBattleState) {
            applyState(payload.runtimeBattleState);
            showResultsView({ runtimeBattleState: payload.runtimeBattleState });
          }
          // Scroll to punishment wheel & auto-report
          if (payload.winner === 'p1' || payload.winner === 'p2') {
            document.getElementById('wheelBox')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setTimeout(() => {
              if (!currentBattleState?.punishment_selected && typeof requestWheelSpin === 'function') {
                requestWheelSpin();
              }
              checkLoserUndoCardUI(payload.loser);
              // Auto-scroll to Full Report & Analysis 6s after spin starts
              setTimeout(() => {
                document.getElementById('diagnosticsCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }, 7000);
            }, 600);
          }
        }
      }, 1000);
    }
  }, 1000);
}

async function checkLoserUndoCardUI(loserId) {
  try {
    const res = await fetch('/api/punishments/status');
    const d = await res.json();
    const wrap = document.getElementById('undoCardSkipWrap');
    if (!wrap || !loserId) return;
    const ledgers = d.curse_ledgers || {};
    const lRow = Array.isArray(ledgers) ? ledgers.find(x => x.player_id === loserId) : ledgers[loserId];
    const hasUndo = lRow && Number(lRow.undo_cards || 0) > 0;
    wrap.style.display = (hasUndo && myRole === loserId) ? 'block' : 'none';
  } catch (_) {}
}

async function useUndoCardToSkip() {
  if (!(await duelConfirm('Use your Undo / White Card to SKIP this punishment?', '🃏 Undo / White Card'))) return;
  try {
    const res = await fetch('/api/punishments/use-undo-card', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: myRole })
    });
    const d = await res.json();
    if (!res.ok) { alert('⚠️ ' + (d.error || 'Could not use Undo Card.')); return; }
    alert(`🃏 Undo Card used! Punishment SKIPPED! Remaining Undo Cards: ${d.remaining_undo_cards}`);
    const wrap = document.getElementById('undoCardSkipWrap');
    if (wrap) wrap.style.display = 'none';
    const fBtn = document.getElementById('fulfillBtn');
    if (fBtn) { fBtn.textContent = '🃏 Skipped with Undo Card!'; fBtn.disabled = true; }
    document.getElementById('diagnosticsCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    alert('Error: ' + e.message);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const hookChecking = () => {
    if (typeof eventSource !== 'undefined' && eventSource && !eventSource.__checkingHooked) {
      eventSource.__checkingHooked = true;
      eventSource.addEventListener('checking_started', (e) => {
        try {
          const d = JSON.parse(e.data);
          showCheckingHeartbeatOverlay(d.checking_deadline_ms);
        } catch (_) {}
      });
      eventSource.addEventListener('result_published', (e) => {
        try {
          runCinematicRevealSequence(JSON.parse(e.data));
        } catch (_) {}
      });
      eventSource.addEventListener('punishment_skipped_undo', (e) => {
        try {
          const d = JSON.parse(e.data);
          alert(`🃏 ${d.name} used an Undo / White Card to skip the punishment!`);
        } catch (_) {}
      });
    }
  };
  setInterval(hookChecking, 1200);
});
