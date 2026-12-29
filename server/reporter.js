/**
 * server/reporter.js
 * 
 * Fully Automated Post-Battle Analytics, NCERT Source Attribution,
 * Weak-Area Diagnostics ("Where to Improve"), and Markdown/JSON Exporter.
 */

const fs = require('fs');
const path = require('path');

function generateAndSaveDuelReport(runtimeBattleState, frozenRuntimePackage, db) {
  try {
    const battleId = runtimeBattleState.battle_id;
    const battleDate = runtimeBattleState.date || new Date().toISOString().slice(0, 10);
    const battlesDir = fs.existsSync(path.join(__dirname, 'battles')) ? path.join(__dirname, 'battles') : path.join(__dirname, '..', 'battles');
    if (!fs.existsSync(battlesDir)) {
      fs.mkdirSync(battlesDir, { recursive: true });
    }

    // Ensure battle_question_results table exists
    db.exec(`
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
    `);

    // Ensure columns exist if table was previously created with older schema
    try { db.exec("ALTER TABLE battle_question_results ADD COLUMN response_time_ms INTEGER;"); } catch (e) {}
    try { db.exec("ALTER TABLE battle_question_results ADD COLUMN speed_category TEXT;"); } catch (e) {}
    try { db.exec("ALTER TABLE battle_question_results ADD COLUMN source_title TEXT;"); } catch (e) {}
    try { db.exec("ALTER TABLE battle_question_results ADD COLUMN source_reference TEXT;"); } catch (e) {}

    // Load active questions from frozen package or fallback to private/active_battle.json
    let p1Questions = (frozenRuntimePackage && frozenRuntimePackage.p1_active) ? frozenRuntimePackage.p1_active : [];
    let p2Questions = (frozenRuntimePackage && frozenRuntimePackage.p2_active) ? frozenRuntimePackage.p2_active : [];

    if (!p1Questions.length || !p2Questions.length) {
      const privateFile = path.join(__dirname, '..', 'private', 'active_battle.json');
      if (fs.existsSync(privateFile)) {
        try {
          const raw = JSON.parse(fs.readFileSync(privateFile, 'utf8'));
          if (!p1Questions.length && raw.players?.p1?.active_questions) {
            p1Questions = raw.players.p1.active_questions;
          }
          if (!p2Questions.length && raw.players?.p2?.active_questions) {
            p2Questions = raw.players.p2.active_questions;
          }
        } catch (e) {}
      }
    }

    // Retrieve recorded answers from SQLite
    let allAnswers = [];
    try {
      allAnswers = db.prepare("SELECT * FROM player_answers WHERE battle_id = ? ORDER BY question_number ASC").all(battleId);
    } catch (e) {
      allAnswers = [];
    }

    const p1AnsMap = new Map();
    const p2AnsMap = new Map();
    allAnswers.forEach(a => {
      if (a.player_id === 'p1') p1AnsMap.set(a.question_number, a);
      if (a.player_id === 'p2') p2AnsMap.set(a.question_number, a);
    });

    const insertResultStmt = db.prepare(`
      INSERT INTO battle_question_results (
        battle_id, player_id, player_name, question_number, question_id, chapter,
        question_text, options_json, correct_option_idx, correct_option_text,
        selected_option_idx, selected_option_text, is_correct, is_grace_awarded,
        final_status, response_time_ms, speed_category, source_title, source_reference, explanation
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(battle_id, player_id, question_number) DO UPDATE SET
        selected_option_idx = excluded.selected_option_idx,
        selected_option_text = excluded.selected_option_text,
        is_correct = excluded.is_correct,
        final_status = excluded.final_status,
        response_time_ms = excluded.response_time_ms,
        speed_category = excluded.speed_category
    `);

    // Process breakdowns for both players
    const players = [
      { id: 'p1', name: runtimeBattleState.p1?.name || 'Abhishek', grade: runtimeBattleState.p1?.grade || 'Class 10', subject: runtimeBattleState.p1?.subject || 'Science (Biology)', chapter: runtimeBattleState.p1?.chapter || 'Biology', questions: p1Questions, ansMap: p1AnsMap },
      { id: 'p2', name: runtimeBattleState.p2?.name || 'Anjali', grade: runtimeBattleState.p2?.grade || 'Class 12', subject: runtimeBattleState.p2?.subject || 'Biology', chapter: runtimeBattleState.p2?.chapter || 'Biology', questions: p2Questions, ansMap: p2AnsMap }
    ];

    const playerBreakdowns = { p1: [], p2: [] };
    const playerSummaries = {};
    const playerImprovements = { p1: [], p2: [] };
    const playerSpeedStats = { p1: {}, p2: {} };

    players.forEach(p => {
      let correctCount = 0;
      let wrongCount = 0;
      let skippedCount = 0;
      let totalTimeMs = 0;
      let rushedMistakesCount = 0;
      const mistakesByTopic = {};
      const diffPerformance = {
        EASY: { correct: 0, total: 0 },
        MEDIUM: { correct: 0, total: 0 },
        HARD: { correct: 0, total: 0 },
        HOTS: { correct: 0, total: 0 },
        OLYMPIAD: { correct: 0, total: 0 }
      };

      const totalExpected = p.questions.length || 60;

      for (let qNum = 1; qNum <= totalExpected; qNum++) {
        const q = p.questions[qNum - 1] || {};
        const ans = p.ansMap.get(qNum);

        const diffKey = (q.difficulty || 'MEDIUM').toUpperCase();
        if (!diffPerformance[diffKey]) diffPerformance[diffKey] = { correct: 0, total: 0 };
        diffPerformance[diffKey].total++;

        const selectedIdx = (ans && ans.selected_option !== null && ans.selected_option !== undefined) ? ans.selected_option : null;
        const selectedText = (selectedIdx !== null && q.options && q.options[selectedIdx] !== undefined) ? q.options[selectedIdx] : 'NOT_ANSWERED';
        const isCorrect = ans ? (ans.is_correct === 1) : (selectedIdx !== null && selectedIdx === (typeof q.answer === "number" ? q.answer : q.correct));

        let finalStatus = 'UNATTEMPTED';
        if (selectedIdx !== null) {
          finalStatus = isCorrect ? 'CORRECT' : 'INCORRECT';
        }

        const rawTime = ans ? ans.response_time_ms : null;
        const responseTimeMs = (rawTime !== null && rawTime !== undefined && Number.isFinite(Number(rawTime))) ? Number(rawTime) : null;
        if (responseTimeMs !== null && responseTimeMs >= 0) totalTimeMs += responseTimeMs;

        // Speed category analysis
        let speedCat = 'STEADY';
        if (responseTimeMs !== null && responseTimeMs >= 0) {
          const sec = responseTimeMs / 1000;
          if (sec < 10 && !isCorrect && selectedIdx !== null) {
            speedCat = 'CARELESS_RUSH'; // <10s and wrong
            rushedMistakesCount++;
          } else if (sec < 12 && isCorrect) {
            speedCat = 'RAPID_MASTERY'; // <12s and right
          } else if (sec > 45 && !isCorrect) {
            speedCat = 'CONCEPT_STRUGGLE'; // >45s and wrong
          } else if (sec > 40) {
            speedCat = 'DEEP_THOUGHT';
          }
        }

        if (isCorrect) {
          correctCount++;
          diffPerformance[diffKey].correct++;
        } else if (selectedIdx !== null) {
          wrongCount++;
        } else {
          skippedCount++;
        }

        const sourceTitle = q.source_title || (p.id === 'p1' ? 'NCERT Class 10 Science' : 'NCERT Class 12 Biology');
        const sourceRef = q.source_reference || `Chapter: ${q.chapter || p.chapter}`;
        const topic = q.chapter || p.chapter;

        // Group mistakes for "Where to Improve"
        if (!isCorrect) {
          if (!mistakesByTopic[topic]) {
            mistakesByTopic[topic] = [];
          }
          mistakesByTopic[topic].push({
            qNum,
            id: q.id,
            difficulty: q.difficulty || 'MEDIUM',
            question: q.question,
            selectedText,
            correctText: q.options ? q.options[typeof q.answer === "number" ? q.answer : q.correct] : '',
            explanation: q.explanation || '',
            sourceTitle,
            sourceRef,
            speedCat,
            responseTimeSec: Number.isFinite(responseTimeMs) ? (responseTimeMs / 1000).toFixed(1) : null
          });
        }

        const correctIdx = typeof q.answer === "number" ? q.answer : (typeof q.correct === "number" ? q.correct : 0);
        const record = {
          question_number: qNum,
          question_id: q.id || `Q-${qNum}`,
          chapter: topic,
          difficulty: q.difficulty || 'MEDIUM',
          olympiad: q.olympiad || false,
          question: q.question || '',
          options: q.options || [],
          correct_answer_index: correctIdx,
          correct_answer_text: (q.options && q.options[correctIdx] !== undefined) ? q.options[correctIdx] : '',
          selected_option_index: selectedIdx,
          selected_option_text: selectedText,
          is_correct: isCorrect,
          status: finalStatus,
          response_time_ms: responseTimeMs,
          response_time_sec: Number.isFinite(responseTimeMs) ? (responseTimeMs / 1000).toFixed(1) : null,
          speed_category: speedCat,
          source_type: q.source_type || 'NCERT_TEXTBOOK',
          source_title: sourceTitle,
          source_reference: sourceRef,
          source_year: q.source_year || 2024,
          source_verified: q.source_verified !== false,
          explanation: q.explanation || ''
        };

        playerBreakdowns[p.id].push(record);

        // Insert into SQLite table
        try {
          insertResultStmt.run(
            battleId,
            p.id,
            p.name,
            qNum,
            record.question_id,
            record.chapter,
            record.question,
            JSON.stringify(record.options),
            record.correct_answer_index,
            record.correct_answer_text,
            record.selected_option_index,
            record.selected_option_text,
            isCorrect ? 1 : 0,
            0,
            finalStatus,
            responseTimeMs,
            speedCat,
            sourceTitle,
            sourceRef,
            record.explanation
          );
        } catch (e) {}
      }

      // Generate "Where to Improve" Action Directives
      const improvements = [];
      Object.keys(mistakesByTopic).forEach(top => {
        const topicMistakes = mistakesByTopic[top];
        const refs = [...new Set(topicMistakes.map(m => `${m.sourceTitle} (${m.sourceRef})`))].join('; ');
        improvements.push({
          topic: top,
          mistakes_count: topicMistakes.length,
          questions_list: topicMistakes.map(m => `Q${m.qNum}`).join(', '),
          target_reference: refs,
          action_plan: `Revise NCERT section: ${refs}. Focus on: ${topicMistakes.map(m => m.question.slice(0, 60) + '...').join(' | ')}`,
          items: topicMistakes
        });
      });

      if (rushedMistakesCount > 0) {
        improvements.push({
          topic: "Pacing & Careless Errors Alert ⚠️",
          mistakes_count: rushedMistakesCount,
          action_plan: `${rushedMistakesCount} question(s) were answered in under 10 seconds and missed. Slow down, thoroughly read all 4 options, and watch out for negative traps!`
        });
      }

      playerImprovements[p.id] = improvements;

      const answeredTotal = correctCount + wrongCount;
      const avgTimeSec = answeredTotal > 0 ? (totalTimeMs / answeredTotal / 1000).toFixed(1) : 0;

      playerSummaries[p.id] = {
        name: p.name,
        grade: p.grade,
        subject: p.subject,
        chapter: p.chapter,
        score: correctCount,
        total: totalExpected,
        accuracy_percent: totalExpected > 0 ? ((correctCount / totalExpected) * 100).toFixed(1) : 0,
        correct_count: correctCount,
        wrong_count: wrongCount,
        unattempted_count: skippedCount,
        avg_time_per_q_sec: avgTimeSec,
        total_time_seconds: Math.round(totalTimeMs / 1000),
        rushed_mistakes: rushedMistakesCount,
        difficulty_breakdown: diffPerformance
      };

      playerSpeedStats[p.id] = {
        total_time_ms: totalTimeMs,
        avg_time_sec: avgTimeSec,
        rushed_mistakes: rushedMistakesCount
      };
    });

    // Build the master JSON payload
    const finalReportData = {
      battle_id: battleId,
      battle_date: battleDate,
      title: runtimeBattleState.title || `${players[0].name} (${players[0].grade}) vs ${players[1].name} (${players[1].grade}) - Daily Duel`,
      exam_duration_minutes: runtimeBattleState.duration_minutes || 30,
      completed_at: new Date().toISOString(),
      winner: runtimeBattleState.winner || 'tie',
      loser: runtimeBattleState.loser || null,
      outcome_type: runtimeBattleState.outcome_type || 'NORMAL_FINISH',
      punishment_selected: runtimeBattleState.punishment_selected || 'Pending Spin',
      punishment_halved: runtimeBattleState.punishment_halved || false,
      summary: playerSummaries,
      where_to_improve: playerImprovements,
      speed_analytics: playerSpeedStats,
      player_breakdowns: playerBreakdowns
    };

    // Save JSON export (both by battleId and date for stability & lookup)
    const jsonPath = path.join(battlesDir, `${battleDate}_${battleId}.json`);
    const jsonLatest = path.join(battlesDir, `${battleDate}.json`);
    const jsonStr = JSON.stringify(finalReportData, null, 2);
    fs.writeFileSync(jsonPath, jsonStr, 'utf8');
    fs.writeFileSync(jsonLatest, jsonStr, 'utf8');

    // Generate Markdown Report
    const winnerName = finalReportData.winner === 'p1' ? `${players[0].name} (${players[0].grade})` : (finalReportData.winner === 'p2' ? `${players[1].name} (${players[1].grade})` : 'Deadlock / Tie');
    const runnerUpName = finalReportData.loser === 'p1' ? `${players[0].name} (${players[0].grade})` : (finalReportData.loser === 'p2' ? `${players[1].name} (${players[1].grade})` : 'N/A');

    let md = `# ⚔️ Daily Academic Duel Results & Performance Diagnostics — ${battleDate}\n\n`;
    md += `- **Battle ID**: \`${battleId}\`\n`;
    md += `- **Date**: \`${battleDate}\`\n`;
    md += `- **Duration**: ${finalReportData.exam_duration_minutes} Minutes\n`;
    md += `- **Duel Champion**: 🏆 **${winnerName}**\n`;
    md += `- **Runner-Up**: 🥈 **${runnerUpName}**\n`;
    md += `- **Wheel of Misfortune**: **${finalReportData.punishment_selected}** ${finalReportData.punishment_halved ? '(🏳️ Halved by Surrender)' : ''}\n\n`;
    md += `---\n\n`;

    // Scores Table
    md += `## 📊 Final Scores & Accuracy Breakdown\n\n`;
    md += `| Player | Grade & Subject | Score | Accuracy | Wrong | Avg Time/Q | Outcome |\n`;
    md += `| :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n`;
    md += `| **${playerSummaries.p1.name}** | ${playerSummaries.p1.grade} ${playerSummaries.p1.subject} | **${playerSummaries.p1.score} / ${playerSummaries.p1.total}** | **${playerSummaries.p1.accuracy_percent}%** | ${playerSummaries.p1.wrong_count} | ${playerSummaries.p1.avg_time_per_q_sec}s | ${finalReportData.winner === 'p1' ? '🏆 WINNER' : (finalReportData.winner === 'tie' ? '⚖️ TIE' : '🥈 RUNNER-UP')} |\n`;
    md += `| **${playerSummaries.p2.name}** | ${playerSummaries.p2.grade} ${playerSummaries.p2.subject} | **${playerSummaries.p2.score} / ${playerSummaries.p2.total}** | **${playerSummaries.p2.accuracy_percent}%** | ${playerSummaries.p2.wrong_count} | ${playerSummaries.p2.avg_time_per_q_sec}s | ${finalReportData.winner === 'p2' ? '🏆 WINNER' : (finalReportData.winner === 'tie' ? '⚖️ TIE' : '🥈 RUNNER-UP')} |\n\n`;
    md += `---\n\n`;

    // Where to Improve Section
    md += `## 🎯 Where to Improve: Weak-Area NCERT Diagnostic Plan\n\n`;
    ['p1', 'p2'].forEach(pId => {
      const pName = playerSummaries[pId].name;
      const imps = playerImprovements[pId];
      md += `### ${pName} (${playerSummaries[pId].grade})\n\n`;
      if (!imps || imps.length === 0) {
        md += `🎉 **Flawless Mastery!** Zero questions missed in this battle.\n\n`;
      } else {
        imps.forEach(imp => {
          md += `- **${imp.topic}** (${imp.mistakes_count} mistake(s)):\n`;
          md += `  - 📖 **Action**: ${imp.action_plan}\n`;
          if (imp.target_reference) {
            md += `  - 📌 **Exact NCERT Source**: \`${imp.target_reference}\`\n`;
          }
        });
        md += `\n`;
      }
    });

    md += `---\n\n`;

    // Detailed Question Analysis
    md += `## 🔍 Detailed Question-by-Question Review (Mistakes Analysis)\n\n`;
    ['p1', 'p2'].forEach(pId => {
      const pName = playerSummaries[pId].name;
      const wrongQs = playerBreakdowns[pId].filter(q => !q.is_correct);
      md += `### ${pName} — Questions Requiring Review (${wrongQs.length})\n\n`;
      if (wrongQs.length === 0) {
        md += `*Perfect paper! Zero incorrect answers.*\n\n`;
      } else {
        wrongQs.forEach(q => {
          md += `#### Q${q.question_number} [${q.difficulty}] — ID: \`${q.question_id}\`\n`;
          md += `> **Question**: ${q.question}\n\n`;
          md += `- **Selected Answer**: ❌ Option ${q.selected_option_index !== null ? q.selected_option_index + 1 : 'Skipped'}: *${q.selected_option_text}*\n`;
          md += `- **Correct Answer**: ✅ Option ${q.correct_answer_index + 1}: *${q.correct_answer_text}*\n`;
          md += `- **Exact Source**: 📘 **${q.source_title}** (${q.source_reference})\n`;
          if (q.response_time_sec) {
            md += `- **Time Spent**: ⏱️ ${q.response_time_sec}s (${q.speed_category})\n`;
          }
          md += `- **NCERT Explanation**: ${q.explanation}\n\n`;
        });
      }
    });

    // Auto-archive wrong questions into mistake_vault immediately for BOTH winner & loser!
    try {
      const dbMod = require('./db.js');
      if (typeof dbMod.saveMistakesToVault === 'function') {
        ['p1', 'p2'].forEach(pid => {
          const wrongItems = (playerBreakdowns[pid] || []).filter(q => !q.is_correct).map(q => ({
            question_id: q.question_id,
            chapter: q.chapter,
            question_text: q.question,
            selected_option_text: q.selected_option_text,
            correct_option_text: q.correct_answer_text,
            explanation: q.explanation,
            cbse_year: q.source_reference || q.cbse_year || ''
          }));
          if (wrongItems.length > 0) {
            dbMod.saveMistakesToVault(battleId, pid, wrongItems);
          }
        });
      }
    } catch (vaultErr) {
      console.warn('[REPORTER] Mistake vault auto-save warning:', vaultErr.message);
    }

    const mdPath = path.join(battlesDir, `${battleDate}_${battleId}_results_report.md`);
    const mdLatest = path.join(battlesDir, `${battleDate}_results_report.md`);
    fs.writeFileSync(mdPath, md, 'utf8');
    fs.writeFileSync(mdLatest, md, 'utf8');

    return {
      success: true,
      jsonPath,
      mdPath,
      markdownContent: md,
      data: finalReportData
    };
  } catch (err) {
    console.error('[REPORTER] Failed to generate duel report:', err);
    return { success: false, error: err.message };
  }
}

module.exports = {
  generateAndSaveDuelReport
};
