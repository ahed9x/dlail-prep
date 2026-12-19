"""
FastAPI Server for Elite SAT Practice App
=========================================
Serves the REST API for questions, attempts, analytics, mistake bank,
passage annotations, print generation, and the modern Single Page Application.
"""

import asyncio
import csv
import io
import json
import logging
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from database import (
    get_analytics_data,
    get_daily_trends,
    get_connection,
    get_domain_mastery_focus,
    get_question_annotation,
    get_recent_attempts,
    get_rush_high_scores,
    get_skill_analytics,
    get_skill_drill_questions,
    create_fresh_start_backup,
    get_backups_list,
    get_backup_details,
    get_today_analytics,
    update_daily_goals,
    get_daily_section_questions,
    get_diagnostic_questions,
    get_skill_competency_map,
    get_vocab_words,
    mark_mistake_as_mastered,
    mark_attempt_remediated,
    record_attempt,
    save_question_annotation,
    save_rush_score,
    tag_mistake_error,
    toggle_bookmark,
    update_vocab_status,
    save_mistake_diagnosis,
    get_mistake_diagnostics_analytics,
    append_mistake_conversation,
    get_mistake_details,
    get_spaced_repetition_stats,
    get_error_review_list,
    get_error_review_stats,
    get_error_mode_analytics,
    generate_bluebook_session,
    evaluate_and_save_bluebook_session,
    check_bluebook_retry,
)
from question_service import (
    get_daily_questions,
    get_mistake_bank_questions,
    get_question_by_id,
    query_questions,
    sync_from_dataset_folder,
)
from dalil_tutor import (
    query_dalil_ai,
    diagnose_mistake_with_dalil,
)
from question_repair_service import (
    audit_and_repair_question,
    apply_question_repair,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("SATApp")

app = FastAPI(title="Dalil Prep | Elite SAT Practice", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.middleware("http")
async def no_cache_dev_middleware(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/static/") or request.url.path == "/" or request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    return response

BASE_DIR = Path(__file__).parent
STATIC_DIR = BASE_DIR / "static"
STATIC_DIR.mkdir(exist_ok=True)

# Asset resolver for question images & SVGs
DATASET_QUESTIONS_DIR = BASE_DIR / "sat_dataset" / "sat_eqb" / "data" / "questions"
ASSET_CACHE: Dict[str, Path] = {}


def resolve_asset_path(asset_path_str: str) -> Optional[Path]:
    # Block path traversal; key cache by full normalized request (not bare filename)
    if not asset_path_str or ".." in asset_path_str.replace("\\", "/").split("/"):
        return None
    cache_key = asset_path_str.strip().replace("\\", "/").lstrip("/")
    if cache_key in ASSET_CACHE and ASSET_CACHE[cache_key].exists():
        return ASSET_CACHE[cache_key]
    filename = Path(cache_key).name
    if not filename or filename not in ("", cache_key) and (not filename.strip()):
        return None
    if not DATASET_QUESTIONS_DIR.exists():
        return None
    # 1. Direct path relative to DATASET_QUESTIONS_DIR
    direct = DATASET_QUESTIONS_DIR / cache_key
    if direct.is_file():
        ASSET_CACHE[cache_key] = direct
        return direct
    # 2. Fast check inside */assets/{filename}
    matches = sorted(DATASET_QUESTIONS_DIR.glob(f"*/assets/{filename}"))
    if matches and matches[0].is_file():
        ASSET_CACHE[cache_key] = matches[0]
        return matches[0]
    # 3. Recursive fallback (first match, cached per request string)
    for p in DATASET_QUESTIONS_DIR.rglob(filename):
        if p.is_file():
            ASSET_CACHE[cache_key] = p
            return p
    return None


@app.get("/")
def get_root():
    """Serve OnePrep-inspired main application."""
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/assets/{asset_name:path}")
def get_asset(asset_name: str):
    file_path = resolve_asset_path(asset_name)
    if not file_path or not file_path.is_file():
        raise HTTPException(status_code=404, detail="Asset not found")
    media_type = None
    suffix = file_path.suffix.lower()
    if suffix == ".svg":
        media_type = "image/svg+xml"
    elif suffix == ".png":
        media_type = "image/png"
    elif suffix in [".jpg", ".jpeg"]:
        media_type = "image/jpeg"
    elif suffix == ".webp":
        media_type = "image/webp"
    return FileResponse(file_path, media_type=media_type)


@app.get("/static/assets/{asset_name:path}")
def get_static_asset(asset_name: str):
    """Handle any relative assets requested when page was loaded under /static/."""
    return get_asset(asset_name)


# Mount static files after specific static routes
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/api/bank")
def get_bank(
    section: Optional[str] = None,
    domain: Optional[str] = None,
    skill: Optional[str] = None,
    status: Optional[str] = None,
    search: Optional[str] = None,
):
    """Return lightweight question bank cards data for OnePrep-style dashboard grid."""
    from database import get_bank_summary
    return get_bank_summary(
        section=section,
        domain=domain,
        skill=skill,
        status=status,
        search=search,
    )


@app.post("/api/reset")
def reset_progress():
    """
    DATA-SAFE: creates a full backup snapshot and NEVER clears live progress.
    (Old destructive wipe is permanently disabled.)
    """
    result = create_fresh_start_backup()
    return result


@app.get("/api/backups")
def list_backups():
    """Get list of past backed-up practice runs."""
    return {"backups": get_backups_list()}


@app.get("/api/backups/{backup_id}")
def view_backup(backup_id: str):
    """Retrieve full attempts history for a specific past backup."""
    details = get_backup_details(backup_id)
    if not details:
        raise HTTPException(status_code=404, detail="Backup run not found")
    return details


@app.get("/api/attempts/log")
def get_current_attempts_log():
    """Get all attempt records logged in current practice session."""
    log_file = Path(__file__).parent / "user_data" / "attempts_log.jsonl"
    attempts = []
    if log_file.exists():
        with open(log_file, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    try:
                        attempts.append(json.loads(line))
                    except Exception:
                        pass
    return {"count": len(attempts), "attempts": attempts}


# Request models
class AnswerSubmission(BaseModel):
    selected_answer: Optional[str] = None
    time_spent_seconds: float = 0.0
    timed_out: bool = False
    confidence: str = "sure"
    error_tag: Optional[str] = None
    timing_telemetry: Optional[Dict[str, Any]] = None
    desmos_expressions: Optional[List[str]] = None
    desmos_state: Optional[Dict[str, Any]] = None


class ErrorTagRequest(BaseModel):
    error_tag: str


class OverrideCorrectnessRequest(BaseModel):
    is_correct: Optional[bool] = None
    attempt_id: Optional[int] = None


class AnnotationsRequest(BaseModel):
    highlights: Optional[List[Any]] = []
    notes_text: Optional[str] = ""
    notes: Optional[str] = ""


class UserSettingsUpdate(BaseModel):
    timer_mode: Optional[str] = None
    custom_timer_seconds: Optional[Any] = None
    lock_on_timeout: Optional[str] = None
    daily_goal: Optional[Any] = None
    sound_enabled: Optional[str] = None
    split_view_enabled: Optional[str] = None


class DalilAskRequest(BaseModel):
    question_id: str
    prompt_type: str = "hint"  # 'hint', 'steps', 'why_wrong', 'concept', 'freeform', 'custom'
    user_query: Optional[str] = ""
    custom_query: Optional[str] = ""
    selected_choice: Optional[str] = None
    user_choice: Optional[str] = None
    desmos_expressions: Optional[List[str]] = []
    desmos_state: Optional[Dict[str, Any]] = None
    time_spent_seconds: Optional[float] = None
    timing_telemetry: Optional[Dict[str, Any]] = None
    provider: Optional[str] = "api"


PreppyAskRequest = DalilAskRequest


class CheckQuestionRequest(BaseModel):
    question_id: str
    rendered_html: Optional[str] = None
    rendered_text: Optional[str] = None


class ApplyQuestionRepairRequest(BaseModel):
    question_id: str
    repaired_question: Dict[str, Any]


class RushSubmitRequest(BaseModel):
    score: int
    correct_count: int
    total_attempted: int
    time_seconds: Optional[int] = None
    time_limit: Optional[int] = None
    mode: str = "mixed"
    player_name: Optional[str] = "Student"
    max_combo: Optional[int] = 1


class VocabStatusRequest(BaseModel):
    status: str


class ScoreCalcRequest(BaseModel):
    rw_mod1: Optional[int] = None
    rw_mod2: Optional[int] = None
    math_mod1: Optional[int] = None
    math_mod2: Optional[int] = None
    rw_m1_correct: Optional[int] = None
    rw_m2_correct: Optional[int] = None
    math_m1_correct: Optional[int] = None
    math_m2_correct: Optional[int] = None



class DailyGoalUpdateRequest(BaseModel):
    math_goal: int = 10
    rw_goal: int = 10


class RemediateAttemptRequest(BaseModel):
    question_id: str
    is_correct: bool = True
    selected_answer: Optional[str] = None


class DalilDiagnoseRequest(BaseModel):
    question_id: str
    user_choice: Optional[str] = None
    time_spent_seconds: Optional[float] = None
    desmos_expressions: Optional[List[str]] = []
    desmos_state: Optional[Dict[str, Any]] = None
    conversation_context: Optional[str] = None
    timing_telemetry: Optional[Dict[str, Any]] = None
    provider: Optional[str] = "api"


class BluebookSessionCreateRequest(BaseModel):
    rw_modules: int = 1
    math_modules: int = 1


class BluebookResponseItem(BaseModel):
    question_id: str
    selected_answer: Optional[str] = None
    time_spent_seconds: float = 60.0
    marked_for_review: bool = False
    timed_out: bool = False
    error_tag: Optional[str] = None
    telemetry: Optional[Dict[str, Any]] = None
    desmos_expressions: Optional[List[str]] = []


class BluebookSessionSubmitRequest(BaseModel):
    session_id: str
    responses: List[BluebookResponseItem]


class BluebookRetryRequest(BaseModel):
    session_id: Optional[str] = None
    question_id: str
    selected_answer: str


@app.get("/api/daily")
def get_daily(limit: int = Query(5, ge=1, le=20)):
    """Get curated daily question pack along with current streak & progress."""
    questions = get_daily_questions(limit=limit)
    analytics = get_analytics_data()
    return {
        "questions": questions,
        "current_streak": analytics["current_streak"],
        "today_solved": analytics["today_solved"],
        "daily_goal": analytics["daily_goal"],
        "total_available": analytics["total_questions"],
    }


@app.get("/api/daily/analytics")
def get_daily_analytics():
    """Get detailed today analytics: total solved, Math/English breakdown, and today's attempt history."""
    return get_today_analytics()


@app.post("/api/daily/settings")
def update_daily_settings(req: DailyGoalUpdateRequest):
    """Save user-configured questions per day for Math and English."""
    return update_daily_goals(math_goal=req.math_goal, rw_goal=req.rw_goal)


@app.post("/api/daily/remediate-attempt")
def remediate_attempt(req: RemediateAttemptRequest):
    """
    Mark mistake attempt as remediated ('understood') in infinite-time review.
    Does not inflate initial first-try baseline score, but flags question as understood.
    """
    return mark_attempt_remediated(question_id=req.question_id, success=req.is_correct)


@app.get("/api/daily/section-questions")
def get_section_daily_questions(section: str = Query("Math"), limit: int = Query(10, ge=1, le=200)):
    """Fetch daily questions specifically for Math or English/Reading & Writing using Smart Questioning."""
    qs = get_daily_section_questions(section=section, limit=limit)
    return {"section": section, "count": len(qs), "questions": qs}


@app.post("/api/bluebook/create")
def create_bluebook_session_endpoint(req: BluebookSessionCreateRequest):
    """Generate an authentic Digital SAT Bluebook practice session with 1 or 2 modules per section."""
    return generate_bluebook_session(rw_modules=req.rw_modules, math_modules=req.math_modules)


@app.post("/api/bluebook/submit")
def submit_bluebook_session_endpoint(req: BluebookSessionSubmitRequest):
    """Submit responses for a completed Bluebook practice session, evaluate results, record attempts, and return review."""
    responses_list = [r.model_dump() for r in req.responses]
    return evaluate_and_save_bluebook_session(session_id=req.session_id, responses=responses_list)


@app.post("/api/bluebook/check-retry")
def check_bluebook_retry_endpoint(req: BluebookRetryRequest):
    """Evaluate retry on a missed Bluebook question without leaking answers on incorrect attempts."""
    return check_bluebook_retry(question_id=req.question_id, selected_answer=req.selected_answer)


@app.get("/api/diagnostic/questions")
def get_diagnostic_test_pack(section: str = Query("Math"), per_skill: int = Query(1, ge=1, le=3)):
    """
    Generate diagnostic test taking 1-2 questions from each and every unique skill.
    Allows students to baseline and systematically map competence across all topics.
    """
    return get_diagnostic_questions(section=section, per_skill=per_skill)


@app.get("/api/skills/competency-map")
def get_skills_competency_map():
    """Get interactive skill competency map across all domains and skills."""
    return get_skill_competency_map()


@app.get("/api/questions")
def list_questions(
    section: Optional[str] = None,
    domain: Optional[str] = None,
    skill: Optional[str] = None,
    question_type: Optional[str] = None,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
):
    """Query questions with optional filters and pagination."""
    return query_questions(
        section=section,
        domain=domain,
        skill=skill,
        question_type=question_type,
        limit=limit,
        offset=offset,
    )


@app.get("/api/questions/{question_id}")
def get_question(question_id: str):
    """Get a specific question by ID."""
    q = get_question_by_id(question_id)
    if not q:
        raise HTTPException(status_code=404, detail="Question not found")
    return q


@app.post("/api/questions/{question_id}/submit")
def submit_answer(question_id: str, sub: AnswerSubmission):
    """Submit an answer, evaluate correctness, and record attempt."""
    q = get_question_by_id(question_id)
    if not q:
        raise HTTPException(status_code=404, detail="Question not found")

    raw_correct = q.get("correct_answers", [])
    if not raw_correct and q.get("rationale_html"):
        from question_service import extract_correct_answers_from_rationale
        raw_correct = extract_correct_answers_from_rationale(q.get("rationale_html"))
        if raw_correct:
            q["correct_answers"] = raw_correct
            try:
                with get_connection() as conn:
                    conn.cursor().execute(
                        "UPDATE questions SET correct_answers_json = ? WHERE id = ?",
                        (json.dumps(raw_correct), q["id"]),
                    )
                    conn.commit()
            except Exception as e:
                logger.warning("Failed to auto-heal correct_answers for %s: %s", q.get("id"), e)

    correct_answers = [str(ans).strip().upper() for ans in raw_correct]
    is_correct = False

    if not sub.timed_out and sub.selected_answer:
        from database import _is_bluebook_answer_correct
        is_correct = _is_bluebook_answer_correct(sub.selected_answer, correct_answers)

    result = record_attempt(
        question_id=q["id"],
        selected_answer=sub.selected_answer,
        is_correct=is_correct,
        time_spent_seconds=sub.time_spent_seconds,
        timed_out=sub.timed_out,
        confidence=sub.confidence,
        error_tag=sub.error_tag,
        timing_telemetry=sub.timing_telemetry,
        desmos_expressions=sub.desmos_expressions,
        desmos_state=sub.desmos_state,
    )

    return {
        "is_correct": is_correct,
        "correct_answers": q.get("correct_answers", []),
        "rationale_html": q.get("rationale_html", ""),
        "rationale_markdown": q.get("rendered_markdown", ""),
        "timed_out": sub.timed_out,
        "time_spent_seconds": sub.time_spent_seconds,
        "confidence": sub.confidence,
        "review_progression": result.get("review_progression"),
    }


@app.post("/api/questions/{question_id}/tag_error")
def tag_error(question_id: str, req: ErrorTagRequest):
    """Set mistake root-cause error tag."""
    tag_mistake_error(question_id, req.error_tag)
    return {"status": "tagged", "error_tag": req.error_tag}


@app.post("/api/questions/{question_id}/override")
def override_question_result(question_id: str, req: Optional[OverrideCorrectnessRequest] = None):
    """
    Override the correctness of a question attempt (swap right <-> wrong).
    Updates attempts, daily logs, mistake bank, and JSONL log.
    """
    from database import override_attempt_correctness
    is_corr = req.is_correct if req else None
    att_id = req.attempt_id if req else None
    try:
        res = override_attempt_correctness(question_id=question_id, new_is_correct=is_corr, attempt_id=att_id)
        return res
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        logger.error(f"Failed to override correctness: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to override correctness: {e}")


@app.get("/api/questions/{question_id}/notes")
@app.get("/api/questions/{question_id}/annotations")
def get_notes(question_id: str):
    """Retrieve saved highlights and sticky notes for question."""
    annot = get_question_annotation(question_id)
    text = annot.get("notes_text", "")
    return {"highlights": annot.get("highlights", []), "notes_text": text, "notes": text}


@app.post("/api/questions/{question_id}/notes")
@app.post("/api/questions/{question_id}/annotations")
def save_notes(question_id: str, req: AnnotationsRequest):
    """Save passage highlights and notes."""
    text = req.notes_text or req.notes or ""
    save_question_annotation(question_id, req.highlights or [], text)
    return {"status": "saved", "notes": text, "notes_text": text}


@app.post("/api/questions/{question_id}/bookmark")
def bookmark_question(question_id: str):
    """Toggle flag/bookmark for review."""
    flagged = toggle_bookmark(question_id)
    return {"status": "success", "flagged": flagged, "is_bookmarked": flagged}


@app.get("/api/questions/{question_id}/similar")
def get_similar_questions(question_id: str, limit: int = 3):
    """Fetch similar Hard questions matching the same domain and skill."""
    q = get_question_by_id(question_id)
    if not q:
        raise HTTPException(status_code=404, detail="Question not found")

    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT * FROM questions
            WHERE domain = ? AND skill = ? AND id != ?
            ORDER BY RANDOM()
            LIMIT ?
            """,
            (q["domain"], q["skill"], q["id"], limit),
        )
        rows = [dict(r) for r in cursor.fetchall()]
        from question_service import _format_question_dict
        return {"similar": [_format_question_dict(r) for r in rows]}


@app.post("/api/question/check")
async def check_question_endpoint(req: CheckQuestionRequest):
    """
    Audit question using the configured AI API against exact screen DOM, visible text,
    and SVG vector graphics to detect OCR typos, broken MathML/LaTeX, or answer mismatches.
    """
    try:
        report = await audit_and_repair_question(
            question_id=req.question_id,
            rendered_html=req.rendered_html,
            rendered_text=req.rendered_text,
        )
        return report
    except Exception as exc:
        logger.error("Error in question check: %s", exc)
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/question/repair/apply")
def apply_question_repair_endpoint(req: ApplyQuestionRepairRequest):
    """
    Permanently apply approved question repairs to both SQLite (practice.db) and sat_dataset files.
    """
    try:
        result = apply_question_repair(
            question_id=req.question_id,
            repaired_data=req.repaired_question,
        )
        return result
    except Exception as exc:
        logger.error("Error applying question repair: %s", exc)
        raise HTTPException(status_code=500, detail=str(exc))


@app.get("/api/analytics")
def get_analytics(
    section: Optional[str] = Query("All"),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
):
    """Get comprehensive analytics, streaks, predictive scoring, domain mastery, and daily trends."""
    return get_analytics_data(section=section, start_date=start_date, end_date=end_date)


@app.get("/api/analytics/trends")
def get_daily_trends_endpoint(
    section: Optional[str] = Query("All"),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
):
    trends = get_daily_trends(section=section, start_date=start_date, end_date=end_date)
    return {"trends": trends, "daily_trends": trends}


@app.get("/api/analytics/skills")
def get_skill_analytics_endpoint(
    section: Optional[str] = Query("All"),
    domain: Optional[str] = Query("All"),
    skill: Optional[str] = Query("All"),
    status: Optional[str] = Query("All"),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
):
    """
    Get deep skill and subskill level analytics: accuracy %, avg speed,
    target benchmarks, speed delta, and automated weakness diagnosis.
    """
    return get_skill_analytics(
        section=section,
        domain=domain,
        skill=skill,
        status=status,
        start_date=start_date,
        end_date=end_date,
    )


@app.get("/api/practice/drill-skill")
def drill_skill_endpoint(
    skill: str = Query(...),
    limit: int = Query(5),
):
    """
    Fetch up to `limit` targeted practice drill questions for an identified weakness skill.
    """
    return {
        "skill": skill,
        "questions": get_skill_drill_questions(skill=skill, limit=limit),
    }


@app.get("/api/mistakes")
def get_mistakes(status: str = "all", section: str = "All"):
    """Get mistake bank questions with spaced repetition stages and status counts."""
    mistakes = get_mistake_bank_questions(status=status, section=section)
    stats = get_spaced_repetition_stats(section=section)
    return {
        "count": len(mistakes),
        "questions": mistakes,
        "mistakes": mistakes,
        "stats": stats,
    }


@app.get("/api/mistakes/{question_id}/details")
def get_mistake_details_endpoint(question_id: str):
    """Get complete stored state for a past mistake including Desmos equations and conversation history."""
    det = get_mistake_details(question_id)
    if not det:
        raise HTTPException(status_code=404, detail="Mistake record not found")
    return det


@app.post("/api/mistakes/{question_id}/master")
def master_mistake(question_id: str):
    """Mark mistake as mastered so it moves out of active mistake bank."""
    mark_mistake_as_mastered(question_id)
    return {"status": "success", "question_id": question_id}


# ---------------------------------------------------------------------------
# ERRORS MODE — every question ever answered wrong, with attempt statistics
# ---------------------------------------------------------------------------
VALID_ERROR_SORTS = {"wrong", "recent", "accuracy", "time", "section"}


@app.get("/api/errors/list")
def get_errors_list(
    section: Optional[str] = Query(None),
    sort: str = Query("wrong"),
    include_mastered: bool = Query(True),
):
    """
    Errors Mode roster: all questions with >=1 incorrect attempt, each annotated
    with right/wrong attempt counts and the details of the last attempt (and the
    last time it was answered wrong) so the student can compare while re-solving.
    """
    if sort not in VALID_ERROR_SORTS:
        raise HTTPException(status_code=422, detail=f"sort must be one of {sorted(VALID_ERROR_SORTS)}")
    items = get_error_review_list(section=section, sort=sort, include_mastered=include_mastered)
    return {"count": len(items), "questions": items, "stats": get_error_review_stats()}


@app.get("/api/errors/analytics")
def get_errors_analytics_endpoint():
    """
    Errors Mode analytics: recovery progress after errors (conquered vs never
    solved), recovery accuracy per domain, weekly trend, recurring wrong
    answers, and time saved on re-solves.
    """
    return get_error_mode_analytics()


@app.get("/api/history")
def get_history(
    limit: int = 15,
    section: Optional[str] = Query(None),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
):
    """Get recent attempts history for analytics log with optional section and date filtering."""
    return {"history": get_recent_attempts(limit=limit, section=section, start_date=start_date, end_date=end_date)}


@app.get("/api/export/mistakes/csv")
def export_mistakes_csv():
    """Export mistake bank as CSV."""
    mistakes = get_mistake_bank_questions()
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Question ID", "Section", "Domain", "Skill", "Difficulty",
        "Incorrect Count", "Error Tag", "Correct Answer", "Rationale"
    ])
    for m in mistakes:
        writer.writerow([
            m.get("id") or m.get("question_id"),
            m.get("section"),
            m.get("domain"),
            m.get("skill"),
            m.get("difficulty"),
            m.get("incorrect_count", 1),
            m.get("error_tag", ""),
            ", ".join(m.get("correct_answers", [])),
            m.get("rationale_html", "")[:300],
        ])

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=sat_mistake_bank.csv"},
    )


@app.get("/api/filters")
def get_filters():
    """Get distinct sections, domains, and skills present in the database."""
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT DISTINCT section, domain, skill FROM questions ORDER BY section, domain, skill")
        rows = cursor.fetchall()

        tree: Dict[str, Dict[str, List[str]]] = {}
        for r in rows:
            sec = r["section"]
            dom = r["domain"]
            skl = r["skill"]
            tree.setdefault(sec, {}).setdefault(dom, []).append(skl)

        return {"filter_tree": tree}


@app.get("/api/settings")
def get_settings():
    """Get user preferences and settings."""
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT key, value FROM user_settings")
        return {r["key"]: r["value"] for r in cursor.fetchall()}


@app.post("/api/settings")
def update_settings(settings: UserSettingsUpdate):
    """Update user preferences."""
    with get_connection() as conn:
        cursor = conn.cursor()
        for key, val in settings.model_dump(exclude_unset=True).items():
            if val is not None:
                cursor.execute(
                    "INSERT INTO user_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                    (key, str(val)),
                )
        conn.commit()
    return {"status": "updated"}


def is_choice_correct(choice: Optional[str], correct_answers: List[Any], rationale: str = "") -> bool:
    if not choice:
        return False
    if not correct_answers and rationale:
        from question_service import extract_correct_answers_from_rationale
        correct_answers = extract_correct_answers_from_rationale(rationale)
    from database import _is_bluebook_answer_correct
    return _is_bluebook_answer_correct(choice, [str(a) for a in correct_answers])


@app.post("/api/dalil/ask")
@app.post("/api/preppy/ask")
async def ask_dalil(req: DalilAskRequest):
    """
    Context-aware Dalil AI assistant powered by the configured API endpoint.
    Provides pedagogical hints, step-by-step breakdowns, error diagnoses,
    concept lessons, and custom answers incorporating official College Board rationales
    and student's live Desmos calculator work.
    """
    q = get_question_by_id(req.question_id)
    if not q:
        raise HTTPException(status_code=404, detail="Question not found")

    user_choice = req.user_choice or req.selected_choice
    user_query = req.user_query or req.custom_query

    # 1. Fetch any existing mistake context (previous choice, Desmos work, conversation history, diagnosis)
    mistake_ctx = get_mistake_details(req.question_id)
    conversation_history = None
    past_diag = None
    if mistake_ctx:
        conversation_history = mistake_ctx.get("conversation_history") or []
        if mistake_ctx.get("ai_diagnosis_summary"):
            past_diag = {
                "summary": mistake_ctx.get("ai_diagnosis_summary"),
                "severity": mistake_ctx.get("ai_severity"),
                "error_category": mistake_ctx.get("ai_error_type"),
                "actionable_fix": mistake_ctx.get("ai_actionable_fix"),
                "pacing_critique": mistake_ctx.get("pacing_critique"),
            }
        if not user_choice and mistake_ctx.get("user_choice"):
            user_choice = mistake_ctx.get("user_choice")

    # 2. Check if mistake diagnosis should be generated concurrently
    is_wrong = user_choice and not is_choice_correct(user_choice, q.get("correct_answers", []))
    should_diagnose = (req.prompt_type == "why_wrong" or is_wrong)

    active_provider = req.provider or "api"

    if should_diagnose:
        # Run tutor query and mistake diagnosis concurrently for maximum responsiveness!
        t_query = query_dalil_ai(
            question=q,
            prompt_type=req.prompt_type,
            user_choice=user_choice,
            desmos_expressions=req.desmos_expressions,
            user_query=user_query,
            timing_telemetry=req.timing_telemetry,
            time_spent_seconds=req.time_spent_seconds,
            provider=active_provider,
            conversation_history=conversation_history,
            past_diagnosis=past_diag,
        )
        t_diag = diagnose_mistake_with_dalil(
            question=q,
            user_choice=user_choice,
            time_spent_seconds=req.time_spent_seconds,
            desmos_expressions=req.desmos_expressions,
            conversation_context=user_query,
            timing_telemetry=req.timing_telemetry,
            provider=active_provider,
        )
        raw_result, raw_diag = await asyncio.gather(t_query, t_diag, return_exceptions=True)
        result = raw_result if not isinstance(raw_result, Exception) else {"success": False, "response": "Could not formulate tutor response."}
        diag = raw_diag if not isinstance(raw_diag, Exception) else None

        if diag:
            try:
                saved = save_mistake_diagnosis(
                    question_id=req.question_id,
                    diagnosis=diag,
                    student_choice=user_choice,
                    time_spent_seconds=req.time_spent_seconds,
                    timing_telemetry=req.timing_telemetry,
                )
                diag["db_status"] = saved.get("status")
                diag["error_tag"] = saved.get("error_tag")
                result["diagnosis"] = diag
            except Exception as e:
                logger.warning("Could not persist auto-generated mistake diagnosis: %s", e)
    else:
        result = await query_dalil_ai(
            question=q,
            prompt_type=req.prompt_type,
            user_choice=user_choice,
            desmos_expressions=req.desmos_expressions,
            user_query=user_query,
            timing_telemetry=req.timing_telemetry,
            time_spent_seconds=req.time_spent_seconds,
            provider=active_provider,
            conversation_history=conversation_history,
            past_diagnosis=past_diag,
        )

    # 3. Automatically save user query & Dalil response into mistake_bank conversation history!
    try:
        query_label = user_query or f"[{req.prompt_type.upper()} request]"
        append_mistake_conversation(
            question_id=req.question_id,
            role="user",
            text=query_label,
            desmos_expressions=req.desmos_expressions,
            desmos_state=req.desmos_state,
            user_choice=user_choice,
        )
        if result.get("response"):
            append_mistake_conversation(
                question_id=req.question_id,
                role="dalil",
                text=result.get("response", ""),
            )
    except Exception as e:
        logger.warning("Could not append to mistake conversation history: %s", e)

    return result


@app.post("/api/dalil/diagnose")
async def dalil_diagnose_endpoint(req: DalilDiagnoseRequest):
    """
    Explicitly generate and persist an authoritative Dalil AI mistake diagnosis report.
    Always returns JSON — never a plain-text 500 (frontend parses res.json() unconditionally).
    """
    q = get_question_by_id(req.question_id)
    if not q:
        raise HTTPException(status_code=404, detail="Question not found")

    try:
        diag = await diagnose_mistake_with_dalil(
            question=q,
            user_choice=req.user_choice,
            time_spent_seconds=req.time_spent_seconds,
            desmos_expressions=req.desmos_expressions,
            conversation_context=req.conversation_context,
            timing_telemetry=req.timing_telemetry,
            provider=req.provider or "api",
        )
    except Exception as exc:
        logger.error("Dalil diagnose AI call failed: %s", exc)
        raise HTTPException(status_code=502, detail=f"Dalil model call failed: {exc}")
    if not isinstance(diag, dict):
        raise HTTPException(status_code=502, detail="Dalil model returned no diagnosis.")

    try:
        saved = save_mistake_diagnosis(
            question_id=req.question_id,
            diagnosis=diag,
            student_choice=req.user_choice,
            time_spent_seconds=req.time_spent_seconds,
            timing_telemetry=req.timing_telemetry,
        )
    except Exception as exc:
        logger.error("Failed to persist mistake diagnosis: %s", exc)
        raise HTTPException(status_code=500, detail=f"Diagnosis generated but could not be saved: {exc}")
    diag["db_status"] = saved.get("status")
    diag["error_tag"] = saved.get("error_tag")

    try:
        append_mistake_conversation(
            question_id=req.question_id,
            role="dalil",
            text=f"🩺 Root-Cause Diagnosis: {diag.get('summary', '')} | Actionable Rule: {diag.get('actionable_fix', '')}",
            desmos_expressions=req.desmos_expressions,
            desmos_state=req.desmos_state,
            user_choice=req.user_choice,
        )
    except Exception as exc:
        logger.warning("Could not append diagnosis to mistake conversation history: %s", exc)
    return diag


@app.get("/api/analytics/mistake-diagnostics")
def get_mistake_diagnostics_endpoint(
    section: Optional[str] = Query("All"),
    start_date: Optional[str] = Query(None),
    end_date: Optional[str] = Query(None),
):
    """
    Get aggregated AI error diagnostics: categories (conceptual, pacing, misread, trap),
    severities (Critical, Moderate, Minor), and top conceptual deficits with optional date filtering.
    """
    return get_mistake_diagnostics_analytics(section=section, start_date=start_date, end_date=end_date)


@app.get("/api/rush/questions")
def get_rush_questions(mode: str = "mixed", limit: int = 30):
    """Fetch rapid-fire questions for Question Rush mode."""
    with get_connection() as conn:
        cursor = conn.cursor()
        if mode == "math":
            cursor.execute("SELECT * FROM questions WHERE section = 'Math' ORDER BY RANDOM() LIMIT ?", (limit,))
        elif mode == "rw":
            cursor.execute("SELECT * FROM questions WHERE section = 'Reading and Writing' ORDER BY RANDOM() LIMIT ?", (limit,))
        else:
            cursor.execute("SELECT * FROM questions ORDER BY RANDOM() LIMIT ?", (limit,))
        from question_service import _format_question_dict
        return {"questions": [_format_question_dict(dict(r)) for r in cursor.fetchall()]}


@app.post("/api/rush/submit")
def submit_rush_score(sub: RushSubmitRequest):
    """Save Question Rush results and update high score."""
    time_sec = sub.time_seconds if sub.time_seconds is not None else (sub.time_limit if sub.time_limit is not None else 60)
    result = save_rush_score(
        score=sub.score,
        correct=sub.correct_count,
        total=sub.total_attempted,
        time_sec=time_sec,
        mode=sub.mode,
        player_name=sub.player_name or "Student",
        max_combo=sub.max_combo or 1,
    )
    result["scores"] = get_rush_high_scores()
    return result


@app.get("/api/rush/leaderboard")
def get_rush_leaderboard(limit: int = 10):
    """Return top Question Rush high scores."""
    scores = get_rush_high_scores(limit=limit)
    return {"high_scores": scores, "scores": scores}


@app.get("/api/vocab")
def get_vocab(status: Optional[str] = None):
    """Get SAT vocabulary words with study counts."""
    words = get_vocab_words(status=status)
    with get_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT COUNT(*) as total FROM vocab_words")
        total = cursor.fetchone()["total"]
        cursor.execute("SELECT COUNT(*) as mastered FROM vocab_words WHERE status = 'mastered'")
        mastered = cursor.fetchone()["mastered"]
        cursor.execute("SELECT COUNT(*) as review FROM vocab_words WHERE status = 'review'")
        review = cursor.fetchone()["review"]
    return {
        "words": words,
        "total": total,
        "total_count": total,
        "mastered": mastered,
        "mastered_count": mastered,
        "review": review,
        "review_count": review,
        "unseen": max(0, total - mastered - review),
        "unseen_count": max(0, total - mastered - review),
    }


@app.post("/api/vocab/{word_id}/status")
def set_vocab_status(word_id: int, req: VocabStatusRequest):
    """Update study status of a vocabulary word."""
    ok = update_vocab_status(word_id, req.status)
    if not ok:
        raise HTTPException(status_code=404, detail="Word not found")
    return {"status": "updated", "word_id": word_id, "new_status": req.status}


@app.post("/api/calculator/score")
def calculate_score(req: ScoreCalcRequest):
    """
    Official Digital SAT Score Calculator.
    Calculates estimated 400-1600 scaled score using College Board's 2-stage adaptive routing.
    """
    rw_m1_val = req.rw_mod1 if req.rw_mod1 is not None else (req.rw_m1_correct if req.rw_m1_correct is not None else 20)
    rw_m2_val = req.rw_mod2 if req.rw_mod2 is not None else (req.rw_m2_correct if req.rw_m2_correct is not None else 20)
    math_m1_val = req.math_mod1 if req.math_mod1 is not None else (req.math_m1_correct if req.math_m1_correct is not None else 18)
    math_m2_val = req.math_mod2 if req.math_mod2 is not None else (req.math_m2_correct if req.math_m2_correct is not None else 18)

    rw_m1 = max(0, min(27, rw_m1_val))
    rw_m2 = max(0, min(27, rw_m2_val))
    math_m1 = max(0, min(22, math_m1_val))
    math_m2 = max(0, min(22, math_m2_val))

    # RW Adaptive Routing: benchmark >= 15 correct in Mod 1
    rw_routed_hard = rw_m1 >= 15
    if rw_routed_hard:
        rw_scaled = int(min(800, max(440, round(440 + ((rw_m1 + rw_m2 - 15) / 39.0) * 360))))
    else:
        rw_scaled = int(min(620, max(200, round(200 + ((rw_m1 + rw_m2) / 35.0) * 420))))

    # Math Adaptive Routing: benchmark >= 13 correct in Mod 1
    math_routed_hard = math_m1 >= 13
    if math_routed_hard:
        math_scaled = int(min(800, max(450, round(450 + ((math_m1 + math_m2 - 13) / 31.0) * 350))))
    else:
        math_scaled = int(min(610, max(200, round(200 + ((math_m1 + math_m2) / 28.0) * 410))))

    # Round to nearest 10s per College Board scoring
    rw_scaled = round(rw_scaled / 10) * 10
    math_scaled = round(math_scaled / 10) * 10
    total_scaled = rw_scaled + math_scaled

    # Percentile estimate
    if total_scaled >= 1520:
        percentile = "99th"
    elif total_scaled >= 1450:
        percentile = "97th"
    elif total_scaled >= 1380:
        percentile = "92nd"
    elif total_scaled >= 1300:
        percentile = "86th"
    elif total_scaled >= 1200:
        percentile = "75th"
    elif total_scaled >= 1100:
        percentile = "60th"
    elif total_scaled >= 1000:
        percentile = "45th"
    else:
        percentile = "25th"

    return {
        "reading_writing": {
            "score": rw_scaled,
            "raw_correct": rw_m1 + rw_m2,
            "total_questions": 54,
            "routed_hard": rw_routed_hard,
            "module1_correct": rw_m1,
            "module2_correct": rw_m2,
        },
        "math": {
            "score": math_scaled,
            "raw_correct": math_m1 + math_m2,
            "total_questions": 44,
            "routed_hard": math_routed_hard,
            "module1_correct": math_m1,
            "module2_correct": math_m2,
        },
        "rw_scaled": rw_scaled,
        "math_scaled": math_scaled,
        "rw_routing": "hard" if rw_routed_hard else "easy",
        "math_routing": "hard" if math_routed_hard else "easy",
        "total_score": total_scaled,
        "total_scaled": total_scaled,
        "percentile": percentile,
    }


@app.get("/api/analytics/focus")
def get_analytics_focus():
    """Return OnePrep 'Focus next' domain mastery progress bars."""
    return {"focus_domains": get_domain_mastery_focus()}


@app.get("/print")
def print_drill(limit: int = 10, section: Optional[str] = None):
    """Render a clean printable mock exam drill sheet."""
    limit = max(1, min(int(limit), 100))
    with get_connection() as conn:
        cursor = conn.cursor()
        query = "SELECT * FROM questions"
        params = []
        if section:
            query += " WHERE section = ?"
            params.append(section)
        query += " ORDER BY RANDOM() LIMIT ?"
        params.append(limit)

        cursor.execute(query, tuple(params))
        from question_service import _format_question_dict
        questions = [_format_question_dict(dict(r)) for r in cursor.fetchall()]

    html_parts = ["""<!DOCTYPE html>
    <html><head><meta charset="utf-8"/><title>SAT Practice Drill Sheet</title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.css"/>
    <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.js"></script>
    <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/contrib/auto-render.min.js"></script>
    <style>
      body { font-family: -apple-system, sans-serif; padding: 40px; color: #111; line-height: 1.5; }
      .q-block { page-break-inside: avoid; margin-bottom: 35px; padding-bottom: 25px; border-bottom: 1px dashed #ccc; }
      .q-header { font-size: 13px; font-weight: bold; color: #666; margin-bottom: 8px; }
      .q-body { font-size: 15px; margin-bottom: 12px; }
      .choice { margin: 6px 0; font-size: 14px; }
      .bubble { display: inline-block; width: 14px; height: 14px; border: 1.5px solid #333; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
      .ans-key { page-break-before: always; margin-top: 40px; }
      @media print { .no-print { display: none; } }
    </style>
    </head><body>
    <div class="no-print" style="margin-bottom:20px;">
      <button onclick="window.print()" style="padding:8px 16px;background:#2563eb;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:bold;">🖨️ Print Test Sheet</button>
    </div>
    <h2>SAT Hard Questions Practice Drill</h2>
    <p style="color:#555;font-size:13px;">Official College Board Educator Question Bank &bull; Dalil Prep</p>
    <hr style="margin: 20px 0; border: none; border-top: 2px solid #000;"/>
    """]

    for idx, q in enumerate(questions, 1):
        html_parts.append(f"""
        <div class="q-block">
          <div class="q-header">QUESTION {idx} &bull; {q.get('section', '?')} &bull; {q.get('domain', '?')} &bull; {q.get('skill', '?')}</div>
          <div class="q-body">{q.get('prompt_html', '')} {q.get('stem_html', '')}</div>
        """)
        if q.get('answer_options'):
            for opt in q['answer_options']:
                html_parts.append(f"""
                <div class="choice"><span class="bubble"></span><strong>{opt['letter']}.</strong> {opt.get('content_html') or opt.get('text')}</div>
                """)
        else:
            html_parts.append("""<div style="margin-top:10px;padding:8px;border:1px solid #999;width:160px;font-size:12px;color:#888;">Student Response: _________</div>""")
        html_parts.append("</div>")

    # Answer Key at end
    html_parts.append("""<div class="ans-key"><h3>Answer Key & Explanations</h3><ol>""")
    for idx, q in enumerate(questions, 1):
        ans = ", ".join(q.get("correct_answers", []))
        html_parts.append(f"""<li><strong>Question {idx}: {ans}</strong><br><span style="font-size:12px;color:#444;">{q.get('rationale_html', '')[:250]}...</span></li><br>""")
    html_parts.append("</ol></div>")

    html_parts.append("""<script>
    document.addEventListener("DOMContentLoaded", () => {
      renderMathInElement(document.body, { delimiters: [{left: "$$", right: "$$", display: true}, {left: "$", right: "$", display: false}] });
    });
    </script></body></html>""")

    return HTMLResponse("".join(html_parts))


if __name__ == "__main__":
    import socket
    import uvicorn
    from database import get_connection

    with get_connection() as conn:
        c = conn.cursor()
        c.execute("SELECT COUNT(*) FROM questions")
        has_questions = c.fetchone()[0] > 0

    if not has_questions and DATASET_QUESTIONS_DIR.exists():
        sync_from_dataset_folder(BASE_DIR / "sat_dataset")

    def _get_lan_ip():
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.settimeout(0.3)
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            s.close()
            return ip
        except Exception:
            return "127.0.0.1"

    lan_ip = _get_lan_ip()
    print("\n" + "=" * 62)
    print("  [*] DALIL PREP IS RUNNING & AVAILABLE ON YOUR WI-FI NETWORK!")
    print("  - Local Access:   http://localhost:8000")
    print(f"  - Network Access: http://{lan_ip}:8000")
    print("  (Connect to the Network URL from any phone, iPad, or PC on this Wi-Fi)")
    print("=" * 62 + "\n")

    uvicorn.run(app, host="0.0.0.0", port=8000)
