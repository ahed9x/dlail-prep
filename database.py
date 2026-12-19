"""
Database layer for SAT Practice Application
===========================================
SQLite database management for questions, user attempts, daily progress,
mistake bank with SM-2 spaced repetition, passage annotations, and user settings.
"""

import json
import sqlite3
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

DB_PATH = Path(__file__).parent / "practice.db"

def _append_attempt_json_log(entry: Dict[str, Any]) -> None:
    """Immediately logs solved question attempt to persistent JSONLines file."""
    try:
        data_dir = Path(__file__).parent / "user_data"
        data_dir.mkdir(parents=True, exist_ok=True)
        log_path = data_dir / "attempts_log.jsonl"
        with open(log_path, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except Exception as e:
        print(f"Warning: Failed to append attempt JSON log: {e}")


def _update_attempt_json_log(attempt_id: int, is_correct: bool) -> None:
    """Updates the is_correct field of an attempt in the persistent JSONLines log."""
    try:
        data_dir = Path(__file__).parent / "user_data"
        log_path = data_dir / "attempts_log.jsonl"
        if not log_path.exists():
            return
        with open(log_path, "r", encoding="utf-8") as f:
            lines = [json.loads(line) for line in f if line.strip()]
        updated = False
        for entry in lines:
            if entry.get("attempt_id") == attempt_id or entry.get("id") == attempt_id:
                entry["is_correct"] = is_correct
                updated = True
                break
        if updated:
            tmp_path = log_path.with_suffix(".jsonl.tmp")
            with open(tmp_path, "w", encoding="utf-8") as f:
                for entry in lines:
                    f.write(json.dumps(entry, ensure_ascii=False) + "\n")
            tmp_path.replace(log_path)
    except Exception as e:
        print(f"Warning: Failed to update attempt JSON log: {e}")



def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    return conn


def init_db():
    """Initialize database tables and default settings."""
    with get_connection() as conn:
        cursor = conn.cursor()

        # Questions table
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS questions (
                id TEXT PRIMARY KEY,
                question_id TEXT,
                external_id TEXT,
                ibn TEXT,
                section TEXT NOT NULL,
                domain TEXT NOT NULL,
                skill TEXT NOT NULL,
                skill_code TEXT,
                difficulty TEXT NOT NULL,
                question_type TEXT,
                prompt_html TEXT,
                stem_html TEXT,
                rendered_markdown TEXT,
                answer_options_json TEXT,
                correct_answers_json TEXT,
                rationale_html TEXT,
                rationale_markdown TEXT,
                assets_json TEXT,
                created_at TEXT
            )
            """
        )

        # Attempts table (extended with question metadata, confidence, and error_tag)
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS attempts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                question_id TEXT NOT NULL,
                selected_answer TEXT,
                is_correct BOOLEAN NOT NULL,
                time_spent_seconds REAL NOT NULL,
                timed_out BOOLEAN NOT NULL,
                confidence TEXT DEFAULT 'sure',
                error_tag TEXT,
                created_at TEXT NOT NULL,
                section TEXT,
                domain TEXT,
                skill TEXT,
                difficulty TEXT,
                correct_answers TEXT,
                FOREIGN KEY (question_id) REFERENCES questions(id)
            )
            """
        )

        # Dynamic schema upgrade for attempts table if upgrading existing db
        cursor.execute("PRAGMA table_info(attempts)")
        existing_cols = {row["name"] for row in cursor.fetchall()}
        for col_name, col_type in [
            ("section", "TEXT"),
            ("domain", "TEXT"),
            ("skill", "TEXT"),
            ("difficulty", "TEXT"),
            ("correct_answers", "TEXT"),
            ("remediation_status", "TEXT"),
            ("first_action_seconds", "REAL"),
            ("first_typed_seconds", "REAL"),
            ("choice_switches", "INTEGER DEFAULT 0"),
            ("pacing_flag", "TEXT"),
            ("timing_telemetry_json", "TEXT"),
        ]:
            if col_name not in existing_cols:
                try:
                    cursor.execute(f"ALTER TABLE attempts ADD COLUMN {col_name} {col_type}")
                except Exception:
                    pass

        # Practice runs history (permanent record of all past sessions)
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS practice_runs_history (
                id TEXT PRIMARY KEY,
                created_at TEXT NOT NULL,
                total_attempts INTEGER DEFAULT 0,
                total_correct INTEGER DEFAULT 0,
                accuracy REAL DEFAULT 0.0,
                avg_speed REAL DEFAULT 0.0,
                total_mistakes INTEGER DEFAULT 0,
                backup_path TEXT
            )
            """
        )

        # Daily progress log table
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS daily_logs (
                date TEXT PRIMARY KEY,
                questions_solved INTEGER DEFAULT 0,
                questions_correct INTEGER DEFAULT 0,
                time_spent_seconds REAL DEFAULT 0
            )
            """
        )

        # Mistake bank table (extended with SM-2 spaced repetition fields)
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS mistake_bank (
                question_id TEXT PRIMARY KEY,
                incorrect_count INTEGER DEFAULT 1,
                mastered BOOLEAN DEFAULT 0,
                repetition_level INTEGER DEFAULT 0,
                interval_days INTEGER DEFAULT 1,
                next_review_date TEXT,
                error_tag TEXT,
                last_attempt_at TEXT NOT NULL,
                FOREIGN KEY (question_id) REFERENCES questions(id)
            )
            """
        )

        # Dynamic schema upgrade for mistake_bank table (AI Diagnoses & Severity)
        cursor.execute("PRAGMA table_info(mistake_bank)")
        mb_cols = {row["name"] for row in cursor.fetchall()}
        for col_name, col_type in [
            ("ai_diagnosis_summary", "TEXT"),
            ("ai_severity", "TEXT"),
            ("ai_error_type", "TEXT"),
            ("ai_concept_details", "TEXT"),
            ("ai_actionable_fix", "TEXT"),
            ("ai_diagnosed_at", "TEXT"),
            ("time_spent_seconds", "REAL"),
            ("first_action_seconds", "REAL"),
            ("first_typed_seconds", "REAL"),
            ("choice_switches", "INTEGER DEFAULT 0"),
            ("pacing_flag", "TEXT"),
            ("timing_telemetry_json", "TEXT"),
            ("pacing_summary", "TEXT"),
            ("pacing_critique", "TEXT"),
            ("user_choice", "TEXT"),
            ("desmos_state_json", "TEXT"),
            ("desmos_expressions_json", "TEXT"),
            ("conversation_history_json", "TEXT"),
        ]:
            if col_name not in mb_cols:
                try:
                    cursor.execute(f"ALTER TABLE mistake_bank ADD COLUMN {col_name} {col_type}")
                except Exception:
                    pass

        # Mistake Diagnoses chronological log table (Comprehensive AI Diagnostics)
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS mistake_diagnoses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                question_id TEXT NOT NULL,
                error_category TEXT NOT NULL,
                severity TEXT NOT NULL,
                is_conceptual BOOLEAN NOT NULL,
                concept_name TEXT,
                summary TEXT NOT NULL,
                actionable_fix TEXT,
                student_choice TEXT,
                time_spent_seconds REAL,
                first_action_seconds REAL,
                pacing_flag TEXT,
                timing_telemetry_json TEXT,
                pacing_critique TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (question_id) REFERENCES questions(id)
            )
            """
        )

        cursor.execute("PRAGMA table_info(mistake_diagnoses)")
        md_cols = {row["name"] for row in cursor.fetchall()}
        for col_name, col_type in [
            ("first_action_seconds", "REAL"),
            ("pacing_flag", "TEXT"),
            ("timing_telemetry_json", "TEXT"),
            ("pacing_critique", "TEXT"),
            ("desmos_state_json", "TEXT"),
            ("desmos_expressions_json", "TEXT"),
            ("conversation_history_json", "TEXT"),
        ]:
            if col_name not in md_cols:
                try:
                    cursor.execute(f"ALTER TABLE mistake_diagnoses ADD COLUMN {col_name} {col_type}")
                except Exception:
                    pass

        # Bookmarks & Question Flags table
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS bookmarks (
                question_id TEXT PRIMARY KEY,
                notes TEXT,
                flagged BOOLEAN DEFAULT 1,
                created_at TEXT NOT NULL,
                FOREIGN KEY (question_id) REFERENCES questions(id)
            )
            """
        )

        # Annotations & Highlights table (per question)
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS annotations (
                question_id TEXT PRIMARY KEY,
                highlights_json TEXT DEFAULT '[]',
                notes_text TEXT DEFAULT '',
                updated_at TEXT NOT NULL,
                FOREIGN KEY (question_id) REFERENCES questions(id)
            )
            """
        )

        # Vocab words table
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS vocab_words (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                word TEXT UNIQUE NOT NULL,
                part_of_speech TEXT,
                definition TEXT,
                sat_sentence TEXT,
                synonyms TEXT,
                mnemonic TEXT,
                status TEXT DEFAULT 'unseen',
                last_reviewed_at TEXT
            )
            """
        )

        # Question Rush scores table (CREATE first so fresh DBs get full schema)
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS rush_scores (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                score INTEGER NOT NULL,
                correct_count INTEGER NOT NULL,
                total_attempted INTEGER NOT NULL,
                time_seconds INTEGER NOT NULL,
                mode TEXT NOT NULL,
                player_name TEXT DEFAULT 'Student',
                max_combo INTEGER DEFAULT 1,
                created_at TEXT NOT NULL
            )
            """
        )
        for _col, _typ in [("player_name", "TEXT DEFAULT 'Student'"), ("max_combo", "INTEGER DEFAULT 1")]:
            try:
                cursor.execute(f"ALTER TABLE rush_scores ADD COLUMN {_col} {_typ}")
            except Exception:
                pass

        # User settings table
        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS user_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )

        # Default settings (Default 2 minutes / 120 seconds per question)
        defaults = {
            "timer_mode": "custom",  # 'pace', 'custom', 'untimed', 'module'
            "custom_timer_seconds": "120",
            "lock_on_timeout": "true",
            "daily_goal": "20",
            "daily_math_goal": "10",
            "daily_rw_goal": "10",
            "sound_enabled": "true",
            "split_view_enabled": "true",
        }
        for k, v in defaults.items():
            cursor.execute(
                "INSERT OR IGNORE INTO user_settings (key, value) VALUES (?, ?)",
                (k, v),
            )

        # Upgrade existing user_settings from legacy 75s default to 120s (2 min) custom
        cursor.execute(
            "UPDATE user_settings SET value = '120' WHERE key = 'custom_timer_seconds' AND value = '75'"
        )
        cursor.execute(
            "UPDATE user_settings SET value = 'custom' WHERE key = 'timer_mode' AND value = 'pace'"
        )


        # Ensure schema migrations for previously created databases
        def add_column_if_missing(table: str, col: str, col_type: str):
            cursor.execute(f"PRAGMA table_info({table})")
            cols = [row[1] for row in cursor.fetchall()]
            if col not in cols:
                cursor.execute(f"ALTER TABLE {table} ADD COLUMN {col} {col_type}")

        add_column_if_missing("attempts", "confidence", "TEXT DEFAULT 'sure'")
        add_column_if_missing("attempts", "error_tag", "TEXT")
        add_column_if_missing("mistake_bank", "repetition_level", "INTEGER DEFAULT 0")
        add_column_if_missing("mistake_bank", "interval_days", "INTEGER DEFAULT 1")
        add_column_if_missing("mistake_bank", "next_review_date", "TEXT")
        add_column_if_missing("mistake_bank", "error_tag", "TEXT")
        add_column_if_missing("bookmarks", "flagged", "BOOLEAN DEFAULT 1")

        # Seed initial vocab words if empty
        cursor.execute("SELECT COUNT(*) FROM vocab_words")
        if cursor.fetchone()[0] == 0:
            try:
                from vocab_data import SAT_VOCAB_LIST
                for item in SAT_VOCAB_LIST:
                    cursor.execute(
                        """
                        INSERT OR IGNORE INTO vocab_words (word, part_of_speech, definition, sat_sentence, synonyms, mnemonic)
                        VALUES (?, ?, ?, ?, ?, ?)
                        """,
                        (item["word"], item["part_of_speech"], item["definition"], item["sat_sentence"], item["synonyms"], item["mnemonic"]),
                    )
            except Exception:
                pass

        # Hot-path indexes (attempts lookups, mistake reviews, date filters)
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_attempts_qid ON attempts(question_id)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_attempts_created ON attempts(created_at)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_attempts_qid_id ON attempts(question_id, id)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_mistake_mastered_next ON mistake_bank(mastered, next_review_date)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_questions_section ON questions(section, domain, skill)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_diagnoses_created ON mistake_diagnoses(created_at)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_daily_date ON daily_logs(date)")

        conn.commit()


def _format_question_dict(row: dict) -> dict:
    """Format database row into question dictionary with parsed JSON fields."""
    q = dict(row)
    if "answer_options_json" in q and q["answer_options_json"]:
        try:
            q["answer_options"] = json.loads(q["answer_options_json"])
        except Exception:
            q["answer_options"] = []
    if "correct_answers_json" in q and q["correct_answers_json"]:
        try:
            q["correct_answers"] = json.loads(q["correct_answers_json"])
        except Exception:
            q["correct_answers"] = []
    if "assets_json" in q and q["assets_json"]:
        try:
            q["assets"] = json.loads(q["assets_json"])
        except Exception:
            q["assets"] = []
    return q


def save_question(q_data: Dict[str, Any]):
    """Insert or update a question in the database."""
    for _k in ("id", "section", "domain", "skill"):
        if not q_data.get(_k):
            raise ValueError(f"save_question: missing required field {_k!r}")
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT INTO questions (
                id, question_id, external_id, ibn, section, domain, skill,
                skill_code, difficulty, question_type, prompt_html, stem_html,
                rendered_markdown, answer_options_json, correct_answers_json,
                rationale_html, rationale_markdown, assets_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                section=excluded.section,
                domain=excluded.domain,
                skill=excluded.skill,
                skill_code=excluded.skill_code,
                difficulty=excluded.difficulty,
                question_type=excluded.question_type,
                prompt_html=excluded.prompt_html,
                stem_html=excluded.stem_html,
                rendered_markdown=excluded.rendered_markdown,
                answer_options_json=excluded.answer_options_json,
                correct_answers_json=excluded.correct_answers_json,
                rationale_html=excluded.rationale_html,
                rationale_markdown=excluded.rationale_markdown,
                assets_json=excluded.assets_json
            """,
            (
                q_data["id"],
                q_data.get("question_id", ""),
                q_data.get("external_id"),
                q_data.get("ibn"),
                q_data["section"],
                q_data["domain"],
                q_data["skill"],
                q_data.get("skill_code", ""),
                q_data.get("difficulty", "Hard"),
                q_data.get("question_type", "mcq"),
                q_data.get("prompt_html", ""),
                q_data.get("stem_html", ""),
                q_data.get("rendered_markdown", ""),
                json.dumps(q_data.get("answer_options", [])),
                json.dumps(q_data.get("correct_answers", [])),
                q_data.get("rationale_html", ""),
                q_data.get("rationale_markdown", ""),
                json.dumps(q_data.get("assets", [])),
                datetime.now(timezone.utc).isoformat(),
            ),
        )
        conn.commit()


def record_attempt(
    question_id: str,
    selected_answer: Optional[str],
    is_correct: bool,
    time_spent_seconds: float,
    timed_out: bool,
    confidence: str = "sure",
    error_tag: Optional[str] = None,
    timing_telemetry: Optional[Dict[str, Any]] = None,
    desmos_expressions: Optional[List[str]] = None,
    desmos_state: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Record an answer attempt, update daily log, streak, and SM-2 mistake bank with timing and Desmos telemetry."""
    now_iso = datetime.now(timezone.utc).isoformat()
    today_str = date.today().isoformat()

    # Extract detailed timing telemetry
    first_action_sec = None
    first_typed_sec = None
    choice_sw = 0
    pacing_flg = "optimal"
    timing_json_str = None
    pacing_summ = ""

    if timing_telemetry and isinstance(timing_telemetry, dict):
        first_action_sec = timing_telemetry.get("first_action_seconds")
        first_typed_sec = timing_telemetry.get("first_typed_seconds")
        try:
            choice_sw = int(timing_telemetry.get("choice_switches") or 0)
        except (TypeError, ValueError):
            choice_sw = 0
        pacing_flg = timing_telemetry.get("pacing_flag") or ("rushed" if time_spent_seconds < 20 else ("overtime" if time_spent_seconds > 95 else "optimal"))
        pacing_summ = timing_telemetry.get("summary_text") or ""
        try:
            timing_json_str = json.dumps(timing_telemetry)
        except Exception:
            timing_json_str = None
    else:
        pacing_flg = "rushed" if time_spent_seconds < 20 else ("overtime" if time_spent_seconds > 95 else "optimal")

    # Serialize Desmos state & expressions if provided
    desmos_expr_str = json.dumps(desmos_expressions) if desmos_expressions else None
    desmos_state_str = json.dumps(desmos_state) if desmos_state else None

    # SM-2 intervals schedule: 1 day -> 3 days -> 7 days -> 14 days -> 30 days
    sm2_intervals = [1, 3, 7, 14, 30]
    review_progression = {"is_review": False, "repetition_level": 0, "next_review_date": None, "mastered": False}

    with get_connection() as conn:
        cursor = conn.cursor()

        # Query question details for complete metadata logging
        cursor.execute(
            """
            SELECT section, domain, skill, difficulty, question_type, correct_answers_json, prompt_html, stem_html
            FROM questions WHERE id = ? OR question_id = ?
            """,
            (question_id, question_id),
        )
        q_row = cursor.fetchone()
        sec = q_row["section"] if q_row else "Unknown"
        dom = q_row["domain"] if q_row else "Unknown"
        skl = q_row["skill"] if q_row else "Unknown"
        diff = q_row["difficulty"] if q_row else "Hard"
        q_type = q_row["question_type"] if q_row else "multiple_choice"
        ca_json_str = q_row["correct_answers_json"] if q_row else "[]"
        try:
            ca_list = json.loads(ca_json_str) if isinstance(ca_json_str, str) else ca_json_str
        except Exception:
            ca_list = []

        # 1. Insert attempt with complete metadata and timing telemetry
        cursor.execute(
            """
            INSERT INTO attempts (
                question_id, selected_answer, is_correct, time_spent_seconds,
                timed_out, confidence, error_tag, created_at,
                section, domain, skill, difficulty, correct_answers,
                first_action_seconds, first_typed_seconds, choice_switches,
                pacing_flag, timing_telemetry_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                question_id,
                selected_answer or "",
                1 if is_correct else 0,
                time_spent_seconds,
                1 if timed_out else 0,
                confidence,
                error_tag,
                now_iso,
                sec,
                dom,
                skl,
                diff,
                json.dumps(ca_list),
                first_action_sec,
                first_typed_sec,
                choice_sw,
                pacing_flg,
                timing_json_str,
            ),
        )
        attempt_id = cursor.lastrowid

        # Append immediately to persistent JSON log file
        log_entry = {
            "attempt_id": attempt_id,
            "question_id": question_id,
            "section": sec,
            "domain": dom,
            "skill": skl,
            "difficulty": diff,
            "question_type": q_type,
            "selected_answer": selected_answer or "",
            "correct_answers": ca_list,
            "is_correct": bool(is_correct),
            "time_spent_seconds": round(float(time_spent_seconds), 2),
            "first_action_seconds": first_action_sec,
            "first_typed_seconds": first_typed_sec,
            "choice_switches": choice_sw,
            "pacing_flag": pacing_flg,
            "timing_telemetry": timing_telemetry,
            "desmos_expressions": desmos_expressions,
            "timed_out": bool(timed_out),
            "confidence": confidence or "sure",
            "error_tag": error_tag,
            "created_at": now_iso,
        }
        _append_attempt_json_log(log_entry)

        # 2. Update daily log
        cursor.execute(
            """
            INSERT INTO daily_logs (date, questions_solved, questions_correct, time_spent_seconds)
            VALUES (?, 1, ?, ?)
            ON CONFLICT(date) DO UPDATE SET
                questions_solved = questions_solved + 1,
                questions_correct = questions_correct + ?,
                time_spent_seconds = time_spent_seconds + ?
            """,
            (
                today_str,
                1 if is_correct else 0,
                time_spent_seconds,
                1 if is_correct else 0,
                time_spent_seconds,
            ),
        )

        # 3. SM-2 Spaced Repetition logic + Mistake Bank timing & Desmos logging
        if not is_correct or timed_out:
            next_date = (date.today() + timedelta(days=1)).isoformat()
            cursor.execute(
                """
                INSERT INTO mistake_bank (
                    question_id, incorrect_count, mastered, repetition_level,
                    interval_days, next_review_date, error_tag, last_attempt_at,
                    time_spent_seconds, first_action_seconds, first_typed_seconds,
                    choice_switches, pacing_flag, timing_telemetry_json, pacing_summary,
                    user_choice, desmos_state_json, desmos_expressions_json
                ) VALUES (?, 1, 0, 0, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(question_id) DO UPDATE SET
                    incorrect_count = incorrect_count + 1,
                    mastered = 0,
                    repetition_level = 0,
                    interval_days = 1,
                    next_review_date = excluded.next_review_date,
                    error_tag = COALESCE(excluded.error_tag, mistake_bank.error_tag),
                    last_attempt_at = excluded.last_attempt_at,
                    time_spent_seconds = excluded.time_spent_seconds,
                    first_action_seconds = COALESCE(excluded.first_action_seconds, mistake_bank.first_action_seconds),
                    first_typed_seconds = COALESCE(excluded.first_typed_seconds, mistake_bank.first_typed_seconds),
                    choice_switches = COALESCE(excluded.choice_switches, mistake_bank.choice_switches),
                    pacing_flag = COALESCE(excluded.pacing_flag, mistake_bank.pacing_flag),
                    timing_telemetry_json = COALESCE(excluded.timing_telemetry_json, mistake_bank.timing_telemetry_json),
                    pacing_summary = COALESCE(excluded.pacing_summary, mistake_bank.pacing_summary),
                    user_choice = COALESCE(excluded.user_choice, mistake_bank.user_choice),
                    desmos_state_json = COALESCE(excluded.desmos_state_json, mistake_bank.desmos_state_json),
                    desmos_expressions_json = COALESCE(excluded.desmos_expressions_json, mistake_bank.desmos_expressions_json)
                """,
                (
                    question_id,
                    next_date,
                    error_tag,
                    now_iso,
                    time_spent_seconds,
                    first_action_sec,
                    first_typed_sec,
                    choice_sw,
                    pacing_flg,
                    timing_json_str,
                    pacing_summ,
                    selected_answer,
                    desmos_state_str,
                    desmos_expr_str,
                ),
            )
            review_progression = {"is_review": True, "repetition_level": 0, "next_review_date": next_date, "mastered": False}
        else:
            # Check if this was a review in mistake bank
            cursor.execute("SELECT repetition_level, interval_days FROM mistake_bank WHERE question_id = ?", (question_id,))
            row = cursor.fetchone()
            if row:
                cur_lvl = row["repetition_level"] + 1
                if cur_lvl >= len(sm2_intervals):
                    # Fully mastered!
                    cursor.execute(
                        """
                        UPDATE mistake_bank
                        SET mastered = 1, repetition_level = ?, last_attempt_at = ?,
                            user_choice = COALESCE(?, user_choice),
                            desmos_state_json = COALESCE(?, desmos_state_json),
                            desmos_expressions_json = COALESCE(?, desmos_expressions_json)
                        WHERE question_id = ?
                        """,
                        (cur_lvl, now_iso, selected_answer, desmos_state_str, desmos_expr_str, question_id),
                    )
                    review_progression = {"is_review": True, "repetition_level": cur_lvl, "next_review_date": None, "mastered": True}
                else:
                    days = sm2_intervals[cur_lvl]
                    next_date = (date.today() + timedelta(days=days)).isoformat()
                    cursor.execute(
                        """
                        UPDATE mistake_bank
                        SET repetition_level = ?, interval_days = ?, next_review_date = ?, last_attempt_at = ?,
                            user_choice = COALESCE(?, user_choice),
                            desmos_state_json = COALESCE(?, desmos_state_json),
                            desmos_expressions_json = COALESCE(?, desmos_expressions_json)
                        WHERE question_id = ?
                        """,
                        (cur_lvl, days, next_date, now_iso, selected_answer, desmos_state_str, desmos_expr_str, question_id),
                    )
                    review_progression = {"is_review": True, "repetition_level": cur_lvl, "next_review_date": next_date, "mastered": False}

        conn.commit()

    return {
        "is_correct": is_correct,
        "time_spent_seconds": time_spent_seconds,
        "timed_out": timed_out,
        "confidence": confidence,
        "review_progression": review_progression,
    }


def tag_mistake_error(question_id: str, error_tag: str):
    """Set root-cause error tag for a question in mistake bank and last attempt."""
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            "UPDATE mistake_bank SET error_tag = ? WHERE question_id = ?",
            (error_tag, question_id),
        )
        cursor.execute(
            """
            UPDATE attempts SET error_tag = ?
            WHERE id = (SELECT id FROM attempts WHERE question_id = ? ORDER BY created_at DESC LIMIT 1)
            """,
            (error_tag, question_id),
        )
        conn.commit()


def save_question_annotation(question_id: str, highlights: List[Any], notes_text: str):
    """Save passage highlights and notes."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            INSERT INTO annotations (question_id, highlights_json, notes_text, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(question_id) DO UPDATE SET
                highlights_json = excluded.highlights_json,
                notes_text = excluded.notes_text,
                updated_at = excluded.updated_at
            """,
            (question_id, json.dumps(highlights), notes_text, now_iso),
        )
        conn.commit()


def get_question_annotation(question_id: str) -> Dict[str, Any]:
    """Retrieve passage highlights and notes for question."""
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT highlights_json, notes_text FROM annotations WHERE question_id = ?", (question_id,))
        row = cursor.fetchone()
        if not row:
            return {"highlights": [], "notes_text": ""}
        return {
            "highlights": json.loads(row["highlights_json"] or "[]"),
            "notes_text": row["notes_text"] or "",
        }


def toggle_bookmark(question_id: str, notes: str = "") -> bool:
    """Toggle flagged/bookmark status for question."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM bookmarks WHERE question_id = ?", (question_id,))
        row = cursor.fetchone()
        if row:
            cursor.execute("DELETE FROM bookmarks WHERE question_id = ?", (question_id,))
            conn.commit()
            return False
        else:
            try:
                cursor.execute("INSERT INTO bookmarks (question_id, notes, flagged, created_at) VALUES (?, ?, 1, ?)", (question_id, notes, now_iso))
            except Exception:
                cursor.execute("INSERT INTO bookmarks (question_id, notes, created_at) VALUES (?, ?, ?)", (question_id, notes, now_iso))
            conn.commit()
            return True


def get_daily_trends(
    section: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """
    Day-by-day practice progression, solve speed, accuracy, and section breakdown.
    Groups attempts by calendar day (DATE(a.created_at, 'localtime')) in chronological ascending order.
    """
    with get_connection() as conn:
        cursor = conn.cursor()
        where_clauses = []
        params = []
        if section and section != "All":
            where_clauses.append("q.section = ?")
            params.append(section)
        if start_date:
            where_clauses.append("DATE(a.created_at, 'localtime') >= ?")
            params.append(start_date)
        if end_date:
            where_clauses.append("DATE(a.created_at, 'localtime') <= ?")
            params.append(end_date)

        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""

        query = f"""
            SELECT
                DATE(a.created_at, 'localtime') as day,
                COUNT(a.id) as total_attempts,
                SUM(CASE WHEN a.is_correct = 1 THEN 1 ELSE 0 END) as correct_attempts,
                AVG(a.time_spent_seconds) as avg_speed,
                SUM(CASE WHEN a.timed_out = 1 THEN 1 ELSE 0 END) as timeouts,
                SUM(CASE WHEN q.section = 'Math' THEN 1 ELSE 0 END) as math_attempts,
                SUM(CASE WHEN q.section = 'Math' AND a.is_correct = 1 THEN 1 ELSE 0 END) as math_correct,
                AVG(CASE WHEN q.section = 'Math' THEN a.time_spent_seconds ELSE NULL END) as math_avg_speed,
                SUM(CASE WHEN q.section = 'Reading and Writing' THEN 1 ELSE 0 END) as rw_attempts,
                SUM(CASE WHEN q.section = 'Reading and Writing' AND a.is_correct = 1 THEN 1 ELSE 0 END) as rw_correct,
                AVG(CASE WHEN q.section = 'Reading and Writing' THEN a.time_spent_seconds ELSE NULL END) as rw_avg_speed
            FROM attempts a
            LEFT JOIN questions q ON a.question_id = q.id
            {where_sql}
            GROUP BY DATE(a.created_at, 'localtime')
            ORDER BY DATE(a.created_at, 'localtime') ASC
        """
        cursor.execute(query, tuple(params))
        trends = []
        for r in cursor.fetchall():
            tot = r["total_attempts"] or 0
            corr = r["correct_attempts"] or 0
            acc = round((corr / tot) * 100, 1) if tot > 0 else 0
            spd = round(r["avg_speed"] or 0, 1)

            m_tot = r["math_attempts"] or 0
            m_corr = r["math_correct"] or 0
            m_acc = round((m_corr / m_tot) * 100, 1) if m_tot > 0 else None
            m_spd = round(r["math_avg_speed"], 1) if r["math_avg_speed"] is not None else None

            rw_tot = r["rw_attempts"] or 0
            rw_corr = r["rw_correct"] or 0
            rw_acc = round((rw_corr / rw_tot) * 100, 1) if rw_tot > 0 else None
            rw_spd = round(r["rw_avg_speed"], 1) if r["rw_avg_speed"] is not None else None

            day_str = r["day"]
            try:
                dt = datetime.strptime(day_str, "%Y-%m-%d")
                label = dt.strftime("%b %d")
            except Exception:
                label = day_str

            pacing_status = "optimal" if spd <= 65 else ("warning" if spd <= 80 else "slow")

            trends.append({
                "date": day_str,
                "label": label,
                "total_attempts": tot,
                "correct_attempts": corr,
                "incorrect_attempts": max(0, tot - corr),
                "accuracy": acc,
                "avg_speed": spd,
                "timeouts": r["timeouts"] or 0,
                "pacing_status": pacing_status,
                "math_attempts": m_tot,
                "math_correct": m_corr,
                "math_incorrect": max(0, m_tot - m_corr),
                "math_accuracy": m_acc,
                "math_avg_speed": m_spd,
                "rw_attempts": rw_tot,
                "rw_correct": rw_corr,
                "rw_incorrect": max(0, rw_tot - rw_corr),
                "rw_accuracy": rw_acc,
                "rw_avg_speed": rw_spd,
            })
        return trends


def get_analytics_data(
    section: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> Dict[str, Any]:
    """Calculate streaks, accuracy, predictive SAT scores, pacing heatmap, confidence calibration, and daily trends."""
    with get_connection() as conn:
        cursor = conn.cursor()

        # Build base filter conditions for attempts
        att_where = []
        att_params: List[Any] = []
        if section and section != "All":
            att_where.append("q.section = ?")
            att_params.append(section)
        if start_date:
            att_where.append("DATE(a.created_at, 'localtime') >= ?")
            att_params.append(start_date)
        if end_date:
            att_where.append("DATE(a.created_at, 'localtime') <= ?")
            att_params.append(end_date)

        att_where_sql = f"WHERE {' AND '.join(att_where)}" if att_where else ""

        # Overall summary
        cursor.execute(
            f"""
            SELECT
                COUNT(a.id) as total_attempts,
                SUM(CASE WHEN a.is_correct THEN 1 ELSE 0 END) as total_correct,
                AVG(a.time_spent_seconds) as avg_time,
                SUM(CASE WHEN a.timed_out THEN 1 ELSE 0 END) as total_timeouts
            FROM attempts a
            LEFT JOIN questions q ON a.question_id = q.id
            {att_where_sql}
            """,
            tuple(att_params),
        )
        row = cursor.fetchone()
        total_attempts = row["total_attempts"] or 0
        total_correct = row["total_correct"] or 0
        avg_time = round(row["avg_time"] or 0, 1)
        total_timeouts = row["total_timeouts"] or 0
        overall_accuracy = (
            round((total_correct / total_attempts) * 100, 1) if total_attempts > 0 else 0
        )

        # Section-specific stats for Predicted Score (filtered by date if provided)
        date_where = []
        date_params: List[Any] = []
        if start_date:
            date_where.append("DATE(a.created_at, 'localtime') >= ?")
            date_params.append(start_date)
        if end_date:
            date_where.append("DATE(a.created_at, 'localtime') <= ?")
            date_params.append(end_date)
        date_where_sql = f"WHERE {' AND '.join(date_where)}" if date_where else ""

        cursor.execute(
            f"""
            SELECT
                q.section,
                COUNT(a.id) as attempts,
                SUM(CASE WHEN a.is_correct THEN 1 ELSE 0 END) as correct
            FROM attempts a
            LEFT JOIN questions q ON a.question_id = q.id
            {date_where_sql}
            GROUP BY q.section
            """,
            tuple(date_params),
        )
        sec_stats = {r["section"]: (r["correct"] / r["attempts"]) if r["attempts"] > 0 else 0 for r in cursor.fetchall()}

        # Predictive SAT Score Algorithm:
        # Only compute if at least 5 attempts have been made in scope
        if total_attempts >= 5:
            math_acc = sec_stats.get("Math", 0)
            rw_acc = sec_stats.get("Reading and Writing", 0)
            pred_math = int(min(800, max(200, round((200 + math_acc * 600) / 10) * 10)))
            pred_rw = int(min(800, max(200, round((200 + rw_acc * 600) / 10) * 10)))
            pred_total = pred_math + pred_rw
            predicted_score_obj = {
                "math": pred_math,
                "reading_writing": pred_rw,
                "total": pred_total,
                "uncalculated": False,
            }
        else:
            predicted_score_obj = None

        # Streak calculation
        cursor.execute(
            """
            SELECT date, questions_solved FROM daily_logs
            WHERE questions_solved > 0
            ORDER BY date DESC
            """
        )
        dates = [r["date"] for r in cursor.fetchall()]
        current_streak = 0
        if dates:
            today_str = date.today().isoformat()
            curr = date.today()
            if today_str not in dates:
                curr = curr - timedelta(days=1)
            while curr.isoformat() in dates:
                current_streak += 1
                curr = curr - timedelta(days=1)

        # Today's stats
        today_str = date.today().isoformat()
        cursor.execute("SELECT * FROM daily_logs WHERE date = ?", (today_str,))
        today_row = cursor.fetchone()
        today_solved = today_row["questions_solved"] if today_row else 0
        today_correct = today_row["questions_correct"] if today_row else 0

        # Settings
        cursor.execute("SELECT value FROM user_settings WHERE key = 'daily_goal'")
        goal_row = cursor.fetchone()
        daily_goal = int(goal_row["value"]) if goal_row else 5

        # Domain breakdown & Pacing Heatmap
        cursor.execute(
            f"""
            SELECT
                q.section,
                q.domain,
                COUNT(a.id) as attempts,
                SUM(CASE WHEN a.is_correct THEN 1 ELSE 0 END) as correct,
                AVG(a.time_spent_seconds) as avg_seconds
            FROM attempts a
            LEFT JOIN questions q ON a.question_id = q.id
            {att_where_sql}
            GROUP BY q.section, q.domain
            ORDER BY q.section, q.domain
            """,
            tuple(att_params),
        )
        domains = []
        for r in cursor.fetchall():
            att = r["attempts"]
            corr = r["correct"]
            avg_sec = round(r["avg_seconds"] or 0, 1)
            pacing_status = "optimal" if avg_sec <= 65 else ("warning" if avg_sec <= 80 else "slow")
            domains.append(
                {
                    "section": r["section"],
                    "domain": r["domain"],
                    "attempts": att,
                    "correct": corr,
                    "accuracy": round((corr / att) * 100, 1) if att > 0 else 0,
                    "avg_seconds": avg_sec,
                    "pacing_status": pacing_status,
                }
            )

        # Confidence Calibration (Sure vs 50-50 vs Guess)
        calib_where = ["a.confidence IS NOT NULL AND a.confidence != ''"]
        calib_params: List[Any] = []
        if section and section != "All":
            calib_where.append("q.section = ?")
            calib_params.append(section)
        if start_date:
            calib_where.append("DATE(a.created_at, 'localtime') >= ?")
            calib_params.append(start_date)
        if end_date:
            calib_where.append("DATE(a.created_at, 'localtime') <= ?")
            calib_params.append(end_date)
        calib_sql = f"WHERE {' AND '.join(calib_where)}"

        cursor.execute(
            f"""
            SELECT
                a.confidence,
                COUNT(*) as total,
                SUM(CASE WHEN a.is_correct THEN 1 ELSE 0 END) as correct
            FROM attempts a
            LEFT JOIN questions q ON a.question_id = q.id
            {calib_sql}
            GROUP BY a.confidence
            """,
            tuple(calib_params),
        )
        confidence_breakdown = {}
        for r in cursor.fetchall():
            tot = r["total"]
            c_corr = r["correct"]
            confidence_breakdown[r["confidence"]] = {
                "total": tot,
                "correct": c_corr,
                "accuracy": round((c_corr / tot) * 100, 1) if tot > 0 else 0,
            }

        # Error Tag distribution
        err_where = ["a.error_tag IS NOT NULL AND a.error_tag != ''"]
        err_params: List[Any] = []
        if section and section != "All":
            err_where.append("q.section = ?")
            err_params.append(section)
        if start_date:
            err_where.append("DATE(a.created_at, 'localtime') >= ?")
            err_params.append(start_date)
        if end_date:
            err_where.append("DATE(a.created_at, 'localtime') <= ?")
            err_params.append(end_date)
        err_sql = f"WHERE {' AND '.join(err_where)}"

        cursor.execute(
            f"""
            SELECT a.error_tag, COUNT(*) as count
            FROM attempts a
            LEFT JOIN questions q ON a.question_id = q.id
            {err_sql}
            GROUP BY a.error_tag
            """,
            tuple(err_params),
        )
        error_tags = {r["error_tag"]: r["count"] for r in cursor.fetchall()}

        # Mistake bank counts
        cursor.execute("SELECT COUNT(*) as count FROM mistake_bank WHERE mastered = 0")
        active_mistakes = cursor.fetchone()["count"]

        if section and section != "All":
            cursor.execute("SELECT COUNT(*) as count FROM questions WHERE section = ?", (section,))
        else:
            cursor.execute("SELECT COUNT(*) as count FROM questions")
        total_questions = cursor.fetchone()["count"]

        # Day-by-day trends
        daily_trends = get_daily_trends(section=section, start_date=start_date, end_date=end_date)

        return {
            "total_attempts": total_attempts,
            "total_correct": total_correct,
            "overall_accuracy": overall_accuracy if total_attempts > 0 else None,
            "avg_time_seconds": avg_time,
            "total_timeouts": total_timeouts,
            "current_streak": current_streak,
            "today_solved": today_solved,
            "today_correct": today_correct,
            "daily_goal": daily_goal,
            "active_mistakes": active_mistakes,
            "total_questions": total_questions,
            "predicted_score": predicted_score_obj,
            "domains": domains,
            "confidence_calibration": confidence_breakdown,
            "error_distribution": error_tags,
            "daily_trends": daily_trends,
            "start_date": start_date,
            "end_date": end_date,
        }


def get_bank_summary(
    section: Optional[str] = None,
    domain: Optional[str] = None,
    skill: Optional[str] = None,
    status: Optional[str] = None,
    search: Optional[str] = None,
) -> Dict[str, Any]:
    """Fetch lightweight catalog of questions for the OnePrep-style interactive grid."""
    with get_connection() as conn:
        cursor = conn.cursor()

        where = []
        params = []

        if section and section != "All":
            where.append("q.section = ?")
            params.append(section)
        if domain and domain != "All":
            where.append("q.domain = ?")
            params.append(domain)
        if skill and skill != "All":
            where.append("q.skill = ?")
            params.append(skill)

        if status == "unattempted":
            where.append("(SELECT COUNT(*) FROM attempts a WHERE a.question_id = q.id) = 0")
        elif status == "correct":
            where.append("(SELECT a.is_correct FROM attempts a WHERE a.question_id = q.id ORDER BY a.id DESC LIMIT 1) = 1")
        elif status == "incorrect":
            where.append("(SELECT a.is_correct FROM attempts a WHERE a.question_id = q.id ORDER BY a.id DESC LIMIT 1) = 0")
        elif status == "flagged":
            where.append("(SELECT b.question_id IS NOT NULL FROM bookmarks b WHERE b.question_id = q.id) = 1")

        if search:
            where.append("(q.id LIKE ? OR q.question_id LIKE ? OR q.prompt_html LIKE ? OR q.stem_html LIKE ? OR q.skill LIKE ?)")
            s_param = f"%{search}%"
            params.extend([s_param, s_param, s_param, s_param, s_param])

        where_clause = f"WHERE {' AND '.join(where)}" if where else ""

        query = f"""
            SELECT 
                q.id,
                q.question_id,
                q.section,
                q.domain,
                q.skill,
                q.skill_code,
                q.difficulty,
                q.question_type,
                (SELECT COUNT(*) FROM attempts a WHERE a.question_id = q.id) as attempt_count,
                (SELECT a2.is_correct FROM attempts a2 WHERE a2.question_id = q.id AND a2.id = (SELECT MAX(a3.id) FROM attempts a3 WHERE a3.question_id = q.id)) as last_is_correct,
                (SELECT b.question_id IS NOT NULL FROM bookmarks b WHERE b.question_id = q.id) as is_bookmarked
            FROM questions q
            {where_clause}
            ORDER BY q.section, q.domain, q.skill, q.id
        """
        cursor.execute(query, tuple(params))
        items = [dict(r) for r in cursor.fetchall()]

        cursor.execute("SELECT COUNT(*) as total FROM questions")
        total_in_db = cursor.fetchone()["total"]

        cursor.execute(
            """
            SELECT
                COUNT(*) as attempted,
                SUM(CASE WHEN is_correct THEN 1 ELSE 0 END) as correct
            FROM (
                SELECT question_id, is_correct FROM attempts a
                WHERE a.id = (SELECT MAX(a2.id) FROM attempts a2 WHERE a2.question_id = a.question_id)
                GROUP BY question_id
            )
            """
        )
        stats_row = cursor.fetchone()
        attempted_count = stats_row["attempted"] or 0
        correct_count = stats_row["correct"] or 0

        cursor.execute("SELECT COUNT(*) as total_attempts FROM attempts")
        total_attempts = cursor.fetchone()["total_attempts"] or 0

        cursor.execute("SELECT COUNT(*) as count FROM mistake_bank WHERE mastered = 0")
        active_mistakes = cursor.fetchone()["count"]

        # Calculate current streak
        cursor.execute(
            """
            SELECT date, questions_solved FROM daily_logs
            WHERE questions_solved > 0
            ORDER BY date DESC
            """
        )
        dates = [r["date"] for r in cursor.fetchall()]
        current_streak = 0
        if dates:
            today_str = date.today().isoformat()
            curr = date.today()
            if today_str not in dates:
                curr = curr - timedelta(days=1)
            while curr.isoformat() in dates:
                current_streak += 1
                curr = curr - timedelta(days=1)

        return {
            "total_in_db": total_in_db,
            "total_matching": len(items),
            "attempted_count": attempted_count,
            "total_attempts": total_attempts,
            "correct_count": correct_count,
            "active_mistakes": active_mistakes,
            "accuracy": round((correct_count / attempted_count) * 100, 1) if attempted_count > 0 else None,
            "current_streak": current_streak,
            "questions": items,
        }


def mark_mistake_as_mastered(question_id: str):
    """Manually graduate/mark a question as mastered in the mistake bank."""
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("UPDATE mistake_bank SET mastered = 1 WHERE question_id = ?", (question_id,))
        conn.commit()


def override_attempt_correctness(
    question_id: str,
    new_is_correct: Optional[bool] = None,
    attempt_id: Optional[int] = None,
) -> Dict[str, Any]:
    """
    Overrides the correctness of an attempt (swaps right -> wrong or wrong -> right).
    Synchronizes attempts, daily_logs, mistake_bank, and attempts_log.jsonl.
    """
    with get_connection() as conn:
        cursor = conn.cursor()

        # 1. Locate the attempt
        if attempt_id is not None:
            cursor.execute(
                "SELECT id, question_id, is_correct, created_at, time_spent_seconds, selected_answer FROM attempts WHERE id = ?",
                (attempt_id,),
            )
        else:
            cursor.execute(
                "SELECT id, question_id, is_correct, created_at, time_spent_seconds, selected_answer FROM attempts WHERE question_id = ? ORDER BY id DESC LIMIT 1",
                (question_id,),
            )

        attempt = cursor.fetchone()
        if not attempt:
            raise ValueError(f"No attempt found for question {question_id}")

        att_id = attempt["id"]
        qid = attempt["question_id"]
        current_is_correct = bool(attempt["is_correct"])
        att_created_at = attempt["created_at"]
        try:
            att_date = datetime.fromisoformat(str(att_created_at)).astimezone().date().isoformat() if att_created_at else date.today().isoformat()
        except Exception:
            att_date = str(att_created_at)[:10] if att_created_at else date.today().isoformat()

        # Determine target state
        if new_is_correct is None:
            target_is_correct = not current_is_correct
        else:
            target_is_correct = bool(new_is_correct)

        if target_is_correct == current_is_correct:
            # Already matches, no-op
            return {
                "success": True,
                "attempt_id": att_id,
                "question_id": qid,
                "is_correct": target_is_correct,
                "message": "Attempt correctness already matches requested state",
            }

        # 2. Update the attempt row
        cursor.execute(
            "UPDATE attempts SET is_correct = ? WHERE id = ?",
            (1 if target_is_correct else 0, att_id),
        )

        # 3. Update daily_logs (ensure row exists; never touch solved/time here)
        cursor.execute(
            "INSERT INTO daily_logs (date, questions_solved, questions_correct, time_spent_seconds) VALUES (?, 0, 0, 0) ON CONFLICT(date) DO NOTHING",
            (att_date,),
        )
        if target_is_correct:
            cursor.execute(
                """
                UPDATE daily_logs
                SET questions_correct = questions_correct + 1
                WHERE date = ?
                """,
                (att_date,),
            )
        else:
            cursor.execute(
                """
                UPDATE daily_logs
                SET questions_correct = MAX(0, questions_correct - 1)
                WHERE date = ?
                """,
                (att_date,),
            )

        # 4. Update mistake_bank (never DELETE history; graduate via mastered flag)
        if target_is_correct:
            # Swapped from Incorrect -> Correct: decrement or graduate mistake
            cursor.execute("SELECT incorrect_count FROM mistake_bank WHERE question_id = ?", (qid,))
            mb_row = cursor.fetchone()
            if mb_row:
                if mb_row["incorrect_count"] <= 1:
                    cursor.execute("UPDATE mistake_bank SET mastered = 1, last_attempt_at = ? WHERE question_id = ?", (datetime.now(timezone.utc).isoformat(), qid,))
                else:
                    cursor.execute(
                        "UPDATE mistake_bank SET incorrect_count = incorrect_count - 1, last_attempt_at = ? WHERE question_id = ?",
                        (datetime.now(timezone.utc).isoformat(), qid,),
                    )
        else:
            # Swapped from Correct -> Incorrect: add or restore in mistake bank
            cursor.execute("SELECT incorrect_count FROM mistake_bank WHERE question_id = ?", (qid,))
            mb_row = cursor.fetchone()
            if mb_row:
                cursor.execute(
                    "UPDATE mistake_bank SET incorrect_count = incorrect_count + 1, mastered = 0, repetition_level = 0, interval_days = 1, next_review_date = ?, last_attempt_at = ? WHERE question_id = ?",
                    ((date.today() + timedelta(days=1)).isoformat(), datetime.now(timezone.utc).isoformat(), qid,),
                )
            else:
                next_date = (date.today() + timedelta(days=1)).isoformat()
                cursor.execute(
                    """
                    INSERT INTO mistake_bank (
                        question_id, incorrect_count, mastered, repetition_level,
                        interval_days, next_review_date, last_attempt_at, time_spent_seconds, user_choice
                    ) VALUES (?, 1, 0, 0, 1, ?, ?, ?, ?)
                    """,
                    (
                        qid,
                        next_date,
                        att_created_at,
                        attempt["time_spent_seconds"] or 60.0,
                        attempt["selected_answer"] or "",
                    ),
                )

        conn.commit()

    # 5. Synchronize JSONL
    _update_attempt_json_log(att_id, target_is_correct)

    # 6. Fetch updated overview stats
    bank_stats = get_bank_summary()

    return {
        "success": True,
        "attempt_id": att_id,
        "question_id": qid,
        "is_correct": target_is_correct,
        "total_attempts": bank_stats.get("total_attempts"),
        "attempted_count": bank_stats.get("attempted_count"),
        "accuracy": bank_stats.get("accuracy"),
        "active_mistakes": bank_stats.get("active_mistakes"),
        "message": f"Successfully swapped attempt #{att_id} to {'Correct' if target_is_correct else 'Incorrect'}.",
    }


def get_recent_attempts(
    limit: int = 15,
    section: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Fetch the most recent attempts for the analytics history log with optional section and date filtering."""
    with get_connection() as conn:
        cursor = conn.cursor()
        where_clauses = []
        params = []
        if section and section != "All":
            where_clauses.append("q.section = ?")
            params.append(section)
        if start_date:
            where_clauses.append("DATE(a.created_at, 'localtime') >= ?")
            params.append(start_date)
        if end_date:
            where_clauses.append("DATE(a.created_at, 'localtime') <= ?")
            params.append(end_date)
        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""

        params.append(limit)
        cursor.execute(
            f"""
            SELECT 
                a.id as attempt_id,
                a.question_id,
                a.selected_answer,
                a.is_correct,
                a.time_spent_seconds,
                a.timed_out,
                a.confidence,
                a.error_tag,
                a.created_at,
                q.section,
                q.domain,
                q.skill,
                q.difficulty
            FROM attempts a
            LEFT JOIN questions q ON a.question_id = q.id
            {where_sql}
            ORDER BY a.created_at DESC
            LIMIT ?
            """,
            tuple(params),
        )
        return [dict(r) for r in cursor.fetchall()]


def get_vocab_words(status: Optional[str] = None) -> List[Dict[str, Any]]:
    """Retrieve vocabulary words with optional status filter ('mastered', 'review', 'unseen')."""
    with get_connection() as conn:
        cursor = conn.cursor()
        if status:
            cursor.execute("SELECT * FROM vocab_words WHERE status = ? ORDER BY word", (status,))
        else:
            cursor.execute("SELECT * FROM vocab_words ORDER BY word")
        return [dict(r) for r in cursor.fetchall()]


def update_vocab_status(word_id: int, status: str) -> bool:
    """Update review status of a vocabulary word."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            "UPDATE vocab_words SET status = ?, last_reviewed_at = ? WHERE id = ?",
            (status, now_iso, word_id),
        )
        conn.commit()
        return cursor.rowcount > 0


def save_rush_score(score: int, correct: int, total: int, time_sec: int, mode: str, player_name: str = "Student", max_combo: int = 1) -> Dict[str, Any]:
    """Save Question Rush game score and calculate ranking."""
    now_iso = datetime.now(timezone.utc).isoformat()
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT MAX(score) as prev_high FROM rush_scores WHERE mode = ?", (mode,))
        _prev = cursor.fetchone()
        prev_high = _prev["prev_high"] if _prev and _prev["prev_high"] is not None else None
        try:
            cursor.execute(
                """
                INSERT INTO rush_scores (score, correct_count, total_attempted, time_seconds, mode, player_name, max_combo, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (score, correct, total, time_sec, mode, player_name, max_combo, now_iso),
            )
        except Exception:
            cursor.execute(
                """
                INSERT INTO rush_scores (score, correct_count, total_attempted, time_seconds, mode, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (score, correct, total, time_sec, mode, now_iso),
            )
        score_id = cursor.lastrowid
        high = score if prev_high is None else max(prev_high, score)
        conn.commit()
        return {
            "success": True,
            "score_id": score_id,
            "score": score,
            "high_score": high,
            "is_new_high": prev_high is None or score > prev_high,
            "is_high_score": score >= high,
        }


def get_rush_high_scores(limit: int = 10) -> List[Dict[str, Any]]:
    """Retrieve top Question Rush scores."""
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT * FROM rush_scores
            ORDER BY score DESC, correct_count DESC
            LIMIT ?
            """,
            (limit,),
        )
        return [dict(r) for r in cursor.fetchall()]


def get_domain_mastery_focus() -> List[Dict[str, Any]]:
    """
    Computes percentage mastery and focus recommendation for OnePrep's 'Focus next' cards
    across all official Digital SAT domains.
    """
    all_domains = [
        ("Reading and Writing", "Information and Ideas"),
        ("Reading and Writing", "Craft and Structure"),
        ("Reading and Writing", "Standard English Conventions"),
        ("Reading and Writing", "Expression of Ideas"),
        ("Math", "Algebra"),
        ("Math", "Advanced Math"),
        ("Math", "Problem-Solving and Data Analysis"),
        ("Math", "Geometry and Trigonometry"),
    ]

    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT
                q.section,
                q.domain,
                COUNT(a.id) as attempts,
                SUM(CASE WHEN a.is_correct THEN 1 ELSE 0 END) as correct
            FROM questions q
            LEFT JOIN attempts a ON q.id = a.question_id
            GROUP BY q.section, q.domain
            """
        )
        domain_stats = {(r["section"], r["domain"]): (r["attempts"], r["correct"]) for r in cursor.fetchall()}
        cursor.execute("SELECT section, domain, COUNT(*) as n FROM questions GROUP BY section, domain")
        dom_totals = {(r["section"], r["domain"]): r["n"] for r in cursor.fetchall()}

        results = []
        for sec, dom in all_domains:
            att, corr = domain_stats.get((sec, dom), (0, 0))
            accuracy = round((corr / att) * 100) if att > 0 else None
            dom_total = dom_totals.get((sec, dom), 0)
            results.append({
                "section": sec,
                "domain": dom,
                "attempts": att,
                "correct": corr,
                "mastery_percent": accuracy if accuracy is not None else 0,
                "has_data": att > 0,
                "mastered_count": corr,
                "total_questions": dom_total,
            })

        return results


# Initialize tables when module loaded

def get_skill_analytics(
    section: Optional[str] = None,
    domain: Optional[str] = None,
    skill: Optional[str] = None,
    status: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Granular Skill & Subskill Performance Analytics Engine.
    Maps accuracy (%) and speed (seconds vs official College Board benchmarks)
    for every individual skill, detects cognitive bottlenecks, time drains,
    and returns actionable drill prescriptions. Supports optional date range filtering.
    """
    with get_connection() as conn:
        cursor = conn.cursor()

        where_clauses = []
        params = []

        if section and section != "All":
            where_clauses.append("q.section = ?")
            params.append(section)
        if domain and domain != "All":
            where_clauses.append("q.domain = ?")
            params.append(domain)
        if skill and skill != "All":
            where_clauses.append("TRIM(q.skill) = TRIM(?)")
            params.append(skill)

        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""

        # 1. Base query: All distinct skills in database matching filters
        query_catalog = f"""
            SELECT 
                q.section,
                q.domain,
                TRIM(q.skill) as skill_name,
                COUNT(DISTINCT q.id) as total_questions
            FROM questions q
            {where_sql}
            GROUP BY q.section, q.domain, TRIM(q.skill)
            ORDER BY q.section, q.domain, TRIM(q.skill)
        """
        cursor.execute(query_catalog, tuple(params))
        skills_catalog = [dict(r) for r in cursor.fetchall()]

        # 2. Performance metrics per skill from attempts (filtered by date if provided)
        attempt_where_clauses = list(where_clauses)
        attempt_params = list(params)
        if start_date:
            attempt_where_clauses.append("DATE(a.created_at, 'localtime') >= ?")
            attempt_params.append(start_date)
        if end_date:
            attempt_where_clauses.append("DATE(a.created_at, 'localtime') <= ?")
            attempt_params.append(end_date)
        attempt_where_sql = f"WHERE {' AND '.join(attempt_where_clauses)}" if attempt_where_clauses else ""

        attempt_query = f"""
            SELECT 
                q.section,
                q.domain,
                TRIM(q.skill) as skill_name,
                COUNT(a.id) as total_attempts,
                SUM(CASE WHEN a.is_correct = 1 THEN 1 ELSE 0 END) as correct_attempts,
                AVG(a.time_spent_seconds) as avg_time,
                COUNT(DISTINCT a.question_id) as attempted_questions,
                COUNT(DISTINCT CASE WHEN a.is_correct = 1 THEN a.question_id END) as mastered_questions,
                SUM(CASE WHEN a.timed_out = 1 THEN 1 ELSE 0 END) as timeouts
            FROM attempts a
            LEFT JOIN questions q ON a.question_id = q.id
            {attempt_where_sql}
            GROUP BY q.section, q.domain, TRIM(q.skill)
        """
        cursor.execute(attempt_query, tuple(attempt_params))
        attempts_map = {}
        for r in cursor.fetchall():
            key = (r["section"], r["domain"], r["skill_name"])
            attempts_map[key] = dict(r)

        # 3. Dominant error tag per skill (filtered by date if provided)
        err_where_clauses = ["a.error_tag IS NOT NULL AND a.error_tag != ''"]
        err_params = []
        if section and section != "All":
            err_where_clauses.append("q.section = ?")
            err_params.append(section)
        if domain and domain != "All":
            err_where_clauses.append("q.domain = ?")
            err_params.append(domain)
        if skill and skill != "All":
            err_where_clauses.append("TRIM(q.skill) = TRIM(?)")
            err_params.append(skill)
        if start_date:
            err_where_clauses.append("DATE(a.created_at, 'localtime') >= ?")
            err_params.append(start_date)
        if end_date:
            err_where_clauses.append("DATE(a.created_at, 'localtime') <= ?")
            err_params.append(end_date)
        err_where_sql = f"WHERE {' AND '.join(err_where_clauses)}"

        error_query = f"""
            SELECT 
                q.section,
                q.domain,
                TRIM(q.skill) as skill_name,
                a.error_tag,
                COUNT(*) as tag_count
            FROM attempts a
            LEFT JOIN questions q ON a.question_id = q.id
            {err_where_sql}
            GROUP BY q.section, q.domain, TRIM(q.skill), a.error_tag
            ORDER BY tag_count DESC
        """
        cursor.execute(error_query, tuple(err_params))
        error_map = {}
        for r in cursor.fetchall():
            key = (r["section"], r["domain"], r["skill_name"])
            if key not in error_map:
                error_map[key] = r["error_tag"]

        # 4. Active mistakes per skill from mistake_bank
        mistakes_query = """
            SELECT 
                q.section,
                q.domain,
                TRIM(q.skill) as skill_name,
                COUNT(*) as active_mistakes
            FROM mistake_bank m
            JOIN questions q ON m.question_id = q.id
            WHERE m.mastered = 0
            GROUP BY q.section, q.domain, TRIM(q.skill)
        """
        cursor.execute(mistakes_query)
        mistakes_map = {}
        for r in cursor.fetchall():
            key = (r["section"], r["domain"], r["skill_name"])
            mistakes_map[key] = r["active_mistakes"]

        # 5. Build skill objects and categorize weaknesses
        all_skills = []
        scope_attempts = 0
        scope_correct = 0
        scope_time_sum = 0.0
        weakness_count = 0
        mastered_count = 0
        unattempted_count = 0

        for sc in skills_catalog:
            sec = sc["section"]
            dom = sc["domain"]
            s_name = sc["skill_name"]
            total_q = sc["total_questions"]

            target_speed = 71.0 if sec == "Math" else 64.0
            att_data = attempts_map.get((sec, dom, s_name), {})
            total_att = att_data.get("total_attempts", 0)
            corr_att = att_data.get("correct_attempts", 0)
            avg_time = round(att_data.get("avg_time", 0.0), 1) if total_att > 0 else None
            att_q = att_data.get("attempted_questions", 0)
            mast_q = att_data.get("mastered_questions", 0)
            timeouts = att_data.get("timeouts", 0)
            act_mistakes = mistakes_map.get((sec, dom, s_name), 0)
            dominant_tag = error_map.get((sec, dom, s_name))

            acc = round((corr_att / total_att) * 100, 1) if total_att > 0 else None
            speed_delta = round(avg_time - target_speed, 1) if avg_time is not None else 0.0

            # Weakness Diagnosis & Priority Scoring
            priority_score = 0
            if total_att == 0:
                weakness_type = "unattempted"
                weakness_label = "Unattempted"
                weakness_badge = "⚪ Unattempted"
                weakness_desc = "No questions solved yet in this skill."
                prescription = "Start your baseline diagnostic drill to measure current accuracy and pacing."
                unattempted_count += 1
            elif acc < 50.0:
                weakness_type = "critical_accuracy"
                weakness_label = "Critical Accuracy Deficit"
                weakness_badge = "🔴 Critical Weakness"
                weakness_desc = f"Accuracy is {acc}% ({corr_att}/{total_att} correct). Severe conceptual gaps detected."
                prescription = "Review foundational rules. Practice core questions without time pressure to eliminate traps."
                weakness_count += 1
                priority_score = 1000 + (100 - acc) + (speed_delta if speed_delta > 0 else 0)
            elif avg_time > (target_speed + 15.0):
                weakness_type = "time_drain"
                weakness_label = "Pacing Bottleneck"
                weakness_badge = "⏱️ Time Drain"
                weakness_desc = f"Averaging {avg_time}s (+{speed_delta}s over {target_speed}s benchmark). High risk of exam timeout."
                prescription = f"Work on step simplification and faster process of elimination to cut solve time under {target_speed}s."
                weakness_count += 1
                priority_score = 700 + (speed_delta * 5)
            elif avg_time < 30.0 and acc <= 65.0:
                weakness_type = "rushed_trap"
                weakness_label = "Rushed Guessing Trap"
                weakness_badge = "⚡ Rushed Trap"
                weakness_desc = f"Solving too fast ({avg_time}s) with low accuracy ({acc}%). Falling into distractor choices."
                prescription = "Force a pause: Re-read the question stem and check answer units before finalizing."
                weakness_count += 1
                priority_score = 600 + (100 - acc)
            elif acc < 80.0:
                weakness_type = "developing"
                weakness_label = "Developing"
                weakness_badge = "🟡 In Progress"
                weakness_desc = f"Accuracy is {acc}%. Progressing, but still vulnerable to Hard variation traps."
                prescription = "Targeted drill: Practice 5-10 Hard questions to break through the 80% mastery threshold."
                weakness_count += 1
                priority_score = 300 + (100 - acc)
            else:
                weakness_type = "mastered"
                weakness_label = "Mastered"
                weakness_badge = "🟢 Mastered"
                weakness_desc = f"Solid mastery: {acc}% accuracy at {avg_time}s average pace."
                prescription = "Maintain mastery through spaced repetition and mixed practice."
                mastered_count += 1

            pacing_status = "unattempted"
            if avg_time is not None:
                if avg_time <= target_speed - 15:
                    pacing_status = "fast"
                elif avg_time <= target_speed:
                    pacing_status = "optimal"
                elif avg_time <= target_speed + 15:
                    pacing_status = "warning"
                else:
                    pacing_status = "slow"

            if total_att > 0:
                scope_attempts += total_att
                scope_correct += corr_att
                scope_time_sum += (avg_time * total_att)

            all_skills.append({
                "section": sec,
                "domain": dom,
                "skill": s_name,
                "total_questions": total_q,
                "attempted_questions": att_q,
                "mastered_questions": mast_q,
                "attempts": total_att,
                "correct": corr_att,
                "accuracy": acc,
                "avg_speed": avg_time,
                "target_speed": target_speed,
                "speed_delta": speed_delta,
                "pacing_status": pacing_status,
                "weakness_type": weakness_type,
                "weakness_label": weakness_label,
                "weakness_badge": weakness_badge,
                "weakness_desc": weakness_desc,
                "prescription": prescription,
                "priority_score": priority_score,
                "timeouts": timeouts,
                "active_mistakes": act_mistakes,
                "dominant_error_tag": dominant_tag,
            })

        # Apply status filter if specified
        filtered_skills = all_skills
        if status == "weakness":
            filtered_skills = [s for s in all_skills if s["weakness_type"] in ("critical_accuracy", "time_drain", "rushed_trap", "developing")]
        elif status == "critical":
            filtered_skills = [s for s in all_skills if s["weakness_type"] == "critical_accuracy"]
        elif status == "timedrain":
            filtered_skills = [s for s in all_skills if s["weakness_type"] == "time_drain"]
        elif status == "developing":
            filtered_skills = [s for s in all_skills if s["weakness_type"] == "developing"]
        elif status == "mastered":
            filtered_skills = [s for s in all_skills if s["weakness_type"] == "mastered"]
        elif status == "unattempted":
            filtered_skills = [s for s in all_skills if s["weakness_type"] == "unattempted"]

        # Scope aggregate summary
        scope_acc = round((scope_correct / scope_attempts) * 100, 1) if scope_attempts > 0 else None
        scope_speed = round(scope_time_sum / scope_attempts, 1) if scope_attempts > 0 else None
        target_scope_speed = 71.0 if section == "Math" else (64.0 if section == "Reading and Writing" else 67.5)

        summary = {
            "section": section or "All",
            "domain": domain or "All",
            "skill": skill or "All",
            "total_skills": len(skills_catalog),
            "filtered_skills_count": len(filtered_skills),
            "total_questions": sum(s["total_questions"] for s in all_skills),
            "attempted_questions": sum(s["attempted_questions"] for s in all_skills),
            "total_attempts": scope_attempts,
            "total_correct": scope_correct,
            "accuracy": scope_acc,
            "avg_speed": scope_speed,
            "target_speed": target_scope_speed,
            "weakness_count": weakness_count,
            "mastered_count": mastered_count,
            "unattempted_count": unattempted_count,
        }

        # Extract top identified weaknesses (sorted by priority score descending)
        flagged_weaknesses = [
            s for s in all_skills 
            if s["weakness_type"] in ("critical_accuracy", "time_drain", "rushed_trap", "developing")
        ]
        flagged_weaknesses.sort(key=lambda x: x["priority_score"], reverse=True)

        # Get list of unique domains for dropdown filtering
        if section and section != "All":
            cursor.execute("SELECT DISTINCT domain FROM questions WHERE section = ? ORDER BY domain", (section,))
        else:
            cursor.execute("SELECT DISTINCT domain FROM questions ORDER BY domain")
        domains_list = [r["domain"] for r in cursor.fetchall()]

        return {
            "summary": summary,
            "skills": filtered_skills,
            "weaknesses": flagged_weaknesses[:6],
            "domains": domains_list,
        }


def get_skill_drill_questions(skill: str, limit: int = 5) -> List[Dict[str, Any]]:
    """
    Returns up to `limit` targeted practice questions for a specific skill.
    Prioritizes:
    1. Active mistake bank questions for this skill
    2. Unattempted questions for this skill
    3. Any other questions from this skill
    """
    with get_connection() as conn:
        cursor = conn.cursor()
        
        # 1. Unmastered mistakes for this skill
        cursor.execute(
            """
            SELECT q.* FROM mistake_bank m
            JOIN questions q ON m.question_id = q.id
            WHERE TRIM(q.skill) = TRIM(?) AND m.mastered = 0
            ORDER BY m.incorrect_count DESC
            LIMIT ?
            """,
            (skill, limit)
        )
        rows = [dict(r) for r in cursor.fetchall()]

        # 2. Fill with unattempted questions
        if len(rows) < limit:
            remaining = limit - len(rows)
            already_ids = [r["id"] for r in rows]
            placeholders = f"AND q.id NOT IN ({','.join(['?']*len(already_ids))})" if already_ids else ""
            cursor.execute(
                f"""
                SELECT q.* FROM questions q
                WHERE TRIM(q.skill) = TRIM(?)
                AND (SELECT COUNT(*) FROM attempts a WHERE a.question_id = q.id) = 0
                {placeholders}
                ORDER BY RANDOM()
                LIMIT ?
                """,
                (skill, *already_ids, remaining)
            )
            rows.extend([dict(r) for r in cursor.fetchall()])

        # 3. Fill with any remaining questions for this skill
        if len(rows) < limit:
            remaining = limit - len(rows)
            already_ids = [r["id"] for r in rows]
            placeholders = f"AND q.id NOT IN ({','.join(['?']*len(already_ids))})" if already_ids else ""
            cursor.execute(
                f"""
                SELECT q.* FROM questions q
                WHERE TRIM(q.skill) = TRIM(?)
                {placeholders}
                ORDER BY RANDOM()
                LIMIT ?
                """,
                (skill, *already_ids, remaining)
            )
            rows.extend([dict(r) for r in cursor.fetchall()])

        from question_service import _format_question_dict
        return [_format_question_dict(r) for r in rows]



def create_fresh_start_backup() -> Dict[str, Any]:
    """
    DATA-SAFE backup. Backs up everything and NEVER deletes progress.
    The old behaviour wiped attempts/mistakes/logs/bookmarks — that is
    permanently disabled. This function now only snapshots; live data stays.
    """
    now = datetime.now()
    now_iso = now.isoformat()
    backup_id = f"run_{now.strftime('%Y%m%d_%H%M%S_%f')}"

    backups_root = Path(__file__).parent / "backups"
    backup_dir = backups_root / backup_id
    backup_dir.mkdir(parents=True, exist_ok=True)

    with get_connection() as conn:
        cursor = conn.cursor()

        # Query all attempts with question metadata
        cursor.execute(
            """
            SELECT 
                a.*,
                q.section as q_section,
                q.domain as q_domain,
                q.skill as q_skill,
                q.difficulty as q_difficulty,
                q.question_type,
                q.correct_answers_json
            FROM attempts a
            LEFT JOIN questions q ON a.question_id = q.id
            ORDER BY a.id ASC
            """
        )
        attempts_rows = []
        for r in cursor.fetchall():
            row_dict = dict(r)
            if "correct_answers_json" in row_dict and row_dict["correct_answers_json"]:
                try:
                    row_dict["correct_answers"] = json.loads(row_dict["correct_answers_json"])
                except Exception:
                    row_dict["correct_answers"] = []
            if not row_dict.get("section") and row_dict.get("q_section"):
                row_dict["section"] = row_dict["q_section"]
            if not row_dict.get("domain") and row_dict.get("q_domain"):
                row_dict["domain"] = row_dict["q_domain"]
            if not row_dict.get("skill") and row_dict.get("q_skill"):
                row_dict["skill"] = row_dict["q_skill"]
            if not row_dict.get("difficulty") and row_dict.get("q_difficulty"):
                row_dict["difficulty"] = row_dict["q_difficulty"]
            attempts_rows.append(row_dict)

        total_attempts = len(attempts_rows)
        correct_count = sum(1 for a in attempts_rows if a.get("is_correct"))
        accuracy = round((correct_count / total_attempts) * 100, 1) if total_attempts > 0 else 0.0
        avg_speed = round(sum(a.get("time_spent_seconds", 0) for a in attempts_rows) / total_attempts, 1) if total_attempts > 0 else 0.0

        # Query active mistakes
        cursor.execute(
            """
            SELECT m.*, q.section, q.domain, q.skill, q.difficulty 
            FROM mistake_bank m
            LEFT JOIN questions q ON m.question_id = q.id
            WHERE m.mastered = 0
            """
        )
        mistakes_rows = [dict(r) for r in cursor.fetchall()]

        # 1. Save attempts JSON
        with open(backup_dir / "attempts.json", "w", encoding="utf-8") as f:
            json.dump(attempts_rows, f, indent=2, ensure_ascii=False)

        # 2. Save mistakes JSON
        with open(backup_dir / "mistakes.json", "w", encoding="utf-8") as f:
            json.dump(mistakes_rows, f, indent=2, ensure_ascii=False)

        # 3. Save session summary
        summary = {
            "backup_id": backup_id,
            "timestamp": now_iso,
            "display_time": now.strftime("%b %d, %Y • %I:%M %p"),
            "total_attempts": total_attempts,
            "correct_attempts": correct_count,
            "accuracy_percent": accuracy,
            "avg_speed_seconds": avg_speed,
            "mistakes_count": len(mistakes_rows),
        }
        with open(backup_dir / "summary.json", "w", encoding="utf-8") as f:
            json.dump(summary, f, indent=2, ensure_ascii=False)

        # 4. Copy active attempts_log.jsonl if exists
        active_jsonl = Path(__file__).parent / "user_data" / "attempts_log.jsonl"
        if active_jsonl.exists():
            import shutil
            shutil.copy2(active_jsonl, backup_dir / "attempts_log.jsonl")

        # 5. Backup full SQLite file snapshot (checkpoint WAL first so copy is consistent)
        import shutil
        try:
            cursor.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        except Exception:
            pass
        conn.commit()
        db_path = Path(__file__).parent / "practice.db"
        if db_path.exists():
            shutil.copy2(db_path, backup_dir / "practice_snapshot.db")
            for _sfx in ("-wal", "-shm"):
                _sib = Path(str(db_path) + _sfx)
                if _sib.exists():
                    try:
                        shutil.copy2(_sib, backup_dir / f"practice_snapshot.db{_sfx}")
                    except Exception:
                        pass

        # 6. Update practice_runs_history table
        cursor.execute(
            """
            INSERT OR IGNORE INTO practice_runs_history (
                id, created_at, total_attempts, total_correct, accuracy, avg_speed, total_mistakes, backup_path
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                backup_id,
                now_iso,
                total_attempts,
                correct_count,
                accuracy,
                avg_speed,
                len(mistakes_rows),
                str(backup_dir),
            ),
        )

        # 7. Update backups/manifest.json
        manifest_file = backups_root / "manifest.json"
        manifest = []
        if manifest_file.exists():
            try:
                with open(manifest_file, "r", encoding="utf-8") as f:
                    manifest = json.load(f)
            except Exception:
                manifest = []

        # Extra tables snapshot so NOTHING is ever unrecoverable
        extra_dump = {}
        for _tbl in ["bookmarks", "annotations", "rush_scores", "daily_logs",
                     "mistake_diagnoses", "vocab_words", "user_settings",
                     "practice_runs_history"]:
            try:
                cursor.execute(f"SELECT * FROM {_tbl}")
                extra_dump[_tbl] = [dict(r) for r in cursor.fetchall()]
            except Exception:
                extra_dump[_tbl] = []
        with open(backup_dir / "extra_tables.json", "w", encoding="utf-8") as f:
            json.dump(extra_dump, f, indent=2, ensure_ascii=False)

        manifest.insert(0, {
            "backup_id": backup_id,
            "timestamp": now_iso,
            "display_time": now.strftime("%b %d, %Y • %I:%M %p"),
            "total_attempts": total_attempts,
            "correct_attempts": correct_count,
            "accuracy": accuracy,
            "avg_speed": avg_speed,
            "mistakes": len(mistakes_rows),
            "backup_dir": backup_id,
        })
        # de-dupe manifest by backup_id so retries never destroy history
        _seen, _dedup = set(), []
        for _m in manifest:
            if _m.get("backup_id") not in _seen:
                _seen.add(_m.get("backup_id"))
                _dedup.append(_m)
        _tmp_manifest = manifest_file.with_suffix(".json.tmp")
        with open(_tmp_manifest, "w", encoding="utf-8") as f:
            json.dump(_dedup, f, indent=2)
        _tmp_manifest.replace(manifest_file)

        conn.commit()

    # NOTE: live tables and attempts_log.jsonl are INTENTIONALLY left untouched.
    return {
        "status": "success",
        "message": f"Session safely backed up ({total_attempts} attempts saved). No data was cleared.",
        "backup_id": backup_id,
        "total_backed_up": total_attempts,
        "accuracy": accuracy,
        "backup_dir": str(backup_dir),
    }


def get_backups_list() -> List[Dict[str, Any]]:
    """Returns list of past backed-up practice runs."""
    manifest_file = Path(__file__).parent / "backups" / "manifest.json"
    if manifest_file.exists():
        try:
            with open(manifest_file, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return []


def get_backup_details(backup_id: str) -> Optional[Dict[str, Any]]:
    """Get details and attempts list for a specific past backup."""
    backup_dir = Path(__file__).parent / "backups" / backup_id
    if not backup_dir.exists():
        return None
    summary_file = backup_dir / "summary.json"
    attempts_file = backup_dir / "attempts.json"
    summary = {}
    attempts = []
    if summary_file.exists():
        with open(summary_file, "r", encoding="utf-8") as f:
            summary = json.load(f)
    if attempts_file.exists():
        with open(attempts_file, "r", encoding="utf-8") as f:
            attempts = json.load(f)
    return {
        "summary": summary,
        "attempts": attempts,
    }


def get_today_analytics() -> Dict[str, Any]:
    """Calculate today's practice analytics: total, Math, and English breakdowns."""
    today_str = date.today().isoformat()
    with get_connection() as conn:
        cursor = conn.cursor()

        # Query user daily goals
        cursor.execute("SELECT key, value FROM user_settings WHERE key IN ('daily_math_goal', 'daily_rw_goal', 'daily_goal')")
        settings_map = {r["key"]: r["value"] for r in cursor.fetchall()}
        def _safe_goal(key: str, default: int) -> int:
            try:
                return int(settings_map.get(key, default))
            except (TypeError, ValueError):
                return default
        math_goal = _safe_goal("daily_math_goal", 10)
        rw_goal = _safe_goal("daily_rw_goal", 10)
        total_goal = _safe_goal("daily_goal", math_goal + rw_goal)

        # Query today's attempts stats
        cursor.execute(
            """
            SELECT 
                COUNT(*) as total_attempts,
                SUM(CASE WHEN is_correct THEN 1 ELSE 0 END) as total_correct,
                SUM(time_spent_seconds) as total_time,
                SUM(CASE WHEN section = 'Math' THEN 1 ELSE 0 END) as math_attempts,
                SUM(CASE WHEN section = 'Math' AND is_correct THEN 1 ELSE 0 END) as math_correct,
                SUM(CASE WHEN section = 'Math' THEN time_spent_seconds ELSE 0 END) as math_time,
                SUM(CASE WHEN section = 'Reading and Writing' THEN 1 ELSE 0 END) as rw_attempts,
                SUM(CASE WHEN section = 'Reading and Writing' AND is_correct THEN 1 ELSE 0 END) as rw_correct,
                SUM(CASE WHEN section = 'Reading and Writing' THEN time_spent_seconds ELSE 0 END) as rw_time
            FROM attempts
            WHERE DATE(created_at, 'localtime') = ?
            """,
            (today_str,)
        )
        row = cursor.fetchone()
        tot_att = row["total_attempts"] or 0
        tot_corr = row["total_correct"] or 0
        tot_time = round(row["total_time"] or 0.0, 1)

        math_att = row["math_attempts"] or 0
        math_corr = row["math_correct"] or 0
        math_time = round(row["math_time"] or 0.0, 1)

        rw_att = row["rw_attempts"] or 0
        rw_corr = row["rw_correct"] or 0
        rw_time = round(row["rw_time"] or 0.0, 1)

        tot_acc = round((tot_corr / tot_att) * 100, 1) if tot_att > 0 else 0.0
        tot_speed = round(tot_time / tot_att, 1) if tot_att > 0 else 0.0

        math_acc = round((math_corr / math_att) * 100, 1) if math_att > 0 else 0.0
        math_speed = round(math_time / math_att, 1) if math_att > 0 else 0.0

        rw_acc = round((rw_corr / rw_att) * 100, 1) if rw_att > 0 else 0.0
        rw_speed = round(rw_time / rw_att, 1) if rw_att > 0 else 0.0

        # Current streak
        cursor.execute(
            """
            SELECT date, questions_solved FROM daily_logs
            WHERE questions_solved > 0
            ORDER BY date DESC
            """
        )
        dates = [r["date"] for r in cursor.fetchall()]
        current_streak = 0
        if dates:
            curr = date.today()
            if today_str not in dates:
                curr = curr - timedelta(days=1)
            while curr.isoformat() in dates:
                current_streak += 1
                curr = curr - timedelta(days=1)
        elif tot_att > 0:
            current_streak = 1

        # Query today's list of attempts
        cursor.execute(
            """
            SELECT 
                a.id, a.question_id, a.selected_answer, a.is_correct, 
                a.time_spent_seconds, a.created_at, a.error_tag, a.remediation_status,
                q.section, q.domain, q.skill, q.difficulty, q.correct_answers_json
            FROM attempts a
            LEFT JOIN questions q ON a.question_id = q.id
            WHERE DATE(a.created_at, 'localtime') = ?
            ORDER BY a.created_at DESC
            LIMIT 50
            """,
            (today_str,)
        )
        today_attempts = []
        for r in cursor.fetchall():
            rd = dict(r)
            try:
                rd["correct_answers"] = json.loads(rd["correct_answers_json"]) if rd.get("correct_answers_json") else []
            except Exception:
                rd["correct_answers"] = []
            today_attempts.append(rd)

        tot_understood = sum(1 for a in today_attempts if a.get("remediation_status") == "understood")

        return {
            "date": today_str,
            "total_solved": tot_att,
            "total_correct": tot_corr,
            "total_understood": tot_understood,
            "accuracy": tot_acc,
            "total_time_seconds": tot_time,
            "avg_speed": tot_speed,
            "streak": current_streak,
            "streak_days": current_streak,
            "daily_goal": total_goal,
            "daily_math_goal": math_goal,
            "daily_rw_goal": rw_goal,
            "today_total": tot_att,
            "today_correct": tot_corr,
            "today_understood": tot_understood,
            "today_accuracy": tot_acc,
            "today_math_total": math_att,
            "today_math_correct": math_corr,
            "today_math_accuracy": math_acc,
            "today_rw_total": rw_att,
            "today_rw_correct": rw_corr,
            "today_rw_accuracy": rw_acc,
            "math": {
                "solved": math_att,
                "correct": math_corr,
                "accuracy": math_acc,
                "avg_speed": math_speed,
                "goal": math_goal,
                "remaining": max(0, math_goal - math_att),
                "percent_done": min(100, round((math_att / math_goal) * 100)) if math_goal > 0 else 100,
            },
            "english": {
                "solved": rw_att,
                "correct": rw_corr,
                "accuracy": rw_acc,
                "avg_speed": rw_speed,
                "goal": rw_goal,
                "remaining": max(0, rw_goal - rw_att),
                "percent_done": min(100, round((rw_att / rw_goal) * 100)) if rw_goal > 0 else 100,
            },
            "today_attempts": today_attempts,
            "recent_today_attempts": today_attempts,
        }


def update_daily_goals(math_goal: int, rw_goal: int) -> Dict[str, Any]:
    """Update configured questions per day for Math and English."""
    total_goal = math_goal + rw_goal
    with get_connection() as conn:
        cursor = conn.cursor()
        for k, v in [
            ("daily_math_goal", str(math_goal)),
            ("daily_rw_goal", str(rw_goal)),
            ("daily_goal", str(total_goal)),
        ]:
            cursor.execute(
                "INSERT INTO user_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (k, v),
            )
        conn.commit()
    return {"status": "saved", "daily_math_goal": math_goal, "daily_rw_goal": rw_goal, "daily_goal": total_goal}


def mark_attempt_remediated(question_id: str, success: bool = True) -> Dict[str, Any]:
    """
    Mark an attempt as remediated ('understood') during infinite-time second-chance review.
    Crucially: preserves historical initial baseline (does NOT convert first attempt to correct),
    but records status as 'understood' in attempts and updates mistake_bank.
    """
    with get_connection() as conn:
        cursor = conn.cursor()
        today_str = date.today().isoformat()
        
        # Find the latest attempt for this question today
        cursor.execute(
            """
            SELECT id, is_correct, created_at FROM attempts
            WHERE question_id = ? AND DATE(created_at, 'localtime') = ?
            ORDER BY created_at DESC LIMIT 1
            """,
            (question_id, today_str),
        )
        row = cursor.fetchone()
        status_val = "understood" if success else "unresolved"
        if not row:
            conn.commit()
            return {"status": "not_found", "question_id": question_id, "remediation_status": None,
                    "message": "No attempt today for this question; nothing marked."}
        att_id = row["id"]
        cursor.execute(
            "UPDATE attempts SET remediation_status = ? WHERE id = ?",
            (status_val, att_id),
        )

        # Advance SM-2 without destroying the stored root-cause error_tag
        if success:
            cursor.execute(
                """
                UPDATE mistake_bank
                SET repetition_level = MAX(COALESCE(repetition_level, 0), 1),
                    error_tag = CASE WHEN error_tag IS NULL OR error_tag = '' OR error_tag = 'Needs Review'
                                     THEN 'Understood in Review' ELSE error_tag END
                WHERE question_id = ?
                """,
                (question_id,),
            )

        conn.commit()
        return {"status": "success", "question_id": question_id, "remediation_status": status_val}


def get_smart_daily_questions(section: str, limit: int = 10) -> List[Dict[str, Any]]:
    """
    Intelligent Adaptive Selection for Daily Questions:
    1. Evaluates all past statistics to target the student's worst skills (low accuracy / high error rate).
    2. Prioritizes least-trained / untrained skills first (0 or few attempts).
    3. Anti-starvation rotation: boosts staleness score for skills not practiced recently so no topic is ever neglected.
    4. Round-robin selection across top priority skills to ensure broad topic coverage.
    5. Strictly selects unattempted questions (zero repeats); falls back to oldest attempted if skill pool exhausted.
    """
    from question_service import _format_question_dict
    # Cap matches the /api/daily/section-questions validator (le=200) so large
    # daily goals (e.g. 80) aren't silently truncated to 50.
    limit = max(1, min(limit, 200))
    now = datetime.now(timezone.utc)

    with get_connection() as conn:
        cursor = conn.cursor()

        # Fetch skills with total question count, attempts, correct count, and last attempt timestamp
        cursor.execute(
            """
            SELECT q.skill, q.domain,
                   COUNT(q.id) as total_qs,
                   COALESCE(att.attempts_count, 0) as attempts_count,
                   COALESCE(att.correct_count, 0) as correct_count,
                   att.last_attempt_at
            FROM questions q
            LEFT JOIN (
                SELECT skill, 
                       COUNT(id) as attempts_count,
                       SUM(CASE WHEN is_correct THEN 1 ELSE 0 END) as correct_count,
                       MAX(created_at) as last_attempt_at
                FROM attempts
                WHERE section = ?
                GROUP BY skill
            ) att ON q.skill = att.skill
            WHERE q.section = ?
            GROUP BY q.skill, q.domain
            ORDER BY q.domain, q.skill
            """,
            (section, section),
        )
        skills_rows = [dict(r) for r in cursor.fetchall()]

        if not skills_rows:
            return []

        # Calculate Priority Score for each skill
        scored_skills = []
        for r in skills_rows:
            att = r["attempts_count"]
            corr = r["correct_count"]
            acc = (corr / att) * 100.0 if att > 0 else None
            last_str = r["last_attempt_at"]

            # 1. Untrained / Least Practiced Weight
            if att == 0:
                p_untrained = 130.0
                reason = "Untrained Topic (Needs Baseline)"
            elif att == 1:
                p_untrained = 65.0
                reason = "Low Practice Volume"
            elif att == 2:
                p_untrained = 35.0
                reason = "Developing Topic"
            else:
                p_untrained = max(0.0, 20.0 - att * 2.0)
                reason = "Trained Skill"

            # 2. Weakness / Error Rate Weight
            p_weakness = 0.0
            if att > 0 and acc is not None:
                if acc < 50.0:
                    p_weakness = (100.0 - acc) * 1.6
                    reason = f"Critical Weakness ({acc:.0f}% Acc)"
                elif acc < 70.0:
                    p_weakness = (100.0 - acc) * 1.1
                    reason = f"Target Area ({acc:.0f}% Acc)"
                elif acc < 85.0:
                    p_weakness = (100.0 - acc) * 0.6
                    reason = f"Proficient Skill ({acc:.0f}% Acc)"
                else:
                    p_weakness = 0.0
                    reason = "Mastered Topic"

            # 3. Staleness / Anti-Starvation Topic Rotation Weight
            p_staleness = 0.0
            if last_str is None:
                p_staleness = 50.0
            else:
                try:
                    last_dt = datetime.fromisoformat(last_str)
                    days = max(0.0, (now - last_dt).total_seconds() / 86400.0)
                    p_staleness = min(80.0, days * 20.0)
                    if days >= 2 and p_weakness < 50.0:
                        reason = f"Topic Rotation (Untested in {int(days)}d)"
                except Exception:
                    p_staleness = 20.0

            # 4. Top Weakness Override: Geometry & Trigonometry Priority Boost
            p_geometry_boost = 0.0
            if r["domain"] == "Geometry and Trigonometry":
                p_geometry_boost = 150.0
                reason = f"Top Weakness Focus (Geometry): {r['skill']}"

            total_priority = p_untrained + p_weakness + p_staleness + p_geometry_boost
            scored_skills.append({
                "skill": r["skill"],
                "domain": r["domain"],
                "priority": total_priority,
                "reason": reason,
                "attempts": att,
                "accuracy": acc,
            })

        # Sort skills descending by priority
        scored_skills.sort(key=lambda x: x["priority"], reverse=True)

        # Round-robin selection across prioritized skills to avoid repeats and guarantee diversity
        selected_questions = []
        selected_ids = set()

        round_num = 0
        max_rounds = 5
        while len(selected_questions) < limit and round_num < max_rounds:
            round_num += 1
            for sk in scored_skills:
                if len(selected_questions) >= limit:
                    break

                skill_name = sk["skill"]

                # 1. Strictly look for unattempted questions for this skill
                placeholders = ",".join("?" * len(selected_ids)) if selected_ids else "''"
                query = f"""
                    SELECT q.* FROM questions q
                    LEFT JOIN attempts a ON q.id = a.question_id
                    WHERE q.section = ? AND TRIM(q.skill) = TRIM(?) 
                      AND q.id NOT IN ({placeholders})
                      AND a.id IS NULL
                    ORDER BY RANDOM()
                    LIMIT 1
                """
                cursor.execute(query, (section, skill_name, *selected_ids))
                q_row = cursor.fetchone()

                # If no unattempted left for this skill, DO NOT repeat here; move to next skill.
                if q_row:
                    q_dict = dict(q_row)
                    q_dict["smart_reason"] = sk["reason"]
                    selected_ids.add(q_dict["id"])
                    selected_questions.append(q_dict)

        # If still under limit, fill with any remaining UNATTEMPTED questions in the section
        if len(selected_questions) < limit:
            remaining = limit - len(selected_questions)
            placeholders = ",".join("?" * len(selected_ids)) if selected_ids else "''"
            fill_unattempted_query = f"""
                SELECT q.* FROM questions q
                LEFT JOIN attempts a ON q.id = a.question_id
                WHERE q.section = ? AND q.id NOT IN ({placeholders}) AND a.id IS NULL
                ORDER BY RANDOM()
                LIMIT ?
            """
            cursor.execute(fill_unattempted_query, (section, *selected_ids, remaining))
            for r in cursor.fetchall():
                rd = dict(r)
                rd["smart_reason"] = "Adaptive Practice Fill (Unattempted)"
                selected_ids.add(rd["id"])
                selected_questions.append(rd)

        # Only if the entire section has 0 unattempted questions left across all skills,
        # fall back to least-recently attempted questions to reach the limit.
        if len(selected_questions) < limit:
            remaining = limit - len(selected_questions)
            placeholders = ",".join("?" * len(selected_ids)) if selected_ids else "''"
            fill_attempted_query = f"""
                SELECT q.* FROM questions q
                LEFT JOIN attempts a ON q.id = a.question_id
                WHERE q.section = ? AND q.id NOT IN ({placeholders})
                GROUP BY q.id
                ORDER BY MAX(a.created_at) ASC, RANDOM()
                LIMIT ?
            """
            cursor.execute(fill_attempted_query, (section, *selected_ids, remaining))
            for r in cursor.fetchall():
                rd = dict(r)
                rd["smart_reason"] = "Oldest Practiced Review"
                selected_ids.add(rd["id"])
                selected_questions.append(rd)

        return [_format_question_dict(q) for q in selected_questions]


def get_daily_section_questions(section: str, limit: int = 10) -> List[Dict[str, Any]]:
    """Fetch daily practice questions using the intelligent Smart Questioning algorithm."""
    return get_smart_daily_questions(section=section, limit=limit)


def get_diagnostic_questions(section: str, per_skill: int = 1) -> Dict[str, Any]:
    """
    Select 1-2 questions from each and every unique skill in Math or Reading & Writing.
    This creates an authentic diagnostic assessment to map student competence across all topics.
    """
    from question_service import _format_question_dict
    per_skill = max(1, min(per_skill, 3))
    
    with get_connection() as conn:
        cursor = conn.cursor()
        
        # 1. Fetch all distinct skills for this section
        cursor.execute(
            """
            SELECT DISTINCT domain, skill 
            FROM questions 
            WHERE section = ? 
            ORDER BY domain, skill
            """,
            (section,),
        )
        skills_list = [dict(r) for r in cursor.fetchall()]
        
        selected_questions = []
        for idx, s in enumerate(skills_list, 1):
            s_name = s["skill"]
            
            # Prefer unattempted questions
            cursor.execute(
                """
                SELECT q.* FROM questions q
                LEFT JOIN attempts a ON q.id = a.question_id
                WHERE q.section = ? AND TRIM(q.skill) = TRIM(?) AND a.id IS NULL
                ORDER BY RANDOM()
                LIMIT ?
                """,
                (section, s_name, per_skill),
            )
            q_rows = [dict(r) for r in cursor.fetchall()]
            
            # If not enough unattempted, fill with any questions for this skill
            if len(q_rows) < per_skill:
                remaining = per_skill - len(q_rows)
                existing_ids = [r["id"] for r in q_rows]
                placeholders = ",".join("?" * len(existing_ids)) if existing_ids else "''"
                cursor.execute(
                    f"""
                    SELECT * FROM questions
                    WHERE section = ? AND TRIM(skill) = TRIM(?) AND id NOT IN ({placeholders})
                    ORDER BY RANDOM()
                    LIMIT ?
                    """,
                    (section, s_name, *existing_ids, remaining),
                )
                q_rows.extend([dict(r) for r in cursor.fetchall()])

            for q in q_rows:
                fmt_q = _format_question_dict(q)
                fmt_q["diagnostic_skill_index"] = idx
                fmt_q["diagnostic_total_skills"] = len(skills_list)
                fmt_q["diagnostic_skill"] = s_name
                fmt_q["diagnostic_domain"] = s["domain"]
                selected_questions.append(fmt_q)

        return {
            "section": section,
            "total_skills": len(skills_list),
            "per_skill": per_skill,
            "total_questions": len(selected_questions),
            "skills": [s["skill"] for s in skills_list],
            "questions": selected_questions,
        }


def get_skill_competency_map() -> Dict[str, Any]:
    """
    Returns full visual competency map for all Math and Reading & Writing skills.
    Categorizes each skill as:
    - Mastered (acc >= 85%)
    - Proficient (acc >= 70%)
    - Developing (acc >= 50%)
    - Critical Weakness (acc < 50% with attempts)
    - Unassessed (0 attempts)
    """
    with get_connection() as conn:
        cursor = conn.cursor()

        cursor.execute(
            """
            SELECT 
                q.section, q.domain, q.skill,
                COUNT(q.id) as total_questions,
                COUNT(DISTINCT a.question_id) as attempted_questions,
                COUNT(a.id) as total_attempts,
                SUM(CASE WHEN a.is_correct THEN 1 ELSE 0 END) as correct_attempts,
                AVG(a.time_spent_seconds) as avg_time
            FROM questions q
            LEFT JOIN attempts a ON q.id = a.question_id
            GROUP BY q.section, q.domain, q.skill
            ORDER BY q.section, q.domain, q.skill
            """
        )
        rows = cursor.fetchall()

        math_map: Dict[str, List[Dict[str, Any]]] = {}
        rw_map: Dict[str, List[Dict[str, Any]]] = {}
        all_skills = []

        total_skills_count = len(rows)
        assessed_skills_count = 0
        mastered_skills_count = 0
        weak_skills_count = 0

        for r in rows:
            sec = r["section"]
            dom = r["domain"]
            skill = r["skill"]
            total_q = r["total_questions"]
            att_q = r["attempted_questions"] or 0
            tot_att = r["total_attempts"] or 0
            corr_att = r["correct_attempts"] or 0
            avg_sec = round(r["avg_time"] or 0.0, 1) if tot_att > 0 else None
            acc = round((corr_att / tot_att) * 100, 1) if tot_att > 0 else None

            target_speed = 71.0 if sec == "Math" else 64.0

            if tot_att == 0:
                level = "unassessed"
                badge = "⚪ Unassessed"
                label = "Not Assessed"
                color = "slate"
            elif acc >= 85.0:
                level = "mastered"
                badge = "🟢 Mastered"
                label = "Mastered"
                color = "emerald"
                assessed_skills_count += 1
                mastered_skills_count += 1
            elif acc >= 70.0:
                level = "proficient"
                badge = "🔵 Proficient"
                label = "Proficient"
                color = "blue"
                assessed_skills_count += 1
            elif acc >= 50.0:
                level = "developing"
                badge = "🟡 Developing"
                label = "Developing"
                color = "amber"
                assessed_skills_count += 1
            else:
                level = "critical"
                badge = "🔴 Critical Trap"
                label = "Needs Focus"
                color = "rose"
                assessed_skills_count += 1
                weak_skills_count += 1

            skill_entry = {
                "section": sec,
                "domain": dom,
                "skill": skill,
                "total_questions": total_q,
                "attempted_questions": att_q,
                "attempts": tot_att,
                "correct": corr_att,
                "accuracy": acc,
                "avg_speed": avg_sec,
                "target_speed": target_speed,
                "level": level,
                "status": level,
                "badge": badge,
                "label": label,
                "color": color,
            }

            all_skills.append(skill_entry)
            if sec == "Math":
                math_map.setdefault(dom, []).append(skill_entry)
            else:
                rw_map.setdefault(dom, []).append(skill_entry)

        # Build domains list grouped by section & domain
        domains = []
        for dom_name, skl_list in math_map.items():
            domains.append({
                "domain": dom_name,
                "section": "Math",
                "skills": skl_list,
            })
        for dom_name, skl_list in rw_map.items():
            domains.append({
                "domain": dom_name,
                "section": "Reading and Writing",
                "skills": skl_list,
            })

        counts = {
            "mastered": sum(1 for s in all_skills if s["level"] == "mastered"),
            "proficient": sum(1 for s in all_skills if s["level"] == "proficient"),
            "developing": sum(1 for s in all_skills if s["level"] == "developing"),
            "critical": sum(1 for s in all_skills if s["level"] == "critical"),
            "unassessed": sum(1 for s in all_skills if s["level"] == "unassessed"),
        }

        return {
            "total_skills": total_skills_count,
            "mastered": counts["mastered"],
            "proficient": counts["proficient"],
            "developing": counts["developing"],
            "critical": counts["critical"],
            "unassessed": counts["unassessed"],
            "domains": domains,
            "summary": {
                "total_skills": total_skills_count,
                "assessed_skills": assessed_skills_count,
                "mastered_skills": mastered_skills_count,
                "weak_skills": weak_skills_count,
                "unassessed_skills": total_skills_count - assessed_skills_count,
                "coverage_percent": round((assessed_skills_count / total_skills_count) * 100, 1) if total_skills_count > 0 else 0,
            },
            "math": math_map,
            "english": rw_map,
            "all_skills": all_skills,
        }


def save_mistake_diagnosis(
    question_id: str,
    diagnosis: Dict[str, Any],
    student_choice: Optional[str] = None,
    time_spent_seconds: Optional[float] = None,
    timing_telemetry: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Persist Dalil AI mistake diagnosis into mistake_bank and chronological mistake_diagnoses table,
    including detailed timing telemetry and pacing critiques.
    """
    now_iso = datetime.now(timezone.utc).isoformat()
    next_date = (date.today() + timedelta(days=1)).isoformat()

    summary = diagnosis.get("summary", "")
    severity = diagnosis.get("severity", "Moderate")
    error_cat = diagnosis.get("error_category", "conceptual")
    is_conceptual = 1 if diagnosis.get("is_conceptual", False) else 0
    concept_name = diagnosis.get("concept_name", "")
    actionable_fix = diagnosis.get("actionable_fix", "")
    pacing_critique = diagnosis.get("pacing_critique", "")

    first_action_sec = None
    first_typed_sec = None
    choice_sw = 0
    pacing_flg = "optimal"
    timing_json_str = None
    pacing_summ = ""

    if timing_telemetry and isinstance(timing_telemetry, dict):
        if time_spent_seconds is None or time_spent_seconds == 0:
            time_spent_seconds = timing_telemetry.get("total_time_seconds")
        first_action_sec = timing_telemetry.get("first_action_seconds")
        first_typed_sec = timing_telemetry.get("first_typed_seconds")
        try:
            choice_sw = int(timing_telemetry.get("choice_switches") or 0)
        except (TypeError, ValueError):
            choice_sw = 0
        pacing_flg = timing_telemetry.get("pacing_flag") or ("rushed" if (time_spent_seconds or 0) < 20 else "optimal")
        pacing_summ = timing_telemetry.get("summary_text") or ""
        try:
            timing_json_str = json.dumps(timing_telemetry)
        except Exception:
            timing_json_str = None

    # Format tag for display (e.g. "Conceptual: Quad Formula" or "SAT Trap")
    if is_conceptual and concept_name and concept_name != "N/A":
        tag = f"Conceptual: {concept_name[:25]}"
    elif error_cat == "pacing":
        tag = "Pacing Shortage"
    elif error_cat == "misread":
        tag = "Misread Prompt"
    elif error_cat == "trap":
        tag = "Distractor Trap"
    elif error_cat == "calculation":
        tag = "Calculation Slip"
    else:
        tag = "Needs Review"

    with get_connection() as conn:
        cursor = conn.cursor()

        # 1. Update or Insert into mistake_bank
        cursor.execute(
            """
            INSERT INTO mistake_bank (
                question_id, incorrect_count, mastered, repetition_level,
                interval_days, next_review_date, error_tag, last_attempt_at,
                ai_diagnosis_summary, ai_severity, ai_error_type,
                ai_concept_details, ai_actionable_fix, ai_diagnosed_at,
                time_spent_seconds, first_action_seconds, first_typed_seconds,
                choice_switches, pacing_flag, timing_telemetry_json,
                pacing_summary, pacing_critique
            ) VALUES (?, 1, 0, 0, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(question_id) DO UPDATE SET
                ai_diagnosis_summary = excluded.ai_diagnosis_summary,
                ai_severity = excluded.ai_severity,
                ai_error_type = excluded.ai_error_type,
                ai_concept_details = excluded.ai_concept_details,
                ai_actionable_fix = excluded.ai_actionable_fix,
                ai_diagnosed_at = excluded.ai_diagnosed_at,
                error_tag = excluded.error_tag,
                last_attempt_at = excluded.last_attempt_at,
                time_spent_seconds = COALESCE(excluded.time_spent_seconds, mistake_bank.time_spent_seconds),
                first_action_seconds = COALESCE(excluded.first_action_seconds, mistake_bank.first_action_seconds),
                first_typed_seconds = COALESCE(excluded.first_typed_seconds, mistake_bank.first_typed_seconds),
                choice_switches = COALESCE(excluded.choice_switches, mistake_bank.choice_switches),
                pacing_flag = COALESCE(excluded.pacing_flag, mistake_bank.pacing_flag),
                timing_telemetry_json = COALESCE(excluded.timing_telemetry_json, mistake_bank.timing_telemetry_json),
                pacing_summary = COALESCE(excluded.pacing_summary, mistake_bank.pacing_summary),
                pacing_critique = COALESCE(excluded.pacing_critique, mistake_bank.pacing_critique)
            """,
            (
                question_id,
                next_date,
                tag,
                now_iso,
                summary,
                severity,
                error_cat,
                concept_name,
                actionable_fix,
                now_iso,
                time_spent_seconds,
                first_action_sec,
                first_typed_sec,
                choice_sw,
                pacing_flg,
                timing_json_str,
                pacing_summ,
                pacing_critique,
            ),
        )

        # 2. Insert into chronological mistake_diagnoses log table
        cursor.execute(
            """
            INSERT INTO mistake_diagnoses (
                question_id, error_category, severity, is_conceptual,
                concept_name, summary, actionable_fix, student_choice,
                time_spent_seconds, first_action_seconds, pacing_flag,
                timing_telemetry_json, pacing_critique, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                question_id,
                error_cat,
                severity,
                is_conceptual,
                concept_name,
                summary,
                actionable_fix,
                student_choice or "",
                time_spent_seconds or 0.0,
                first_action_sec,
                pacing_flg,
                timing_json_str,
                pacing_critique,
                now_iso,
            ),
        )
        diag_id = cursor.lastrowid
        conn.commit()

    # 3. Append to JSONL log file for user data durability
    try:
        data_dir = Path(__file__).parent / "user_data"
        data_dir.mkdir(parents=True, exist_ok=True)
        log_path = data_dir / "mistake_diagnoses.jsonl"
        with open(log_path, "a", encoding="utf-8") as f:
            f.write(
                json.dumps(
                    {
                        "id": diag_id,
                        "question_id": question_id,
                        "error_category": error_cat,
                        "severity": severity,
                        "is_conceptual": bool(is_conceptual),
                        "concept_name": concept_name,
                        "summary": summary,
                        "actionable_fix": actionable_fix,
                        "student_choice": student_choice or "",
                        "time_spent_seconds": time_spent_seconds or 0.0,
                        "first_action_seconds": first_action_sec,
                        "pacing_flag": pacing_flg,
                        "pacing_critique": pacing_critique,
                        "timing_telemetry": timing_telemetry,
                        "created_at": now_iso,
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )
    except Exception as e:
        print(f"Warning: Failed to append mistake diagnosis JSON log: {e}")

    return {
        "status": "saved",
        "diagnosis_id": diag_id,
        "question_id": question_id,
        "severity": severity,
        "error_category": error_cat,
        "is_conceptual": bool(is_conceptual),
        "concept_name": concept_name,
        "summary": summary,
        "actionable_fix": actionable_fix,
        "error_tag": tag,
    }


def get_mistake_diagnostics_analytics(
    section: Optional[str] = None,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Aggregate AI-diagnosed mistakes across root cause categories (conceptual, pacing, misread, trap, calc),
    severity levels (Critical, Moderate, Minor), and top conceptual deficit areas.
    Supports optional date range filtering.
    """
    with get_connection() as conn:
        cursor = conn.cursor()

        where_clauses = []
        params: List[Any] = []
        join_clause = "JOIN questions q ON md.question_id = q.id"

        if section and section != "All":
            where_clauses.append("q.section = ?")
            params.append(section)
        if start_date:
            where_clauses.append("DATE(md.created_at, 'localtime') >= ?")
            params.append(start_date)
        if end_date:
            where_clauses.append("DATE(md.created_at, 'localtime') <= ?")
            params.append(end_date)

        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
        base_from = f"FROM mistake_diagnoses md {join_clause} {where_sql}"

        # 1. Total diagnoses count
        cursor.execute(f"SELECT COUNT(*) as total {base_from}", params)
        total_diagnosed = cursor.fetchone()["total"] or 0

        # 2. Error category distribution
        cursor.execute(
            f"""
            SELECT md.error_category, COUNT(*) as count 
            {base_from}
            GROUP BY md.error_category
            ORDER BY count DESC
            """,
            params,
        )
        cat_rows = cursor.fetchall()
        category_counts = {r["error_category"]: r["count"] for r in cat_rows}

        # 3. Severity distribution
        cursor.execute(
            f"""
            SELECT md.severity, COUNT(*) as count 
            {base_from}
            GROUP BY md.severity
            ORDER BY count DESC
            """,
            params,
        )
        sev_rows = cursor.fetchall()
        severity_counts = {r["severity"]: r["count"] for r in sev_rows}

        # 4. Top conceptual deficits
        concept_where = list(where_clauses)
        concept_where.append("md.is_conceptual = 1 AND md.concept_name != '' AND md.concept_name != 'N/A'")
        concept_sql = f"WHERE {' AND '.join(concept_where)}"
        cursor.execute(
            f"""
            SELECT md.concept_name, COUNT(*) as count 
            FROM mistake_diagnoses md {join_clause}
            {concept_sql}
            GROUP BY md.concept_name
            ORDER BY count DESC
            LIMIT 8
            """,
            params,
        )
        concept_rows = cursor.fetchall()
        top_concepts = [{"concept": r["concept_name"], "count": r["count"]} for r in concept_rows]

        # 5. Recent diagnosed mistakes list
        cursor.execute(
            f"""
            SELECT 
                md.id, md.question_id, md.error_category, md.severity,
                md.is_conceptual, md.concept_name, md.summary,
                md.actionable_fix, md.created_at,
                q.section, q.domain, q.skill, q.difficulty
            FROM mistake_diagnoses md
            JOIN questions q ON md.question_id = q.id
            {where_sql}
            ORDER BY md.created_at DESC
            LIMIT 10
            """,
            params,
        )
        recent_diags = [dict(r) for r in cursor.fetchall()]

        return {
            "total_diagnosed": total_diagnosed,
            "category_distribution": {
                "conceptual": category_counts.get("conceptual", 0),
                "pacing": category_counts.get("pacing", 0),
                "misread": category_counts.get("misread", 0),
                "trap": category_counts.get("trap", 0),
                "calculation": category_counts.get("calculation", 0),
            },
            "severity_distribution": {
                "critical": severity_counts.get("Critical", 0),
                "moderate": severity_counts.get("Moderate", 0),
                "minor": severity_counts.get("Minor", 0),
            },
            "top_concepts": top_concepts,
            "recent_diagnoses": recent_diags,
        }


def append_mistake_conversation(
    question_id: str,
    role: str,
    text: str,
    desmos_expressions: Optional[List[str]] = None,
    desmos_state: Optional[Dict[str, Any]] = None,
    user_choice: Optional[str] = None,
) -> None:
    """Append a Q&A message to mistake_bank.conversation_history_json and update Desmos / choice state."""
    now_iso = datetime.now(timezone.utc).isoformat()
    entry = {"role": role, "text": (text or "")[:4000], "timestamp": now_iso}

    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT conversation_history_json, desmos_expressions_json, desmos_state_json, user_choice
            FROM mistake_bank WHERE question_id = ?
            """,
            (question_id,),
        )
        row = cursor.fetchone()
        if not row:
            # No mistake on file (e.g. pure hint request): do NOT invent one.
            # Conversation history is only meaningful attached to real mistakes.
            next_date = (date.today() + timedelta(days=1)).isoformat()
            hist = [entry]
            cursor.execute(
                """
                INSERT INTO mistake_bank (
                    question_id, incorrect_count, mastered, repetition_level,
                    interval_days, next_review_date, error_tag, last_attempt_at,
                    user_choice, desmos_state_json, desmos_expressions_json,
                    conversation_history_json
                ) VALUES (?, 1, 0, 0, 1, ?, 'Needs Review', ?, ?, ?, ?, ?)
                """,
                (
                    question_id,
                    next_date,
                    now_iso,
                    user_choice,
                    json.dumps(desmos_state) if desmos_state else None,
                    json.dumps(desmos_expressions) if desmos_expressions else None,
                    json.dumps(hist),
                ),
            )
            conn.commit()
            return None

        hist = []
        if row["conversation_history_json"]:
            try:
                hist = json.loads(row["conversation_history_json"])
            except Exception:
                hist = []
        hist.append(entry)
        if len(hist) > 30:
            hist = hist[-30:]

        desmos_expr_str = json.dumps(desmos_expressions) if desmos_expressions else row["desmos_expressions_json"]
        desmos_state_str = json.dumps(desmos_state) if desmos_state else row["desmos_state_json"]
        choice_val = user_choice or row["user_choice"]

        cursor.execute(
            """
            UPDATE mistake_bank
            SET conversation_history_json = ?,
                desmos_expressions_json = COALESCE(?, desmos_expressions_json),
                desmos_state_json = COALESCE(?, desmos_state_json),
                user_choice = COALESCE(?, user_choice)
            WHERE question_id = ?
            """,
            (json.dumps(hist), desmos_expr_str, desmos_state_str, choice_val, question_id),
        )
        conn.commit()


def get_mistake_details(question_id: str) -> Optional[Dict[str, Any]]:
    """Get complete stored state for a mistake: question info, past choice, Desmos work, diagnosis, and chat history."""
    from question_service import get_question_by_id
    q = get_question_by_id(question_id)
    if not q:
        return None

    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM mistake_bank WHERE question_id = ?", (question_id,))
        row = cursor.fetchone()
        if not row:
            return q

        m = dict(row)
        for json_key in ["desmos_state_json", "desmos_expressions_json", "conversation_history_json", "timing_telemetry_json"]:
            raw = m.get(json_key)
            out_key = json_key.replace("_json", "")
            if raw and isinstance(raw, str):
                try:
                    m[out_key] = json.loads(raw)
                except Exception:
                    m[out_key] = [] if "expressions" in json_key or "history" in json_key else {}
            else:
                m[out_key] = [] if "expressions" in json_key or "history" in json_key else {}

        # SM-2 intervals schedule: 1 -> 3 -> 7 -> 14 -> 30
        lvl = m.get("repetition_level") or 0
        stages = ["Day 1", "Day 3", "Day 7", "Day 14", "Day 30", "Mastered"]
        m["stage_name"] = stages[min(lvl, len(stages) - 1)] if not m.get("mastered") else "Mastered"

        today_dt = date.today()
        nxt = m.get("next_review_date")
        if nxt:
            try:
                nxt_dt = date.fromisoformat(str(nxt)[:10])
                m["is_due_today"] = nxt_dt <= today_dt
                m["days_until_due"] = (nxt_dt - today_dt).days
            except Exception:
                m["is_due_today"] = True
                m["days_until_due"] = 0
        else:
            m["is_due_today"] = True
            m["days_until_due"] = 0

        # Merge mistake fields into formatted question dict
        q.update(m)
        q["id"] = question_id
        return q


def get_spaced_repetition_stats(section: Optional[str] = None) -> Dict[str, int]:
    """Get counts for active, due today, scheduled, and mastered mistakes."""
    with get_connection() as conn:
        cursor = conn.cursor()
        today_str = date.today().isoformat()
        sec_clause = ""
        params = []
        if section and section != "All":
            sec_clause = "JOIN questions q ON m.question_id = q.id WHERE q.section = ? AND"
            params = [section]
        else:
            sec_clause = "WHERE"

        cursor.execute(f"SELECT COUNT(*) as cnt FROM mistake_bank m {sec_clause} m.mastered = 0", params)
        total_active = cursor.fetchone()["cnt"]

        cursor.execute(
            f"SELECT COUNT(*) as cnt FROM mistake_bank m {sec_clause} m.mastered = 0 AND (m.next_review_date IS NULL OR date(m.next_review_date) <= date(?))",
            params + [today_str],
        )
        due_today = cursor.fetchone()["cnt"]

        cursor.execute(
            f"SELECT COUNT(*) as cnt FROM mistake_bank m {sec_clause} m.mastered = 0 AND date(m.next_review_date) > date(?)",
            params + [today_str],
        )
        scheduled = cursor.fetchone()["cnt"]

        cursor.execute(f"SELECT COUNT(*) as cnt FROM mistake_bank m {sec_clause} m.mastered = 1", params)
        mastered = cursor.fetchone()["cnt"]

        return {
            "total_active": total_active,
            "due_today": due_today,
            "scheduled": scheduled,
            "mastered": mastered,
        }


def get_error_review_list(
    section: Optional[str] = None,
    sort: str = "wrong",
    include_mastered: bool = True,
) -> List[Dict[str, Any]]:
    """
    Build the Errors Mode roster: every question answered incorrectly at least once,
    enriched with per-question attempt statistics.

    Returned per question:
      total_attempts / right_count / wrong_count / accuracy
      last_*        -> most recent attempt of ANY kind
      last_wrong_*  -> most recent INCORRECT attempt ("the last time you got it wrong")
      error_tag / mastered / repetition_level / next_review_date (from mistake bank)

    sort: "wrong" (most missed first) | "recent" | "accuracy" | "time" | "section"
    """
    from question_service import _format_question_dict

    with get_connection() as conn:
        cursor = conn.cursor()

        # 1. Aggregate REAL attempts (>=1 answered mistake). Blank / timeout-only
        #    rows are excluded so phantom submissions never enter the roster.
        cursor.execute(
            """
            SELECT question_id,
                   COUNT(*) AS total_attempts,
                   SUM(CASE WHEN is_correct THEN 1 ELSE 0 END) AS right_count,
                   SUM(CASE WHEN is_correct THEN 0 ELSE 1 END) AS wrong_count
            FROM attempts
            WHERE selected_answer IS NOT NULL AND TRIM(selected_answer) != ''
            GROUP BY question_id
            HAVING SUM(CASE WHEN is_correct THEN 0 ELSE 1 END) > 0
            """
        )
        stats = {r["question_id"]: dict(r) for r in cursor.fetchall()}
        if not stats:
            return []

        qids = list(stats.keys())
        ph = ",".join("?" * len(qids))

        # 2. Latest attempt of any kind (id is autoincrement => MAX(id) is newest)
        cursor.execute(
            f"""
            SELECT a.* FROM attempts a
            JOIN (SELECT question_id, MAX(id) AS mid FROM attempts
                  WHERE question_id IN ({ph}) GROUP BY question_id) m ON a.id = m.mid
            """,
            qids,
        )
        last_any = {r["question_id"]: dict(r) for r in cursor.fetchall()}

        # 3. Latest INCORRECT attempt per question
        cursor.execute(
            f"""
            SELECT a.* FROM attempts a
            JOIN (SELECT question_id, MAX(id) AS mid FROM attempts
                  WHERE is_correct = 0 AND question_id IN ({ph})
                  GROUP BY question_id) m ON a.id = m.mid
            """,
            qids,
        )
        last_wrong = {r["question_id"]: dict(r) for r in cursor.fetchall()}

        # 4. Question bodies (optionally narrowed to one section)
        sec_clause = ""
        params: List[Any] = list(qids)
        if section and section != "All":
            sec_clause = " AND section = ?"
            params.append(section)
        cursor.execute(f"SELECT * FROM questions WHERE id IN ({ph}){sec_clause}", params)
        qrows = [dict(r) for r in cursor.fetchall()]

        # 5. Mistake-bank state
        cursor.execute(
            f"""SELECT question_id, error_tag, mastered, repetition_level,
                       next_review_date, incorrect_count
                FROM mistake_bank WHERE question_id IN ({ph})""",
            qids,
        )
        bank = {r["question_id"]: dict(r) for r in cursor.fetchall()}

    today = date.today()

    out: List[Dict[str, Any]] = []
    for qr in qrows:
        qid = qr["id"]
        st = stats.get(qid)
        if not st:
            continue

        b = bank.get(qid, {})
        mastered = bool(b.get("mastered"))
        if mastered and not include_mastered:
            continue

        total = int(st["total_attempts"] or 0)
        right = int(st["right_count"] or 0)
        wrong = int(st["wrong_count"] or 0)

        la = last_any.get(qid) or {}
        lw = last_wrong.get(qid) or {}

        item = _format_question_dict(qr)
        item.update(
            {
                "total_attempts": total,
                "right_count": right,
                "wrong_count": wrong,
                "accuracy": round((right / total) * 100) if total else 0,
                # most recent attempt overall
                "last_attempt_at": la.get("created_at"),
                "last_is_correct": bool(la.get("is_correct")) if la else None,
                "last_answer": la.get("selected_answer"),
                "last_time_seconds": la.get("time_spent_seconds"),
                "last_timed_out": bool(la.get("timed_out")) if la else None,
                # the last time you got it wrong
                "last_wrong_at": lw.get("created_at"),
                "last_wrong_answer": lw.get("selected_answer"),
                "last_wrong_time_seconds": lw.get("time_spent_seconds"),
                "last_wrong_timed_out": bool(lw.get("timed_out")) if lw else None,
                # spaced repetition state
                "error_tag": b.get("error_tag"),
                "mastered": mastered,
                "repetition_level": b.get("repetition_level"),
                "next_review_date": b.get("next_review_date"),
            }
        )

        nxt = b.get("next_review_date")
        try:
            nxt_dt = date.fromisoformat(str(nxt)[:10]) if nxt else None
        except ValueError:
            nxt_dt = None
        item["is_due"] = bool(nxt_dt) and nxt_dt <= today
        item["days_until_due"] = (nxt_dt - today).days if nxt_dt else None

        out.append(item)

    # ---- sorting -------------------------------------------------------
    def _recent(it: Dict[str, Any]) -> str:
        return it.get("last_attempt_at") or ""

    if sort == "recent":
        out.sort(key=_recent, reverse=True)
    elif sort == "accuracy":
        out.sort(key=lambda it: (it["accuracy"], -it["wrong_count"]))
    elif sort == "time":
        out.sort(key=lambda it: it.get("last_time_seconds") or 0, reverse=True)
    elif sort == "section":
        out.sort(
            key=lambda it: (
                it.get("section") or "",
                it.get("domain") or "",
                -it["wrong_count"],
            )
        )
    else:  # "wrong" — most missed first, ties broken by recency
        out.sort(key=lambda it: (it["wrong_count"], _recent(it)), reverse=True)

    return out


def get_error_review_stats() -> Dict[str, int]:
    """
    Counts for the Errors Mode header badges.

    Every metric here is scoped to REAL attempts only (a selected answer was
    actually given). Blank/timeout-only rows are excluded so the numbers reflect
    questions you genuinely got wrong, not phantom submissions.
    """
    with get_connection() as conn:
        cursor = conn.cursor()

        # "Missed" = distinct questions with >=1 real (non-blank) wrong answer.
        cursor.execute(
            """
            SELECT COUNT(*) AS cnt FROM (
                SELECT question_id FROM attempts
                WHERE selected_answer IS NOT NULL AND TRIM(selected_answer) != ''
                GROUP BY question_id
                HAVING SUM(CASE WHEN is_correct THEN 0 ELSE 1 END) > 0
            )
            """
        )
        questions_with_errors = int(cursor.fetchone()["cnt"] or 0)

        # Total real wrong answers logged.
        cursor.execute(
            """
            SELECT COUNT(*) AS cnt FROM attempts
            WHERE is_correct = 0
              AND selected_answer IS NOT NULL AND TRIM(selected_answer) != ''
            """
        )
        total_wrong_answers = int(cursor.fetchone()["cnt"] or 0)

        # "Never solved" = >=1 real wrong AND 0 real right.
        cursor.execute(
            """
            SELECT COUNT(*) AS cnt FROM (
                SELECT question_id FROM attempts
                WHERE selected_answer IS NOT NULL AND TRIM(selected_answer) != ''
                GROUP BY question_id
                HAVING SUM(CASE WHEN is_correct THEN 0 ELSE 1 END) > 0
                   AND SUM(CASE WHEN is_correct THEN 1 ELSE 0 END) = 0
            )
            """
        )
        never_solved = int(cursor.fetchone()["cnt"] or 0)

        # "Due for review" = un-mastered mistake_bank rows that (a) are actually
        # past their review date AND (b) trace back to at least one real wrong
        # answer — so blank/timeout-only rows never count as due.
        today_str = date.today().isoformat()
        cursor.execute(
            """
            SELECT COUNT(*) AS cnt FROM mistake_bank mb
            WHERE mb.mastered = 0
              AND (mb.next_review_date IS NULL OR date(mb.next_review_date) <= date(?))
              AND EXISTS (
                  SELECT 1 FROM attempts a
                  WHERE a.question_id = mb.question_id
                    AND a.is_correct = 0
                    AND a.selected_answer IS NOT NULL AND TRIM(a.selected_answer) != ''
              )
            """,
            (today_str,),
        )
        due_for_review = int(cursor.fetchone()["cnt"] or 0)

        # "Conquered" = has a real wrong answer AND a later real correct answer
        # (i.e. you missed it once but have since solved it).
        cursor.execute(
            """
            SELECT COUNT(*) AS cnt FROM (
                SELECT question_id,
                       SUM(CASE WHEN is_correct THEN 0 ELSE 1 END) AS wrong_ct,
                       SUM(CASE WHEN is_correct THEN 1 ELSE 0 END) AS right_ct
                FROM attempts
                WHERE selected_answer IS NOT NULL AND TRIM(selected_answer) != ''
                GROUP BY question_id
                HAVING wrong_ct > 0 AND right_ct > 0
            )
            """
        )
        conquered = int(cursor.fetchone()["cnt"] or 0)

        # "Never attempted" = questions in the bank with zero real attempts.
        cursor.execute(
            """
            SELECT COUNT(*) AS cnt FROM questions q
            WHERE NOT EXISTS (
                SELECT 1 FROM attempts a
                WHERE a.question_id = q.id
                  AND a.selected_answer IS NOT NULL AND TRIM(a.selected_answer) != ''
            )
            """
        )
        never_attempted = int(cursor.fetchone()["cnt"] or 0)

        return {
            "questions_with_errors": questions_with_errors,
            "total_wrong_answers": total_wrong_answers,
            "due_for_review": due_for_review,
            "never_solved": never_solved,
            "conquered": conquered,
            "never_attempted": never_attempted,
        }


def get_error_mode_analytics() -> Dict[str, Any]:
    """
    Errors Mode analytics — measures your recovery AFTER an error:
      summary              -> conquered / never solved / recurring counts, recovery
                              accuracy on re-attempts, average time saved vs last wrong
      domain_breakdown     -> where your errors live and how well you recover per domain
      weekly_trend         -> accuracy on re-solving errors, week over week
      recurring_wrong_answers -> distractors you keep picking (same wrong answer 2+ times)
      never_solved_domains -> hotspots you have never cracked
    """
    with get_connection() as conn:
        cursor = conn.cursor()

        # 1. Erred question set (>=1 REAL non-blank wrong attempt). Blank /
        #    timeout-only rows are excluded so phantom submissions never count.
        cursor.execute(
            """
            SELECT question_id,
                   MIN(CASE WHEN is_correct = 0 THEN id END) AS first_wrong_id,
                   MAX(id) AS last_attempt_id,
                   SUM(CASE WHEN is_correct THEN 1 ELSE 0 END) AS right_count,
                   SUM(CASE WHEN is_correct THEN 0 ELSE 1 END) AS wrong_count
            FROM attempts
            WHERE selected_answer IS NOT NULL AND TRIM(selected_answer) != ''
            GROUP BY question_id
            HAVING SUM(CASE WHEN is_correct THEN 0 ELSE 1 END) > 0
            """
        )
        erred = {r["question_id"]: dict(r) for r in cursor.fetchall()}
        if not erred:
            return {
                "summary": {
                    "erred_questions": 0, "conquered": 0, "fixed_recently": 0,
                    "never_solved": 0, "recurring": 0,
                    "recovery_attempts": 0, "recovery_accuracy": None,
                    "avg_time_saved_seconds": None,
                    "faster_count": 0, "slower_count": 0, "same_count": 0,
                },
                "domain_breakdown": [],
                "weekly_trend": [],
                "recurring_wrong_answers": [],
                "never_solved_domains": [],
            }

        qids = list(erred.keys())
        ph = ",".join("?" * len(qids))

        # 2. Latest attempt of any kind + latest INCORRECT attempt per question
        cursor.execute(
            f"""
            SELECT a.* FROM attempts a
            JOIN (SELECT question_id, MAX(id) AS mid FROM attempts
                  WHERE question_id IN ({ph}) GROUP BY question_id) m ON a.id = m.mid
            """,
            qids,
        )
        last_any = {r["question_id"]: dict(r) for r in cursor.fetchall()}

        cursor.execute(
            f"""
            SELECT a.* FROM attempts a
            JOIN (SELECT question_id, MAX(id) AS mid FROM attempts
                  WHERE is_correct = 0 AND question_id IN ({ph})
                  GROUP BY question_id) m ON a.id = m.mid
            """,
            qids,
        )
        last_wrong = {r["question_id"]: dict(r) for r in cursor.fetchall()}

        # 3. Post-error attempts ("recovery" attempts): everything after the first wrong one
        cursor.execute(
            f"""
            SELECT COUNT(*) AS n,
                   SUM(CASE WHEN a.is_correct THEN 1 ELSE 0 END) AS correct
            FROM attempts a
            JOIN (SELECT question_id, MIN(CASE WHEN is_correct = 0 THEN id END) AS fw
                  FROM attempts WHERE question_id IN ({ph})
                  GROUP BY question_id) e
              ON a.question_id = e.question_id AND a.id > e.fw
            """,
            qids,
        )
        rec = cursor.fetchone()
        recovery_n = int(rec["n"] or 0)
        recovery_correct = int(rec["correct"] or 0)

        # 4. Domain breakdown: error volume + recovery accuracy per section/domain
        cursor.execute(
            """
            WITH erred AS (
                SELECT question_id, MIN(CASE WHEN is_correct = 0 THEN id END) AS fw
                FROM attempts GROUP BY question_id
                HAVING SUM(CASE WHEN is_correct THEN 0 ELSE 1 END) > 0
            )
            SELECT COALESCE(NULLIF(a.section, ''), 'Unknown') AS section,
                   COALESCE(NULLIF(a.domain, ''), 'Unknown') AS domain,
                   COUNT(DISTINCT a.question_id) AS erred_questions,
                   SUM(CASE WHEN a.is_correct THEN 0 ELSE 1 END) AS wrong_total,
                   SUM(CASE WHEN a.id > e.fw THEN 1 ELSE 0 END) AS post_attempts,
                   SUM(CASE WHEN a.id > e.fw AND a.is_correct THEN 1 ELSE 0 END) AS post_correct
            FROM attempts a
            JOIN erred e ON a.question_id = e.question_id
            GROUP BY section, domain
            """
        )
        domain_breakdown: List[Dict[str, Any]] = []
        for r in cursor.fetchall():
            d = dict(r)
            pa = int(d["post_attempts"] or 0)
            d["erred_questions"] = int(d["erred_questions"] or 0)
            d["wrong_total"] = int(d["wrong_total"] or 0)
            d["recovery_attempts"] = pa
            d["recovery_accuracy"] = round(int(d["post_correct"] or 0) / pa * 100) if pa else None
            domain_breakdown.append(d)
        domain_breakdown.sort(key=lambda x: x["wrong_total"], reverse=True)

        # 5. Weekly trend of accuracy on re-solved errors (last 12 weeks, oldest first)
        cursor.execute(
            """
            WITH erred AS (
                SELECT question_id, MIN(CASE WHEN is_correct = 0 THEN id END) AS fw
                FROM attempts GROUP BY question_id
                HAVING SUM(CASE WHEN is_correct THEN 0 ELSE 1 END) > 0
            )
            SELECT date(a.created_at,
                        '-' || ((CAST(strftime('%w', a.created_at) AS INTEGER) + 6) % 7) || ' days'
                       ) AS week_start,
                   COUNT(*) AS attempts,
                   SUM(CASE WHEN a.is_correct THEN 1 ELSE 0 END) AS correct
            FROM attempts a
            JOIN erred e ON a.question_id = e.question_id
            WHERE a.id > e.fw
            GROUP BY week_start
            ORDER BY week_start DESC
            LIMIT 12
            """
        )
        weekly_trend: List[Dict[str, Any]] = []
        for r in reversed([dict(x) for x in cursor.fetchall()]):
            n = int(r["attempts"])
            c = int(r["correct"] or 0)
            weekly_trend.append(
                {
                    "week_start": r["week_start"],
                    "attempts": n,
                    "correct": c,
                    "accuracy": round(c / n * 100) if n else 0,
                }
            )

        # 6. Recurring wrong answers: same wrong choice picked 2+ times on one question
        cursor.execute(
            f"""
            SELECT question_id, UPPER(TRIM(selected_answer)) AS wrong_answer,
                   COUNT(*) AS times_chosen
            FROM attempts
            WHERE is_correct = 0 AND selected_answer IS NOT NULL AND TRIM(selected_answer) != ''
              AND question_id IN ({ph})
            GROUP BY question_id, wrong_answer
            HAVING COUNT(*) >= 2
            """,
            qids,
        )
        best_wrong: Dict[str, Dict[str, Any]] = {}
        for r in cursor.fetchall():
            cur = best_wrong.get(r["question_id"])
            if cur is None or r["times_chosen"] > cur["times_chosen"]:
                best_wrong[r["question_id"]] = dict(r)

        recurring_wrong_answers: List[Dict[str, Any]] = []
        if best_wrong:
            bq = list(best_wrong.keys())
            ph2 = ",".join("?" * len(bq))
            cursor.execute(
                f"SELECT id, section, domain, skill FROM questions WHERE id IN ({ph2})", bq
            )
            meta = {r["id"]: dict(r) for r in cursor.fetchall()}
            for qid, b in best_wrong.items():
                m = meta.get(qid, {})
                recurring_wrong_answers.append(
                    {
                        "question_id": qid,
                        "section": m.get("section"),
                        "domain": m.get("domain"),
                        "skill": m.get("skill"),
                        "wrong_answer": b["wrong_answer"],
                        "times_chosen": int(b["times_chosen"]),
                        "total_wrong": int(erred[qid]["wrong_count"]),
                    }
                )
            recurring_wrong_answers.sort(
                key=lambda x: (x["times_chosen"], x["total_wrong"]), reverse=True
            )
            recurring_wrong_answers = recurring_wrong_answers[:10]

        # 7. Never-solved hotspots by domain
        cursor.execute(
            """
            SELECT COALESCE(NULLIF(q.section, ''), 'Unknown') AS section,
                   COALESCE(NULLIF(q.domain, ''), 'Unknown') AS domain,
                   COUNT(*) AS question_count
            FROM questions q
            JOIN (SELECT question_id FROM attempts
                  WHERE selected_answer IS NOT NULL AND TRIM(selected_answer) != ''
                  GROUP BY question_id
                  HAVING SUM(CASE WHEN is_correct THEN 1 ELSE 0 END) = 0
                     AND SUM(CASE WHEN is_correct THEN 0 ELSE 1 END) > 0) ns
              ON q.id = ns.question_id
            GROUP BY section, domain
            ORDER BY question_count DESC
            LIMIT 8
            """
        )
        never_solved_domains = [
            {
                "section": r["section"],
                "domain": r["domain"],
                "question_count": int(r["question_count"]),
            }
            for r in cursor.fetchall()
        ]

    # 8. Headline numbers
    conquered = 0
    never_solved = 0
    recurring = 0
    faster = slower = same = 0
    saved_total = 0.0
    saved_n = 0
    cutoff = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
    fixed_recently = 0

    for qid, q in erred.items():
        if int(q["right_count"] or 0) == 0:
            never_solved += 1
        if int(q["wrong_count"] or 0) >= 2:
            recurring += 1

        la = last_any.get(qid)
        lw = last_wrong.get(qid)
        if la and la.get("is_correct"):
            conquered += 1
            if (la.get("created_at") or "") >= cutoff:
                fixed_recently += 1
        if la and lw and la["id"] > lw["id"]:
            d = float(lw.get("time_spent_seconds") or 0) - float(la.get("time_spent_seconds") or 0)
            saved_total += d
            saved_n += 1
            if d > 0.5:
                faster += 1
            elif d < -0.5:
                slower += 1
            else:
                same += 1

    return {
        "summary": {
            "erred_questions": len(erred),
            "conquered": conquered,
            "fixed_recently": fixed_recently,
            "never_solved": never_solved,
            "recurring": recurring,
            "recovery_attempts": recovery_n,
            "recovery_accuracy": round(recovery_correct / recovery_n * 100) if recovery_n else None,
            "avg_time_saved_seconds": round(saved_total / saved_n) if saved_n else None,
            "faster_count": faster,
            "slower_count": slower,
            "same_count": same,
        },
        "domain_breakdown": domain_breakdown[:12],
        "weekly_trend": weekly_trend,
        "recurring_wrong_answers": recurring_wrong_answers,
        "never_solved_domains": never_solved_domains,
    }


def _is_bluebook_answer_correct(user_ans: Optional[str], correct_answers: List[str]) -> bool:
    """Evaluate whether a student response is correct, handling MCQ and SPR equivalents."""
    if not user_ans or not str(user_ans).strip():
        return False
    u = str(user_ans).strip().upper()
    corr = [str(c).strip().upper() for c in (correct_answers or [])]
    if u in corr:
        return True

    import math
    from fractions import Fraction

    def _parse_num(val: str) -> Optional[float]:
        v = val.strip().replace(" ", "")
        try:
            if "/" in v:
                parts = v.split("/")
                if len(parts) != 2 or not parts[0] or not parts[1]:
                    return None
                try:
                    num = float(Fraction(parts[0]) / Fraction(parts[1]))
                except (ValueError, ZeroDivisionError):
                    den = float(parts[1])
                    if den == 0:
                        return None
                    num = float(parts[0]) / den
            else:
                num = float(v)
            return num if math.isfinite(num) else None
        except Exception:
            return None

    u_num = _parse_num(u)
    if u_num is not None:
        for c in corr:
            c_num = _parse_num(c)
            if c_num is None:
                continue
            if math.isclose(u_num, c_num, rel_tol=1e-4, abs_tol=1e-6):
                return True
            # Allow standard SAT 3-decimal rounding for non-terminating values (e.g. 0.333 for 1/3)
            if abs(c_num) >= 0.01 and round(u_num, 3) == round(c_num, 3):
                return True
    return False


def generate_bluebook_session(rw_modules: int = 1, math_modules: int = 1) -> Dict[str, Any]:
    """
    Generate an authentic Digital SAT Bluebook Practice Session.
    
    Structure:
    - Reading and Writing: 27 questions per module, 32 minutes (1920s)
      Domain Blueprint per module:
      - Craft and Structure: 7
      - Information and Ideas: 7
      - Standard English Conventions: 7
      - Expression of Ideas: 6
    - Math: 22 questions per module, 35 minutes (2100s)
      Domain Blueprint per module:
      - Algebra: 7
      - Advanced Math: 7
      - Problem-Solving and Data Analysis: 4
      - Geometry and Trigonometry: 4
      Mix: authentic ~5-6 SPR questions, ~16-17 MCQ questions.
    
    Guarantees:
    - Only Hard difficulty questions from dataset.
    - Strictly prioritizes unattempted questions to avoid repetition.
    - Zero duplicate questions across modules in the session.
    - Correct answers and rationales are removed from the client payload so they cannot be inspected.
    """
    import uuid
    from question_service import _format_question_dict

    rw_modules = max(0, min(int(rw_modules), 2))
    math_modules = max(0, min(int(math_modules), 2))
    if rw_modules == 0 and math_modules == 0:
        math_modules = 1

    session_id = f"bb_{uuid.uuid4().hex[:12]}"
    used_ids: set = set()
    modules_list: List[Dict[str, Any]] = []

    with get_connection() as conn:
        cursor = conn.cursor()

        # Helper to query questions by domain strictly prioritizing unattempted questions
        def _pick_domain_questions(section: str, domain: str, count: int, prefer_spr: Optional[bool] = None) -> List[Dict[str, Any]]:
            selected = []
            spr_filter = ""
            if prefer_spr is True:
                spr_filter = "AND LOWER(q.question_type) = 'spr'"
            elif prefer_spr is False:
                spr_filter = "AND LOWER(q.question_type) != 'spr'"

            # 1. Unattempted questions matching domain and SPR/MCQ preference
            if used_ids:
                ph = ",".join("?" * len(used_ids))
                sql = f"""
                    SELECT q.* FROM questions q
                    LEFT JOIN attempts a ON q.id = a.question_id
                    WHERE q.section = ? AND q.domain = ? AND q.difficulty = 'Hard' {spr_filter}
                      AND q.id NOT IN ({ph}) AND a.id IS NULL
                    ORDER BY RANDOM() LIMIT ?
                """
                cursor.execute(sql, (section, domain, *used_ids, count))
            else:
                sql = f"""
                    SELECT q.* FROM questions q
                    LEFT JOIN attempts a ON q.id = a.question_id
                    WHERE q.section = ? AND q.domain = ? AND q.difficulty = 'Hard' {spr_filter}
                      AND a.id IS NULL
                    ORDER BY RANDOM() LIMIT ?
                """
                cursor.execute(sql, (section, domain, count))

            rows = cursor.fetchall()
            for r in rows:
                d = dict(r)
                used_ids.add(d["id"])
                selected.append(d)

            # 2. If short due to strict SPR/MCQ filter, relax SPR filter BUT STILL ONLY UNATTEMPTED
            if len(selected) < count and spr_filter:
                rem = count - len(selected)
                ph = ",".join("?" * len(used_ids)) if used_ids else "''"
                relax_sql = f"""
                    SELECT q.* FROM questions q
                    LEFT JOIN attempts a ON q.id = a.question_id
                    WHERE q.section = ? AND q.domain = ? AND q.difficulty = 'Hard'
                      AND q.id NOT IN ({ph}) AND a.id IS NULL
                    ORDER BY RANDOM() LIMIT ?
                """
                cursor.execute(relax_sql, (section, domain, *used_ids, rem) if used_ids else (section, domain, rem))
                for r in cursor.fetchall():
                    d = dict(r)
                    used_ids.add(d["id"])
                    selected.append(d)

            # DO NOT fall back to attempted questions here.
            # If a domain (like Geometry) has run out of unattempted questions,
            # we return what we have and let the caller fill from other unattempted domains!
            return selected

        # Helper to query unattempted questions matching specific skills
        def _pick_skill_questions(section: str, skills: List[str], count: int) -> List[Dict[str, Any]]:
            selected = []
            if not skills or count <= 0:
                return selected

            ph_skills = ",".join("?" * len(skills))
            if used_ids:
                ph_used = ",".join("?" * len(used_ids))
                sql = f"""
                    SELECT q.* FROM questions q
                    LEFT JOIN attempts a ON q.id = a.question_id
                    WHERE q.section = ? AND q.skill IN ({ph_skills}) AND q.difficulty = 'Hard'
                      AND q.id NOT IN ({ph_used}) AND a.id IS NULL
                    ORDER BY RANDOM() LIMIT ?
                """
                cursor.execute(sql, (section, *skills, *used_ids, count))
            else:
                sql = f"""
                    SELECT q.* FROM questions q
                    LEFT JOIN attempts a ON q.id = a.question_id
                    WHERE q.section = ? AND q.skill IN ({ph_skills}) AND q.difficulty = 'Hard'
                      AND a.id IS NULL
                    ORDER BY RANDOM() LIMIT ?
                """
                cursor.execute(sql, (section, *skills, count))

            rows = cursor.fetchall()
            for r in rows:
                d = dict(r)
                used_ids.add(d["id"])
                selected.append(d)

            return selected

        # Generate Reading and Writing modules with authentic Digital SAT ordering:
        # 1. Words in Context (Vocab): 4 Qs (Questions 1 - 4)
        # 2. Reading Comprehension: 10 Qs (Questions 5 - 14)
        # 3. Standard English Conventions & Transitions (Grammar): 10 Qs (Questions 15 - 24)
        # 4. Rhetorical Synthesis ("Notes" questions): 3 Qs (Questions 25 - 27)
        # Total = 27 Questions per module
        for mod_idx in range(1, rw_modules + 1):
            mod_qs_raw = []

            # Group 1: Vocab (Words in Context) -> 4 Qs
            vocab_qs = _pick_skill_questions("Reading and Writing", ["Words in Context"], 4)
            mod_qs_raw.extend(vocab_qs)

            # Group 2: Reading Comprehension -> 10 Qs
            # (Craft & Structure reading: 2 Qs; Information & Ideas: Central Ideas: 2, Evidence: 4, Inferences: 2)
            cs_reading = _pick_skill_questions("Reading and Writing", ["Text Structure and Purpose", "Cross-Text Connections", "Cross-text Connections"], 2)
            mod_qs_raw.extend(cs_reading)

            ci_reading = _pick_skill_questions("Reading and Writing", ["Central Ideas and Details"], 2)
            mod_qs_raw.extend(ci_reading)

            ev_reading = _pick_skill_questions("Reading and Writing", ["Command of Evidence"], 4)
            mod_qs_raw.extend(ev_reading)

            inf_reading = _pick_skill_questions("Reading and Writing", ["Inferences"], 2)
            mod_qs_raw.extend(inf_reading)

            # Group 3: Grammar & Transitions -> 10 Qs
            # (Boundaries: 4, Form/Structure/Sense: 4, Transitions: 2)
            boundaries_qs = _pick_skill_questions("Reading and Writing", ["Boundaries"], 4)
            mod_qs_raw.extend(boundaries_qs)

            form_qs = _pick_skill_questions("Reading and Writing", ["Form, Structure, and Sense"], 4)
            mod_qs_raw.extend(form_qs)

            trans_qs = _pick_skill_questions("Reading and Writing", ["Transitions"], 2)
            mod_qs_raw.extend(trans_qs)

            # Group 4: Rhetorical Synthesis ("Notes" questions) -> 3 Qs
            notes_qs = _pick_skill_questions("Reading and Writing", ["Rhetorical Synthesis"], 3)
            mod_qs_raw.extend(notes_qs)

            # Fallback if any unattempted skill was short (fill up to 27 from any unattempted RW)
            if len(mod_qs_raw) < 27:
                rem = 27 - len(mod_qs_raw)
                ph = ",".join("?" * len(used_ids)) if used_ids else "''"
                fill_unattempted_sql = f"""
                    SELECT q.* FROM questions q
                    LEFT JOIN attempts a ON q.id = a.question_id
                    WHERE q.section = 'Reading and Writing' AND q.difficulty = 'Hard'
                      AND q.id NOT IN ({ph}) AND a.id IS NULL
                    ORDER BY RANDOM() LIMIT ?
                """
                cursor.execute(fill_unattempted_sql, (*used_ids, rem) if used_ids else (rem,))
                for r in cursor.fetchall():
                    d = dict(r)
                    used_ids.add(d["id"])
                    mod_qs_raw.append(d)

            # If entire RW bank is 100% attempted, fill from least-recently attempted
            if len(mod_qs_raw) < 27:
                rem = 27 - len(mod_qs_raw)
                ph = ",".join("?" * len(used_ids)) if used_ids else "''"
                fill_attempted_sql = f"""
                    SELECT q.* FROM questions q
                    LEFT JOIN attempts a ON q.id = a.question_id
                    WHERE q.section = 'Reading and Writing' AND q.difficulty = 'Hard'
                      AND q.id NOT IN ({ph})
                    GROUP BY q.id
                    ORDER BY MAX(a.created_at) ASC, RANDOM()
                    LIMIT ?
                """
                cursor.execute(fill_attempted_sql, (*used_ids, rem) if used_ids else (rem,))
                for r in cursor.fetchall():
                    d = dict(r)
                    used_ids.add(d["id"])
                    mod_qs_raw.append(d)

            # Strict Official College Board SAT sequence sort key:
            # Questions 1-4: Vocab (Words in Context)
            # Questions 5-14: Reading Comprehension (Craft & Structure -> Information & Ideas)
            # Questions 15-24: Grammar (Boundaries -> Form, Structure, Sense -> Transitions)
            # Questions 25-27: Rhetorical Synthesis (Student Notes)
            def _rw_sort_key(q: Dict[str, Any]) -> int:
                skill_l = (q.get("skill") or "").strip().lower()
                dom_l = (q.get("domain") or "").strip().lower()

                # 1. Words in Context (Vocab) -> 100
                if "words in context" in skill_l:
                    return 100

                # 2. Reading Comprehension -> 200-260
                if "text structure" in skill_l:
                    return 210
                if "cross-text" in skill_l:
                    return 220
                if "central ideas" in skill_l:
                    return 230
                if "command of evidence" in skill_l:
                    return 240
                if "inferences" in skill_l:
                    return 250
                if "information and ideas" in dom_l or "craft and structure" in dom_l:
                    return 260

                # 3. Standard English Conventions & Transitions (Grammar) -> 300-340
                if "boundaries" in skill_l:
                    return 310
                if "form" in skill_l or "structure, and sense" in skill_l:
                    return 320
                if "transitions" in skill_l:
                    return 330
                if "standard english conventions" in dom_l:
                    return 340

                # 4. Rhetorical Synthesis ("Notes" questions) -> 400
                if "rhetorical synthesis" in skill_l or "notes" in skill_l:
                    return 400
                if "expression of ideas" in dom_l:
                    return 390

                return 500

            mod_qs_raw.sort(key=_rw_sort_key)

            # Sanitize for client: remove correct answers & rationales
            client_questions = []
            for idx, q_raw in enumerate(mod_qs_raw, 1):
                fmt = _format_question_dict(q_raw)
                client_q = {
                    "module_question_index": idx,
                    "id": fmt["id"],
                    "question_id": fmt.get("question_id") or fmt["id"],
                    "section": fmt["section"],
                    "domain": fmt["domain"],
                    "skill": fmt["skill"],
                    "difficulty": fmt["difficulty"],
                    "question_type": fmt.get("question_type") or "Multiple Choice",
                    "prompt_html": fmt.get("prompt_html", ""),
                    "stem_html": fmt.get("stem_html", ""),
                    "rendered_markdown": fmt.get("rendered_markdown", ""),
                    "answer_options": [
                        {
                            "letter": opt["letter"],
                            "text": opt.get("text", ""),
                            "content_html": opt.get("content_html", ""),
                        }
                        for opt in fmt.get("answer_options", [])
                    ],
                    "assets": fmt.get("assets", []),
                }
                client_questions.append(client_q)

            modules_list.append({
                "module_id": f"rw_mod_{mod_idx}",
                "section": "Reading and Writing",
                "module_number": mod_idx,
                "total_modules_in_section": rw_modules,
                "title": f"Section 1: Reading and Writing — Module {mod_idx} of {rw_modules}",
                "duration_seconds": 1920,  # 32 minutes
                "duration_formatted": "32:00",
                "question_count": len(client_questions),
                "questions": client_questions,
            })

        # Generate Math modules (Geometry and Trigonometry given HIGHEST PRIORITY: 8 Qs per module)
        math_targets = [
            ("Geometry and Trigonometry", 8, 3),  # 8 Qs (3 SPRs, 5 MCQs) - TOP WEAKNESS FOCUS
            ("Advanced Math", 6, 1),              # 6 Qs (1 SPR, 5 MCQs)
            ("Algebra", 5, 2),                    # 5 Qs (2 SPRs, 3 MCQs)
            ("Problem-Solving and Data Analysis", 3, 0),  # 3 Qs (3 MCQs)
        ]
        sec_num = 2 if rw_modules > 0 else 1
        for mod_idx in range(1, math_modules + 1):
            mod_qs_raw = []
            for dom, total_cnt, spr_cnt in math_targets:
                # Get SPRs
                spr_qs = _pick_domain_questions("Math", dom, spr_cnt, prefer_spr=True)
                mod_qs_raw.extend(spr_qs)
                # Get MCQs
                mcq_qs = _pick_domain_questions("Math", dom, total_cnt - len(spr_qs), prefer_spr=False)
                mod_qs_raw.extend(mcq_qs)

            # If Geometry (or another domain) has exhausted unattempted questions:
            # DO NOT REPEAT GEOMETRY QUESTIONS! Fill remaining quota with unattempted questions from the other domains!
            if len(mod_qs_raw) < 22:
                rem = 22 - len(mod_qs_raw)
                ph = ",".join("?" * len(used_ids)) if used_ids else "''"
                fill_unattempted_sql = f"""
                    SELECT q.* FROM questions q
                    LEFT JOIN attempts a ON q.id = a.question_id
                    WHERE q.section = 'Math' AND q.difficulty = 'Hard'
                      AND q.id NOT IN ({ph}) AND a.id IS NULL
                    ORDER BY RANDOM() LIMIT ?
                """
                cursor.execute(fill_unattempted_sql, (*used_ids, rem) if used_ids else (rem,))
                for r in cursor.fetchall():
                    d = dict(r)
                    used_ids.add(d["id"])
                    mod_qs_raw.append(d)

            # Only if the ENTIRE Math bank (all 340 questions) is 100% attempted,
            # fall back to least-recently attempted Math questions to ensure a complete module.
            if len(mod_qs_raw) < 22:
                rem = 22 - len(mod_qs_raw)
                ph = ",".join("?" * len(used_ids)) if used_ids else "''"
                fill_attempted_sql = f"""
                    SELECT q.* FROM questions q
                    LEFT JOIN attempts a ON q.id = a.question_id
                    WHERE q.section = 'Math' AND q.difficulty = 'Hard'
                      AND q.id NOT IN ({ph})
                    GROUP BY q.id
                    ORDER BY MAX(a.created_at) ASC, RANDOM()
                    LIMIT ?
                """
                cursor.execute(fill_attempted_sql, (*used_ids, rem) if used_ids else (rem,))
                for r in cursor.fetchall():
                    d = dict(r)
                    used_ids.add(d["id"])
                    mod_qs_raw.append(d)

            # Authentic Digital SAT layout: MCQs first, student-produced responses (SPRs) at the end
            mod_qs_raw.sort(key=lambda q: 1 if str(q.get("question_type", "")).lower() == "spr" else 0)

            # Sanitize for client: remove correct answers & rationales
            client_questions = []
            for idx, q_raw in enumerate(mod_qs_raw, 1):
                fmt = _format_question_dict(q_raw)
                client_q = {
                    "module_question_index": idx,
                    "id": fmt["id"],
                    "question_id": fmt.get("question_id") or fmt["id"],
                    "section": fmt["section"],
                    "domain": fmt["domain"],
                    "skill": fmt["skill"],
                    "difficulty": fmt["difficulty"],
                    "question_type": fmt.get("question_type") or "Multiple Choice",
                    "prompt_html": fmt.get("prompt_html", ""),
                    "stem_html": fmt.get("stem_html", ""),
                    "rendered_markdown": fmt.get("rendered_markdown", ""),
                    "answer_options": [
                        {
                            "letter": opt["letter"],
                            "text": opt.get("text", ""),
                            "content_html": opt.get("content_html", ""),
                        }
                        for opt in fmt.get("answer_options", [])
                    ],
                    "assets": fmt.get("assets", []),
                }
                client_questions.append(client_q)

            modules_list.append({
                "module_id": f"math_mod_{mod_idx}",
                "section": "Math",
                "module_number": mod_idx,
                "total_modules_in_section": math_modules,
                "title": f"Section {sec_num}: Math — Module {mod_idx} of {math_modules}",
                "duration_seconds": 2100,  # 35 minutes
                "duration_formatted": "35:00",
                "question_count": len(client_questions),
                "questions": client_questions,
            })

    total_q = sum(m["question_count"] for m in modules_list)
    has_break = rw_modules > 0 and math_modules > 0

    return {
        "session_id": session_id,
        "rw_modules": rw_modules,
        "math_modules": math_modules,
        "total_modules": len(modules_list),
        "total_questions": total_q,
        "has_break": has_break,
        "break_duration_seconds": 600 if has_break else 0,
        "modules": modules_list,
    }


def calculate_authentic_sat_score(section: str, total_q: int, correct_q: int) -> int:
    """
    Translates raw question performance into an authentic College Board Digital SAT scaled score (200-800).
    Accounts for 1-module and 2-module practice formats using official SAT test conversion curves.
    """
    if total_q <= 0:
        return 200

    wrong_q = max(0, total_q - correct_q)
    if wrong_q == 0:
        return 800

    # Scale wrong questions to standard 2-module full test equivalent:
    # Reading & Writing: standard test has ~50 scored questions (4 unscored pretest)
    # Math: standard test has ~40 scored questions (4 unscored pretest)
    if section == "Reading and Writing":
        norm_errors = wrong_q * (50.0 / total_q)
        if norm_errors <= 1.0:
            raw_score = 800.0 - norm_errors * 10.0
        elif norm_errors <= 3.0:
            raw_score = 790.0 - (norm_errors - 1.0) * 15.0
        elif norm_errors <= 6.0:
            raw_score = 760.0 - (norm_errors - 3.0) * 20.0
        elif norm_errors <= 10.0:
            raw_score = 700.0 - (norm_errors - 6.0) * 20.0
        elif norm_errors <= 20.0:
            raw_score = 620.0 - (norm_errors - 10.0) * 13.0
        elif norm_errors <= 35.0:
            raw_score = 490.0 - (norm_errors - 20.0) * 12.0
        else:
            raw_score = max(200.0, 310.0 - (norm_errors - 35.0) * 8.0)
    else:  # Math
        norm_errors = wrong_q * (40.0 / total_q)
        if norm_errors <= 1.0:
            raw_score = 800.0 - norm_errors * 10.0
        elif norm_errors <= 3.0:
            raw_score = 790.0 - (norm_errors - 1.0) * 20.0
        elif norm_errors <= 6.0:
            raw_score = 750.0 - (norm_errors - 3.0) * 20.0
        elif norm_errors <= 10.0:
            raw_score = 690.0 - (norm_errors - 6.0) * 20.0
        elif norm_errors <= 15.0:
            raw_score = 610.0 - (norm_errors - 10.0) * 18.0
        elif norm_errors <= 25.0:
            raw_score = 520.0 - (norm_errors - 15.0) * 12.0
        else:
            raw_score = max(200.0, 400.0 - (norm_errors - 25.0) * 13.0)

    scaled = int(round(raw_score / 10.0) * 10)
    return min(800, max(200, scaled))


def evaluate_and_save_bluebook_session(session_id: str, responses: List[Dict[str, Any]]) -> Dict[str, Any]:
    """
    Evaluate student responses for a Bluebook practice session:
    - Compares answers against database ground truth.
    - Records every attempt via record_attempt (updating attempts, daily_logs, and mistake_bank).
    - Computes official Digital SAT scaled scores (200-800 per section, 400-1600 composite).
    - Returns review payload: CONCEALS correct answers and rationales for ANSWERED-incorrect
      questions so the student can re-attempt them; SKIPPED questions stay revealed
      (nothing to retry) and do NOT count as incorrect.
    """
    from question_service import _format_question_dict

    evaluated_questions = []
    total_time = 0.0

    with get_connection() as conn:
        cursor = conn.cursor()
        fetched = []
        for idx, resp in enumerate(responses, 1):
            q_id = resp.get("question_id")
            try:
                time_spent = max(0.0, float(resp.get("time_spent_seconds", 60.0)))
            except Exception:
                time_spent = 60.0
            total_time += time_spent
            cursor.execute("SELECT * FROM questions WHERE id = ?", (q_id,))
            q_row = cursor.fetchone()
            if not q_row:
                continue
            fetched.append((idx, resp, time_spent, _format_question_dict(dict(q_row))))
    # connection closed here; record_attempt opens its own short connections
    for idx, resp, time_spent, fmt in fetched:
            q_id = fmt["id"]
            user_choice = resp.get("selected_answer")
            is_flagged = bool(resp.get("marked_for_review", False))
            telemetry = resp.get("telemetry") or {}
            desmos_exprs = resp.get("desmos_expressions") or []
            correct_answers = fmt.get("correct_answers") or []
            is_answered = bool(user_choice and str(user_choice).strip())
            is_correct = _is_bluebook_answer_correct(user_choice, correct_answers) if is_answered else False

            # ONLY record attempt in database if the student actually answered!
            if is_answered:
                err_tag = None if is_correct else (resp.get("error_tag") or "Conceptual Gap")
                try:
                    record_attempt(
                        question_id=q_id,
                        selected_answer=user_choice or "",
                        is_correct=is_correct,
                        time_spent_seconds=time_spent,
                        timed_out=bool(resp.get("timed_out", False)),
                        confidence="sure",
                        error_tag=err_tag,
                        timing_telemetry=telemetry,
                        desmos_expressions=desmos_exprs,
                    )
                except Exception as _e:
                    print(f"Warning: Bluebook record_attempt failed for {q_id}: {_e}")

            evaluated_questions.append({
                "index": idx,
                "id": q_id,
                "section": fmt["section"],
                "domain": fmt["domain"],
                "skill": fmt["skill"],
                "difficulty": fmt["difficulty"],
                "question_type": fmt.get("question_type") or "Multiple Choice",
                "prompt_html": fmt.get("prompt_html", ""),
                "stem_html": fmt.get("stem_html", ""),
                "rendered_markdown": fmt.get("rendered_markdown", ""),
                "answer_options": fmt.get("answer_options", []),
                "assets": fmt.get("assets", []),
                "user_answer": user_choice,
                "is_answered": is_answered,
                "is_correct": is_correct,
                "time_spent_seconds": round(time_spent, 1),
                "marked_for_review": is_flagged,
                # For missed questions, DO NOT reveal correct answer or explanation until solved on retry!
                "correct_answers": correct_answers if is_correct else (correct_answers if not is_answered else None),
                "rationale_html": fmt.get("rationale_html", "") if (is_correct or not is_answered) else None,
                "rationale_markdown": fmt.get("rationale_markdown", "") if (is_correct or not is_answered) else None,
                "locked": (not is_correct and is_answered),
            })

    rw_qs = [q for q in evaluated_questions if q["section"] == "Reading and Writing"]
    math_qs = [q for q in evaluated_questions if q["section"] == "Math"]

    # Check if section was actually attempted (at least 1 answered question)
    rw_answered_count = sum(1 for q in rw_qs if q["is_answered"])
    rw_taken = rw_answered_count > 0
    rw_total = len(rw_qs) if rw_taken else 0
    rw_correct = sum(1 for q in rw_qs if q["is_correct"])
    rw_skipped = sum(1 for q in rw_qs if not q["is_answered"])
    rw_incorrect = rw_answered_count - rw_correct if rw_taken else 0
    rw_scaled = calculate_authentic_sat_score("Reading and Writing", rw_total, rw_correct) if rw_taken else None

    math_answered_count = sum(1 for q in math_qs if q["is_answered"])
    math_taken = math_answered_count > 0
    math_total = len(math_qs) if math_taken else 0
    math_correct = sum(1 for q in math_qs if q["is_correct"])
    math_skipped = sum(1 for q in math_qs if not q["is_answered"])
    math_incorrect = math_answered_count - math_correct if math_taken else 0
    math_scaled = calculate_authentic_sat_score("Math", math_total, math_correct) if math_taken else None

    total_taken_questions = rw_total + math_total
    total_questions = total_taken_questions if total_taken_questions > 0 else len(evaluated_questions)
    total_answered_questions = rw_answered_count + math_answered_count
    total_correct = rw_correct + math_correct
    total_incorrect = rw_incorrect + math_incorrect
    accuracy_pct = round((total_correct / total_answered_questions) * 100, 1) if total_answered_questions > 0 else 0.0

    if rw_scaled is not None and math_scaled is not None:
        composite_score = rw_scaled + math_scaled
    elif rw_scaled is not None:
        composite_score = rw_scaled
    elif math_scaled is not None:
        composite_score = math_scaled
    else:
        composite_score = 0

    answered_time = sum(q["time_spent_seconds"] for q in evaluated_questions if q["is_answered"])
    display_time = answered_time if answered_time > 0 else total_time
    avg_time = round(display_time / total_answered_questions, 1) if total_answered_questions > 0 else (round(total_time / total_questions, 1) if total_questions > 0 else 0.0)

    return {
        "session_id": session_id,
        "composite_score": composite_score,
        "rw_score": rw_scaled,
        "rw_total": rw_total,
        "rw_correct": rw_correct,
        "rw_incorrect": rw_incorrect,
        "rw_skipped": rw_skipped,
        "rw_answered": rw_answered_count,
        "math_score": math_scaled,
        "math_total": math_total,
        "math_correct": math_correct,
        "math_incorrect": math_incorrect,
        "math_skipped": math_skipped,
        "math_answered": math_answered_count,
        "total_questions": total_questions,
        "total_correct": total_correct,
        "total_incorrect": total_incorrect,
        "accuracy_pct": accuracy_pct,
        "total_time_seconds": round(display_time, 1),
        "avg_time_per_question": avg_time,
        "questions": evaluated_questions,
    }


def check_bluebook_retry(question_id: str, selected_answer: str) -> Dict[str, Any]:
    """
    Evaluates a retry attempt for a missed Bluebook practice question.
    - If correct: records success, updates mistake bank, and unlocks the answer and rationale.
    - If incorrect: returns failure without revealing the ground-truth answer.
    """
    from question_service import _format_question_dict
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM questions WHERE id = ?", (question_id,))
        row = cursor.fetchone()
        if not row:
            return {"is_correct": False, "message": "Question not found"}

        fmt = _format_question_dict(dict(row))
        correct_answers = fmt.get("correct_answers") or []
        is_corr = _is_bluebook_answer_correct(selected_answer, correct_answers)

        if is_corr:
            # Retry success: let record_attempt drive SM-2 progression normally.
            # Do NOT force mastered=1 here; a single retry should advance one level.
            record_attempt(
                question_id=question_id,
                selected_answer=selected_answer or "",
                is_correct=True,
                time_spent_seconds=60.0,
                timed_out=False,
                confidence="sure",
                error_tag="Resolved on Retry",
            )

            return {
                "is_correct": True,
                "correct_answers": correct_answers,
                "rationale_html": fmt.get("rationale_html", ""),
                "rationale_markdown": fmt.get("rationale_markdown", ""),
                "message": "Correct! You solved it!",
            }
        else:
            return {
                "is_correct": False,
                "message": "Incorrect answer. Think through the problem again!",
            }


init_db()


