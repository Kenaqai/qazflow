"""Разбор временных меток из разных форматов.

Никогда не «чинит» дату молча: при неудаче возвращает None, а вызывающий код
формирует предупреждение с указанием источника.
"""
from __future__ import annotations

import re
from datetime import datetime, date, time, timedelta

_FORMATS = [
    "%Y-%m-%dT%H:%M:%S.%f",
    "%Y-%m-%dT%H:%M:%S",
    "%Y-%m-%dT%H:%M",
    "%Y-%m-%d %H:%M:%S.%f",
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%d %H:%M",
    "%d.%m.%Y %H:%M:%S",
    "%d.%m.%Y %H:%M",
    "%d/%m/%Y %H:%M:%S",
    "%d/%m/%Y %H:%M",
]
_TIME_ONLY = re.compile(r"^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$")


def parse_date(value) -> date | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    s = str(value).strip()
    for fmt in ("%Y-%m-%d", "%d.%m.%Y", "%d/%m/%Y"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            pass
    dt = parse_dt(s)
    return dt.date() if dt else None


def parse_dt(value, base_date: date | None = None, not_before: datetime | None = None) -> datetime | None:
    """Разбирает дату-время. Формат «ЧЧ:ММ» допускается, если известна дата смены.

    not_before — для ночных смен: если время без даты оказалось раньше начала
    смены более чем на 1 час, считаем, что это следующие сутки.
    """
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.replace(tzinfo=None)
    s = str(value).strip()
    if not s or s.lower() in ("nan", "none", "null", "-"):
        return None
    # ISO с часовым поясом: 2026-01-01T09:40:00+05:00 -> локальное время смены
    s_iso = re.sub(r"(Z|[+-]\d{2}:?\d{2})$", "", s)
    for fmt in _FORMATS:
        try:
            return datetime.strptime(s_iso, fmt)
        except ValueError:
            continue
    m = _TIME_ONLY.match(s)
    if m and base_date is not None:
        h, mi, sec = int(m.group(1)), int(m.group(2)), int(m.group(3) or 0)
        if h > 23 or mi > 59 or sec > 59:
            return None
        dt = datetime.combine(base_date, time(h, mi, sec))
        if not_before is not None and dt < not_before - timedelta(hours=1):
            dt += timedelta(days=1)
        return dt
    return None


def iso(dt: datetime | None) -> str | None:
    return dt.strftime("%Y-%m-%dT%H:%M:%S") if dt else None


def hhmm(dt: datetime | None) -> str:
    return dt.strftime("%H:%M") if dt else "—"
