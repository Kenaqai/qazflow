"""Необязательная LLM для AI-аналитика (свободные вопросы по данным).

QAZFLOW_LLM=ollama     — локальная модель через Ollama (данные не покидают компьютер);
QAZFLOW_LLM=anthropic  — Claude API (нужен ANTHROPIC_API_KEY в .env; данные смены отправляются
                         в облако — включайте только с разрешения предприятия);
не задано              — LLM нет, работает офлайн-аналитик в браузере.
"""
from __future__ import annotations

import json
import os
import urllib.request


def provider():
    p = os.environ.get("QAZFLOW_LLM", "").lower()
    if not p and os.environ.get("QAZFLOW_AI", "").lower() == "ollama":
        p = "ollama"
    return p


def status():
    p = provider()
    if p == "anthropic":
        ok = bool(os.environ.get("ANTHROPIC_API_KEY"))
        return {"available": ok, "provider": p,
                "engine_label": f"Claude API ({os.environ.get('ANTHROPIC_MODEL', 'claude-sonnet-5-5')})" if ok else "Claude API: не задан ANTHROPIC_API_KEY"}
    if p == "ollama":
        url = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
        try:
            with urllib.request.urlopen(url + "/api/tags", timeout=2):
                pass
            return {"available": True, "provider": p, "engine_label": f"Локальная LLM · Ollama ({os.environ.get('OLLAMA_MODEL', 'qwen2.5:3b')})"}
        except Exception:  # noqa: BLE001
            return {"available": False, "provider": p, "engine_label": "Ollama недоступна"}
    return {"available": False, "provider": None, "engine_label": "LLM не настроена"}


def complete(prompt: str) -> dict:
    p = provider()
    if p == "anthropic":
        key = os.environ.get("ANTHROPIC_API_KEY")
        if not key:
            raise ValueError("Не задан ANTHROPIC_API_KEY")
        model = os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-5-5")
        body = json.dumps({"model": model, "max_tokens": 2500, "messages": [{"role": "user", "content": prompt}]}).encode()
        req = urllib.request.Request("https://api.anthropic.com/v1/messages", data=body, headers={
            "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01"})
        with urllib.request.urlopen(req, timeout=120) as r:
            data = json.loads(r.read().decode())
        text = "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text")
        return {"text": text, "engine_label": f"Claude API ({model})"}
    if p == "ollama":
        url = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
        model = os.environ.get("OLLAMA_MODEL", "qwen2.5:3b")
        body = json.dumps({"model": model, "prompt": prompt, "stream": False, "options": {"temperature": 0.2, "num_ctx": 16384, "num_predict": int(os.environ.get("OLLAMA_NUM_PREDICT", "-1"))}}).encode()
        req = urllib.request.Request(url + "/api/generate", data=body, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=300) as r:
            return {"text": json.loads(r.read().decode())["response"], "engine_label": f"Локальная LLM · Ollama ({model})"}
    raise ValueError("LLM не настроена (QAZFLOW_LLM)")
