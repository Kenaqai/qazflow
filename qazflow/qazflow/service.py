"""Прикладной слой: связывает хранилище, расчёт OEE, AI-модуль, Data Bridge и ERP."""
from __future__ import annotations

import csv
import io
import json
import os
import threading
import time
from collections import Counter
from datetime import datetime, timedelta

from . import oee as O
from . import seed as SEED
from .classifier import NaiveBayesEngine, RulesEngine, OllamaEngine, load_seed, build_docs, evaluate_loo
from .importer import parse_bundle, BASE
from .storage import Store, now_iso
from .timeutil import parse_dt, iso

MODE_LABELS = {
    "organizers": "Данные организаторов",
    "presentation": "Пример из презентации",
    "demo": "Демонстрационные данные",
    "imported": "Импортированные файлы (тест)",
    "simulation": "Симуляция",
    "archive": "Архивная смена",
}


class QazFlow:
    def __init__(self, db_path=None, ai_mode=None):
        self.db_path = db_path or os.environ.get("QAZFLOW_DB", os.path.join(BASE, "data", "qazflow.db"))
        self.store = Store(self.db_path)
        self.ai_mode = (ai_mode or os.environ.get("QAZFLOW_AI", "ml")).lower()
        self.seed_path = os.environ.get("QAZFLOW_TRAINING", os.path.join(BASE, "data", "training_seed_synthetic.csv"))
        self.export_dir = os.path.join(BASE, "exports")
        self._lock = threading.RLock()
        self.reload_reasons()
        self.rebuild_ai(evaluate=True)
        if not self.store.shifts():
            self.load_seed_data()

    # --- справочник и AI ----------------------------------------------------
    def reload_reasons(self):
        imported = self.store.kv_get("reasons_imported")
        if imported:
            self.reasons = {"provisional": False, "source": imported["source"], "categories": imported["categories"]}
        else:
            with open(os.path.join(BASE, "config", "downtime_reasons.json"), encoding="utf-8") as f:
                self.reasons = json.load(f)
        self.cat_by_id = {c["id"]: c for c in self.reasons["categories"]}

    def rebuild_ai(self, evaluate=False):
        cats = self.reasons["categories"]
        seed_rows = [r for r in load_seed(self.seed_path) if r[0] in self.cat_by_id]
        corrections = [c for c in self.store.corrections() if c[0] in self.cat_by_id]
        t0 = time.perf_counter()
        nb = NaiveBayesEngine(cats).fit(build_docs(cats, seed_rows, corrections))
        nb.meta["version"] = f"nb-{datetime.now().strftime('%Y%m%d-%H%M%S')}"
        nb.meta["train_ms"] = round((time.perf_counter() - t0) * 1000, 2)
        nb.meta["trained_at"] = now_iso()
        nb.meta["seed_examples"] = len(seed_rows)
        nb.meta["master_examples"] = len(corrections)
        if evaluate or not hasattr(self, "eval"):
            self.eval = evaluate_loo(cats, seed_rows)
        self.nb = nb
        self.rules = RulesEngine(cats)
        self.ollama = OllamaEngine(cats, fallback=nb) if self.ai_mode == "ollama" else None
        return nb.meta

    @property
    def engine(self):
        if self.ai_mode == "rules" or not self.nb.trained:
            return self.rules
        if self.ai_mode == "ollama" and self.ollama:
            return self.ollama
        return self.nb

    def classify(self, machine, operator):
        return self.engine.classify(machine, operator)

    def ai_info(self):
        eng = self.engine
        return {
            "mode": self.ai_mode, "engine": eng.engine, "engine_label": eng.label, "is_ai": eng.engine != "rules",
            "model": self.nb.meta, "evaluation": self.eval,
            "evaluation_note": "Leave-one-out на стартовом корпусе. Корпус синтетический (написан командой), поэтому это проверка работоспособности, а не точность на реальных данных завода. После получения размеченных данных организаторов метрика пересчитывается на них.",
            "ollama": {"enabled": self.ollama is not None, "model": getattr(self.ollama, "model", None),
                       "available": self.ollama.available() if self.ollama else None},
            "reasons_source": self.reasons.get("source"), "reasons_provisional": self.reasons.get("provisional", False),
            "categories": self.reasons["categories"],
        }

    # --- загрузка наборов ---------------------------------------------------
    def _save_dataset(self, ds):
        sid = ds["id"]
        self.store.delete_shift(sid)
        self.store.upsert_shift(sid, ds["mode"], ds["data"], {"note": ds["source"], "data": ds["data"]}, ds["source"])
        first_seen = {}
        for i, e in enumerate(ds["events"], 1):
            data = {k: e.get(k) for k in ("start", "end", "machine_text", "operator_text")}
            data["source_ref"] = f"{ds['mode']}:{e['ref']}"
            data["event_ref"] = e["ref"]
            key = (e["start"], e["end"], e["machine_text"])
            dup = first_seen.get(key)
            if dup is None:
                first_seen[key] = e["ref"]
            self.store.add_event(e["ref"], sid, i, data, e, duplicate_of=dup)
        self._run_ai_for_shift(sid)

    def load_seed_data(self):
        self._save_dataset(SEED.PRESENTATION)
        for d in SEED.DEMO:
            self._save_dataset(d)

    def reset(self):
        with self._lock:
            self.store.reset()
            self.reload_reasons()
            self.rebuild_ai()
            self.load_seed_data()

    def _run_ai_for_shift(self, sid):
        for e in self.store.events(sid):
            if e.get("duplicate_of"):
                continue
            self.store.set_ai(e["id"], self.classify(e.get("machine_text"), e.get("operator_text")))

    # --- импорт ---------------------------------------------------------------
    def import_files(self, files, source="upload", mode="organizers"):
        if mode not in ("organizers", "imported"):
            raise ValueError("mode: organizers | imported")
        with self._lock:
            shifts, report = parse_bundle(files)
            if any("sample_canonical" in f["file"] for f in report["files"]) or any("sample_canonical" in (f.get("name") or "") for f in files):
                mode = "imported"  # пример формата из комплекта QazFlow — не данные организаторов
            if report.get("reasons"):
                self.store.kv_set("reasons_imported", {"source": "Справочник из файлов организаторов", "categories": report["reasons"]})
                self.reload_reasons()
                self.rebuild_ai(evaluate=True)
            imported = []
            for sh in shifts:
                sid = sh["id"]
                self.store.delete_shift(sid)
                self.store.upsert_shift(sid, mode, sh["data"], sh["raw"], MODE_LABELS[mode] + ": " + sh["data"].get("source_ref", ""))
                for i, e in enumerate(sh["events"], 1):
                    eid = f"{sid}-{e.get('event_ref') or 'E%02d' % i}"
                    data = {k: e.get(k) for k in ("start", "end", "duration_min", "machine_code", "machine_text", "operator_text",
                                                   "operator", "label_category", "source_ref", "link_method", "event_ref", "invalid")}
                    dup = f"{sid}-{e['duplicate_of']}" if e.get("duplicate_of") else None
                    self.store.add_event(eid, sid, i, data, e.get("raw"), duplicate_of=dup)
                for p in sh["production"]:
                    m = p["m"]
                    inc = m.get("qty") or m.get("total_count")
                    self.store.add_production(sid, p["ts"], _f(inc), _f(m.get("scrap_count")), p["origin"])
                self._run_ai_for_shift(sid)
                imported.append(sid)
            report["imported_shifts"] = imported
            report["mode"] = mode
            report["at"] = now_iso()
            self.store.log_import(source, report)
            self.store.kv_set("last_import", report["at"])
            return report

    # --- расчёт смены -----------------------------------------------------------
    def _shift_inputs(self, sh):
        d = dict(sh)
        d["planned_start"] = parse_dt(sh.get("planned_start"))
        d["planned_end"] = parse_dt(sh.get("planned_end"))
        prod = self.store.production(sh["id"])
        if prod and sh.get("total_count") in (None, ""):
            d["total_count"] = sum(p["total_inc"] or 0 for p in prod)
            d["scrap_count"] = d.get("scrap_count") or sum(p["scrap_inc"] or 0 for p in prod)
        return d

    def _stops(self, events, until=None):
        out = []
        for e in events:
            if e.get("duplicate_of") or e.get("invalid"):
                continue
            s, en = parse_dt(e.get("start")), parse_dt(e.get("end"))
            if until is not None and s is not None:
                if s >= until:
                    continue
                if en is None or en > until:
                    en = until
            ai = e.get("ai") or {}
            out.append({"id": e["id"], "start": s, "end": en, "duration_min": e.get("duration_min"),
                        "source_ref": e.get("source_ref"), "ai_category": ai.get("category"),
                        "final_category": e.get("master_category") or ai.get("category")})
        return out

    def shift_detail(self, sid):
        sh = self.store.shift(sid)
        if not sh:
            return None
        events = self.store.events(sid)
        res = O.compute(self._shift_inputs(sh), self._stops(events))
        for e in events:
            if e.get("duplicate_of"):
                res["warnings"].append({"level": "warning", "code": "duplicate", "origin": e.get("source_ref"),
                                        "message": f"Событие {e['id']} — дубликат {e['duplicate_of']}: исключено из расчёта, оригинал записи сохранён"})
            elif e.get("invalid"):
                res["warnings"].append({"level": "error", "code": "bad_date", "origin": e.get("source_ref"),
                                        "message": f"Событие {e['id']}: некорректное время — не учтено в простое"})
        eff = {s["id"]: s for s in res["stops"]}
        ev_out = []
        for e in events:
            s = eff.get(e["id"])
            ai = e.get("ai") or {}
            final = e.get("master_category") or ai.get("category")
            st, en = parse_dt(e.get("start")), parse_dt(e.get("end"))
            ev_out.append({**e, "raw_duration_min": ((en - st).total_seconds() / 60 if st and en else e.get("duration_min")),
                           "effective_min": s["effective_min"] if s else 0.0, "counted": bool(s),
                           "final_category": final, "final_category_name": self._cat_name(final),
                           "ai_category_name": self._cat_name(ai.get("category"))})
        by_final = O.breakdown_by_category(res["stops"], "final_category")
        by_ai = O.breakdown_by_category(res["stops"], "ai_category")
        res["stops"] = [{k: (iso(v) if isinstance(v, datetime) else v) for k, v in s.items()} for s in res["stops"]]
        detail = {
            "shift": {k: v for k, v in sh.items() if k != "raw"}, "raw": sh.get("raw"),
            "mode_label": MODE_LABELS.get(sh["mode"], sh["mode"]),
            "metrics": res, "events": ev_out,
            "breakdown": [{"category": k, "name": self._cat_name(k), **v} for k, v in sorted(by_final.items(), key=lambda kv: -kv[1]["minutes"])],
            "breakdown_ai": [{"category": k, "name": self._cat_name(k), **v} for k, v in sorted(by_ai.items(), key=lambda kv: -kv[1]["minutes"])],
            "completeness": self._completeness(sh, events, res),
            "master_log": self.store.master_log(sid),
            "production_points": len(self.store.production(sid)),
        }
        detail["insights"] = self._insights(detail)
        return detail

    def _cat_name(self, cid):
        if not cid:
            return "Не классифицировано"
        return self.cat_by_id.get(cid, {}).get("name", cid)

    def _completeness(self, sh, events, res):
        real = [e for e in events if not e.get("duplicate_of")]
        n = len(real) or 1
        checks = [
            {"name": "Плановое время", "ok": res["inputs"]["planned_time_min"] is not None},
            {"name": "Идеальное время цикла", "ok": res["inputs"]["ideal_cycle_s"] is not None},
            {"name": "Общее количество", "ok": res["inputs"]["total_count"] is not None},
            {"name": "Годные / брак", "ok": res["inputs"]["good_count"] is not None},
            {"name": "План выпуска в источнике", "ok": res["plan"]["plan_qty"] is not None, "optional": True},
        ]
        return {
            "checks": checks,
            "events_total": len(events), "events_unique": len(real),
            "duplicates": sum(1 for e in events if e.get("duplicate_of")),
            "with_machine_record": sum(1 for e in real if e.get("machine_text")) / n,
            "with_operator_record": sum(1 for e in real if e.get("operator_text")) / n,
            "reviewed_by_master": sum(1 for e in real if e.get("master_status") in ("confirmed", "changed")) / n,
            "needs_review": sum(1 for e in real if (e.get("ai") or {}).get("needs_review") and e.get("master_status") == "pending"),
            "warnings": len([w for w in res["warnings"] if w["level"] != "info"]),
        }

    def _insights(self, d):
        m = d["metrics"]
        wf = m["waterfall"]
        out = []
        losses = [("остановки оборудования (доступность)", wf.get("loss_availability_min")),
                  ("сниженная производительность", wf.get("loss_performance_min")),
                  ("потери качества", wf.get("loss_quality_min"))]
        losses = [(n, v) for n, v in losses if v is not None]
        if losses:
            n, v = max(losses, key=lambda x: x[1])
            out.append({"kind": "loss", "text": f"Наибольшие потери времени — {n}: {v:.0f} мин из {wf['planned_min']:.0f} мин плана.", "basis": "расчёт OEE"})
        if d["breakdown"]:
            b = d["breakdown"][0]
            out.append({"kind": "reason", "text": f"Основная причина простоя — «{b['name']}»: {b['minutes']:.0f} мин ({b['count']} ост.).", "basis": "категории AI с учётом решений мастера"})
        nr = d["completeness"]["needs_review"]
        if nr:
            out.append({"kind": "review", "text": f"{nr} остановк(а/и) требуют проверки мастером: AI отметил неоднозначность или нехватку данных.", "basis": "AI-модуль"})
        if m["performance"] is not None and m["performance"] > 1:
            out.append({"kind": "data", "text": "Производительность выше 100% — вероятна ошибка идеального цикла или учёта выпуска.", "basis": "проверка данных"})
        if m["quality"] is not None and m["quality"] < 0.97:
            out.append({"kind": "quality", "text": f"Доля брака {100 - m['quality'] * 100:.1f}% — стоит проверить причины брака по журналу ОТК.", "basis": "расчёт качества"})
        warn = [w for w in m["warnings"] if w["level"] in ("warning", "error")]
        if warn:
            out.append({"kind": "data", "text": f"Обнаружено {len(warn)} предупреждений качества данных — см. раздел «Импорт данных».", "basis": "Data Bridge"})
        return out

    # --- решение мастера ---------------------------------------------------------
    def review(self, eid, action, category=None, comment=None):
        e = self.store.event(eid)
        if not e:
            raise KeyError(eid)
        ai_cat = (e.get("ai") or {}).get("category")
        old = e.get("master_category") or ai_cat
        if action == "confirm":
            cat = e.get("master_category") or ai_cat
            if not cat:
                raise ValueError("Нечего подтверждать: AI не определил категорию — выберите категорию")
            status = "confirmed" if cat == ai_cat else "changed"
        elif action == "change":
            if category not in self.cat_by_id:
                raise ValueError("Категория отсутствует в справочнике")
            cat, status = category, ("confirmed" if category == ai_cat else "changed")
        elif action == "comment":
            cat, status = e.get("master_category"), e.get("master_status") or "pending"
        else:
            raise ValueError("Неизвестное действие")
        new_comment = comment if comment is not None else e.get("master_comment")
        self.store.set_master(eid, cat, new_comment, status)
        self.store.log_master(eid, e["shift_id"], action, old, cat, comment)
        return self.shift_detail(e["shift_id"])

    def reclassify(self, eid):
        e = self.store.event(eid)
        ai = self.classify(e.get("machine_text"), e.get("operator_text"))
        self.store.set_ai(eid, ai)
        return ai

    def retrain(self):
        meta = self.rebuild_ai(evaluate=True)
        return {"model": meta, "evaluation": self.eval}

    # --- снимок для эмулятора ------------------------------------------------------
    def snapshot(self, sid, t: datetime, detail=None):
        sh = self.store.shift(sid)
        d = detail or self.shift_detail(sid)
        inp = self._shift_inputs(sh)
        ps, pe = inp["planned_start"], inp["planned_end"]
        t = max(ps, min(t, pe))
        elapsed = (t - ps).total_seconds() / 60
        full = d["metrics"]
        stops = self._stops(self.store.events(sid), until=t)
        prod = self.store.production(sid)
        if prod:
            total = sum(p["total_inc"] or 0 for p in prod if parse_dt(p["ts"]) <= t)
            scrap = sum(p["scrap_inc"] or 0 for p in prod if parse_dt(p["ts"]) <= t)
            count_source = "production_records"
        else:
            tmp = O.compute({**inp, "planned_end": t, "planned_time_min": elapsed, "total_count": 0, "good_count": 0, "scrap_count": 0}, stops)
            run_so_far = tmp["inputs"]["run_time_min"] or 0
            run_total = full["inputs"]["run_time_min"] or 1
            frac = min(1.0, run_so_far / run_total)
            total = int((full["inputs"]["total_count"] or 0) * frac)
            scrap = int((full["inputs"]["scrap_count"] or 0) * frac)
            count_source = "interpolated"
        res = O.compute({**inp, "planned_end": t, "planned_time_min": elapsed, "total_count": total,
                         "good_count": total - scrap, "scrap_count": scrap, "plan_qty": None,
                         "downtime_min": None, "run_time_min": None}, stops)
        active = next((s for s in stops if s["start"] <= t and (s["end"] or t) >= t and s["end"] == t), None)
        return {"t": iso(t), "elapsed_min": elapsed, "oee": res["oee"], "availability": res["availability"],
                "performance": res["performance"], "quality": res["quality"], "inputs": res["inputs"],
                "count_source": count_source, "state": "stop" if active else "run", "active_stop": active["id"] if active else None}

    def emulator_timeline(self, sid):
        sh = self.store.shift(sid)
        d = self.shift_detail(sid)
        ps, pe = parse_dt(sh["planned_start"]), parse_dt(sh["planned_end"])
        marks = []
        for e in d["events"]:
            if e.get("duplicate_of") or not e.get("counted"):
                continue
            s, en = parse_dt(e["start"]), parse_dt(e["end"])
            marks.append((s, "stop_start", e))
            if en:
                marks.append((min(en, pe), "stop_end", e))
                if e.get("operator_text"):
                    marks.append((min(en, pe), "operator_note", e))
        return ps, pe, sorted(marks, key=lambda x: (x[0], x[1] != "stop_end")), d

    # --- копилот ------------------------------------------------------------
    def copilot(self, sid, question):
        from .copilot import answer
        return answer(self, sid, question)

    # --- ERP --------------------------------------------------------------------
    def erp_payload(self, sid):
        d = self.shift_detail(sid)
        if not d:
            return None
        sh, m = d["shift"], d["metrics"]
        inp = m["inputs"]
        return {
            "format": "qazflow.shift.v1",
            "adapter": "Демонстрационный адаптер 1С:ERP (формат обмена подлежит согласованию с «Аридой»)",
            "generated_at": now_iso(),
            "equipment_id": sh.get("equipment_id"),
            "shift_id": sh["id"],
            "data_mode": d["mode_label"],
            "date": sh.get("date"), "shift_start": sh.get("planned_start"), "shift_end": sh.get("planned_end"),
            "product": sh.get("product"),
            "plan_qty": m["plan"]["plan_qty"], "plan_source": m["plan"]["plan_source"],
            "output_qty": inp["total_count"], "good_qty": inp["good_count"], "scrap_qty": inp["scrap_count"],
            "run_time_min": inp["run_time_min"], "downtime_min": inp["downtime_min"], "planned_time_min": inp["planned_time_min"],
            "availability": m["availability"], "performance": m["performance"], "quality": m["quality"], "oee": m["oee"],
            "stops": [{
                "event_id": e["id"], "start": e.get("start"), "end": e.get("end"), "duration_min": e["effective_min"],
                "reason_code": e["final_category"], "reason_name": e["final_category_name"],
                "ai_reason_code": (e.get("ai") or {}).get("category"),
                "master_review": e.get("master_status"), "master_comment": e.get("master_comment"),
            } for e in d["events"] if e.get("counted")],
            "master_review_complete": d["completeness"]["reviewed_by_master"] >= 1.0,
            "warnings": [w["message"] for w in m["warnings"] if w["level"] != "info"],
        }

    def erp_export(self, sid):
        p = self.erp_payload(sid)
        os.makedirs(self.export_dir, exist_ok=True)
        fn = f"{sid}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.json"
        with open(os.path.join(self.export_dir, fn), "w", encoding="utf-8") as f:
            json.dump(p, f, ensure_ascii=False, indent=2)
        note = "Файл обмена сформирован. Передача в 1С не выполнялась: нет API, прав доступа и тестового контура."
        self.store.log_erp(sid, len(p["stops"]) + 1, "file_created", fn, note)
        return {"file": fn, "records": len(p["stops"]) + 1, "status": "file_created", "note": note}

    def shift_csv(self, sid):
        d = self.shift_detail(sid)
        buf = io.StringIO()
        w = csv.writer(buf, delimiter=";")
        sh, m = d["shift"], d["metrics"]
        w.writerow(["Раздел", "Показатель", "Значение", "Ед."])
        w.writerow(["Смена", "ID смены", sh["id"], ""])
        w.writerow(["Смена", "Оборудование", sh.get("equipment_id"), ""])
        w.writerow(["Смена", "Режим данных", d["mode_label"], ""])
        for k, label, unit in (("planned_time_min", "Плановое время", "мин"), ("run_time_min", "Время работы", "мин"),
                               ("downtime_min", "Простой", "мин"), ("ideal_cycle_s", "Идеальный цикл", "с"),
                               ("ideal_time_s", "Идеальное время", "с"), ("total_count", "Выпуск", "шт"),
                               ("good_count", "Годные", "шт"), ("scrap_count", "Брак", "шт")):
            w.writerow(["Исходные", label, _fmt(m["inputs"][k]), unit])
        for k, label in (("availability", "Доступность"), ("performance", "Производительность"), ("quality", "Качество"), ("oee", "OEE")):
            w.writerow(["OEE", label, _fmt(None if m[k] is None else m[k] * 100), "%"])
        w.writerow([])
        w.writerow(["ID", "Начало", "Окончание", "Длительность, мин", "Учтено, мин", "Запись станка", "Комментарий оператора",
                    "Категория AI", "Итоговая категория", "Статус мастера", "Комментарий мастера", "Источник"])
        for e in d["events"]:
            w.writerow([e["id"], e.get("start"), e.get("end"), _fmt(e.get("raw_duration_min")), _fmt(e["effective_min"]),
                        e.get("machine_text"), e.get("operator_text"), e["ai_category_name"], e["final_category_name"],
                        e.get("master_status"), e.get("master_comment"), e.get("source_ref") + (f" (дубликат {e['duplicate_of']})" if e.get("duplicate_of") else "")])
        return buf.getvalue()

    def compare(self):
        rows = []
        for sh in self.store.shifts():
            d = self.shift_detail(sh["id"])
            m = d["metrics"]
            rows.append({"id": sh["id"], "equipment_id": sh.get("equipment_id"), "date": sh.get("date"), "mode": sh["mode"],
                         "mode_label": d["mode_label"], "oee": m["oee"], "availability": m["availability"],
                         "performance": m["performance"], "quality": m["quality"], "downtime_min": m["inputs"]["downtime_min"],
                         "total_count": m["inputs"]["total_count"], "scrap_count": m["inputs"]["scrap_count"],
                         "top_reason": d["breakdown"][0]["name"] if d["breakdown"] else None,
                         "warnings": d["completeness"]["warnings"], "needs_review": d["completeness"]["needs_review"],
                         "reviewed": d["completeness"]["reviewed_by_master"]})
        return rows

    def all_stops(self):
        out = []
        for sh in self.store.shifts():
            d = self.shift_detail(sh["id"])
            for e in d["events"]:
                out.append({**{k: e.get(k) for k in ("id", "shift_id", "start", "end", "machine_text", "operator_text", "final_category",
                                                    "final_category_name", "ai_category_name", "master_status", "duplicate_of", "counted",
                                                    "effective_min", "raw_duration_min")},
                            "equipment_id": sh.get("equipment_id"), "mode": sh["mode"],
                            "ai_category": (e.get("ai") or {}).get("category"),
                            "needs_review": (e.get("ai") or {}).get("needs_review")})
        return out


def _f(v):
    try:
        return float(str(v).replace(",", "."))
    except (TypeError, ValueError):
        return None


def _fmt(v):
    if v is None:
        return ""
    if isinstance(v, float):
        return f"{v:.4f}".rstrip("0").rstrip(".").replace(".", ",")
    return v
