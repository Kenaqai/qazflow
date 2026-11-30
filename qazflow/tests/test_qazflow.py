"""Автотесты QazFlow AI. Запуск: python -m pytest -q  (или python -m unittest discover tests)."""
import base64
import io
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.request
import zipfile
from datetime import datetime
from http.server import ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from qazflow import oee as O  # noqa: E402
from qazflow.service import QazFlow  # noqa: E402
from qazflow.classifier import NaiveBayesEngine, RulesEngine, OllamaEngine, load_seed, build_docs  # noqa: E402

D = lambda s: datetime.fromisoformat(s)  # noqa: E731


def presentation_shift(**kw):
    base = {"planned_start": D("2026-11-20T08:00"), "planned_end": D("2026-11-20T15:30"), "planned_time_min": 450,
            "ideal_cycle_s": 15, "total_count": 1440, "good_count": 1368, "scrap_count": 72}
    base.update(kw)
    return base


STOPS = [{"id": "a", "start": D("2026-11-20T09:40"), "end": D("2026-11-20T10:10")},
         {"id": "b", "start": D("2026-11-20T11:25"), "end": D("2026-11-20T11:37")},
         {"id": "c", "start": D("2026-11-20T13:50"), "end": D("2026-11-20T13:58")}]


class TestOEE(unittest.TestCase):
    def test_presentation_control_example(self):
        r = O.compute(presentation_shift(), STOPS)
        self.assertAlmostEqual(r["inputs"]["downtime_min"], 50)
        self.assertAlmostEqual(r["inputs"]["run_time_min"], 400)
        self.assertAlmostEqual(r["inputs"]["ideal_time_s"], 21600)
        self.assertAlmostEqual(r["availability"], 400 / 450)
        self.assertAlmostEqual(r["performance"], 0.90)
        self.assertAlmostEqual(r["quality"], 0.95)
        self.assertAlmostEqual(r["oee"], 0.76)
        self.assertEqual(round(r["availability"] * 100, 2), 88.89)
        wf = r["waterfall"]
        self.assertAlmostEqual(wf["net_min"], 360)
        self.assertAlmostEqual(wf["fully_productive_min"], 342)
        self.assertAlmostEqual(wf["loss_availability_min"], 50)
        self.assertAlmostEqual(wf["loss_performance_min"], 40)
        self.assertAlmostEqual(wf["loss_quality_min"], 18)

    def test_no_intermediate_rounding(self):
        r = O.compute(presentation_shift(), STOPS)
        self.assertNotEqual(r["availability"], 0.8889)  # не округлено
        self.assertAlmostEqual(r["availability"] * r["performance"] * r["quality"], r["oee"], places=12)

    def test_totals_without_events(self):
        r = O.compute(presentation_shift(downtime_min=50), [])
        self.assertAlmostEqual(r["oee"], 0.76)
        r = O.compute(presentation_shift(run_time_min=400, planned_start=None, planned_end=None), [])
        self.assertAlmostEqual(r["oee"], 0.76)

    def test_ideal_time_instead_of_cycle(self):
        r = O.compute(presentation_shift(ideal_cycle_s=None, ideal_time_s=21600), STOPS)
        self.assertAlmostEqual(r["performance"], 0.9)

    def test_zero_denominators(self):
        r = O.compute(presentation_shift(total_count=0, good_count=0, scrap_count=0), STOPS)
        self.assertIsNone(r["quality"])
        self.assertIsNone(r["oee"])
        self.assertTrue(any(w["code"] == "zero_denominator" for w in r["warnings"]))
        r = O.compute(presentation_shift(planned_time_min=0), [])
        self.assertIsNone(r["availability"])

    def test_negative_and_missing(self):
        r = O.compute(presentation_shift(total_count=-5), STOPS)
        self.assertTrue(any(w["code"] == "negative_value" for w in r["warnings"]))
        self.assertIsNone(r["oee"])
        r = O.compute(presentation_shift(ideal_cycle_s=None), STOPS)
        self.assertIsNone(r["performance"])

    def test_overlap_not_double_counted(self):
        stops = [{"id": "x", "start": D("2026-11-20T09:30"), "end": D("2026-11-20T10:00")},
                 {"id": "y", "start": D("2026-11-20T09:50"), "end": D("2026-11-20T10:05")}]
        r = O.compute(presentation_shift(), stops)
        self.assertAlmostEqual(r["inputs"]["downtime_min"], 35)
        self.assertTrue(any(w["code"] == "overlap" for w in r["warnings"]))

    def test_clip_outside_shift(self):
        stops = [{"id": "x", "start": D("2026-11-20T15:20"), "end": D("2026-11-20T15:45")},
                 {"id": "z", "start": D("2026-11-20T16:00"), "end": D("2026-11-20T16:10")},
                 {"id": "bad", "start": D("2026-11-20T12:00"), "end": D("2026-11-20T11:00")}]
        r = O.compute(presentation_shift(), stops)
        self.assertAlmostEqual(r["inputs"]["downtime_min"], 10)
        codes = {w["code"] for w in r["warnings"]}
        self.assertTrue({"clipped_to_shift", "outside_shift", "negative_duration"} <= codes)

    def test_performance_over_100_flagged_not_clipped(self):
        r = O.compute(presentation_shift(ideal_cycle_s=20), STOPS)
        self.assertGreater(r["performance"], 1)
        self.assertTrue(any(w["code"] == "performance_gt_100" for w in r["warnings"]))

    def test_plan_not_replaced(self):
        r = O.compute(presentation_shift(plan_qty=1500), STOPS)
        self.assertEqual(r["plan"]["plan_source"], "file")
        self.assertAlmostEqual(r["plan"]["shortfall_qty"], 60)
        r = O.compute(presentation_shift(), STOPS)
        self.assertEqual(r["plan"]["plan_source"], "capacity")


class TestClassifier(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cats = json.load(open(os.path.join(ROOT, "config", "downtime_reasons.json"), encoding="utf-8"))["categories"]
        cls.cats = cats
        cls.nb = NaiveBayesEngine(cats).fit(build_docs(cats, load_seed(os.path.join(ROOT, "data", "training_seed_synthetic.csv")), []))

    def test_uses_both_sources(self):
        r = self.nb.classify("ALARM 401: нет материала в бункере", "Закончился гранулят, ждём склад")
        self.assertEqual(r["category"], "MATERIAL")
        self.assertTrue(r["machine_evidence"]["terms"] and r["operator_evidence"]["terms"])
        self.assertIn("ALARM 401", r["explanation"])
        self.assertIn("гранулят", r["explanation"])
        self.assertIn(r["category"], {c["id"] for c in self.cats})

    def test_missing_record_flagged(self):
        r = self.nb.classify("ALARM 112: перегрев масла", "")
        self.assertTrue(r["needs_review"])
        self.assertIn("недостаточно", r["explanation"])
        r = self.nb.classify("", "")
        self.assertIsNone(r["category"])

    def test_conflict_flagged(self):
        r = self.nb.classify("Останов цикла. Режим наладки, открыта защитная дверь",
                             "Деталь застревала в форме, сломан толкатель — сняли пресс-форму")
        self.assertTrue(r["needs_review"])
        self.assertIsNotNone(r["alternative"])

    def test_rules_labeled_not_ai(self):
        r = RulesEngine(self.cats).classify("нет материала", "склад")
        self.assertFalse(r["is_ai"])
        self.assertIn("не AI", r["engine_label"])

    def test_ollama_parser_rejects_hallucination(self):
        eng = OllamaEngine(self.cats, fallback=self.nb)
        res = eng.parse(json.dumps({"category": "MATERIAL", "machine_quote": "выдумка", "operator_quote": "гранулят",
                                    "explanation": "x"}), "нет материала", "кончился гранулят")
        self.assertTrue(res["needs_review"])
        with self.assertRaises(ValueError):
            eng.parse(json.dumps({"category": "NEW_CAT"}), "a", "b")

    def test_ollama_unavailable_falls_back(self):
        eng = OllamaEngine(self.cats, fallback=self.nb, url="http://127.0.0.1:9", timeout=1)
        r = eng.classify("ALARM 401", "нет гранулята")
        self.assertEqual(r["engine"], "naive_bayes")
        self.assertTrue(r["needs_review"])


class TestScenario0940(unittest.TestCase):
    """Контрольный сценарий из презентации: загрузить S01 → остановка 09:40 → AI →
    обоснование по двум записям → мастер меняет категорию → сохранить → проверить."""

    def run_scenario(self, app):
        d = app.shift_detail("S01")
        ev = next(e for e in d["events"] if e["start"].endswith("09:40:00"))
        self.assertAlmostEqual(ev["effective_min"], 30)
        ai = ev["ai"]
        self.assertIsNotNone(ai["category"])
        self.assertTrue(ai["machine_evidence"]["quote"] and ai["operator_evidence"]["quote"])
        oee_before, dt_before = d["metrics"]["oee"], d["metrics"]["inputs"]["downtime_min"]
        new_cat = next(c["id"] for c in app.reasons["categories"] if c["id"] != ev["final_category"])
        d2 = app.review(ev["id"], "change", new_cat, "Проверено мастером")
        app2 = QazFlow(app.db_path)  # «перезагрузка»: решение должно сохраниться в БД
        d3 = app2.shift_detail("S01")
        for dd in (d2, d3):
            e2 = next(e for e in dd["events"] if e["id"] == ev["id"])
            self.assertEqual(e2["final_category"], new_cat)
            self.assertEqual(e2["ai"]["category"], ai["category"])  # исходное решение AI сохранено
            self.assertAlmostEqual(e2["effective_min"], 30)
            self.assertAlmostEqual(dd["metrics"]["inputs"]["downtime_min"], 50)
            self.assertAlmostEqual(dd["metrics"]["inputs"]["downtime_min"], dt_before)
            self.assertAlmostEqual(dd["metrics"]["oee"], oee_before)
            self.assertEqual(round(dd["metrics"]["oee"] * 100), 76)
            moved = {b["category"]: b["minutes"] for b in dd["breakdown"]}
            self.assertGreaterEqual(moved[new_cat], 30)

    def test_presentation_mode(self):
        with tempfile.TemporaryDirectory() as td:
            self.run_scenario(QazFlow(os.path.join(td, "t.db")))

    def test_imported_files(self):
        with tempfile.TemporaryDirectory() as td:
            app = QazFlow(os.path.join(td, "t.db"))
            data = open(os.path.join(ROOT, "web", "samples", "S01_sample_canonical.zip"), "rb").read()
            rep = app.import_files([{"name": "s01.zip", "b64": base64.b64encode(data).decode()}])
            self.assertEqual(rep["imported_shifts"], ["S01"])
            self.assertEqual(app.store.shift("S01")["mode"], "imported")
            self.run_scenario(app)


class TestImporter(unittest.TestCase):
    def make_zip(self, files):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for n, t in files.items():
                z.writestr(n, t)
        return base64.b64encode(buf.getvalue()).decode()

    def test_state_log_duplicates_units_and_readme(self):
        with tempfile.TemporaryDirectory() as td:
            app = QazFlow(os.path.join(td, "t.db"))
            b64 = self.make_zip({
                "README.md": "# Данные хакатона\nОписание",
                "basic/S07/shift.csv": "Смена,Станок,Дата,Начало смены,Конец смены,Плановое время (сек),Идеальный цикл (с),Выпуск,Годные,Брак\nS07,TPA-3,21.11.2026,08:00,15:30,27000,15,1440,1368,72\n",
                "basic/S07/states.csv": "время;состояние;код;сообщение\n08:00;RUN;;\n09:40;STOP;M-31;Режим наладки\n10:10;RUN;;\n11:25;ALARM;401;Нет материала\n11:37;RUN;;\n13:50;STOP;W12;Отклонение массы\n13:58;RUN;;\n",
                "basic/S07/notes.csv": "time,comment\n10:05,Меняли пресс-форму\n11:30,Кончился гранулят\n",
                "basic/S07/events_dup.csv": "start;end;message\n2026-11-21 09:40;2026-11-21 10:10;Режим наладки\n2026-11-21 09:40;2026-11-21 10:10;Режим наладки\n",
            })
            rep = app.import_files([{"name": "data.zip", "b64": b64}])
            self.assertIn("S07", rep["imported_shifts"])
            self.assertTrue(rep["readme"])
            self.assertGreaterEqual(rep["counts"]["duplicates"], 1)
            d = app.shift_detail("S07")
            self.assertAlmostEqual(d["metrics"]["inputs"]["planned_time_min"], 450)  # секунды -> минуты
            self.assertAlmostEqual(d["metrics"]["inputs"]["downtime_min"], 50)  # дубликаты и пересечения не задваиваются
            self.assertAlmostEqual(d["metrics"]["oee"], 0.76)
            self.assertTrue(any(e.get("operator_text") for e in d["events"]))

    def test_bad_date_reported(self):
        with tempfile.TemporaryDirectory() as td:
            app = QazFlow(os.path.join(td, "t.db"))
            rep = app.import_files([
                {"name": "S09_shift.csv", "text": "shift_id;planned_time_min;ideal_cycle_s;total_count;good_count;date;shift_start\nS09;450;15;100;90;2026-11-21;08:00\n"},
                {"name": "S09_events.csv", "text": "shift_id;start;end;message\nS09;когда-то;09:00;ошибка\nS09;10:00;10:10;стоп\n"}])
            self.assertTrue(any("Некорректное время начала" in w["message"] for w in rep["warnings"]))
            self.assertAlmostEqual(app.shift_detail("S09")["metrics"]["inputs"]["downtime_min"], 10)


class TestAPI(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from qazflow.server import Handler
        cls.td = tempfile.TemporaryDirectory()
        Handler.app = QazFlow(os.path.join(cls.td.name, "t.db"))
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.td.cleanup()

    def req(self, path, body=None):
        r = urllib.request.Request(self.base + path, data=json.dumps(body).encode() if body is not None else None,
                                   headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(r, timeout=10) as resp:
            raw = resp.read().decode("utf-8-sig")
            return json.loads(raw) if "json" in resp.headers.get("Content-Type", "") else raw

    def test_endpoints(self):
        self.assertEqual(len(self.req("/api/shifts")), 4)
        d = self.req("/api/shifts/S01")
        self.assertAlmostEqual(d["metrics"]["oee"], 0.76)
        self.assertIn("ID", self.req("/api/shifts/S01/export.csv"))
        p = self.req("/api/erp/preview?shift=S01")
        for k in ("equipment_id", "shift_id", "plan_qty", "output_qty", "scrap_qty", "good_qty", "run_time_min", "downtime_min", "oee", "stops"):
            self.assertIn(k, p)
        ex = self.req("/api/erp/export", {"shift_id": "S01"})
        self.assertEqual(ex["status"], "file_created")
        os.remove(os.path.join(ROOT, "exports", ex["file"]))
        self.assertIn("76", self.req("/api/copilot", {"shift_id": "S01", "question": "Почему OEE 76%?"})["answer"])
        snap = self.req("/api/shifts/S01/snapshot?t=2026-11-20T10:00:00")
        self.assertAlmostEqual(snap["inputs"]["downtime_min"], 20)
        self.assertEqual(snap["state"], "stop")
        c = self.req("/api/ai/classify", {"machine": "ALARM 401", "operator": "нет гранулята"})
        self.assertEqual(c["category"], "MATERIAL")

    def test_emulator_stream(self):
        with urllib.request.urlopen(self.base + "/api/emulator/stream?shift=S01&speed=300&from=2026-11-20T15:28:00", timeout=10) as r:
            body = r.read().decode()
        self.assertIn("event: hello", body)
        self.assertIn("event: tick", body)
        self.assertIn("event: done", body)
        self.assertIn("не отправляет команды", body)


if __name__ == "__main__":
    unittest.main()
