"""
Question Ingestion & Retrieval Service
======================================
Loads questions from the sat_eqb dataset into SQLite,
formats questions for frontend delivery, and supports on-demand syncing.
"""

import json
import logging
import re
from datetime import date
from pathlib import Path
from typing import Any, Dict, List, Optional

from database import get_connection, save_question

logger = logging.getLogger("QuestionService")


def parse_alt_fraction(alt: str) -> Optional[str]:
    alt = alt.lower().strip()
    alt = re.sub(r'^(the\s+fraction\s+)', '', alt)
    neg = False
    if alt.startswith('negative '):
        neg = True
        alt = alt[len('negative '):]
    if alt == 'one half':
        return '-1/2' if neg else '1/2'
    if alt == 'three halves':
        return '-3/2' if neg else '3/2'
    if alt == 'one sixth':
        return '-1/6' if neg else '1/6'
    m = re.match(r'(\d+)\s+over\s+(\d+)', alt)
    if m:
        return f"{'-' if neg else ''}{m.group(1)}/{m.group(2)}"
    return None


def extract_correct_answers_from_rationale(rationale_html: str) -> List[str]:
    """
    Extract correct answers from official College Board rationale text if missing from payload.
    Supports both Multiple Choice ('Choice D is correct') and SPR ('The correct answer is 75').
    """
    if not rationale_html:
        return []

    # 1. Multiple Choice: Choice [A-D] is correct
    m_mcq = re.search(r'Choice\s+([A-D])\s+is\s+correct', rationale_html, re.IGNORECASE)
    if m_mcq:
        return [m_mcq.group(1).upper()]

    # 2. Number immediately after 'The correct answer is ' (incl. negatives, .54, fractions)
    m_num = re.search(r'The\s+correct\s+answer\s+is\s+(-?(?:\d+(?:\.\d+)?|\.\d+)(?:/\d+)?)(?:\.|\s|<)', rationale_html, re.IGNORECASE)
    if m_num:
        return [m_num.group(1)]

    # 3. 'The correct answer is either X or Y' (incl. negatives/fractions)
    m_either = re.search(r'The\s+correct\s+answer\s+is\s+either\s+(-?(?:\d+(?:\.\d+)?|\.\d+)(?:/\d+)?)\s+or\s+(-?(?:\d+(?:\.\d+)?|\.\d+)(?:/\d+)?)', rationale_html, re.IGNORECASE)
    if m_either:
        return [m_either.group(1), m_either.group(2)]

    # 4. Images immediately following 'The correct answer is (either)?'
    m_img = re.search(r'The\s+correct\s+answer\s+is\s+(?:either\s+)?<span[^>]*><img[^>]*alt="([^"]+)"', rationale_html, re.IGNORECASE)
    if m_img:
        clause = rationale_html[m_img.start():m_img.start() + 2000]
        m_end = re.search(r'\.\s+[A-Z]|\.</p>', clause)
        sentence = clause[:m_end.start()] if m_end else clause[:1000]
        alts = re.findall(r'<img[^>]*alt="([^"]+)"', sentence)
        res = []
        for a in alts:
            p = parse_alt_fraction(a)
            if p and p not in res:
                res.append(p)
        if res:
            return res

    return []



def sync_from_dataset_folder(dataset_root: Path) -> int:
    """
    Ingest questions from a sat_eqb data directory into SQLite.
    Path can be e.g. sat_dataset/sat_eqb/data/questions/
    """
    questions_dir = dataset_root
    if (dataset_root / "sat_eqb" / "data" / "questions").exists():
        questions_dir = dataset_root / "sat_eqb" / "data" / "questions"
    elif (dataset_root / "data" / "questions").exists():
        questions_dir = dataset_root / "data" / "questions"

    if not questions_dir.exists():
        logger.warning("Questions directory does not exist: %s", questions_dir)
        return 0

    count = 0
    for q_folder in questions_dir.iterdir():
        if not q_folder.is_dir():
            continue
        json_file = q_folder / "question.json"
        md_file = q_folder / "question.md"

        if not json_file.exists():
            continue

        try:
            with open(json_file, "r", encoding="utf-8") as f:
                data = json.load(f)

            meta = data.get("metadata", {})
            content = data.get("content", {})

            md_content = ""
            if md_file.exists():
                with open(md_file, "r", encoding="utf-8") as mf:
                    md_content = mf.read()

            qid = meta.get("external_id") or meta.get("ibn") or meta.get("question_id") or q_folder.name
            
            # Format answer choices
            answer_options = []
            for opt in content.get("answer_options", []):
                answer_options.append({
                    "letter": opt.get("letter", ""),
                    "content_html": fix_mfenced_tags(opt.get("content_html", "")),
                })

            # Assets list
            assets = []
            for asset in data.get("assets", []):
                assets.append({
                    "local_path": asset.get("local_path"),
                    "source_type": asset.get("source_type"),
                    "mime_type": asset.get("mime_type"),
                })

            q_record = {
                "id": str(qid),
                "question_id": meta.get("question_id", ""),
                "external_id": meta.get("external_id"),
                "ibn": meta.get("ibn"),
                "section": meta.get("test", "Math"),
                "domain": meta.get("domain", ""),
                "skill": meta.get("skill", ""),
                "skill_code": meta.get("skill_code", ""),
                "difficulty": meta.get("difficulty", "Hard"),
                "question_type": content.get("question_type") or ("spr" if not answer_options else "mcq"),
                "prompt_html": fix_mfenced_tags(content.get("prompt_html", "")),
                "stem_html": fix_mfenced_tags(content.get("stem_html", "")),
                "rendered_markdown": fix_mfenced_tags(md_content),
                "answer_options": answer_options,
                "correct_answers": (
                    content.get("correct_answers", [])
                    or extract_correct_answers_from_rationale(content.get("rationale_html", ""))
                ),
                "rationale_html": fix_mfenced_tags(content.get("rationale_html", "")),
                "rationale_markdown": "",  # Will be extracted from md_content if available
                "assets": assets,
            }

            save_question(q_record)
            count += 1
        except Exception as exc:
            logger.error("Error reading question from %s: %s", q_folder, exc)

    logger.info("Ingested %d questions into database", count)
    return count


def get_daily_questions(limit: int = 5) -> List[Dict[str, Any]]:
    """Fetch curated daily questions: balancing Math and Reading & Writing."""
    with get_connection() as conn:
        cursor = conn.cursor()
        
        # Prefer questions not yet attempted
        math_limit = (limit // 2) + (limit % 2)
        rw_limit = limit // 2

        cursor.execute(
            """
            SELECT q.* FROM questions q
            LEFT JOIN attempts a ON q.id = a.question_id
            WHERE q.section = 'Math' AND a.id IS NULL
            ORDER BY RANDOM()
            LIMIT ?
            """,
            (math_limit,),
        )
        math_qs = [dict(r) for r in cursor.fetchall()]

        cursor.execute(
            """
            SELECT q.* FROM questions q
            LEFT JOIN attempts a ON q.id = a.question_id
            WHERE q.section = 'Reading and Writing' AND a.id IS NULL
            ORDER BY RANDOM()
            LIMIT ?
            """,
            (rw_limit,),
        )
        rw_qs = [dict(r) for r in cursor.fetchall()]

        # If not enough unattempted, grab from any
        results = math_qs + rw_qs
        if len(results) < limit:
            remaining = limit - len(results)
            existing_ids = [q["id"] for q in results]
            placeholders = ",".join("?" * len(existing_ids)) if existing_ids else "''"
            query = f"""
                SELECT * FROM questions
                WHERE id NOT IN ({placeholders})
                ORDER BY RANDOM()
                LIMIT ?
            """
            cursor.execute(query, (*existing_ids, remaining))
            results.extend([dict(r) for r in cursor.fetchall()])

        return [_format_question_dict(q) for q in results]


def query_questions(
    section: Optional[str] = None,
    domain: Optional[str] = None,
    skill: Optional[str] = None,
    question_type: Optional[str] = None,
    limit: int = 20,
    offset: int = 0,
) -> Dict[str, Any]:
    """Query questions with filters."""
    conditions = []
    params = []

    if section:
        conditions.append("section = ?")
        params.append(section)
    if domain:
        conditions.append("domain = ?")
        params.append(domain)
    if skill:
        conditions.append("skill = ?")
        params.append(skill)
    if question_type:
        conditions.append("question_type = ?")
        params.append(question_type)

    where_clause = ("WHERE " + " AND ".join(conditions)) if conditions else ""

    with get_connection() as conn:
        cursor = conn.cursor()
        
        # Count total matching
        cursor.execute(f"SELECT COUNT(*) as total FROM questions {where_clause}", params)
        total = cursor.fetchone()["total"]

        # Fetch page
        query = f"""
            SELECT q.*, 
                   (SELECT COUNT(*) FROM attempts a WHERE a.question_id = q.id) as attempt_count,
                   (SELECT a.is_correct FROM attempts a WHERE a.question_id = q.id ORDER BY a.created_at DESC LIMIT 1) as last_is_correct,
                   (SELECT b.question_id IS NOT NULL FROM bookmarks b WHERE b.question_id = q.id) as is_bookmarked
            FROM questions q
            {where_clause}
            ORDER BY q.section, q.domain, q.skill
            LIMIT ? OFFSET ?
        """
        cursor.execute(query, (*params, limit, offset))
        rows = [dict(r) for r in cursor.fetchall()]

        return {
            "total": total,
            "questions": [_format_question_dict(r) for r in rows],
            "limit": limit,
            "offset": offset,
        }


def get_question_by_id(question_id: str) -> Optional[Dict[str, Any]]:
    """Retrieve single question with attempt history."""
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM questions WHERE id = ? OR question_id = ?", (question_id, question_id))
        row = cursor.fetchone()
        if not row:
            return None
        return _format_question_dict(dict(row))


def get_mistake_bank_questions(status: str = "all", section: str = "All") -> List[Dict[str, Any]]:
    """Get mistake bank questions with SM-2 spaced repetition stages and full saved mistake state."""
    where_clauses = []
    params = []

    st = (status or "all").lower()
    if st == "due":
        where_clauses.append("m.mastered = 0 AND (m.next_review_date IS NULL OR date(m.next_review_date) <= date('now'))")
    elif st == "scheduled":
        where_clauses.append("m.mastered = 0 AND date(m.next_review_date) > date('now')")
    elif st == "mastered":
        where_clauses.append("m.mastered = 1")
    elif st == "active":
        where_clauses.append("m.mastered = 0")
    # "all" includes both active and mastered

    if section and section != "All":
        where_clauses.append("q.section = ?")
        params.append(section)

    where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""

    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            f"""
            SELECT 
                q.*, 
                m.incorrect_count, 
                m.last_attempt_at, 
                m.error_tag, 
                m.next_review_date, 
                m.repetition_level,
                m.interval_days,
                m.mastered,
                m.user_choice,
                m.desmos_state_json,
                m.desmos_expressions_json,
                m.conversation_history_json,
                m.ai_diagnosis_summary,
                m.ai_severity,
                m.ai_error_type,
                m.ai_concept_details,
                m.ai_actionable_fix,
                m.ai_diagnosed_at,
                m.time_spent_seconds,
                m.first_action_seconds,
                m.first_typed_seconds,
                m.choice_switches,
                m.pacing_flag,
                m.timing_telemetry_json,
                m.pacing_summary,
                m.pacing_critique
            FROM mistake_bank m
            JOIN questions q ON m.question_id = q.id
            {where_sql}
            ORDER BY 
                CASE WHEN m.next_review_date IS NULL OR date(m.next_review_date) <= date('now') THEN 0 ELSE 1 END,
                m.incorrect_count DESC, 
                m.last_attempt_at DESC
            """,
            params,
        )
        results = []
        today_dt = date.today()
        stages = ["Day 1", "Day 3", "Day 7", "Day 14", "Day 30", "Mastered"]

        for r in cursor.fetchall():
            item = _format_question_dict(dict(r))

            # Parse JSON fields
            for json_key in ["desmos_state_json", "desmos_expressions_json", "conversation_history_json", "timing_telemetry_json"]:
                raw = item.get(json_key)
                out_key = json_key.replace("_json", "")
                if raw and isinstance(raw, str):
                    try:
                        item[out_key] = json.loads(raw)
                    except Exception:
                        item[out_key] = [] if "expressions" in json_key or "history" in json_key else {}
                else:
                    item[out_key] = [] if "expressions" in json_key or "history" in json_key else {}

            lvl = item.get("repetition_level") or 0
            is_mast = bool(item.get("mastered"))
            item["stage_name"] = "Mastered" if is_mast else stages[min(lvl, len(stages) - 1)]

            nxt = item.get("next_review_date")
            if is_mast:
                item["is_due_today"] = False
                item["days_until_due"] = None
            elif nxt:
                try:
                    nxt_dt = date.fromisoformat(nxt)
                    item["is_due_today"] = nxt_dt <= today_dt
                    item["days_until_due"] = (nxt_dt - today_dt).days
                except Exception:
                    item["is_due_today"] = True
                    item["days_until_due"] = 0
            else:
                item["is_due_today"] = True
                item["days_until_due"] = 0

            results.append(item)

        return results


def _normalize_asset_urls(text: Optional[str]) -> str:
    """Normalize relative asset URLs (assets/foo.png or ./assets/foo.png) to absolute /assets/foo.png."""
    if not text:
        return ""
    # replace src="assets/ or src='./assets/ with src="/assets/
    text = re.sub(r'src=["\'](?:\.?/)?assets/', 'src="/assets/', text)
    # also handle standalone image filename src="foo.png" -> src="/assets/foo.png"
    text = re.sub(r'src=["\'](?!(?:https?://|/|data:))([^"\']+\.(?:svg|png|jpg|jpeg|webp))["\']', r'src="/assets/\1"', text)
    # replace markdown ![...](assets/... with ![...](/assets/...
    text = re.sub(r'\((?:\.?/)?assets/([^)]+)\)', r'(/assets/\1)', text)
    return text


def fix_mfenced_tags(html: Optional[str]) -> str:
    """
    Polyfill deprecated MathML <mfenced> tags into standard MathML Core <mrow><mo>(</mo>...<mo>)</mo></mrow>.
    Modern Chromium (Chrome, Edge) dropped support for <mfenced>, causing parentheses/brackets around
    binomials, circles, and coordinates to disappear unless normalized to explicit <mo> tags.
    """
    if not html or "<mfenced" not in html:
        return html or ""

    def replace_custom_mfenced(match):
        attrs = match.group(1)
        content = match.group(2)
        open_m = re.search(r'open=["\']([^"\']*)["\']', attrs)
        close_m = re.search(r'close=["\']([^"\']*)["\']', attrs)
        open_char = open_m.group(1) if open_m else "("
        close_char = close_m.group(1) if close_m else ")"
        return f"<mrow><mo>{open_char}</mo>{content}<mo>{close_char}</mo></mrow>"

    pattern = r'<mfenced\b([^>]*)>((?:(?!<mfenced).)*?)</mfenced>'
    for _ in range(10):
        if "<mfenced" not in html:
            break
        html = re.sub(pattern, replace_custom_mfenced, html, flags=re.DOTALL)

    return html


def normalize_correct_answers(answers: List[Any]) -> List[str]:
    """Ensure equivalent decimal representations (e.g., .54 and 0.54) are present in the list."""
    if not answers:
        return []
    result = [str(a).strip() for a in answers if a is not None and str(a).strip()]
    for a in list(result):
        s = a.strip()
        if s.startswith(".") and s[1:].replace(".", "", 1).isdigit():
            alt = "0" + s
            if alt not in result:
                result.append(alt)
        elif s.startswith("0.") and s[2:].replace(".", "", 1).isdigit():
            alt = s[1:]
            if alt not in result:
                result.append(alt)
        elif s.startswith("-.") and s[2:].replace(".", "", 1).isdigit():
            alt = "-0" + s[1:]
            if alt not in result:
                result.append(alt)
        elif s.startswith("-0.") and s[3:].replace(".", "", 1).isdigit():
            alt = "-" + s[2:]
            if alt not in result:
                result.append(alt)
    return result


def _format_question_dict(d: Dict[str, Any]) -> Dict[str, Any]:
    """Ensure JSON fields are parsed into Python objects and asset paths & MathML are normalized."""
    try:
        opts = json.loads(d.get("answer_options_json") or "[]")
    except Exception:
        opts = []
    if not isinstance(opts, list):
        opts = []
    for opt in opts:
        if "content_html" in opt and opt["content_html"]:
            opt["content_html"] = fix_mfenced_tags(_normalize_asset_urls(opt["content_html"]))
    d["answer_options"] = opts
    try:
        ca = json.loads(d.get("correct_answers_json") or "[]")
    except Exception:
        ca = []
    if not isinstance(ca, list):
        ca = [ca] if ca else []
    if not ca and d.get("rationale_html"):
        ca = extract_correct_answers_from_rationale(d.get("rationale_html"))
    d["correct_answers"] = normalize_correct_answers(ca)
    try:
        assets = json.loads(d.get("assets_json") or "[]")
    except Exception:
        assets = []
    d["assets"] = assets if isinstance(assets, list) else []

    d["prompt_html"] = fix_mfenced_tags(_normalize_asset_urls(d.get("prompt_html")))
    d["stem_html"] = fix_mfenced_tags(_normalize_asset_urls(d.get("stem_html")))
    d["rationale_html"] = fix_mfenced_tags(_normalize_asset_urls(d.get("rationale_html")))
    d["rendered_markdown"] = fix_mfenced_tags(_normalize_asset_urls(d.get("rendered_markdown")))

    return d

