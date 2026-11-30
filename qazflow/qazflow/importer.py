"""QazFlow Data Bridge: импорт, проверка и приведение данных станков к единому формату.

Поддерживаемые источники: CSV/TSV/TXT, JSON, XLSX (если установлен openpyxl), ZIP-архив
с любым набором этих файлов (например, архив организаторов с README и папками basic/, advanced/).

Принципы:
  * исходные записи сохраняются без изменений (raw);
  * сомнительные данные не исправляются молча — формируется предупреждение с источником «файл:строка»;
  * дубликаты помечаются (duplicate_of) и исключаются из расчёта, но не удаляются.
"""
from __future__ import annotations

import base64
import csv
import io
import json
import os
import re
import zipfile
from collections import defaultdict
from datetime import datetime, timedelta

from .timeutil import parse_dt, parse_date, iso

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STOP_STATES = {"stop", "stopped", "down", "alarm", "idle", "fault", "error", "простой", "останов", "остановка", "авария", "стоп", "ожидание"}
RUN_STATES = {"run", "running", "work", "working", "auto", "production", "работа", "работает", "автомат", "производство"}
UNIT_SUFFIXES = [("minutes", "min"), ("мин", "min"), ("min", "min"), ("seconds", "s"), ("сек", "s"), ("sec", "s"),
                 ("hours", "h"), ("час", "h"), ("шт", None), ("pcs", None), ("s", "s"), ("с", "s"), ("m", "min"), ("ч", "h")]
TIME_FIELDS_DEFAULT_UNIT = {"planned_time": "min", "run_time": "min", "downtime": "min", "duration": "min",
                            "ideal_cycle": "s", "ideal_time": "s"}


def norm_header(h: str) -> str:
    return re.sub(r"[\s_\-\.,()\[\]/:]+", "", str(h or "").strip().lower().replace("ё", "е"))


def load_mapping(path=None):
    path = path or os.path.join(BASE, "config", "column_mapping.json")
    with open(path, encoding="utf-8") as f:
        m = json.load(f)
    lookup = {}
    for field, syns in m.items():
        if field.startswith("_"):
            continue
        for s in syns:
            lookup[norm_header(s)] = field
    return lookup


def map_header(h, lookup):
    """-> (field, unit) или (None, None)."""
    n = norm_header(h)
    if n in lookup:
        return lookup[n], None
    for suf, unit in UNIT_SUFFIXES:
        if n.endswith(suf) and len(n) > len(suf) + 2 and n[: -len(suf)] in lookup:
            return lookup[n[: -len(suf)]], unit
    return None, None


# --- чтение файлов -------------------------------------------------------------

def _decode(data: bytes) -> str:
    for enc in ("utf-8-sig", "cp1251", "latin-1"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def _read_csv(text):
    sample = text[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=";,\t|")
        delim = dialect.delimiter
    except csv.Error:
        delim = ";" if sample.count(";") > sample.count(",") else ","
    reader = csv.reader(io.StringIO(text), delimiter=delim)
    rows = [r for r in reader]
    if not rows:
        return []
    header = rows[0]
    return [dict(zip(header, r + [""] * (len(header) - len(r)))) for r in rows[1:] if any(c.strip() for c in r)]


def _read_xlsx(data):
    try:
        import openpyxl  # необязательная зависимость
    except ImportError:
        raise ValueError("Для Excel установите openpyxl или сохраните лист как CSV")
    wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    tables = []
    for ws in wb.worksheets:
        rows = [list(r) for r in ws.iter_rows(values_only=True)]
        rows = [r for r in rows if any(c not in (None, "") for c in r)]
        if len(rows) < 2:
            continue
        header = [str(c) if c is not None else "" for c in rows[0]]
        tables.append((ws.title, [dict(zip(header, r)) for r in rows[1:]]))
    return tables


def expand_files(files):
    """files: [{name, text} | {name, b64}] -> [(name, bytes)], ZIP разворачивается."""
    out = []
    for f in files:
        name = f.get("name") or "file"
        if "b64" in f and f["b64"] is not None:
            data = base64.b64decode(f["b64"])
        else:
            data = (f.get("text") or "").encode("utf-8")
        if name.lower().endswith(".zip"):
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                for info in z.infolist():
                    if info.is_dir() or "__MACOSX" in info.filename or os.path.basename(info.filename).startswith("."):
                        continue
                    out.append((info.filename, z.read(info)))
        else:
            out.append((name, data))
    return out


def read_tables(name, data, report):
    """-> list of (table_name, rows[list of dict]); также собирает README."""
    low = name.lower()
    try:
        if low.endswith((".md", ".txt")) and ("readme" in low or low.endswith(".md")):
            report["readme"].append({"file": name, "text": _decode(data)[:200000]})
            return []
        if low.endswith(".json"):
            obj = json.loads(_decode(data))
            return [(name, obj)]  # JSON обрабатывается отдельно
        if low.endswith((".xlsx", ".xlsm")):
            return [(f"{name}#{t}", rows) for t, rows in _read_xlsx(data)]
        if low.endswith((".csv", ".tsv", ".txt")):
            return [(name, _read_csv(_decode(data)))]
        report["skipped"].append({"file": name, "reason": "Неподдерживаемый формат"})
    except Exception as e:  # noqa: BLE001
        report["errors"].append({"origin": name, "message": f"Не удалось прочитать файл: {e}"})
    return []


# --- распознавание таблиц ------------------------------------------------------

def map_rows(rows, lookup):
    if not rows:
        return [], {}, []
    headers = list(rows[0].keys())
    hmap, unknown = {}, []
    for h in headers:
        field, unit = map_header(h, lookup)
        if field and field not in [v[0] for v in hmap.values()]:
            hmap[h] = (field, unit)
        else:
            unknown.append(h)
    mapped = []
    for r in rows:
        m = {}
        for h, (field, unit) in hmap.items():
            v = r.get(h)
            if isinstance(v, str):
                v = v.strip()
            m[field] = v
            if unit:
                m["_unit_" + field] = unit
        mapped.append(m)
    return mapped, {h: f for h, (f, _) in hmap.items()}, unknown


def detect_kind(fields: set):
    has_time = bool(fields & {"start", "time"})
    if {"reason_name"} <= fields and fields & {"machine_code", "label_category"} and not has_time:
        return "reasons"
    if "start" in fields and fields & {"end", "duration"}:
        return "events"
    if "time" in fields and "state" in fields:
        return "state_log"
    if "time" in fields and fields & {"operator_text"} and not fields & {"machine_text", "machine_code"}:
        return "operator_notes"
    if "time" in fields and fields & {"machine_text", "machine_code"}:
        return "machine_log"
    if "time" in fields and fields & {"counter", "qty", "total_count", "scrap_count", "good_count"}:
        return "production"
    if fields & {"total_count", "good_count", "planned_time", "ideal_cycle", "planned_start"}:
        return "shift"
    return None


SHIFT_RE = re.compile(r"\b(S\d{1,3})\b", re.I)


def shift_from_name(name):
    m = SHIFT_RE.search(os.path.basename(name).replace("_", " ").replace("-", " ").replace(".", " "))
    if m:
        return m.group(1).upper()
    parts = name.replace("\\", "/").split("/")
    for p in reversed(parts[:-1]):
        m = SHIFT_RE.search(p.replace("_", " "))
        if m:
            return m.group(1).upper()
    return None


def _to_minutes(v, unit):
    if v is None or v == "":
        return None
    try:
        x = float(str(v).replace(",", ".").replace(" ", ""))
    except ValueError:
        return v  # пусть OEE-модуль выдаст предупреждение
    return x / 60.0 if unit == "s" else x * 60.0 if unit == "h" else x


def _to_seconds(v, unit):
    if v is None or v == "":
        return None
    try:
        x = float(str(v).replace(",", ".").replace(" ", ""))
    except ValueError:
        return v
    return x * 60.0 if unit == "min" else x * 3600.0 if unit == "h" else x


# --- основной импорт -----------------------------------------------------------

def parse_bundle(files, lookup=None):
    """Разбирает набор файлов в нормализованную структуру без записи в БД."""
    lookup = lookup or load_mapping()
    report = {"files": [], "readme": [], "skipped": [], "errors": [], "warnings": [], "reasons": None,
              "counts": {"received": 0, "valid": 0, "duplicates": 0, "errors": 0}}
    shifts = {}                       # sid -> {data, raw, source}
    events = defaultdict(list)        # sid -> [event]
    notes = defaultdict(list)         # sid -> [operator note]
    production = defaultdict(list)
    reasons = []

    def shift_rec(sid):
        return shifts.setdefault(sid, {"data": {}, "raw": [], "source": []})

    tables = []
    for name, data in expand_files(files):
        for tname, rows in read_tables(name, data, report):
            tables.append((name, tname, rows))

    # JSON: канонический формат или массив записей
    flat_tables = []
    for name, tname, obj in tables:
        if isinstance(obj, list):
            flat_tables.append((name, tname, obj if obj and isinstance(obj[0], dict) else []))
        elif isinstance(obj, dict) and name.lower().endswith(".json"):
            if "shift" in obj or "events" in obj or "shifts" in obj:
                sh_list = obj.get("shifts") or ([obj["shift"]] if obj.get("shift") else [])
                if sh_list:
                    flat_tables.append((name, f"{tname}#shift", sh_list))
                for key, label in (("events", "events"), ("stops", "events"), ("operator_notes", "notes"),
                                   ("production", "production"), ("reasons", "reasons"), ("machine_log", "mlog")):
                    if isinstance(obj.get(key), list):
                        sid = (sh_list[0].get("shift_id") or sh_list[0].get("id")) if sh_list else None
                        rows = [dict(r, **({"shift_id": sid} if sid and "shift_id" not in r else {})) for r in obj[key]]
                        flat_tables.append((name, f"{tname}#{key}", rows))
            else:
                report["skipped"].append({"file": name, "reason": "JSON: неизвестная структура"})
        else:
            flat_tables.append((name, tname, obj))

    for name, tname, rows in flat_tables:
        mapped, hmap, unknown = map_rows(rows, lookup)
        fields = set(hmap.values())
        kind = detect_kind(fields)
        if tname.endswith("#shift"):
            kind = "shift"
        report["files"].append({"file": tname, "rows": len(rows), "kind": kind, "columns": hmap, "unmapped_columns": unknown})
        if kind is None:
            if rows:
                report["warnings"].append({"origin": tname, "message": f"Тип таблицы не распознан. Столбцы: {list(rows[0].keys())}. Добавьте синонимы в config/column_mapping.json"})
            continue
        file_sid = shift_from_name(tname)

        for i, (m, raw) in enumerate(zip(mapped, rows), start=2):
            origin = f"{tname}:{i}"
            sid = str(m.get("shift_id") or file_sid or "").strip().upper() or None
            if kind == "reasons":
                code = m.get("label_category") or m.get("machine_code")
                if code and m.get("reason_name"):
                    reasons.append({"id": str(code).strip(), "name": str(m["reason_name"]).strip(), "description": "", "keywords": []})
                continue
            report["counts"]["received"] += 1
            if sid is None:
                sid = "S01" if len(shifts) <= 1 and not file_sid else (file_sid or "UNKNOWN")
                report["warnings"].append({"origin": origin, "message": f"Не указан идентификатор смены — запись отнесена к {sid}"})
            if kind == "shift":
                rec = shift_rec(sid)
                d = rec["data"]
                for k in ("equipment_id", "equipment_name", "product", "plan_qty", "total_count", "good_count", "scrap_count"):
                    if m.get(k) not in (None, ""):
                        d[k] = m[k]
                if m.get("date"):
                    d["date"] = m["date"]
                for k in ("planned_start", "planned_end"):
                    if m.get(k):
                        d["_" + k] = m[k]
                for k, out in (("planned_time", "planned_time_min"), ("run_time", "run_time_min"), ("downtime", "downtime_min")):
                    if m.get(k) not in (None, ""):
                        d[out] = _to_minutes(m[k], m.get("_unit_" + k) or TIME_FIELDS_DEFAULT_UNIT[k])
                for k, out in (("ideal_cycle", "ideal_cycle_s"), ("ideal_time", "ideal_time_s")):
                    if m.get(k) not in (None, ""):
                        d[out] = _to_seconds(m[k], m.get("_unit_" + k) or "s")
                rec["raw"].append({"origin": origin, "row": raw})
                rec["source"].append(origin)
                report["counts"]["valid"] += 1
            elif kind in ("events", "machine_log", "state_log"):
                shift_rec(sid)
                events[sid].append({"kind": kind, "m": m, "raw": raw, "origin": origin})
            elif kind == "operator_notes":
                shift_rec(sid)
                notes[sid].append({"m": m, "raw": raw, "origin": origin})
            elif kind == "production":
                shift_rec(sid)
                production[sid].append({"m": m, "raw": raw, "origin": origin})

    if reasons:
        report["reasons"] = reasons

    # --- нормализация по сменам ---
    result = []
    for sid, rec in shifts.items():
        d = rec["data"]
        base_date = parse_date(d.get("date"))
        if base_date is None:
            # попробовать дату из событий
            for ev in events.get(sid, []):
                dt = parse_dt(ev["m"].get("start") or ev["m"].get("time"))
                if dt:
                    base_date = dt.date()
                    break
        ps = parse_dt(d.pop("_planned_start", None), base_date)
        pe = parse_dt(d.pop("_planned_end", None), base_date, not_before=ps)
        if ps and pe and pe <= ps:
            pe += timedelta(days=1)
        if ps is None and base_date is not None and d.get("planned_time_min") is not None:
            report["warnings"].append({"origin": sid, "message": "Нет времени начала смены — граница смены определена по первому событию"})
        sw = []
        norm_events, dup_count, linked = _normalize_events(sid, events.get(sid, []), notes.get(sid, []), base_date, ps, sw)
        if ps is None and norm_events:
            starts = [parse_dt(e["start"]) for e in norm_events if e.get("start")]
            if starts:
                ps = min(starts)
        if pe is None and ps is not None and d.get("planned_time_min") not in (None, ""):
            try:
                pe = ps + timedelta(minutes=float(d["planned_time_min"]))
            except (TypeError, ValueError):
                pass
        prod = []
        for p in production.get(sid, []):
            t = parse_dt(p["m"].get("time"), base_date, ps)
            if t is None:
                sw.append({"origin": p["origin"], "message": "Некорректное время записи выпуска — пропущена"})
                continue
            prod.append({"ts": iso(t), "m": p["m"], "origin": p["origin"]})
        d.update({"date": base_date.isoformat() if base_date else None, "planned_start": iso(ps), "planned_end": iso(pe),
                  "source_ref": ", ".join(rec["source"][:3]) or sid})
        d.setdefault("equipment_id", "ТПА-1")
        report["counts"]["duplicates"] += dup_count
        report["counts"]["valid"] += sum(1 for e in norm_events if not e.get("duplicate_of") and not e.get("invalid")) + linked
        report["counts"]["errors"] += sum(1 for e in norm_events if e.get("invalid"))
        report["warnings"].extend(sw)
        result.append({"id": sid, "data": d, "raw": rec["raw"], "events": norm_events, "production": prod})
    report["counts"]["errors"] += len(report["errors"])
    return result, report


def _normalize_events(sid, items, notes, base_date, shift_start, warnings):
    out = []
    # state_log: переходы состояний -> интервалы остановок
    state_rows = sorted([it for it in items if it["kind"] == "state_log"],
                        key=lambda it: parse_dt(it["m"].get("time"), base_date, shift_start) or datetime.max)
    open_stop = None
    for it in state_rows:
        m = it["m"]
        t = parse_dt(m.get("time"), base_date, shift_start)
        st = str(m.get("state") or "").strip().lower()
        if t is None:
            warnings.append({"origin": it["origin"], "message": "Некорректная дата в журнале состояний"})
            continue
        if st in STOP_STATES and open_stop is None:
            open_stop = {"start": t, "m": m, "raw": [it["raw"]], "origin": it["origin"]}
        elif st in RUN_STATES and open_stop is not None:
            open_stop["end"] = t
            open_stop["raw"].append(it["raw"])
            out.append(_mk_event(open_stop["m"], open_stop["raw"], open_stop["origin"], open_stop["start"], t))
            open_stop = None
        elif st not in STOP_STATES | RUN_STATES:
            warnings.append({"origin": it["origin"], "message": f"Неизвестное состояние «{m.get('state')}» — не интерпретировано"})
    if open_stop is not None:
        e = _mk_event(open_stop["m"], open_stop["raw"], open_stop["origin"], open_stop["start"], None)
        warnings.append({"origin": open_stop["origin"], "message": "Остановка не закрыта до конца журнала — окончание неизвестно"})
        out.append(e)

    for it in items:
        if it["kind"] == "state_log":
            continue
        m = it["m"]
        if it["kind"] == "machine_log":
            # одиночные сообщения станка без интервала — используются для привязки к остановкам
            t = parse_dt(m.get("time"), base_date, shift_start)
            notes.append({"m": {"time": m.get("time"), "machine_text": _machine_text(m)}, "raw": it["raw"], "origin": it["origin"], "is_machine": True, "t": t})
            continue
        start = parse_dt(m.get("start"), base_date, shift_start)
        end = parse_dt(m.get("end"), base_date, start or shift_start)
        if start and end and end < start and m.get("end") and len(str(m.get("end")).strip()) <= 8:
            end += timedelta(days=1)  # переход через полночь при формате ЧЧ:ММ
        e = _mk_event(m, [it["raw"]], it["origin"], start, end)
        if start is None:
            e["invalid"] = True
            warnings.append({"origin": it["origin"], "message": f"Некорректное время начала: {m.get('start')!r} — событие сохранено, в расчёт не входит"})
        if m.get("end") and end is None:
            warnings.append({"origin": it["origin"], "message": f"Некорректное время окончания: {m.get('end')!r}"})
        if end is None and m.get("duration") not in (None, ""):
            e["duration_min"] = _to_minutes(m["duration"], m.get("_unit_duration") or "min")
        out.append(e)

    out.sort(key=lambda e: (e.get("start") or "9999", e.get("end") or ""))

    # привязка комментариев оператора и сообщений станка к остановкам
    linked = 0
    for n in notes:
        t = n.get("t") or parse_dt(n["m"].get("time"), base_date, shift_start)
        target, method = None, None
        if n["m"].get("event_id"):
            target = next((e for e in out if str(e.get("event_ref")) == str(n["m"]["event_id"])), None)
            method = "event_id"
        if target is None and t is not None:
            best = None
            for e in out:
                s = parse_dt(e.get("start"))
                en = parse_dt(e.get("end")) or (s + timedelta(minutes=float(e.get("duration_min") or 0)) if s else None)
                if not s:
                    continue
                if s - timedelta(minutes=5) <= t <= (en or s) + timedelta(minutes=15):
                    dist = abs((t - s).total_seconds())
                    if best is None or dist < best[0]:
                        best = (dist, e)
            target = best[1] if best else None
            method = "time_window"
        if target is None:
            warnings.append({"origin": n["origin"], "message": "Запись не привязана ни к одной остановке (нет совпадения по времени/ID)"})
            continue
        if n.get("is_machine"):
            target["machine_text"] = " | ".join(x for x in (target.get("machine_text"), n["m"]["machine_text"]) if x)
        else:
            target["operator_text"] = " | ".join(x for x in (target.get("operator_text"), str(n["m"].get("operator_text") or "")) if x)
            if n["m"].get("operator"):
                target["operator"] = n["m"]["operator"]
        target["link_method"] = method
        linked += 1
        target["raw"].append(n["raw"])
        target["source_ref"] += f"; {n['origin']}"

    # дубликаты: та же смена, начало, окончание и запись станка
    seen = {}
    dups = 0
    for e in out:
        key = (e.get("start"), e.get("end"), (e.get("machine_text") or "").strip().lower(), e.get("machine_code"))
        if e.get("start") and key in seen:
            e["duplicate_of"] = seen[key]
            dups += 1
            warnings.append({"origin": e["source_ref"], "message": f"Дубликат события {seen[key]} — исключён из расчёта, оригинал сохранён"})
        else:
            seen[key] = e["event_ref_local"]
    return out, dups, linked


def _machine_text(m):
    parts = [str(m.get("machine_code") or "").strip(), str(m.get("machine_text") or "").strip()]
    return " ".join(p for p in parts if p) or None


_counter = [0]


def _mk_event(m, raw_list, origin, start, end):
    _counter[0] += 1
    return {
        "event_ref": m.get("event_id"),
        "event_ref_local": m.get("event_id") or f"row{_counter[0]}",
        "start": iso(start), "end": iso(end),
        "machine_code": m.get("machine_code"),
        "machine_text": _machine_text(m),
        "operator_text": (str(m.get("operator_text")).strip() if m.get("operator_text") else None),
        "operator": m.get("operator"),
        "label_category": m.get("label_category"),
        "source_ref": origin,
        "raw": raw_list,
        "link_method": "same_row" if m.get("operator_text") else None,
    }
