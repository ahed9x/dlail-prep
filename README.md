# Dalil Prep — Digital SAT Practice Suite

A complete, ready-to-use local web app for Digital SAT preparation with 627 official-style questions, Bluebook adaptive exam simulation, Desmos graphing calculator, mistake bank with spaced repetition, analytics dashboard, vocab trainer, and optional API-powered AI tutoring.

## Quick Start (Windows)

1. Install **Python 3.10+** from https://python.org (check **"Add Python to PATH"**).
2. Double-click **`run.bat`**.
   - It automatically checks/installs `fastapi`, `uvicorn`, and `httpx`.
   - It starts the server on `http://localhost:8000` and opens your browser.

Or run manually from a terminal in this folder:

```bash
pip install -r requirements.txt
python -u app.py
```

Then open http://localhost:8000 in your browser.

## Optional: Enable AI Tutor & Question Doctor

The entire SAT practice suite (Question Bank, Daily Study, Bluebook Exams, Desmos, Analytics, Mistake Bank, Flashcards) works **without** any API key.

To enable the optional AI Tutor, Mistake Diagnosis, and AI Question Doctor, set these environment variables before starting `run.bat` (works with any OpenAI-compatible API):

```powershell
$env:DALIL_API_BASE_URL="https://api.openai.com/v1"
$env:DALIL_API_KEY="your_api_key_here"
$env:DALIL_MODEL="gpt-4o-mini"
```

See `.env.example` for the full list of supported variables.

## What's Included

- **Clean fresh database (`practice.db`)** — all 627 questions and 25 vocab words preloaded, with zero personal attempt history.
- **Full question assets (`sat_dataset/`)** — all diagrams, SVGs, and question data.
- **Frontend (`static/`)** — SPA interface, Desmos integration, drawing canvas, highlighter, audio cues, and analytics charts.
- **Empty `user_data/`** — ready to record your own practice logs locally.

---

## For AI Agents: Automated Setup Instructions

If you are an AI coding agent setting up Dalil Prep for your user, follow these steps exactly:

1. **Check Python (3.10+ required)**
   - Windows (PowerShell): `python --version` (fallback: `py -3 --version`)
   - macOS / Linux: `python3 --version`
   - If missing, instruct the user to install Python 3.10+ (on Windows, ensure **"Add Python to PATH"** is checked).

2. **Install dependencies (inside this folder)**
   - Recommended (optional venv):
     - Windows (PowerShell):
       ```powershell
       python -m venv .venv
       .\.venv\Scripts\python.exe -m pip install -r requirements.txt
       ```
     - macOS / Linux:
       ```bash
       python3 -m venv .venv
       ./.venv/bin/python -m pip install -r requirements.txt
       ```
   - Or globally (matches `run.bat`):
     ```bash
     python -m pip install -r requirements.txt
     ```

3. **Optional: Configure AI API (do NOT install local LLMs/Ollama/llama.cpp)**
   - The app is **API-only** for AI features and works fully offline without any key.
   - Only if the user supplies an API key/endpoint, set environment variables (never hardcode keys into source files):
     - `DALIL_API_BASE_URL` (default: `https://api.openai.com/v1`)
     - `DALIL_API_KEY` (required only for AI Tutor / Mistake Diagnosis / Question Doctor)
     - `DALIL_MODEL` (default: `gpt-4o-mini`)
     - `DALIL_TIMEOUT_SECONDS` (default: `60`)

4. **Start the server**
   - Windows: run `run.bat` or `python -u app.py` (or `.\.venv\Scripts\python.exe -u app.py`)
   - macOS / Linux: `python3 -u app.py` (or `./.venv/bin/python -u app.py`)
   - Server listens on `http://0.0.0.0:8000` (open `http://localhost:8000`).

5. **Verify the installation**
   - Confirm HTTP 200 on:
     - `http://localhost:8000/`
     - `http://localhost:8000/api/bank`
     - `http://localhost:8000/api/daily?limit=5`
   - Tell the user they can launch it anytime via `run.bat` (Windows) or `python -u app.py` and open `http://localhost:8000`.

6. **Important guardrails**
   - **Do NOT delete, replace, or reset `practice.db`** — it already contains all 627 preloaded questions and 25 vocab words with clean empty progress tables.
   - **Do NOT remove `sat_dataset/` or `static/`** — question diagrams/SVGs and the SPA depend on them.
   - **Do NOT set up local model servers** (Ollama, llama.cpp, etc.) — AI features strictly use the OpenAI-compatible API env vars above.

