const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const DATA_DIR = fs.existsSync(path.join(__dirname, 'data')) ? path.join(__dirname, 'data') : path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'duel_database.sqlite');
const db = new DatabaseSync(DB_PATH);

// Enable WAL mode, busy timeout, and foreign keys for concurrency and durability
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;
`);

// Create Schema
db.exec(`
  CREATE TABLE IF NOT EXISTS battles (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    config_hash TEXT,
    state TEXT DEFAULT 'LOBBY',
    p1_name TEXT NOT NULL,
    p1_grade_chapter TEXT NOT NULL,
    p1_score REAL,
    p1_correct INTEGER,
    p1_time_seconds INTEGER,
    p1_signature TEXT,
    p2_name TEXT NOT NULL,
    p2_grade_chapter TEXT NOT NULL,
    p2_score REAL,
    p2_correct INTEGER,
    p2_time_seconds INTEGER,
    p2_signature TEXT,
    winner TEXT,
    loser TEXT,
    outcome_type TEXT,
    punishment_selected TEXT,
    punishment_status TEXT DEFAULT 'pending',
    created_at TEXT NOT NULL,
    unlocked_at TEXT,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY,
    battle_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    status TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS battle_questions (
    battle_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    question_number INTEGER NOT NULL,
    served_at TEXT NOT NULL,
    PRIMARY KEY (battle_id, player_id, question_number)
  );

  CREATE TABLE IF NOT EXISTS player_answers (
    battle_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    question_number INTEGER NOT NULL,
    selected_option INTEGER NOT NULL,
    is_correct INTEGER NOT NULL,
    score_delta REAL NOT NULL,
    response_time_ms INTEGER NOT NULL,
    answered_at TEXT NOT NULL,
    PRIMARY KEY (battle_id, player_id, question_number)
  );

  CREATE TABLE IF NOT EXISTS battle_question_results (
    battle_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    player_name TEXT NOT NULL,
    question_number INTEGER NOT NULL,
    question_id TEXT NOT NULL,
    chapter TEXT NOT NULL,
    question_text TEXT NOT NULL,
    options_json TEXT NOT NULL,
    correct_option_idx INTEGER NOT NULL,
    correct_option_text TEXT NOT NULL,
    selected_option_idx INTEGER,
    selected_option_text TEXT,
    is_correct INTEGER NOT NULL,
    is_grace_awarded INTEGER DEFAULT 0,
    final_status TEXT NOT NULL,
    response_time_ms INTEGER,
    speed_category TEXT,
    source_title TEXT,
    source_reference TEXT,
    explanation TEXT,
    PRIMARY KEY (battle_id, player_id, question_number)
  );

  CREATE TABLE IF NOT EXISTS activity_audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    battle_id TEXT,
    player TEXT,
    event_type TEXT NOT NULL,
    details TEXT,
    timestamp TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS season_standings (
    player TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    wins INTEGER DEFAULT 0,
    losses INTEGER DEFAULT 0,
    punishments_served INTEGER DEFAULT 0
  );

  -- === ULTRA UPGRADE: 7 FINAL PUNISHMENTS & MODIFIER ENGINE ===
  CREATE TABLE IF NOT EXISTS player_modifiers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id TEXT NOT NULL,
    source_battle_id TEXT,
    modifier_type TEXT NOT NULL, -- 'SILENT_VETO' | 'BORROWED_CLOCK_MINUS' | 'BORROWED_CLOCK_PLUS' | 'BLIND_DRAFT' | 'DOUBLE_CURSE' | 'GHOST_SKIP_PENALTY' | 'THREE_AM_DEBT' | 'IRON_CAGE_3X'
    payload_json TEXT DEFAULT '{}',
    active INTEGER DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS punishment_states (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    battle_id TEXT NOT NULL,
    loser_id TEXT NOT NULL,
    winner_id TEXT NOT NULL,
    punishment_code TEXT NOT NULL, -- 'WAKE_3AM' | 'IRON_CAGE' | 'GHOST_SCHEDULE' | 'BLIND_DRAFT' | 'DOUBLE_CURSE' | 'BORROWED_CLOCK' | 'SILENT_VETO'
    punishment_text TEXT NOT NULL,
    status TEXT DEFAULT 'ACTIVE', -- 'ACTIVE' | 'COMPLETED' | 'ESCALATED_2X' | 'ESCALATED_3X' | 'FROZEN_CURSE'
    debt_multiplier INTEGER DEFAULT 1,
    remaining_seconds INTEGER DEFAULT 0,
    focus_active INTEGER DEFAULT 0,
    last_tick_at INTEGER,
    ping_active INTEGER DEFAULT 0,
    ping_triggered_at INTEGER,
    ping_deadline_at INTEGER,
    ping_next_at INTEGER,
    checkin_window_start INTEGER,
    checkin_window_end INTEGER,
    meta_json TEXT DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ghost_schedule_slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    punishment_state_id INTEGER NOT NULL,
    battle_id TEXT NOT NULL,
    loser_id TEXT NOT NULL,
    slot_order INTEGER NOT NULL,
    time_range TEXT NOT NULL,
    subject TEXT NOT NULL,
    chapter TEXT NOT NULL,
    break_rule TEXT DEFAULT '',
    status TEXT DEFAULT 'PENDING', -- 'PENDING' | 'DONE' | 'SKIPPED'
    proof_note TEXT DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS curse_ledger (
    player_id TEXT PRIMARY KEY,
    consecutive_losses INTEGER DEFAULT 0,
    curse_multiplier INTEGER DEFAULT 1,
    undo_cards INTEGER DEFAULT 0,
    updated_at TEXT NOT NULL
  );

  -- === FIREBASE FIRESTORE CLOUD SYNC QUEUE (studybloom-os) ===
  CREATE TABLE IF NOT EXISTS firebase_sync_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    collection_path TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT DEFAULT 'PENDING', -- 'PENDING' | 'SYNCED' | 'FAILED'
    attempts INTEGER DEFAULT 0,
    last_error TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    synced_at TEXT
  );

  -- === BLIND 60-Q VAULT METADATA (NO QUESTION LEAKS) ===
  -- === STORAGE-SAVER MISTAKE VAULT (ONLY WRONG QUESTIONS KEPT AFTER MIDNIGHT) ===
  CREATE TABLE IF NOT EXISTS mistake_vault (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    battle_id TEXT NOT NULL,
    player_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    chapter TEXT NOT NULL,
    question_text TEXT NOT NULL,
    selected_option_text TEXT,
    correct_option_text TEXT NOT NULL,
    explanation TEXT NOT NULL,
    memory_trick TEXT DEFAULT '',
    cbse_year TEXT DEFAULT '',
    saved_at TEXT NOT NULL,
    UNIQUE(battle_id, player_id, question_id)
  );

  CREATE TABLE IF NOT EXISTS battle_vault_meta (
    battle_id TEXT PRIMARY KEY,
    p1_chapters_json TEXT DEFAULT '[]',
    p2_chapters_json TEXT DEFAULT '[]',
    questions_per_player INTEGER DEFAULT 60,
    duration_minutes INTEGER DEFAULT 60,
    scheduled_start_ist TEXT DEFAULT '21:30',
    late_join_mode TEXT DEFAULT 'OPTION_B_FULL_60',
    difficulty_level TEXT DEFAULT 'CBSE_PYQ_HARD',
    config_hash TEXT DEFAULT '',
    year_tags_count INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
  );
`);

// Safe migration: ensure columns exist if season_standings was created earlier
try {
  db.exec(`INSERT OR IGNORE INTO curse_ledger (player_id, consecutive_losses, curse_multiplier, undo_cards, updated_at) VALUES ('p1', 0, 1, 0, datetime('now'))`);
  db.exec(`INSERT OR IGNORE INTO curse_ledger (player_id, consecutive_losses, curse_multiplier, undo_cards, updated_at) VALUES ('p2', 0, 1, 0, datetime('now'))`);
} catch (_) {}

// Standings initialization
const checkStandings = db.prepare("SELECT COUNT(*) as count FROM season_standings").get();
if (checkStandings.count === 0) {
  const insertStanding = db.prepare("INSERT INTO season_standings (player, name, wins, losses, punishments_served) VALUES (?, ?, 0, 0, 0)");
  insertStanding.run('p1', 'Abhishek (Class 10)');
  insertStanding.run('p2', 'Anjali (Class 12)');
}

// -------------------------------------------------------------
// SESSIONS (Hashed tokens: SHA-256)
// -------------------------------------------------------------
function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function createPlayerSession(battleId, playerId) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const sessionId = `SES-${crypto.randomUUID()}`;
  const now = new Date();
  const expires = new Date(now.getTime() + (6 * 60 * 60 * 1000)); // 6 hours

  try {
    // Revoke prior active sessions for this player
    db.prepare(`UPDATE sessions SET status = 'REVOKED' WHERE player_id = ? AND battle_id = ? AND status = 'ACTIVE'`).run(playerId, battleId);

    const stmt = db.prepare(`
      INSERT INTO sessions (session_id, battle_id, player_id, token_hash, created_at, last_seen_at, expires_at, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')
    `);
    stmt.run(sessionId, battleId, playerId, tokenHash, now.toISOString(), now.toISOString(), expires.toISOString());
    return { sessionId, rawToken, playerId };
  } catch (err) {
    console.error("Failed to create session:", err.message);
    return null;
  }
}

function validatePlayerSession(rawToken) {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  try {
    const session = db.prepare(`
      SELECT * FROM sessions 
      WHERE token_hash = ? AND status = 'ACTIVE' AND datetime(expires_at) > datetime('now')
    `).get(tokenHash);

    if (session) {
      // Touch last_seen
      db.prepare(`UPDATE sessions SET last_seen_at = ? WHERE session_id = ?`).run(new Date().toISOString(), session.session_id);
      return session;
    }
    return null;
  } catch (err) {
    return null;
  }
}

// -------------------------------------------------------------
// AUDIT & STATE LOGGING
// -------------------------------------------------------------
function logActivity(battleId, player, eventType, details) {
  try {
    const stmt = db.prepare(`
      INSERT INTO activity_audit_log (battle_id, player, event_type, details, timestamp)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(battleId || 'SYSTEM', player || 'SYSTEM', eventType, details || '', new Date().toISOString());
  } catch (err) {
    console.error("Failed to log activity:", err.message);
  }
}

function recordConsent(battleId, player, signatureName) {
  logActivity(battleId, player, 'CONSENT_SIGNED', `Player signed digital oath: "${signatureName}"`);
}

function recordQuestionServed(battleId, playerId, questionId, questionNumber) {
  try {
    const stmt = db.prepare(`
      INSERT OR IGNORE INTO battle_questions (battle_id, player_id, question_id, question_number, served_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(battleId, playerId, questionId, questionNumber, new Date().toISOString());
  } catch (err) {
    console.error("Failed to record question served:", err.message);
  }
}

function recordAnswerSubmission(battleId, playerId, questionId, questionNumber, selectedOption, isCorrect, scoreDelta, responseTimeMs) {
  try {
    const stmt = db.prepare(`
      INSERT INTO player_answers (battle_id, player_id, question_id, question_number, selected_option, is_correct, score_delta, response_time_ms, answered_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(battle_id, player_id, question_number) DO UPDATE SET
        question_id = excluded.question_id,
        selected_option = excluded.selected_option,
        is_correct = excluded.is_correct,
        score_delta = excluded.score_delta,
        response_time_ms = excluded.response_time_ms,
        answered_at = excluded.answered_at
    `);
    stmt.run(battleId, playerId, questionId, questionNumber, selectedOption, isCorrect ? 1 : 0, scoreDelta, responseTimeMs, new Date().toISOString());
    return true;
  } catch (err) {
    console.error("Failed to record answer submission:", err.message);
    return false;
  }
}

function deletePlayerAnswer(battleId, playerId, questionNumber) {
  try {
    db.prepare("DELETE FROM player_answers WHERE battle_id = ? AND player_id = ? AND question_number = ?").run(battleId, playerId, questionNumber);
    return true;
  } catch (err) {
    console.error("Failed to delete player answer:", err.message);
    return false;
  }
}

function getPlayerAnswerCount(battleId, playerId) {
  try {
    const row = db.prepare("SELECT COUNT(*) as count FROM player_answers WHERE battle_id = ? AND player_id = ?").get(battleId, playerId);
    return row ? row.count : 0;
  } catch (err) {
    return 0;
  }
}

function getPlayerAnswers(battleId, playerId) {
  try {
    return db.prepare("SELECT * FROM player_answers WHERE battle_id = ? AND player_id = ? ORDER BY question_number ASC").all(battleId, playerId);
  } catch (err) {
    return [];
  }
}

function saveBattleRecord(battle) {
  try {
    const existing = db.prepare("SELECT state FROM battles WHERE id = ?").get(battle.id);
    const wasAlreadyCompleted = existing && existing.state === 'COMPLETED';

    const stmt = db.prepare(`
      INSERT INTO battles (
        id, date, config_hash, state, p1_name, p1_grade_chapter, p1_score, p1_correct, p1_time_seconds, p1_signature,
        p2_name, p2_grade_chapter, p2_score, p2_correct, p2_time_seconds, p2_signature,
        winner, loser, outcome_type, punishment_selected, punishment_status, created_at, unlocked_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        state = excluded.state,
        p1_score = excluded.p1_score,
        p1_correct = excluded.p1_correct,
        p1_time_seconds = excluded.p1_time_seconds,
        p2_score = excluded.p2_score,
        p2_correct = excluded.p2_correct,
        p2_time_seconds = excluded.p2_time_seconds,
        winner = excluded.winner,
        loser = excluded.loser,
        outcome_type = excluded.outcome_type,
        punishment_selected = COALESCE(excluded.punishment_selected, battles.punishment_selected),
        punishment_status = COALESCE(excluded.punishment_status, battles.punishment_status),
        completed_at = excluded.completed_at
    `);

    stmt.run(
      battle.id,
      battle.date || new Date().toISOString(),
      battle.config_hash || null,
      battle.state || 'COMPLETED',
      battle.p1_name || 'Abhishek',
      battle.p1_grade_chapter || 'Class 10 Biology: Reproduction in Animals',
      battle.p1_score !== undefined ? battle.p1_score : 0,
      battle.p1_correct !== undefined ? battle.p1_correct : 0,
      battle.p1_time_seconds || 0,
      battle.p1_signature || 'Signed',
      battle.p2_name || 'Anjali',
      battle.p2_grade_chapter || 'Class 12 Biology: Ecosystem',
      battle.p2_score !== undefined ? battle.p2_score : 0,
      battle.p2_correct !== undefined ? battle.p2_correct : 0,
      battle.p2_time_seconds || 0,
      battle.p2_signature || 'Signed',
      battle.winner || 'tie',
      battle.loser || null,
      battle.outcome_type || 'NORMAL_FINISH',
      battle.punishment_selected || null,
      battle.punishment_status || 'pending',
      battle.created_at || new Date().toISOString(),
      battle.unlocked_at || null,
      battle.completed_at || new Date().toISOString()
    );

    // Update season standings ONLY on first transition to COMPLETED
    if (!wasAlreadyCompleted && battle.state === 'COMPLETED' && battle.winner && battle.winner !== 'tie') {
      db.prepare("UPDATE season_standings SET wins = wins + 1 WHERE player = ?").run(battle.winner);
      if (battle.loser) {
        db.prepare("UPDATE season_standings SET losses = losses + 1 WHERE player = ?").run(battle.loser);
      }
    }

    logActivity(battle.id, 'SYSTEM', 'BATTLE_RECORDED', `Winner: ${battle.winner}, Loser: ${battle.loser}, Outcome: ${battle.outcome_type}`);
  } catch (err) {
    console.error("Failed to save battle record:", err.message);
  }
}

function updateBattlePunishment(battleId, punishmentText) {
  try {
    db.prepare("UPDATE battles SET punishment_selected = ? WHERE id = ?").run(punishmentText, battleId);
    logActivity(battleId, 'SYSTEM', 'PUNISHMENT_SELECTED', punishmentText);
  } catch (err) {
    console.error("Failed to update punishment:", err.message);
  }
}

function markPunishmentServed(battleId, loserPlayer) {
  try {
    const info = db.prepare("UPDATE battles SET punishment_status = 'SERVED' WHERE id = ? AND punishment_selected IS NOT NULL AND punishment_status = 'pending'").run(battleId);
    if (info.changes > 0 && loserPlayer) {
      db.prepare("UPDATE season_standings SET punishments_served = punishments_served + 1 WHERE player = ?").run(loserPlayer);
      logActivity(battleId, loserPlayer, 'PUNISHMENT_SERVED', 'Household punishment marked as fulfilled');
    }
  } catch (err) {
    console.error("Failed to mark punishment served:", err.message);
  }
}

function getRecentPunishments(limit = 3) {
  try {
    const rows = db.prepare("SELECT punishment_selected FROM battles WHERE punishment_selected IS NOT NULL ORDER BY rowid DESC LIMIT ?").all(limit);
    return rows.map(r => r.punishment_selected).filter(Boolean);
  } catch (err) {
    return [];
  }
}

function getBattleHistory() {
  try {
    return db.prepare("SELECT * FROM battles ORDER BY created_at DESC LIMIT 30").all();
  } catch (err) {
    return [];
  }
}

function getSeasonStandings() {
  try {
    return db.prepare("SELECT * FROM season_standings").all();
  } catch (err) {
    return [];
  }
}

function getAuditLogs(battleId) {
  try {
    return db.prepare("SELECT * FROM activity_audit_log WHERE battle_id = ? ORDER BY id ASC").all(battleId);
  } catch (err) {
    return [];
  }
}


function getPlayerScore(battleId, playerId) {
  try {
    const row = db.prepare("SELECT COALESCE(SUM(score_delta), 0) as score, COUNT(DISTINCT question_number) as count FROM player_answers WHERE battle_id = ? AND player_id = ?").get(battleId, playerId);
    return {
      score: row ? row.score : 0,
      answersCount: row ? row.count : 0
    };
  } catch (err) {
    return { score: 0, answersCount: 0 };
  }
}

function getBattleById(battleId) {
  try {
    return db.prepare("SELECT * FROM battles WHERE id = ?").get(battleId);
  } catch (err) {
    return null;
  }
}

function getActiveBattle() {
  try {
    return db.prepare("SELECT * FROM battles WHERE state = 'BATTLE_ACTIVE' ORDER BY created_at DESC LIMIT 1").get();
  } catch (err) {
    return null;
  }
}

function clearBattleAnswers(battleId) {
  try {
    db.prepare("DELETE FROM player_answers WHERE battle_id = ?").run(battleId);
    db.prepare("DELETE FROM battle_questions WHERE battle_id = ?").run(battleId);
    db.prepare("DELETE FROM battle_question_results WHERE battle_id = ?").run(battleId);
    return true;
  } catch (err) {
    console.error("Failed to clear battle answers:", err.message);
    return false;
  }
}

function resetBattle(battleId) {
  try {
    db.prepare("DELETE FROM player_answers WHERE battle_id = ?").run(battleId);
    db.prepare("DELETE FROM battle_questions WHERE battle_id = ?").run(battleId);
    db.prepare("DELETE FROM battle_question_results WHERE battle_id = ?").run(battleId);
    db.prepare("DELETE FROM battles WHERE id = ?").run(battleId);
    logActivity(battleId, 'SYSTEM', 'BATTLE_RESET', 'Battle data reset for fresh duel');
    return true;
  } catch (err) {
    console.error("Failed to reset battle:", err.message);
    return false;
  }
}

// === ULTRA UPGRADE: 7 FINAL PUNISHMENT HELPERS ===
function mapPunishmentToCode(text) {
  const t = String(text || '').toLowerCase();
  if (t.includes('3:00 am') || t.includes('3 am')) return 'WAKE_3AM';
  if (t.includes('3 hours study') || t.includes('iron cage')) return 'IRON_CAGE';
  if (t.includes('ghost schedule')) return 'GHOST_SCHEDULE';
  if (t.includes('blind draft')) return 'BLIND_DRAFT';
  if (t.includes('double-or-nothing') || t.includes('curse')) return 'DOUBLE_CURSE';
  if (t.includes('borrowed clock')) return 'BORROWED_CLOCK';
  if (t.includes('silent veto')) return 'SILENT_VETO';
  return 'GENERIC';
}

function addPlayerModifier(playerId, sourceBattleId, modifierType, payload = {}) {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO player_modifiers (player_id, source_battle_id, modifier_type, payload_json, active, created_at)
    VALUES (?, ?, ?, ?, 1, ?)
  `).run(playerId, sourceBattleId || '', modifierType, JSON.stringify(payload || {}), now);
  return true;
}

function getActiveModifiers(playerId = null) {
  const rows = playerId
    ? db.prepare(`SELECT * FROM player_modifiers WHERE active = 1 AND player_id = ? ORDER BY id ASC`).all(playerId)
    : db.prepare(`SELECT * FROM player_modifiers WHERE active = 1 ORDER BY id ASC`).all();
  return rows.map(r => ({
    ...r,
    payload: (() => { try { return JSON.parse(r.payload_json || '{}'); } catch { return {}; } })()
  }));
}

function consumeModifiersForBattle(playerId) {
  db.prepare(`UPDATE player_modifiers SET active = 0 WHERE active = 1 AND player_id = ?`).run(playerId);
}

function clearAllModifiers() {
  db.prepare(`UPDATE player_modifiers SET active = 0`).run();
}

function createPunishmentState({ battleId, loserId, winnerId, punishmentText, nowMs = Date.now() }) {
  const code = mapPunishmentToCode(punishmentText);
  const nowIso = new Date(nowMs).toISOString();
  const baseSeconds = code === 'IRON_CAGE' ? 10800 : (code === 'WAKE_3AM' ? 3600 : 0); // 3h or 1h (3AM->4AM)
  // Schedule random "Still Awake?" ping anywhere between 10 min and 150 min (random every session)
  const randomDelayMs = code === 'WAKE_3AM'
    ? (5 + crypto.randomInt(0, 50)) * 60 * 1000 // ultra-random anytime inside 3:00-4:00 AM
    : (10 + crypto.randomInt(0, 141)) * 60 * 1000; // random anytime inside 3h Iron Cage
  const pingNextAt = (code === 'IRON_CAGE' || code === 'WAKE_3AM') ? nowMs + randomDelayMs : null;

  // 3:00 AM check-in window: next upcoming 3:00 AM -> 3:05 AM local time
  let checkinStart = null;
  let checkinEnd = null;
  if (code === 'WAKE_3AM') {
    const d = new Date(nowMs);
    d.setHours(3, 0, 0, 0);
    if (d.getTime() <= nowMs) d.setDate(d.getDate() + 1);
    checkinStart = d.getTime();
    checkinEnd = checkinStart + (15 * 60 * 1000); // 3:00-3:15 AM extendable check-in window
  }

  // Deactivate previous active state for the same battle if re-called
  const existing = db.prepare(`SELECT id FROM punishment_states WHERE battle_id = ? AND punishment_code = ?`).get(battleId, code);
  if (existing) {
    return getPunishmentStateById(existing.id);
  }

  const info = db.prepare(`
    INSERT INTO punishment_states (
      battle_id, loser_id, winner_id, punishment_code, punishment_text,
      status, debt_multiplier, remaining_seconds, focus_active, last_tick_at,
      ping_active, ping_triggered_at, ping_deadline_at, ping_next_at,
      checkin_window_start, checkin_window_end, meta_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 0, NULL, 0, NULL, NULL, ?, ?, ?, '{}', ?, ?)
  `).run(
    battleId, loserId, winnerId, code, punishmentText,
    code === 'DOUBLE_CURSE' ? 'FROZEN_CURSE' : 'ACTIVE',
    baseSeconds, pingNextAt, checkinStart, checkinEnd, nowIso, nowIso
  );

  // Immediately arm automatic next-duel modifiers for modifier-type punishments
  if (code === 'SILENT_VETO') {
    addPlayerModifier(loserId, battleId, 'SILENT_VETO', { rule: 'No Previous, Review, or Clear in next duel' });
  } else if (code === 'BORROWED_CLOCK') {
    addPlayerModifier(winnerId, battleId, 'BORROWED_CLOCK_PLUS', { minutes: 5 });
    addPlayerModifier(loserId, battleId, 'BORROWED_CLOCK_MINUS', { minutes: 5 });
  } else if (code === 'DOUBLE_CURSE') {
    const ledger = getCurseLedger(loserId);
    const nextMult = Math.max(2, (ledger.curse_multiplier || 1) * 2);
    db.prepare(`UPDATE curse_ledger SET curse_multiplier = ?, updated_at = ? WHERE player_id = ?`)
      .run(nextMult, nowIso, loserId);
    db.prepare(`UPDATE curse_ledger SET undo_cards = undo_cards + 1, updated_at = ? WHERE player_id = ?`)
      .run(nowIso, winnerId);
    addPlayerModifier(loserId, battleId, 'DOUBLE_CURSE', { multiplier: nextMult });
  }

  return getPunishmentStateById(Number(info.lastInsertRowid));
}

function getPunishmentStateById(id) {
  const row = db.prepare(`SELECT * FROM punishment_states WHERE id = ?`).get(id);
  if (!row) return null;
  const slots = row.punishment_code === 'GHOST_SCHEDULE'
    ? db.prepare(`SELECT * FROM ghost_schedule_slots WHERE punishment_state_id = ? ORDER BY slot_order ASC`).all(row.id)
    : [];
  return {
    ...row,
    meta: (() => { try { return JSON.parse(row.meta_json || '{}'); } catch { return {}; } })(),
    slots
  };
}

function getLatestPunishmentState(battleId = null) {
  const row = battleId
    ? db.prepare(`SELECT id FROM punishment_states WHERE battle_id = ? ORDER BY id DESC LIMIT 1`).get(battleId)
    : db.prepare(`SELECT id FROM punishment_states ORDER BY id DESC LIMIT 1`).get();
  return row ? getPunishmentStateById(row.id) : null;
}

function getCurseLedger(playerId) {
  let row = db.prepare(`SELECT * FROM curse_ledger WHERE player_id = ?`).get(playerId);
  if (!row) {
    const nowIso = new Date().toISOString();
    db.prepare(`INSERT OR IGNORE INTO curse_ledger (player_id, consecutive_losses, curse_multiplier, undo_cards, updated_at) VALUES (?, 0, 1, 0, ?)`).run(playerId, nowIso);
    row = db.prepare(`SELECT * FROM curse_ledger WHERE player_id = ?`).get(playerId);
  }
  return row;
}

function getAllCurseLedgers() {
  return {
    p1: getCurseLedger('p1'),
    p2: getCurseLedger('p2')
  };
}

function getWeakestChapterForPlayer(playerId) {
  try {
    const rows = db.prepare(`
      SELECT chapter,
             COUNT(*) AS total,
             SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct
      FROM battle_question_results
      WHERE player_id = ? AND chapter IS NOT NULL AND chapter != ''
      GROUP BY chapter
      HAVING total >= 1
      ORDER BY (CAST(correct AS REAL) / total) ASC, total DESC
      LIMIT 5
    `).all(playerId);
    return rows.map(r => ({
      chapter: r.chapter,
      total: r.total,
      correct: r.correct,
      accuracy_pct: Math.round((r.correct / r.total) * 100)
    }));
  } catch (_) {
    return [];
  }
}

function tickIronCage(stateId, focusActive, nowMs = Date.now()) {
  const st = getPunishmentStateById(stateId);
  if (!st || !['IRON_CAGE', 'WAKE_3AM'].includes(st.punishment_code)) return null;
  if (st.status === 'COMPLETED' || st.status === 'ESCALATED_3X') return st;

  let remaining = st.remaining_seconds;
  let status = st.status;
  let debtMult = st.debt_multiplier || 1;
  let pingActive = st.ping_active ? 1 : 0;
  let pingTriggeredAt = st.ping_triggered_at;
  let pingDeadlineAt = st.ping_deadline_at;
  let pingNextAt = st.ping_next_at;

  // 1. Check if active "Still Awake?" ping timed out (> 5 min = 300000ms) -> 3x TRIPLE PUNISHMENT!
  if (pingActive && pingDeadlineAt && nowMs > pingDeadlineAt) {
    status = 'ESCALATED_3X';
    debtMult = 3;
    pingActive = 0;
    addPlayerModifier(st.loser_id, st.battle_id, 'IRON_CAGE_3X', {
      reason: 'Missed random Still Awake ping (5 min window)',
      multiplier: 3,
      hours: 9
    });
    const nowIso = new Date(nowMs).toISOString();
    db.prepare(`
      UPDATE punishment_states
      SET status = ?, debt_multiplier = ?, ping_active = 0, focus_active = 0, last_tick_at = ?, updated_at = ?
      WHERE id = ?
    `).run(status, debtMult, nowMs, nowIso, st.id);
    logActivity(st.battle_id, st.loser_id, 'IRON_CAGE_ESCALATED_3X', 'Missed Still Awake 5-min window -> Next day 3x Triple Punishment');
    return getPunishmentStateById(st.id);
  }

  // 2. Count down ONLY when focus_active is true
  if (focusActive && st.last_tick_at) {
    const elapsedSec = Math.max(0, Math.floor((nowMs - st.last_tick_at) / 1000));
    remaining = Math.max(0, remaining - Math.min(elapsedSec, 60)); // cap single tick jump to 60s
  }

  // 3. Fire random "Still Awake?" ping if scheduled time arrived while studying
  if (!pingActive && focusActive && pingNextAt && nowMs >= pingNextAt && remaining > 0) {
    pingActive = 1;
    pingTriggeredAt = nowMs;
    pingDeadlineAt = nowMs + (5 * 60 * 1000); // EXACT 5-minute window!
    pingNextAt = null;
    logActivity(st.battle_id, st.loser_id, 'IRON_CAGE_PING_FIRED', 'Random Still Awake ping fired (5m response window)');
  }

  // 4. Mark complete if timer hit 0 without missed ping
  if (remaining === 0 && !pingActive) {
    status = 'COMPLETED';
    logActivity(st.battle_id, st.loser_id, 'IRON_CAGE_COMPLETED', 'Completed 3-Hour Iron Cage');
  }

  const nowIso = new Date(nowMs).toISOString();
  db.prepare(`
    UPDATE punishment_states
    SET remaining_seconds = ?, focus_active = ?, last_tick_at = ?, status = ?,
        debt_multiplier = ?, ping_active = ?, ping_triggered_at = ?, ping_deadline_at = ?,
        ping_next_at = ?, updated_at = ?
    WHERE id = ?
  `).run(
    remaining, focusActive ? 1 : 0, nowMs, status,
    debtMult, pingActive, pingTriggeredAt, pingDeadlineAt,
    pingNextAt, nowIso, st.id
  );
  return getPunishmentStateById(st.id);
}

function forceIronCagePing(stateId, nowMs = Date.now()) {
  const st = getPunishmentStateById(stateId);
  if (!st || !['IRON_CAGE', 'WAKE_3AM'].includes(st.punishment_code)) return null;
  if (st.status === 'COMPLETED' || st.status === 'ESCALATED_3X') return st;
  const deadline = nowMs + (5 * 60 * 1000);
  const nowIso = new Date(nowMs).toISOString();
  db.prepare(`
    UPDATE punishment_states
    SET ping_active = 1, ping_triggered_at = ?, ping_deadline_at = ?, ping_next_at = NULL, updated_at = ?
    WHERE id = ?
  `).run(nowMs, deadline, nowIso, st.id);
  logActivity(st.battle_id, st.loser_id, 'IRON_CAGE_PING_FIRED', 'Still Awake ping active (5m window)');
  return getPunishmentStateById(st.id);
}

function ackIronCagePing(stateId, nowMs = Date.now()) {
  const st = getPunishmentStateById(stateId);
  if (!st || !['IRON_CAGE', 'WAKE_3AM'].includes(st.punishment_code)) return { ok: false, error: 'Invalid timed punishment state' };
  if (st.status === 'ESCALATED_3X') return { ok: false, error: 'Already escalated to 3x Triple Punishment' };
  if (!st.ping_active) return { ok: true, state: st, note: 'No active ping' };

  if (st.ping_deadline_at && nowMs > st.ping_deadline_at) {
    // Late click -> escalate to 3x!
    const escalated = tickIronCage(stateId, false, nowMs);
    return { ok: false, escalated: true, error: '5-minute window expired! Escalated to 3x Triple Punishment.', state: escalated };
  }

  // Schedule next random ping (15 to 75 minutes later) while remaining time allows
  const nextPingDelay = (15 + crypto.randomInt(0, 61)) * 60 * 1000;
  const nextAt = st.remaining_seconds > 900 ? nowMs + nextPingDelay : null;
  const nowIso = new Date(nowMs).toISOString();
  db.prepare(`
    UPDATE punishment_states
    SET ping_active = 0, ping_triggered_at = NULL, ping_deadline_at = NULL, ping_next_at = ?, updated_at = ?
    WHERE id = ?
  `).run(nextAt, nowIso, st.id);
  logActivity(st.battle_id, st.loser_id, 'IRON_CAGE_PING_ACK', 'Still Awake acknowledged inside 5m window');
  return { ok: true, state: getPunishmentStateById(st.id) };
}

function checkInWake3AM(stateId, nowMs = Date.now()) {
  const st = getPunishmentStateById(stateId);
  if (!st || st.punishment_code !== 'WAKE_3AM') return { ok: false, error: 'Invalid 3 AM state' };
  const nowIso = new Date(nowMs).toISOString();
  // Missed 3:15 AM deadline -> CANCELLED & 3x TRIPLE PUNISHMENT GUARANTEED!
  if (st.checkin_window_end && nowMs > st.checkin_window_end) {
    db.prepare(`UPDATE punishment_states SET status = 'ESCALATED_3X', debt_multiplier = 3, focus_active = 0, ping_active = 0, updated_at = ? WHERE id = ?`).run(nowIso, st.id);
    addPlayerModifier(st.loser_id, st.battle_id, 'THREE_AM_DEBT', { multiplier: 3, reason: 'Missed 3:00-3:15 AM extendable deadline -> 3x TRIPLE PUNISHMENT guaranteed' });
    logActivity(st.battle_id, st.loser_id, 'WAKE_3AM_ESCALATED_3X', 'Missed 3:15 AM cutoff -> 3x Triple Punishment guaranteed');
    return { ok: false, cancelled: true, escalated: true, multiplier: 3, error: 'Missed 3:15 AM deadline! Session cancelled & 3x TRIPLE PUNISHMENT guaranteed.', state: getPunishmentStateById(st.id) };
  }
  // Started inside 3:00-3:15 AM -> lock FULL 1:00:00 (3600s) ending exactly +1 hour from actual start!
  const sessionEndMs = nowMs + (3600 * 1000);
  const meta = { ...(st.meta || {}), started_at_ms: nowMs, session_end_ms: sessionEndMs, session_end_iso: new Date(sessionEndMs).toISOString() };
  const randomDelayMs = (5 + crypto.randomInt(0, 50)) * 60 * 1000;
  db.prepare(`
    UPDATE punishment_states
    SET status = 'ACTIVE', remaining_seconds = 3600, focus_active = 1, last_tick_at = ?, ping_next_at = ?, meta_json = ?, updated_at = ?
    WHERE id = ?
  `).run(nowMs, nowMs + randomDelayMs, JSON.stringify(meta), nowIso, st.id);
  logActivity(st.battle_id, st.loser_id, 'WAKE_3AM_STARTED', 'Started 1hr timer (exact +1h end, anti-cheat random ping active)');
  return { ok: true, session_end_iso: meta.session_end_iso, remaining_seconds: 3600, state: getPunishmentStateById(st.id) };
}

function saveGhostScheduleSlots(stateId, slots) {
  const st = getPunishmentStateById(stateId);
  if (!st || st.punishment_code !== 'GHOST_SCHEDULE') return null;
  const nowIso = new Date().toISOString();
  db.prepare(`DELETE FROM ghost_schedule_slots WHERE punishment_state_id = ?`).run(st.id);
  const insert = db.prepare(`
    INSERT INTO ghost_schedule_slots (
      punishment_state_id, battle_id, loser_id, slot_order, time_range, subject, chapter, break_rule, status, proof_note, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', '', ?)
  `);
  slots.forEach((s, idx) => {
    insert.run(
      st.id, st.battle_id, st.loser_id, idx + 1,
      String(s.time_range || '').trim(),
      String(s.subject || '').trim(),
      String(s.chapter || '').trim(),
      String(s.break_rule || '').trim(),
      nowIso
    );
  });
  return getPunishmentStateById(st.id);
}

function updateGhostSlot(slotId, status, proofNote = '') {
  const row = db.prepare(`SELECT * FROM ghost_schedule_slots WHERE id = ?`).get(slotId);
  if (!row) return null;
  const nowIso = new Date().toISOString();
  const safeStatus = status === 'DONE' ? 'DONE' : (status === 'SKIPPED' ? 'SKIPPED' : 'PENDING');
  db.prepare(`UPDATE ghost_schedule_slots SET status = ?, proof_note = ?, updated_at = ? WHERE id = ?`)
    .run(safeStatus, String(proofNote || '').trim(), nowIso, slotId);

  if (safeStatus === 'SKIPPED' && row.status !== 'SKIPPED') {
    addPlayerModifier(row.loser_id, row.battle_id, 'GHOST_SKIP_PENALTY', {
      slot_id: slotId,
      penalty_marks: -1,
      reason: `Skipped Ghost Schedule slot: ${row.time_range} (${row.subject})`
    });
    logActivity(row.battle_id, row.loser_id, 'GHOST_SLOT_SKIPPED', `Slot ${row.slot_order} skipped -> -1 mark penalty next duel`);
  }

  // Check if all slots are completed
  const remaining = db.prepare(`SELECT COUNT(*) AS c FROM ghost_schedule_slots WHERE punishment_state_id = ? AND status = 'PENDING'`).get(row.punishment_state_id);
  if (remaining && remaining.c === 0) {
    db.prepare(`UPDATE punishment_states SET status = 'COMPLETED', updated_at = ? WHERE id = ?`).run(nowIso, row.punishment_state_id);
  }
  return getPunishmentStateById(row.punishment_state_id);
}

function getAllPunishmentStatesDebug() {
  return db.prepare(`SELECT * FROM punishment_states ORDER BY id DESC LIMIT 20`).all();
}


// === FIREBASE SYNC QUEUE & BLIND VAULT METADATA HELPERS ===
function enqueueFirebaseSync(collectionPath, docId, payload) {
  const nowIso = new Date().toISOString();
  const safePath = String(collectionPath || '').trim();
  const safeId = String(docId || '').trim();
  if (!safePath || !safeId) return false;
  // Upsert: replace pending doc with latest payload so queue stays lean
  const existing = db.prepare(
    "SELECT id FROM firebase_sync_queue WHERE collection_path = ? AND doc_id = ? AND status = 'PENDING'"
  ).get(safePath, safeId);
  if (existing) {
    db.prepare("UPDATE firebase_sync_queue SET payload_json = ?, created_at = ? WHERE id = ?")
      .run(JSON.stringify(payload || {}), nowIso, existing.id);
    return existing.id;
  }
  const info = db.prepare(
    "INSERT INTO firebase_sync_queue (collection_path, doc_id, payload_json, status, attempts, last_error, created_at) VALUES (?, ?, ?, 'PENDING', 0, '', ?)"
  ).run(safePath, safeId, JSON.stringify(payload || {}), nowIso);
  return Number(info.lastInsertRowid);
}

function getPendingFirebaseSync(limit = 50) {
  const rows = db.prepare(
    "SELECT * FROM firebase_sync_queue WHERE status = 'PENDING' ORDER BY id ASC LIMIT ?"
  ).all(limit);
  return rows.map(r => ({
    ...r,
    payload: (() => { try { return JSON.parse(r.payload_json || '{}'); } catch { return {}; } })()
  }));
}

function markFirebaseSynced(queueId) {
  const nowIso = new Date().toISOString();
  db.prepare(
    "UPDATE firebase_sync_queue SET status = 'SYNCED', synced_at = ?, last_error = '' WHERE id = ?"
  ).run(nowIso, queueId);
}

function markFirebaseSyncAttemptFailed(queueId, errMsg) {
  db.prepare(
    "UPDATE firebase_sync_queue SET attempts = attempts + 1, last_error = ? WHERE id = ?"
  ).run(String(errMsg || '').slice(0, 300), queueId);
}

function getFirebaseSyncStats() {
  const pending = db.prepare("SELECT COUNT(*) AS c FROM firebase_sync_queue WHERE status = 'PENDING'").get().c;
  const synced = db.prepare("SELECT COUNT(*) AS c FROM firebase_sync_queue WHERE status = 'SYNCED'").get().c;
  const latest = db.prepare("SELECT synced_at FROM firebase_sync_queue WHERE status = 'SYNCED' ORDER BY synced_at DESC LIMIT 1").get();
  return {
    project_id: process.env.FIREBASE_PROJECT_ID || 'studybloom-os',
    pending_count: pending,
    synced_count: synced,
    last_synced_at: latest ? latest.synced_at : null
  };
}

function saveVaultMeta(meta) {
  const nowIso = new Date().toISOString();
  db.prepare(`
    INSERT OR REPLACE INTO battle_vault_meta (
      battle_id, p1_chapters_json, p2_chapters_json, questions_per_player,
      duration_minutes, scheduled_start_ist, late_join_mode, difficulty_level,
      config_hash, year_tags_count, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    meta.battle_id,
    JSON.stringify(meta.p1_chapters || []),
    JSON.stringify(meta.p2_chapters || []),
    meta.questions_per_player || 60,
    meta.duration_minutes || 60,
    meta.scheduled_start_ist || '21:30',
    meta.late_join_mode || 'OPTION_B_FULL_60',
    meta.difficulty_level || 'CBSE_PYQ_HARD',
    meta.config_hash || '',
    meta.year_tags_count || 0,
    nowIso
  );
  return getVaultMeta(meta.battle_id);
}

function getVaultMeta(battleId = null) {
  const row = battleId
    ? db.prepare("SELECT * FROM battle_vault_meta WHERE battle_id = ?").get(battleId)
    : db.prepare("SELECT * FROM battle_vault_meta ORDER BY created_at DESC LIMIT 1").get();
  if (!row) return null;
  return {
    ...row,
    p1_chapters: (() => { try { return JSON.parse(row.p1_chapters_json || '[]'); } catch { return []; } })(),
    p2_chapters: (() => { try { return JSON.parse(row.p2_chapters_json || '[]'); } catch { return []; } })()
  };
}


// === MISTAKE VAULT & MIDNIGHT STORAGE-SAVER PRUNER ===
function buildExamMemoryTrick(chapter, explanation) {
  const ch = String(chapter || 'Topic').split('–')[0].trim();
  const cleanExp = String(explanation || '').replace(/\s+/g, ' ').trim();
  const shortRule = cleanExp.length > 110 ? cleanExp.slice(0, 107) + '...' : cleanExp;
  return `[${ch} Memory Hook]: ${shortRule}`;
}

function saveMistakesToVault(battleId, playerId, wrongItems = []) {
  const nowIso = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT OR REPLACE INTO mistake_vault (
      battle_id, player_id, question_id, chapter, question_text,
      selected_option_text, correct_option_text, explanation,
      memory_trick, cbse_year, saved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  let saved = 0;
  for (const w of wrongItems) {
    stmt.run(
      battleId, playerId, String(w.question_id || ''),
      String(w.chapter || ''), String(w.question_text || ''),
      String(w.selected_option_text || 'Unanswered / Skipped'),
      String(w.correct_option_text || ''),
      String(w.explanation || ''),
      String(w.memory_trick || buildExamMemoryTrick(w.chapter, w.explanation)),
      String(w.cbse_year || w.source_reference || ''),
      nowIso
    );
    saved++;
  }
  return saved;
}

function getMistakeVault(playerId = null, battleId = null) {
  if (playerId && battleId) {
    return db.prepare('SELECT * FROM mistake_vault WHERE player_id = ? AND battle_id = ? ORDER BY id ASC').all(playerId, battleId);
  }
  if (playerId) {
    return db.prepare('SELECT * FROM mistake_vault WHERE player_id = ? ORDER BY id DESC').all(playerId);
  }
  return db.prepare('SELECT * FROM mistake_vault ORDER BY id DESC').all();
}

function pruneCorrectKeepMistakes(battleId) {
  // Archive all wrong rows from battle_question_results into compact mistake_vault first
  const wrongRows = db.prepare(
    "SELECT * FROM battle_question_results WHERE battle_id = ? AND is_correct = 0"
  ).all(battleId);
  const archived = wrongRows.length > 0
    ? (() => {
        let count = 0;
        const grouped = { p1: [], p2: [] };
        wrongRows.forEach(r => {
          (grouped[r.player_id] = grouped[r.player_id] || []).push({
            question_id: r.question_id,
            chapter: r.chapter,
            question_text: r.question_text,
            selected_option_text: r.selected_option_text,
            correct_option_text: r.correct_option_text,
            explanation: r.explanation || '',
            cbse_year: r.source_reference || ''
          });
        });
        Object.entries(grouped).forEach(([pid, list]) => {
          if (list.length) count += saveMistakesToVault(battleId, pid, list);
        });
        return count;
      })()
    : 0;

  // Delete heavy CORRECT answer detail rows & already-SYNCED queue items to save storage!
  const delCorrect = db.prepare("DELETE FROM battle_question_results WHERE battle_id = ? AND is_correct = 1").run(battleId);
  const delSynced = db.prepare("DELETE FROM firebase_sync_queue WHERE status = 'SYNCED'").run();
  logActivity(battleId, 'SYSTEM', 'STORAGE_PRUNED', `Archived ${archived} mistakes; deleted ${delCorrect.changes} correct detail rows`);
  return {
    battle_id: battleId,
    mistakes_preserved: archived,
    correct_rows_deleted: Number(delCorrect.changes || 0),
    synced_queue_deleted: Number(delSynced.changes || 0)
  };
}

function getPlayerProfileHub(playerId) {
  const pid = playerId === 'p2' ? 'p2' : 'p1';
  const name = pid === 'p1' ? 'Abhishek' : 'Anjali';
  const grade = pid === 'p1' ? 'Class 10' : 'Class 12';
  const standings = db.prepare("SELECT * FROM season_standings WHERE player = ?").get(pid) || { wins: 0, losses: 0, punishments_served: 0 };

  const battles = db.prepare("SELECT * FROM battles ORDER BY COALESCE(completed_at, created_at) DESC LIMIT 100").all();
  const vaultMistakes = db.prepare("SELECT * FROM mistake_vault WHERE player_id = ? ORDER BY id DESC").all(pid);
  const resultMistakes = db.prepare("SELECT * FROM battle_question_results WHERE player_id = ? AND is_correct = 0 ORDER BY battle_id DESC, question_number ASC").all(pid);
  const allResultRows = db.prepare("SELECT battle_id, chapter, is_correct, response_time_ms FROM battle_question_results WHERE player_id = ?").all(pid);

  // Deduplicate all mistakes (both winner and loser!)
  const mistakeMap = new Map();
  for (const r of resultMistakes) {
    const key = `${r.battle_id}::${r.question_id}`;
    if (!mistakeMap.has(key)) {
      mistakeMap.set(key, {
        battle_id: r.battle_id,
        question_number: r.question_number,
        question_id: r.question_id,
        chapter: r.chapter || 'General',
        question_text: r.question_text || '',
        selected_option_text: r.selected_option_text || 'Unanswered / Skipped',
        correct_option_text: r.correct_option_text || '',
        explanation: r.explanation || '',
        memory_trick: buildExamMemoryTrick(r.chapter, r.explanation),
        cbse_year: r.source_reference || '',
        response_time_sec: Number.isFinite(Number(r.response_time_ms)) ? Number((Number(r.response_time_ms) / 1000).toFixed(1)) : null,
        saved_at: ''
      });
    }
  }
  for (const v of vaultMistakes) {
    const key = `${v.battle_id}::${v.question_id}`;
    if (!mistakeMap.has(key)) {
      mistakeMap.set(key, {
        battle_id: v.battle_id,
        question_number: null,
        question_id: v.question_id,
        chapter: v.chapter || 'General',
        question_text: v.question_text || '',
        selected_option_text: v.selected_option_text || 'Unanswered / Skipped',
        correct_option_text: v.correct_option_text || '',
        explanation: v.explanation || '',
        memory_trick: v.memory_trick || buildExamMemoryTrick(v.chapter, v.explanation),
        cbse_year: v.cbse_year || '',
        response_time_sec: null,
        saved_at: v.saved_at || ''
      });
    } else if (v.memory_trick) {
      mistakeMap.get(key).memory_trick = v.memory_trick;
    }
  }

  const allMistakes = Array.from(mistakeMap.values());

  // Topic Focus Breakdown (most mistakes first + accuracy if full rows exist)
  const topicStats = new Map();
  for (const row of allResultRows) {
    const ch = row.chapter || 'General';
    if (!topicStats.has(ch)) topicStats.set(ch, { chapter: ch, total: 0, correct: 0, wrong: 0, time_ms: 0, timed: 0 });
    const st = topicStats.get(ch);
    st.total++;
    if (row.is_correct === 1) st.correct++;
    else st.wrong++;
    if (Number.isFinite(Number(row.response_time_ms)) && Number(row.response_time_ms) > 0) {
      st.time_ms += Number(row.response_time_ms);
      st.timed++;
    }
  }
  // Ensure vault-only mistakes also appear in topic focus
  for (const m of allMistakes) {
    const ch = m.chapter || 'General';
    if (!topicStats.has(ch)) {
      topicStats.set(ch, { chapter: ch, total: 0, correct: 0, wrong: 0, time_ms: 0, timed: 0 });
    }
    const st = topicStats.get(ch);
    if (st.total === 0) st.wrong++;
  }

  const topicFocus = Array.from(topicStats.values()).map(st => ({
    chapter: st.chapter,
    total_seen: st.total,
    correct: st.correct,
    wrong: st.wrong,
    accuracy_pct: st.total > 0 ? Math.round((st.correct / st.total) * 100) : null,
    avg_sec: st.timed > 0 ? Number((st.time_ms / st.timed / 1000).toFixed(1)) : null,
    priority: st.wrong >= 5 ? 'HIGH' : (st.wrong >= 2 ? 'MEDIUM' : 'LOW')
  })).sort((a, b) => b.wrong - a.wrong);

  // Per-battle history with attached mistakes for BOTH winner and loser
  const mistakesByBattle = new Map();
  for (const m of allMistakes) {
    if (!mistakesByBattle.has(m.battle_id)) mistakesByBattle.set(m.battle_id, []);
    mistakesByBattle.get(m.battle_id).push(m);
  }

  let ties = 0;
  let scoreSum = 0;
  let battleCount = 0;
  const battleHistory = battles.map(b => {
    const isP1 = pid === 'p1';
    const myScore = isP1 ? Number(b.p1_score || 0) : Number(b.p2_score || 0);
    const oppScore = isP1 ? Number(b.p2_score || 0) : Number(b.p1_score || 0);
    const myChapter = isP1 ? (b.p1_grade_chapter || '') : (b.p2_grade_chapter || '');
    const outcome = b.winner === pid ? 'WIN' : (b.winner === 'tie' ? 'TIE' : (b.winner ? 'LOSS' : 'IN_PROGRESS'));
    if (outcome === 'TIE') ties++;
    if (b.state === 'COMPLETED') { scoreSum += myScore; battleCount++; }
    const bMistakes = mistakesByBattle.get(b.id) || [];
    const totalQ = myScore + bMistakes.length >= 50 ? 60 : (myScore > 40 ? 60 : 40);
    return {
      battle_id: b.id,
      date: b.date,
      state: b.state,
      outcome,
      score: myScore,
      opponent_score: oppScore,
      total_questions: totalQ,
      chapter_label: myChapter,
      punishment_selected: b.punishment_selected || null,
      completed_at: b.completed_at || b.created_at,
      mistakes_count: bMistakes.length,
      mistakes: bMistakes
    };
  });

  // Also include orphan vault battles (e.g., archived history not in battles table)
  const knownIds = new Set(battleHistory.map(b => b.battle_id));
  for (const [bid, list] of mistakesByBattle.entries()) {
    if (!knownIds.has(bid)) {
      battleHistory.push({
        battle_id: bid,
        date: bid.replace(/[^\d]/g, '').slice(0, 8) || 'Archived',
        state: 'ARCHIVED',
        outcome: 'STORED',
        score: null,
        opponent_score: null,
        total_questions: 60,
        chapter_label: [...new Set(list.map(x => x.chapter))].join(' + '),
        punishment_selected: null,
        completed_at: list[0]?.saved_at || '',
        mistakes_count: list.length,
        mistakes: list
      });
    }
  }

  return {
    player_id: pid,
    name,
    grade,
    stats: {
      wins: Number(standings.wins || 0),
      losses: Number(standings.losses || 0),
      ties,
      punishments_served: Number(standings.punishments_served || 0),
      total_battles: battleCount,
      avg_score: battleCount > 0 ? Number((scoreSum / battleCount).toFixed(1)) : 0,
      total_mistakes_stored: allMistakes.length
    },
    topic_focus: topicFocus,
    battle_history: battleHistory,
    all_mistakes: allMistakes
  };
}

module.exports = {
  getPlayerScore,
  db,
  createPlayerSession,
  validatePlayerSession,
  logActivity,
  recordConsent,
  recordQuestionServed,
  recordAnswerSubmission,
  getPlayerAnswerCount,
  getPlayerAnswers,
  saveBattleRecord,
  updateBattlePunishment,
  markPunishmentServed,
  getRecentPunishments,
  getBattleHistory,
  getSeasonStandings,
  getAuditLogs,
  getBattleById,
  getActiveBattle,
  deletePlayerAnswer,
  clearBattleAnswers,
  resetBattle,
  // Ultra Upgrade exports
  mapPunishmentToCode,
  addPlayerModifier,
  getActiveModifiers,
  consumeModifiersForBattle,
  clearAllModifiers,
  createPunishmentState,
  getPunishmentStateById,
  getLatestPunishmentState,
  getCurseLedger,
  getAllCurseLedgers,
  getWeakestChapterForPlayer,
  tickIronCage,
  forceIronCagePing,
  ackIronCagePing,
  checkInWake3AM,
  saveGhostScheduleSlots,
  updateGhostSlot,
  getAllPunishmentStatesDebug,
  enqueueFirebaseSync,
  getPendingFirebaseSync,
  markFirebaseSynced,
  markFirebaseSyncAttemptFailed,
  getFirebaseSyncStats,
  saveVaultMeta,
  getVaultMeta,
  buildExamMemoryTrick,
  saveMistakesToVault,
  getMistakeVault,
  pruneCorrectKeepMistakes,
  getPlayerProfileHub
};
