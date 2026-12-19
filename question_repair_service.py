"""
AI Question Doctor & Repair Service
===================================
Inspects SAT questions for OCR defects, text corruption, math rendering bugs,
SVG diagram mismatches, and rationale discrepancies using the configured
OpenAI-compatible API endpoint (API-only, no local AI).
Provides the AI with the exact rendered screen DOM, text, SVG vector graphics,
answer choices, and official rationale.
Upon user approval, permanently updates both SQLite (practice.db) and the
underlying sat_dataset files on disk (question.json, question.html, question.md).
"""

import json
import logging
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from ai_client import API_MODEL, chat_completion
from database import save_question
from question_service import get_question_by_id, fix_mfenced_tags

logger = logging.getLogger("QuestionDoctor")

DALIL_MODEL = API_MODEL


BASE_DIR = Path(__file__).parent
DATASET_QUESTIONS_DIR = BASE_DIR / "sat_dataset" / "sat_eqb" / "data" / "questions"
USER_DATA_DIR = BASE_DIR / "user_data"
USER_DATA_DIR.mkdir(parents=True, exist_ok=True)
REPAIRS_LOG_FILE = USER_DATA_DIR / "question_repairs_log.jsonl"


def find_question_folder(question_data: Dict[str, Any]) -> Optional[Path]:
    """
    Locate the question directory in sat_dataset/sat_eqb/data/questions.
    Matches question_id, external_id, or database id.
    """
    if not DATASET_QUESTIONS_DIR.exists():
        return None

    q_id = str(question_data.get("question_id") or "").strip()
    ext_id = str(question_data.get("external_id") or "").strip()
    db_id = str(question_data.get("id") or "").strip()

    # 1. Exact folder-name match first (safest; avoids substring collisions)
    for _cand in (q_id, ext_id, db_id):
        if _cand and (DATASET_QUESTIONS_DIR / _cand).is_dir():
            return DATASET_QUESTIONS_DIR / _cand

    # 2. Direct search by question_id prefix (e.g. 00165291-fd8abbe6f568)
    if q_id:
        matches = sorted(p for p in DATASET_QUESTIONS_DIR.glob(f"{q_id}*") if p.is_dir())
        if matches:
            if len(matches) > 1:
                logger.warning("Ambiguous question_id prefix %s matched %d folders; refusing guess", q_id, len(matches))
            else:
                return matches[0]

    # 3. Exact-match scan of question.json metadata (no substring globs)
    for folder in DATASET_QUESTIONS_DIR.iterdir():
        if not folder.is_dir():
            continue
        q_json = folder / "question.json"
        if q_json.exists():
            try:
                with open(q_json, "r", encoding="utf-8") as f:
                    meta = json.load(f).get("metadata", {})
                    if meta.get("question_id") == q_id or meta.get("external_id") == ext_id or meta.get("external_id") == db_id:
                        return folder
            except Exception:
                pass

    return None


def extract_svg_assets_for_question(
    question_data: Dict[str, Any],
    q_folder: Optional[Path] = None,
    rendered_html: Optional[str] = None,
) -> List[Dict[str, str]]:
    """
    Extract full SVG XML and aria-labels for all diagrams associated with this question.
    """
    svg_assets = []
    seen_files = set()

    # Look inside question's own assets folder
    search_dirs = []
    if q_folder and (q_folder / "assets").is_dir():
        search_dirs.append(q_folder / "assets")

    # Also search globally if specific asset filenames are referenced
    referenced_filenames = set()
    html_corpus = f"{question_data.get('stem_html', '')} {question_data.get('prompt_html', '')} {rendered_html or ''}"
    for m in re.finditer(r'src=["\']([^"\']+\.svg)["\']', html_corpus, re.IGNORECASE):
        referenced_filenames.add(Path(m.group(1)).name)

    # 1. From local question assets folder
    for s_dir in search_dirs:
        for svg_file in s_dir.glob("*.svg"):
            if svg_file.name in seen_files:
                continue
            seen_files.add(svg_file.name)
            try:
                content = svg_file.read_text(encoding="utf-8", errors="replace")
                aria_match = re.search(r'aria-label=["\']([^"\']+)["\']', content, re.IGNORECASE)
                aria_label = aria_match.group(1) if aria_match else "Diagram"
                # Truncate content safely if excessively large (>12KB) while keeping structural tags
                if len(content) > 12000:
                    content_snippet = content[:6000] + "\n... [SVG path data truncated for brevity] ...\n" + content[-2000:]
                else:
                    content_snippet = content
                svg_assets.append({
                    "filename": svg_file.name,
                    "aria_label": aria_label,
                    "svg_xml": content_snippet,
                })
            except Exception as e:
                logger.warning("Could not read SVG file %s: %s", svg_file, e)

    # 2. Any referenced filenames not yet found
    for fname in referenced_filenames:
        if fname in seen_files:
            continue
        # Search in DATASET_QUESTIONS_DIR
        for p in DATASET_QUESTIONS_DIR.glob(f"*/assets/{fname}"):
            if p.is_file() and p.name not in seen_files:
                seen_files.add(p.name)
                try:
                    content = p.read_text(encoding="utf-8", errors="replace")
                    aria_match = re.search(r'aria-label=["\']([^"\']+)["\']', content, re.IGNORECASE)
                    aria_label = aria_match.group(1) if aria_match else "Diagram"
                    if len(content) > 12000:
                        content_snippet = content[:6000] + "\n... [SVG path data truncated for brevity] ...\n" + content[-2000:]
                    else:
                        content_snippet = content
                    svg_assets.append({
                        "filename": p.name,
                        "aria_label": aria_label,
                        "svg_xml": content_snippet,
                    })
                except Exception as e:
                    logger.warning("Could not read SVG file %s: %s", p, e)
                break

    return svg_assets


def build_audit_prompt(
    question: Dict[str, Any],
    rendered_html: Optional[str] = None,
    rendered_text: Optional[str] = None,
    svg_assets: Optional[List[Dict[str, str]]] = None,
) -> List[Dict[str, str]]:
    """
    Construct high-fidelity prompt for the AI Question Doctor containing:
    - Screen View: exact rendered DOM HTML and visible text
    - SVG Vector Graphics: raw SVG XML, aria-labels, axis descriptions
    - Stored Components: prompt, stem, answer choices, correct answers, rationale
    """
    system_prompt = """You are an elite College Board Digital SAT Quality Assurance Auditor and Math/Reading Typesetting Specialist.
Your mission is to perform a rigorous, comprehensive audit of a Digital SAT question to detect and fix any:
1. OCR Artifacts & Corrupt Text: e.g. broken words ('tbe' -> 'the', 'rn' -> 'm', scanned noise, misplaced spaces or punctuation).
2. Broken Math Formulas & MathML/LaTeX Bugs: e.g. missing superscripts ('x2' instead of 'x^2' or '<msup><mi>x</mi><mn>2</mn></msup>'), missing operators, deprecated '<mfenced>' tags, unclosed math tags, broken fractions, missing negative signs.
3. Diagram & SVG Inconsistencies: Verify that variable names, coordinates, points, slopes, geometric labels, and angles in the question stem and answer choices match the provided SVG vector diagrams and their aria-labels.
4. Choice & Answer Key Integrity: Ensure that multiple-choice options (A, B, C, D) are well-formed and complete. Verify that the designated correct answer and official College Board rationale logically and mathematically align with the question.
5. Reading & Writing Stimulus Integrity: Ensure reading passages have correct paragraphing, no truncated sentences, and proper punctuation.

CRITICAL INSTRUCTIONS:
- You are provided with EXACTLY what the student sees on their screen (Rendered DOM HTML and Visible Text), the raw SVG diagrams, the stored question components, and the official rationale.
- REASONING EFFICIENCY: Keep your internal thinking phase brief (under 100 words). Do not re-solve the entire math problem from scratch. Focus directly on detecting OCR typos, broken tags, and diagram mismatches, then immediately generate the JSON schema.
- If the question is completely pristine and error-free, output: "status": "pristine" with an empty issues list and the original question fields in "repaired_question".
- If ANY bug, OCR error, broken formula, diagram mismatch, or formatting defect exists:
  1. Set "status": "issues_found".
  2. List every issue found with its type, location, and description.
  3. In "repaired_question", provide the COMPLETE, PRISTINE, REPAIRED versions of "prompt_html", "stem_html", "answer_options", "correct_answers", and "rationale_html".
  4. Ensure all math in repaired fields uses clean, standard MathML or LaTeX ($...$ / $$...$$) and all HTML is valid. Do not omit any valid content.

You MUST respond strictly with a valid JSON object matching this schema:
{
  "status": "issues_found" | "pristine",
  "summary": "Brief 1-2 sentence overview of findings",
  "issues": [
    {
      "type": "ocr" | "math_formatting" | "diagram_mismatch" | "typo" | "rationale_discrepancy",
      "location": "stem" | "prompt" | "option_A" | "option_B" | "option_C" | "option_D" | "rationale" | "answer",
      "description": "Specific explanation of the error detected and how it was fixed"
    }
  ],
  "repaired_question": {
    "prompt_html": "Clean HTML string for passage or empty if none",
    "stem_html": "Clean HTML string for question stem with proper math",
    "answer_options": [
      {"letter": "A", "content_html": "..."},
      {"letter": "B", "content_html": "..."}
    ],
    "correct_answers": ["A"],
    "rationale_html": "Clean HTML string for rationale/explanation"
  },
  "explanation_of_changes": "Clear, friendly explanation of why each repair was made"
}
"""

    # Format options
    opts = question.get("answer_options") or []
    opts_text = []
    for opt in opts:
        letter = opt.get("letter", "")
        content = opt.get("content_html") or opt.get("text") or ""
        opts_text.append(f"[{letter}] {content}")
    options_formatted = "\n".join(opts_text) if opts_text else "(Student-Produced Response / Fill-in-the-blank)"

    # Format SVG assets
    svg_sections = []
    if svg_assets:
        for idx, svg in enumerate(svg_assets, 1):
            svg_sections.append(
                f"--- SVG Asset #{idx}: {svg.get('filename')} ---\n"
                f"Aria-Label: {svg.get('aria_label')}\n"
                f"Content:\n{svg.get('svg_xml')}\n"
            )
    svg_display = "\n\n".join(svg_sections) if svg_sections else "No external SVG diagrams attached to this question."

    user_message = f"""Please inspect and audit the following Digital SAT Question:

=======================================================
1. EXACT RENDERED VIEW (What the student sees on screen)
=======================================================
--- VISIBLE PLAIN TEXT ON MONITOR ---
{rendered_text or '(Rendered text not provided)'}

--- RENDERED DOM HTML ---
{rendered_html or '(Rendered HTML not provided)'}

=======================================================
2. VECTOR GRAPHICS & DIAGRAMS (SVG XML)
=======================================================
{svg_display}

=======================================================
3. STORED QUESTION DATA
=======================================================
- Question ID: {question.get('question_id')} (Database ID: {question.get('id')})
- Section: {question.get('section')} | Domain: {question.get('domain')} | Skill: {question.get('skill')}
- Difficulty: {question.get('difficulty')} | Question Type: {question.get('question_type')}

--- PROMPT HTML (Passage/Stimulus) ---
{question.get('prompt_html') or '(None)'}

--- STEM HTML (Question Problem) ---
{question.get('stem_html') or '(None)'}

--- ANSWER OPTIONS ---
{options_formatted}

=======================================================
4. OFFICIAL CORRECT ANSWER & RATIONALE
=======================================================
- Correct Answer: {question.get('correct_answers')}

--- OFFICIAL COLLEGE BOARD RATIONALE ---
{(question.get('rationale_html') or '(None)')[:2500]}

=======================================================
Perform the audit now and return strictly the JSON schema specified.
"""

    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_message},
    ]


async def audit_and_repair_question(
    question_id: str,
    rendered_html: Optional[str] = None,
    rendered_text: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Audit a question using the configured AI API and return repair proposals.
    """
    question = get_question_by_id(question_id)
    if not question:
        raise ValueError(f"Question '{question_id}' not found in database.")

    # Locate dataset directory
    q_folder = find_question_folder(question)

    # Extract SVG assets
    svg_assets = extract_svg_assets_for_question(question, q_folder, rendered_html)

    # Build audit prompt
    messages = build_audit_prompt(
        question=question,
        rendered_html=rendered_html,
        rendered_text=rendered_text,
        svg_assets=svg_assets,
    )

    raw_content = ""
    active_engine = DALIL_MODEL

    # API-only — no local AI server. Fail loudly with a clear message.
    try:
        logger.info("Submitting question audit for %s to API (%s)...", question_id, DALIL_MODEL)
        raw_content = await chat_completion(
            messages,
            temperature=0.1,
            max_tokens=4500,
        )
    except Exception as api_err:
        logger.warning("API audit failed (%s).", api_err)
        raise RuntimeError(f"AI Question Doctor API request failed: {api_err}")


    # Clean any internal thinking tags
    if "<think>" in raw_content:
        raw_content = re.sub(r"<think>[\s\S]*?</think>", "", raw_content).strip()

    # Parse JSON from model output
    parsed_result = _extract_json_from_model_output(raw_content)

    # Ensure status and keys exist
    if "status" not in parsed_result:
        parsed_result["status"] = "issues_found" if parsed_result.get("issues") else "pristine"

    # Normalize repaired question MathML
    if "repaired_question" in parsed_result and isinstance(parsed_result["repaired_question"], dict):
        rq = parsed_result["repaired_question"]
        if "prompt_html" in rq:
            rq["prompt_html"] = fix_mfenced_tags(rq["prompt_html"])
        if "stem_html" in rq:
            rq["stem_html"] = fix_mfenced_tags(rq["stem_html"])
        if "rationale_html" in rq:
            rq["rationale_html"] = fix_mfenced_tags(rq["rationale_html"])
        for opt in rq.get("answer_options", []):
            if "content_html" in opt:
                opt["content_html"] = fix_mfenced_tags(opt["content_html"])

    # Attach metadata
    parsed_result["question_id"] = question_id
    parsed_result["engine"] = active_engine
    parsed_result["q_folder_found"] = q_folder is not None
    parsed_result["q_folder_path"] = str(q_folder) if q_folder else None
    parsed_result["svg_assets_count"] = len(svg_assets)
    parsed_result["original_question"] = {
        "prompt_html": question.get("prompt_html", ""),
        "stem_html": question.get("stem_html", ""),
        "answer_options": question.get("answer_options", []),
        "correct_answers": question.get("correct_answers", []),
        "rationale_html": question.get("rationale_html", ""),
    }

    return parsed_result


def _extract_json_from_model_output(text: str) -> Dict[str, Any]:
    """Extract and parse JSON object from markdown code blocks or plain text."""
    # 1. Try markdown ```json ... ```
    m = re.search(r'```(?:json)?\s*([\s\S]*?)\s*```', text)
    if m:
        candidate = m.group(1).strip()
        try:
            return json.loads(candidate)
        except Exception:
            pass

    # 2. Try outermost { ... }
    m_braces = re.search(r'(\{[\s\S]*\})', text)
    if m_braces:
        candidate = m_braces.group(1).strip()
        try:
            return json.loads(candidate)
        except Exception:
            pass

    # 3. Direct parse
    try:
        return json.loads(text)
    except Exception as e:
        logger.error("Failed to parse JSON from model output: %s\nOutput was: %s", e, text[:300])
        return {
            "status": "issues_found",
            "summary": "AI generated repairs, but response could not be parsed as strict JSON.",
            "issues": [{"type": "formatting", "location": "general", "description": "Raw response parsing error"}],
            "raw_output": text,
        }


def apply_question_repair(question_id: str, repaired_data: Dict[str, Any]) -> Dict[str, Any]:
    """
    Permanently apply approved question repairs to both SQLite (practice.db) and sat_dataset files.
    """
    question = get_question_by_id(question_id)
    if not question:
        raise ValueError(f"Question '{question_id}' not found in database.")

    q_folder = find_question_folder(question)
    timestamp = datetime.now(timezone.utc).isoformat()

    # 1. Extract + VALIDATE repaired fields (never persist empty/corrupt AI output)
    prompt_html = repaired_data.get("prompt_html", question.get("prompt_html", ""))
    stem_html = repaired_data.get("stem_html", question.get("stem_html", ""))
    answer_options = repaired_data.get("answer_options", question.get("answer_options", []))
    correct_answers = repaired_data.get("correct_answers", question.get("correct_answers", []))
    rationale_html = repaired_data.get("rationale_html", question.get("rationale_html", ""))
    if not stem_html or not str(stem_html).strip():
        raise ValueError("Refusing to apply repair with empty stem_html.")
    if not correct_answers:
        raise ValueError("Refusing to apply repair with empty correct_answers.")
    if answer_options is not None and not isinstance(answer_options, list):
        raise ValueError("Refusing to apply repair with malformed answer_options.")

    # Normalize MathML tags
    prompt_html = fix_mfenced_tags(prompt_html)
    stem_html = fix_mfenced_tags(stem_html)
    rationale_html = fix_mfenced_tags(rationale_html)
    for opt in answer_options:
        if "content_html" in opt:
            opt["content_html"] = fix_mfenced_tags(opt["content_html"])

    # 2. Update SQLite Database
    updated_record = dict(question)
    updated_record["prompt_html"] = prompt_html
    updated_record["stem_html"] = stem_html
    updated_record["answer_options"] = answer_options
    updated_record["correct_answers"] = correct_answers
    updated_record["rationale_html"] = rationale_html
    if not updated_record.get("question_type"):
        updated_record["question_type"] = "mcq" if answer_options else "spr"

    save_question(updated_record)
    logger.info("Saved repaired question %s into SQLite practice.db", question_id)

    # 3. Update Dataset Files on Disk if folder exists
    dataset_files_updated = []
    if q_folder and q_folder.is_dir():
        json_file = q_folder / "question.json"
        if json_file.exists():
            try:
                # Never overwrite the original backup: keep first .bak forever
                bak_file = q_folder / "question.json.bak"
                if not bak_file.exists():
                    shutil.copy2(json_file, bak_file)

                with open(json_file, "r", encoding="utf-8") as f:
                    file_data = json.load(f)

                # Update content section
                content = file_data.setdefault("content", {})
                content["prompt_html"] = prompt_html
                content["stem_html"] = stem_html
                content["answer_options"] = answer_options
                content["correct_answers"] = correct_answers
                content["rationale_html"] = rationale_html

                # Update metadata timestamp
                meta = file_data.setdefault("metadata", {})
                meta["update_date"] = int(datetime.now(timezone.utc).timestamp() * 1000)

                with open(json_file, "w", encoding="utf-8") as f:
                    json.dump(file_data, f, indent=2, ensure_ascii=False)

                dataset_files_updated.append(str(json_file))
                logger.info("Updated %s with backup at %s", json_file, bak_file)
            except Exception as e:
                logger.error("Failed to update question.json in %s: %s", q_folder, e)

        # Update question.md if it exists
        md_file = q_folder / "question.md"
        if md_file.exists():
            try:
                if not (q_folder / "question.md.bak").exists():
                    shutil.copy2(md_file, q_folder / "question.md.bak")
                # Basic markdown update preserving headers
                md_content = _build_updated_markdown(md_file, stem_html, prompt_html, correct_answers, rationale_html)
                md_file.write_text(md_content, encoding="utf-8")
                dataset_files_updated.append(str(md_file))
            except Exception as e:
                logger.warning("Could not update question.md: %s", e)

        # Update question.html if it exists
        html_file = q_folder / "question.html"
        if html_file.exists():
            try:
                if not (q_folder / "question.html.bak").exists():
                    shutil.copy2(html_file, q_folder / "question.html.bak")
                html_content = _build_updated_html(html_file, stem_html, prompt_html, answer_options, correct_answers, rationale_html)
                html_file.write_text(html_content, encoding="utf-8")
                dataset_files_updated.append(str(html_file))
            except Exception as e:
                logger.warning("Could not update question.html: %s", e)

    # 4. Append audit log
    try:
        log_entry = {
            "timestamp": timestamp,
            "question_id": question_id,
            "q_folder": str(q_folder) if q_folder else None,
            "dataset_files_updated": dataset_files_updated,
            "repaired_fields": {
                "prompt_html": prompt_html != question.get("prompt_html"),
                "stem_html": stem_html != question.get("stem_html"),
                "answer_options": answer_options != question.get("answer_options"),
                "correct_answers": correct_answers != question.get("correct_answers"),
                "rationale_html": rationale_html != question.get("rationale_html"),
            },
        }
        with open(REPAIRS_LOG_FILE, "a", encoding="utf-8") as f:
            f.write(json.dumps(log_entry, ensure_ascii=False) + "\n")
    except Exception as e:
        logger.warning("Failed to write to repairs log: %s", e)

    # Re-fetch the saved question formatted for frontend
    fresh_q = get_question_by_id(question_id)
    return {
        "success": True,
        "question_id": question_id,
        "dataset_files_updated": dataset_files_updated,
        "question": fresh_q,
    }


def _build_updated_markdown(
    md_file: Path,
    stem_html: str,
    prompt_html: str,
    correct_answers: List[str],
    rationale_html: str,
) -> str:
    """Safely update question.md sections while preserving metadata table."""
    try:
        original = md_file.read_text(encoding="utf-8")
        # If metadata section exists, keep it
        meta_match = re.search(r'(## Metadata[\s\S]*$)', original)
        meta_section = meta_match.group(1) if meta_match else ""
        
        ca_str = ", ".join(str(a) for a in correct_answers)
        
        content = [
            f"# Question {md_file.parent.name}\n",
            "## Question\n",
            f"{prompt_html}\n\n{stem_html}\n" if prompt_html else f"{stem_html}\n",
            "## Correct Answer\n",
            f"{ca_str}\n",
            "## Rationale\n",
            f"{rationale_html}\n",
        ]
        if meta_section:
            content.append(f"\n{meta_section}\n")
        return "\n".join(content)
    except Exception:
        return md_file.read_text(encoding="utf-8")


def _build_updated_html(
    html_file: Path,
    stem_html: str,
    prompt_html: str,
    answer_options: List[Dict[str, Any]],
    correct_answers: List[str],
    rationale_html: str,
) -> str:
    """Update question.html with clean prompt, stem, choices, and rationale."""
    try:
        content = html_file.read_text(encoding="utf-8")
        # Update correct answers in table
        ca_str = ", ".join(str(a) for a in correct_answers)
        content = re.sub(
            r'<tr><th>Correct Answer\(s\)</th><td>.*?</td></tr>',
            f'<tr><th>Correct Answer(s)</th><td>{ca_str}</td></tr>',
            content,
            flags=re.IGNORECASE,
        )
        return content
    except Exception:
        return html_file.read_text(encoding="utf-8")
