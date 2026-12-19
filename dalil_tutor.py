"""
Dalil AI Tutor Service
======================
API-only backend using any OpenAI-compatible ``/chat/completions`` endpoint
configured via environment variables (``DALIL_API_BASE_URL``, ``DALIL_API_KEY``,
``DALIL_MODEL``). No local AI servers or model loaders.
Generates pedagogical, context-aware Digital SAT coaching based on:
- Official question stem, stimulus, options, domain, skill, and difficulty
- Official College Board rationale explaining why choices are correct/incorrect
- Student's selected answer and active Desmos calculator expressions
"""

import json
import logging
import re
from typing import Any, Dict, List, Optional

from ai_client import API_MODEL, chat_completion

logger = logging.getLogger("DalilTutor")

DALIL_MODEL = API_MODEL



def clean_html(text: Optional[str]) -> str:
    """Clean HTML tags and preserve mathematical alt text and formula expressions."""
    if not text:
        return ""
    # Preserve img alt attributes containing math formulas or expressions
    text = re.sub(r'<img[^>]*alt=["\'](.*?)["\'][^>]*>', r' \1 ', text, flags=re.IGNORECASE)
    # Preserve markdown image alt text
    text = re.sub(r'!\[(.*?)\]\([^)]+\)', r' \1 ', text)
    # Convert block endings to newlines
    text = re.sub(r'<(?:br|/p|/div|/li|/tr|/h[1-6])\s*/?>', '\n', text, flags=re.IGNORECASE)
    # Remove remaining tags
    text = re.sub(r'<[^>]+>', ' ', text)
    # Normalize common spoken math expressions from College Board alt tags
    spoken_math = [
        ("open parenthesis,", "("),
        ("open parenthesis", "("),
        ("close parenthesis,", ")"),
        ("close parenthesis", ")"),
        ("squared", "^2"),
        ("equals", "="),
        ("negative -", "-"),
        (" comma ", ", "),
        ("the square root of,", "\\sqrt("),
        ("the square root of", "\\sqrt("),
        ("end root", ")"),
    ]
    for spoken, math_symbol in spoken_math:
        text = text.replace(spoken, math_symbol)
    text = re.sub(r"\bnegative\s+(?=\d|\()", "-", text)

    # Normalize excessive spaces but preserve paragraphs
    lines = [line.strip() for line in text.splitlines()]
    clean_lines = []
    for line in lines:
        if line:
            clean_lines.append(line)
        elif clean_lines and clean_lines[-1] != "":
            clean_lines.append("")
    return '\n'.join(clean_lines).strip()


def format_timing_telemetry_for_prompt(
    timing_telemetry: Optional[Dict[str, Any]],
    time_spent_seconds: Optional[float] = None,
) -> str:
    """Format granular second-by-second user interaction and typing telemetry for AI context."""
    if not timing_telemetry or not isinstance(timing_telemetry, dict):
        if time_spent_seconds is not None and time_spent_seconds > 0:
            return f"- Total Time Spent: {round(time_spent_seconds, 1)} seconds"
        return "Not recorded"

    total_t = timing_telemetry.get("total_time_seconds")
    if total_t is None or total_t == 0:
        total_t = time_spent_seconds
    total_t_str = f"{round(float(total_t), 1)}s" if total_t is not None else "Unknown"

    first_act = timing_telemetry.get("first_action_seconds")
    first_act_type = timing_telemetry.get("first_action_type", "action")
    first_typed = timing_telemetry.get("first_typed_seconds")
    first_choice = timing_telemetry.get("first_choice_seconds")
    switches = timing_telemetry.get("choice_switches", 0)
    history = timing_telemetry.get("choice_history", [])
    desmos_count = timing_telemetry.get("desmos_interactions", 0)
    first_desmos = timing_telemetry.get("first_desmos_seconds")
    pacing_flag = (timing_telemetry.get("pacing_flag") or "optimal").upper()
    events = timing_telemetry.get("events", [])

    lines = [
        f"- Total Time Spent: {total_t_str} (Pacing Assessment: {pacing_flag})",
    ]
    if first_act is not None:
        lines.append(f"- Time to First Action: {round(float(first_act), 1)}s ({first_act_type}) [Reading & Hesitation delay]")
    if first_typed is not None:
        lines.append(f"- Time Student First Typed: {round(float(first_typed), 1)}s")
    if first_choice is not None:
        lines.append(f"- First Option Selected: {round(float(first_choice), 1)}s")
    if switches > 0:
        hist_str = " → ".join(f"{h.get('choice')} ({h.get('t')}s)" for h in history)
        lines.append(f"- Answer Changes / Second-Guessing: Switched answer {switches} time(s) [{hist_str}]")
    if desmos_count > 0:
        lines.append(f"- Desmos Activity: First used at {first_desmos or 0}s, {desmos_count} calculation/equation entries recorded")

    if events:
        lines.append("- Action Timeline Log:")
        for ev in events[:12]:
            det = f" ({ev.get('detail')})" if ev.get("detail") else ""
            lines.append(f"  • {ev.get('t', 0)}s: {ev.get('action')}{det}")

    return "\n".join(lines)


def build_dalil_prompt(
    question: Dict[str, Any],
    prompt_type: str,
    user_choice: Optional[str] = None,
    desmos_expressions: Optional[List[str]] = None,
    user_query: Optional[str] = None,
    timing_telemetry: Optional[Dict[str, Any]] = None,
    time_spent_seconds: Optional[float] = None,
    past_diagnosis: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, str]]:
    """Construct the system and user messages for the Dalil tutor API."""
    sec = question.get("section", "SAT")
    dom = question.get("domain", "General")
    skl = question.get("skill", "Core Concepts")
    diff = question.get("difficulty", "Standard")
    stem = clean_html(question.get("stem_html") or question.get("prompt_html") or question.get("rendered_markdown") or "")[:6000]
    
    # Options formatting
    opts = question.get("answer_options") or []
    if opts:
        opts_formatted = "\n".join(
            f"- Choice {o.get('letter', '')}: {clean_html(o.get('content_html', ''))}"
            for o in opts
        )
    else:
        opts_formatted = "Student-Produced Response (SPR) - Numeric / Free-response"

    correct_answers = question.get("correct_answers", [])
    correct_str = ", ".join(str(c) for c in correct_answers)

    # Official College Board rationale
    rationale = clean_html(question.get("rationale_html") or question.get("rationale_markdown") or "")

    # Student choice
    student_ans = (user_choice or "").strip()
    if student_ans:
        student_ans_display = f"Choice {student_ans.upper()}"
    else:
        student_ans_display = "Not yet locked (student is working through the problem)"

    # Desmos expressions (capped: model only needs the latest work, not full history)
    desmos_exprs = [e.strip() for e in (desmos_expressions or []) if e and e.strip()][-12:]
    if desmos_exprs:
        desmos_display = "\n".join(f"  {idx+1}. {expr[:300]}" for idx, expr in enumerate(desmos_exprs))
    else:
        desmos_display = "No equations or calculations entered into Desmos yet."

    timing_display = format_timing_telemetry_for_prompt(timing_telemetry, time_spent_seconds)

    # Cap prompt bulk so the 64k context is never blown by long stems/rationales
    stem = stem[:6000]
    rationale = rationale[:4000]
    opts_formatted = opts_formatted[:4000]

    past_diag_section = ""
    if past_diagnosis and isinstance(past_diagnosis, dict):
        past_diag_section = f"""PAST MISTAKE DIAGNOSIS & AUDIT CONTEXT:
- Previous Mistake Root Cause: {past_diagnosis.get('summary', 'Flaw detected')}
- Error Severity: {past_diagnosis.get('severity', 'Moderate')}
- Primary Error Category: {past_diagnosis.get('error_category', 'conceptual')}
- Actionable Test-Day Rule: {past_diagnosis.get('actionable_fix', '')}
- Timing Feedback: {past_diagnosis.get('pacing_critique', 'N/A')}
Note: The student is reviewing this past mistake. Provide continuity with previous discussions.
"""

    system_prompt = (
        "You are Dalil (دليل), the student's personal elite Digital SAT AI coach and mentor. "
        "Your name means 'Guide' and 'Proof' in Arabic.\n\n"
        "Core Persona & Rules:\n"
        "1. You have complete mastery of official College Board Digital SAT question patterns, distractors, "
        "and Desmos graphing calculator shortcuts.\n"
        "2. You are warm, razor-sharp, analytical, and highly pedagogical. Speak directly and concisely to the student.\n"
        "3. You are provided with the official question, all options, the authoritative College Board rationale "
        "(explaining why each choice is right or wrong), the student's selected answer, any expressions they entered in Desmos, "
        "and second-by-second timing telemetry.\n"
        "4. Always format math and algebra using KaTeX/LaTeX syntax: inline math with `$equation$` and display math with `$$equation$$`.\n"
        "8. TIMING & PACING MASTERY: You have real-time access to the student's exact interaction and timing telemetry: "
        "time to first action (reading time), when they first typed into SPR or Desmos, choices clicked, answer switches, "
        "and total time spent relative to official SAT pacing (target ~71s for Math, ~64s for R&W). "
        "If the student asks why they made a mistake, asks about their timing or speed, or if their timing is irregular "
        "(e.g., rushed <20s, freeze/hesitation >45s, second-guessed an answer after 50s, or overtime >90s), "
        "EXPLICITLY analyze their pacing and pinpoint whether timing caused or contributed to the error!"
    )

    # Tailor prompt based on student request type
    ptype = (prompt_type or "hint").lower()
    
    if ptype == "hint":
        intent_instruction = (
            "STUDENT REQUEST: The student needs a strategic HINT to solve this problem.\n"
            "- Give a high-leverage conceptual nudge or clue without spoiling the final answer.\n"
            "- If Math: Point out whether a Desmos graph, table, or slider trick is faster than manual algebra.\n"
            "- If Reading & Writing: Point out the key structural transition or textual evidence to anchor on."
        )
    elif ptype == "steps":
        intent_instruction = (
            "STUDENT REQUEST: The student needs a STEP-BY-STEP breakdown.\n"
            "- Provide a crisp, numbered step-by-step walkthrough from the given information to the final answer.\n"
            "- Highlight both the algebraic/logical method AND the quickest SAT exam technique (including Desmos if applicable).\n"
            "- Conclude clearly showing why the correct answer is the only valid solution."
        )
    elif ptype == "why_wrong":
        intent_instruction = (
            f"STUDENT REQUEST: The student selected {student_ans_display} and wants to know WHY IT IS WRONG.\n"
            "- Specifically diagnose why this choice is an intentional College Board distractor.\n"
            "- Cross-reference the College Board rationale to explain the exact cognitive or algebraic trap.\n"
            "- Inspect the student's Desmos expressions (if any) to see if a calculation error or incorrect formula led to this wrong answer.\n"
            "- Show how to steer clear of this trap on test day."
        )
    elif ptype == "concept":
        intent_instruction = (
            f"STUDENT REQUEST: The student wants to master the core CONCEPT: {skl} ({dom}).\n"
            "- Teach the foundational rule, theorem, or grammatical convention tested here.\n"
            "- Explain the exact ways the College Board tests this concept on the Digital SAT.\n"
            "- Share a golden rule or mental checklist to score 100% on questions of this skill."
        )
    else:  # 'custom' or 'freeform'
        query_text = (user_query or "").strip() or "How do I approach this question?"
        intent_instruction = (
            f"STUDENT CUSTOM QUESTION: \"{query_text}\"\n"
            "- Answer the student's specific question directly and thoroughly.\n"
            "- Refer to the question text, the options, the official rationale, and the student's Desmos calculator expressions as relevant."
        )

    user_message_content = f"""QUESTION CONTEXT:
- Section: {sec}
- Domain: {dom}
- Skill: {skl}
- Difficulty: {diff}

QUESTION PROMPT:
{stem}

ANSWER OPTIONS:
{opts_formatted}

OFFICIAL CORRECT ANSWER:
{correct_str}

OFFICIAL COLLEGE BOARD RATIONALE:
{rationale}

STUDENT WORKSPACE STATE:
- Student's Answer: {student_ans_display}
- Student's Desmos Calculator Work:
{desmos_display}

STUDENT TIMING & INTERACTION TELEMETRY:
{timing_display}

{past_diag_section}
{intent_instruction}
"""

    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_message_content},
    ]
async def query_api_ai(
    question: Dict[str, Any],
    prompt_type: str = "hint",
    user_choice: Optional[str] = None,
    desmos_expressions: Optional[List[str]] = None,
    user_query: Optional[str] = None,
    timing_telemetry: Optional[Dict[str, Any]] = None,
    time_spent_seconds: Optional[float] = None,
    conversation_history: Optional[List[Dict[str, str]]] = None,
    past_diagnosis: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Call the configured OpenAI-compatible API to generate Dalil's pedagogical coaching.
    """
    messages = build_dalil_prompt(
        question=question,
        prompt_type=prompt_type,
        user_choice=user_choice,
        desmos_expressions=desmos_expressions,
        user_query=user_query,
        timing_telemetry=timing_telemetry,
        time_spent_seconds=time_spent_seconds,
        past_diagnosis=past_diagnosis,
    )

    full_messages = [messages[0]]  # system message
    if conversation_history and isinstance(conversation_history, list):
        for turn in conversation_history[-6:]:
            role = "user" if turn.get("role") == "user" else "assistant"
            txt = (turn.get("text") or turn.get("content") or "")[:1500]
            if txt:
                full_messages.append({"role": role, "content": txt})
    full_messages.append(messages[1])  # user message

    try:
        content = await chat_completion(
            full_messages,
            temperature=0.6,
            max_tokens=3800,
        )
        reasoning = ""

        if "<think>" in content:
            think_match = re.search(r"<think>([\s\S]*?)</think>", content)
            if think_match:
                reasoning = think_match.group(1).strip()
            content = re.sub(r"<think>[\s\S]*?</think>", "", content).strip()

        content = re.sub(
            r"^(?:We need answer (?:to )?student|Need diagnose|Need inspect Desmos|Student selected [A-D])[\s\S]*?(?=(?:Choice [A-D]|\*\*|###|The correct|To solve|Here is|When squaring|\n\n))",
            "",
            content,
            flags=re.IGNORECASE,
        ).strip()

        if not content:
            rationale_clean = clean_html(question.get("rationale_html") or question.get("rationale_markdown") or "")
            content = f"**Official College Board Resolution:**\n\n{rationale_clean}" if rationale_clean else "Review question constraints carefully."

        skl = question.get("skill", "SAT Question")
        titles = {
            "hint": f"💡 Dalil's Strategic Clue ({skl})",
            "steps": "📋 Dalil's Step-by-Step Resolution",
            "why_wrong": "🔍 Dalil's Distractor & Trap Analysis",
            "concept": f"📚 Dalil's Concept Mastery: {skl}",
            "custom": "🤖 Dalil's Response",
        }
        title = titles.get(prompt_type.lower(), "🤖 Dalil AI Tutor")

        return {
            "success": True,
            "title": title,
            "response": content,
            "reasoning": reasoning,
            "skill": skl,
            "domain": question.get("domain", ""),
            "section": question.get("section", ""),
            "correct_answer": ", ".join(str(c) for c in question.get("correct_answers", [])),
            "model": DALIL_MODEL,
        }
    except Exception as exc:
        logger.warning("API tutor inference error (%s). Returning official rationale.", exc)
        rationale_snippet = clean_html(question.get("rationale_html") or question.get("rationale_markdown") or "")[:800]
        return {
            "success": False,
            "title": "⚠️ Dalil AI Notice",
            "response": (
                f"Dalil API ({DALIL_MODEL}) is unavailable: {exc}\n\n"
                f"Official College Board Rationale:\n\n> {rationale_snippet}"
            ),
            "reasoning": "",
            "model": DALIL_MODEL,
        }


async def query_dalil_ai(
    question: Dict[str, Any],
    prompt_type: str = "hint",
    user_choice: Optional[str] = None,
    desmos_expressions: Optional[List[str]] = None,
    user_query: Optional[str] = None,
    timing_telemetry: Optional[Dict[str, Any]] = None,
    time_spent_seconds: Optional[float] = None,
    provider: str = "api",
    conversation_history: Optional[List[Dict[str, str]]] = None,
    past_diagnosis: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Dalil AI Tutor entry point (API-only).
    """
    return await query_api_ai(
        question=question,
        prompt_type=prompt_type,
        user_choice=user_choice,
        desmos_expressions=desmos_expressions,
        user_query=user_query,
        timing_telemetry=timing_telemetry,
        time_spent_seconds=time_spent_seconds,
        conversation_history=conversation_history,
        past_diagnosis=past_diagnosis,
    )




def build_diagnosis_prompt(
    question: Dict[str, Any],
    user_choice: Optional[str] = None,
    time_spent_seconds: Optional[float] = None,
    desmos_expressions: Optional[List[str]] = None,
    conversation_context: Optional[str] = None,
    timing_telemetry: Optional[Dict[str, Any]] = None,
) -> List[Dict[str, str]]:
    """Construct system and user messages for mistake diagnosis."""
    sec = question.get("section", "SAT")
    dom = question.get("domain", "General")
    skl = question.get("skill", "Core Concepts")
    diff = question.get("difficulty", "Standard")
    stem = clean_html(question.get("stem_html") or question.get("prompt_html") or question.get("rendered_markdown") or "")[:6000]

    opts = question.get("answer_options") or []
    opts_formatted = "\n".join(
        f"- Choice {o.get('letter', '')}: {clean_html(o.get('content_html', ''))}"
        for o in opts
    ) if opts else "Student-Produced Response (SPR)"

    correct_answers = question.get("correct_answers", [])
    correct_str = ", ".join(str(c) for c in correct_answers)
    rationale = clean_html(question.get("rationale_html") or question.get("rationale_markdown") or "")

    student_ans = (user_choice or "").strip()
    student_ans_display = f"Choice {student_ans.upper()}" if student_ans else "Incorrect answer"
    time_spent_display = f"{round(time_spent_seconds, 1)} seconds" if time_spent_seconds is not None else "Not recorded"

    desmos_exprs = [e.strip() for e in (desmos_expressions or []) if e and e.strip()][-12:]
    desmos_display = "\n".join(f"  {idx+1}. {expr[:300]}" for idx, expr in enumerate(desmos_exprs)) if desmos_exprs else "None"

    chat_display = f"\nRECENT CONVERSATION WITH DALIL:\n{conversation_context.strip()[:2000]}\n" if conversation_context and conversation_context.strip() else ""
    timing_display = format_timing_telemetry_for_prompt(timing_telemetry, time_spent_seconds)
    rationale = rationale[:4000]

    system_prompt = (
        "You are Dalil (دليل), an expert SAT Diagnostic AI examiner. "
        "Your task is to analyze an incorrect student attempt on a Digital SAT question and generate a structured "
        "mistake diagnosis report that accurately identifies the cognitive root cause, problem severity, conceptual deficit, "
        "pacing/timing strategy, and actionable test-day correction.\n\n"
        "You MUST output valid JSON only, inside a ```json ``` block with these exact keys:\n"
        "{\n"
        '  "summary": "Brief 1-2 sentence explanation of why the student erred",\n'
        '  "severity": "Critical" | "Moderate" | "Minor",\n'
        '  "is_conceptual": true | false,\n'
        '  "concept_name": "Exact mathematical theorem or grammatical rule tested (or N/A)",\n'
        '  "error_category": "conceptual" | "pacing" | "misread" | "trap" | "calculation",\n'
        '  "short_on_time": true | false,\n'
        '  "misread_prompt": true | false,\n'
        '  "fell_into_trap": true | false,\n'
        '  "pacing_critique": "Sharp 1-sentence diagnostic note evaluating the student\'s timing, hesitation, rushed guess, or second-guessing strategy",\n'
        '  "actionable_fix": "Clear 1-sentence test-day rule to avoid this mistake next time"\n'
        "}\n\n"
        "Severity Guidelines:\n"
        "- 'Critical': Fundamental conceptual gap or misunderstanding of a core theorem that will reliably cost points.\n"
        "- 'Moderate': Partially understood concept, but vulnerable to SAT distractor traps, algebraic signs, or step omissions.\n"
        "- 'Minor': Simple slip, slight reading rush, or quick computational error where concept was understood.\n"
        "Category Guidelines:\n"
        "- 'conceptual': The student lacked or misremembered the rule/formula/concept.\n"
        "- 'pacing': The student rushed under time pressure or spent too much time and panicked.\n"
        "- 'misread': The student didn't read carefully (e.g. asked for 2x but found x, missed 'NOT', misread condition).\n"
        "- 'trap': The student selected an intentional College Board distractor (e.g., partial solution, opposite polarity).\n"
        "- 'calculation': Calculation or arithmetic slip.\n"
        "Timing & Pacing Directive:\n"
        "- Inspect the student's exact interaction and typing timestamps.\n"
        "- If they delayed >40s before taking action, diagnose hesitation or starting paralysis.\n"
        "- If they answered in <20s, diagnose rushing.\n"
        "- If they switched their choice, note whether second-guessing caused the mistake.\n"
        "Keep each JSON string concise and directly to the point."
    )

    user_message = f"""QUESTION SPECIFICATION:
- Section: {sec}
- Domain: {dom}
- Skill: {skl}
- Difficulty: {diff}

PROMPT:
{stem}

OPTIONS:
{opts_formatted}

OFFICIAL CORRECT ANSWER: {correct_str}
OFFICIAL RATIONALE:
{rationale}

STUDENT SESSION DATA:
- Selected Answer: {student_ans_display}
- Time Spent: {time_spent_display}
- Desmos Expressions:
{desmos_display}

STUDENT TIMING & INTERACTION TELEMETRY:
{timing_display}
{chat_display}
Analyze the root cause and output the JSON diagnosis report."""

    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_message},
    ]

async def diagnose_mistake_with_api(
    question: Dict[str, Any],
    user_choice: Optional[str] = None,
    time_spent_seconds: Optional[float] = None,
    desmos_expressions: Optional[List[str]] = None,
    conversation_context: Optional[str] = None,
    timing_telemetry: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Generate an AI diagnosis report using the configured OpenAI-compatible API.
    """
    messages = build_diagnosis_prompt(
        question=question,
        user_choice=user_choice,
        time_spent_seconds=time_spent_seconds,
        desmos_expressions=desmos_expressions,
        conversation_context=conversation_context,
        timing_telemetry=timing_telemetry,
    )

    try:
        content = await chat_completion(
            messages,
            temperature=0.2,
            max_tokens=3500,
        )
        if "<think>" in content:
            content = re.sub(r"<think>[\s\S]*?</think>", "", content).strip()
        if not content:
            raise ValueError("Empty diagnosis content from model")

        # Parse JSON — try fenced block, then largest {...} span, then whole text
        diag = None
        candidates = []
        fence = re.search(r"```(?:json)?\s*([\s\S]*?)\s*```", content)
        if fence:
            candidates.append(fence.group(1).strip())
        brace = re.search(r"\{[\s\S]*\}", content)
        if brace:
            candidates.append(brace.group(0).strip())
        candidates.append(content.strip())
        last_err = None
        for cand in candidates:
            cand_fixed = cand
            if not cand_fixed.endswith("}"):
                if cand_fixed.count('"') % 2 != 0:
                    cand_fixed += '"'
                cand_fixed += "\n}"
            try:
                diag = json.loads(cand_fixed)
                break
            except Exception as e:
                last_err = e
                continue
        if diag is None or not isinstance(diag, dict):
            raise ValueError(f"Unparseable diagnosis JSON ({last_err}): {content[:300]}")
        sev = str(diag.get("severity", "Moderate")).capitalize()
        if sev not in ["Critical", "Moderate", "Minor"]:
            sev = "Moderate"
        ecat = str(diag.get("error_category", "conceptual")).lower()
        if ecat not in ["conceptual", "pacing", "misread", "trap", "calculation"]:
            ecat = "conceptual"

        pacing_critique = diag.get("pacing_critique", "")
        if not pacing_critique and timing_telemetry:
            flag = timing_telemetry.get("pacing_flag", "optimal")
            t_spent = timing_telemetry.get("total_time_seconds") or time_spent_seconds or 0
            first_act = timing_telemetry.get("first_action_seconds")
            switches = timing_telemetry.get("choice_switches", 0)
            if flag == "rushed":
                pacing_critique = f"Answered hastily in {round(t_spent, 1)}s without testing or verifying distractors."
            elif flag == "hesitant" and first_act:
                pacing_critique = f"Spent {round(first_act, 1)}s before taking first action; practice setting up equations immediately to avoid time crunches."
            elif flag == "second_guessed" and switches:
                pacing_critique = f"Switched answer {switches} time(s); stick to your initial calculation unless you detect an explicit arithmetic error."
            elif flag == "overtime":
                pacing_critique = f"Exceeded target pacing ({round(t_spent, 1)}s); consider pivoting to Desmos or elimination after 60s."
            else:
                pacing_critique = f"Completed in {round(t_spent, 1)}s within target pacing."

        return {
            "success": True,
            "summary": diag.get("summary", "Error analyzing question approach."),
            "severity": sev,
            "is_conceptual": bool(diag.get("is_conceptual", True)),
            "concept_name": diag.get("concept_name", question.get("skill", "Core Concept")),
            "error_category": ecat,
            "short_on_time": bool(diag.get("short_on_time", False)),
            "misread_prompt": bool(diag.get("misread_prompt", False)),
            "fell_into_trap": bool(diag.get("fell_into_trap", False)),
            "pacing_critique": pacing_critique,
            "timing_telemetry": timing_telemetry,
            "actionable_fix": diag.get("actionable_fix", "Review question constraints carefully before choosing."),
            "model": DALIL_MODEL,
        }
    except Exception as exc:
        logger.warning("API diagnosis failed (%s). Returning heuristic fallback.", exc)
        skl = question.get("skill", "SAT Concept")
        return {
            "success": False,
            "summary": f"Incorrect answer on {skl}. Auto-diagnosis was inconclusive ({exc}). Review the official rationale.",
            "severity": "Moderate",
            "is_conceptual": True,
            "concept_name": skl,
            "error_category": "conceptual",
            "short_on_time": False,
            "misread_prompt": False,
            "fell_into_trap": True,
            "pacing_critique": "Pacing was within target range.",
            "timing_telemetry": timing_telemetry,
            "actionable_fix": f"Double check the question condition and verify formulas for {skl}.",
            "model": f"{DALIL_MODEL} heuristic-fallback",
        }


async def diagnose_mistake_with_dalil(
    question: Dict[str, Any],
    user_choice: Optional[str] = None,
    time_spent_seconds: Optional[float] = None,
    desmos_expressions: Optional[List[str]] = None,
    conversation_context: Optional[str] = None,
    timing_telemetry: Optional[Dict[str, Any]] = None,
    provider: str = "api",
) -> Dict[str, Any]:
    """
    Unified mistake diagnosis entry point (API-only).
    """
    return await diagnose_mistake_with_api(
        question=question,
        user_choice=user_choice,
        time_spent_seconds=time_spent_seconds,
        desmos_expressions=desmos_expressions,
        conversation_context=conversation_context,
        timing_telemetry=timing_telemetry,
    )


