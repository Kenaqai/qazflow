"""SQLite-хранилище MVP. Исходные записи сохраняются без изменений (raw_json)."""
from __future__ import annotations

import json
import os
import sqlite3
import threading
from datetime import datetime

SCHEMA = """
CREATE TABLE IF NOT EXISTS shifts (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,              -- organizers | presentation | demo
  data_json TEXT NOT NULL,         -- нормализованные поля смены
  raw_json TEXT,                   -- исходная запись без изменений
  source TEXT,
  imported_at TEXT
);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  shift_id TEXT NOT NULL,
  seq INTEGER,
  data_json TEXT NOT NULL,         -- start, end, machine/operator records, source_ref
  raw_json TEXT,
  duplicate_of TEXT,
  ai_json TEXT,
  master_category TEXT,
  master_comment TEXT,
  master_status TEXT DEFAULT 'pending',
  master_at TEXT
);
CREATE TABLE IF NOT EXISTS production (
  shift_id TEXT, ts TEXT, total_inc REAL, scrap_inc REAL, source_ref TEXT
);
CREATE TABLE IF NOT EXISTS master_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT, shift_id TEXT, at TEXT,
  action TEXT, old_category TEXT, new_category TEXT, comment TEXT
);
CREATE TABLE IF NOT EXISTS import_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, source TEXT, report_json TEXT
);
CREATE TABLE IF NOT EXISTS erp_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, shift_id TEXT, records INTEGER,
  status TEXT, file TEXT, note TEXT
);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
"""


def now_iso():
    return datetime.now().strftime("%Y-%m-%dT%H:%M:%S")


class Store:
    def __init__(self, path):
        self.path = path
        if path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        self.lock = threading.RLock()
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)
        self.db.commit()

    def q(self, sql, args=()):
        with self.lock:
            return [dict(r) for r in self.db.execute(sql, args).fetchall()]

    def x(self, sql, args=()):
        with self.lock:
            cur = self.db.execute(sql, args)
            self.db.commit()
            return cur.lastrowid

    # --- shifts ---
    def upsert_shift(self, sid, mode, data, raw, source):
        self.x("INSERT OR REPLACE INTO shifts(id,mode,data_json,raw_json,source,imported_at) VALUES(?,?,?,?,?,?)",
               (sid, mode, json.dumps(data, ensure_ascii=False, default=str), json.dumps(raw, ensure_ascii=False, default=str),
                source, now_iso()))

    def delete_shift(self, sid):
        with self.lock:
            self.db.execute("DELETE FROM events WHERE shift_id=?", (sid,))
            self.db.execute("DELETE FROM production WHERE shift_id=?", (sid,))
            self.db.execute("DELETE FROM shifts WHERE id=?", (sid,))
            self.db.commit()

    def shifts(self):
        out = []
        for r in self.q("SELECT * FROM shifts ORDER BY id"):
            d = json.loads(r["data_json"])
            d.update({"id": r["id"], "mode": r["mode"], "source": r["source"], "imported_at": r["imported_at"]})
            out.append(d)
        return out

    def shift(self, sid):
        r = self.q("SELECT * FROM shifts WHERE id=?", (sid,))
        if not r:
            return None
        r = r[0]
        d = json.loads(r["data_json"])
        d.update({"id": r["id"], "mode": r["mode"], "source": r["source"], "imported_at": r["imported_at"],
                  "raw": json.loads(r["raw_json"] or "null")})
        return d

    # --- events ---
    def add_event(self, eid, shift_id, seq, data, raw, duplicate_of=None):
        self.x("INSERT OR REPLACE INTO events(id,shift_id,seq,data_json,raw_json,duplicate_of) VALUES(?,?,?,?,?,?)",
               (eid, shift_id, seq, json.dumps(data, ensure_ascii=False, default=str),
                json.dumps(raw, ensure_ascii=False, default=str), duplicate_of))

    def events(self, shift_id):
        out = []
        for r in self.q("SELECT * FROM events WHERE shift_id=? ORDER BY seq", (shift_id,)):
            out.append(self._event(r))
        return out

    def event(self, eid):
        r = self.q("SELECT * FROM events WHERE id=?", (eid,))
        return self._event(r[0]) if r else None

    @staticmethod
    def _event(r):
        d = json.loads(r["data_json"])
        d.update({"id": r["id"], "shift_id": r["shift_id"], "seq": r["seq"], "raw": json.loads(r["raw_json"] or "null"),
                  "duplicate_of": r["duplicate_of"], "ai": json.loads(r["ai_json"]) if r["ai_json"] else None,
                  "master_category": r["master_category"], "master_comment": r["master_comment"],
                  "master_status": r["master_status"], "master_at": r["master_at"]})
        return d

    def set_ai(self, eid, ai):
        self.x("UPDATE events SET ai_json=? WHERE id=?", (json.dumps(ai, ensure_ascii=False), eid))

    def set_master(self, eid, category, comment, status):
        self.x("UPDATE events SET master_category=?, master_comment=?, master_status=?, master_at=? WHERE id=?",
               (category, comment, status, now_iso(), eid))

    def log_master(self, eid, sid, action, old, new, comment):
        self.x("INSERT INTO master_log(event_id,shift_id,at,action,old_category,new_category,comment) VALUES(?,?,?,?,?,?,?)",
               (eid, sid, now_iso(), action, old, new, comment))

    def master_log(self, shift_id=None):
        if shift_id:
            return self.q("SELECT * FROM master_log WHERE shift_id=? ORDER BY id DESC", (shift_id,))
        return self.q("SELECT * FROM master_log ORDER BY id DESC LIMIT 200")

    def corrections(self):
        """Решения мастера как обучающие примеры: (категория, запись станка, комментарий)."""
        out = []
        for e in self.q("SELECT data_json, master_category FROM events WHERE master_category IS NOT NULL AND duplicate_of IS NULL"):
            d = json.loads(e["data_json"])
            out.append((e["master_category"], d.get("machine_text") or "", d.get("operator_text") or ""))
        return out

    # --- production ---
    def add_production(self, sid, ts, total_inc, scrap_inc, ref):
        self.x("INSERT INTO production VALUES(?,?,?,?,?)", (sid, ts, total_inc, scrap_inc, ref))

    def production(self, sid):
        return self.q("SELECT * FROM production WHERE shift_id=? ORDER BY ts", (sid,))

    # --- logs / kv ---
    def log_import(self, source, report):
        return self.x("INSERT INTO import_log(at,source,report_json) VALUES(?,?,?)",
                      (now_iso(), source, json.dumps(report, ensure_ascii=False, default=str)))

    def import_logs(self):
        return [{**r, "report": json.loads(r.pop("report_json"))} for r in self.q("SELECT * FROM import_log ORDER BY id DESC LIMIT 50")]

    def log_erp(self, sid, records, status, file, note):
        self.x("INSERT INTO erp_log(at,shift_id,records,status,file,note) VALUES(?,?,?,?,?,?)",
               (now_iso(), sid, records, status, file, note))

    def erp_logs(self):
        return self.q("SELECT * FROM erp_log ORDER BY id DESC LIMIT 100")

    def kv_get(self, k, default=None):
        r = self.q("SELECT v FROM kv WHERE k=?", (k,))
        return json.loads(r[0]["v"]) if r else default

    def kv_set(self, k, v):
        self.x("INSERT OR REPLACE INTO kv(k,v) VALUES(?,?)", (k, json.dumps(v, ensure_ascii=False, default=str)))

    def reset(self):
        with self.lock:
            for t in ("shifts", "events", "production", "master_log", "import_log", "erp_log", "kv"):
                self.db.execute(f"DELETE FROM {t}")
            self.db.commit()
