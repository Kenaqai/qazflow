#!/usr/bin/env python3
"""Запуск QazFlow AI.

  python run.py                      # http://127.0.0.1:8000
  python run.py --host 0.0.0.0 --port 8080   # доступ с планшета мастера в локальной сети
  python run.py --import path/to/archive.zip # импорт архива организаторов из командной строки
  python run.py --reset              # вернуть демонстрационное состояние
"""
import argparse
import base64
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)


def load_env(path=os.path.join(ROOT, ".env")):
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip())


def main():
    load_env()
    p = argparse.ArgumentParser(description="QazFlow AI")
    p.add_argument("--host", default=os.environ.get("QAZFLOW_HOST", "127.0.0.1"))
    p.add_argument("--port", type=int, default=int(os.environ.get("QAZFLOW_PORT", "8000")))
    p.add_argument("--db", default=None)
    p.add_argument("--import", dest="imp", nargs="+", help="файлы, папки или ZIP для импорта")
    p.add_argument("--reset", action="store_true")
    a = p.parse_args()

    from qazflow.service import QazFlow
    if a.reset or a.imp:
        app = QazFlow(a.db)
        if a.reset:
            app.reset()
            print("Демонстрационное состояние восстановлено")
        if a.imp:
            files = []
            for path in a.imp:
                paths = [path]
                if os.path.isdir(path):
                    paths = [os.path.join(dp, f) for dp, _, fs in os.walk(path) for f in fs]
                for fp in paths:
                    files.append({"name": os.path.relpath(fp, os.path.dirname(path.rstrip("/"))),
                                  "b64": base64.b64encode(open(fp, "rb").read()).decode()})
            r = app.import_files(files, source="cli")
            print("Импортировано смен:", r["imported_shifts"], "| счётчики:", r["counts"])
            for w in r["warnings"][:30]:
                print(" ⚠", w["origin"], "—", w["message"])
            for f in r["files"]:
                print(" •", f["file"], f["kind"], f["rows"], "строк; столбцы:", f["columns"], "нераспознаны:", f["unmapped_columns"])
        return
    from qazflow.server import serve
    serve(a.host, a.port, a.db)


if __name__ == "__main__":
    main()
