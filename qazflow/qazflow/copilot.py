"""AI Copilot — аналитический помощник мастера.

Ответы строятся ТОЛЬКО из импортированных данных и рассчитанных показателей.
Числа берутся из математического модуля; помощник их не вычисляет «на глаз».
По умолчанию формулировки — детерминированные шаблоны (работают офлайн).
При QAZFLOW_AI=ollama и доступной локальной LLM ответ дополнительно
перефразируется моделью по тем же фактам (факты передаются явно).
"""
from __future__ import annotations

import json
import urllib.request


def _p(x):
    if x is None:
        return "—"
    return f"{x * 100:.2f}".rstrip("0").rstrip(".").replace(".", ",") + "%"


def _m(x):
    return "—" if x is None else f"{x:.0f} мин"


INTENTS = [
    ("why_oee", ("почему", "oee", "оее", "76", "эффективн")),
    ("where_lost", ("где", "потеря", "потерял", "больше всего", "куда")),
    ("frequent", ("чаще", "частая", "частый", "встречается", "основная причина")),
    ("master", ("мастер", "после решения", "изменил", "структура", "переклассиф")),
    ("attention", ("внимани", "требуют", "проблем", "риск", "проверить")),
    ("compare", ("сравн", "смены", "лучш", "худш")),
]


def detect_intent(q):
    ql = q.lower()
    scores = {name: sum(1 for k in keys if k in ql) for name, keys in INTENTS}
    best = max(scores, key=scores.get)
    if scores[best] == 0:
        return "help"
    if best == "compare" and "сравн" not in ql and scores["where_lost"] >= scores["compare"]:
        return "where_lost"
    return best


def answer(app, sid, question):
    d = app.shift_detail(sid) if sid else None
    intent = detect_intent(question or "")
    if d is None and intent != "compare":
        return {"intent": intent, "answer": "Нет данных выбранной смены. Загрузите смену в разделе «Импорт данных».", "facts": [], "basis": []}
    facts, basis = [], []
    if d:
        m, wf, inp = d["metrics"], d["metrics"]["waterfall"], d["metrics"]["inputs"]
        basis.append(f"Смена {d['shift']['id']} · {d['mode_label']}")

    if intent == "why_oee":
        if m["oee"] is None:
            txt = "OEE не рассчитан: не хватает исходных данных. " + "; ".join(w["message"] for w in m["warnings"] if w["level"] == "error")
        else:
            txt = (f"OEE = Доступность × Производительность × Качество = {_p(m['availability'])} × {_p(m['performance'])} × {_p(m['quality'])} = {_p(m['oee'])}.\n"
                   f"• Доступность: работа {_m(inp['run_time_min'])} из {_m(inp['planned_time_min'])} плана — простой {_m(inp['downtime_min'])}.\n"
                   f"• Производительность: идеальное время {inp['ideal_time_s']:.0f} с ({inp['ideal_cycle_s']:g} с × {inp['total_count']:.0f} шт) против {inp['run_time_min'] * 60:.0f} с работы — потеря {_m(wf['loss_performance_min'])}.\n"
                   f"• Качество: {inp['good_count']:.0f} годных из {inp['total_count']:.0f} — брак {inp['scrap_count']:.0f} шт, потеря {_m(wf['loss_quality_min'])}.\n"
                   f"Полезное время: {_m(wf['fully_productive_min'])} из {_m(wf['planned_min'])}.")
        basis.append("Математический модуль OEE")
    elif intent == "where_lost":
        losses = [("остановки (доступность)", wf["loss_availability_min"]), ("сниженная скорость (производительность)", wf["loss_performance_min"]),
                  ("брак (качество)", wf["loss_quality_min"])]
        losses = sorted([x for x in losses if x[1] is not None], key=lambda x: -x[1])
        txt = "Потери времени смены:\n" + "\n".join(f"• {n}: {_m(v)}" for n, v in losses)
        if d["breakdown"]:
            b = d["breakdown"][0]
            txt += f"\nВнутри простоев больше всего — «{b['name']}»: {_m(b['minutes'])}."
        basis += ["Водопад потерь", "Категории остановок (итоговые)"]
    elif intent == "frequent":
        if not d["breakdown"]:
            txt = "В смене нет учтённых остановок."
        else:
            by_count = max(d["breakdown"], key=lambda b: b["count"])
            by_min = d["breakdown"][0]
            txt = (f"По числу остановок чаще всего — «{by_count['name']}» ({by_count['count']}).\n"
                   f"По длительности — «{by_min['name']}» ({_m(by_min['minutes'])}).\n"
                   "Категории учитывают решения мастера, где они есть.")
        basis.append("Категории остановок (итоговые)")
    elif intent == "master":
        changed = [e for e in d["events"] if e.get("master_status") == "changed"]
        confirmed = [e for e in d["events"] if e.get("master_status") == "confirmed"]
        lines = [f"Мастер подтвердил {len(confirmed)} и изменил {len(changed)} категорий."]
        for e in changed:
            lines.append(f"• {e['id']} ({_m(e['effective_min'])}): AI «{e['ai_category_name']}» → мастер «{e['final_category_name']}».")
        ai_map = {b["category"]: b["minutes"] for b in d["breakdown_ai"]}
        fin_map = {b["category"]: b["minutes"] for b in d["breakdown"]}
        for c in sorted(set(ai_map) | set(fin_map)):
            if abs(ai_map.get(c, 0) - fin_map.get(c, 0)) > 1e-9:
                lines.append(f"• «{app._cat_name(c)}»: {_m(ai_map.get(c, 0))} → {_m(fin_map.get(c, 0))}")
        lines.append(f"Общий простой не изменился: {_m(inp['downtime_min'])}; OEE не изменился: {_p(m['oee'])}.")
        txt = "\n".join(lines)
        basis += ["Журнал решений мастера", "Категории AI vs итоговые"]
    elif intent == "attention":
        items = []
        for name, key in (("Доступность", "availability"), ("Производительность", "performance"), ("Качество", "quality")):
            v = m[key]
            if v is not None:
                items.append((v, name))
        items.sort()
        lines = [f"Самая низкая составляющая — {items[0][1]} ({_p(items[0][0])})." if items else "Составляющие не рассчитаны."]
        if d["completeness"]["needs_review"]:
            lines.append(f"Остановок, ожидающих проверки мастером: {d['completeness']['needs_review']}.")
        w = [x for x in m["warnings"] if x["level"] in ("warning", "error")]
        if w:
            lines.append("Предупреждения данных:\n" + "\n".join(f"• {x['message']}" for x in w[:5]))
        if m["plan"]["shortfall_qty"] is not None and m["plan"]["shortfall_qty"] > 0:
            src = "плана из файла" if m["plan"]["plan_source"] == "file" else "расчётной мощности (план в источнике не задан)"
            lines.append(f"Недовыпуск относительно {src}: {m['plan']['shortfall_qty']:.0f} шт.")
        lines.append("Рекомендации носят информационный характер и требуют проверки ответственными специалистами.")
        txt = "\n".join(lines)
        basis += ["Расчёт OEE", "Проверка данных", "AI-модуль"]
    elif intent == "compare":
        rows = app.compare()
        if not rows:
            txt = "Нет загруженных смен."
        else:
            lines = ["Смены (OEE · доступность · производительность · качество · простой):"]
            for r in sorted(rows, key=lambda r: -(r["oee"] or 0)):
                lines.append(f"• {r['id']} {r['equipment_id']} [{r['mode_label']}]: {_p(r['oee'])} · {_p(r['availability'])} · {_p(r['performance'])} · {_p(r['quality'])} · {_m(r['downtime_min'])}")
            mixed = len({r["mode"] for r in rows}) > 1
            if mixed:
                lines.append("Внимание: в сравнении смешаны режимы данных (пример/демо/данные организаторов) — сравнивать их как реальные нельзя.")
            txt = "\n".join(lines)
        basis = ["Расчёт OEE по всем сменам"]
    else:
        txt = ("Я отвечаю по данным выбранной смены. Примеры вопросов:\n• Почему OEE этой смены такой?\n• Где мы потеряли больше всего времени?\n"
               "• Какая причина простоя встречается чаще?\n• Как изменилась структура простоев после решения мастера?\n"
               "• Какие показатели требуют внимания?\n• Сравни доступные смены.")
    result = {"intent": intent, "answer": txt, "basis": basis, "engine": "templates",
              "engine_label": "Шаблоны по рассчитанным данным (офлайн)"}
    if app.ai_mode == "ollama" and app.ollama is not None and intent != "help":
        try:
            prompt = ("Ты помощник мастера производства. Перескажи факты кратко на русском, ответив на вопрос. "
                      "Не добавляй чисел и причин, которых нет в фактах.\n\nВопрос: " + question + "\n\nФакты:\n" + txt)
            body = json.dumps({"model": app.ollama.model, "prompt": prompt, "stream": False, "options": {"temperature": 0}}).encode()
            req = urllib.request.Request(app.ollama.url + "/api/generate", data=body, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=60) as r:
                result["llm_answer"] = json.loads(r.read().decode())["response"].strip()
                result["engine"] = "ollama"
                result["engine_label"] = f"Ollama ({app.ollama.model}) по фактам из расчёта"
        except Exception:  # noqa: BLE001
            pass
    return result
