/**
 * Zero-dependency Firebase Firestore REST Sync Engine for Daily Sibling Duel
 * Default Firebase project: studybloom-os (Option A)
 * Local SQLite remains ultra-fast primary; every duel, winner/loser, punishment,
 * standing, and per-question answer (with CBSE year/source tag) is queued and
 * synced asynchronously to Firestore.
 */
const https = require('https');
const db = require('./db.js');

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'studybloom-os';
const DATABASE_ID = process.env.FIREBASE_DATABASE_ID || '(default)';

function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(toFirestoreValue) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFirestoreDoc(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  return { fields };
}

function patchFirestoreDocument(collectionPath, docId, payload) {
  return new Promise((resolve, reject) => {
    const cleanPath = `${collectionPath}/${docId}`
      .split('/')
      .map(encodeURIComponent)
      .join('/');
    const queryParts = [];
    if (process.env.FIREBASE_API_KEY) {
      queryParts.push(`key=${encodeURIComponent(process.env.FIREBASE_API_KEY)}`);
    }
    const qs = queryParts.length ? `?${queryParts.join('&')}` : '';
    const fullPath = `/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/${cleanPath}${qs}`;
    const body = JSON.stringify(toFirestoreDoc(payload));

    const headers = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body)
    };
    const token = process.env.FIREBASE_ACCESS_TOKEN || process.env.FIREBASE_TOKEN;
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const req = https.request({
      hostname: 'firestore.googleapis.com',
      port: 443,
      path: fullPath,
      method: 'PATCH',
      headers,
      timeout: 7000
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve({ ok: true, status: res.statusCode });
        } else {
          reject(new Error(`Firestore HTTP ${res.statusCode}: ${data.slice(0, 180)}`));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Firestore request timeout'));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// === HIGH-LEVEL QUEUE HELPERS ===
function queueDuelSummary(battle) {
  if (!battle || !battle.battle_id) return false;
  return db.enqueueFirebaseSync('daily_duels', battle.battle_id, {
    battle_id: battle.battle_id,
    date: battle.date || new Date().toISOString().slice(0, 10),
    state: battle.state || 'LOBBY',
    scheduled_start_ist: battle.scheduled_start_ist || '21:30',
    late_join_mode: battle.late_join_mode || 'OPTION_B_FULL_60',
    duration_minutes: battle.duration_minutes || 60,
    actual_start_time: battle.actual_start_time || null,
    actual_end_time: battle.battle_end_time || null,
    config_hash: battle.config_hash || '',
    p1_name: battle.p1?.name || 'Abhishek',
    p1_score: battle.p1?.score ?? 0,
    p1_correct: battle.p1?.correct_count ?? 0,
    p1_chapter: battle.p1?.chapter || '',
    p2_name: battle.p2?.name || 'Anjali',
    p2_score: battle.p2?.score ?? 0,
    p2_correct: battle.p2?.correct_count ?? 0,
    p2_chapter: battle.p2?.chapter || '',
    winner: battle.winner || null,
    loser: battle.loser || null,
    outcome_type: battle.outcome_type || null,
    punishment_selected: battle.punishment_selected || null,
    punishment_status: battle.punishment_status || 'pending',
    updated_at: new Date().toISOString()
  });
}

function queueAnswerRecord(battleId, playerId, qNum, data = {}) {
  if (!battleId || !playerId || !qNum) return false;
  return db.enqueueFirebaseSync(
    `daily_duels/${battleId}/answers`,
    `${playerId}_q${qNum}`,
    {
      battle_id: battleId,
      player_id: playerId,
      question_number: Number(qNum),
      question_id: String(data.question_id || ''),
      chapter: String(data.chapter || ''),
      selected_option: data.selected_option ?? null,
      correct_option: data.correct_option ?? null,
      is_correct: Boolean(data.is_correct),
      response_time_ms: Number(data.response_time_ms || 0),
      cbse_year: String(data.cbse_year || ''),
      exam_source: String(data.exam_source || ''),
      answered_at: new Date().toISOString()
    }
  );
}

function queuePunishmentRecord(battleId, pState) {
  if (!battleId || !pState) return false;
  return db.enqueueFirebaseSync(
    `daily_duels/${battleId}/punishments`,
    `punishment_${pState.id || pState.punishment_code}`,
    {
      battle_id: battleId,
      loser_id: pState.loser_id || '',
      winner_id: pState.winner_id || '',
      punishment_code: pState.punishment_code || 'GENERIC',
      punishment_text: pState.punishment_text || '',
      status: pState.status || 'ACTIVE',
      debt_multiplier: Number(pState.debt_multiplier || 1),
      remaining_seconds: Number(pState.remaining_seconds || 0),
      slots: Array.isArray(pState.slots) ? pState.slots : [],
      updated_at: new Date().toISOString()
    }
  );
}

function queueStandingRecord(standing) {
  if (!standing || !standing.player) return false;
  return db.enqueueFirebaseSync('daily_duel_standings', standing.player, {
    player: standing.player,
    name: standing.name || '',
    wins: Number(standing.wins || 0),
    losses: Number(standing.losses || 0),
    punishments_served: Number(standing.punishments_served || 0),
    updated_at: new Date().toISOString()
  });
}

let isFlushing = false;
async function flushQueue(limit = 25) {
  if (isFlushing) return { skipped: true, reason: 'already_flushing' };
  isFlushing = true;
  let synced = 0;
  let failed = 0;
  let lastError = null;
  try {
    const items = db.getPendingFirebaseSync(limit);
    for (const item of items) {
      try {
        await patchFirestoreDocument(item.collection_path, item.doc_id, item.payload);
        db.markFirebaseSynced(item.id);
        synced++;
      } catch (err) {
        lastError = err.message;
        db.markFirebaseSyncAttemptFailed(item.id, err.message);
        failed++;
      }
    }
    return { ok: failed === 0, synced, failed, last_error: lastError, stats: db.getFirebaseSyncStats() };
  } finally {
    isFlushing = false;
  }
}

function getStatus() {
  return {
    ...db.getFirebaseSyncStats(),
    auth_configured: Boolean(process.env.FIREBASE_ACCESS_TOKEN || process.env.FIREBASE_TOKEN || process.env.FIREBASE_API_KEY)
  };
}

module.exports = {
  PROJECT_ID,
  toFirestoreValue,
  toFirestoreDoc,
  queueDuelSummary,
  queueAnswerRecord,
  queuePunishmentRecord,
  queueStandingRecord,
  flushQueue,
  getStatus
};
