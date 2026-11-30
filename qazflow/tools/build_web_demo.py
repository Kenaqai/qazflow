#!/usr/bin/env python3
"""Собирает автономную веб-демо (один HTML-файл без сервера) в dist/qazflow_web_demo.html.

Исходные расчёты (OEE, проверки, вывод AI, снимки эмулятора) выполняет Python-код проекта
при сборке; в браузере работают: экран мастера с сохранением решений, AI-классификация той же
обученной моделью (параметры экспортированы), дообучение на решениях мастера, Copilot, эмулятор.
Импорт файлов и печать доступны только в локальной версии (python run.py).
"""
import json
import os
import sys
import tempfile
from datetime import timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from qazflow.service import QazFlow  # noqa: E402
from qazflow.classifier import STOP, KEEP_SHORT, NaiveBayesEngine  # noqa: E402
from qazflow.timeutil import parse_dt, iso  # noqa: E402

app = QazFlow(os.path.join(tempfile.mkdtemp(), "demo.db"))
details = {s["id"]: app.shift_detail(s["id"]) for s in app.store.shifts()}
snaps, marks = {}, {}
for sid, d in details.items():
    ps, pe, mk, det = app.emulator_timeline(sid)
    cur, arr = ps, []
    while True:
        arr.append(app.snapshot(sid, cur, det))
        if cur >= pe:
            break
        cur = min(pe, cur + timedelta(minutes=1))
    snaps[sid] = arr
    marks[sid] = [{"t": iso(t), "kind": k, "event_id": e["id"], "machine_text": e.get("machine_text"),
                   "operator_text": e.get("operator_text"), "category": e.get("final_category_name"),
                   "duration_min": e.get("effective_min")} for t, k, e in mk]

nb = app.nb
model = {"alpha": nb.alpha, "classes": nb.classes, "class_w": dict(nb.class_w),
         "feat_w": {c: dict(nb.feat_w[c]) for c in nb.classes}, "vocab": sorted(nb.vocab),
         "stop": sorted(STOP), "keep_short": sorted(KEEP_SHORT)}
info = app.ai_info()
info["engine_label"] = "AI: наивный байесовский классификатор (локальная ML-модель, в браузере)"
DATA = {"details": details, "reasons": app.reasons, "ai": info, "model": model, "snaps": snaps, "marks": marks,
        "meta": {"version": "web-demo", "modes": {}}}

shim = open(os.path.join(ROOT, "tools", "web_demo_shim.js"), encoding="utf-8").read()
appjs = open(os.path.join(ROOT, "web", "app.js"), encoding="utf-8").read()
# хэш-маршруты вида #overview (в просмотрщике артефактов передаётся только простой #name)
appjs = appjs.replace("location.hash.slice(2)", "location.hash.replace(/^#\\/?/, '')").replace("'#/'", "'#'")
appjs = appjs.replace('href="#/', 'href="#').replace("location.hash = '#/", "location.hash = '#").replace("`<a href=\"#/${k}\"", "`<a href=\"#${k}\"")
css = open(os.path.join(ROOT, "web", "styles.css"), encoding="utf-8").read()
# шрифты встраиваются в CSS (data: URI), чтобы один HTML-файл работал офлайн
import base64, re  # noqa: E401
css = re.sub(r'url\("/fonts/([^"]+)"\)', lambda m: 'url("data:font/woff2;base64,' + base64.b64encode(
    open(os.path.join(ROOT, "web", "fonts", m.group(1)), "rb").read()).decode() + '")', css)
html = open(os.path.join(ROOT, "web", "index.html"), encoding="utf-8").read()
html = re.sub(r'\s*<link rel="preload"[^>]*>', "", html)
banner = ('<div class="demo-banner">Веб-демо QazFlow AI: работает без сервера. Расчёты выполнены Python-модулем проекта; '
          'экран мастера, AI-классификация, Copilot и эмулятор работают в браузере. Импорт файлов и печать — в локальной версии (python run.py).</div>')
html = html.replace('<link rel="stylesheet" href="/styles.css">', "<style>" + css + "\n.demo-banner{background:var(--ai-soft);color:var(--text);font-size:12.5px;padding:7px 20px;border-bottom:1px solid var(--line)}</style>")
html = html.replace('<main id="view"', banner + '\n    <main id="view"')
payload = json.dumps(DATA, ensure_ascii=False, default=str, separators=(",", ":")).replace("</", "<\\/")
html = html.replace('<script src="/app.js"></script>',
                    f"<script>window.QF_DATA={payload};</script>\n<script>{shim}</script>\n<script>{appjs}</script>")
os.makedirs(os.path.join(ROOT, "dist"), exist_ok=True)
out = os.path.join(ROOT, "dist", "qazflow_web_demo.html")
open(out, "w", encoding="utf-8").write(html)
print(out, round(len(html) / 1024), "KB")
