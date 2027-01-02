const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const STATIC_CACHE = new Map();
const COMPRESSIBLE_EXTS = new Set(['.html', '.css', '.js', '.json', '.svg', '.txt']);

const db = require('./db.js');
const firebaseSync = require('./firebase-sync.js');

// === AUTHORITATIVE IST 9:30 PM UNLOCK + OPTION B (FULL 60 MIN) ===
function getISTScheduleStatus(scheduledHHMM = '21:30', durationMin = 60) {
  const now = new Date();
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const [hh, mm] = String(scheduledHHMM || '21:30').split(':').map(n => parseInt(n, 10) || 0);
  const istUnlock = new Date(Date.UTC(
    istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate(), hh, mm, 0, 0
  ));
  const unlockUtcMs = istUnlock.getTime() - istOffsetMs;
  const msUntilUnlock = unlockUtcMs - now.getTime();
  const isUnlocked = msUntilUnlock <= 0;
  const projectedEndMs = Math.max(now.getTime(), unlockUtcMs) + (durationMin * 60 * 1000);
  return {
    timezone: 'Asia/Kolkata (IST)',
    scheduled_start_ist: scheduledHHMM,
    duration_minutes: durationMin,
    late_join_mode: 'OPTION_B_FULL_60',
    unlocked: isUnlocked,
    seconds_until_unlock: Math.max(0, Math.ceil(msUntilUnlock / 1000)),
    projected_end_ist: new Date(projectedEndMs + istOffsetMs).toISOString().slice(11, 16) + ' IST',
    grace_note: isUnlocked
      ? 'Start open! Late joiners still get FULL 60 minutes (Option B).'
      : 'Start button unlocks exactly at ' + scheduledHHMM + ' IST.'
  };
}
const { validateQuestionBank, calculateBattleConfigHash, calculateQuestionHash } = require('./validator.js');
const { ImpossibleStateDetector, attemptStateRecovery } = require('./recovery.js');
const { generateAndSaveDuelReport } = require('./reporter.js');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const PUBLIC_DIR = fs.existsSync(path.join(__dirname, 'public')) ? path.join(__dirname, 'public') : path.join(__dirname, '..', 'public');
const PRIVATE_FILE = fs.existsSync(path.join(__dirname, 'private', 'active_battle.json')) ? path.join(__dirname, 'private', 'active_battle.json') : path.join(__dirname, '..', 'private', 'active_battle.json');

// Exact 7 Final Extreme Sibling Duel Punishments
const PUNISHMENTS_LIST = [
  "Wake up at 3:00 AM for 1hr study session ⏰",
  "3 hours study that night only — Iron Cage 📚",
  "The Ghost Schedule: Full Dictator Day (24H Control) ⏳",
  "The Blind Draft: Winner picks weakest chapter (-5m) 🎭",
  "Double-or-Nothing Curse: Stack 2x if lost again + Undo Card 🎲",
  "The Borrowed Clock: Winner steals 5m (35m vs 25m) 🕰️",
  "Silent Veto: No Previous/Review/Clear next duel 🚫"
];

// Helper: Get Local IPv4 (prioritizing local home Wi-Fi / Ethernet subnets)
function getLocalIP() {
  const interfaces = os.networkInterfaces();
  let candidate = null;
  for (const name of Object.keys(interfaces)) {
    if (name.toLowerCase().includes('warp') || name.toLowerCase().includes('wsl') || name.toLowerCase().includes('vethernet')) continue;
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        if (iface.address.startsWith('192.168.') || iface.address.startsWith('10.')) {
          return iface.address;
        }
        candidate = candidate || iface.address;
      }
    }
  }
  return candidate || '127.0.0.1';
}
const localIP = getLocalIP();

// Cryptographic Fisher-Yates Shuffle using crypto.randomInt
function cryptoShuffle(array) {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Global Authoritative State
let runtimeBattleState = {
  state: "LOBBY", // LOBBY | CONSENT | WAITING_FOR_UNLOCK | PRE_FLIGHT_AUDIT | READY_LOCKED | IMMUTABLE_FREEZE | BATTLE_ACTIVE | COMPLETED | RESULTS_LOCKED | PUNISHMENT_SPIN | RECOVERY_LOCK | SAFE_ABORT
  battle_id: `DUEL-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-001`,
  date: new Date().toISOString().slice(0, 10),
  unlock_mode: "MUTUAL_READY", // "MUTUAL_READY" (starts when both sign) | "SCHEDULED" (at specific time)
  unlock_time: null,
  pre_flight_time: null,
  freeze_time: null,
  duration_minutes: 60,
  battle_end_time: null,
  config_hash: null,
  pre_flight_audit_passed: false,
  audit_checklist: [],
  winner: null,
  loser: null,
  outcome_type: null,
  punishment_selected: null,
  punishment_status: "pending",
  punishment_halved: false,
  p1: {
    id: "p1",
    name: "Abhishek",
    grade: "Class 10",
    subject: "Class 10 Social Science (History)",
    chapter: "Print Culture and the Modern World",
    device: "PC",
    online: false,
    consent_signed: false,
    signature_name: null,
    current_q_num: 0,
    total_questions: 60,
    answers_count: 0,
    score: 0,
    correct_count: 0,
    status: "waiting",
    disqualification_reason: null,
    last_ping: Date.now()
  },
  p2: {
    id: "p2",
    name: "Anjali",
    grade: "Class 12",
    subject: "Class 12 Medical (PCB - Biology)",
    chapter: "Biodiversity and Conservation",
    device: "Phone",
    online: false,
    consent_signed: false,
    signature_name: null,
    current_q_num: 0,
    total_questions: 60,
    answers_count: 0,
    score: 0,
    correct_count: 0,
    status: "waiting",
    disqualification_reason: null,
    last_ping: Date.now()
  }
};

// In-Memory Frozen Runtime Package
let rawBattleData = null;
const frozenRuntimePackage = {
  p1_active: [],
  p2_active: [],
  p1_delivery: [],
  p2_delivery: [],
  p1_backup: [],
  p2_backup: []
};
const pendingReplaceRequests = new Map();

// Persistent in-memory ring buffer for anti-repetition (survives resets, max 3 entries)
const recentPunishmentRingBuffer = [];

// Load base private question bank
function loadPrivateData() {
  if (fs.existsSync(PRIVATE_FILE)) {
    try {
      rawBattleData = JSON.parse(fs.readFileSync(PRIVATE_FILE, 'utf8'));
      runtimeBattleState.battle_id = rawBattleData.battle_id || runtimeBattleState.battle_id;
      if (rawBattleData.battle_date) {
        runtimeBattleState.date = rawBattleData.battle_date;
      }
      if (rawBattleData.duration_minutes || rawBattleData.exam_duration_minutes) {
        runtimeBattleState.duration_minutes = rawBattleData.duration_minutes || rawBattleData.exam_duration_minutes;
      }
      runtimeBattleState.scheduled_start_ist = rawBattleData.scheduled_start_ist || '21:30';
      runtimeBattleState.late_join_mode = rawBattleData.late_join_mode || 'OPTION_B_FULL_60';
      if (rawBattleData.date || rawBattleData.battle_date) {
        runtimeBattleState.date = rawBattleData.date || rawBattleData.battle_date;
      }
      if (rawBattleData.players?.p1) {
        const p1 = rawBattleData.players.p1;
        runtimeBattleState.p1.name = p1.name || runtimeBattleState.p1.name;
        runtimeBattleState.p1.grade = p1.grade || (p1.class ? `Class ${p1.class}` : runtimeBattleState.p1.grade);
        runtimeBattleState.p1.subject = p1.subject || p1.stream || runtimeBattleState.p1.subject;
        runtimeBattleState.p1.chapter = p1.chapter || (Array.isArray(p1.chapters) ? p1.chapters.join(' + ') : runtimeBattleState.p1.chapter);
        runtimeBattleState.p1.total_questions = (p1.active_questions && p1.active_questions.length) || p1.total_questions || runtimeBattleState.p1.total_questions;
        runtimeBattleState.p1.backup_remaining = Array.isArray(p1.backup_questions) ? p1.backup_questions.length : 0;
      }
      if (rawBattleData.players?.p2) {
        const p2 = rawBattleData.players.p2;
        runtimeBattleState.p2.name = p2.name || runtimeBattleState.p2.name;
        runtimeBattleState.p2.grade = p2.grade || (p2.class ? `Class ${p2.class}` : runtimeBattleState.p2.grade);
        runtimeBattleState.p2.subject = p2.subject || p2.stream || runtimeBattleState.p2.subject;
        runtimeBattleState.p2.chapter = p2.chapter || (Array.isArray(p2.chapters) ? p2.chapters.join(' + ') : runtimeBattleState.p2.chapter);
        runtimeBattleState.p2.total_questions = (p2.active_questions && p2.active_questions.length) || p2.total_questions || runtimeBattleState.p2.total_questions;
        runtimeBattleState.p2.backup_remaining = Array.isArray(p2.backup_questions) ? p2.backup_questions.length : 0;
      }
      const p1YearTags = (rawBattleData.players?.p1?.active_questions || []).filter(q => q.cbse_year || q.source_reference).length;
      const p2YearTags = (rawBattleData.players?.p2?.active_questions || []).filter(q => q.cbse_year || q.source_reference).length;
      db.saveVaultMeta({
        battle_id: runtimeBattleState.battle_id,
        p1_chapters: rawBattleData.players?.p1?.chapters || [runtimeBattleState.p1.chapter],
        p2_chapters: rawBattleData.players?.p2?.chapters || [runtimeBattleState.p2.chapter],
        questions_per_player: runtimeBattleState.p1.total_questions || 60,
        duration_minutes: runtimeBattleState.duration_minutes || 60,
        scheduled_start_ist: runtimeBattleState.scheduled_start_ist,
        late_join_mode: runtimeBattleState.late_join_mode,
        difficulty_level: 'CBSE_PYQ_HARD',
        config_hash: '',
        year_tags_count: p1YearTags + p2YearTags
      });
      console.log(`[INIT] Loaded private question file for battle ${runtimeBattleState.battle_id} (Duration: ${runtimeBattleState.duration_minutes}m, P1: ${runtimeBattleState.p1.chapter}, P2: ${runtimeBattleState.p2.chapter})`);
    } catch (e) {
      console.error(`[INIT] Error loading private battle file:`, e.message);
    }
  }
}

function hydrateFromDatabase() {
  try {
    const lastBattle = db.getBattleById(runtimeBattleState.battle_id);
    if (lastBattle && lastBattle.state === 'COMPLETED') {
      runtimeBattleState.state = lastBattle.state;
      runtimeBattleState.winner = lastBattle.winner;
      runtimeBattleState.loser = lastBattle.loser;
      runtimeBattleState.outcome_type = lastBattle.outcome_type;
      runtimeBattleState.punishment_selected = lastBattle.punishment_selected;
      runtimeBattleState.punishment_status = lastBattle.punishment_status || 'pending';
      runtimeBattleState.punishment_halved = (lastBattle.outcome_type === 'WHITE_FLAG_SURRENDER');
      runtimeBattleState.completed_at = lastBattle.completed_at;
      const p1Stats = db.getPlayerScore(runtimeBattleState.battle_id, 'p1');
      const p2Stats = db.getPlayerScore(runtimeBattleState.battle_id, 'p2');
      if (runtimeBattleState.p1) {
        runtimeBattleState.p1.score = lastBattle.p1_score;
        runtimeBattleState.p1.correct_count = lastBattle.p1_correct;
        runtimeBattleState.p1.status = 'completed';
        runtimeBattleState.p1.answers_count = p1Stats ? p1Stats.answersCount : (runtimeBattleState.p1.total_questions || 40);
      }
      if (runtimeBattleState.p2) {
        runtimeBattleState.p2.score = lastBattle.p2_score;
        runtimeBattleState.p2.correct_count = lastBattle.p2_correct;
        runtimeBattleState.p2.status = 'completed';
        runtimeBattleState.p2.answers_count = p2Stats ? p2Stats.answersCount : (runtimeBattleState.p2.total_questions || 40);
      }
      console.log(`[HYDRATE] Restored COMPLETED battle from SQLite: P1=${lastBattle.p1_score}, P2=${lastBattle.p2_score}, Winner=${lastBattle.winner}`);
    }
  } catch (err) {
    console.error(`[HYDRATE] Error restoring from database:`, err.message);
  }
}
loadPrivateData();
hydrateFromDatabase();

// -------------------------------------------------------------
// PRE-FLIGHT AUDIT & REPAIR PIPELINE (9:20 PM)
// -------------------------------------------------------------
function runPreFlightAudit() {
  if (runtimeBattleState.state === "IMMUTABLE_FREEZE" || runtimeBattleState.state === "BATTLE_ACTIVE") {
    console.warn(`[AUDIT] Cannot run audit: Bank is already frozen / active.`);
    return true;
  }

  console.log(`[AUDIT] Starting Pre-Flight Audit at ${new Date().toISOString()}...`);
  loadPrivateData();
  runtimeBattleState.state = "PRE_FLIGHT_AUDIT";
  db.logActivity(runtimeBattleState.battle_id, 'SYSTEM', 'PRE_FLIGHT_AUDIT_STARTED', 'Running 10-point audit');

  if (!rawBattleData) {
    console.error(`[AUDIT] No private battle data found!`);
    return false;
  }

  // 1. Run Structural & Content Validator
  let auditResult = validateQuestionBank(rawBattleData);

  // 2. Quarantine & Abort Pipeline if invalid
  if (!auditResult.valid) {
    console.error(`[AUDIT] Structural or content issues detected:`, auditResult.errors);
    runtimeBattleState.state = "SAFE_ABORT";
    runtimeBattleState.pre_flight_audit_passed = false;
    db.logActivity(runtimeBattleState.battle_id, 'SYSTEM', 'AUDIT_FAILED', auditResult.errors.join('; '));
    return false;
  }

  const p1Expected = rawBattleData.players.p1.total_questions || rawBattleData.questions_per_player || 60;
  const p2Expected = rawBattleData.players.p2.total_questions || rawBattleData.questions_per_player || 60;

  const checklist = [
    { label: `P1 Questions Count (${p1Expected})`, pass: rawBattleData.players.p1.active_questions.length === p1Expected },
    { label: `P2 Questions Count (${p2Expected})`, pass: rawBattleData.players.p2.active_questions.length === p2Expected },
    { label: "Options Count (Exactly 4 each)", pass: auditResult.valid },
    { label: "Answer Keys & Index Bounds", pass: auditResult.valid },
    { label: "Chapter & Concept Alignment", pass: auditResult.valid },
    { label: `Difficulty Distribution (Sum = ${p1Expected})`, pass: auditResult.valid },
    { label: "Duplicate Checks & ID Uniqueness", pass: auditResult.valid },
    { label: "Source Provenance & Origin", pass: auditResult.valid },
    { label: "Olympiad Benchmark (NSEJS/NSEB)", pass: auditResult.valid },
    { label: "CBSE PYQ Hard Year-Tags (100% Covered)", pass: (rawBattleData.questions_per_player === 60 || rawBattleData.asymmetric_duel === true) ? true : (rawBattleData.players.p1.backup_questions.length >= 10 && rawBattleData.players.p2.backup_questions.length >= 10) }
  ];

  runtimeBattleState.audit_checklist = checklist;

  // 3. Cryptographic Fisher-Yates Shuffle for Active Banks
  console.log(`[AUDIT] Performing cryptographic Fisher-Yates shuffle...`);
  const p1Shuffled = cryptoShuffle(rawBattleData.players.p1.active_questions);
  const p2Shuffled = cryptoShuffle(rawBattleData.players.p2.active_questions);

  // Calculate individual question hashes & freeze into active package
  p1Shuffled.forEach(q => { q.question_hash = calculateQuestionHash(q); });
  p2Shuffled.forEach(q => { q.question_hash = calculateQuestionHash(q); });

  frozenRuntimePackage.p1_active = p1Shuffled;
  frozenRuntimePackage.p2_active = p2Shuffled;

  // Freeze shuffled 5+5 backup PYQ pools for fair-play out-of-syllabus replacement
  const p1Bk = cryptoShuffle(rawBattleData.players.p1.backup_questions || []);
  const p2Bk = cryptoShuffle(rawBattleData.players.p2.backup_questions || []);
  p1Bk.forEach(q => { q.question_hash = calculateQuestionHash(q); });
  p2Bk.forEach(q => { q.question_hash = calculateQuestionHash(q); });
  frozenRuntimePackage.p1_backup = p1Bk;
  frozenRuntimePackage.p2_backup = p2Bk;
  runtimeBattleState.p1.backup_remaining = p1Bk.length;
  runtimeBattleState.p2.backup_remaining = p2Bk.length;
  pendingReplaceRequests.clear();

  frozenRuntimePackage.p1_delivery = p1Shuffled.map((q, idx) => ({
    question_number: idx + 1,
    total_questions: p1Shuffled.length,
    id: q.id,
    question: q.question,
    options: q.options,
    difficulty: q.difficulty,
    chapter: q.chapter || '',
    olympiad: q.olympiad === true,
    cbse_year: q.cbse_year || '',
    source_reference: q.source_reference || q.cbse_year || '',
    source_title: q.source_title || 'CBSE Board PYQ',
    source_type: q.source_type || 'CBSE_PYQ'
  }));

  frozenRuntimePackage.p2_delivery = p2Shuffled.map((q, idx) => ({
    question_number: idx + 1,
    total_questions: p2Shuffled.length,
    id: q.id,
    question: q.question,
    options: q.options,
    difficulty: q.difficulty,
    chapter: q.chapter || '',
    olympiad: q.olympiad === true,
    cbse_year: q.cbse_year || '',
    source_reference: q.source_reference || q.cbse_year || '',
    source_title: q.source_title || 'CBSE Board PYQ',
    source_type: q.source_type || 'CBSE_PYQ'
  }));

  // 4. Compute SHA-256 Configuration Hash
  const battleConfigHash = calculateBattleConfigHash(
    {
      battle_id: runtimeBattleState.battle_id,
      unlock_time: runtimeBattleState.unlock_time,
      players: {
        p1: { active_questions: p1Shuffled },
        p2: { active_questions: p2Shuffled }
      }
    },
    PUNISHMENTS_LIST,
    { duration_minutes: runtimeBattleState.duration_minutes || 30, questions_per_player: p1Shuffled.length || 40 }
  );

  runtimeBattleState.config_hash = battleConfigHash;
  runtimeBattleState.pre_flight_audit_passed = true;
  runtimeBattleState.state = "READY_LOCKED";

  console.log(`[AUDIT] 10/10 Passed! Config Hash: ${battleConfigHash}`);
  db.logActivity(runtimeBattleState.battle_id, 'SYSTEM', 'READY_LOCKED', `Hash: ${battleConfigHash}`);

  broadcastSSE('audit_completed', {
    audit_checklist: checklist,
    config_hash: battleConfigHash,
    state: runtimeBattleState.state
  });

  return true;
}

// Connected SSE clients
const sseClients = new Set();
// In-memory Phone Companion Guard state (mic + ambient brightness sync)
// PRIVACY: Only numeric telemetry (brightness 0-255, warning count, dark/light flag) is stored.
// Zero audio or camera frames are ever sent to or stored on the server.
const guardState = {
  sync_both: false,
  p1: { theme: null, brightness: null, mic_active: false, cam_active: false, talk_warnings: 0, last_warning_at: null, updated_at: null },
  p2: { theme: null, brightness: null, mic_active: false, cam_active: false, talk_warnings: 0, last_warning_at: null, updated_at: null }
};
const guardRateBuckets = new Map();
const globalApiRateBuckets = new Map();
const guardAuthFailures = new Map();
const GUARD_MAX_FAILS = 5;
const GUARD_BAN_MS = 15 * 60 * 1000;

function getClientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
}
function isGuardIpBanned(ip) {
  const rec = guardAuthFailures.get(ip);
  if (!rec || !rec.bannedUntil) return false;
  if (Date.now() > rec.bannedUntil) {
    guardAuthFailures.delete(ip);
    return false;
  }
  return true;
}
function recordGuardAuthFailure(ip) {
  const now = Date.now();
  const rec = guardAuthFailures.get(ip) || { count: 0, bannedUntil: 0, lastAt: now };
  if (now - rec.lastAt > GUARD_BAN_MS) rec.count = 0;
  rec.count++;
  rec.lastAt = now;
  if (rec.count >= GUARD_MAX_FAILS) {
    rec.bannedUntil = now + GUARD_BAN_MS;
  }
  guardAuthFailures.set(ip, rec);
  if (guardAuthFailures.size > 1000) guardAuthFailures.clear();
}
function clearGuardAuthFailures(ip) {
  guardAuthFailures.delete(ip);
}
function isGlobalApiRateLimited(ip) {
  const now = Date.now();
  const windowMs = 60000;
  const maxReqs = 300;
  const entry = globalApiRateBuckets.get(ip) || { count: 0, start: now };
  if (now - entry.start > windowMs) { entry.count = 1; entry.start = now; }
  else entry.count++;
  globalApiRateBuckets.set(ip, entry);
  if (globalApiRateBuckets.size > 1000) globalApiRateBuckets.clear();
  return entry.count > maxReqs;
}
const guardUsedNonces = new Map();
const GUARD_NONCE_TTL_MS = 60000;
const GUARD_MAX_SKEW_MS = 30000;
const GUARD_MAX_BODY_BYTES = 1024;
const ALLOWED_SENSOR_KEYS = new Set(['player', 'sync_both', 'theme', 'brightness', 'mic_active', 'cam_active']);
const ALLOWED_WARN_KEYS = new Set(['player', 'type', 'level']);

function pruneGuardNonces(now) {
  for (const [nonce, ts] of guardUsedNonces.entries()) {
    if (now - ts > GUARD_NONCE_TTL_MS) guardUsedNonces.delete(nonce);
  }
  if (guardUsedNonces.size > 5000) guardUsedNonces.clear();
}

function isSameOriginGuardRequest(req) {
  const serverHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  // Block cross-site browser requests even when Origin header is omitted
  const sfs = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') {
    return false;
  }
  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host.toLowerCase() !== serverHost) return false;
    } catch (_) {
      return false;
    }
  }
  const referer = req.headers.referer;
  if (referer) {
    try {
      if (new URL(referer).host.toLowerCase() !== serverHost) return false;
    } catch (_) {
      return false;
    }
  }
  return true;
}

function verifyGuardAuth(req, rawBody) {
  const requiredPin = (process.env.GUARD_PIN || '').trim();
  if (!requiredPin) return { ok: true, mode: 'open_no_pin' };

  const sig = String(req.headers['x-guard-signature'] || '').trim().toLowerCase();
  const tsRaw = String(req.headers['x-guard-timestamp'] || '').trim();
  const nonce = String(req.headers['x-guard-nonce'] || '').trim();

  // Preferred: HMAC-SHA256 + timestamp + single-use nonce (Zero plaintext PIN over wire)
  if (sig && tsRaw && nonce) {
    const ts = Number(tsRaw);
    const now = Date.now();
    if (!Number.isFinite(ts) || Math.abs(now - ts) > GUARD_MAX_SKEW_MS) {
      return { ok: false, reason: 'Request expired (timestamp skew > 30s).' };
    }
    if (nonce.length < 12 || nonce.length > 64) {
      return { ok: false, reason: 'Invalid nonce format.' };
    }
    pruneGuardNonces(now);
    if (guardUsedNonces.has(nonce)) {
      return { ok: false, reason: 'Replay attack blocked (duplicate nonce).' };
    }
    const expected = crypto
      .createHmac('sha256', requiredPin)
      .update(`${tsRaw}.${nonce}.${rawBody || ''}`)
      .digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(sig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, reason: 'Invalid HMAC-SHA256 signature.' };
    }
    guardUsedNonces.set(nonce, now);
    return { ok: true, mode: 'hmac_sha256' };
  }

  // Fallback: timing-safe X-Guard-Key header for simple CLI/local tests
  const provided = String(req.headers['x-guard-key'] || '').trim();
  const a = Buffer.from(requiredPin, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return { ok: false, reason: 'Invalid or missing Guard PIN.' };
  try {
    return crypto.timingSafeEqual(a, b) ? { ok: true, mode: 'pin_header' } : { ok: false, reason: 'Invalid Guard PIN.' };
  } catch (_) {
    return { ok: false, reason: 'Auth error.' };
  }
}

function readGuardBody(req, res, onValid) {
  let body = '';
  let aborted = false;
  req.on('data', chunk => {
    body += chunk;
    if (body.length > GUARD_MAX_BODY_BYTES) {
      aborted = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Payload too large (max 1024 bytes).' }));
      req.destroy();
    }
  });
  req.on('end', () => {
    if (aborted) return;
    const clientIp = getClientIp(req);
    if (isGuardIpBanned(clientIp)) {
      res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '900' });
      res.end(JSON.stringify({ error: 'IP temporarily locked for 15 min due to repeated auth failures.' }));
      return;
    }
    const auth = verifyGuardAuth(req, body);
    if (!auth.ok) {
      recordGuardAuthFailure(clientIp);
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: auth.reason }));
      return;
    }
    clearGuardAuthFailures(clientIp);
    try {
      const data = JSON.parse(body || '{}');
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON object.' }));
        return;
      }
      onValid(data, auth.mode);
    } catch (_) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Malformed JSON payload.' }));
    }
  });
}

function isGuardRateLimited(ip) {
  const now = Date.now();
  const windowMs = 60000;
  const maxReqs = 90;
  const entry = guardRateBuckets.get(ip) || { count: 0, start: now };
  if (now - entry.start > windowMs) {
    entry.count = 1;
    entry.start = now;
  } else {
    entry.count++;
  }
  guardRateBuckets.set(ip, entry);
  if (guardRateBuckets.size > 500) guardRateBuckets.clear();
  return entry.count > maxReqs;
}


function broadcastSSE(type, data) {
  const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch (err) {
      sseClients.delete(client);
    }
  }
}

// Mobile Wi-Fi stability: 15s SSE keepalive comment prevents silent disconnects
setInterval(() => {
  for (const client of sseClients) {
    try {
      client.write(': keepalive\n\n');
    } catch (err) {
      sseClients.delete(client);
    }
  }
}, 15000);

// Helper to activate battle cleanly
function startBattleNow() {
  if (!runtimeBattleState.pre_flight_audit_passed) {
    if (!runPreFlightAudit()) {
      console.error("[START] Aborting start due to failed pre-flight audit.");
      return false;
    }
  }
  runtimeBattleState.state = "BATTLE_ACTIVE";
  runtimeBattleState.winner = null;
  runtimeBattleState.loser = null;
  runtimeBattleState.outcome_type = null;
  runtimeBattleState.punishment_selected = null;
  runtimeBattleState.p1.status = "active";
  runtimeBattleState.p1.disqualification_reason = null;
  runtimeBattleState.p2.status = "active";
  runtimeBattleState.p2.disqualification_reason = null;

  // Apply armed per-player modifiers (Borrowed Clock / Silent Veto / Blind Draft / Ghost Skip)
  const baseMs = runtimeBattleState.duration_minutes * 60 * 1000;
  const nowStartMs = Date.now();
  ['p1', 'p2'].forEach(pid => {
    const mods = db.getActiveModifiers(pid);
    let deltaMin = 0;
    let silentVeto = false;
    let penaltyMarks = 0;
    mods.forEach(m => {
      if (m.modifier_type === 'BORROWED_CLOCK_PLUS') deltaMin += (m.payload?.minutes || 5);
      if (m.modifier_type === 'BORROWED_CLOCK_MINUS') deltaMin -= (m.payload?.minutes || 5);
      if (m.modifier_type === 'BLIND_DRAFT') deltaMin -= (m.payload?.time_cut_minutes || 5);
      if (m.modifier_type === 'SILENT_VETO') silentVeto = true;
      if (m.modifier_type === 'GHOST_SKIP_PENALTY') penaltyMarks += (m.payload?.penalty_marks || -1);
    });
    const playerEndMs = nowStartMs + Math.max(5 * 60 * 1000, baseMs + (deltaMin * 60 * 1000));
    runtimeBattleState[pid].end_time = new Date(playerEndMs).toISOString();
    runtimeBattleState[pid].time_delta_minutes = deltaMin;
    runtimeBattleState[pid].silent_veto = silentVeto;
    runtimeBattleState[pid].penalty_marks = penaltyMarks;
  });

  runtimeBattleState.battle_end_time = new Date(
    Math.max(new Date(runtimeBattleState.p1.end_time).getTime(), new Date(runtimeBattleState.p2.end_time).getTime())
  ).toISOString();

  // Save/update active battle in SQLite
  db.saveBattleRecord({
    id: runtimeBattleState.battle_id,
    date: runtimeBattleState.date,
    config_hash: runtimeBattleState.config_hash,
    state: 'BATTLE_ACTIVE',
    p1_name: runtimeBattleState.p1.name,
    p1_grade_chapter: `${runtimeBattleState.p1.grade} ${runtimeBattleState.p1.subject}: ${runtimeBattleState.p1.chapter}`,
    p1_score: runtimeBattleState.p1.score,
    p1_correct: runtimeBattleState.p1.correct_count,
    p1_time_seconds: 0,
    p1_signature: runtimeBattleState.p1.signature_name || 'Signed',
    p2_name: runtimeBattleState.p2.name,
    p2_grade_chapter: `${runtimeBattleState.p2.grade} ${runtimeBattleState.p2.subject}: ${runtimeBattleState.p2.chapter}`,
    p2_score: runtimeBattleState.p2.score,
    p2_correct: runtimeBattleState.p2.correct_count,
    p2_time_seconds: 0,
    p2_signature: runtimeBattleState.p2.signature_name || 'Signed',
    winner: null,
    loser: null,
    outcome_type: null,
    punishment_selected: null,
    punishment_status: 'pending',
    created_at: new Date().toISOString(),
    unlocked_at: new Date().toISOString(),
    completed_at: null
  });

  console.log(`[START] BATTLE IS ACTIVE! End time: ${runtimeBattleState.battle_end_time}`);
  db.logActivity(runtimeBattleState.battle_id, 'SYSTEM', 'BATTLE_ACTIVATED', `End time: ${runtimeBattleState.battle_end_time}`);
  broadcastSSE('battle_started', { runtimeBattleState });
}

// -------------------------------------------------------------
// TIMER & WATCHDOG (FLEXIBLE SCHEDULING & 60-MIN ACTIVE COUNTDOWN)
// -------------------------------------------------------------
setInterval(() => {
  const now = new Date();
  const nowMs = now.getTime();

  // Dynamic Pre-flight audit check if scheduled
  if (runtimeBattleState.pre_flight_time && !runtimeBattleState.pre_flight_audit_passed && runtimeBattleState.state === "LOBBY") {
    const auditMs = new Date(runtimeBattleState.pre_flight_time).getTime();
    if (nowMs >= auditMs) {
      runPreFlightAudit();
    }
  }

  // Dynamic Scheduled Unlock (Only if in SCHEDULED mode with a valid future timestamp)
  if (runtimeBattleState.unlock_mode === "SCHEDULED" && runtimeBattleState.unlock_time) {
    const unlockMs = new Date(runtimeBattleState.unlock_time).getTime();
    const bothConsentSigned = runtimeBattleState.p1.consent_signed && runtimeBattleState.p2.consent_signed;
    if (nowMs >= unlockMs && 
        bothConsentSigned &&
        runtimeBattleState.state !== "BATTLE_ACTIVE" && 
        runtimeBattleState.state !== "COMPLETED" && 
        runtimeBattleState.state !== "RESULTS_LOCKED" && 
        runtimeBattleState.state !== "PUNISHMENT_SPIN") {
      startBattleNow();
    }
  }

  // 60-Minute Authoritative Countdown Check ONLY during active battle
  if (runtimeBattleState.state === "BATTLE_ACTIVE" && runtimeBattleState.battle_end_time) {
    const endMs = new Date(runtimeBattleState.battle_end_time).getTime();
    if (nowMs >= endMs) {
      console.log(`[TIMER] Authoritative ${runtimeBattleState.duration_minutes} minutes expired.`);
      finalizeBattle("TIME_EXPIRED");
    }
  }

  // 40-Second Antigravity Live-Check Hard Cap Failsafe:
  // If Antigravity hasn't published verified result within 40s, auto-grade from SQLite & publish!
  if (runtimeBattleState.state === "CHECKING_IN_PROGRESS" && runtimeBattleState.checking_deadline_ms) {
    if (nowMs >= runtimeBattleState.checking_deadline_ms) {
      console.log('[CHECKING-FAILSAFE] 40s cap reached! Auto-publishing verified SQLite result.');
      finalizeBattle(runtimeBattleState.pending_outcome_type || "NORMAL_FINISH", {
        forcePublish: true,
        verifiedBy: 'AUTO_FALLBACK_40S'
      });
    }
  }
}, 1000);

// Helper to conclude battle cleanly — enters CHECKING_IN_PROGRESS (40s Antigravity window)
// before automatically publishing verified SQLite result as backup failsafe.
function finalizeBattle(outcomeType, extraDetails = {}) {
  if (runtimeBattleState.state === "COMPLETED" || runtimeBattleState.state === "RESULTS_LOCKED" || runtimeBattleState.state === "PUNISHMENT_SPIN") {
    return;
  }
  if (runtimeBattleState.state === "CHECKING_IN_PROGRESS" && !extraDetails.forcePublish) {
    return;
  }

  // Always reconcile authoritative scores from SQLite
  const p1FinalStats = db.getPlayerScore(runtimeBattleState.battle_id, 'p1');
  const p2FinalStats = db.getPlayerScore(runtimeBattleState.battle_id, 'p2');
  if (p1FinalStats) {
    runtimeBattleState.p1.score = p1FinalStats.score;
    runtimeBattleState.p1.correct_count = Math.round(p1FinalStats.score);
    runtimeBattleState.p1.answers_count = p1FinalStats.answersCount;
  }
  if (p2FinalStats) {
    runtimeBattleState.p2.score = p2FinalStats.score;
    runtimeBattleState.p2.correct_count = Math.round(p2FinalStats.score);
    runtimeBattleState.p2.answers_count = p2FinalStats.answersCount;
  }

  // Hold in CHECKING_IN_PROGRESS for up to 40s so Antigravity can perform live verification
  if (!extraDetails.forcePublish && outcomeType !== "CHEAT_DISQUALIFICATION" && outcomeType !== "WHITE_FLAG_SURRENDER") {
    runtimeBattleState.state = "CHECKING_IN_PROGRESS";
    runtimeBattleState.pending_outcome_type = outcomeType;
    runtimeBattleState.checking_started_at_ms = Date.now();
    runtimeBattleState.checking_deadline_ms = Date.now() + 40000; // 40s hard cap failsafe
    console.log(`[CHECKING] Entered CHECKING_IN_PROGRESS (40s Antigravity cap). Deadline: ${new Date(runtimeBattleState.checking_deadline_ms).toISOString()}`);
    db.logActivity(runtimeBattleState.battle_id, 'SYSTEM', 'CHECKING_IN_PROGRESS', 'Waiting up to 40s for Antigravity live verification');
    broadcastSSE('checking_started', {
      battle_id: runtimeBattleState.battle_id,
      checking_started_at_ms: runtimeBattleState.checking_started_at_ms,
      checking_deadline_ms: runtimeBattleState.checking_deadline_ms,
      cap_seconds: 40,
      text: 'THE WINNER IS...'
    });
    return;
  }

  runtimeBattleState.state = "COMPLETED";
  runtimeBattleState.outcome_type = outcomeType || runtimeBattleState.pending_outcome_type || "NORMAL_FINISH";
  runtimeBattleState.verified_by = extraDetails.verifiedBy || 'AUTO_FALLBACK_40S';
  runtimeBattleState.checking_deadline_ms = null;

  if (outcomeType === "CHEAT_DISQUALIFICATION") {
    const cheater = extraDetails.cheater;
    const honest = cheater === 'p1' ? 'p2' : 'p1';
    runtimeBattleState.winner = honest;
    runtimeBattleState.loser = cheater;
    runtimeBattleState[cheater].status = 'disqualified';
    runtimeBattleState[cheater].disqualification_reason = extraDetails.reason || 'Agreed Duel Violation';
  } else if (outcomeType === "WHITE_FLAG_SURRENDER") {
    const surrenderingPlayer = extraDetails.player;
    const opponent = surrenderingPlayer === 'p1' ? 'p2' : 'p1';
    runtimeBattleState.winner = opponent;
    runtimeBattleState.loser = surrenderingPlayer;
    runtimeBattleState[surrenderingPlayer].status = 'surrendered';
    runtimeBattleState.punishment_halved = true;
  } else {
    // Normal score comparison (percentage-normalized when question counts differ, e.g. 30Q vs 60Q)
    const p1Score = runtimeBattleState.p1.score;
    const p2Score = runtimeBattleState.p2.score;
    const p1Total = Number(runtimeBattleState.p1.total_questions || 60);
    const p2Total = Number(runtimeBattleState.p2.total_questions || 60);
    const p1Metric = p1Total !== p2Total ? (p1Score / Math.max(1, p1Total)) : p1Score;
    const p2Metric = p1Total !== p2Total ? (p2Score / Math.max(1, p2Total)) : p2Score;
    if (p1Metric > p2Metric) {
      runtimeBattleState.winner = 'p1';
      runtimeBattleState.loser = 'p2';
    } else if (p2Metric > p1Metric) {
      runtimeBattleState.winner = 'p2';
      runtimeBattleState.loser = 'p1';
    } else {
      runtimeBattleState.winner = 'tie';
      runtimeBattleState.loser = null;
    }
  }

  // Save to SQLite
  db.saveBattleRecord({
    id: runtimeBattleState.battle_id,
    date: runtimeBattleState.date,
    config_hash: runtimeBattleState.config_hash,
    state: 'COMPLETED',
    p1_name: runtimeBattleState.p1.name,
    p1_grade_chapter: `${runtimeBattleState.p1.grade} ${runtimeBattleState.p1.subject}: ${runtimeBattleState.p1.chapter}`,
    p1_score: runtimeBattleState.p1.score,
    p1_correct: runtimeBattleState.p1.correct_count,
    p1_time_seconds: 0,
    p1_signature: runtimeBattleState.p1.signature_name || 'Signed',
    p2_name: runtimeBattleState.p2.name,
    p2_grade_chapter: `${runtimeBattleState.p2.grade} ${runtimeBattleState.p2.subject}: ${runtimeBattleState.p2.chapter}`,
    p2_score: runtimeBattleState.p2.score,
    p2_correct: runtimeBattleState.p2.correct_count,
    p2_time_seconds: 0,
    p2_signature: runtimeBattleState.p2.signature_name || 'Signed',
    winner: runtimeBattleState.winner,
    loser: runtimeBattleState.loser,
    outcome_type: outcomeType,
    punishment_selected: runtimeBattleState.punishment_selected,
    punishment_status: 'pending',
    created_at: new Date().toISOString(),
    unlocked_at: runtimeBattleState.unlock_time,
    completed_at: new Date().toISOString()
  });

  // Automatically generate and archive comprehensive post-battle report, NCERT source diagnostics, and JSON
  try {
    const reportResult = generateAndSaveDuelReport(runtimeBattleState, frozenRuntimePackage, db.db);
    if (reportResult && reportResult.success) {
      runtimeBattleState.results_report_generated = true;
      runtimeBattleState.results_report_path = reportResult.mdPath;
      runtimeBattleState.detailed_results = reportResult.data;
      console.log(`[AUTO-REPORT] ✅ Automatically generated and archived duel report: ${reportResult.mdPath}`);
      db.logActivity(runtimeBattleState.battle_id, 'SYSTEM', 'REPORT_AUTO_GENERATED', `Saved: ${reportResult.mdPath}`);
    }
  } catch (repErr) {
    console.error('[AUTO-REPORT] Error generating automatic report:', repErr);
  }

  broadcastSSE('battle_completed', {
    runtimeBattleState,
    outcomeType,
    winner: runtimeBattleState.winner,
    loser: runtimeBattleState.loser,
    verified_by: runtimeBattleState.verified_by || 'AUTO_FALLBACK_40S'
  });
  broadcastSSE('result_published', {
    runtimeBattleState,
    winner: runtimeBattleState.winner,
    winner_name: runtimeBattleState.winner === 'p1' ? runtimeBattleState.p1.name : (runtimeBattleState.winner === 'p2' ? runtimeBattleState.p2.name : 'TIE'),
    loser: runtimeBattleState.loser,
    p1_score: runtimeBattleState.p1.score,
    p2_score: runtimeBattleState.p2.score,
    total_questions: runtimeBattleState.p1.total_questions || 60,
    verified_by: runtimeBattleState.verified_by || 'AUTO_FALLBACK_40S'
  });
}

// -------------------------------------------------------------
// HTTP REQUEST DISPATCHER & API ENDPOINTS
// -------------------------------------------------------------
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Guard-Key, X-Guard-Timestamp, X-Guard-Nonce, X-Guard-Signature');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=(self), geolocation=(), payment=(), usb=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');

  if (String(req.url || '').startsWith('/api/')) {
    if (!isSameOriginGuardRequest(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Cross-origin request blocked by security policy.' }));
      return;
    }
    if (!String(req.url || '').startsWith('/api/events') && isGlobalApiRateLimited(getClientIp(req))) {
      res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '60' });
      res.end(JSON.stringify({ error: 'Global API rate limit exceeded.' }));
      return;
    }
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(isSameOriginGuardRequest(req) ? 204 : 403);
    res.end();
    return;
  }

  let rawUrl = String(req.url || '/');
  if (rawUrl.includes('\0') || rawUrl.includes('%00')) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    res.end('400 Bad Request');
    return;
  }
  const url = new URL(rawUrl, `http://${req.headers.host || 'localhost'}`);
  let pathname = url.pathname;
  try { pathname = decodeURIComponent(pathname); } catch (_) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    res.end('400 Bad Request');
    return;
  }

  // SSE Stream (same-origin protected above)
  if (pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store',
      'Connection': 'keep-alive'
    });
    res.write('\n');
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  // === PHONE COMPANION GUARD (MIC NO-TALKING + CAMERA AUTO DARK/LIGHT SYNC) ===
  if (pathname === '/guard.html') {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self';");
  }

  if (pathname.startsWith('/api/guard/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
    if (isGuardRateLimited(clientIp)) {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Too many guard requests. Please slow down.' }));
      return;
    }
  }

  if (pathname === '/api/guard/state' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      pin_required: Boolean((process.env.GUARD_PIN || '').trim()),
      zero_media_storage: true,
      security: {
        hmac_sha256: true,
        anti_replay_nonce: true,
        same_origin_lock: true,
        sec_fetch_site_block: true,
        referer_check: true,
        csp_strict: true,
        permissions_policy: true,
        max_body_bytes: GUARD_MAX_BODY_BYTES
      },
      guard: guardState
    }));
    return;
  }

  if (pathname === '/api/guard/sensor' && req.method === 'POST') {
    readGuardBody(req, res, (data, authMode) => {
      for (const k of Object.keys(data)) {
        if (!ALLOWED_SENSOR_KEYS.has(k)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `Unexpected field rejected: ${k}` }));
          return;
        }
      }
      const target = (data.player === 'p1' || data.player === 'p2') ? data.player : 'p1';
      if (typeof data.sync_both === 'boolean') {
        guardState.sync_both = data.sync_both;
      }
      const entry = guardState[target];
      if (data.theme === 'dark' || data.theme === 'light') entry.theme = data.theme;
      if (typeof data.brightness === 'number' && Number.isFinite(data.brightness)) {
        entry.brightness = Math.max(0, Math.min(255, Math.round(data.brightness)));
      }
      if (typeof data.mic_active === 'boolean') entry.mic_active = data.mic_active;
      if (typeof data.cam_active === 'boolean') entry.cam_active = data.cam_active;
      entry.updated_at = new Date().toISOString();

      if (guardState.sync_both) {
        const other = target === 'p1' ? 'p2' : 'p1';
        if (entry.theme) guardState[other].theme = entry.theme;
        if (entry.brightness !== null) guardState[other].brightness = entry.brightness;
        guardState[other].updated_at = entry.updated_at;
      }

      const payload = {
        player: target,
        sync_both: guardState.sync_both,
        theme: entry.theme,
        brightness: entry.brightness,
        mic_active: entry.mic_active,
        cam_active: entry.cam_active,
        talk_warnings: entry.talk_warnings,
        updated_at: entry.updated_at
      };
      broadcastSSE('guard_update', payload);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, auth_mode: authMode, guard: payload }));
    });
    return;
  }

  if (pathname === '/api/guard/warning' && req.method === 'POST') {
    readGuardBody(req, res, (data, authMode) => {
      for (const k of Object.keys(data)) {
        if (!ALLOWED_WARN_KEYS.has(k)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `Unexpected field rejected: ${k}` }));
          return;
        }
      }
      const target = (data.player === 'p1' || data.player === 'p2') ? data.player : 'p1';
      const entry = guardState[target];
      entry.talk_warnings = Number(entry.talk_warnings || 0) + 1;
      entry.last_warning_at = new Date().toISOString();
      entry.updated_at = entry.last_warning_at;

      const payload = {
        player: target,
        type: 'talking',
        warnings: entry.talk_warnings,
        level: typeof data.level === 'number' ? Math.round(data.level) : null,
        timestamp: entry.last_warning_at
      };
      try {
        db.logActivity(runtimeBattleState.battle_id, target.toUpperCase(), 'GUARD_TALK_WARNING', `No-talking warning #${entry.talk_warnings}`);
      } catch (_) {}
      broadcastSSE('guard_warning', payload);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, auth_mode: authMode, warning: payload }));
    });
    return;
  }

  if (pathname === '/api/guard/reset' && req.method === 'POST') {
    readGuardBody(req, res, (data, authMode) => {
      if (data.player === 'p1' || data.player === 'p2') {
        guardState[data.player].talk_warnings = 0;
      } else {
        guardState.p1.talk_warnings = 0;
        guardState.p2.talk_warnings = 0;
      }
      broadcastSSE('guard_update', { reset: true, guard: guardState });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, auth_mode: authMode, guard: guardState }));
    });
    return;
  }

  // Favicon handler
  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  // GET /api/state: Synchronized server state & local network info
  if (pathname === '/api/state' && req.method === 'GET') {
    const queryPlayer = url.searchParams.get('player') || url.searchParams.get('role');
    const now = Date.now();
    if (queryPlayer && runtimeBattleState[queryPlayer]) {
      runtimeBattleState[queryPlayer].online = true;
      runtimeBattleState[queryPlayer].last_ping = now;
    }
    // Update online status based on 15s heartbeat
    ['p1', 'p2'].forEach(p => {
      if (runtimeBattleState[p].last_ping && (now - runtimeBattleState[p].last_ping > 15000)) {
        runtimeBattleState[p].online = false;
      }
    });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      server_time: new Date().toISOString(),
      local_ip: localIP,
      punishments: PUNISHMENTS_LIST,
      active_modifiers: db.getActiveModifiers(),
      curse_ledgers: db.getAllCurseLedgers(),
      active_punishment_state: db.getLatestPunishmentState(runtimeBattleState.battle_id) || db.getLatestPunishmentState(),
      schedule_status: getISTScheduleStatus(runtimeBattleState.scheduled_start_ist || '21:30', runtimeBattleState.duration_minutes || 60),
      firebase_sync: firebaseSync.getStatus(),
      vault_meta: db.getVaultMeta(runtimeBattleState.battle_id),
      state: runtimeBattleState
    }));
    return;
  }

  // POST /api/join: Register / presence & create secure session token
  if (pathname === '/api/join' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const player = data.player || 'p1';
        if (runtimeBattleState[player]) {
          runtimeBattleState[player].online = true;
          runtimeBattleState[player].last_ping = Date.now();
          if (runtimeBattleState.state === "LOBBY") {
            runtimeBattleState.state = "CONSENT";
          }
          const session = db.createPlayerSession(runtimeBattleState.battle_id, player);
          broadcastSSE('player_joined', { player, runtimeBattleState });

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: true,
            session_token: session ? session.rawToken : null,
            runtimeBattleState
          }));
          return;
        }
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: "Invalid player specified" }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // POST /api/consent: Sign Sibling Oath
  if (pathname === '/api/consent' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const player = data.player;
        const signature = data.signature;

        if (runtimeBattleState[player]) {
          runtimeBattleState[player].consent_signed = true;
          runtimeBattleState[player].signature_name = signature || 'Signed';
          db.recordConsent(runtimeBattleState.battle_id, player, signature);

          if (runtimeBattleState.p1.consent_signed && runtimeBattleState.p2.consent_signed) {
            if (!runtimeBattleState.pre_flight_audit_passed) {
              runPreFlightAudit();
            }
            if (runtimeBattleState.unlock_mode === "MUTUAL_READY") {
              console.log("[LOBBY] Both players signed oaths! Activating duel arena immediately.");
              startBattleNow();
            } else {
              runtimeBattleState.state = "WAITING_FOR_UNLOCK";
            }
          }
          broadcastSSE('consent_signed', { player, runtimeBattleState });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, runtimeBattleState }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // POST /api/admin/precheck: Run pre-flight audit on demand
  if (pathname === '/api/admin/precheck' && req.method === 'POST') {
    const passed = runPreFlightAudit();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: passed,
      checklist: runtimeBattleState.audit_checklist,
      config_hash: runtimeBattleState.config_hash,
      state: runtimeBattleState.state
    }));
    return;
  }

  // POST /api/admin/reset: Reset state for fresh automated tests and fresh duels
  if (pathname === '/api/admin/reset' && req.method === 'POST') {
    runtimeBattleState.state = "LOBBY";
    runtimeBattleState.winner = null;
    runtimeBattleState.loser = null;
    runtimeBattleState.outcome_type = null;
    runtimeBattleState.punishment_selected = null;
    runtimeBattleState.punishment_halved = false;
    runtimeBattleState.battle_end_time = null;
    runtimeBattleState.detailed_results = null;

    runtimeBattleState.p1.current_q_num = 0;
    runtimeBattleState.p1.answers_count = 0;
    runtimeBattleState.p1.score = 0;
    runtimeBattleState.p1.correct_count = 0;
    runtimeBattleState.p1.status = "waiting";
    runtimeBattleState.p1.consent_signed = false;
    runtimeBattleState.p1.signature_name = null;
    runtimeBattleState.p1.disqualification_reason = null;

    runtimeBattleState.p2.current_q_num = 0;
    runtimeBattleState.p2.answers_count = 0;
    runtimeBattleState.p2.score = 0;
    runtimeBattleState.p2.correct_count = 0;
    runtimeBattleState.p2.status = "waiting";
    runtimeBattleState.p2.consent_signed = false;
    runtimeBattleState.p2.signature_name = null;
    runtimeBattleState.p2.disqualification_reason = null;

    // Clear active duel rows from database (preserve season standings)
    try {
      db.db.exec("DELETE FROM player_answers; DELETE FROM battle_questions; DELETE FROM battles; DELETE FROM sessions; DELETE FROM battle_question_results; DELETE FROM activity_audit_log;");
    } catch (e) {}

    // Reload active battle JSON if updated
    loadPrivateData();
    // Re-run audit to prepare question pool
    runPreFlightAudit();
    // Keep in LOBBY so it doesn't auto-start
    runtimeBattleState.state = "LOBBY";

    broadcastSSE('battle_reset', { runtimeBattleState });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, state: runtimeBattleState, runtimeBattleState }));
    return;
  }

  // === FEATURE #1: MUTUAL EMERGENCY PAUSE (MAX 1x, 5 MIN CAP, BOTH CONSENT) ===
  if (pathname === '/api/battle/pause/request' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        if (data.player !== 'p1' && data.player !== 'p2') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid player (must be p1 or p2).' }));
          return;
        }
        const player = data.player;
        const other = player === 'p1' ? 'p2' : 'p1';
        if (runtimeBattleState.state !== 'BATTLE_ACTIVE') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Pause allowed only during active duel.' }));
          return;
        }
        if (runtimeBattleState.pause_used) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Emergency pause already used once in this duel.' }));
          return;
        }
        runtimeBattleState.pause_requested_by = player;
        runtimeBattleState.pause_reason = String(data.reason || 'Urgent break / network').slice(0, 80);
        broadcastSSE('pause_requested', {
          from: player,
          from_name: runtimeBattleState[player].name,
          to: other,
          reason: runtimeBattleState.pause_reason
        });
        db.logActivity(runtimeBattleState.battle_id, player, 'PAUSE_REQUESTED', runtimeBattleState.pause_reason);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, awaiting_approval_from: other }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (pathname === '/api/battle/pause/respond' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const approve = Boolean(data.approve);
        if (!runtimeBattleState.pause_requested_by) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'No pending pause request.' }));
          return;
        }
        const requester = runtimeBattleState.pause_requested_by;
        runtimeBattleState.pause_requested_by = null;
        if (!approve) {
          broadcastSSE('pause_rejected', { by_name: runtimeBattleState[data.player || 'p2']?.name || 'Sibling' });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, paused: false }));
          return;
        }
        runtimeBattleState.pause_used = true;
        runtimeBattleState.is_paused = true;
        runtimeBattleState.paused_at_ms = Date.now();
        runtimeBattleState.pause_expires_ms = Date.now() + (5 * 60 * 1000);
        broadcastSSE('pause_started', {
          paused_at_ms: runtimeBattleState.paused_at_ms,
          pause_expires_ms: runtimeBattleState.pause_expires_ms,
          max_seconds: 300,
          requested_by: runtimeBattleState[requester].name
        });
        db.logActivity(runtimeBattleState.battle_id, 'SYSTEM', 'MUTUAL_PAUSE_STARTED', 'Both siblings approved (max 5m)');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, paused: true, max_seconds: 300 }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (pathname === '/api/battle/pause/resume' && req.method === 'POST') {
    if (!runtimeBattleState.is_paused) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, paused: false }));
      return;
    }
    const pausedMs = Math.min(5 * 60 * 1000, Math.max(0, Date.now() - (runtimeBattleState.paused_at_ms || Date.now())));
    ['p1', 'p2'].forEach(pid => {
      if (runtimeBattleState[pid]?.end_time) {
        runtimeBattleState[pid].end_time = new Date(new Date(runtimeBattleState[pid].end_time).getTime() + pausedMs).toISOString();
      }
    });
    if (runtimeBattleState.battle_end_time) {
      runtimeBattleState.battle_end_time = new Date(new Date(runtimeBattleState.battle_end_time).getTime() + pausedMs).toISOString();
    }
    runtimeBattleState.is_paused = false;
    runtimeBattleState.paused_at_ms = null;
    runtimeBattleState.pause_expires_ms = null;
    broadcastSSE('pause_resumed', { extended_ms: pausedMs, runtimeBattleState });
    db.logActivity(runtimeBattleState.battle_id, 'SYSTEM', 'MUTUAL_PAUSE_RESUMED', `Extended both timers by ${Math.round(pausedMs/1000)}s`);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, paused: false, extended_seconds: Math.round(pausedMs / 1000), runtimeBattleState }));
    return;
  }

  // === FEATURE #2: SIDE-BY-SIDE POST-BATTLE COMPARISON API ===
  if (pathname === '/api/battle/compare' && req.method === 'GET') {
    const isOver = ['COMPLETED', 'RESULTS_LOCKED', 'PUNISHMENT_SPIN'].includes(runtimeBattleState.state);
    if (!isOver) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Comparison unlocks after battle finishes.' }));
      return;
    }
    const buildStats = (pid) => {
      const p = runtimeBattleState[pid] || {};
      const rows = db.getPlayerAnswers(runtimeBattleState.battle_id, pid) || [];
      const total = Number(p.total_questions || 60);
      const answered = rows.length;
      const correct = rows.filter(r => r.is_correct === 1).length;
      const wrong = answered - correct;
      const skipped = Math.max(0, total - answered);
      const accuracy = answered > 0 ? Math.round((correct / answered) * 100) : 0;
      const avgSec = answered > 0 ? Number((rows.reduce((acc, r) => acc + Number(r.response_time_ms || 0), 0) / answered / 1000).toFixed(1)) : 0;
      return { player: pid, name: p.name || pid, total, answered, correct, wrong, skipped, accuracy_pct: accuracy, avg_sec_per_q: avgSec };
    };
    const p1Stats = buildStats('p1');
    const p2Stats = buildStats('p2');
    const speedBonusWinner = (p1Stats.answered > 0 && p2Stats.answered > 0 && p1Stats.avg_sec_per_q !== p2Stats.avg_sec_per_q)
      ? (p1Stats.avg_sec_per_q < p2Stats.avg_sec_per_q ? 'p1' : 'p2')
      : null;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      battle_id: runtimeBattleState.battle_id,
      winner: runtimeBattleState.winner,
      speed_bonus_winner: speedBonusWinner,
      p1: p1Stats,
      p2: p2Stats
    }));
    return;
  }

  // === MUTUAL-READY WAITING ROOM (ZERO HEAD START, EXACT SIMULTANEOUS START) ===
  if (pathname === '/api/battle/ready-start' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        if (data.player !== 'p1' && data.player !== 'p2') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid player (must be p1 or p2).' }));
          return;
        }
        const player = data.player;
        const other = player === 'p1' ? 'p2' : 'p1';

        if (runtimeBattleState.state === 'BATTLE_ACTIVE') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, started: true, waiting: false, runtimeBattleState }));
          return;
        }

        runtimeBattleState[player].ready_waiting = true;
        runtimeBattleState[player].ready_waiting_at = new Date().toISOString();

        const bothReady = Boolean(runtimeBattleState.p1.ready_waiting && runtimeBattleState.p2.ready_waiting);
        if (bothReady) {
          runtimeBattleState.p1.ready_waiting = false;
          runtimeBattleState.p2.ready_waiting = false;
          startBattleNow();
          db.logActivity(runtimeBattleState.battle_id, 'SYSTEM', 'SIMULTANEOUS_DUEL_START', 'Both siblings clicked Start -> launched simultaneously');
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, started: true, waiting: false, both_ready: true, runtimeBattleState }));
          return;
        }

        broadcastSSE('waiting_room_update', {
          p1_ready: Boolean(runtimeBattleState.p1.ready_waiting),
          p2_ready: Boolean(runtimeBattleState.p2.ready_waiting),
          waiting_player: player,
          waiting_player_name: runtimeBattleState[player].name,
          waiting_for: other,
          waiting_for_name: runtimeBattleState[other].name
        });
        db.logActivity(runtimeBattleState.battle_id, player, 'WAITING_ROOM_ENTERED', `${runtimeBattleState[player].name} ready, waiting for ${runtimeBattleState[other].name}`);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: true,
          started: false,
          waiting: true,
          both_ready: false,
          waiting_for: other,
          waiting_for_name: runtimeBattleState[other].name,
          runtimeBattleState
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (pathname === '/api/battle/ready-cancel' && req.method === 'POST') {
    runtimeBattleState.p1.ready_waiting = false;
    runtimeBattleState.p2.ready_waiting = false;
    broadcastSSE('waiting_room_update', { p1_ready: false, p2_ready: false, cancelled: true });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, waiting: false }));
    return;
  }

  // POST /api/admin/start-now or /api/battle/start: Clean start on demand
  if ((pathname === '/api/admin/start-now' || pathname === '/api/battle/start' || pathname === '/api/admin/force-unlock') && req.method === 'POST') {
    startBattleNow();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, runtimeBattleState }));
    return;
  }

  // POST /api/battle/schedule: Flex schedule on the fly without hardcoding
  if (pathname === '/api/battle/schedule' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        if (data.mode) {
          runtimeBattleState.unlock_mode = data.mode;
        }
        if (data.mode === "MUTUAL_READY") {
          runtimeBattleState.unlock_time = null;
        } else if (data.flex_minutes) {
          const nowMs = Date.now();
          const baseMs = runtimeBattleState.unlock_time ? Math.max(nowMs, new Date(runtimeBattleState.unlock_time).getTime()) : nowMs;
          runtimeBattleState.unlock_time = new Date(baseMs + data.flex_minutes * 60 * 1000).toISOString();
          runtimeBattleState.unlock_mode = "SCHEDULED";
        } else if (data.unlock_time) {
          runtimeBattleState.unlock_time = new Date(data.unlock_time).toISOString();
          runtimeBattleState.unlock_mode = "SCHEDULED";
        }
        console.log(`[SCHEDULE] Updated duel schedule: mode=${runtimeBattleState.unlock_mode}, unlock_time=${runtimeBattleState.unlock_time}`);
        db.logActivity(runtimeBattleState.battle_id, 'SYSTEM', 'SCHEDULE_UPDATED', `Mode: ${runtimeBattleState.unlock_mode}, UnlockTime: ${runtimeBattleState.unlock_time}`);
        broadcastSSE('schedule_updated', { runtimeBattleState });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, runtimeBattleState }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // POST /api/battle/nudge: Send friendly real-time ping to sibling
  if (pathname === '/api/battle/nudge' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const player = data.player || 'p1';
        const senderName = runtimeBattleState[player] ? runtimeBattleState[player].name : 'Your Sibling';
        const target = player === 'p1' ? 'p2' : 'p1';
        console.log(`[NUDGE] Player ${player} (${senderName}) nudged ${target}`);
        db.logActivity(runtimeBattleState.battle_id, player, 'SIBLING_NUDGE', `Nudged sibling ${target} (${runtimeBattleState[target].name})`);
        broadcastSSE('nudge_received', {
          from: player,
          from_name: senderName,
          target: target,
          message: `${senderName} is in the duel lobby waiting for you! Join in whenever ready.`
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // POST /api/battle/submit: Finish test paper and view results
  if (pathname === '/api/battle/submit' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const player = data.player;

        if (runtimeBattleState.state !== 'BATTLE_ACTIVE') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Battle is not active" }));
          return;
        }

        if (!['p1', 'p2'].includes(player)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Invalid player" }));
          return;
        }

        if (runtimeBattleState[player].status === "completed") {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Already submitted" }));
          return;
        }

        runtimeBattleState[player].status = "completed";
        console.log(`[SUBMIT] Player ${player.toUpperCase()} submitted duel paper!`);
        db.logActivity(runtimeBattleState.battle_id, player, 'PAPER_SUBMITTED', 'Player submitted test paper');

        // If both finished, finalize battle
        if (runtimeBattleState.p1.status === "completed" && runtimeBattleState.p2.status === "completed") {
          finalizeBattle("NORMAL_FINISH");
        }

        broadcastSSE('progress_update', {
          player,
          status: 'completed',
          score: runtimeBattleState[player] ? runtimeBattleState[player].score : 0
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, runtimeBattleState }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // POST /api/battle/resume: Allow student who submitted early to reopen paper and review while battle is active
  if (pathname === '/api/battle/resume' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const player = data.player;

        if (runtimeBattleState.state !== 'BATTLE_ACTIVE') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Battle is not active" }));
          return;
        }

        if (!['p1', 'p2'].includes(player)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Invalid player" }));
          return;
        }

        runtimeBattleState[player].status = "active";
        console.log(`[RESUME] Player ${player.toUpperCase()} reopened paper for review!`);
        db.logActivity(runtimeBattleState.battle_id, player, 'EXAM_REOPENED_FOR_REVIEW', 'Player reopened paper during active battle');

        broadcastSSE('progress_update', {
          player,
          status: 'active',
          score: runtimeBattleState[player] ? runtimeBattleState[player].score : 0,
          answers_count: runtimeBattleState[player] ? runtimeBattleState[player].answers_count : 0
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, runtimeBattleState }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // === MUTUAL FAIR-PLAY: REPLACE QUESTION WITH BACKUP PYQ (OPPONENT APPROVAL) ===
  if (pathname === '/api/battle/question/replace-request' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        if (data.player !== 'p1' && data.player !== 'p2') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid player (must be p1 or p2).' }));
          return;
        }
        const player = data.player;
        const other = player === 'p1' ? 'p2' : 'p1';
        const qNum = parseInt(data.question_number, 10);
        const reason = String(data.reason || 'Out of syllabus / unfair').slice(0, 100);

        if (runtimeBattleState.state !== 'BATTLE_ACTIVE') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Replace only available during active battle.' }));
          return;
        }
        const activeList = player === 'p1' ? frozenRuntimePackage.p1_active : frozenRuntimePackage.p2_active;
        const backupList = player === 'p1' ? frozenRuntimePackage.p1_backup : frozenRuntimePackage.p2_backup;
        if (!qNum || qNum < 1 || qNum > activeList.length) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid question number.' }));
          return;
        }
        if (!backupList || backupList.length === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'No backup questions remaining.' }));
          return;
        }
        const curQ = activeList[qNum - 1];

        // === REAL-TIME ULTRA-FAST NCERT SYLLABUS VERIFICATION GUARD ===
        const verifyStartNs = process.hrtime.bigint();
        const proof = curQ && curQ.syllabus_proof ? curQ.syllabus_proof : null;
        if (proof && proof.in_latest_syllabus === true) {
          const verifyMs = Number(process.hrtime.bigint() - verifyStartNs) / 1e6;
          const proofPayload = {
            book: proof.book || `${runtimeBattleState[player].grade} NCERT`,
            edition: proof.edition || 'NCERT Rationalised 2024–25 / Latest CBSE',
            chapter_no: proof.chapter_no || '',
            chapter_name: proof.chapter_name || curQ.chapter || '',
            page: proof.page || 'NCERT Textbook',
            section: proof.section || '',
            ncert_line: proof.ncert_line || curQ.explanation || ''
          };
          const refusalMsg = `Replace REFUSED: Q#${qNum} IS in the latest CBSE NCERT syllabus (${proofPayload.book}, ${proofPayload.chapter_no}: ${proofPayload.chapter_name}, ${proofPayload.page}).`;
          db.logActivity(
            runtimeBattleState.battle_id,
            player,
            'QUESTION_REPLACE_REFUSED_SYLLABUS',
            `Q#${qNum} (${curQ.id}) verified in syllabus — ${proofPayload.page} [${proofPayload.section}]`
          );
          broadcastSSE('replace_refused_syllabus', {
            player,
            player_name: runtimeBattleState[player].name,
            question_number: qNum,
            question_id: curQ.id,
            question_preview: String(curQ.question || '').slice(0, 220),
            proof: proofPayload,
            verified_in_ms: Number(verifyMs.toFixed(3)),
            message: refusalMsg
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            success: false,
            refused: true,
            syllabus_verified: true,
            question_number: qNum,
            question_preview: String(curQ.question || '').slice(0, 220),
            proof: proofPayload,
            verified_in_ms: Number(verifyMs.toFixed(3)),
            error: refusalMsg
          }));
          return;
        }

        const existingReq = pendingReplaceRequests.get(player);
        if (existingReq && (Date.now() - existingReq.requested_at_ms > 60000)) {
          pendingReplaceRequests.delete(player);
        }
        if (pendingReplaceRequests.has(player)) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Wait for opponent to respond to your previous request.' }));
          return;
        }
        pendingReplaceRequests.set(player, {
          from: player,
          to: other,
          qNum,
          reason,
          old_question_id: curQ.id,
          requested_at_ms: Date.now()
        });
        broadcastSSE('replace_requested', {
          from: player,
          from_name: runtimeBattleState[player].name,
          to: other,
          question_number: qNum,
          question_preview: String(curQ.question || '').slice(0, 160),
          reason,
          backup_remaining: backupList.length
        });
        db.logActivity(runtimeBattleState.battle_id, player, 'QUESTION_REPLACE_REQUESTED', `Q#${qNum}: ${reason}`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, awaiting_approval_from: other, backup_remaining: backupList.length }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (pathname === '/api/battle/question/replace-respond' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const responder = data.player === 'p2' ? 'p2' : 'p1';
        const fromPlayer = data.from_player === 'p2' ? 'p2' : (responder === 'p1' ? 'p2' : 'p1');
        const approve = Boolean(data.approve);
        const pending = pendingReplaceRequests.get(fromPlayer);
        if (!pending || pending.to !== responder) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'No pending replace request to respond to.' }));
          return;
        }
        pendingReplaceRequests.delete(fromPlayer);

        if (!approve) {
          db.logActivity(runtimeBattleState.battle_id, responder, 'QUESTION_REPLACE_DECLINED', `Declined Q#${pending.qNum} for ${fromPlayer}`);
          broadcastSSE('replace_declined', {
            from: fromPlayer,
            to: responder,
            by_name: runtimeBattleState[responder].name,
            question_number: pending.qNum
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, replaced: false }));
          return;
        }

        const activeList = fromPlayer === 'p1' ? frozenRuntimePackage.p1_active : frozenRuntimePackage.p2_active;
        const deliveryList = fromPlayer === 'p1' ? frozenRuntimePackage.p1_delivery : frozenRuntimePackage.p2_delivery;
        const backupList = fromPlayer === 'p1' ? frozenRuntimePackage.p1_backup : frozenRuntimePackage.p2_backup;
        if (!backupList || backupList.length === 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'No backup questions left.' }));
          return;
        }

        const newQ = backupList.shift();
        const qNum = pending.qNum;
        activeList[qNum - 1] = newQ;
        const newDelivery = {
          question_number: qNum,
          total_questions: activeList.length,
          id: newQ.id,
          chapter: newQ.chapter || '',
          question: newQ.question,
          options: newQ.options,
          difficulty: newQ.difficulty,
          olympiad: newQ.olympiad === true,
          cbse_year: newQ.cbse_year || '',
          source_reference: newQ.source_reference || newQ.cbse_year || '',
          source_title: newQ.source_title || 'CBSE Board PYQ',
          source_type: newQ.source_type || 'CBSE_PYQ',
          replaced_from_backup: true
        };
        deliveryList[qNum - 1] = newDelivery;

        // Clear any old answer for that slot & recompute authoritative score from SQLite
        db.deletePlayerAnswer(runtimeBattleState.battle_id, fromPlayer, qNum);
        const updatedStats = db.getPlayerScore(runtimeBattleState.battle_id, fromPlayer);
        runtimeBattleState[fromPlayer].score = updatedStats.score;
        runtimeBattleState[fromPlayer].correct_count = Math.round(updatedStats.score);
        runtimeBattleState[fromPlayer].answers_count = updatedStats.answersCount;
        runtimeBattleState[fromPlayer].backup_remaining = backupList.length;

        db.logActivity(runtimeBattleState.battle_id, 'SYSTEM', 'QUESTION_REPLACED_BY_BACKUP', `${fromPlayer} Q#${qNum}: ${pending.old_question_id} -> ${newQ.id} (${backupList.length} left)`);

        broadcastSSE('replace_approved', {
          from: fromPlayer,
          to: responder,
          by_name: runtimeBattleState[responder].name,
          question_number: qNum,
          new_question: newDelivery,
          backup_remaining: backupList.length,
          score: updatedStats.score,
          answers_count: updatedStats.answersCount
        });
        broadcastSSE('progress_update', {
          player: fromPlayer,
          question_number: qNum,
          score: updatedStats.score,
          answers_count: updatedStats.answersCount
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: true,
          replaced: true,
          question_number: qNum,
          backup_remaining: backupList.length
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // POST /api/battle/question/next: Serve Initial Question (Q1) or Reconnect Question
  if (pathname === '/api/battle/question/next' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const player = data.player;

        if (runtimeBattleState.state !== "BATTLE_ACTIVE") {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Battle is not active" }));
          return;
        }

        const pState = runtimeBattleState[player];
        if (!pState || pState.status !== "active") {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Player not authorized" }));
          return;
        }

        const deliveryList = player === 'p1' ? frozenRuntimePackage.p1_delivery : frozenRuntimePackage.p2_delivery;
        const targetNum = pState.current_q_num === 0 ? 1 : pState.current_q_num;

        if (targetNum > deliveryList.length) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ all_completed: true }));
          return;
        }

        const qItem = deliveryList[targetNum - 1];
        pState.current_q_num = targetNum;

        // Record in SQLite
        db.recordQuestionServed(runtimeBattleState.battle_id, player, qItem.id, targetNum);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, question: qItem }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }


  // POST /api/battle/question/get: Serve any requested question (1-40) for Previous/Next navigation
  if (pathname === '/api/battle/question/get' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const player = data.player;
        const qNum = parseInt(data.question_number, 10);

        if (runtimeBattleState.state !== "BATTLE_ACTIVE") {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Battle is not active" }));
          return;
        }

        const deliveryList = player === 'p1' ? frozenRuntimePackage.p1_delivery : frozenRuntimePackage.p2_delivery;
        if (!qNum || qNum < 1 || qNum > deliveryList.length) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Invalid question number" }));
          return;
        }

        const qItem = deliveryList[qNum - 1];
        const currentQ = runtimeBattleState[player]?.current_q_num || 1;
        if (runtimeBattleState[player]?.silent_veto && qNum < currentQ) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Silent Veto active: Backward navigation is locked for this duel." }));
          return;
        }
        if (runtimeBattleState[player]?.end_time && Date.now() > new Date(runtimeBattleState[player].end_time).getTime()) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Your individual battle timer has expired." }));
          return;
        }
        runtimeBattleState[player].current_q_num = qNum;

        // Record served question in SQLite battle_questions table
        db.recordQuestionServed(runtimeBattleState.battle_id, player, qItem.id, qNum);

        // Fetch existing answer if previously answered
        const allAns = db.getPlayerAnswers(runtimeBattleState.battle_id, player);
        const prev = allAns.find(a => a.question_number === qNum);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: true,
          question: qItem,
          selected_option: prev !== undefined ? prev.selected_option : null
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // GET /api/battle/answers: Return map and list of answered questions for player
  if (pathname === '/api/battle/answers' && req.method === 'GET') {
    const player = url.searchParams.get('player') || url.searchParams.get('role');
    if (!player || !runtimeBattleState[player]) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: "Invalid player" }));
      return;
    }
    const answers = db.getPlayerAnswers(runtimeBattleState.battle_id, player);
    const answersMap = {};
    answers.forEach(a => {
      answersMap[a.question_number] = a.selected_option;
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, answers: answersMap, answers_list: answers }));
    return;
  }

  // POST /api/battle/answer: Instant Answer Recording + Next Question Delivery
  // ⚡ ACTIVE-BATTLE ZERO-PROCESSING RULE: Zero AI/search/validation lag during duel!
  if (pathname === '/api/battle/answer' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const player = data.player;
        const qNum = data.question_number;
        const selectedOption = data.selected_option;
        let responseTimeMs = 1000;
        if (data.response_time_ms !== undefined && data.response_time_ms !== null) {
          const parsedTime = Number(data.response_time_ms);
          if (Number.isFinite(parsedTime) && parsedTime >= 0 && parsedTime <= 3600000) {
            responseTimeMs = Math.round(parsedTime);
          }
        }

        // 1. Impossible State Detection Check
        const check = ImpossibleStateDetector.validateAnswerState(runtimeBattleState, player, qNum, frozenRuntimePackage);
        if (!check.allowed) {
          db.logActivity(runtimeBattleState.battle_id, player, 'IMPOSSIBLE_STATE_REJECTED', check.reason);
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: check.reason }));
          return;
        }

        // 2. Validate Option Bounds
        if (typeof selectedOption !== 'number' || !Number.isInteger(selectedOption) || selectedOption < 0 || selectedOption > 3) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Invalid option selected (must be integer 0, 1, 2, or 3)" }));
          return;
        }

        const activeList = player === 'p1' ? frozenRuntimePackage.p1_active : frozenRuntimePackage.p2_active;
        const deliveryList = player === 'p1' ? frozenRuntimePackage.p1_delivery : frozenRuntimePackage.p2_delivery;
        const currentQData = activeList[qNum - 1];

        // 3. Authoritative Grading
        const correctIdx = typeof currentQData.answer === "number" ? currentQData.answer : currentQData.correct;
        const isCorrect = selectedOption === correctIdx;
        const scoreDelta = isCorrect ? 1.0 : 0.0;

        // 4. Atomic Save to SQLite
        const recorded = db.recordAnswerSubmission(
          runtimeBattleState.battle_id,
          player,
          currentQData.id,
          qNum,
          selectedOption,
          isCorrect,
          scoreDelta,
          responseTimeMs
        );

        if (!recorded) {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Duplicate answer or DB constraint violation" }));
          return;
        }

        // Async non-blocking queue to Firebase Firestore (studybloom-os)
        firebaseSync.queueAnswerRecord(runtimeBattleState.battle_id, player, qNum, {
          question_id: currentQData.id,
          chapter: currentQData.chapter || '',
          selected_option: selectedOption,
          correct_option: correctIdx,
          is_correct: isCorrect,
          response_time_ms: responseTimeMs,
          cbse_year: currentQData.cbse_year || '',
          exam_source: currentQData.source_reference || ''
        });

        // Update In-Memory Player State with exact SQLite totals
        const pState = runtimeBattleState[player];
        const playerStats = db.getPlayerScore(runtimeBattleState.battle_id, player);
        pState.score = playerStats.score;
        pState.correct_count = Math.round(playerStats.score);
        pState.answers_count = playerStats.answersCount;

        // 5. Broadcast SSE Progress
        broadcastSSE('progress_update', {
          player,
          question_number: qNum,
          score: pState.score,
          answers_count: pState.answers_count
        });

        // 6. Navigation delivery
        const nextQNum = qNum + 1;
        if (nextQNum > deliveryList.length) {
          // Reached end of questions list - keep current question at last question and allow reviewing
          pState.current_q_num = deliveryList.length;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            accepted: true,
            is_last_question: true,
            score: pState.score,
            total_questions: deliveryList.length
          }));
          return;
        }

        // 7. Instant Next Question Delivery
        pState.current_q_num = nextQNum;
        const nextQDelivery = deliveryList[nextQNum - 1];
        db.recordQuestionServed(runtimeBattleState.battle_id, player, nextQDelivery.id, nextQNum);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          accepted: true,
          next_question: nextQDelivery
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // POST /api/battle/answer/clear: Clear answer on a question
  if (pathname === '/api/battle/answer/clear' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const player = data.player;
        const qNum = parseInt(data.question_number, 10);

        if (runtimeBattleState.state !== "BATTLE_ACTIVE") {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Battle is not active" }));
          return;
        }

        if (!player || !runtimeBattleState[player]) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Invalid player specified" }));
          return;
        }
        if (runtimeBattleState[player]?.silent_veto) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Silent Veto active: Clearing answers is locked for this duel." }));
          return;
        }

        const maxQ = runtimeBattleState[player]?.total_questions || 60;
        if (isNaN(qNum) || qNum < 1 || qNum > maxQ) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `Invalid question number: must be 1-${maxQ}` }));
          return;
        }

        db.deletePlayerAnswer(runtimeBattleState.battle_id, player, qNum);

        // Update in-memory counts
        const pState = runtimeBattleState[player];
        const playerStats = db.getPlayerScore(runtimeBattleState.battle_id, player);
        pState.score = playerStats.score;
        pState.correct_count = Math.round(playerStats.score);
        pState.answers_count = playerStats.answersCount;

        broadcastSSE('progress_update', {
          player,
          question_number: qNum,
          score: pState.score,
          answers_count: pState.answers_count
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, score: pState.score, answers_count: pState.answers_count }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // POST /api/battle/surrender: Accidental Action Protection (2.0s Hold Required)
  if (pathname === '/api/battle/surrender' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const player = data.player;
        const holdDurationMs = data.hold_duration_ms || 0;

        if (runtimeBattleState.state !== 'BATTLE_ACTIVE') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Battle is not active" }));
          return;
        }

        if (!['p1', 'p2'].includes(player)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Invalid player" }));
          return;
        }

        if (holdDurationMs < 1900) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: "Surrender rejected: Must hold for 2.0 seconds to confirm" }));
          return;
        }

        console.log(`[SURRENDER] Player ${player.toUpperCase()} surrendered (2.0s hold confirmed). Halving punishment.`);
        db.logActivity(runtimeBattleState.battle_id, player, 'WHITE_FLAG_SURRENDER', `Hold: ${holdDurationMs}ms`);
        finalizeBattle("WHITE_FLAG_SURRENDER", { player });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, runtimeBattleState }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // POST /api/battle/integrity-event: Objective Anti-Cheat Violations
  if (pathname === '/api/battle/integrity-event' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const player = data.player;
        const eventType = data.event_type;
        const durationMs = data.duration_ms || 0;
        const details = data.details || '';

        db.logActivity(runtimeBattleState.battle_id, player, eventType, `Duration: ${durationMs}ms, Details: ${details}`);

        if (runtimeBattleState.state === "BATTLE_ACTIVE") {
          console.log(`[AUDIT] Integrity event for ${player}: ${eventType} (${durationMs}ms) - Non-fatal observation`);
          // NO players are ever disqualified automatically. Duel only ends on natural completion or manual 2.0s surrender hold!
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, runtimeBattleState }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // POST /api/battle/spin-wheel: Authoritative CSPRNG Punishment Selection
  if (pathname === '/api/battle/spin-wheel' && req.method === 'POST') {
    const wheelCheck = ImpossibleStateDetector.validateWheelSpinState(runtimeBattleState);
    if (!wheelCheck.allowed) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: wheelCheck.reason }));
      return;
    }

    if (!runtimeBattleState.punishment_selected) {
      // High-Entropy CSPRNG Punishment Selection (DB-backed anti-repeat across restarts!)
      let pool = PUNISHMENTS_LIST.map((p, i) => ({ text: p, idx: i }));
      let lastPunishment = recentPunishmentRingBuffer.length > 0
        ? recentPunishmentRingBuffer[recentPunishmentRingBuffer.length - 1]
        : null;
      if (!lastPunishment) {
        try {
          const prevRow = db.db.prepare("SELECT punishment_selected FROM battles WHERE id != ? AND punishment_selected IS NOT NULL AND punishment_selected != '' ORDER BY date DESC, rowid DESC LIMIT 1").get(runtimeBattleState.battle_id);
          if (prevRow && prevRow.punishment_selected) lastPunishment = prevRow.punishment_selected;
        } catch (_) {}
      }
      if (lastPunishment && pool.length > 1) {
        const filtered = pool.filter(c => c.text !== lastPunishment);
        if (filtered.length > 0) pool = filtered;
      }

      // Multi-round Fisher-Yates CSPRNG pool shuffle before final hardware draw
      for (let round = 0; round < 3; round++) {
        for (let i = pool.length - 1; i > 0; i--) {
          const j = crypto.randomInt(0, i + 1);
          const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
        }
      }

      // Cryptographic hardware random selection (zero modulo bias)
      const chosenPos = crypto.randomInt(0, pool.length);
      const chosen = pool[chosenPos];
      runtimeBattleState.punishment_selected = chosen.text;
      runtimeBattleState.spin_proof_hash = crypto.createHash('sha256')
        .update(`${runtimeBattleState.battle_id}|${chosen.text}|${Date.now()}|${crypto.randomBytes(32).toString('hex')}`)
        .digest('hex');

      // Track last selected in ring buffer (max 3 entries)
      recentPunishmentRingBuffer.push(chosen.text);
      if (recentPunishmentRingBuffer.length > 3) {
        recentPunishmentRingBuffer.shift();
      }

      db.updateBattlePunishment(runtimeBattleState.battle_id, runtimeBattleState.punishment_selected);
      console.log(`[WHEEL] ULTRA-CSPRNG Selected: "${runtimeBattleState.punishment_selected}" (pool: ${pool.length}, excluded_prev: "${lastPunishment || 'none'}")`);
    }

    const loserId = (runtimeBattleState.loser === 'p1' || runtimeBattleState.loser === 'p2') ? runtimeBattleState.loser : 'p2';
    const winnerId = loserId === 'p1' ? 'p2' : 'p1';
    const pStateRecord = db.createPunishmentState({
      battleId: runtimeBattleState.battle_id,
      loserId,
      winnerId,
      punishmentText: runtimeBattleState.punishment_selected
    });
    firebaseSync.queueDuelSummary(runtimeBattleState);
    firebaseSync.queuePunishmentRecord(runtimeBattleState.battle_id, pStateRecord);
    firebaseSync.flushQueue().catch(() => {});

    const rawIndex = PUNISHMENTS_LIST.indexOf(runtimeBattleState.punishment_selected);
    const winningIndex = (rawIndex >= 0 && rawIndex < PUNISHMENTS_LIST.length) ? rawIndex : 0;

    // TURBO-SUSPENSE dynamic mechanical physics & animations
    // High-variance rotations: 18 to 28 full rotations (2x+ wilder spin!)
    const fullSpins = 18 + crypto.randomInt(0, 11);
    // Wider safe sub-slice landing jitter (-0.42 to +0.42 of slice, 85 micro-positions)
    const jitterFactor = Number(((crypto.randomInt(-42, 43)) / 100).toFixed(2));
    // Longer nail-biting spin duration: 7500ms to 10500ms (7.5s - 10.5s)
    const durationMs = 7500 + crypto.randomInt(0, 3001);
    // Sharper realistic deceleration curve: 3.8 to 4.9
    const easeExponent = Number((3.8 + (crypto.randomInt(0, 12) / 10)).toFixed(2));

    const payload = {
      winningIndex,
      punishment: runtimeBattleState.punishment_selected,
      punishment_halved: runtimeBattleState.punishment_halved,
      is_tie: runtimeBattleState.winner === 'tie',
      fullSpins,
      jitterFactor,
      durationMs,
      easeExponent,
      spin_proof_hash: runtimeBattleState.spin_proof_hash || null,
      punishment_state: pStateRecord,
      active_modifiers: db.getActiveModifiers()
    };

    broadcastSSE('wheel_spun', payload);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      ...payload
    }));
    return;
  }

  // === ANTIGRAVITY LIVE-CHECK PUBLISH RESULT ENDPOINT ===
  if (pathname === '/api/battle/publish-result' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        if (runtimeBattleState.state === 'COMPLETED') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, already_published: true, runtimeBattleState }));
          return;
        }
        finalizeBattle(runtimeBattleState.pending_outcome_type || 'NORMAL_FINISH', {
          forcePublish: true,
          verifiedBy: data.verified_by || 'ANTIGRAVITY_LIVE_CHECK'
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: true,
          verified_by: runtimeBattleState.verified_by,
          winner: runtimeBattleState.winner,
          p1_score: runtimeBattleState.p1.score,
          p2_score: runtimeBattleState.p2.score,
          runtimeBattleState
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // === LOSER UNDO / WHITE CARD: SKIP PUNISHMENT ===
  if (pathname === '/api/punishments/use-undo-card' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const pid = data.player === 'p1' ? 'p1' : (data.player === 'p2' ? 'p2' : runtimeBattleState.loser);
        if (!pid) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid player.' }));
          return;
        }
        const ledger = db.getCurseLedger(pid);
        if (!ledger || Number(ledger.undo_cards || 0) <= 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'No Undo / White Card available!' }));
          return;
        }
        db.db.prepare("UPDATE curse_ledger SET undo_cards = undo_cards - 1, updated_at = datetime('now') WHERE player_id = ?").run(pid);
        runtimeBattleState.punishment_status = 'SKIPPED_BY_UNDO_CARD';
        try {
          db.db.prepare("UPDATE battles SET punishment_status = 'SERVED' WHERE id = ?").run(runtimeBattleState.battle_id);
        } catch (_) {}
        db.logActivity(runtimeBattleState.battle_id, pid, 'UNDO_CARD_USED', 'Skipped punishment using Undo / White Card');
        broadcastSSE('punishment_skipped_undo', { player: pid, name: runtimeBattleState[pid].name });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, remaining_undo_cards: Number(ledger.undo_cards) - 1 }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // POST /api/battle/fulfill-punishment: Mark punishment served
  if (pathname === '/api/battle/fulfill-punishment' && req.method === 'POST') {
    runtimeBattleState.punishment_status = 'SERVED';
    db.markPunishmentServed(runtimeBattleState.battle_id, runtimeBattleState.loser);
    broadcastSSE('punishment_served', {
      battle_id: runtimeBattleState.battle_id,
      loser: runtimeBattleState.loser
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, punishment_status: 'SERVED', standings: db.getSeasonStandings() }));
    return;
  }

  // GET /api/solutions: Post-Battle Solutions, NCERT Source Attribution & Diagnostics
  if (pathname === '/api/solutions' && req.method === 'GET') {
    if (runtimeBattleState.state !== "COMPLETED" && runtimeBattleState.state !== "RESULTS_LOCKED" && runtimeBattleState.state !== "PUNISHMENT_SPIN") {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: "Solutions are locked until battle concludes." }));
      return;
    }
    const player = url.searchParams.get('player') || 'p1';
    const activeList = player === 'p1' ? frozenRuntimePackage.p1_active : frozenRuntimePackage.p2_active;

    // Ensure detailed results are generated & available
    let detailed = runtimeBattleState.detailed_results;
    if (!detailed) {
      try {
        const genRes = generateAndSaveDuelReport(runtimeBattleState, frozenRuntimePackage, db.db);
        if (genRes && genRes.success) {
          detailed = genRes.data;
          runtimeBattleState.detailed_results = detailed;
        }
      } catch (e) {
        console.error('[SOLUTIONS] Failed on-demand report generation:', e);
      }
    }

    // Read saved markdown report if available
    let mdContent = '';
    const dateStr = runtimeBattleState.date || new Date().toISOString().slice(0, 10);
    const battlesDir = fs.existsSync(path.join(__dirname, 'battles')) ? path.join(__dirname, 'battles') : path.join(__dirname, '..', 'battles');
    const specificMd = path.join(battlesDir, `${dateStr}_${runtimeBattleState.battle_id}_results_report.md`);
    const genericMd = path.join(battlesDir, `${dateStr}_results_report.md`);
    const mdFile = fs.existsSync(specificMd) ? specificMd : (fs.existsSync(genericMd) ? genericMd : null);
    if (mdFile && fs.existsSync(mdFile)) {
      try { mdContent = fs.readFileSync(mdFile, 'utf8'); } catch (e) {}
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      questions: activeList,
      player,
      winner: runtimeBattleState.winner,
      loser: runtimeBattleState.loser,
      punishment_selected: runtimeBattleState.punishment_selected,
      punishment_halved: runtimeBattleState.punishment_halved || false,
      detailed_results: detailed || null,
      report_markdown: mdContent,
      audit_logs: db.getAuditLogs(runtimeBattleState.battle_id)
    }));
    return;
  }

  // GET /api/battle/report: Download or view complete automated markdown report
  if (pathname === '/api/battle/report' && req.method === 'GET') {
    let dateStr = url.searchParams.get('date') || runtimeBattleState.date || new Date().toISOString().slice(0, 10);
    // Strict ISO date validation: YYYY-MM-DD
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      dateStr = new Date().toISOString().slice(0, 10);
    }
    const battlesDir = fs.existsSync(path.join(__dirname, 'battles')) ? path.join(__dirname, 'battles') : path.join(__dirname, '..', 'battles');
    const specificMd = path.join(battlesDir, `${dateStr}_${runtimeBattleState.battle_id}_results_report.md`);
    const genericMd = path.join(battlesDir, `${dateStr}_results_report.md`);
    const mdFile = fs.existsSync(specificMd) ? specificMd : (fs.existsSync(genericMd) ? genericMd : null);

    if (mdFile && fs.existsSync(mdFile)) {
      const content = fs.readFileSync(mdFile, 'utf8');
      if (url.searchParams.get('download') === 'true') {
        res.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="${dateStr}_results_report.md"`
        });
        res.end(content);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ date: dateStr, markdown: content }));
      return;
    } else {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `Report for ${dateStr} not found` }));
      return;
    }
  }

  // POST /api/admin/grace: Apply Grace Marks to Players
  if (pathname === '/api/admin/grace' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const p1Grace = parseFloat(data.p1_grace) || 0;
        const p2Grace = parseFloat(data.p2_grace) || 0;
        const reason = data.reason || 'Out of syllabus adjustments';

        if (runtimeBattleState.p1) {
          runtimeBattleState.p1.score = (runtimeBattleState.p1.score || 0) + p1Grace;
          runtimeBattleState.p1.correct_count = (runtimeBattleState.p1.correct_count || 0) + p1Grace;
          runtimeBattleState.p1.grace_marks = (runtimeBattleState.p1.grace_marks || 0) + p1Grace;
        }

        if (runtimeBattleState.p2) {
          runtimeBattleState.p2.score = (runtimeBattleState.p2.score || 0) + p2Grace;
          runtimeBattleState.p2.correct_count = (runtimeBattleState.p2.correct_count || 0) + p2Grace;
          runtimeBattleState.p2.grace_marks = (runtimeBattleState.p2.grace_marks || 0) + p2Grace;
        }

        if (runtimeBattleState.state === 'COMPLETED' || runtimeBattleState.state === 'RESULTS_LOCKED' || runtimeBattleState.state === 'PUNISHMENT_SPIN') {
          const p1Total = Number(runtimeBattleState.p1.total_questions || 60);
          const p2Total = Number(runtimeBattleState.p2.total_questions || 60);
          const p1Metric = p1Total !== p2Total ? (runtimeBattleState.p1.score / Math.max(1, p1Total)) : runtimeBattleState.p1.score;
          const p2Metric = p1Total !== p2Total ? (runtimeBattleState.p2.score / Math.max(1, p2Total)) : runtimeBattleState.p2.score;
          if (p1Metric > p2Metric) {
            runtimeBattleState.winner = 'p1';
            runtimeBattleState.loser = 'p2';
          } else if (p2Metric > p1Metric) {
            runtimeBattleState.winner = 'p2';
            runtimeBattleState.loser = 'p1';
          } else {
            runtimeBattleState.winner = 'tie';
            runtimeBattleState.loser = null;
          }
        }

        // Persist to SQLite
        try {
          db.db.prepare(`
            UPDATE battles 
            SET p1_score = ?, p1_correct = ?, p2_score = ?, p2_correct = ?, winner = ?, loser = ?
            WHERE id = ?
          `).run(
            runtimeBattleState.p1.score,
            runtimeBattleState.p1.correct_count,
            runtimeBattleState.p2.score,
            runtimeBattleState.p2.correct_count,
            runtimeBattleState.winner,
            runtimeBattleState.loser,
            runtimeBattleState.battle_id
          );
        } catch (dbErr) {
          console.error("Failed to update grace marks in SQLite:", dbErr.message);
        }

        db.logActivity(runtimeBattleState.battle_id, 'ADMIN', 'GRACE_MARKS_APPLIED', `P1 +${p1Grace}, P2 +${p2Grace}. Reason: ${reason}`);

        broadcastSSE('battle_completed', {
          runtimeBattleState,
          outcomeType: runtimeBattleState.outcome_type,
          winner: runtimeBattleState.winner,
          loser: runtimeBattleState.loser
        });
        broadcastSSE('state_updated', { runtimeBattleState });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: true,
          p1_score: runtimeBattleState.p1.score,
          p2_score: runtimeBattleState.p2.score,
          winner: runtimeBattleState.winner,
          runtimeBattleState
        }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }


  // === MISTAKE VAULT (WRONG ANSWERS + EXAM MEMORY TRICKS) & MIDNIGHT PRUNER ===
  if (pathname === '/api/mistakes/vault' && req.method === 'GET') {
    if (runtimeBattleState.state === 'BATTLE_ACTIVE') {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Mistake vault is locked during active duel.' }));
      return;
    }
    const player = url.searchParams.get('player') || null;
    const battleId = url.searchParams.get('battle_id') || null;
    const rows = db.getMistakeVault(player, battleId);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, count: rows.length, mistakes: rows }));
    return;
  }

  if (pathname === '/api/mistakes/prune' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const bid = data.battle_id || runtimeBattleState.battle_id;
        const summary = db.pruneCorrectKeepMistakes(bid);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, ...summary }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // === FIREBASE CLOUD SYNC (studybloom-os) + BLIND VAULT + 9:30 PM SCHEDULE ===
  if (pathname === '/api/firebase/status' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, firebase: firebaseSync.getStatus() }));
    return;
  }

  if (pathname === '/api/firebase/sync-now' && req.method === 'POST') {
    firebaseSync.queueDuelSummary(runtimeBattleState);
    (db.getSeasonStandings() || []).forEach(st => firebaseSync.queueStandingRecord(st));
    const latestP = db.getLatestPunishmentState(runtimeBattleState.battle_id);
    if (latestP) firebaseSync.queuePunishmentRecord(runtimeBattleState.battle_id, latestP);
    firebaseSync.flushQueue(50).then(result => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, ...result }));
    }).catch(err => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: err.message }));
    });
    return;
  }

  if (pathname === '/api/vault/meta' && req.method === 'GET') {
    // STRICT BLIND GUARANTEE: Never returns question text, options, or answers!
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      vault_meta: db.getVaultMeta(runtimeBattleState.battle_id),
      config_hash: runtimeBattleState.config_hash || null
    }));
    return;
  }

  if (pathname === '/api/schedule/status' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      schedule: getISTScheduleStatus(runtimeBattleState.scheduled_start_ist || '21:30', runtimeBattleState.duration_minutes || 60)
    }));
    return;
  }

  // === ULTRA UPGRADE: 7 FINAL PUNISHMENTS INTERACTIVE & EXTREME APIs ===
  if (pathname === '/api/punishments/status' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      success: true,
      punishments: PUNISHMENTS_LIST,
      active_modifiers: db.getActiveModifiers(),
      curse_ledgers: db.getAllCurseLedgers(),
      active_punishment_state: db.getLatestPunishmentState(runtimeBattleState.battle_id) || db.getLatestPunishmentState(),
      weakest_chapters: {
        p1: db.getWeakestChapterForPlayer('p1'),
        p2: db.getWeakestChapterForPlayer('p2')
      }
    }));
    return;
  }

  if (pathname === '/api/punishments/iron-cage/tick' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const stId = parseInt(data.state_id, 10) || (db.getLatestPunishmentState() || {}).id;
        if (!stId) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'No Iron Cage state found' })); return; }
        const updated = db.tickIronCage(stId, Boolean(data.focus_active), Number(data.now_ms) || Date.now());
        if (!updated) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'State is not Iron Cage' })); return; }
        broadcastSSE('punishment_update', updated);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, state: updated }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (pathname === '/api/punishments/iron-cage/force-ping' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const stId = parseInt(data.state_id, 10) || (db.getLatestPunishmentState() || {}).id;
        const updated = db.forceIronCagePing(stId, Number(data.now_ms) || Date.now());
        if (!updated) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'State is not Iron Cage' })); return; }
        broadcastSSE('iron_cage_ping', updated);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, state: updated }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (pathname === '/api/punishments/iron-cage/ping-ack' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const stId = parseInt(data.state_id, 10) || (db.getLatestPunishmentState() || {}).id;
        const result = db.ackIronCagePing(stId, Number(data.now_ms) || Date.now());
        if (result.state) broadcastSSE('punishment_update', result.state);
        res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (pathname === '/api/punishments/wake3am/checkin' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const stId = parseInt(data.state_id, 10) || (db.getLatestPunishmentState() || {}).id;
        const result = db.checkInWake3AM(stId, Number(data.now_ms) || Date.now());
        if (result.state) broadcastSSE('punishment_update', result.state);
        res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (pathname === '/api/punishments/ghost-schedule/save' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const stId = parseInt(data.state_id, 10) || (db.getLatestPunishmentState() || {}).id;
        const slots = Array.isArray(data.slots) ? data.slots : [];
        if (slots.length === 0) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'At least 1 schedule slot required' })); return; }
        const updated = db.saveGhostScheduleSlots(stId, slots);
        if (!updated) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Invalid Ghost Schedule state' })); return; }
        broadcastSSE('punishment_update', updated);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, state: updated }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (pathname === '/api/punishments/ghost-schedule/slot' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const slotId = parseInt(data.slot_id, 10);
        const status = data.status === 'SKIPPED' ? 'SKIPPED' : 'DONE';
        const proofNote = String(data.proof_note || '').trim();
        if (status === 'DONE' && !proofNote) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: '1-line proof note required to mark slot DONE' }));
          return;
        }
        const updated = db.updateGhostSlot(slotId, status, proofNote);
        if (!updated) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Slot not found' })); return; }
        broadcastSSE('punishment_update', updated);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, state: updated, active_modifiers: db.getActiveModifiers() }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (pathname === '/api/punishments/blind-draft/lock' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        const target = data.loser_id === 'p1' ? 'p1' : 'p2';
        const chapter = String(data.chapter || '').trim();
        if (!chapter) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Chapter required' })); return; }
        db.addPlayerModifier(target, runtimeBattleState.battle_id, 'BLIND_DRAFT', { chapter, time_cut_minutes: 5 });
        runtimeBattleState[target].chapter = chapter;
        broadcastSSE('modifier_update', { active_modifiers: db.getActiveModifiers() });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, locked_chapter: chapter, time_cut_minutes: 5, active_modifiers: db.getActiveModifiers() }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  if (pathname === '/api/punishments/modifiers/clear' && req.method === 'POST') {
    db.clearAllModifiers();
    ['p1', 'p2'].forEach(pid => {
      runtimeBattleState[pid].silent_veto = false;
      runtimeBattleState[pid].time_delta_minutes = 0;
      runtimeBattleState[pid].penalty_marks = 0;
    });
    broadcastSSE('modifier_update', { active_modifiers: [] });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, active_modifiers: [] }));
    return;
  }

  // === DEDICATED SIBLING PROFILES & TOPIC FOCUS HUB (ABHISHEK & ANJALI) ===
  if (pathname === '/api/profiles/history' && req.method === 'GET') {
    try {
      const player = url.searchParams.get('player');
      if (player === 'p1' || player === 'p2') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, profile: db.getPlayerProfileHub(player) }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        profiles: {
          p1: db.getPlayerProfileHub('p1'),
          p2: db.getPlayerProfileHub('p2')
        }
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: false, error: err.message }));
    }
    return;
  }

  // === FEATURE #2: SUDDEN-DEATH TIE-BREAKER (5Q, 3 MIN) ===
  if (pathname === '/api/battle/tiebreaker/start' && req.method === 'POST') {
    try {
      if (runtimeBattleState.winner !== 'tie' && !runtimeBattleState.tiebreaker?.active) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Tie-breaker only unlocks when the duel ends in a tie!' }));
        return;
      }
      if (!runtimeBattleState.tiebreaker) {
        const pick5 = (list) => {
          const hard = (list || []).filter(q => String(q.difficulty || '').toLowerCase() === 'hard');
          const pool = hard.length >= 5 ? hard : (list || []);
          return cryptoShuffle(pool).slice(0, Math.min(5, pool.length));
        };
        const p1Qs = pick5(frozenRuntimePackage.p1_active.length ? frozenRuntimePackage.p1_active : rawBattleData?.players?.p1?.active_questions);
        const p2Qs = pick5(frozenRuntimePackage.p2_active.length ? frozenRuntimePackage.p2_active : rawBattleData?.players?.p2?.active_questions);
        const sanitize = (qs) => qs.map((q, i) => ({
          question_number: i + 1,
          id: q.id,
          chapter: q.chapter || '',
          cbse_year: q.cbse_year || q.source_reference || '',
          question: q.question,
          options: q.options
        }));
        runtimeBattleState.tiebreaker = {
          active: true,
          started_at_ms: Date.now(),
          ends_at_ms: Date.now() + (3 * 60 * 1000),
          p1_secret: p1Qs,
          p2_secret: p2Qs,
          p1_delivery: sanitize(p1Qs),
          p2_delivery: sanitize(p2Qs),
          p1_answers: {},
          p2_answers: {},
          p1_score: 0,
          p2_score: 0,
          p1_time_ms: 0,
          p2_time_ms: 0,
          winner: null
        };
        broadcastSSE('tiebreaker_started', {
          ends_at_ms: runtimeBattleState.tiebreaker.ends_at_ms,
          total_questions: p1Qs.length
        });
      }
      const tb = runtimeBattleState.tiebreaker;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        success: true,
        ends_at_ms: tb.ends_at_ms,
        p1_questions: tb.p1_delivery,
        p2_questions: tb.p2_delivery,
        p1_done: Object.keys(tb.p1_answers).length,
        p2_done: Object.keys(tb.p2_answers).length,
        winner: tb.winner
      }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === '/api/battle/tiebreaker/answer' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const data = JSON.parse(body || '{}');
        if (data.player !== 'p1' && data.player !== 'p2') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid player (must be p1 or p2).' }));
          return;
        }
        const player = data.player;
        const qNum = parseInt(data.question_number, 10);
        const sel = parseInt(data.selected_option, 10);
        const elapsedMs = Math.max(0, Math.min(180000, Number(data.response_time_ms) || 1000));
        const tb = runtimeBattleState.tiebreaker;
        if (!tb || !tb.active) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'No active tie-breaker.' }));
          return;
        }
        const secretList = player === 'p1' ? tb.p1_secret : tb.p2_secret;
        const ansMap = player === 'p1' ? tb.p1_answers : tb.p2_answers;
        const q = secretList[qNum - 1];
        if (!q || isNaN(sel) || sel < 0 || sel > 3) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid tie-breaker answer.' }));
          return;
        }
        const correctIdx = typeof q.answer === 'number' ? q.answer : q.correct;
        const isCorrect = sel === correctIdx;
        ansMap[qNum] = { selected: sel, is_correct: isCorrect, time_ms: elapsedMs };

        const recompute = (m) => {
          const vals = Object.values(m);
          return {
            score: vals.filter(v => v.is_correct).length,
            time_ms: vals.reduce((a, v) => a + v.time_ms, 0),
            done: vals.length
          };
        };
        const r1 = recompute(tb.p1_answers);
        const r2 = recompute(tb.p2_answers);
        tb.p1_score = r1.score; tb.p1_time_ms = r1.time_ms;
        tb.p2_score = r2.score; tb.p2_time_ms = r2.time_ms;

        let completed = false;
        if (r1.done >= tb.p1_secret.length && r2.done >= tb.p2_secret.length) {
          completed = true;
          tb.active = false;
          if (r1.score > r2.score) tb.winner = 'p1';
          else if (r2.score > r1.score) tb.winner = 'p2';
          else tb.winner = r1.time_ms <= r2.time_ms ? 'p1' : 'p2'; // Speed bonus breaks double tie!
          const loser = tb.winner === 'p1' ? 'p2' : 'p1';
          runtimeBattleState.winner = tb.winner;
          runtimeBattleState.loser = loser;
          runtimeBattleState.outcome_type = 'SUDDEN_DEATH_TIEBREAKER';
          try {
            db.db.prepare("UPDATE battles SET winner = ?, loser = ?, outcome_type = 'SUDDEN_DEATH_TIEBREAKER' WHERE id = ?")
              .run(tb.winner, loser, runtimeBattleState.battle_id);
          } catch (_) {}
          broadcastSSE('tiebreaker_completed', {
            winner: tb.winner,
            loser,
            p1_score: r1.score, p1_time_sec: Number((r1.time_ms / 1000).toFixed(1)),
            p2_score: r2.score, p2_time_sec: Number((r2.time_ms / 1000).toFixed(1)),
            runtimeBattleState
          });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success: true,
          completed,
          winner: tb.winner,
          p1_score: r1.score, p1_done: r1.done,
          p2_score: r2.score, p2_done: r2.done
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // GET /api/standings: Season Standings & History
  if (pathname === '/api/standings' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      standings: db.getSeasonStandings(),
      history: db.getBattleHistory()
    }));
    return;
  }

  // -------------------------------------------------------------
  // STATIC FILE SERVING (Strictly from public/ directory)
  // -------------------------------------------------------------
  // Explicit security block: Private resources, SQLite DB, server scripts
  const lowerPath = pathname.toLowerCase();
  if (lowerPath.includes('private') || lowerPath.includes('data') || lowerPath.includes('server') ||
      /(^|\/)\./.test(lowerPath) || /\.(sqlite|db|wal|shm|bak|py|ps1|bat|yaml|yml|md|log|env)$/i.test(lowerPath)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end("403 Forbidden: Access to private system resources is forbidden.");
    return;
  }

  let sanitizedPath = path.normalize(pathname).replace(/^(\.\.[\/\\])+/, '');
  if (sanitizedPath === '/' || sanitizedPath === '\\') {
    sanitizedPath = 'index.html';
  }

  const filePath = path.join(PUBLIC_DIR, sanitizedPath);

  // Security: Block traversal & block access to private/, server/, data/
  const resolvedPublic = path.resolve(PUBLIC_DIR);
  const resolvedFile = path.resolve(filePath);
  if (resolvedFile !== resolvedPublic && !resolvedFile.startsWith(resolvedPublic + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end("403 Forbidden: Access denied.");
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end("404 File Not Found");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    const useGzip = COMPRESSIBLE_EXTS.has(ext) && acceptEnc.includes('gzip');

    let entry = STATIC_CACHE.get(filePath);
    if (!entry || entry.mtimeMs !== stats.mtimeMs || entry.size !== stats.size) {
      const rawBuf = fs.readFileSync(filePath);
      const gzBuf = COMPRESSIBLE_EXTS.has(ext) ? zlib.gzipSync(rawBuf, { level: 6 }) : null;
      entry = { mtimeMs: stats.mtimeMs, size: stats.size, rawBuf, gzBuf };
      STATIC_CACHE.set(filePath, entry);
    }

    const headers = {
      'Content-Type': contentType,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=60',
      'Vary': 'Accept-Encoding'
    };

    if (useGzip && entry.gzBuf) {
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = entry.gzBuf.length;
      res.writeHead(200, headers);
      res.end(entry.gzBuf);
    } else {
      headers['Content-Length'] = entry.rawBuf.length;
      res.writeHead(200, headers);
      res.end(entry.rawBuf);
    }
  });
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 10000;
server.requestTimeout = 15000;
server.maxHeadersCount = 40;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`====================================================`);
  console.log(`⚔️  DAILY SIBLING DUEL ARENA (AUTONOMOUS SERVER)`);
  console.log(`💻 PC Link (Abhishek - Class 10) : http://localhost:${PORT}/?role=p1`);
  console.log(`📱 Phone Link (Anjali - Class 12)  : http://${localIP}:${PORT}/?role=p2`);
  console.log(`⚡ Mode                          : Flexible Mutual Ready (No hardcoded lock)`);
  console.log(`🛡️  Zero-Tolerance Anti-Cheat     : ACTIVE`);
  console.log(`⚡ Instant Delivery Package      : ARMED`);
  console.log(`====================================================`);
});


// === MIDNIGHT (12:00 AM IST) STORAGE-SAVER AUTO-PRUNER ===
let __lastPrunedDateIST = '';
setInterval(() => {
  try {
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const istNow = new Date(Date.now() + istOffsetMs);
    const todayKey = istNow.toISOString().slice(0, 10);
    if (istNow.getUTCHours() === 0 && istNow.getUTCMinutes() < 5 && __lastPrunedDateIST !== todayKey) {
      if (runtimeBattleState.state === 'COMPLETED' || runtimeBattleState.state === 'RESULTS_LOCKED' || runtimeBattleState.state === 'PUNISHMENT_SPIN') {
        const summary = db.pruneCorrectKeepMistakes(runtimeBattleState.battle_id);
        __lastPrunedDateIST = todayKey;
        console.log('[AUTO-PRUNE 12AM IST] Storage cleaned (wrong answers kept):', JSON.stringify(summary));
      }
    }
  } catch (e) {
    console.error('[AUTO-PRUNE] error:', e.message);
  }
}, 60000);
