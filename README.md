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
