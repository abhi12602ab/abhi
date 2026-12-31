# -*- coding: utf-8 -*-
import json, os, random, shutil, hashlib, re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _bank_20261231_p1 as p1b
import _bank_20261231_p2 as p2b

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PRIV_PATH = os.path.join(ROOT, "private", "active_battle.json")
DATA_PATH = os.path.join(ROOT, "data", "active_battle.json")
BACKUP_PATH = os.path.join(ROOT, "private", "active_battle.pre_20261231_backup.json")

rng = random.SystemRandom()

def assign_balanced_positions(qlist, seed_tag):
    """Ensure exact uniform A/B/C/D answer distribution across qlist."""
    n = len(qlist)
    targets = [i % 4 for i in range(n)]
    rng.shuffle(targets)
    out = []
    for q, target_idx in zip(qlist, targets):
        q = dict(q)
        opts = list(q["options"])
        correct_text = opts[q["correct"]]
        wrong_opts = [o for i, o in enumerate(opts) if i != q["correct"]]
        rng.shuffle(wrong_opts)
        new_opts = wrong_opts[:target_idx] + [correct_text] + wrong_opts[target_idx:]
        q["options"] = new_opts
        q["correct"] = target_idx
        q["answer"] = target_idx
        out.append(q)
    rng.shuffle(out)
    return out

def verify_bank(label, qlist, is_class_12=False):
    ids = set()
    texts = set()
    dist = {0: 0, 1: 0, 2: 0, 3: 0}
    num_pats = [
        r"\bcalculate\b", r"\bcompute\b", r"\bnumerical value\b",
        r"\bhow many joules\b", r"\bsolve for\b", r"\bfind the value\b"
    ]
    for q in qlist:
        assert q["id"] not in ids, f"{label}: duplicate id {q['id']}"
        ids.add(q["id"])
        txt = q["question"].strip().lower()
        assert txt and txt not in texts, f"{label}: duplicate/empty question {q['id']}"
        texts.add(txt)
        assert len(q["options"]) == 4, f"{label}: {q['id']} bad opts len"
        assert len(set(o.strip().lower() for o in q["options"])) == 4, f"{label}: {q['id']} dup opts"
        assert q["answer"] == q["correct"] and q["answer"] in (0, 1, 2, 3), f"{label}: {q['id']} bad ans"
        sp = q.get("syllabus_proof")
        assert sp and sp.get("in_latest_syllabus") is True and sp.get("page") and sp.get("ncert_line"), f"{label}: {q['id']} missing syllabus_proof"
        if is_class_12:
            blob = (q["question"] + " " + " ".join(q["options"])).lower()
            for pat in num_pats:
                assert not re.search(pat, blob), f"{label}: {q['id']} forbidden Class 12 numerical pattern {pat}"
        dist[q["answer"]] += 1
    print(f"OK {label}: count={len(qlist)} | ans_dist={dist}")

p1_active = assign_balanced_positions(p1b.CONTROL_ACTIVE_30 + p1b.REPRO_ACTIVE_30, "p1_act")
p1_backup = assign_balanced_positions(p1b.BACKUP_20, "p1_bk")
p2_active = assign_balanced_positions(p2b.FLOWERING_ACTIVE_30 + p2b.HUMAN_ACTIVE_30, "p2_act")
p2_backup = assign_balanced_positions(p2b.BACKUP_20, "p2_bk")

verify_bank("P1 active", p1_active, False)
verify_bank("P1 backup", p1_backup, False)
verify_bank("P2 active", p2_active, True)
verify_bank("P2 backup", p2_backup, True)

battle = {
    "battle_id": "DUEL-20261231-60Q",
    "date": "2026-12-31",
    "battle_date": "2026-12-31",
    "title": "Abhishek (Class 10 Bio: Control & Coordination + Reproduction) vs Anjali (Class 12 Bio: Flowering Plants + Human Reproduction) — 60Q PYQ Duel",
    "scheduled_start_ist": "21:30",
    "late_join_mode": "OPTION_B_FULL_60",
    "duration_minutes": 60,
    "exam_duration_minutes": 60,
    "questions_per_player": 60,
    "backup_per_player": 20,
    "unlock_mode": "SCHEDULED_FLEX_60",
    "syllabus_guard_enabled": True,
    "syllabus_edition": "NCERT Rationalised 2024–25 / Latest CBSE",
    "players": {
        "p1": {
            "id": "p1",
            "name": "Abhishek",
            "class": 10,
            "grade": "Class 10",
            "subject": "Biology (CBSE PYQs Only)",
            "chapter": "Control and Coordination + How do Organisms Reproduce?",
            "chapters": ["Control and Coordination", "How do Organisms Reproduce?"],
            "total_questions": 60,
            "active_questions": p1_active,
            "backup_questions": p1_backup,
        },
        "p2": {
            "id": "p2",
            "name": "Anjali",
            "class": 12,
            "grade": "Class 12",
            "subject": "Biology (CBSE PYQs Only)",
            "chapter": "Sexual Reproduction in Flowering Plants + Human Reproduction",
            "chapters": ["Sexual Reproduction in Flowering Plants", "Human Reproduction"],
            "total_questions": 60,
            "active_questions": p2_active,
            "backup_questions": p2_backup,
        },
    },
}

if os.path.exists(PRIV_PATH):
    shutil.copy2(PRIV_PATH, BACKUP_PATH)
    print("Backed up previous active_battle.json ->", BACKUP_PATH)

payload = json.dumps(battle, indent=2, ensure_ascii=False)
for path in (PRIV_PATH, DATA_PATH):
    with open(path, "w", encoding="utf-8") as f:
        f.write(payload)
h = hashlib.sha256(payload.encode("utf-8")).hexdigest()
print(f"Wrote DUEL-20261231-60Q to private/ & data/ active_battle.json | SHA256={h}")
