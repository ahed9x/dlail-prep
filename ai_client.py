"""
Shared OpenAI-compatible API client
===================================
Cloud/API-only backend for Dalil Prep (no local AI servers or model loaders).

Configure with environment variables:
    DALIL_API_BASE_URL     default: https://api.openai.com/v1
    DALIL_API_KEY          required to call the API (no hardcoded keys)
    DALIL_MODEL            default: gpt-4o-mini
    DALIL_TIMEOUT_SECONDS  default: 60
"""

import logging
import os
from typing import Any, Dict, List, Optional

import httpx

logger = logging.getLogger("DalilAPIClient")

API_BASE_URL = os.getenv("DALIL_API_BASE_URL", "https://api.openai.com/v1").rstrip("/")
API_KEY = os.getenv("DALIL_API_KEY", "").strip()
API_MODEL = os.getenv("DALIL_MODEL", "gpt-4o-mini").strip()
API_TIMEOUT_SECONDS = float(os.getenv("DALIL_TIMEOUT_SECONDS", "60.0"))


def is_api_configured() -> bool:
    """Return True when an API key is provided via environment variables."""
    return bool(API_KEY)


async def chat_completion(
    messages: List[Dict[str, Any]],
    temperature: float = 0.6,
    max_tokens: int = 3800,
    extra_payload: Optional[Dict[str, Any]] = None,
) -> str:
    """
    Send an OpenAI-compatible chat completion request and return the text response.

    Raises RuntimeError with a clear message if the API is not configured or fails.
    """
    if not API_KEY:
        raise RuntimeError(
            "DALIL_API_KEY is not set. Set DALIL_API_KEY (and optionally "
            "DALIL_API_BASE_URL and DALIL_MODEL) to enable AI features."
        )

    payload: Dict[str, Any] = {
        "model": API_MODEL,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": False,
    }
    if extra_payload:
        payload.update(extra_payload)

    headers = {
        "Authorization": f"Bearer {API_KEY}",
        "Content-Type": "application/json",
    }

    try:
        async with httpx.AsyncClient(timeout=API_TIMEOUT_SECONDS) as client:
            resp = await client.post(
                f"{API_BASE_URL}/chat/completions",
                headers=headers,
                json=payload,
            )
    except httpx.HTTPError as exc:
        raise RuntimeError(f"Could not reach API endpoint {API_BASE_URL}: {exc}") from exc

    if resp.status_code != 200:
        raise RuntimeError(f"API returned HTTP {resp.status_code}: {resp.text[:500]}")

    try:
        data = resp.json()
    except Exception as exc:
        raise RuntimeError(f"API returned invalid JSON: {exc}") from exc

    choices = data.get("choices") or []
    if not choices:
        raise RuntimeError(f"API returned no choices: {str(data)[:300]}")

    message = choices[0].get("message") or {}
    content = message.get("content")
    if content is None:
        content = choices[0].get("text") or ""
    content = str(content).strip()

    if not content:
        raise RuntimeError("API returned an empty response")

    return content


def api_status() -> Dict[str, Any]:
    """Small diagnostic snapshot for status/health endpoints."""
    return {
        "engine": "api",
        "base_url": API_BASE_URL,
        "model": API_MODEL,
        "configured": is_api_configured(),
    }
