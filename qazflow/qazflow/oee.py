"""Математический модуль OEE.

Все вычисления выполняются здесь, кодом. AI-модуль OEE не считает.
Промежуточные значения не округляются; округление — только при отображении.

Формулы (по презентации организаторов):
  Availability = Фактическое время работы / Плановое производственное время
  Performance  = Идеальное время цикла × Общее количество / Фактическое время работы
  Quality      = Годные / Общее количество
  OEE          = A × P × Q
"""
from __future__ import annotations

from datetime import datetime, timedelta

EPS = 1e-9


def _w(level, code, message, origin=None):
    return {"level": level, "code": code, "message": message, "origin": origin}


def _num(value, name, warnings, origin, allow_none=True):
    """Число >= 0 или None. Отрицательные и нечисловые значения не исправляются."""
    if value is None or value == "":
        if not allow_none:
            warnings.append(_w("error", "missing_field", f"Отсутствует поле «{name}»", origin))
        return None
    try:
        v = float(str(value).replace(",", ".").replace(" ", "").replace(" ", ""))
    except (TypeError, ValueError):
        warnings.append(_w("error", "not_a_number", f"Поле «{name}» не является числом: {value!r}", origin))
        return None
    if v != v:  # NaN
        warnings.append(_w("error", "not_a_number", f"Поле «{name}» = NaN", origin))
        return None
    if v < 0:
        warnings.append(_w("error", "negative_value", f"Отрицательное значение «{name}» = {v}; поле исключено из расчёта", origin))
        return None
    return v


def effective_stops(stops, window_start, window_end, warnings):
    """Обрезает остановки по границам смены и устраняет пересечения.

    Возвращает список остановок с полем effective_min — вклад остановки в общий
    простой без двойного учёта пересечений (пересекающийся участок относится к
    остановке, начавшейся раньше). Сумма effective_min = длина объединения
    интервалов. Исходные start/end не изменяются.
    """
    prepared = []
    for s in stops:
        sid = s.get("id")
        origin = s.get("source_ref") or sid
        if s.get("excluded"):
            continue
        start, end = s.get("start"), s.get("end")
        if start is None:
            warnings.append(_w("error", "bad_date", f"Остановка {sid}: некорректное или отсутствующее время начала — не учтена", origin))
            continue
        if end is None and s.get("duration_min") is not None:
            end = start + timedelta(minutes=float(s["duration_min"]))
        if end is None:
            warnings.append(_w("error", "bad_date", f"Остановка {sid}: нет времени окончания и длительности — не учтена", origin))
            continue
        if end < start:
            warnings.append(_w("error", "negative_duration", f"Остановка {sid}: окончание раньше начала — не учтена", origin))
            continue
        cs, ce = max(start, window_start), min(end, window_end)
        if ce <= cs:
            if end > start:
                warnings.append(_w("warning", "outside_shift", f"Остановка {sid} полностью вне границ смены — не учтена в простое", origin))
            continue
        if cs != start or ce != end:
            warnings.append(_w("warning", "clipped_to_shift",
                               f"Остановка {sid} выходит за границы смены: учтено {(ce - cs).total_seconds() / 60:g} из {(end - start).total_seconds() / 60:g} мин",
                               origin))
        prepared.append({**s, "clip_start": cs, "clip_end": ce})

    prepared.sort(key=lambda x: (x["clip_start"], x["clip_end"]))
    covered_until = None
    out = []
    for s in prepared:
        eff_start = s["clip_start"] if covered_until is None else max(s["clip_start"], covered_until)
        eff = max(0.0, (s["clip_end"] - eff_start).total_seconds() / 60.0)
        raw = (s["clip_end"] - s["clip_start"]).total_seconds() / 60.0
        if eff + EPS < raw:
            warnings.append(_w("warning", "overlap",
                               f"Остановка {s.get('id')} пересекается с предыдущей: {raw - eff:g} мин уже учтены, двойного учёта нет",
                               s.get("source_ref") or s.get("id")))
        covered_until = s["clip_end"] if covered_until is None else max(covered_until, s["clip_end"])
        out.append({**s, "clipped_min": raw, "effective_min": eff})
    return out


def compute(shift: dict, stops: list | None = None) -> dict:
    """Рассчитывает OEE смены.

    shift: planned_start, planned_end (datetime), planned_time_min, ideal_cycle_s,
           ideal_time_s, total_count, good_count, scrap_count, plan_qty,
           run_time_min, downtime_min (необязательные «готовые» итоги).
    stops: [{id, start, end | duration_min, category, excluded}]
    """
    warnings: list = []
    origin = shift.get("source_ref") or shift.get("id")
    stops = stops or []

    ws, we = shift.get("planned_start"), shift.get("planned_end")
    window_min = (we - ws).total_seconds() / 60.0 if ws and we else None
    if ws and we and we <= ws:
        warnings.append(_w("error", "bad_shift_window", "Окончание смены не позже начала", origin))
        window_min = None

    planned = _num(shift.get("planned_time_min"), "плановое время, мин", warnings, origin)
    if planned is None and window_min is not None:
        planned = window_min
        warnings.append(_w("info", "planned_from_window", f"Плановое время взято из границ смены: {planned:g} мин", origin))
    elif planned is not None and window_min is not None and abs(planned - window_min) > 0.5:
        warnings.append(_w("info", "planned_vs_window",
                           f"Плановое время ({planned:g} мин) отличается от длительности окна смены ({window_min:g} мин) — вероятно, плановые перерывы",
                           origin))

    # --- Простой ---
    eff_stops = []
    if stops and ws and we:
        eff_stops = effective_stops(stops, ws, we, warnings)
    downtime_events = sum(s["effective_min"] for s in eff_stops)
    downtime_given = _num(shift.get("downtime_min"), "простой, мин", warnings, origin)
    run_given = _num(shift.get("run_time_min"), "время работы, мин", warnings, origin)

    downtime_source = None
    if eff_stops:
        downtime = downtime_events
        downtime_source = "events"
        if downtime_given is not None and abs(downtime_given - downtime) > 0.5:
            warnings.append(_w("warning", "downtime_mismatch",
                               f"Простой по событиям ({downtime:g} мин) не совпадает с итогом в файле ({downtime_given:g} мин). В расчёте — события.",
                               origin))
    elif downtime_given is not None:
        downtime, downtime_source = downtime_given, "shift_total"
    elif run_given is not None and planned is not None:
        downtime, downtime_source = planned - run_given, "planned_minus_run"
    else:
        downtime, downtime_source = 0.0, "none"
        if planned is not None:
            warnings.append(_w("warning", "no_downtime_data", "Нет данных об остановках — простой принят равным 0", origin))

    run = None
    if planned is not None:
        run = planned - downtime
        if run < 0:
            warnings.append(_w("error", "run_negative", "Простой больше планового времени — доступность не рассчитана", origin))
            run = None
    if run is not None and run_given is not None and downtime_source == "events" and abs(run_given - run) > 0.5:
        warnings.append(_w("warning", "run_mismatch",
                           f"Время работы по событиям ({run:g} мин) ≠ значению в файле ({run_given:g} мин)", origin))

    # --- Количество ---
    total = _num(shift.get("total_count"), "общее количество, шт", warnings, origin)
    good = _num(shift.get("good_count"), "годные, шт", warnings, origin)
    scrap = _num(shift.get("scrap_count"), "брак, шт", warnings, origin)
    if good is None and total is not None and scrap is not None:
        good = total - scrap
        warnings.append(_w("info", "good_derived", "Годные рассчитаны как общее − брак", origin))
    if scrap is None and total is not None and good is not None:
        scrap = total - good
    if total is not None and good is not None and scrap is not None and abs(good + scrap - total) > EPS:
        warnings.append(_w("warning", "count_mismatch", f"Годные ({good:g}) + брак ({scrap:g}) ≠ общее ({total:g})", origin))
    if total is not None and good is not None and good > total:
        warnings.append(_w("error", "good_gt_total", "Годных больше, чем общее количество", origin))

    cycle = _num(shift.get("ideal_cycle_s"), "идеальное время цикла, с", warnings, origin)
    ideal_time_s = None
    if cycle is not None and total is not None:
        ideal_time_s = cycle * total
        given_it = _num(shift.get("ideal_time_s"), "идеальное время, с", warnings, origin)
        if given_it is not None and abs(given_it - ideal_time_s) > 0.5:
            warnings.append(_w("warning", "ideal_time_mismatch",
                               f"Идеальное время в файле ({given_it:g} с) ≠ цикл × количество ({ideal_time_s:g} с)", origin))
    else:
        ideal_time_s = _num(shift.get("ideal_time_s"), "идеальное время, с", warnings, origin)
        if ideal_time_s is not None and total:
            cycle = ideal_time_s / total
    if ideal_time_s is None:
        warnings.append(_w("error", "missing_field", "Нет идеального времени цикла — производительность не рассчитана", origin))

    # --- Составляющие ---
    A = P = Q = None
    if planned is not None and run is not None:
        if planned <= EPS:
            warnings.append(_w("error", "zero_denominator", "Плановое время = 0 — доступность не определена", origin))
        else:
            A = run / planned
    if ideal_time_s is not None and run is not None:
        if run <= EPS:
            warnings.append(_w("error", "zero_denominator", "Время работы = 0 — производительность не определена", origin))
        else:
            P = ideal_time_s / (run * 60.0)  # минуты -> секунды
            if P > 1.0 + 1e-6:
                warnings.append(_w("warning", "performance_gt_100",
                                   f"Производительность {P * 100:.1f}% > 100% — проверьте идеальное время цикла или количество. Значение не обрезано.",
                                   origin))
    if total is not None and good is not None:
        if total <= EPS:
            warnings.append(_w("error", "zero_denominator", "Общее количество = 0 — качество не определено", origin))
        else:
            Q = good / total

    oee = A * P * Q if None not in (A, P, Q) else None

    net_min = ideal_time_s / 60.0 if ideal_time_s is not None else None
    fully_min = (cycle * good / 60.0) if (cycle is not None and good is not None) else None
    waterfall = {
        "planned_min": planned,
        "run_min": run,
        "net_min": net_min,
        "fully_productive_min": fully_min,
        "loss_availability_min": (planned - run) if None not in (planned, run) else None,
        "loss_performance_min": (run - net_min) if None not in (run, net_min) else None,
        "loss_quality_min": (net_min - fully_min) if None not in (net_min, fully_min) else None,
    }

    plan_qty = _num(shift.get("plan_qty"), "план выпуска, шт", warnings, origin)
    capacity = (planned * 60.0 / cycle) if (planned and cycle) else None
    plan_source = "file" if plan_qty is not None else ("capacity" if capacity is not None else None)
    plan_effective = plan_qty if plan_qty is not None else capacity
    shortfall = (plan_effective - total) if None not in (plan_effective, total) else None

    return {
        "inputs": {
            "planned_time_min": planned,
            "run_time_min": run,
            "downtime_min": downtime,
            "downtime_source": downtime_source,
            "ideal_cycle_s": cycle,
            "ideal_time_s": ideal_time_s,
            "total_count": total,
            "good_count": good,
            "scrap_count": scrap,
        },
        "availability": A,
        "performance": P,
        "quality": Q,
        "oee": oee,
        "waterfall": waterfall,
        "plan": {
            "plan_qty": plan_qty,
            "capacity_qty": capacity,
            "plan_effective": plan_effective,
            "plan_source": plan_source,
            "shortfall_qty": shortfall,
        },
        "stops": eff_stops,
        "warnings": warnings,
    }


def breakdown_by_category(eff_stops, key="final_category"):
    """Простой по категориям. Длительности берутся из расчёта, категория — из решения."""
    out = {}
    for s in eff_stops:
        cat = s.get(key) or "UNCLASSIFIED"
        b = out.setdefault(cat, {"minutes": 0.0, "count": 0})
        b["minutes"] += s["effective_min"]
        b["count"] += 1
    return out


def pct(x, digits=2):
    return None if x is None else round(x * 100.0, digits)
