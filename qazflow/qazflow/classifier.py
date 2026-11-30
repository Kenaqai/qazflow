"""AI-модуль классификации причин остановок.

Основной движок — мультиномиальный наивный байесовский классификатор (машинное
обучение, локально, без внешних API и без установки пакетов). Модель обучается на:
  1) размеченном корпусе (по умолчанию — синтетический стартовый корпус,
     заменяется/дополняется размеченными данными организаторов);
  2) описаниях категорий из справочника причин;
  3) решениях мастера (human-in-the-loop: исправления становятся обучающими примерами).

Признаки записи станка и комментария оператора разделены префиксами m: и o:,
поэтому модель может показать, какие слова каждой записи повлияли на вывод,
и отдельно — за какую категорию «голосует» каждый источник.

Дополнительно:
  * RulesEngine — резервный режим по ключевым словам, явно помечен как «не AI».
  * OllamaEngine — необязательная локальная LLM через Ollama (QAZFLOW_AI=ollama).
"""
from __future__ import annotations

import csv
import json
import math
import os
import re
import time
import urllib.request
from collections import Counter, defaultdict

STOP = set("""и в во на с со по не из за от до для что это как был была были к у о об а но мы же его ее её уже только
после через под при так то ли бы вот там тут же или ещё еще нет да он она они их ним нее ней всё все весь мин минут
час часа часов раз было есть""".split()) - {"нет"}
KEEP_SHORT = {"то", "то-1", "отк", "plc"}
WORD_RE = re.compile(r"[a-zа-яё0-9]+(?:[-_][a-zа-яё0-9]+)*", re.I)


def _stem(w: str) -> str:
    if len(w) >= 6:
        return w[:5]
    if len(w) == 5:
        return w[:4]
    return w


def tokenize(text: str):
    """Возвращает список (признак, исходное слово)."""
    if not text:
        return []
    out = []
    for raw in WORD_RE.findall(text.lower().replace("ё", "е")):
        parts = [raw] + (raw.replace("_", "-").split("-") if "-" in raw or "_" in raw else [])
        for w in parts:
            if not w or w in STOP:
                continue
            if any(ch.isdigit() for ch in w):
                digits = re.sub(r"\D", "", w)
                if len(digits) >= 2 or any(ch.isalpha() for ch in w):
                    out.append(("code:" + w, w))
                continue
            if len(w) < 3 and w not in KEEP_SHORT:
                continue
            out.append((_stem(w), w))
    return out


def featurize(machine: str, operator: str):
    feats = Counter()
    origin = {}
    for src, text in (("m", machine), ("o", operator)):
        for f, w in tokenize(text or ""):
            key = f"{src}:{f}"
            feats[key] += 1
            origin.setdefault(key, w)
    return feats, origin


class NaiveBayesEngine:
    engine = "naive_bayes"
    label = "AI: наивный байесовский классификатор (локальная ML-модель)"

    def __init__(self, categories: list[dict], alpha: float = 0.5):
        self.categories = {c["id"]: c for c in categories}
        self.alpha = alpha
        self.trained = False
        self.meta = {}

    # --- обучение ---------------------------------------------------------
    def fit(self, docs):
        """docs: iterable of (category, machine_text, operator_text, weight, kind)."""
        self.class_w = Counter()
        self.feat_w = defaultdict(Counter)
        self.vocab = set()
        kinds = Counter()
        for cat, m, o, w, kind in docs:
            if cat not in self.categories:
                continue
            feats, _ = featurize(m, o)
            if not feats:
                continue
            self.class_w[cat] += w
            kinds[kind] += 1
            for f, c in feats.items():
                self.feat_w[cat][f] += c * w
                self.vocab.add(f)
        self.classes = [c for c in self.categories if self.class_w[c] > 0]
        total = sum(self.class_w.values()) or 1
        k = len(self.classes) or 1
        V = len(self.vocab) or 1
        self.logprior = {c: math.log((self.class_w[c] + 1) / (total + k)) for c in self.classes}
        self.denom = {c: sum(self.feat_w[c].values()) + self.alpha * V for c in self.classes}
        self.trained = bool(self.classes)
        self.meta.update({"docs_by_kind": dict(kinds), "vocab_size": len(self.vocab), "classes": len(self.classes)})
        return self

    def loglik(self, c, f):
        return math.log((self.feat_w[c][f] + self.alpha) / self.denom[c])

    def _scores(self, feats, sources=("m", "o")):
        scores = {}
        for c in self.classes:
            s = self.logprior[c]
            for f, n in feats.items():
                if f in self.vocab and f[0] in sources:
                    s += n * self.loglik(c, f)
            scores[c] = s
        return scores

    @staticmethod
    def _softmax(scores):
        mx = max(scores.values())
        ex = {c: math.exp(v - mx) for c, v in scores.items()}
        z = sum(ex.values())
        return {c: v / z for c, v in ex.items()}

    def _name(self, cid):
        return self.categories.get(cid, {}).get("name", cid) if cid else None

    # --- вывод -------------------------------------------------------------
    def classify(self, machine: str, operator: str) -> dict:
        t0 = time.perf_counter()
        machine = (machine or "").strip()
        operator = (operator or "").strip()
        feats, origin = featurize(machine, operator)
        known = {f: n for f, n in feats.items() if f in self.vocab}
        known_m = {f: n for f, n in known.items() if f.startswith("m:")}
        known_o = {f: n for f, n in known.items() if f.startswith("o:")}

        review = []
        if not machine:
            review.append("Нет записи станка — обоснование по двум источникам невозможно")
        if not operator:
            review.append("Нет комментария оператора — обоснование по двум источникам невозможно")
        if not known:
            return self._result(None, None, None, None, machine, operator, [], [], None, None,
                                "Данных недостаточно: в записях нет признаков, известных модели. Категорию определяет мастер.",
                                review + ["Нет известных модели признаков"], t0)

        post = self._softmax(self._scores(known))
        ranked = sorted(post, key=post.get, reverse=True)
        top = ranked[0]
        alt = ranked[1] if len(ranked) > 1 else None

        vote_m = max(self._scores(known_m, ("m",)).items(), key=lambda kv: kv[1])[0] if known_m else None
        vote_o = max(self._scores(known_o, ("o",)).items(), key=lambda kv: kv[1])[0] if known_o else None

        def evidence(src_feats):
            items = []
            for f, n in src_feats.items():
                contrib = n * (self.loglik(top, f) - (self.loglik(alt, f) if alt else 0.0))
                if contrib > 0.05:
                    items.append({"word": origin[f], "weight": round(contrib, 3)})
            items.sort(key=lambda x: -x["weight"])
            seen, uniq = set(), []
            for it in items:
                if it["word"] not in seen:
                    seen.add(it["word"])
                    uniq.append(it)
            return uniq[:4]

        ev_m, ev_o = evidence(known_m), evidence(known_o)
        p_top = post[top]
        margin = p_top - (post[alt] if alt else 0.0)

        if machine and not known_m:
            review.append("В записи станка нет признаков, известных модели")
        if operator and not known_o:
            review.append("В комментарии оператора нет признаков, известных модели")
        if vote_m and vote_o and vote_m != vote_o:
            review.append(f"Источники расходятся: станок → «{self._name(vote_m)}», оператор → «{self._name(vote_o)}»")
        if p_top < 0.6:
            review.append("Низкая апостериорная оценка модели (< 0,60)")

        parts = []
        if machine:
            if ev_m:
                parts.append(f"Запись станка «{machine}» содержит признаки категории: " + ", ".join(f"«{e['word']}»" for e in ev_m) +
                             (f"; сама по себе указывает на «{self._name(vote_m)}»." if vote_m else "."))
            else:
                parts.append(f"Запись станка «{machine}» не добавляет признаков в пользу этой категории" +
                             (f" (сама по себе указывает на «{self._name(vote_m)}»)." if vote_m else "."))
        else:
            parts.append("Записи станка нет.")
        if operator:
            if ev_o:
                parts.append(f"Комментарий оператора «{operator}» содержит признаки: " + ", ".join(f"«{e['word']}»" for e in ev_o) +
                             (f"; сам по себе указывает на «{self._name(vote_o)}»." if vote_o else "."))
            else:
                parts.append(f"Комментарий оператора «{operator}» не добавляет признаков в пользу этой категории" +
                             (f" (сам по себе указывает на «{self._name(vote_o)}»)." if vote_o else "."))
        else:
            parts.append("Комментария оператора нет.")
        if not machine or not operator:
            parts.append("Данных недостаточно для вывода по двум источникам — нужна проверка мастером.")
        elif vote_m == vote_o == top:
            parts.append(f"Оба источника согласованно указывают на «{self._name(top)}».")
        else:
            parts.append(f"Совокупность признаков сильнее указывает на «{self._name(top)}», чем на альтернативу «{self._name(alt)}».")
        return self._result(top, alt, p_top, margin, machine, operator, ev_m, ev_o, vote_m, vote_o, " ".join(parts), review, t0)

    def _result(self, top, alt, p, margin, machine, operator, ev_m, ev_o, vote_m, vote_o, explanation, review, t0):
        return {
            "engine": self.engine,
            "engine_label": self.label,
            "is_ai": True,
            "category": top,
            "category_name": self._name(top),
            "alternative": alt,
            "alternative_name": self._name(alt),
            "score": None if p is None else round(p, 4),
            "margin": None if margin is None else round(margin, 4),
            "score_note": "Апостериорная оценка наивного Байеса по признакам двух записей. Не является откалиброванной вероятностью правильного ответа.",
            "machine_evidence": {"quote": machine or None, "terms": ev_m, "vote": vote_m, "vote_name": self._name(vote_m)},
            "operator_evidence": {"quote": operator or None, "terms": ev_o, "vote": vote_o, "vote_name": self._name(vote_o)},
            "explanation": explanation,
            "needs_review": bool(review) or top is None,
            "review_reasons": review,
            "latency_ms": round((time.perf_counter() - t0) * 1000, 3),
            "model_version": self.meta.get("version"),
        }


class RulesEngine:
    """Резервный режим. НЕ является AI: простое совпадение ключевых слов справочника."""
    engine = "rules"
    label = "Резервный режим: правила по ключевым словам (не AI)"

    def __init__(self, categories):
        self.categories = {c["id"]: c for c in categories}

    def classify(self, machine, operator):
        t0 = time.perf_counter()
        text_m, text_o = (machine or "").lower(), (operator or "").lower()
        hits = {}
        for cid, c in self.categories.items():
            hm = [k for k in c.get("keywords", []) if k.lower() in text_m]
            ho = [k for k in c.get("keywords", []) if k.lower() in text_o]
            if hm or ho:
                hits[cid] = (len(hm) + len(ho), hm, ho)
        review = ["Классификация выполнена правилами, а не моделью"]
        if not machine or not operator:
            review.append("Нет одной из записей — данных недостаточно")
        if not hits:
            return {"engine": self.engine, "engine_label": self.label, "is_ai": False, "category": None, "category_name": None,
                    "alternative": None, "alternative_name": None, "score": None, "margin": None, "score_note": None,
                    "machine_evidence": {"quote": machine or None, "terms": [], "vote": None, "vote_name": None},
                    "operator_evidence": {"quote": operator or None, "terms": [], "vote": None, "vote_name": None},
                    "explanation": "Ключевые слова справочника не найдены. Категорию определяет мастер.",
                    "needs_review": True, "review_reasons": review, "latency_ms": round((time.perf_counter() - t0) * 1000, 3)}
        ranked = sorted(hits, key=lambda c: -hits[c][0])
        top = ranked[0]
        _, hm, ho = hits[top]
        return {"engine": self.engine, "engine_label": self.label, "is_ai": False, "category": top,
                "category_name": self.categories[top]["name"], "alternative": ranked[1] if len(ranked) > 1 else None,
                "alternative_name": self.categories[ranked[1]]["name"] if len(ranked) > 1 else None,
                "score": None, "margin": None, "score_note": "В режиме правил оценка уверенности не рассчитывается.",
                "machine_evidence": {"quote": machine or None, "terms": [{"word": w, "weight": 1} for w in hm], "vote": None, "vote_name": None},
                "operator_evidence": {"quote": operator or None, "terms": [{"word": w, "weight": 1} for w in ho], "vote": None, "vote_name": None},
                "explanation": f"Совпадение ключевых слов: станок {hm or '—'}, оператор {ho or '—'}.",
                "needs_review": True, "review_reasons": review, "latency_ms": round((time.perf_counter() - t0) * 1000, 3)}


class OllamaEngine:
    """Необязательная локальная LLM через Ollama. Данные не покидают компьютер."""
    engine = "ollama"

    def __init__(self, categories, fallback, url=None, model=None, timeout=60):
        self.categories = {c["id"]: c for c in categories}
        self.fallback = fallback
        self.url = (url or os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")).rstrip("/")
        self.model = model or os.environ.get("OLLAMA_MODEL", "qwen2.5:3b")
        self.timeout = timeout
        self.label = f"AI: локальная LLM через Ollama ({self.model})"

    def available(self):
        try:
            with urllib.request.urlopen(self.url + "/api/tags", timeout=2) as r:
                tags = json.loads(r.read().decode())
            return any(m.get("name", "").startswith(self.model.split(":")[0]) for m in tags.get("models", []))
        except Exception:
            return False

    def build_prompt(self, machine, operator):
        cats = "\n".join(f"- {c['id']}: {c['name']} — {c.get('description', '')}" for c in self.categories.values())
        return (
            "Ты классифицируешь причину остановки термопластавтомата. Используй ТОЛЬКО две записи ниже, "
            "ничего не выдумывай. Выбери одну категорию строго из справочника.\n\n"
            f"Справочник:\n{cats}\n\n"
            f"Запись станка: {machine or '(нет)'}\nКомментарий оператора: {operator or '(нет)'}\n\n"
            "Ответь JSON: {\"category\": \"ID\", \"alternative\": \"ID или null\", "
            "\"machine_quote\": \"дословный фрагмент записи станка\", \"operator_quote\": \"дословный фрагмент комментария\", "
            "\"explanation\": \"1-2 предложения на русском, опирающиеся на обе записи\", \"needs_review\": true/false}"
        )

    def parse(self, raw: str, machine: str, operator: str) -> dict:
        data = json.loads(raw)
        cat = data.get("category")
        review = []
        if cat not in self.categories:
            raise ValueError(f"LLM вернула категорию вне справочника: {cat!r}")
        alt = data.get("alternative") if data.get("alternative") in self.categories else None
        mq, oq = (data.get("machine_quote") or "").strip(), (data.get("operator_quote") or "").strip()
        if mq and mq.lower() not in (machine or "").lower():
            review.append("Цитата записи станка не найдена дословно — возможная галлюцинация")
            mq = ""
        if oq and oq.lower() not in (operator or "").lower():
            review.append("Цитата оператора не найдена дословно — возможная галлюцинация")
            oq = ""
        if not machine or not operator:
            review.append("Нет одной из записей — данных недостаточно")
        if data.get("needs_review"):
            review.append("LLM рекомендовала проверку мастером")
        return {"engine": self.engine, "engine_label": self.label, "is_ai": True, "category": cat,
                "category_name": self.categories[cat]["name"], "alternative": alt,
                "alternative_name": self.categories[alt]["name"] if alt else None, "score": None, "margin": None,
                "score_note": "LLM не выдаёт откалиброванной вероятности; оценка не показывается.",
                "machine_evidence": {"quote": machine or None, "terms": [{"word": mq, "weight": 1}] if mq else [], "vote": None, "vote_name": None},
                "operator_evidence": {"quote": operator or None, "terms": [{"word": oq, "weight": 1}] if oq else [], "vote": None, "vote_name": None},
                "explanation": str(data.get("explanation", "")).strip(), "needs_review": bool(review), "review_reasons": review}

    def classify(self, machine, operator):
        t0 = time.perf_counter()
        body = json.dumps({"model": self.model, "prompt": self.build_prompt(machine, operator), "format": "json",
                           "stream": False, "options": {"temperature": 0}}).encode()
        try:
            req = urllib.request.Request(self.url + "/api/generate", data=body, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                raw = json.loads(r.read().decode())["response"]
            res = self.parse(raw, machine, operator)
            res["latency_ms"] = round((time.perf_counter() - t0) * 1000, 1)
            return res
        except Exception as e:  # noqa: BLE001 — любая ошибка LLM -> честный откат на локальную ML-модель
            res = self.fallback.classify(machine, operator)
            res["review_reasons"] = [f"Ollama недоступна или ответ некорректен ({type(e).__name__}); использована локальная ML-модель"] + res["review_reasons"]
            res["needs_review"] = True
            return res


# --- сборка модели ------------------------------------------------------------

def load_seed(path):
    rows = []
    if path and os.path.exists(path):
        with open(path, encoding="utf-8-sig") as f:
            for r in csv.DictReader(f, delimiter=";"):
                rows.append((r["category"].strip(), r["machine_record"], r["operator_comment"]))
    return rows


def build_docs(categories, seed_rows, corrections):
    docs = []
    for c in categories:
        text = " ".join([c.get("name", ""), c.get("description", ""), " ".join(c.get("keywords", []))])
        docs.append((c["id"], text, text, 1.0, "reference"))
    for cat, m, o in seed_rows:
        docs.append((cat, m, o, 1.0, "seed"))
    for cat, m, o in corrections:
        docs.append((cat, m, o, 3.0, "master"))
    return docs


def evaluate_loo(categories, seed_rows):
    """Leave-one-out на размеченном корпусе. Для синтетического корпуса — проверка
    работоспособности, а не оценка реальной точности на заводе."""
    if len(seed_rows) < 10:
        return None
    correct = 0
    t_total = 0.0
    for i in range(len(seed_rows)):
        rest = seed_rows[:i] + seed_rows[i + 1:]
        m = NaiveBayesEngine(categories).fit(build_docs(categories, rest, []))
        cat, mt, ot = seed_rows[i]
        t0 = time.perf_counter()
        r = m.classify(mt, ot)
        t_total += time.perf_counter() - t0
        correct += int(r["category"] == cat)
    return {"n": len(seed_rows), "accuracy": correct / len(seed_rows), "avg_inference_ms": t_total / len(seed_rows) * 1000}
