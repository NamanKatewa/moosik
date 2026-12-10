import json
import logging
import re
import subprocess
from dataclasses import dataclass
from typing import Any, Dict, Optional

import httpx
from sqlalchemy.orm import Session

from ..config import AGY_CLI_PATH
from ..database import SessionLocal
from ..models import Setting

logger = logging.getLogger("moosik.ai_provider")

SUPPORTED_AI_PROVIDERS = {
    "gemini": {
        "label": "Google Gemini (Free Tier Available)",
        "default_model": "gemini-2.5-flash",
        "default_base_url": "https://generativelanguage.googleapis.com/v1beta",
        "requires_key": True,
    },
    "openai": {
        "label": "OpenAI",
        "default_model": "gpt-4o-mini",
        "default_base_url": "https://api.openai.com/v1",
        "requires_key": True,
    },
    "anthropic": {
        "label": "Anthropic Claude",
        "default_model": "claude-3-5-haiku-latest",
        "default_base_url": "https://api.anthropic.com/v1",
        "requires_key": True,
    },
    "ollama": {
        "label": "Ollama (Local & Free)",
        "default_model": "llama3.1",
        "default_base_url": "http://127.0.0.1:11434",
        "requires_key": False,
    },
    "openai_compatible": {
        "label": "Custom OpenAI-Compatible (Groq / OpenRouter / LM Studio)",
        "default_model": "llama-3.3-70b-versatile",
        "default_base_url": "https://api.groq.com/openai/v1",
        "requires_key": False,
    },
}


@dataclass
class AIConfig:
    provider: str
    api_key: str
    model: str
    base_url: str


def _read_settings_map(db: Optional[Session] = None) -> Dict[str, str]:
    owns_db = db is None
    sess = db or SessionLocal()
    try:
        rows = sess.query(Setting).filter(
            Setting.key.in_(["ai_provider", "ai_api_key", "ai_model", "ai_base_url"])
        ).all()
        return {r.key: (r.value or "").strip() for r in rows}
    except Exception:
        return {}
    finally:
        if owns_db:
            sess.close()


def get_ai_config(db: Optional[Session] = None) -> Optional[AIConfig]:
    settings = _read_settings_map(db)
    provider = settings.get("ai_provider", "").lower()

    if provider == "agy" and AGY_CLI_PATH and AGY_CLI_PATH.exists():
        return AIConfig(provider="agy", api_key="", model="agy", base_url="")

    if provider in SUPPORTED_AI_PROVIDERS:
        meta = SUPPORTED_AI_PROVIDERS[provider]
        api_key = settings.get("ai_api_key", "")
        if meta["requires_key"] and not api_key:
            return None
        model = settings.get("ai_model") or str(meta["default_model"])
        base_url = (settings.get("ai_base_url") or str(meta["default_base_url"])).rstrip("/")
        return AIConfig(provider=provider, api_key=api_key, model=model, base_url=base_url)

    # Auto-fallback to optional local agy only if explicitly installed on the machine and no provider is configured
    if not provider and AGY_CLI_PATH and AGY_CLI_PATH.exists():
        return AIConfig(provider="agy", api_key="", model="agy", base_url="")

    return None


def get_ai_status_info(db: Optional[Session] = None) -> Dict[str, Any]:
    settings = _read_settings_map(db)
    raw_provider = settings.get("ai_provider", "").lower()
    cfg = get_ai_config(db)
    agy_available = bool(AGY_CLI_PATH and AGY_CLI_PATH.exists())

    return {
        "configured": cfg is not None,
        "active_provider": cfg.provider if cfg else None,
        "selected_provider": raw_provider or ("agy" if agy_available else ""),
        "model": cfg.model if cfg else (settings.get("ai_model") or ""),
        "base_url": cfg.base_url if cfg else (settings.get("ai_base_url") or ""),
        "has_api_key": bool(settings.get("ai_api_key")),
        "agy_available": agy_available,
        "providers": SUPPORTED_AI_PROVIDERS,
    }


def _extract_json_payload(raw_text: str) -> Any:
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("AI provider returned an empty response.")

    fence_match = re.search(r"```(?:json)?\s*([\[{].*?[\]}])\s*```", text, re.DOTALL)
    if fence_match:
        return json.loads(fence_match.group(1))

    try:
        return json.loads(text)
    except Exception:
        pass

    arr_match = re.search(r"(\[\s*\{.*\}\s*\])", text, re.DOTALL)
    if arr_match:
        return json.loads(arr_match.group(1))

    obj_match = re.search(r"(\{.*\})", text, re.DOTALL)
    if obj_match:
        return json.loads(obj_match.group(1))

    raise ValueError("AI response did not contain valid JSON.")


def _call_agy_cli(prompt: str, timeout: int = 45) -> str:
    if not AGY_CLI_PATH or not AGY_CLI_PATH.exists():
        raise RuntimeError("Local agy CLI is not installed.")
    proc = subprocess.run(
        [str(AGY_CLI_PATH), "-p", prompt, "--output-format", "json"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=timeout,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"agy CLI error: {proc.stderr.strip() or proc.returncode}")
    raw = proc.stdout.strip()
    try:
        outer = json.loads(raw)
        if isinstance(outer, dict) and "response" in outer:
            return str(outer["response"])
    except Exception:
        pass
    return raw


def _call_gemini(cfg: AIConfig, prompt: str, timeout: int = 45) -> str:
    url = f"{cfg.base_url}/models/{cfg.model}:generateContent"
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.7},
    }
    resp = httpx.post(
        url,
        params={"key": cfg.api_key},
        json=payload,
        timeout=timeout,
    )
    if resp.status_code >= 400:
        raise RuntimeError(f"Gemini API error ({resp.status_code}): {resp.text[:300]}")
    data = resp.json()
    candidates = data.get("candidates") or []
    if not candidates:
        raise RuntimeError("Gemini returned no candidates.")
    parts = candidates[0].get("content", {}).get("parts", [])
    return "".join(str(p.get("text", "")) for p in parts)


def _call_openai_compat(cfg: AIConfig, prompt: str, timeout: int = 45) -> str:
    url = f"{cfg.base_url}/chat/completions"
    headers = {"Content-Type": "application/json"}
    if cfg.api_key:
        headers["Authorization"] = f"Bearer {cfg.api_key}"
    payload = {
        "model": cfg.model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.7,
    }
    resp = httpx.post(url, headers=headers, json=payload, timeout=timeout)
    if resp.status_code >= 400:
        raise RuntimeError(f"OpenAI-compatible API error ({resp.status_code}): {resp.text[:300]}")
    data = resp.json()
    choices = data.get("choices") or []
    if not choices:
        raise RuntimeError("AI provider returned no completion choices.")
    return str(choices[0].get("message", {}).get("content", ""))


def _call_anthropic(cfg: AIConfig, prompt: str, timeout: int = 45) -> str:
    url = f"{cfg.base_url}/messages"
    headers = {
        "x-api-key": cfg.api_key,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }
    payload = {
        "model": cfg.model,
        "max_tokens": 2048,
        "messages": [{"role": "user", "content": prompt}],
    }
    resp = httpx.post(url, headers=headers, json=payload, timeout=timeout)
    if resp.status_code >= 400:
        raise RuntimeError(f"Anthropic API error ({resp.status_code}): {resp.text[:300]}")
    data = resp.json()
    content = data.get("content") or []
    return "".join(str(block.get("text", "")) for block in content if isinstance(block, dict))


def _call_ollama(cfg: AIConfig, prompt: str, timeout: int = 60) -> str:
    url = f"{cfg.base_url}/api/chat"
    payload = {
        "model": cfg.model,
        "messages": [{"role": "user", "content": prompt}],
        "stream": False,
    }
    resp = httpx.post(url, json=payload, timeout=timeout)
    if resp.status_code >= 400:
        raise RuntimeError(f"Ollama error ({resp.status_code}): {resp.text[:300]}")
    data = resp.json()
    return str(data.get("message", {}).get("content", ""))


def generate_ai_json(prompt: str, db: Optional[Session] = None, timeout: int = 45) -> tuple[Any, str]:
    cfg = get_ai_config(db)
    if cfg is None:
        raise RuntimeError(
            "No AI provider configured. Open Settings -> Connections and add a free Gemini API key, OpenAI/Anthropic key, or local Ollama."
        )

    if cfg.provider == "agy":
        text = _call_agy_cli(prompt, timeout=timeout)
    elif cfg.provider == "gemini":
        text = _call_gemini(cfg, prompt, timeout=timeout)
    elif cfg.provider in ("openai", "openai_compatible"):
        text = _call_openai_compat(cfg, prompt, timeout=timeout)
    elif cfg.provider == "anthropic":
        text = _call_anthropic(cfg, prompt, timeout=timeout)
    elif cfg.provider == "ollama":
        text = _call_ollama(cfg, prompt, timeout=max(timeout, 60))
    else:
        raise RuntimeError(f"Unsupported AI provider: {cfg.provider}")

    return _extract_json_payload(text), cfg.provider


def test_ai_connection(db: Optional[Session] = None) -> Dict[str, Any]:
    data, provider = generate_ai_json(
        'Respond ONLY with valid JSON: {"ok": true, "message": "connected"}',
        db=db,
        timeout=20,
    )
    return {
        "success": True,
        "provider": provider,
        "response": data,
    }
