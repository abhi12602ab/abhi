const crypto = require('crypto');

const expectedConfigs = {
  p1: {
    class: 10,
    subject: "History",
    subjects: ["History", "Social Science", "SST"],
    chapter_codes: ["HIS10-PRINT", "SST10-PRINT"],
    chapter_names: ["Print Culture and the Modern World", "Print Culture"],
    olympiad_type: "NTSE_PYQ",
    allowed_keywords: [
      'print', 'china', 'woodblock', 'calligraphy', 'japan', 'korea', 'diamond sutra',
      'buddhist', 'ukiyo', 'kitagawa utamaro', 'edo', 'marco polo', 'venice', 'italy',
      'manuscript', 'vellum', 'parchment', 'scribe', 'gutenberg', 'strasbourg', 'mainz',
      'movable type', 'printing press', 'bible', 'olive press', 'lead-tin', 'metal type',
      'reading public', 'hearing public', 'ballad', 'folktale', 'woodcut', 'martin luther',
      'ninety-five theses', 'wittenberg', 'protestant reformation', 'erasmus', 'adages',
      'menocchio', 'miller', 'inquisition', 'roman catholic', 'prohibited books', 'heresy',
      'heretical', 'chapbook', 'penny chapbook', 'chapmen', 'bibliothèque bleue', 'almanac',
      'louis-sébastien mercier', 'mercier', 'tyrants', 'enlightenment', 'voltaire', 'rousseau',
      'french revolution', 'despotism', 'richard m. hoe', 'cylindrical press', 'rotary press',
      'offset press', 'grimm', 'penny magazine', 'shilling', 'paperback', 'lending librar',
      'jane austen', 'bronte', 'george eliot', 'portuguese', 'goa', 'jesuit', 'konkani',
      'tamil', 'malayalam', 'bengal gazette', 'james augustus hicky', 'hicky', 'warren hastings',
      'gangadhar bhattacharya', 'rammohun roy', 'sambad kaumudi', 'samachar chandrika',
      'jam-i-jahan numa', 'shamsul akhbar', 'bombay samachar', 'deoband', 'fatwa', 'urdu',
      'persian', 'tulsidas', 'ramcharitmanas', 'naval kishore press', 'shri venkateshwar press',
      'raja ravi varma', 'wood engraver', 'caricature', 'cartoon', 'calendar', 'rashsundari debi',
      'amar jiban', 'kailashbashini debi', 'tarabai shinde', 'stripurushtulna', 'pandita ramabai',
      'begum rokeya', 'sultana\'s dream', 'istri dharm vichar', 'ram chaddha', 'battala',
      'jyotirao phule', 'gulamgiri', 'b.r. ambedkar', 'periyar', 'ramaswamy naicker',
      'kashibaba', 'chhote aur bade ka sawal', 'sudarshan chakr', 'sacchi kavitayan',
      'vernacular press act', 'lord lytton', 'irish press laws', 'bal gangadhar tilak',
      'kesari', 'maratha', 'sedition', 'macaulay', 'bentinck', 'censorship'
    ],
    forbidden_leakage: [
      'covalent bond', 'tetravalent', 'allotrope', 'alkane', 'alkene', 'alkyne',
      'esterification', 'saponification', 'micelle', 'detergent', 'soaps', 'catenation',
      'homologous series', 'ethanoic acid', 'ethanol dehydration', 'fullerene',
      'sperm', 'testes', 'ovary', 'fallopian', 'uterus', 'vas deferens', 'placenta', 'menstruation',
      'ecosystem', 'stratification', 'gpp', 'npp', 'detritus', 'humification', 'leaching', 'lindeman',
      'biodiversity', 'western ghats', 'rivet popper', 'evil quartet', 'endemism'
    ]
  },
  p2: {
    class: 12,
    subject: "Biology",
    subjects: ["Biology"],
    chapter_codes: ["BIO12-BIODIV"],
    chapter_names: ["Biodiversity and Conservation"],
    olympiad_type: "NSEB_PYQ",
    allowed_keywords: [
      'biodiversity', 'conservation', 'edward wilson', 'genetic diversity', 'rauwolfia vomitoria',
      'reserpine', 'potency', 'species diversity', 'western ghats', 'eastern ghats', 'amphibian',
      'ecological diversity', 'mangrove', 'rain forest', 'wetland', 'estuary', 'alpine meadow',
      'iucn', 'red list', 'robert may', '7 million', 'insect', 'fungi', 'fishes', 'prokaryote',
      'latitudinal gradient', 'equator', 'tropics', 'temperate', 'colombia', 'amazon',
      'amazonian', 'lungs of the planet', 'species richness', 'species-area', 'alexander von humboldt',
      'humboldt', 'rectangular hyperbola', 'regression coefficient', 'slope of the line',
      'david tilman', 'biomass variation', 'rivet popper', 'paul ehrlich', 'keystone', 'wing rivet',
      'sixth extinction', 'anthropogenic', 'evil quartet', 'habitat loss', 'fragmentation',
      'over-exploitation', 'alien species', 'nile perch', 'lake victoria', 'cichlid', 'parthenium',
      'carrot grass', 'lantana', 'water hyacinth', 'eichhornia', 'african catfish', 'clarias gariepinus',
      'co-extinction', 'dodo', 'mauritius', 'quagga', 'thylacine', 'steller\'s sea cow', 'sea cow',
      'passenger pigeon', 'tiger', 'bali', 'javan', 'caspian', 'narrowly utilitarian', 'broadly utilitarian',
      'ecosystem services', 'pollination', 'bioprospecting', 'ethical argument', 'in-situ', 'ex-situ',
      'protected area', 'biosphere reserve', 'national park', 'sanctuary', 'sacred grove',
      'khasi', 'jaintia', 'meghalaya', 'aravalli', 'rajasthan', 'sarguja', 'chanda', 'bastar',
      'madhya pradesh', 'biodiversity hotspot', 'hotspot', 'endemism', 'endemic', 'norman myers',
      'indo-burma', 'himalaya', 'zoological park', 'botanical garden', 'wildlife safari',
      'cryopreservation', 'liquid nitrogen', 'tissue culture', 'seed bank', 'earth summit',
      'rio de janeiro', 'world summit', 'johannesburg', 'sustainable development',
      'rainforest', 'extinction', 'extinct', 'medicinal', 'traditional medicine', 'plants', 'drugs'
    ],
    forbidden_leakage: [
      'covalent bond', 'tetravalent', 'allotrope', 'alkane', 'alkene', 'alkyne',
      'sperm', 'testes', 'ovary', 'fallopian', 'uterus', 'vas deferens', 'placenta', 'menstruation',
      'gutenberg', 'printing press', 'movable type', 'diamond sutra', 'martin luther', 'menocchio',
      'bengal gazette', 'vernacular press act', 'kesari', 'gulamgiri',
      'gpp', 'npp', 'lindeman', '10 percent law', '10% law', 'trophic level', 'standing crop',
      'detritivore', 'catabolism'
    ]
  }
};

/**
 * Calculates a SHA-256 hash for an individual question
 */
function calculateQuestionHash(q) {
  const payload = [
    q.id,
    q.question,
    (q.options || []).join('|'),
    q.answer,
    q.explanation,
    q.source_type,
    q.source_title,
    q.source_reference,
    q.source_year || '',
    q.question_origin,
    q.difficulty,
    q.olympiad ? '1' : '0'
  ].join(':::');

  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Comprehensive Validation Function
 */
function validateQuestionBank(data) {
  // === FLEXIBLE DYNAMIC DUAL-CHAPTER / ASYMMETRIC CBSE PYQ VALIDATOR ===
  if (
    data &&
    data.players &&
    data.players.p1 &&
    data.players.p2 &&
    (data.questions_per_player === 60 || data.asymmetric_duel === true)
  ) {
    const errors = [];
    const questionHashes = { p1: [], p2: [] };
    ['p1', 'p2'].forEach(pid => {
      const pObj = data.players[pid];
      const expectedCount = Number(pObj.total_questions || data.questions_per_player || 60);
      const qs = pObj.active_questions || [];
      if (qs.length !== expectedCount) {
        errors.push(`${pid.toUpperCase()}: Expected ${expectedCount} active questions, found ${qs.length}`);
      }
      const seen = new Set();
      const ansDist = { 0: 0, 1: 0, 2: 0, 3: 0 };
      let missingYear = 0;
      qs.forEach((q, i) => {
        const key = String(q.question || '').trim().toLowerCase();
        if (!key) errors.push(`[${pid}:Q${i+1}] Empty question text`);
        else if (seen.has(key)) errors.push(`[${pid}:Q${i+1}] Duplicate question`);
        seen.add(key);

        if (!Array.isArray(q.options) || q.options.length !== 4 || new Set(q.options.map(o => String(o).trim().toLowerCase())).size !== 4) {
          errors.push(`[${pid}:Q${i+1}] Invalid or duplicate options`);
        }
        const ans = typeof q.answer === 'number' ? q.answer : q.correct;
        if (typeof ans !== 'number' || ans < 0 || ans > 3) {
          errors.push(`[${pid}:Q${i+1}] Invalid answer index`);
        } else {
          ansDist[ans]++;
        }
        if (typeof q.answer === 'number' && typeof q.correct === 'number' && q.answer !== q.correct) {
          errors.push(`[${pid}:Q${i+1}] answer (${q.answer}) !== correct (${q.correct})`);
        }
        if (!q.cbse_year && !q.source_reference && !q.source_year) missingYear++;
        if (pid === 'p2' || pObj.class === 12) {
          const textToCheck = `${q.question} ${(q.options || []).join(' ')}`.toLowerCase();
          const numericalPatterns = [
            /\bcalculate\b/i,
            /\bcompute\b/i,
            /\bnumerical value\b/i,
            /\bhow many joules\b/i,
            /\bsolve for\b/i,
            /\bfind the value\b/i,
            /\b\d+\s*[\+\-\*\/]\s*\d+\s*=/
          ];
          for (const pat of numericalPatterns) {
            if (pat.test(textToCheck)) {
              errors.push(`[${pid}:Q${i+1}] STRICT POLICY VIOLATION: Numerical question forbidden in Class 12 (${pat})`);
            }
          }
        }
        questionHashes[pid].push({ id: q.id, hash: calculateQuestionHash(q) });
      });
      if (missingYear > 0) errors.push(`${pid.toUpperCase()}: ${missingYear} questions missing CBSE year/source tag`);
      const minOpt = Math.max(2, Math.floor(expectedCount * 0.13));
      const maxOpt = Math.ceil(expectedCount * 0.40);
      [0, 1, 2, 3].forEach(k => {
        if (ansDist[k] < minOpt || ansDist[k] > maxOpt) {
          errors.push(`${pid.toUpperCase()}: Answer key bias on option ${k}: ${ansDist[k]}/${expectedCount} (expected ${minOpt}-${maxOpt})`);
        }
      });
    });
    return {
      valid: errors.length === 0,
      errors,
      mode: data.asymmetric_duel ? 'ASYMMETRIC_CBSE_PYQ' : 'DYNAMIC_60Q_CBSE_PYQ',
      questionHashes
    };
  }

  const errors = [];
  const players = ['p1', 'p2'];
  const seenIds = new Set();
  const questionHashes = { p1: [], p2: [] };

  if (!data || !data.players) {
    return { valid: false, errors: ['Missing root players object'] };
  }

  players.forEach(pKey => {
    const pData = data.players[pKey];
    const config = expectedConfigs[pKey];

    if (!pData) {
      errors.push(`Missing player data for ${pKey}`);
      return;
    }

    const activeQuestions = pData.active_questions || [];
    const backupQuestions = pData.backup_questions || [];
    const targetCount = pData.total_questions || data.total_questions_per_player || 40;

    // 1. Question Counts (40 active questions total)
    if (activeQuestions.length !== targetCount) {
      errors.push(`${pKey.toUpperCase()}: Expected exactly ${targetCount} active questions, found ${activeQuestions.length}`);
    }
    if (backupQuestions.length < 10) {
      errors.push(`${pKey.toUpperCase()}: Expected at least 10 backup questions, found ${backupQuestions.length}`);
    }

    // 2. Difficulty Distribution & Sum Enforce: easy + medium + hard + hots + olympiad = targetCount
    const diffCounts = { EASY: 0, MEDIUM: 0, HARD: 0, HOTS: 0, OLYMPIAD: 0 };
    let olympiadCount = 0;
    const olympiadPositions = [];

    activeQuestions.forEach((q, idx) => {
      const diff = (q.difficulty || '').toUpperCase();
      if (diffCounts[diff] !== undefined) {
        diffCounts[diff]++;
      } else {
        errors.push(`${pKey.toUpperCase()} Q${idx + 1}: Invalid difficulty "${q.difficulty}". Must be EASY, MEDIUM, HARD, HOTS, or OLYMPIAD.`);
      }

      if (q.olympiad === true || diff === 'OLYMPIAD') {
        olympiadCount++;
        olympiadPositions.push(idx + 1);
      }
    });

    const diffSum = diffCounts.EASY + diffCounts.MEDIUM + diffCounts.HARD + diffCounts.HOTS + diffCounts.OLYMPIAD;
    if (diffSum !== targetCount) {
      errors.push(`${pKey.toUpperCase()}: Difficulty counts sum (${diffSum}) != ${targetCount}! Breakdown: ${JSON.stringify(diffCounts)}`);
    }

    // Range checks scaled to targetCount:
    const minEasy = Math.floor(targetCount * 0.15);
    const maxEasy = Math.ceil(targetCount * 0.45);
    const minMed = Math.floor(targetCount * 0.35);
    const maxMed = Math.ceil(targetCount * 0.70);
    const minAdv = Math.floor(targetCount * 0.15);
    const maxAdv = Math.ceil(targetCount * 0.45);

    if (diffCounts.EASY < minEasy || diffCounts.EASY > maxEasy) {
      errors.push(`${pKey.toUpperCase()}: EASY count (${diffCounts.EASY}) outside required range [${minEasy}-${maxEasy}]`);
    }
    if (diffCounts.MEDIUM < minMed || diffCounts.MEDIUM > maxMed) {
      errors.push(`${pKey.toUpperCase()}: MEDIUM count (${diffCounts.MEDIUM}) outside required range [${minMed}-${maxMed}]`);
    }
    const advCount = diffCounts.HARD + diffCounts.HOTS + diffCounts.OLYMPIAD;
    if (advCount < minAdv || advCount > maxAdv) {
      errors.push(`${pKey.toUpperCase()}: Advanced count (${advCount}) outside required range [${minAdv}-${maxAdv}]`);
    }

    // Olympiad count check (at least 1 olympiad question)
    if (olympiadCount < 1) {
      errors.push(`${pKey.toUpperCase()}: Must have at least 1 olympiad question, found ${olympiadCount}`);
    }
    if (olympiadPositions.includes(targetCount)) {
      errors.push(`${pKey.toUpperCase()}: Olympiad question must NOT be fixed at Q${targetCount}.`);
    }

    // 2b. Bank-Level Answer Key Distribution & Anti-Pattern Check (Active questions)
    const ansDist = [0, 0, 0, 0];
    let maxConsecutiveRun = 0;
    let currentConsecutiveRun = 0;
    let lastAnswer = -1;
    let longestAnswerCount = 0;

    activeQuestions.forEach((q) => {
      if (typeof q.answer === 'number' && q.answer >= 0 && q.answer <= 3) {
        ansDist[q.answer]++;
        if (q.answer === lastAnswer) {
          currentConsecutiveRun++;
          if (currentConsecutiveRun > maxConsecutiveRun) maxConsecutiveRun = currentConsecutiveRun;
        } else {
          lastAnswer = q.answer;
          currentConsecutiveRun = 1;
        }

        if (Array.isArray(q.options) && q.options.length === 4) {
          const ansLen = (q.options[q.answer] || '').length;
          const maxDistLen = Math.max(...q.options.filter((_, idx) => idx !== q.answer).map(o => (o || '').length));
          if (ansLen > maxDistLen) {
            longestAnswerCount++;
          }
        }
      }
    });

    // Uniform distribution check: each option (A, B, C, D) should be balanced (~25% ± 10%)
    const minPerOption = Math.max(2, Math.floor(targetCount * 0.15));
    const maxPerOption = Math.ceil(targetCount * 0.35);
    ansDist.forEach((count, optIdx) => {
      const optLetter = ['A', 'B', 'C', 'D'][optIdx];
      if (count < minPerOption || count > maxPerOption) {
        errors.push(`${pKey.toUpperCase()}: Answer key distribution bias for Option ${optLetter} (index ${optIdx}): found ${count} questions, required between ${minPerOption} and ${maxPerOption}.`);
      }
    });

    // Consecutive identical answer check
    if (maxConsecutiveRun > 3) {
      errors.push(`${pKey.toUpperCase()}: Excessive consecutive identical answer pattern: found run of ${maxConsecutiveRun} (maximum allowed is 3).`);
    }

    // Longest-option tell across bank: correct answer must not be strictly longest in > 35% of questions
    const maxLongestAllowed = Math.ceil(targetCount * 0.35);
    if (longestAnswerCount > maxLongestAllowed) {
      errors.push(`${pKey.toUpperCase()}: Obvious length pattern detected: Correct answer is strictly the longest option in ${longestAnswerCount}/${targetCount} questions (${((longestAnswerCount / targetCount) * 100).toFixed(1)}%, max allowed is 35%).`);
    }

    // 3. Detailed Per-Question Validation
    const allQuestions = [...activeQuestions, ...backupQuestions];

    allQuestions.forEach((q, idx) => {
      const qLabel = `[${pKey.toUpperCase()}:${q.id || `idx_${idx}`}]`;

      // ID Uniqueness
      if (!q.id) {
        errors.push(`${qLabel} Missing question ID`);
      } else if (seenIds.has(q.id)) {
        errors.push(`${qLabel} Duplicate question ID ${q.id}`);
      } else {
        seenIds.add(q.id);
      }

      // Metadata mapping
      const validCodes = config.chapter_codes || [config.chapter_code];
      const validSubjects = config.subjects || [config.subject];
      if (q.class !== config.class || !validSubjects.includes(q.subject) || !validCodes.includes(q.chapter_code)) {
        errors.push(`${qLabel} Invalid subject/class/code mapping: found [${q.class}, ${q.subject}, ${q.chapter_code}]`);
      }

      // Text & 4 Options
      if (!q.question || typeof q.question !== 'string' || q.question.trim().length < 10) {
        errors.push(`${qLabel} Question text too short or invalid`);
      }
      if (!Array.isArray(q.options) || q.options.length !== 4) {
        errors.push(`${qLabel} Must have exactly 4 options`);
      } else {
        q.options.forEach((opt, oIdx) => {
          if (!opt || typeof opt !== 'string' || opt.trim().length === 0) {
            errors.push(`${qLabel} Option ${oIdx} is empty`);
          }
        });
      }

      // Answer index (0, 1, 2, 3)
      if (typeof q.answer !== 'number' || q.answer < 0 || q.answer > 3) {
        errors.push(`${qLabel} Invalid answer index ${q.answer}`);
      }

      // Anti-Tell: Option Length & Word Count Symmetry Rule
      if (Array.isArray(q.options) && q.options.length === 4 && typeof q.answer === 'number' && q.answer >= 0 && q.answer <= 3) {
        const ansText = (q.options[q.answer] || '').trim();
        const distTexts = q.options.filter((_, oIdx) => oIdx !== q.answer).map(o => (o || '').trim());

        const ansChars = ansText.length;
        const avgDistChars = distTexts.reduce((sum, d) => sum + d.length, 0) / 3;
        const ansWords = ansText.split(/\s+/).filter(Boolean).length;
        const avgDistWords = distTexts.reduce((sum, d) => sum + d.split(/\s+/).filter(Boolean).length, 0) / 3;

        // Correct option must not be disproportionately longer or wordier than distractors
        if (ansChars > avgDistChars * 1.35 && (ansChars - avgDistChars) > 8) {
          errors.push(`${qLabel} OPTION_LENGTH_TELL: Correct answer length (${ansChars} chars) is > 35% longer than average distractor (${avgDistChars.toFixed(1)} chars). Rebalance distractors to prevent obvious guessing.`);
        }

        if (ansWords > avgDistWords * 1.35 && (ansWords - avgDistWords) > 2) {
          errors.push(`${qLabel} OPTION_WORD_COUNT_TELL: Correct answer word count (${ansWords} words) is > 35% greater than average distractor (${avgDistWords.toFixed(1)} words). Rebalance distractors to eliminate wordy answer bias.`);
        }
      }

      // Explanation
      if (!q.explanation || typeof q.explanation !== 'string' || q.explanation.trim().length < 10) {
        errors.push(`${qLabel} Missing explanation`);
      }

      // Provenance & Origin
      const validOrigins = ['EXACT_PYQ', 'ADAPTED_FROM_SOURCE', 'ORIGINAL_NCERT_BASED'];
      if (!validOrigins.includes(q.question_origin)) {
        errors.push(`${qLabel} Invalid question_origin: ${q.question_origin}`);
      }

      if (!q.source_type || !q.source_title || !q.source_reference) {
        errors.push(`${qLabel} Missing source metadata`);
      }

      // Strict EXACT_PYQ Verification
      if (q.question_origin === 'EXACT_PYQ') {
        if (q.source_verified !== true) {
          errors.push(`${qLabel} EXACT_PYQ requires source_verified = true`);
        }
        if (!q.source_year) {
          errors.push(`${qLabel} EXACT_PYQ requires source_year`);
        }
      }

      // STRICT USER RULE: NO NUMERICAL IN CLASS 12 ANYWHERE OK
      if (q.class === 12 || pKey === 'p2') {
        const textToCheck = `${q.question} ${(q.options || []).join(' ')}`.toLowerCase();
        const numericalPatterns = [
          /\bcalculate\b/i,
          /\bcompute\b/i,
          /\bnumerical value\b/i,
          /\bhow many joules\b/i,
          /\bsolve for\b/i,
          /\bfind the value\b/i,
          /\b\d+\s*[\+\-\*\/]\s*\d+\s*=/
        ];
        for (const pat of numericalPatterns) {
          if (pat.test(textToCheck)) {
            errors.push(`${qLabel} STRICT POLICY VIOLATION: Numerical questions forbidden in Class 12 (${pat})`);
          }
        }
      }

      // Content Taxonomy & Leakage
      const textBlob = `${q.question} ${(q.options || []).join(' ')} ${q.explanation}`.toLowerCase();
      const hasConcept = config.allowed_keywords.some(kw => textBlob.includes(kw));
      if (!hasConcept) {
        errors.push(`${qLabel} CONTENT AUDIT FAILED: Missing chapter concepts`);
      }

      const leakedWord = config.forbidden_leakage.find(kw => textBlob.includes(kw));
      if (leakedWord) {
        errors.push(`${qLabel} CROSS-CHAPTER LEAKAGE: Contains forbidden term "${leakedWord}"`);
      }

      // Calculate and attach question_hash
      const qHash = calculateQuestionHash(q);
      q.question_hash = qHash;
      questionHashes[pKey].push({ id: q.id, hash: qHash });
    });
  });

  return {
    valid: errors.length === 0,
    errors,
    questionHashes
  };
}

/**
 * Calculates Authoritative Battle Configuration Hash
 */
function calculateBattleConfigHash(data, punishmentsList, rules) {
  const p1Hashes = (data.players.p1.active_questions || []).map(q => q.question_hash || calculateQuestionHash(q));
  const p2Hashes = (data.players.p2.active_questions || []).map(q => q.question_hash || calculateQuestionHash(q));

  const payload = {
    battle_id: data.battle_id,
    unlock_time: data.unlock_time,
    p1_question_hashes: p1Hashes,
    p2_question_hashes: p2Hashes,
    rules: rules || { duration_minutes: 30, questions_per_player: 40 },
    punishments: punishmentsList
  };

  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

module.exports = {
  validateQuestionBank,
  calculateQuestionHash,
  calculateBattleConfigHash,
  expectedConfigs
};
