"""HTTP-сервер QazFlow AI: REST API + SSE эмулятора + статический веб-интерфейс.

Только стандартная библиотека Python — запускается офлайн без установки пакетов,
что важно для стабильной демонстрации на защите.
"""
from __future__ import annotations

import json
import logging
import mimetypes
import os
import time
import traceback
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, unquote

from . import __version__
from .importer import BASE
from .service import QazFlow, MODE_LABELS
from .storage import now_iso
from .timeutil import parse_dt, iso

log = logging.getLogger("qazflow")
WEB = os.path.join(BASE, "web")
SPEEDS = {1, 5, 10, 60, 300}  # ×300 — для показа всей смены за 1,5 мин на защите
MAX_BODY = 60 * 1024 * 1024


class Handler(BaseHTTPRequestHandler):
    app: QazFlow = None
    server_version = f"QazFlow/{__version__}"

    def log_message(self, fmt, *args):
        log.info("%s %s", self.address_string(), fmt % args)

    # --- helpers ---
    def _json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _text(self, text, ctype, filename=None):
        body = text.encode("utf-8-sig" if ctype.startswith("text/csv") else "utf-8")
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        if filename:
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise ValueError("Слишком большой запрос (> 60 МБ)")
        raw = self.rfile.read(n) if n else b"{}"
        return json.loads(raw.decode("utf-8") or "{}")

    def _err(self, status, msg):
        self._json({"error": msg}, status)

    # --- routing ---
    def do_GET(self):
        self._route("GET")

    def do_POST(self):
        self._route("POST")

    def _route(self, method):
        url = urlparse(self.path)
        path, qs = url.path, {k: v[0] for k, v in parse_qs(url.query).items()}
        app = self.app
        try:
            if not path.startswith("/api/"):
                return self._static(path)
            parts = [unquote(p) for p in path.strip("/").split("/")[1:]]
            key = (method, parts[0] if parts else "")

            if key == ("GET", "meta"):
                return self._json({"version": __version__, "modes": MODE_LABELS, "ai": {k: v for k, v in app.ai_info().items() if k != "categories"},
                                   "last_import": app.store.kv_get("last_import"), "server_time": now_iso(),
                                   "enterprise": "Raduga KDR", "partner": "Арида"})
            if key == ("GET", "shifts"):
                if len(parts) == 1:
                    return self._json(app.compare())
                sid = parts[1]
                if len(parts) == 2:
                    d = app.shift_detail(sid)
                    return self._json(d) if d else self._err(404, f"Смена {sid} не найдена")
                if parts[2] == "snapshot":
                    t = parse_dt(qs.get("t"))
                    if t is None:
                        return self._err(400, "Параметр t: дата-время ISO")
                    return self._json(app.snapshot(sid, t))
                if parts[2] == "export.csv":
                    return self._text(app.shift_csv(sid), "text/csv; charset=utf-8", f"qazflow_{sid}.csv")
                if parts[2] == "export.json":
                    return self._text(json.dumps(app.erp_payload(sid), ensure_ascii=False, indent=2, default=str),
                                      "application/json; charset=utf-8", f"qazflow_{sid}.json")
            if key == ("POST", "events") and len(parts) == 3:
                eid, action = parts[1], parts[2]
                if action == "review":
                    b = self._body()
                    return self._json(app.review(eid, b.get("action"), b.get("category"), b.get("comment")))
                if action == "reclassify":
                    return self._json(app.reclassify(eid))
            if key == ("GET", "stops"):
                return self._json(app.all_stops())
            if key == ("GET", "reasons"):
                return self._json(app.reasons)
            if key == ("POST", "import"):
                b = self._body()
                return self._json(app.import_files(b.get("files") or [], b.get("source") or "upload", b.get("mode") or "organizers"))
            if key == ("GET", "bridge"):
                return self._json({"imports": app.store.import_logs(), "erp": app.store.erp_logs(),
                                   "shifts": app.compare(), "last_import": app.store.kv_get("last_import")})
            if key == ("GET", "ai"):
                return self._json(app.ai_info())
            if key == ("POST", "ai") and len(parts) == 2:
                if parts[1] == "classify":
                    b = self._body()
                    return self._json(app.classify(b.get("machine"), b.get("operator")))
                if parts[1] == "retrain":
                    return self._json(app.retrain())
            if key == ("GET", "llm"):
                from . import llm
                return self._json(llm.status())
            if key == ("POST", "llm"):
                from . import llm
                return self._json(llm.complete(self._body().get("prompt") or ""))
            if key == ("POST", "copilot"):
                b = self._body()
                return self._json(app.copilot(b.get("shift_id"), b.get("question") or ""))
            if key == ("GET", "erp") and len(parts) >= 2:
                if parts[1] == "preview":
                    p = app.erp_payload(qs.get("shift", "S01"))
                    return self._json(p) if p else self._err(404, "Смена не найдена")
                if parts[1] == "log":
                    return self._json(app.store.erp_logs())
            if key == ("POST", "erp") and len(parts) == 2 and parts[1] == "export":
                b = self._body()
                return self._json(app.erp_export(b.get("shift_id")))
            if key == ("GET", "master-log"):
                return self._json(app.store.master_log(qs.get("shift")))
            if key == ("POST", "reset-demo"):
                app.reset()
                return self._json({"ok": True})
            if key == ("GET", "emulator") and len(parts) == 2 and parts[1] == "stream":
                return self._sse(qs)
            return self._err(404, "Неизвестный маршрут API")
        except KeyError as e:
            return self._err(404, f"Не найдено: {e}")
        except ValueError as e:
            return self._err(400, str(e))
        except (BrokenPipeError, ConnectionResetError):
            return
        except Exception as e:  # noqa: BLE001
            log.error("Ошибка: %s\n%s", e, traceback.format_exc())
            return self._err(500, f"Внутренняя ошибка: {type(e).__name__}: {e}")

    def _static(self, path):
        if path in ("/", ""):
            path = "/index.html"
        fp = os.path.normpath(os.path.join(WEB, path.lstrip("/")))
        if not fp.startswith(WEB) or not os.path.isfile(fp):
            fp = os.path.join(WEB, "index.html")
        with open(fp, "rb") as f:
            data = f.read()
        ctype = mimetypes.guess_type(fp)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript",):
            ctype += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    # --- эмулятор ТПА: воспроизведение событий смены (Server-Sent Events) ---
    def _sse(self, qs):
        app = self.app
        sid = qs.get("shift", "S01")
        speed = int(qs.get("speed", "10"))
        if speed not in SPEEDS:
            return self._err(400, "Скорость: 1, 5, 10, 60 или 300")
        ps, pe, marks, detail = app.emulator_timeline(sid)
        if ps is None or pe is None:
            return self._err(400, "У смены нет границ — эмуляция невозможна")
        cur = parse_dt(qs.get("from")) or ps
        cur = max(ps, min(cur, pe))
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.close_connection = True
        self.end_headers()
        mode = detail["shift"]["mode"]
        source_label = ("Воспроизведение архивных данных (не прямая трансляция с завода)" if mode == "organizers"
                        else f"Симуляция на основе: {detail['mode_label']}")

        def send(ev, data):
            self.wfile.write(f"event: {ev}\ndata: {json.dumps(data, ensure_ascii=False, default=str)}\n\n".encode("utf-8"))
            self.wfile.flush()

        try:
            send("hello", {"shift_id": sid, "speed": speed, "start": iso(ps), "end": iso(pe), "from": iso(cur),
                           "source_label": source_label, "control": "Только чтение: эмулятор не отправляет команды оборудованию"})
            emitted = {(m[0], m[1], m[2]["id"]) for m in marks if m[0] < cur}
            step = timedelta(minutes=1)
            while True:
                for t, kind, e in marks:
                    k = (t, kind, e["id"])
                    if t <= cur and k not in emitted:
                        emitted.add(k)
                        send(kind, {"t": iso(t), "event_id": e["id"], "start": e.get("start"), "end": e.get("end"),
                                    "machine_text": e.get("machine_text"), "operator_text": e.get("operator_text"),
                                    "category": e.get("final_category_name"), "duration_min": e.get("effective_min")})
                send("tick", app.snapshot(sid, cur, detail))
                if cur >= pe:
                    send("done", {"t": iso(cur)})
                    break
                time.sleep(60.0 / speed)
                cur = min(pe, cur + step)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            return


def serve(host="127.0.0.1", port=8000, db=None):
    logging.basicConfig(level=os.environ.get("QAZFLOW_LOG", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
    Handler.app = QazFlow(db)
    httpd = ThreadingHTTPServer((host, port), Handler)
    httpd.daemon_threads = True
    log.info("QazFlow AI %s: http://%s:%s  (AI: %s)", __version__, host, port, Handler.app.engine.label)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
