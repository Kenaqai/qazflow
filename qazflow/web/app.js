/* QazFlow AI — веб-интерфейс. Без сборки и внешних библиотек: работает офлайн.
   Все показатели приходят из API (единый источник данных); фронтенд не пересчитывает OEE. */
'use strict';

// ---------- utils ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const N = (x, d = 0) => (x === null || x === undefined || Number.isNaN(x)) ? '—' : Number(x).toLocaleString('ru-RU', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const P = (x, d = 2) => (x === null || x === undefined) ? '—' : N(x * 100, d) + '%';
const hm = (iso) => iso ? iso.slice(11, 16) : '—';
const dmy = (iso) => iso ? iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' + iso.slice(0, 4) : '—';
const CAT_COLORS = ['#38BDF8', '#F59E0B', '#E11D48', '#2DD4BF', '#FB7185', '#A3E635', '#FB923C', '#94A3B8', '#60A5FA', '#FACC15'];
const REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
// Признаки ТПА в записях (только для отображения терминов; классификацию выполняет модель)
const TPA_TERMS = [
  [/пресс-форм|смен\w* форм|запасн\w* форм/i, 'смена пресс-формы'], [/толкател/i, 'поломка толкателя'], [/литник/i, 'застревание литника'],
  [/застрев|залип/i, 'застревание отливки в форме'], [/облой/i, 'облой'], [/недолив/i, 'недолив'], [/прогрев|цилиндр|нагрев/i, 'прогрев цилиндра'],
  [/наладк/i, 'режим наладки'], [/двер/i, 'открыта защитная дверь'], [/гранулят|бункер|материал/i, 'нет материала / гранулята'],
  [/масс\w* отливк/i, 'отклонение массы отливки'], [/давлени\w* впрыск/i, 'давление впрыска'], [/охлажд/i, 'охлаждение формы'], [/гидравл/i, 'гидравлика'],
];
const tpaTags = (...texts) => { const s = texts.filter(Boolean).join(' '), out = []; TPA_TERMS.forEach(([re, l]) => { if (re.test(s) && !out.includes(l)) out.push(l); }); return out; };

async function api(path, opts = {}) {
  const o = { headers: { 'Content-Type': 'application/json' }, ...opts };
  if (o.body && typeof o.body !== 'string') o.body = JSON.stringify(o.body);
  const r = await fetch('/api/' + path, o);
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error((data && data.error) || r.statusText);
  return data;
}
function toast(msg, err = false, ms = 4200) {
  const t = $('#toast'); t.innerHTML = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
function store(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem('qf.' + k)); localStorage.setItem('qf.' + k, JSON.stringify(v)); } catch { return null; } }

// ---------- i18n ----------
const I18N = {
  ru: {}, // русский — основной язык интерфейса (строки в разметке)
  kk: { overview: 'Өндіріс шолуы', shift: 'Ауысым', master: 'Ауысым экраны', equipment: 'Жабдық', downtime: 'Тоқтап қалулар', ai: 'AI-талдау',
    history: 'Ауысымдар тарихы', company: 'Кәсіпорын және қосылым', how: 'Бұл қалай жұмыс істейді', advice: 'Кеңестер және жою', shifts: 'Ауысымдар: нормалар мен мәселелер', reports: 'Есептер', import: 'Деректерді импорттау', erp: '1С интеграциясы', emulator: 'ТПА эмуляторы', settings: 'Баптаулар',
    enterprise: 'Кәсіпорын', dataMode: 'Деректер режимі', updated: 'Жаңартылды', slogan: 'Станок сигналынан — басқару шешіміне дейін',
    availability: 'Қолжетімділік', performance: 'Өнімділік', quality: 'Сапа', plan: 'Шығару жоспары', output: 'Нақты шығару', good: 'Жарамды', scrap: 'Ақау',
    shortfall: 'Жетіспеушілік', plannedTime: 'Жоспарлы уақыт', runTime: 'Жұмыс уақыты', downtimeT: 'Тоқтап қалу уақыты' },
  en: { overview: 'Production overview', shift: 'Shift', master: 'Shift screen', equipment: 'Equipment', downtime: 'Downtime', ai: 'AI analytics',
    history: 'Shift history', company: 'Company & connection', how: 'How it works', advice: 'Advice & fixes', shifts: 'Shifts: norms & issues', reports: 'Reports', import: 'Data import', erp: '1C integration', emulator: 'IMM emulator', settings: 'Settings',
    enterprise: 'Enterprise', dataMode: 'Data mode', updated: 'Updated', slogan: 'From machine signal to management decision',
    availability: 'Availability', performance: 'Performance', quality: 'Quality', plan: 'Production plan', output: 'Actual output', good: 'Good parts', scrap: 'Scrap',
    shortfall: 'Shortfall', plannedTime: 'Planned time', runTime: 'Run time', downtimeT: 'Downtime' },
};
const RU = { overview: 'Обзор производства', shift: 'Смена', master: 'Экран смены', equipment: 'Оборудование', downtime: 'Простои', ai: 'AI-аналитик',
  history: 'История смен', company: 'Предприятие и подключение', how: 'Как это работает', advice: 'Советы и устранение', shifts: 'Смены: нормы и проблемы', reports: 'Отчёты', import: 'Импорт данных', erp: 'Интеграция с 1С', emulator: 'Эмулятор ТПА', settings: 'Настройки',
  enterprise: 'Предприятие', dataMode: 'Режим данных', updated: 'Обновлено', slogan: 'От сигнала станка — к управленческому решению',
  availability: 'Доступность', performance: 'Производительность', quality: 'Качество', plan: 'План выпуска', output: 'Фактический выпуск', good: 'Годные',
  scrap: 'Брак', shortfall: 'Недовыпуск', plannedTime: 'Плановое время', runTime: 'Время работы', downtimeT: 'Время простоя' };
const t = (k) => (I18N[S.lang] && I18N[S.lang][k]) || RU[k] || k;

// ---------- state ----------
const S = {
  lang: store('lang') || 'ru', theme: store('theme') || 'dark', sid: store('sid') || 'S01',
  shifts: [], detail: null, meta: null, reasons: null, selEvent: null, lastDiff: null, emu: null,
};

const ROUTES = [
  ['overview', '◉'], ['how', '?'], ['company', '⌂'], ['shifts', '▥'], ['advice', '✓'], ['master', '▤'], ['ai', '✦'], ['downtime', '⏸'], ['equipment', '⚙'],
  ['history', '↺'], ['reports', '▦'], ['import', '⇪'], ['erp', '⇄'], ['sep'], ['emulator', '▶'], ['settings', '⚒'],
];
// Группы навигации: сценарий защиты — первым, остальные разделы не удалены, а сгруппированы.
const NAV_GROUPS = [
  { id: 'demo', title: 'Сценарий защиты', items: ['import', 'overview', 'master', 'ai', 'emulator', 'erp'], steps: true },
  { id: 'analytics', title: 'Аналитика', items: ['downtime', 'shifts', 'advice', 'history', 'equipment', 'reports'] },
  { id: 'system', title: 'Система', items: ['how', 'company', 'settings'] },
];
const ICON_PATHS = {
  overview: '<path d="M3 13a9 9 0 0 1 18 0"/><path d="M12 13l4-4"/><path d="M3 17h18"/>',
  master: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 13h5M8 16h8"/>',
  ai: '<path d="M12 3l1.8 4.6L18.5 9l-4.7 1.6L12 15l-1.8-4.4L5.5 9l4.7-1.4z"/><path d="M18 15l.8 2 2.2.8-2.2.8L18 21l-.8-2.4-2.2-.8 2.2-.8z"/>',
  emulator: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/><circle cx="8" cy="12" r="2"/>',
  erp: '<path d="M4 7h13l-3-3M20 17H7l3 3"/>',
  import: '<path d="M12 15V3M7 8l5-5 5 5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  downtime: '<circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/>',
  shifts: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>',
  advice: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  equipment: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 0 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3 14.3H3a2 2 0 0 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9.7 3V3a2 2 0 0 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 0 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1.3z"/>',
  reports: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 17v-3M12 17v-6M16 17v-2"/>',
  how: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01"/>',
  company: '<path d="M3 21h18M5 21V8l6-4v17M19 21V11l-8-3"/><path d="M8 10v.01M8 13v.01M8 16v.01M15 13v.01M15 16v.01"/>',
  settings: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[k] || ''}</svg>`;

// ---------- charts (SVG) ----------
function gauge(v, size = 200, animate = true) {
  const r = 80, cx = 100, cy = 100, a0 = Math.PI, val = v == null ? 0 : Math.max(0.0001, Math.min(1, v));
  const arc = (f) => { const a = a0 + Math.PI * f; return `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`; };
  const col = v == null ? 'var(--faint)' : v >= 0.85 ? 'var(--ok)' : v >= 0.6 ? 'var(--emerald)' : v >= 0.4 ? 'var(--warn)' : 'var(--bad)';
  const ticks = [0, .25, .5, .75, 1].map((f) => { const a = a0 + Math.PI * f; return `<line x1="${cx + (r - 13) * Math.cos(a)}" y1="${cy + (r - 13) * Math.sin(a)}" x2="${cx + (r - 9) * Math.cos(a)}" y2="${cy + (r - 9) * Math.sin(a)}" stroke="var(--line-2)" stroke-width="1.5"/>`; }).join('');
  const gid = 'gg' + Math.random().toString(36).slice(2, 7);
  return `<svg viewBox="0 0 200 122" width="${size}" style="max-width:100%;overflow:visible" role="img" aria-label="OEE ${P(v)}">
    <defs><linearGradient id="${gid}" x1="0" x2="1"><stop offset="0" stop-color="#059669"/><stop offset="1" stop-color="${v != null && v < 0.6 ? 'var(--warn)' : '#34D399'}"/></linearGradient>
    <filter id="${gid}f" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4"/></filter></defs>
    <path d="M ${arc(0)} A ${r} ${r} 0 0 1 ${arc(1)}" stroke="var(--panel-3)" stroke-width="14" fill="none" stroke-linecap="round"/>
    ${ticks}
    ${v != null ? `<path d="M ${arc(0)} A ${r} ${r} 0 0 1 ${arc(val)}" pathLength="100" class="${animate ? 'g-arc' : ''}" stroke="${col}" stroke-width="14" fill="none" stroke-linecap="round" opacity=".35" filter="url(#${gid}f)"/>
    <path d="M ${arc(0)} A ${r} ${r} 0 0 1 ${arc(val)}" pathLength="100" class="${animate ? 'g-arc' : ''}" stroke="url(#${gid})" stroke-width="14" fill="none" stroke-linecap="round"/>` : ''}
    <line x1="${cx + (r - 18) * Math.cos(a0 + Math.PI * .85)}" y1="${cy + (r - 18) * Math.sin(a0 + Math.PI * .85)}" x2="${cx + (r + 10) * Math.cos(a0 + Math.PI * .85)}" y2="${cy + (r + 10) * Math.sin(a0 + Math.PI * .85)}" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="2 2"/>
    <text x="${cx + (r + 19) * Math.cos(a0 + Math.PI * .85)}" y="${cy + (r + 19) * Math.sin(a0 + Math.PI * .85) + 3}" font-size="9" text-anchor="middle">85%</text>
    <text x="100" y="90" text-anchor="middle" font-size="40" font-weight="780" letter-spacing="-1.5" style="fill:var(--text)" ${animate && v != null ? `data-count="${v * 100}" data-dec="0" data-suf="%"` : ''}>${v == null ? '—' : N(v * 100, 0) + '%'}</text>
    <text x="100" y="112" text-anchor="middle" font-size="10.5" letter-spacing="1.5">OEE · ${v == null ? '' : N(v * 100, 2) + '%'}</text></svg>`;
}

function waterfall(wf) {
  if (!wf || wf.planned_min == null) return '<div class="empty">Недостаточно данных</div>';
  const cols = [
    { l: 'Плановое|время', v: wf.planned_min, base: 0, c: '#334155', total: true },
    { l: 'Остановки|(A)', v: wf.loss_availability_min, base: wf.run_min, c: 'var(--raduga)' },
    { l: 'Станок|работал', v: wf.run_min, base: 0, c: '#0284C7', total: true },
    { l: 'Медленные|циклы (P)', v: wf.loss_performance_min, base: wf.net_min, c: 'var(--amber)' },
    { l: 'Чистое|время', v: wf.net_min, base: 0, c: '#38BDF8', total: true },
    { l: 'Брак|(Q)', v: wf.loss_quality_min, base: wf.fully_productive_min, c: 'var(--q)' },
    { l: 'Полезное|время', v: wf.fully_productive_min, base: 0, c: 'var(--emerald)', total: true },
  ].filter((c) => c.v != null);
  const W = 640, H = 250, pad = 16, step = (W - pad * 2) / cols.length, bw = step * 0.6;
  const max = wf.planned_min || 1, y = (v) => H - 46 - (v / max) * (H - 80);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Водопад потерь времени">`;
  [0, .5, 1].forEach((g) => { const yy = y(max * g); s += `<line x1="${pad}" x2="${W - pad}" y1="${yy}" y2="${yy}" stroke="var(--line)" stroke-dasharray="${g ? '2 4' : '0'}"/>`; });
  cols.forEach((c, i) => {
    const x = pad + i * step + (step - bw) / 2, top = y(c.base + c.v), bot = y(c.base);
    s += `<rect class="wf-bar" style="--i:${i}" x="${x}" y="${top}" width="${bw}" height="${Math.max(2, bot - top)}" rx="5" fill="${c.c}"><title>${c.l.replace('|', ' ')}: ${N(c.v, 1)} мин</title></rect>`;
    s += `<text class="wf-lbl" style="--i:${i};fill:${c.total ? 'var(--text)' : c.c}" x="${x + bw / 2}" y="${top - 8}" text-anchor="middle" font-size="${c.total ? 15 : 13}" font-weight="750">${c.total ? '' : '−'}${N(c.v, 1)}</text>`;
    const [l1, l2] = c.l.split('|');
    s += `<text x="${x + bw / 2}" y="${H - 26}" text-anchor="middle" font-size="11" font-weight="${c.total ? 650 : 500}" style="fill:${c.total ? 'var(--muted)' : 'var(--faint)'}">${l1}</text><text x="${x + bw / 2}" y="${H - 12}" text-anchor="middle" font-size="11" style="fill:var(--faint)">${l2 || ''}</text>`;
    if (i < cols.length - 1) { const nx = pad + (i + 1) * step + (step - bw) / 2; const ly = c.total ? top : bot; s += `<line x1="${x + bw}" x2="${nx}" y1="${ly}" y2="${ly}" stroke="var(--faint)" stroke-dasharray="3 3" opacity=".6"/>`; }
  });
  return s + `<text x="${W - pad}" y="12" text-anchor="end" font-size="10.5">мин</text></svg>`;
}

function catColor(cid) {
  const cats = (S.reasons && S.reasons.categories) || [];
  const i = cats.findIndex((c) => c.id === cid);
  return i < 0 ? '#64748B' : CAT_COLORS[i % CAT_COLORS.length];
}

function donut(items) {
  const total = items.reduce((a, b) => a + b.minutes, 0);
  if (!total) return '<div class="empty">Остановок нет</div>';
  let a = -Math.PI / 2, s = '<svg viewBox="0 0 160 160" width="160" role="img" aria-label="Причины простоев">';
  items.forEach((it, i) => {
    const f = it.minutes / total, gap = items.length > 1 ? 0.025 : 0, a2 = a + f * Math.PI * 2, large = f > 0.5 ? 1 : 0, R = 72, r = 52;
    const p = (ang, rad) => `${80 + rad * Math.cos(ang)},${80 + rad * Math.sin(ang)}`;
    if (f >= 0.9999) s += `<circle class="donut-seg" cx="80" cy="80" r="62" stroke="${catColor(it.category)}" stroke-width="20" fill="none"><title>${esc(it.name)}: ${N(it.minutes, 1)} мин</title></circle>`;
    else s += `<path class="donut-seg" style="--i:${i}" d="M ${p(a + gap, R)} A ${R} ${R} 0 ${large} 1 ${p(a2 - gap, R)} L ${p(a2 - gap, r)} A ${r} ${r} 0 ${large} 0 ${p(a + gap, r)} Z" fill="${catColor(it.category)}"><title>${esc(it.name)}: ${N(it.minutes, 1)} мин</title></path>`;
    a = a2;
  });
  s += `<text x="80" y="84" text-anchor="middle" font-size="28" font-weight="780" letter-spacing="-1" style="fill:var(--text)">${N(total, 0)}</text><text x="80" y="101" text-anchor="middle" font-size="10">мин простоя</text></svg>`;
  const leg = items.map((it) => `<div class="legend-row"><i style="background:${catColor(it.category)}"></i><span>${esc(it.name)}</span><b class="num">${N(it.minutes, 1)} мин · ${it.count}</b></div>`).join('');
  return `<div class="donut-wrap">${s}<div class="chart-legend">${leg}</div></div>`;
}

function timeline(d, opts = {}) {
  const sh = d.shift; if (!sh.planned_start || !sh.planned_end) return '<div class="empty">Нет границ смены</div>';
  const t0 = Date.parse(sh.planned_start), t1 = Date.parse(sh.planned_end), span = t1 - t0, W = 1000, H = opts.h || 64;
  const x = (iso) => Math.max(0, Math.min(W, ((Date.parse(iso) - t0) / span) * W));
  let s = `<svg viewBox="0 0 ${W} ${H + 18}" width="100%" preserveAspectRatio="none" role="img" aria-label="Лента событий смены" style="height:${H + 18}px">`;
  s += `<rect x="0" y="8" width="${W}" height="${H - 16}" rx="6" fill="var(--ok)" opacity=".42"/>`;
  if (opts.progress != null) s += `<rect x="${x(opts.progress)}" y="8" width="${W - x(opts.progress)}" height="${H - 16}" fill="var(--panel-2)"/>`;
  d.events.filter((e) => e.counted && e.start && (opts.progress == null || e.start <= opts.progress)).forEach((e) => {
    const end = opts.progress != null && (!e.end || e.end > opts.progress) ? opts.progress : (e.end || e.start);
    const x1 = x(e.start), x2 = Math.max(x1 + 3, x(end));
    s += `<rect class="tl-seg" data-ev="${esc(e.id)}" x="${x1}" y="4" width="${x2 - x1}" height="${H - 8}" rx="3" fill="${opts.byCat ? catColor(e.final_category) : 'var(--bad)'}" stroke="${S.selEvent === e.id ? 'var(--text)' : 'none'}" stroke-width="2"><title>${hm(e.start)}–${hm(e.end)} · ${N(e.effective_min, 1)} мин · ${esc(e.final_category_name)}</title></rect>`;
  });
  if (opts.progress != null) s += `<line x1="${x(opts.progress)}" x2="${x(opts.progress)}" y1="0" y2="${H}" stroke="var(--accent)" stroke-width="2"/>`;
  const hours = []; { const d0 = new Date(t0); d0.setMinutes(0, 0, 0); for (let k = d0.getTime() + (d0.getTime() < t0 ? 3600000 : 0); k <= t1; k += 3600000) hours.push(k); }
  hours.forEach((k) => { const xx = ((k - t0) / span) * W, dt = new Date(k); if (xx < 18 || xx > W - 18) return; s += `<text x="${xx}" y="${H + 14}" font-size="11" text-anchor="middle">${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}</text>`; });
  return s + '</svg>';
}

function bars(rows, key, label) {
  if (!rows.length) return '<div class="empty">Нет данных</div>';
  const W = 620, H = 220, pad = 30, step = (W - pad * 2) / rows.length, bw = Math.min(54, step * 0.6);
  let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(label)}">`;
  [0, .25, .5, .75, 1].forEach((g) => { const y = H - 30 - g * (H - 60); s += `<line x1="${pad}" x2="${W - pad}" y1="${y}" y2="${y}" stroke="var(--line)"/><text x="${pad - 4}" y="${y + 4}" font-size="10" text-anchor="end">${g * 100}</text>`; });
  rows.forEach((r, i) => {
    const v = r[key] ?? 0, x = pad + i * step + (step - bw) / 2, h = v * (H - 60), y = H - 30 - h;
    const c = r.mode === 'organizers' ? 'var(--ok)' : r.mode === 'presentation' ? 'var(--accent)' : 'var(--warn)';
    s += `<rect x="${x}" y="${y}" width="${bw}" height="${h}" rx="4" fill="${c}"><title>${r.id}: ${P(v)}</title></rect>`;
    s += `<text x="${x + bw / 2}" y="${y - 5}" font-size="11" text-anchor="middle" font-weight="700" style="fill:var(--text)">${P(v, 1)}</text>`;
    s += `<text x="${x + bw / 2}" y="${H - 12}" font-size="11" text-anchor="middle">${esc(r.id)}</text>`;
  });
  return s + '</svg>';
}

// ---------- shell ----------
function renderNav() {
  const cur = location.hash.slice(2) || 'overview';
  const closed = store('navClosed') || {};
  $('#nav').innerHTML = NAV_GROUPS.map((g) => {
    const open = g.steps || !closed[g.id] || g.items.includes(cur);
    const links = g.items.map((k, i) => `<a href="#/${k}" class="${cur === k ? 'active' : ''}"><span class="ic">${icon(k)}</span>${esc(t(k))}${g.steps ? `<span class="step">${i + 1}</span>` : ''}</a>`).join('');
    return g.steps ? `<div class="nav-group">${esc(g.title)}</div>${links}`
      : `<button class="nav-group toggle ${open ? '' : 'collapsed'}" data-navg="${g.id}" aria-expanded="${open}">${esc(g.title)}<span class="chev">▾</span></button><div class="nav-sub ${open ? '' : 'collapsed'}"><div>${links}</div></div>`;
  }).join('');
  $$('[data-navg]').forEach((b) => (b.onclick = () => { const c = store('navClosed') || {}; c[b.dataset.navg] = !b.classList.contains('collapsed'); store('navClosed', c);
    b.classList.toggle('collapsed'); b.nextElementSibling.classList.toggle('collapsed'); b.setAttribute('aria-expanded', !c[b.dataset.navg]); }));
  $$('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
  $('#slogan').textContent = t('slogan');
}

function renderTop() {
  const eqs = [...new Set(S.shifts.map((s) => s.equipment_id))];
  const cur = S.shifts.find((s) => s.id === S.sid) || S.shifts[0];
  const eq = cur ? cur.equipment_id : eqs[0];
  $('#eqSelect').innerHTML = eqs.map((e) => `<option ${e === eq ? 'selected' : ''}>${esc(e)}</option>`).join('');
  $('#shiftSelect').innerHTML = S.shifts.filter((s) => s.equipment_id === eq).map((s) => `<option value="${esc(s.id)}" ${s.id === S.sid ? 'selected' : ''}>${esc(s.id)} · ${dmy(s.date)}</option>`).join('');
  const mb = $('#modeBadge');
  if (S.detail) { mb.textContent = S.detail.mode_label; mb.className = 'badge ' + S.detail.shift.mode; }
  $('#lastUpdate').textContent = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const warns = S.detail ? S.detail.metrics.warnings.filter((w) => w.level !== 'info') : [];
  const nr = S.detail ? S.detail.completeness.needs_review : 0;
  $('#bellDot').hidden = !(warns.length || nr);
  $('#notifPanel').innerHTML = `<h3 style="margin-bottom:8px">Уведомления · ${esc(S.sid)}</h3>` +
    (nr ? `<div class="notice ai">AI: ${nr} остановк(а/и) ждут проверки мастером. <a href="#/master">Открыть экран смены</a></div>` : '') +
    (warns.length ? `<div class="wlist">${warns.map(wRow).join('')}</div>` : (nr ? '' : '<div class="muted">Новых уведомлений нет</div>'));
}

function wRow(w) {
  const cls = w.level === 'error' ? 'bad' : w.level === 'warning' ? 'warn' : 'neutral';
  const lbl = w.level === 'error' ? 'ошибка' : w.level === 'warning' ? 'внимание' : 'инфо';
  return `<div class="w"><span class="badge ${cls}">${lbl}</span><span>${esc(w.message)}</span>${w.origin ? `<span class="o">источник: ${esc(w.origin)}</span>` : ''}</div>`;
}

async function loadShifts() { S.shifts = await api('shifts'); if (!S.shifts.find((s) => s.id === S.sid) && S.shifts.length) S.sid = S.shifts[0].id; }
async function loadDetail() { S.detail = await api('shifts/' + encodeURIComponent(S.sid)); }

async function refresh(full = true) {
  if (full) { S.reasons = await api('reasons'); await loadShifts(); }
  await loadDetail();
  renderTop();
  await render();
}

// ---------- views ----------
const V = {};

function head(title, sub, actions = '') {
  return `<div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<p>${sub}</p>` : ''}</div><div class="btn-row no-print">${actions}</div></div>`;
}
function modeNotice(d) {
  const m = d.shift.mode;
  if (m === 'presentation') return `<details class="srcnote"><summary><i></i>Источник: пример из презентации организаторов · что это значит?</summary><div class="body">Итоги смены (450 мин, 1440/1368/72 шт) — из презентации организаторов. Разбивка простоев на события и тексты записей — реконструкция для демонстрации, а не исходные данные завода. После загрузки файлов S01 расчёт переключится на них.</div></details>`;
  if (m === 'demo') return `<details class="srcnote demo"><summary><i></i>Источник: демонстрационные данные команды</summary><div class="body">Сгенерированы командой для показа функций. Это не данные Raduga KDR.</div></details>`;
  return '';
}
function kpi(label, val, unit, sub = '', cls = '') { return `<div class="kpi ${cls}"><div class="lbl">${esc(label)}</div><div class="val num">${val}<span class="unit">${unit}</span></div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>`; }

function kpiGrid(m) {
  const i = m.inputs, pl = m.plan;
  const planSub = pl.plan_source === 'file' ? 'из источника' : pl.plan_source === 'capacity' ? 'не задан в источнике — показана расчётная мощность' : '';
  return `<div class="kpis k8">
    ${kpi(t('plan'), N(pl.plan_effective), 'шт', planSub)}
    ${kpi(t('output'), N(i.total_count), 'шт')}
    ${kpi(t('good'), N(i.good_count), 'шт', '', 'ok')}
    ${kpi(t('scrap'), N(i.scrap_count), 'шт', i.total_count ? P(i.scrap_count / i.total_count, 1) + ' от выпуска' : '', 'bad')}
    ${kpi(t('shortfall'), N(pl.shortfall_qty), 'шт', pl.plan_source === 'capacity' ? 'к расчётной мощности' : 'план − выпуск', pl.shortfall_qty > 0 ? 'warn' : '')}
    ${kpi(t('plannedTime'), N(i.planned_time_min, 1), 'мин')}
    ${kpi(t('runTime'), N(i.run_time_min, 1), 'мин', N(i.run_time_min * 60) + ' с')}
    ${kpi(t('downtimeT'), N(i.downtime_min, 1), 'мин', i.downtime_source === 'events' ? 'по событиям (без двойного учёта)' : '', 'bad')}
  </div>`;
}

function apqBlock(m) {
  const i = m.inputs, wf = m.waterfall || {};
  const ideal = (i.ideal_cycle_s || 0) * (i.total_count || 0), runS = (i.run_time_min || 0) * 60;
  const it = (k, cls, v, num, den, unit, formula, loss) => `<div class="item ${cls}"><div class="lbl"><span>${esc(t(k))}</span><span class="letter">${cls.toUpperCase()}</span></div>
    <div class="val num"><span data-count="${(v || 0) * 100}" data-dec="0" data-suf="%">${v == null ? '—' : N(v * 100, 0) + '%'}</span><span class="precise">${P(v)}</span></div>
    <div class="frac num">${num}<span class="of">из</span>${den}<span class="of">${unit}</span></div>
    <div class="bar"><i style="width:${Math.min(100, (v || 0) * 100)}%"></i></div>
    <div class="formula">${formula}</div><div class="loss">${loss}</div></div>`;
  return `<div class="apq">
    ${it('availability', 'a', m.availability, N(i.run_time_min, 1), N(i.planned_time_min, 1), 'мин', `${N(i.run_time_min, 1)} мин / ${N(i.planned_time_min, 1)} мин`, `− ${N(wf.loss_availability_min ?? i.downtime_min, 1)} мин на остановках`)}
    ${it('performance', 'p', m.performance, N(ideal), N(runS), 'с', `${N(i.ideal_cycle_s, 2)} с × ${N(i.total_count)} шт = ${N(ideal)} с / ${N(runS)} с`, `− ${N(wf.loss_performance_min, 1)} мин на медленных циклах`)}
    ${it('quality', 'q', m.quality, N(i.good_count), N(i.total_count), 'шт', `${N(i.good_count)} шт / ${N(i.total_count)} шт · брак ${N(i.scrap_count)} шт`, `− ${N(wf.loss_quality_min, 1)} мин на браке`)}
  </div>`;
}
function oeeHero(m) {
  const pc = (x) => (x == null ? '—' : N(x * 100, 0) + '%');
  return `<div class="card span-12 oee-hero"><div class="oee-main">${gauge(m.oee, 250)}
      <div class="equation num"><span class="a">${pc(m.availability)}</span><span class="op">×</span><span class="p">${pc(m.performance)}</span><span class="op">×</span><span class="q">${pc(m.quality)}</span><span class="op">=</span><span class="res">${pc(m.oee)}</span></div>
      <div class="oee-cap">OEE = Доступность × Производительность × Качество · промежуточные значения не округляются</div></div>
    ${apqBlock(m)}</div>`;
}
const stop0940 = (d) => d.events.find((x) => x.start && hm(x.start) === '09:40' && !x.duplicate_of);

function insightsBlock(d) {
  if (!d.insights.length) return '<div class="muted">Нет инсайтов</div>';
  return d.insights.map((x) => `<div class="insight"><span class="ic">✦</span><div><div>${esc(x.text)}</div><div class="basis">основание: ${esc(x.basis)}</div></div></div>`).join('');
}

function stopsTable(d, limit) {
  const rows = d.events.slice(0, limit || 999);
  if (!rows.length) return '<div class="empty">Остановок нет</div>';
  return `<div class="table-wrap"><table><thead><tr><th>Начало</th><th>Окончание</th><th class="r">Мин</th><th>Категория</th><th>Статус</th></tr></thead><tbody>
  ${rows.map((e) => `<tr class="click ${e.duplicate_of ? 'dup' : ''}" data-go-ev="${esc(e.id)}"><td class="num">${hm(e.start)}</td><td class="num">${hm(e.end)}</td><td class="r num">${N(e.effective_min, 1)}</td>
    <td><span style="color:${catColor(e.final_category)}">●</span> ${esc(e.final_category_name)}</td><td>${statusBadge(e)}</td></tr>`).join('')}</tbody></table></div>`;
}
function statusBadge(e) {
  if (e.duplicate_of) return '<span class="badge neutral">дубликат</span>';
  if (e.master_status === 'changed') return '<span class="badge ok">изменено мастером</span>';
  if (e.master_status === 'confirmed') return '<span class="badge ok">подтверждено</span>';
  if (e.ai && e.ai.needs_review) return '<span class="badge warn">нужна проверка</span>';
  return '<span class="badge aiB">AI</span>';
}

function completenessBlock(c) {
  const pc = (x) => `${N(x * 100, 0)}%`;
  return `${c.checks.map((k) => `<div class="check"><b style="color:${k.ok ? 'var(--ok)' : k.optional ? 'var(--warn)' : 'var(--bad)'}">${k.ok ? '✓' : k.optional ? '!' : '✕'}</b>${esc(k.name)}</div>`).join('')}
  <div class="check"><b>•</b>Остановки с записью станка: ${pc(c.with_machine_record)}</div>
  <div class="check"><b>•</b>Остановки с комментарием оператора: ${pc(c.with_operator_record)}</div>
  <div class="check"><b>•</b>Проверено мастером: ${pc(c.reviewed_by_master)}</div>
  <div class="check"><b>•</b>Дубликатов: ${c.duplicates} · предупреждений: ${c.warnings}</div>`;
}

V.overview = (d) => {
  const m = d.metrics, sh = d.shift;
  const s0940 = stop0940(d);
  return head(t('overview'), `${esc(sh.equipment_name || sh.equipment_id)} · смена ${esc(sh.id)} · ${dmy(sh.date)} ${hm(sh.planned_start)}–${hm(sh.planned_end)}${sh.product ? ' · ' + esc(sh.product) : ''}`,
    `<a class="btn" href="#/reports">${icon('reports')}Отчёт</a>${s0940 ? `<button class="btn primary" data-go-ev="${esc(s0940.id)}">${icon('master')}Остановка 09:40 →</button>` : `<a class="btn primary" href="#/master">${icon('master')}Экран мастера →</a>`}`) + modeNotice(d) +
  `<div class="grid g-12">
    ${oeeHero(m)}
    <div class="card span-12">${kpiGrid(m)}</div>
    <div class="card span-7"><div class="card-head"><h2>Куда уходят ${N(m.waterfall.planned_min)} минут смены</h2><span class="hint num">${N(m.waterfall.planned_min)} → ${N(m.waterfall.run_min)} → ${N(m.waterfall.net_min)} → ${N(m.waterfall.fully_productive_min)} мин</span></div>${waterfall(m.waterfall)}</div>
    <div class="card span-5"><div class="card-head"><h2>Причины простоев</h2><span class="hint">итоговые категории (AI + мастер)</span></div>${donut(d.breakdown)}</div>
    <div class="card span-12"><div class="card-head"><h2>Лента событий оборудования</h2><span class="hint">зелёный — работа, цвет — категория остановки; нажмите на остановку</span></div>${timeline(d, { byCat: true })}</div>
    <div class="card span-12"><div class="card-head"><h2>Советы системы по этой смене</h2><a class="hint" href="#/shifts">полный разбор →</a></div>${overviewAdvice(d)}</div>
    <div class="card span-5"><div class="card-head"><h2>AI-инсайты</h2><span class="badge aiB">расчёт + AI</span></div>${insightsBlock(d)}</div>
    <div class="card span-7"><div class="card-head"><h2>Последние остановки</h2><a class="hint" href="#/master">все →</a></div>${stopsTable(d, 6)}</div>
    <div class="card span-6"><div class="card-head"><h2>Полнота данных</h2><span class="hint">${esc(d.mode_label)}</span></div>${completenessBlock(d.completeness)}</div>
    <div class="card span-6"><div class="card-head"><h2>Проверки данных</h2><span class="hint">ничего не исправляется молча</span></div>
      <div class="wlist">${m.warnings.length ? m.warnings.map(wRow).join('') : '<div class="muted">Замечаний нет</div>'}</div></div>
  </div>`;
};

// ---- master screen ----
function highlight(text, terms) {
  let h = esc(text || '');
  (terms || []).forEach((tm) => { if (!tm.word) return; const w = esc(tm.word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); h = h.replace(new RegExp(`(${w})`, 'i'), '<mark>$1</mark>'); });
  return h;
}

function eventPanel(d) {
  const e = d.events.find((x) => x.id === S.selEvent);
  if (!e) return '<div class="card"><div class="empty">Выберите остановку слева или на ленте событий</div></div>';
  const ai = e.ai || {};
  const cats = S.reasons.categories;
  const diff = S.lastDiff && S.lastDiff.eid === e.id ? S.lastDiff : null;
  const tags = tpaTags(e.machine_text, e.operator_text);
  const mv = ai.machine_evidence && ai.machine_evidence.vote_name, ov = ai.operator_evidence && ai.operator_evidence.vote_name;
  const expl = ai.explanation || '';
  const lead = expl.split(/(?<=[.!?»])\s+(?=[А-ЯA-Z«])/).slice(-1)[0] || expl;
  return `<div class="card panel-sticky" id="evCard">
    <div class="card-head"><div><div class="eyebrow">Остановка · ${hm(e.start)}–${hm(e.end)}</div><h2 style="font-size:18px">${esc(e.id)} · <span class="num">${N(e.raw_duration_min, 1)} мин</span></h2></div>${statusBadge(e)}</div>
    ${diff ? diffBlock(diff) : ''}
    <div class="records2">
      <div class="record m"><div class="src"><span>Запись станка</span>${mv ? `<span class="vote">→ ${esc(mv)}</span>` : ''}</div><div class="txt">${e.machine_text ? highlight(e.machine_text, ai.machine_evidence && ai.machine_evidence.terms) : '<span class="muted">нет записи</span>'}</div></div>
      <div class="record o"><div class="src"><span>Комментарий оператора</span>${ov ? `<span class="vote" style="color:var(--amber)">→ ${esc(ov)}</span>` : ''}</div><div class="txt">${e.operator_text ? highlight(e.operator_text, ai.operator_evidence && ai.operator_evidence.terms) : '<span class="muted">нет записи</span>'}</div></div>
    </div>
    ${e.duplicate_of ? `<div class="notice">Дубликат события ${esc(e.duplicate_of)} — исключён из расчёта. Исходная запись сохранена.</div>` : `
    <div class="ai-box"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><span class="engine">${icon('ai').replace('<svg', '<svg width="14" height="14"')} ${esc(ai.engine_label || 'AI')}</span><span class="badge aiB num">${ai.latency_ms != null ? 'вывод ' + N(ai.latency_ms, 2) + ' мс' : 'AI'}</span></div>
      <div class="small muted" style="margin-top:8px">Категория AI</div>
      <div class="cat">${esc(e.ai_category_name)}</div>
      ${ai.alternative_name || ai.score != null ? `<div class="small muted" style="margin-top:2px">${ai.alternative_name ? `Альтернатива: ${esc(ai.alternative_name)}` : ''}${ai.score != null ? ` · <span title="${esc(ai.score_note)}">оценка модели ${N(ai.score, 2)} <span class="faint">(не калибр.)</span></span>` : ''}</div>` : ''}
      ${tags.length ? `<div class="tags">${tags.map((x) => `<span class="badge tpa">${esc(x)}</span>`).join('')}</div>` : ''}
      <div class="ai-why">${esc(lead)}</div>
      ${expl && lead !== expl ? `<details><summary>Полное объяснение по обеим записям</summary><div class="ai-why muted">${esc(expl)}</div></details>` : ''}
      ${ai.needs_review ? `<div class="review-flag"><b>!</b><span>Нужна проверка мастером: ${esc((ai.review_reasons || []).join('; '))}</span></div>` : '<div class="agree-flag">✓ Оба источника согласованы</div>'}
      <div class="btn-row no-print" style="margin-top:10px"><button class="btn ghost" id="reAi">Повторить AI-анализ</button></div></div>
    <div class="card-head" style="margin:4px 0 6px"><h2>Решение мастера</h2><span class="hint">итог: <b style="color:var(--text)">${esc(e.final_category_name)}</b></span></div>
    <div class="cat-chips no-print" role="group" aria-label="Быстрый выбор категории">${cats.map((c) => `<button type="button" class="cat-chip ${c.id === e.final_category ? 'cur' : ''}" data-cat="${esc(c.id)}"><i style="background:${catColor(c.id)}"></i>${esc(c.name)}</button>`).join('')}</div>
    <label class="small muted">Категория по справочнику${S.reasons.provisional ? ' (временный справочник)' : ''}</label>
    <select id="catSel" style="width:100%;margin:4px 0 10px" disabled>${cats.map((c) => `<option value="${esc(c.id)}" ${c.id === e.final_category ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <div id="cmtBox" ${e.master_comment ? '' : 'hidden'}><label class="small muted">Комментарий мастера</label><textarea id="cmt">${esc(e.master_comment || '')}</textarea></div>
    <div class="btn-row" style="margin-top:10px">
      <button class="btn ok" id="bConfirm" ${e.final_category ? '' : 'disabled'}>Подтвердить категорию</button>
      <button class="btn" id="bChange">Изменить категорию</button>
      <button class="btn" id="bComment">Добавить комментарий</button>
      <button class="btn primary" id="bSave" disabled>Сохранить</button>
    </div>
    <div class="small faint" style="margin-top:8px">Сохраняются обе категории: исходное решение AI и итоговое решение мастера. Решения мастера используются для дообучения модели.</div>`}
    <details class="srcnote" style="margin:14px 0 0"><summary><i></i>Данные события и источник</summary><div class="body"><dl class="kv" style="margin:0"><dt>ID события</dt><dd class="mono">${esc(e.id)}</dd>
      <dt>Начало</dt><dd class="num">${esc((e.start || '—').replace('T', ' '))}</dd>
      <dt>Окончание</dt><dd class="num">${esc((e.end || '—').replace('T', ' '))}</dd>
      <dt>Продолжительность</dt><dd class="num"><b>${N(e.raw_duration_min, 1)} мин</b>${e.counted && Math.abs(e.raw_duration_min - e.effective_min) > 1e-6 ? ` · учтено в простое ${N(e.effective_min, 1)} мин` : ''}${!e.counted ? ' · <span class="badge neutral">не учтено</span>' : ''}</dd>
      <dt>Источник</dt><dd class="small mono">${esc(e.source_ref)}${e.link_method ? ' · привязка: ' + esc(e.link_method) : ''}</dd></dl></div></details>
  </div>`;
}
function diffBlock(diff) {
  const names = {}; (diff.bdBefore || []).concat(diff.bdAfter || []).forEach((b) => (names[b.category] = b.name));
  const val = (arr, c) => ((arr || []).find((b) => b.category === c) || {}).minutes || 0;
  const max = Math.max(1, ...Object.keys(names).map((c) => Math.max(val(diff.bdBefore, c), val(diff.bdAfter, c))));
  const rows = Object.keys(names).map((c) => { const b = val(diff.bdBefore, c), a = val(diff.bdAfter, c), dl = a - b;
    return `<div class="sb-row"><div><div class="sb-name"><span><span style="color:${catColor(c)}">●</span> ${esc(names[c])}</span><span class="num faint">${N(b, 0)} → <b style="color:var(--text)">${N(a, 0)}</b> мин</span></div>
      <div class="sb-track"><i data-w="${(a / max) * 100}" style="width:${(b / max) * 100}%;background:${catColor(c)}"></i></div></div>
      <div class="sb-delta num ${dl > 0 ? 'up' : dl < 0 ? 'down' : 'zero'}">${dl > 0 ? '+' : dl < 0 ? '−' : ''}${N(Math.abs(dl), 0)} мин</div></div>`; }).join('');
  const same = (x, y) => Math.abs((x || 0) - (y || 0)) < 1e-9;
  const cell = (k, b, a, s) => `<div class="cell"><div class="k">${k}</div><div class="v num">${b}<span class="arrow">→</span>${a}</div>${s ? '<div class="same">✓ не изменилось</div>' : ''}</div>`;
  return `<div class="diff" id="diffBlock"><div class="diff-title">✓ Решение мастера сохранено</div>
    <div class="small">«${esc(diff.from)}» → <b>«${esc(diff.to)}»</b></div>
    <div class="inv">${cell('Длительность остановки', N(diff.durBefore, 1), N(diff.durAfter, 1) + ' мин', same(diff.durBefore, diff.durAfter))}${cell('Общий простой', N(diff.dtBefore, 1), N(diff.dtAfter, 1) + ' мин', same(diff.dtBefore, diff.dtAfter))}${cell('OEE', P(diff.oeeBefore, 0), P(diff.oeeAfter, 0), same(diff.oeeBefore, diff.oeeAfter))}</div>
    ${rows ? `<div class="small muted">Структура простоев: минуты переходят в новую категорию</div><div class="shift-bars">${rows}</div>` : ''}
    <div class="small muted" style="margin-top:8px">Переклассификация меняет только структуру простоев, а не их длительность и OEE.</div></div>`;
}

V.master = (d) => {
  const m = d.metrics, i = m.inputs;
  if (!S.selEvent || !d.events.find((e) => e.id === S.selEvent)) S.selEvent = (d.events.find((e) => !e.duplicate_of) || {}).id;
  const log = d.master_log.slice(0, 6);
  return head(t('master'), `Экран мастера · ${esc(d.shift.id)} · ${esc(d.shift.equipment_id)} · ${dmy(d.shift.date)} ${hm(d.shift.planned_start)}–${hm(d.shift.planned_end)}`,
    `<a class="btn" href="/api/shifts/${encodeURIComponent(d.shift.id)}/export.csv">CSV</a>`) + modeNotice(d) + scenarioStrip(d) +
  `<div class="card" style="margin-bottom:14px"><div class="kpis k8">
    ${kpi(t('plan'), N(m.plan.plan_effective), 'шт', m.plan.plan_source === 'capacity' ? 'расч. мощность' : '')}${kpi(t('output'), N(i.total_count), 'шт')}
    ${kpi(t('scrap'), N(i.scrap_count), 'шт', '', 'bad')}${kpi(t('shortfall'), N(m.plan.shortfall_qty), 'шт', '', 'warn')}
    ${kpi(t('downtimeT'), N(i.downtime_min, 1), 'мин', '', 'bad')}${kpi(t('availability'), P(m.availability), '')}${kpi(t('performance'), P(m.performance), '')}${kpi('OEE', P(m.oee), '', '', 'ok')}
  </div></div>
  <div class="master">
    <div>
      <div class="card" style="margin-bottom:14px"><div class="card-head"><h2>Лента смены</h2><span class="hint">нажмите на остановку</span></div>${timeline(d, { byCat: true })}</div>
      <div class="card" style="margin-bottom:14px"><div class="card-head"><h2>Остановки смены</h2><span class="hint">${d.completeness.needs_review} ждут проверки</span></div>
        <div class="table-wrap"><table><thead><tr><th>ID</th><th>Время</th><th class="r">Мин</th><th>Запись станка / оператора</th><th>AI → итог</th><th>Статус</th></tr></thead><tbody>
        ${d.events.map((e) => `<tr class="click ${e.id === S.selEvent ? 'sel' : ''} ${e.duplicate_of ? 'dup' : ''}" data-ev="${esc(e.id)}">
          <td class="mono">${esc(e.id)}</td><td class="num">${hm(e.start)}–${hm(e.end)}</td><td class="r num">${N(e.effective_min, 1)}</td>
          <td><div>${esc(e.machine_text || '—')}</div><div class="small muted">${esc(e.operator_text || '— нет комментария оператора')}</div>${e.master_comment ? `<div class="small" style="color:var(--accent)">мастер: ${esc(e.master_comment)}</div>` : ''}</td>
          <td class="small"><div style="color:var(--ai)">${esc(e.ai_category_name)}</div>${e.master_status === 'changed' ? `<div>→ <b>${esc(e.final_category_name)}</b></div>` : ''}</td><td>${statusBadge(e)}</td></tr>`).join('')}
        </tbody></table></div></div>
      <div class="card"><div class="card-head"><h2>Журнал решений мастера</h2></div>${log.length ? `<div class="table-wrap"><table><thead><tr><th>Время</th><th>Событие</th><th>Действие</th><th>Было → стало</th><th>Комментарий</th></tr></thead><tbody>
        ${log.map((l) => `<tr><td class="num small">${esc(l.at.replace('T', ' '))}</td><td class="mono">${esc(l.event_id)}</td><td>${{ confirm: 'подтверждение', change: 'изменение', comment: 'комментарий' }[l.action] || esc(l.action)}</td><td class="small">${esc(catName(l.old_category))} → <b>${esc(catName(l.new_category))}</b></td><td class="small">${esc(l.comment || '')}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">Решений пока нет</div>'}</div>
    </div>
    <div id="evPanel">${eventPanel(d)}</div>
  </div>`;
};
const catName = (id) => { const c = S.reasons && S.reasons.categories.find((x) => x.id === id); return c ? c.name : (id || '—'); };
function scenarioStrip(d) {
  const e = stop0940(d); if (!e) return '';
  const sel = S.selEvent === e.id, decided = e.master_status === 'changed' || e.master_status === 'confirmed', checked = S.lastDiff && S.lastDiff.eid === e.id;
  const st = [
    ['Смена загружена', `${esc(d.shift.id)} · OEE ${P(d.metrics.oee, 0)}`, true],
    ['Остановка 09:40', sel ? `${esc(e.id)} открыта` : `<a href="#/master" data-ev="${esc(e.id)}">открыть ${esc(e.id)}</a>`, sel],
    ['Вывод модели', esc(e.ai_category_name || '—'), sel && !!e.ai],
    ['Решение мастера', decided ? esc(e.final_category_name) : 'выберите категорию', decided],
    ['Проверка', `простой ${N(d.metrics.inputs.downtime_min, 0)} мин · OEE ${P(d.metrics.oee, 0)}`, !!checked],
  ];
  const now = st.findIndex((x) => !x[2]);
  return `<div class="scenario no-print" aria-label="Сценарий проверки на защите">${st.map((x, i) => `<div class="sc-step ${x[2] ? 'done' : i === now ? 'now' : ''}"><span class="n">${x[2] ? '✓' : i + 1}</span><div style="min-width:0"><b>${x[0]}</b><span class="num">${x[1]}</span></div></div>`).join('')}</div>`;
}

function bindMaster(d) {
  let mode = null;
  const sel = $('#catSel'), save = $('#bSave');
  if (!sel) return;
  $('#bChange').onclick = () => { mode = 'change'; sel.disabled = false; sel.focus(); save.disabled = false; };
  $('#bComment').onclick = () => { $('#cmtBox').hidden = false; $('#cmt').focus(); if (!mode) mode = 'comment'; save.disabled = false; };
  sel.onchange = () => { mode = 'change'; save.disabled = false; $$('.cat-chip').forEach((c) => c.classList.toggle('on', c.dataset.cat === sel.value)); };
  $$('.cat-chip').forEach((c) => (c.onclick = () => {
    sel.disabled = false; sel.value = c.dataset.cat; mode = 'change'; save.disabled = false;
    $$('.cat-chip').forEach((x) => x.classList.toggle('on', x === c));
    save.classList.remove('flash'); void save.offsetWidth; save.classList.add('flash');
  }));
  const db = $('#diffBlock');
  if (db) { requestAnimationFrame(() => requestAnimationFrame(() => $$('.sb-track i', db).forEach((i) => (i.style.width = i.dataset.w + '%')))); const card = $('#evCard'); if (card) card.scrollTop = 0; }
  $('#bConfirm').onclick = () => submit('confirm');
  save.onclick = () => submit(mode || 'comment');
  $('#reAi').onclick = async () => { await api(`events/${encodeURIComponent(S.selEvent)}/reclassify`, { method: 'POST' }); toast('AI-анализ выполнен повторно'); await refresh(false); };
  async function submit(action) {
    const e = d.events.find((x) => x.id === S.selEvent);
    const before = { oee: d.metrics.oee, dt: d.metrics.inputs.downtime_min, dur: e.effective_min, cat: e.final_category_name };
    const cmtEl = $('#cmt');
    const body = { action, category: sel.value, comment: cmtEl && !$('#cmtBox').hidden ? cmtEl.value : null };
    if (action === 'comment' && !body.comment) { toast('Введите комментарий'); return; }
    try {
      const nd = await api(`events/${encodeURIComponent(S.selEvent)}/review`, { method: 'POST', body });
      const ne = nd.events.find((x) => x.id === S.selEvent);
      S.lastDiff = { eid: S.selEvent, from: before.cat, to: ne.final_category_name, durBefore: before.dur, durAfter: ne.effective_min,
        dtBefore: before.dt, dtAfter: nd.metrics.inputs.downtime_min, oeeBefore: before.oee, oeeAfter: nd.metrics.oee,
        bdBefore: action === 'comment' ? null : d.breakdown, bdAfter: action === 'comment' ? null : nd.breakdown };
      S.detail = nd; renderTop(); await render();
      toast(action === 'comment' ? 'Комментарий сохранён' : 'Решение мастера сохранено');
    } catch (err) { toast(esc(err.message), true); }
  }
}

V.equipment = () => {
  const eqs = {};
  S.shifts.forEach((s) => (eqs[s.equipment_id] = eqs[s.equipment_id] || []).push(s));
  return head(t('equipment'), 'Оборудование и его смены. Система только читает данные — управление станками не выполняется.') +
  `<div class="grid g-12">${Object.entries(eqs).map(([eq, list]) => {
    const last = list[list.length - 1];
    const avg = list.filter((x) => x.oee != null).reduce((a, b, _, arr) => a + b.oee / arr.length, 0);
    return `<div class="card span-6"><div class="card-head"><h2>⚙ ${esc(eq)}</h2><span class="badge neutral">термопластавтомат</span></div>
      <div class="kpis" style="grid-template-columns:repeat(3,1fr);margin-bottom:12px">${kpi('Смен', list.length, '')}${kpi('Средний OEE', P(avg, 1), '', 'по загруженным сменам')}${kpi('Последняя смена', esc(last.id), '', dmy(last.date))}</div>
      <table><thead><tr><th>Смена</th><th>Дата</th><th>Режим</th><th class="r">OEE</th><th class="r">Простой</th><th>Главная причина</th></tr></thead><tbody>
      ${list.map((s) => `<tr class="click" data-shift="${esc(s.id)}"><td class="mono">${esc(s.id)}</td><td>${dmy(s.date)}</td><td><span class="badge ${s.mode}">${esc(s.mode_label)}</span></td><td class="r num">${P(s.oee, 1)}</td><td class="r num">${N(s.downtime_min, 0)} мин</td><td class="small">${esc(s.top_reason || '—')}</td></tr>`).join('')}
      </tbody></table></div>`;
  }).join('')}
  <div class="card span-12"><div class="card-head"><h2>Подключение оборудования</h2></div>
    <div class="small muted">Сейчас данные поступают из файлов (Data Bridge) и эмулятора. Адаптеры промышленных протоколов (OPC UA, Modbus TCP, MQTT, выгрузки контроллеров ТПА) — следующий этап; подключение к производственной сети выполняется только в предоставленном тестовом контуре и с разрешения предприятия.</div></div></div>`;
};

V.downtime = async () => {
  const all = await api('stops');
  const f = S.dtFilter || (S.dtFilter = { shift: '', cat: '', status: '', min: 0 });
  const rows = all.filter((e) => (!f.shift || e.shift_id === f.shift) && (!f.cat || e.final_category === f.cat) && (e.effective_min || 0) >= f.min &&
    (!f.status || (f.status === 'review' ? (e.needs_review && e.master_status === 'pending' && !e.duplicate_of) : f.status === 'dup' ? !!e.duplicate_of : e.master_status === f.status)));
  const agg = {};
  rows.filter((e) => e.counted).forEach((e) => { const a = (agg[e.final_category] = agg[e.final_category] || { category: e.final_category, name: e.final_category_name, minutes: 0, count: 0 }); a.minutes += e.effective_min; a.count++; });
  const par = Object.values(agg).sort((a, b) => b.minutes - a.minutes);
  const tot = par.reduce((a, b) => a + b.minutes, 0);
  let cum = 0;
  return head(t('downtime'), 'Все остановки загруженных смен. Фильтры применяются к таблице и диаграмме Парето.') +
  `<div class="card" style="margin-bottom:14px"><div class="filters">
    <select id="fShift"><option value="">Все смены</option>${S.shifts.map((s) => `<option ${f.shift === s.id ? 'selected' : ''}>${esc(s.id)}</option>`).join('')}</select>
    <select id="fCat"><option value="">Все категории</option>${S.reasons.categories.map((c) => `<option value="${esc(c.id)}" ${f.cat === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <select id="fStatus"><option value="">Любой статус</option><option value="review" ${f.status === 'review' ? 'selected' : ''}>Нужна проверка</option><option value="pending" ${f.status === 'pending' ? 'selected' : ''}>Не проверено</option><option value="confirmed" ${f.status === 'confirmed' ? 'selected' : ''}>Подтверждено</option><option value="changed" ${f.status === 'changed' ? 'selected' : ''}>Изменено мастером</option><option value="dup" ${f.status === 'dup' ? 'selected' : ''}>Дубликаты</option></select>
    <label class="small muted">от <input id="fMin" type="number" min="0" value="${f.min}" style="width:70px"> мин</label>
    <span class="muted small">Найдено: ${rows.length}</span></div>
    <div class="card-head"><h2>Парето причин</h2><span class="hint">учтённые минуты простоя</span></div>
    ${par.length ? par.map((p) => { cum += p.minutes; return `<div style="display:grid;grid-template-columns:minmax(160px,260px) 1fr 140px;gap:10px;align-items:center;margin:6px 0">
      <span class="small"><span style="color:${catColor(p.category)}">●</span> ${esc(p.name)}</span><div class="bar" style="height:12px"><i style="width:${(p.minutes / par[0].minutes) * 100}%;background:${catColor(p.category)}"></i></div>
      <span class="num small r">${N(p.minutes, 1)} мин · ${p.count} · Σ ${N((cum / tot) * 100, 0)}%</span></div>`; }).join('') : '<div class="empty">Нет данных</div>'}
  </div>
  <div class="card"><div class="table-wrap"><table><thead><tr><th>Смена</th><th>ID</th><th>Время</th><th class="r">Мин</th><th>Запись станка</th><th>Оператор</th><th>AI</th><th>Итог</th><th>Статус</th></tr></thead><tbody>
  ${rows.map((e) => `<tr class="click ${e.duplicate_of ? 'dup' : ''}" data-shift-ev="${esc(e.shift_id)}|${esc(e.id)}"><td class="mono">${esc(e.shift_id)}</td><td class="mono small">${esc(e.id)}</td><td class="num">${hm(e.start)}–${hm(e.end)}</td><td class="r num">${N(e.effective_min, 1)}</td><td class="small">${esc(e.machine_text || '—')}</td><td class="small">${esc(e.operator_text || '—')}</td><td class="small" style="color:var(--ai)">${esc(e.ai_category_name)}</td><td class="small">${esc(e.final_category_name)}</td><td>${statusBadge({ ...e, ai: { needs_review: e.needs_review } })}</td></tr>`).join('')}
  </tbody></table></div></div>`;
};
function bindDowntime() {
  const f = S.dtFilter;
  const upd = () => { f.shift = $('#fShift').value; f.cat = $('#fCat').value; f.status = $('#fStatus').value; f.min = +$('#fMin').value || 0; render(); };
  ['#fShift', '#fCat', '#fStatus'].forEach((s) => ($(s).onchange = upd));
  $('#fMin').onchange = upd;
}

V.ai = async (d) => {
  const info = await api('ai');
  const ev = info.evaluation;
  const agree = d.events.filter((e) => !e.duplicate_of && e.master_status !== 'pending');
  const same = agree.filter((e) => e.master_category === (e.ai || {}).category).length;
  S.chat = S.chat || [];
  const prov = await llmProvider();
  const qs = ['Почему OEE этой смены ' + P(d.metrics.oee, 0) + '? Объясни простыми словами', 'Где мы потеряли больше всего времени и что с этим делать?', 'Что произошло в 09:40?',
    'Какие показатели не в норме и почему?', 'Составь план действий для следующей смены', 'Сравни все смены и скажи, какая лучше', 'Как изменилась структура простоев после решения мастера?', 'Сколько изделий мы недовыпустили из-за простоев?', 'Что такое производительность в OEE?', 'Откуда эти данные — это реальные данные завода?'];
  return head(t('ai'), 'AI-аналитик отвечает на любые вопросы по данным смен. AI-модель классифицирует причины остановок по двум источникам. OEE считает математический модуль, не AI.') +
  `<div class="grid g-12">
    <div class="card span-12"><div class="card-head"><h2>✦ AI-аналитик</h2><span class="badge ${prov.kind === 'templates' ? 'neutral' : 'aiB'}" id="provBadge">${esc(prov.label)}</span></div>
      <div class="small muted" style="margin-bottom:10px">Видит все смены, остановки, записи станка и оператора, решения мастера, нормы и источники данных. Отвечает подробно и только по этим данным: если чего-то нет в данных, скажет об этом. Текущая смена: <b>${esc(d.shift.id)}</b>.</div>
      <div class="chips" style="margin-bottom:10px">${qs.map((q) => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
      <div class="chat" id="chat" style="max-height:560px">${S.chat.map(chatMsg).join('') || '<div class="muted small">Задайте любой вопрос о производстве: показатели, причины, конкретная остановка, нормы, сравнение смен, что делать.</div>'}</div>
      <form id="chatForm" style="display:flex;gap:8px;margin-top:10px"><textarea id="chatIn" rows="2" style="flex:1;min-height:44px" placeholder="Например: почему в смене S03 упала доступность и кто должен это исправить?"></textarea><div style="display:flex;flex-direction:column;gap:6px"><button class="btn ai" id="chatSend">Спросить</button><button type="button" class="btn ghost small" id="chatClear">Очистить</button></div></form>
      <div class="small faint" style="margin-top:6px">Рекомендации информационные и требуют проверки ответственными специалистами. Числа берутся из расчётного модуля.</div></div>
    <div class="card span-6"><div class="card-head"><h2>Модель классификации остановок</h2><span class="badge ${info.is_ai ? 'aiB' : 'warn'}">${info.is_ai ? 'AI' : 'не AI'}</span></div>
      <dl class="kv"><dt>Движок</dt><dd>${esc(info.engine_label)}</dd>
      <dt>Где работает</dt><dd>локально, без интернета и платных API</dd>
      <dt>Обучение</dt><dd>${info.model.seed_examples} размеченных примеров + описания ${info.categories.length} категорий + ${info.model.master_examples} решений мастера</dd>
      <dt>Словарь признаков</dt><dd>${N(info.model.vocab_size)} · обучение ${N(info.model.train_ms, 1)} мс</dd>
      <dt>Проверка (LOO)</dt><dd>${ev ? `точность ${P(ev.accuracy, 1)} на ${ev.n} примерах · вывод ${N(ev.avg_inference_ms, 3)} мс/запись` : '—'}</dd>
      <dt>Справочник</dt><dd>${esc(info.reasons_source)}</dd></dl>
      <div class="notice warn small">${esc(info.evaluation_note)}</div>
      <div class="btn-row" style="margin-top:10px"><button class="btn ai" id="retrain">Дообучить на решениях мастера</button></div></div>
    <div class="card span-6"><div class="card-head"><h2>Проверить классификацию</h2><span class="hint">настоящий вывод модели</span></div>
      <label class="small muted">Запись станка</label><textarea id="tM" rows="2">ALARM 310: деталь не извлечена</textarea>
      <label class="small muted">Комментарий оператора</label><textarea id="tO" rows="2">Таз застрял в форме, снимали вручную</textarea>
      <div class="btn-row" style="margin:8px 0"><button class="btn ai" id="tRun">Классифицировать</button></div><div id="tOut"></div></div>
    <div class="card span-12"><div class="card-head"><h2>AI и мастер</h2><span class="hint">смена ${esc(d.shift.id)}</span></div>
      <div class="grid g-12"><div class="span-4"><div class="kpis" style="grid-template-columns:1fr 1fr">${kpi('Проверено мастером', agree.length + ' / ' + d.events.filter((e) => !e.duplicate_of).length, '')}${kpi('Совпало с AI', agree.length ? P(same / agree.length, 0) : '—', '', agree.length ? same + ' из ' + agree.length : 'нет проверенных')}</div></div>
      <div class="span-8"><h3 style="margin:0 0 6px">Простой по категориям: AI → итог</h3>${compareCats(d)}</div></div></div>
  </div>`;
};
function compareCats(d) {
  const ai = Object.fromEntries(d.breakdown_ai.map((b) => [b.category, b.minutes])), fin = Object.fromEntries(d.breakdown.map((b) => [b.category, b.minutes]));
  const keys = [...new Set([...Object.keys(ai), ...Object.keys(fin)])];
  return `<table><tbody>${keys.map((k) => `<tr><td class="small"><span style="color:${catColor(k)}">●</span> ${esc(catName(k))}</td><td class="r num">${N(ai[k] || 0, 1)}</td><td class="r num"><b>${N(fin[k] || 0, 1)}</b> мин</td></tr>`).join('')}
    <tr><td class="small"><b>Всего</b></td><td class="r num">${N(Object.values(ai).reduce((a, b) => a + b, 0), 1)}</td><td class="r num"><b>${N(Object.values(fin).reduce((a, b) => a + b, 0), 1)}</b> мин</td></tr></tbody></table>`;
}
// простой markdown: заголовки, жирный, списки, таблицы | a | b |
function md(text) {
  const lines = esc(text || '').split('\n'), out = [];
  let list = null, table = null;
  const flush = () => { if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; } if (table) { out.push(`<div class="table-wrap"><table>${table.join('')}</table></div>`); table = null; } };
  const inl = (s) => s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<span class="mono">$1</span>').replace(/(^|\s)_([^_]+)_(?=\s|$|[.,])/g, '$1<i>$2</i>');
  for (const ln of lines) {
    const tl = ln.trim();
    if (/^\|.*\|$/.test(tl)) { if (/^\|[\s:|-]+\|$/.test(tl)) continue; if (list) flush(); table = table || []; const cells = tl.slice(1, -1).split('|').map((c) => inl(c.trim())); table.push(`<tr>${cells.map((c) => (table.length ? `<td>${c}</td>` : `<th>${c}</th>`)).join('')}</tr>`); continue; }
    if (/^([-•*]|\d+[.)])\s+/.test(tl)) { if (table) flush(); list = list || []; list.push(`<li>${inl(tl.replace(/^([-•*]|\d+[.)])\s+/, ''))}</li>`); continue; }
    flush();
    if (/^#{1,4}\s/.test(tl)) out.push(`<div class="md-h">${inl(tl.replace(/^#+\s/, ''))}</div>`);
    else if (tl) out.push(`<p>${inl(tl)}</p>`);
  }
  flush();
  return out.join('');
}
function chatMsg(m) {
  if (m.role === 'user') return `<div class="msg user">${esc(m.text)}</div>`;
  return `<div class="msg bot md">${m.pending && !m.text ? '<span class="muted">AI-аналитик думает…</span>' : md(m.text)}<div class="basis">${esc(m.engine || '')}</div></div>`;
}
function aiResult(r) {
  return `<div class="ai-box"><div class="cat">${esc(r.category_name || 'Не определено')}</div>${r.alternative_name ? `<div class="small muted">Альтернатива: ${esc(r.alternative_name)}</div>` : ''}
    <p style="margin:8px 0">${esc(r.explanation)}</p>${r.score != null ? `<div class="small muted">Оценка модели ${N(r.score, 3)} — ${esc(r.score_note)}</div>` : ''}
    ${r.needs_review ? `<div class="small" style="color:var(--warn);margin-top:4px">⚠ ${esc(r.review_reasons.join('; '))}</div>` : ''}<div class="small faint" style="margin-top:4px">${esc(r.engine_label)} · ${N(r.latency_ms, 3)} мс</div></div>`;
}
function bindAi(d) {
  $('#tRun').onclick = async () => { const r = await api('ai/classify', { method: 'POST', body: { machine: $('#tM').value, operator: $('#tO').value } }); $('#tOut').innerHTML = aiResult(r); };
  $('#retrain').onclick = async () => { const r = await api('ai/retrain', { method: 'POST' }); toast(`Модель переобучена: ${r.model.master_examples} решений мастера в обучении`); render(); };
  $$('.chip').forEach((c) => (c.onclick = () => askAnalyst(c.dataset.q)));
  $('#chatForm').onsubmit = (ev) => { ev.preventDefault(); const q = $('#chatIn').value.trim(); if (q) { $('#chatIn').value = ''; askAnalyst(q); } };
  $('#chatIn').onkeydown = (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); $('#chatForm').requestSubmit(); } };
  $('#chatClear').onclick = () => { S.chat = []; $('#chat').innerHTML = '<div class="muted small">История очищена.</div>'; };
  if (S.pendingQuestion) { const q = S.pendingQuestion; S.pendingQuestion = null; askAnalyst(q); }
}

// ---------- AI-аналитик: поставщики ответа ----------
// 1) Claude через возможность страницы (веб-демо), 2) LLM сервера (Anthropic API или Ollama, если настроены),
// 3) офлайн-аналитик на шаблонах — всегда доступен.
async function llmProvider() {
  // режим «без LLM» не запоминается навсегда: через 15 с LLM проверяется снова (например, Ollama запустили позже)
  if (S.provider && (S.provider.kind !== 'templates' || Date.now() - (S.provider.at || 0) < 15000)) return S.provider;
  S.provider = null;
  if (S.samplePromise && !S.sampleDenied) { try { const s = await S.samplePromise; if (s) return (S.provider = { kind: 'sample', label: 'Claude · ответы по данным QazFlow', fn: s }); } catch { /* нет доступа */ } }
  try { const st = await api('llm'); if (st.available) return (S.provider = { kind: 'server', label: st.engine_label }); } catch { /* нет сервера */ }
  return (S.provider = { kind: 'templates', label: 'Офлайн-аналитик (без LLM)', at: Date.now() });
}

async function analystContext() {
  const all = await allDetails();
  const norms = getNorms();
  const slim = (d) => ({
    shift: { id: d.shift.id, equipment: d.shift.equipment_id, equipment_name: d.shift.equipment_name, date: d.shift.date, start: d.shift.planned_start, end: d.shift.planned_end, product: d.shift.product, data_source: d.mode_label },
    metrics: { oee: d.metrics.oee, availability: d.metrics.availability, performance: d.metrics.performance, quality: d.metrics.quality, inputs: d.metrics.inputs, waterfall_min: d.metrics.waterfall, plan: d.metrics.plan },
    stops: d.events.map((e) => ({ id: e.id, start: e.start, end: e.end, minutes_counted: e.effective_min, counted_in_downtime: e.counted, duplicate_of: e.duplicate_of, machine_record: e.machine_text, operator_record: e.operator_text,
      ai_category: e.ai_category_name, ai_explanation: (e.ai || {}).explanation, ai_needs_review: (e.ai || {}).needs_review, ai_review_reasons: (e.ai || {}).review_reasons, final_category: e.final_category_name, master_status: e.master_status, master_comment: e.master_comment })),
    downtime_by_category: d.breakdown.map((b) => ({ category: b.name, minutes: b.minutes, count: b.count })),
    downtime_by_ai_category: d.breakdown_ai.map((b) => ({ category: b.name, minutes: b.minutes })),
    data_warnings: d.metrics.warnings.map((w) => `${w.message}${w.origin ? ' [' + w.origin + ']' : ''}`),
    norm_checks: analyze(d).checks.map((c) => ({ metric: c.label, norm: c.normText, fact: c.factText, status: c.status })),
    problems_and_actions: analyze(d).problems.map((p) => ({ problem: p.title, lost_min: p.minutes, lost_pcs: p.lost_pcs, owner: p.owner, actions: p.actions, resolved_in_app: isDone(d.shift.id, p.id) })),
  });
  return {
    company: COMPANY, data_status: dataStatus(), norms_note: 'Нормы — ориентиры, настраиваются предприятием в разделе «Смены»', norms,
    downtime_reasons_reference: S.reasons.categories.map((c) => ({ id: c.id, name: c.name, owner: c.owner, actions: c.actions })),
    current_shift: S.sid, shifts: all.map(slim),
  };
}

const ANALYST_RULES = `Ты — AI-аналитик производства в системе QazFlow AI (кейс Raduga KDR, термопластавтоматы). Отвечай на русском, подробно, понятно и по делу, как опытный инженер по производству объясняет мастеру и рабочим.
Правила:
- Используй ТОЛЬКО данные из JSON-контекста ниже. Ничего не выдумывай: ни причин, ни чисел, ни стоимости, ни фактов о заводе. Если данных для ответа нет — прямо скажи, каких данных не хватает.
- Числа бери из контекста (их посчитал математический модуль). Если делаешь простую арифметику — покажи её.
- Обязательно учитывай источник данных: «Пример из презентации» и «Демонстрационные данные» — не реальные данные завода; говори об этом, если это важно для вывода.
- Объясняй термины простыми словами (OEE, доступность, производительность, качество), когда это помогает.
- Если вопрос про проблемы — назови: что случилось, когда, сколько минут/штук потеряно, вероятная причина по записям станка и оператора, что сделать и кто ответственный (из справочника).
- Рекомендации носят информационный характер и требуют проверки ответственными специалистами.
- Форматируй: короткие абзацы, списки «- », жирный **текст** для главного, таблицы | a | b | когда сравниваешь. Без вступлений вроде «Отличный вопрос».`;

async function askAnalyst(q) {
  S.chat = S.chat || [];
  const prov = await llmProvider();
  S.chat.push({ role: 'user', text: q });
  const msg = { role: 'bot', text: '', pending: true, engine: prov.label };
  S.chat.push(msg);
  const draw = () => { const el = $('#chat'); if (el) { el.innerHTML = S.chat.map(chatMsg).join(''); el.scrollTop = 1e6; } };
  draw();
  try {
    if (prov.kind === 'templates') throw new Error('templates');
    const local = prov.kind === 'server' && /ollama/i.test(prov.label);
    let prompt;
    if (local) {
      // Малая локальная LLM на CPU: факты и цифры считает система (офлайн-аналитик), модель только формулирует ответ по ним.
      // Так ответ быстрее и без выдуманных чисел.
      const facts = (await localAnalyst(q)).replace(/\n{3,}/g, '\n\n').slice(0, 2600);
      prompt = `Ты — AI-аналитик производства QazFlow (термопластавтоматы, Raduga KDR). Ответь на вопрос по-русски, кратко (4–8 строк), простыми словами, как инженер мастеру.
Используй ТОЛЬКО факты ниже — они рассчитаны системой. Не придумывай и не пересчитывай числа: бери их из фактов как есть. Время пиши как ЧЧ:ММ. Можно списком «- ». Если сравниваешь с нормой, прямо скажи «выше нормы» или «ниже нормы».

ФАКТЫ:
${facts}

ВОПРОС: ${q}`;
    } else {
      const ctx = await analystContext();
      const history = S.chat.slice(0, -2).slice(-8).map((m) => `${m.role === 'user' ? 'Пользователь' : 'Аналитик'}: ${m.text}`).join('\n');
      prompt = `${ANALYST_RULES}\n\nКОНТЕКСТ (JSON):\n${JSON.stringify(ctx)}\n\n${history ? 'ПРЕДЫДУЩИЙ ДИАЛОГ:\n' + history + '\n\n' : ''}ВОПРОС: ${q}`;
    }
    if (prov.kind === 'sample') {
      const r = await prov.fn(prompt, { cache: false, modelTier: 'default', onText: ({ text }) => { msg.text = text; msg.pending = false; draw(); } });
      msg.text = r.text;
    } else {
      const r = await api('llm', { method: 'POST', body: { prompt } });
      msg.text = r.text; msg.engine = r.engine_label;
    }
  } catch (e) {
    if (e && e.code === 'not_granted') { S.sampleDenied = true; S.provider = { kind: 'templates', label: 'Офлайн-аналитик (без LLM)', at: Date.now() }; const b = $('#provBadge'); if (b) b.textContent = S.provider.label; }
    msg.text = await localAnalyst(q);
    msg.engine = 'Офлайн-аналитик (без LLM): ответ собран из расчётных данных' + (e && e.message && e.message !== 'templates' ? ' · LLM недоступна' : '');
  }
  msg.pending = false;
  draw();
}

// Сжатый контекст для локальной LLM: полностью — только смены из вопроса (или текущая), остальные — одной строкой.
function compactContext(ctx, q) {
  const round = (x) => JSON.parse(JSON.stringify(x, (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 10000) / 10000 : v)));
  const want = (q.toUpperCase().match(/\bS\d{1,3}\b/g) || []);
  const ids = want.length ? want : [S.sid];
  const shifts = (ctx.shifts || []);
  const slim = (s) => Object.assign({}, s, { stops: (s.stops || []).map((x) => { const y = Object.assign({}, x); delete y.ai_explanation; return y; }) });
  const full = shifts.filter((s) => s.shift && ids.includes(s.shift.id)).map(slim);
  const others = shifts.filter((s) => !(s.shift && ids.includes(s.shift.id))).map((s) => ({ id: s.shift && s.shift.id, date: s.shift && s.shift.date, oee: s.metrics && s.metrics.oee }));
  const reasons = (ctx.downtime_reasons_reference || []).map((r) => ({ id: r.id, name: r.name, owner: r.owner }));
  return round({ data_status: ctx.data_status, norms: ctx.norms, shifts: full.length ? full : shifts.slice(0, 1), other_shifts: others, downtime_reasons_reference: reasons });
}

// ---------- офлайн-аналитик: подробные ответы без LLM ----------
async function localAnalyst(q) {
  const ql = q.toLowerCase();
  const all = await allDetails();
  const sidM = q.toUpperCase().match(/\bS\d{1,3}\b/);
  const d = (sidM && all.find((x) => x.shift.id === sidM[0])) || S.detail;
  const m = d.metrics, i = m.inputs, wf = m.waterfall, an = analyze(d), sh = d.shift;
  const has = (...ks) => ks.some((k) => ql.includes(k));
  const src = `\n\n_Источник данных: ${d.mode_label}._` + (sh.mode !== 'organizers' ? ' Это не реальные данные завода.' : '');
  const pct = (x) => P(x, 2), mins = (x) => N(x, 1) + ' мин';
  const stopLine = (e) => `- **${hm(e.start)}–${hm(e.end)}** (${mins(e.effective_min)}): ${e.final_category_name}. Станок: «${e.machine_text || 'нет записи'}»; оператор: «${e.operator_text || 'нет записи'}»`;
  const problemsText = (lim = 5) => an.problems.slice(0, lim).map((p, k) => `${k + 1}. **${p.title}** — потеряно ${mins(p.minutes)}${p.lost_pcs ? ` (≈${N(p.lost_pcs)} шт)` : ''}. Ответственный: ${p.owner}.\n${p.actions.map((a) => '   - ' + a).join('\n')}`).join('\n');
  const tm = ql.match(/(\d{1,2})[:.](\d{2})/);
  const out = [];

  if (has('компан', 'реальн', 'источник', 'откуда', 'подключ', 'завод')) {
    const ds = dataStatus();
    out.push(`### Источник данных\n**Предприятие:** ${COMPANY.name} (${COMPANY.segment}). **ERP:** ${COMPANY.erp} (внедрение — ${COMPANY.partner}).\n**Реальные данные завода:** ${ds.real ? 'загружены — ' + ds.realShifts.join(', ') : 'пока не загружены — ожидается архив организаторов (README, S01…)'}.\n` +
      all.map((x) => `- ${x.shift.id} (${x.shift.equipment_id}): ${x.mode_label}`).join('\n') + `\nПрямого подключения к станкам и к 1С сейчас нет: данные поступают из файлов, 1С получает файл обмена через демонстрационный адаптер.`);
  }
  if (tm) {
    const t = `${tm[1].padStart(2, '0')}:${tm[2]}`;
    const e = d.events.find((x) => x.start && hm(x.start) <= t && (!x.end || hm(x.end) >= t)) || d.events.find((x) => x.start && hm(x.start) === t);
    if (e) {
      const ai = e.ai || {}, c = catByName(e.final_category);
      out.push(`### Остановка ${e.id} в ${hm(e.start)}–${hm(e.end)} (смена ${sh.id})\n- **Длительность:** ${mins(e.raw_duration_min)}, в простой учтено ${mins(e.effective_min)}${e.duplicate_of ? ' — это дубликат, в расчёт не входит' : ''}\n- **Запись станка:** «${e.machine_text || 'нет'}»\n- **Комментарий оператора:** «${e.operator_text || 'нет'}»\n- **AI-категория:** ${e.ai_category_name}${ai.alternative_name ? ` (альтернатива: ${ai.alternative_name})` : ''}\n- **Почему так решил AI:** ${ai.explanation || '—'}\n` +
        (ai.needs_review ? `- **AI просит проверку мастера:** ${(ai.review_reasons || []).join('; ')}\n` : '') +
        `- **Итоговая категория:** ${e.final_category_name}${e.master_status === 'changed' ? ' (изменена мастером)' : e.master_status === 'confirmed' ? ' (подтверждена мастером)' : ' (ещё не проверена мастером)'}${e.master_comment ? `. Комментарий мастера: «${e.master_comment}»` : ''}\n` +
        `- **Потери:** ≈${N(e.effective_min * 60 / (i.ideal_cycle_s || 1))} шт при идеальном цикле ${N(i.ideal_cycle_s, 2)} с\n` +
        (c ? `\n**Что сделать (${c.owner}):**\n${c.actions.map((a) => '- ' + a).join('\n')}` : ''));
    } else out.push(`В смене ${sh.id} в ${t} остановок нет: оборудование работало. Остановки смены:\n${d.events.filter((x) => x.counted).map(stopLine).join('\n')}`);
  }
  if (has('что такое', 'как счита', 'формул', 'объясни', 'простыми')) {
    out.push(`### Как устроен OEE\n**OEE** (общая эффективность оборудования) показывает, какая доля планового времени смены превратилась в годную продукцию на идеальной скорости. Считается как произведение трёх составляющих:\n- **Доступность** = время работы / плановое время = ${mins(i.run_time_min)} / ${mins(i.planned_time_min)} = **${pct(m.availability)}**. Теряется на остановках.\n- **Производительность** = идеальный цикл × выпуск / время работы = ${N(i.ideal_cycle_s, 2)} с × ${N(i.total_count)} шт / ${N(i.run_time_min * 60)} с = **${pct(m.performance)}**. Теряется, когда станок работает медленнее идеального цикла или на неучтённых микроостановках.\n- **Качество** = годные / весь выпуск = ${N(i.good_count)} / ${N(i.total_count)} = **${pct(m.quality)}**. Теряется на браке.\n\n**OEE = ${pct(m.availability)} × ${pct(m.performance)} × ${pct(m.quality)} = ${pct(m.oee)}.** Ориентир мирового уровня — 85%.`);
  }
  if (has('почему', 'oee', 'оее', 'эффективн') && !out.length) {
    out.push(`### Почему OEE смены ${sh.id} = ${pct(m.oee)}\nИз ${mins(wf.planned_min)} плана полезным оказалось только **${mins(wf.fully_productive_min)}**. Остальное ушло на три вида потерь:\n- **Остановки:** ${mins(wf.loss_availability_min)} → доступность ${pct(m.availability)}\n- **Сниженная скорость:** ${mins(wf.loss_performance_min)} → производительность ${pct(m.performance)}\n- **Брак:** ${mins(wf.loss_quality_min)} (${N(i.scrap_count)} шт) → качество ${pct(m.quality)}\n\nOEE = ${pct(m.availability)} × ${pct(m.performance)} × ${pct(m.quality)} = **${pct(m.oee)}** (норма ${pct(getNorms().oee)}).\n\n**Главные причины остановок:**\n${d.breakdown.map((b) => `- ${b.name}: ${mins(b.minutes)} (остановок: ${b.count})`).join('\n') || '- остановок нет'}`);
  }
  if (has('потер', 'больше всего', 'куда ушл', 'где мы')) {
    out.push(`### Где потеряно время (смена ${sh.id})\n| Вид потерь | Минуты | Доля плана |\n|---|---|---|\n| Остановки | ${N(wf.loss_availability_min, 1)} | ${P(wf.loss_availability_min / wf.planned_min, 1)} |\n| Сниженная скорость | ${N(wf.loss_performance_min, 1)} | ${P(wf.loss_performance_min / wf.planned_min, 1)} |\n| Брак | ${N(wf.loss_quality_min, 1)} | ${P(wf.loss_quality_min / wf.planned_min, 1)} |\n| **Полезное время** | **${N(wf.fully_productive_min, 1)}** | **${P(wf.fully_productive_min / wf.planned_min, 1)}** |\n\n**По приоритету устранения:**\n${problemsText(4)}`);
  }
  if (has('чаще', 'частая', 'частый', 'встречается', 'основная причина', 'причин')) {
    const bc = d.breakdown.slice().sort((a, b) => b.count - a.count)[0];
    out.push(`### Причины простоев (смена ${sh.id})\n${d.breakdown.map((b) => `- **${b.name}** — ${mins(b.minutes)}, остановок: ${b.count}`).join('\n')}\n\nЧаще всего: **${bc ? bc.name : '—'}**; дольше всего: **${d.breakdown[0] ? d.breakdown[0].name : '—'}**. Категории учитывают решения мастера.\n\n**Все остановки:**\n${d.events.filter((x) => x.counted).map(stopLine).join('\n')}`);
  }
  if (has('мастер', 'после решения', 'изменил', 'структур', 'переклассиф')) {
    const ch = d.events.filter((e) => e.master_status === 'changed'), cf = d.events.filter((e) => e.master_status === 'confirmed');
    out.push(`### Решения мастера (смена ${sh.id})\nПодтверждено: ${cf.length}, изменено: ${ch.length}, ждут проверки: ${d.completeness.needs_review}.\n${ch.map((e) => `- ${e.id} (${mins(e.effective_min)}): AI «${e.ai_category_name}» → мастер **«${e.final_category_name}»**${e.master_comment ? ` — «${e.master_comment}»` : ''}`).join('\n')}\n\n| Категория | По AI, мин | Итог, мин |\n|---|---|---|\n${[...new Set([...d.breakdown_ai.map((b) => b.category), ...d.breakdown.map((b) => b.category)])].map((c) => `| ${catName(c)} | ${N((d.breakdown_ai.find((b) => b.category === c) || {}).minutes || 0, 1)} | ${N((d.breakdown.find((b) => b.category === c) || {}).minutes || 0, 1)} |`).join('\n')}\n\nПереклассификация меняет только структуру причин: **общий простой ${mins(i.downtime_min)} и OEE ${pct(m.oee)} не меняются**, потому что длительность остановок та же.`);
  }
  if (has('норм', 'отклон', 'не в норме', 'внимани', 'проблем', 'требуют')) {
    out.push(`### Нормы и отклонения (смена ${sh.id})\n| Показатель | Норма | Факт | Статус |\n|---|---|---|---|\n${an.checks.map((c) => `| ${c.label} | ${c.normText} | ${c.factText} | ${{ ok: 'в норме', warn: 'отклонение', bad: 'критично', info: 'справочно' }[c.status]} |`).join('\n')}\n\n**Проблемы смены и действия:**\n${problemsText(6) || 'Проблем не обнаружено.'}`);
  }
  if (has('что делать', 'план действ', 'рекоменд', 'устран', 'совет', 'улучш', 'следующ')) {
    out.push(`### План действий по итогам смены ${sh.id}\n${problemsText(6) || 'Критичных проблем нет — поддерживать текущий режим.'}\n\n**Проверить на старте следующей смены:**\n- сменное задание и материал выданы до начала смены;\n- пресс-формы и оснастка подготовлены заранее;\n- остановки, ожидающие проверки мастером, разобраны (${d.completeness.needs_review}).`);
  }
  if (has('брак', 'качеств', 'дефект')) out.push(`### Брак (смена ${sh.id})\nБрак: **${N(i.scrap_count)} шт** из ${N(i.total_count)} (${P(i.scrap_count / i.total_count, 2)}), норма ≤ ${P(getNorms().scrap_pct, 1)}. Годных: ${N(i.good_count)} шт. Потеря времени на брак: ${mins(wf.loss_quality_min)} (время, затраченное на изготовление бракованных изделий).\nВид брака в данных указан только в комментариях операторов: ${d.events.filter((e) => e.final_category === 'QUALITY').map((e) => `«${e.operator_text || e.machine_text}»`).join('; ') || 'записей нет'}.\n**Что делать (${(catByName('QUALITY') || {}).owner || 'технолог'}):**\n${((catByName('QUALITY') || {}).actions || []).map((a) => '- ' + a).join('\n')}`);
  if (has('недовыпуск', 'план', 'выпуск', 'изделий', 'штук')) {
    const pl = m.plan, lostStops = wf.loss_availability_min * 60 / i.ideal_cycle_s, lostSpeed = wf.loss_performance_min * 60 / i.ideal_cycle_s;
    out.push(`### Выпуск и недовыпуск (смена ${sh.id})\n- Выпущено: **${N(i.total_count)} шт**, годных ${N(i.good_count)}, брак ${N(i.scrap_count)}\n- ${pl.plan_source === 'file' ? `План из источника: ${N(pl.plan_qty)} шт` : `План в источнике не задан; расчётная мощность = ${N(i.planned_time_min)} мин × 60 / ${N(i.ideal_cycle_s, 2)} с = ${N(pl.capacity_qty)} шт`}\n- Недовыпуск: **${N(pl.shortfall_qty)} шт**\n\nИз-за чего недовыпуск (в штуках при идеальном цикле):\n- остановки: ${mins(wf.loss_availability_min)} × 60 / ${N(i.ideal_cycle_s, 2)} с ≈ **${N(lostStops)} шт**\n- сниженная скорость: ≈ **${N(lostSpeed)} шт**\n- плюс брак: ${N(i.scrap_count)} шт негодных`);
  }
  if (has('сравн', 'лучш', 'худш', 'все смены', 'смены')) {
    const rows = all.slice().sort((a, b) => (b.metrics.oee || 0) - (a.metrics.oee || 0));
    out.push(`### Сравнение смен\n| Смена | Станок | OEE | Доступн. | Произв. | Качество | Простой | Главная причина | Источник |\n|---|---|---|---|---|---|---|---|---|\n${rows.map((x) => `| ${x.shift.id} | ${x.shift.equipment_id} | **${P(x.metrics.oee, 1)}** | ${P(x.metrics.availability, 1)} | ${P(x.metrics.performance, 1)} | ${P(x.metrics.quality, 1)} | ${N(x.metrics.inputs.downtime_min)} мин | ${x.breakdown[0] ? x.breakdown[0].name : '—'} | ${x.mode_label} |`).join('\n')}\n\nЛучшая смена по OEE — **${rows[0].shift.id}** (${P(rows[0].metrics.oee, 1)}), худшая — **${rows[rows.length - 1].shift.id}** (${P(rows[rows.length - 1].metrics.oee, 1)}).` +
      (new Set(rows.map((x) => x.shift.mode)).size > 1 ? '\n\n**Важно:** в сравнении смешаны разные источники (пример из презентации и демо-данные) — выводы о реальном заводе по ним делать нельзя.' : ''));
  }
  if (has('станок', 'тпа', 'оборудован')) {
    const byEq = {}; all.forEach((x) => (byEq[x.shift.equipment_id] = byEq[x.shift.equipment_id] || []).push(x));
    out.push(`### Оборудование\n${Object.entries(byEq).map(([eq, list]) => `- **${eq}**: смен ${list.length}, средний OEE ${P(list.reduce((a, x) => a + (x.metrics.oee || 0), 0) / list.length, 1)}, суммарный простой ${N(list.reduce((a, x) => a + x.metrics.inputs.downtime_min, 0))} мин; главные причины: ${[...new Set(list.map((x) => x.breakdown[0] && x.breakdown[0].name).filter(Boolean))].join(', ')}`).join('\n')}`);
  }
  if (!out.length) {
    out.push(`### Сводка по смене ${sh.id} (${sh.equipment_id}, ${dmy(sh.date)})\n- **OEE ${pct(m.oee)}** при норме ${pct(getNorms().oee)} — ${an.status === 'ok' ? 'в норме' : an.status === 'warn' ? 'есть отклонения' : 'требуются действия'}\n- Доступность ${pct(m.availability)}, производительность ${pct(m.performance)}, качество ${pct(m.quality)}\n- Простой ${mins(i.downtime_min)}, выпуск ${N(i.total_count)} шт, брак ${N(i.scrap_count)} шт\n\n**Главные проблемы и действия:**\n${problemsText(3)}\n\nЯ могу подробно ответить про любую остановку (например «что было в 11:25»), нормы, брак, недовыпуск, сравнение смен, оборудование, решения мастера и источник данных. Без LLM я понимаю вопрос по ключевым словам; в веб-демо и при подключённой LLM отвечаю на вопросы в свободной форме.`);
  }
  return out.join('\n\n') + src;
}

V.history = () => {
  const rows = S.shifts;
  return head(t('history'), 'Сравнение загруженных смен. Цвет столбца — режим данных: зелёный — данные организаторов, голубой — пример из презентации, жёлтый — демо.') +
  `<div class="grid g-12"><div class="card span-12"><div class="card-head"><h2>OEE по сменам</h2></div>${bars(rows, 'oee', 'OEE по сменам')}</div>
  <div class="card span-12"><div class="table-wrap"><table><thead><tr><th>Смена</th><th>Оборудование</th><th>Дата</th><th>Режим</th><th class="r">OEE</th><th class="r">A</th><th class="r">P</th><th class="r">Q</th><th class="r">Простой</th><th class="r">Выпуск</th><th class="r">Брак</th><th>Главная причина</th><th class="r">Проверено</th></tr></thead><tbody>
  ${rows.map((r) => `<tr class="click ${r.id === S.sid ? 'sel' : ''}" data-shift="${esc(r.id)}"><td class="mono">${esc(r.id)}</td><td>${esc(r.equipment_id)}</td><td>${dmy(r.date)}</td><td><span class="badge ${r.mode}">${esc(r.mode_label)}</span></td>
    <td class="r num"><b>${P(r.oee, 1)}</b></td><td class="r num">${P(r.availability, 1)}</td><td class="r num">${P(r.performance, 1)}</td><td class="r num">${P(r.quality, 1)}</td><td class="r num">${N(r.downtime_min, 0)} мин</td><td class="r num">${N(r.total_count)}</td><td class="r num">${N(r.scrap_count)}</td><td class="small">${esc(r.top_reason || '—')}</td><td class="r num">${N(r.reviewed * 100, 0)}%</td></tr>`).join('')}
  </tbody></table></div></div></div>`;
};

// ---- reports ----
function reportHtml(d) {
  const m = d.metrics, i = m.inputs, sh = d.shift;
  const changed = d.events.filter((e) => e.master_status && e.master_status !== 'pending');
  return `<div class="card report report-print">
    <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><div><h1>Отчёт по смене ${esc(sh.id)}</h1><div class="muted">QazFlow AI · Raduga KDR · ${esc(sh.equipment_name || sh.equipment_id)}</div></div>
    <div class="small muted" style="text-align:right">Сформирован: ${new Date().toLocaleString('ru-RU')}<br>Источник данных: ${esc(d.mode_label)}</div></div>
    ${modeNotice(d)}
    <h2>1. Общая информация</h2><table><tbody><tr><td>Смена</td><td>${esc(sh.id)} · ${dmy(sh.date)} ${hm(sh.planned_start)}–${hm(sh.planned_end)}</td></tr><tr><td>Оборудование</td><td>${esc(sh.equipment_id)}</td></tr><tr><td>Изделие</td><td>${esc(sh.product || '—')}</td></tr><tr><td>Источник</td><td class="small">${esc(sh.source || '')}</td></tr></tbody></table>
    <h2>2. OEE</h2><table><thead><tr><th>Показатель</th><th>Формула</th><th class="r">Значение</th></tr></thead><tbody>
      <tr><td>Доступность</td><td class="small">${N(i.run_time_min, 2)} мин / ${N(i.planned_time_min, 2)} мин</td><td class="r num">${P(m.availability)}</td></tr>
      <tr><td>Производительность</td><td class="small">${N(i.ideal_cycle_s, 3)} с × ${N(i.total_count)} шт / ${N(i.run_time_min * 60)} с</td><td class="r num">${P(m.performance)}</td></tr>
      <tr><td>Качество</td><td class="small">${N(i.good_count)} шт / ${N(i.total_count)} шт</td><td class="r num">${P(m.quality)}</td></tr>
      <tr><td><b>OEE</b></td><td class="small">A × P × Q</td><td class="r num"><b>${P(m.oee)}</b></td></tr></tbody></table>
    <h2>3. Исходные данные расчёта</h2><table><tbody>
      <tr><td>Плановое время</td><td class="r num">${N(i.planned_time_min, 2)} мин</td></tr><tr><td>Время работы</td><td class="r num">${N(i.run_time_min, 2)} мин (${N(i.run_time_min * 60)} с)</td></tr>
      <tr><td>Простой</td><td class="r num">${N(i.downtime_min, 2)} мин</td></tr><tr><td>Идеальное время цикла</td><td class="r num">${N(i.ideal_cycle_s, 3)} с</td></tr>
      <tr><td>Идеальное производственное время</td><td class="r num">${N(i.ideal_time_s)} с</td></tr><tr><td>Выпуск / годные / брак</td><td class="r num">${N(i.total_count)} / ${N(i.good_count)} / ${N(i.scrap_count)} шт</td></tr>
      <tr><td>План выпуска</td><td class="r num">${m.plan.plan_qty != null ? N(m.plan.plan_qty) + ' шт' : 'не задан в источнике (расч. мощность ' + N(m.plan.capacity_qty) + ' шт)'}</td></tr>
      <tr><td>Потери: остановки / скорость / качество</td><td class="r num">${N(m.waterfall.loss_availability_min, 1)} / ${N(m.waterfall.loss_performance_min, 1)} / ${N(m.waterfall.loss_quality_min, 1)} мин</td></tr></tbody></table>
    <h2>4. Причины простоев</h2><table><thead><tr><th>Категория</th><th class="r">Мин</th><th class="r">Кол-во</th></tr></thead><tbody>${d.breakdown.map((b) => `<tr><td>${esc(b.name)}</td><td class="r num">${N(b.minutes, 1)}</td><td class="r num">${b.count}</td></tr>`).join('')}</tbody></table>
    <h2>5. Остановки, AI-выводы и решения мастера</h2><table><thead><tr><th>Время</th><th class="r">Мин</th><th>AI</th><th>Итог</th><th>Обоснование AI</th></tr></thead><tbody>
      ${d.events.filter((e) => !e.duplicate_of).map((e) => `<tr><td class="num">${hm(e.start)}–${hm(e.end)}</td><td class="r num">${N(e.effective_min, 1)}</td><td class="small">${esc(e.ai_category_name)}</td><td class="small"><b>${esc(e.final_category_name)}</b>${e.master_status === 'changed' ? ' (мастер)' : ''}${e.master_comment ? '<br>' + esc(e.master_comment) : ''}</td><td class="small">${esc((e.ai || {}).explanation || '')}</td></tr>`).join('')}</tbody></table>
    <h2>6. Исправления мастера</h2>${changed.length ? `<ul>${changed.map((e) => `<li>${esc(e.id)}: ${e.master_status === 'changed' ? `«${esc(e.ai_category_name)}» → «${esc(e.final_category_name)}»` : 'категория AI подтверждена'}</li>`).join('')}</ul>` : '<p class="muted">Не было</p>'}
    <h2>7. Рекомендации (информационные)</h2><ul>${d.insights.map((x) => `<li>${esc(x.text)}</li>`).join('')}</ul>
    <p class="small muted">Рекомендации сформированы по расчётным данным и требуют проверки ответственными специалистами.</p>
    ${m.warnings.length ? `<h2>8. Замечания к данным</h2><ul class="small">${m.warnings.map((w) => `<li>${esc(w.message)}${w.origin ? ' — ' + esc(w.origin) : ''}</li>`).join('')}</ul>` : ''}
  </div>`;
}
V.reports = (d) => {
  const e = S.econ || (S.econ = store('econ') || { cost: '', red: 20, mach: 1, shifts: 2, days: 250, manual: 20, rate: '' });
  return head(t('reports'), 'Отчёт по смене: печатная версия (сохранение в PDF через «Печать»), CSV и JSON.',
    `<button class="btn primary" id="printBtn">Печать / PDF</button><a class="btn" href="/api/shifts/${encodeURIComponent(d.shift.id)}/export.csv">CSV</a><a class="btn" href="/api/shifts/${encodeURIComponent(d.shift.id)}/export.json">JSON</a>`) +
  `<div class="grid g-12"><div class="span-8" id="reportArea">${reportHtml(d)}</div>
  <div class="card span-4 no-print"><div class="card-head"><h2>Калькулятор потенциального эффекта</h2><span class="badge warn">гипотеза</span></div>
    <div class="notice warn small">Все значения вводит пользователь. Фактическая стоимость простоя Raduga KDR неизвестна и не подставляется. Результат — оценка потенциала, а не гарантированная экономия.</div>
    <div class="form-grid">
      <label>Стоимость часа простоя, ₸<input id="e_cost" type="number" min="0" value="${e.cost}" placeholder="введите"></label>
      <label>Сокращение простоев, %<input id="e_red" type="number" min="0" max="100" value="${e.red}"></label>
      <label>Количество станков<input id="e_mach" type="number" min="0" value="${e.mach}"></label>
      <label>Смен в сутки<input id="e_shifts" type="number" min="0" value="${e.shifts}"></label>
      <label>Рабочих дней в году<input id="e_days" type="number" min="0" value="${e.days}"></label>
      <label>Ручной ввод данных, мин/смену<input id="e_manual" type="number" min="0" value="${e.manual}"></label>
      <label>Стоимость часа работы сотрудника, ₸<input id="e_rate" type="number" min="0" value="${e.rate}" placeholder="введите"></label>
      <label>Простой за смену, мин<input id="e_dt" type="number" min="0" value="${d.metrics.inputs.downtime_min ?? 0}"><span class="faint small">по умолчанию — из выбранной смены</span></label>
    </div><div id="econOut" style="margin-top:12px"></div></div></div>`;
};
function bindReports() {
  $('#printBtn').onclick = () => { $('#view').classList.add('print-only-report'); window.print(); setTimeout(() => $('#view').classList.remove('print-only-report'), 500); };
  const calc = () => {
    const v = (id) => parseFloat($('#e_' + id).value);
    const e = { cost: $('#e_cost').value, red: v('red'), mach: v('mach'), shifts: v('shifts'), days: v('days'), manual: v('manual'), rate: $('#e_rate').value };
    S.econ = e; store('econ', e);
    const shiftsYear = (v('mach') || 0) * (v('shifts') || 0) * (v('days') || 0);
    const hoursSaved = (v('dt') || 0) * ((v('red') || 0) / 100) / 60 * shiftsYear;
    const manualHours = (v('manual') || 0) / 60 * (v('shifts') || 0) * (v('days') || 0) * (v('mach') || 0);
    const money1 = e.cost !== '' ? hoursSaved * parseFloat(e.cost) : null, money2 = e.rate !== '' ? manualHours * parseFloat(e.rate) : null;
    $('#econOut').innerHTML = `<div class="kpis" style="grid-template-columns:1fr 1fr">
      ${kpi('Сокращение простоя', N(hoursSaved, 1), 'ч/год', `${N(v('dt'), 1)} мин × ${N(v('red'))}% × ${N(shiftsYear)} смен`)}
      ${kpi('Эффект от простоя', money1 == null ? '—' : N(money1), money1 == null ? '' : '₸/год', money1 == null ? 'введите стоимость часа' : 'гипотеза')}
      ${kpi('Освобождённое время', N(manualHours, 1), 'ч/год', 'ручной ввод данных')}
      ${kpi('Эффект от автоматизации ввода', money2 == null ? '—' : N(money2), money2 == null ? '' : '₸/год', money2 == null ? 'введите ставку' : 'гипотеза')}</div>
      <div class="small faint" style="margin-top:6px">Формулы: простой/смену × % сокращения × станки × смены × дни; ручной ввод/смену × смены × дни × станки.</div>`;
  };
  $$('#view input[id^="e_"]').forEach((i) => (i.oninput = calc)); calc();
}

// ---- data bridge ----
V.import = async () => {
  const b = await api('bridge');
  const last = b.imports[0];
  const c = last ? last.report.counts : null;
  const rep = S.lastImport || (last && last.report);
  const steps = [['Источник', last ? `${last.report.files.length} табл.` : 'нет импорта'], ['Импорт', c ? c.received + ' записей' : '—'], ['Проверка', c ? `${c.valid} корректных` : '—'],
    ['Единый формат', c ? `${c.duplicates} дублей · ${c.errors} ошибок` : '—'], ['Аналитика', `${S.shifts.length} смен`], ['ERP', `${b.erp.length} выгрузок`]];
  return head(t('import'), 'QazFlow Data Bridge: Источник → Импорт → Проверка → Единый формат → Аналитика → ERP') +
  `<div class="card" style="margin-bottom:14px"><div class="pipeline">${steps.map(([n, v]) => `<div class="pipe"><div class="small muted">${esc(n)}</div><div class="n num">${esc(v)}</div></div>`).join('')}</div>
    <div class="small muted" style="margin-top:8px">Последний импорт: ${esc(b.last_import ? b.last_import.replace('T', ' ') : 'не выполнялся (используются пример из презентации и демо-данные)')}</div></div>
  <div class="grid g-12">
    <div class="card span-5"><div class="card-head"><h2>Загрузить данные</h2><span class="hint">CSV · JSON · XLSX · ZIP · README</span></div>
      <div class="drop" id="drop"><div style="font-size:26px">⇪</div><b>Перетащите архив организаторов или файлы смены</b><div class="small">или нажмите для выбора. ZIP с README, basic/S01, advanced/… поддерживается целиком.</div></div>
      <label class="small muted" style="display:flex;gap:8px;align-items:center;margin-top:10px">Тип источника <select id="impMode"><option value="organizers">Данные организаторов</option><option value="imported">Другие файлы (тест)</option></select></label>
      <input type="file" id="fileIn" multiple accept=".csv,.tsv,.txt,.json,.xlsx,.zip,.md" hidden>
      <div class="small muted" style="margin-top:10px">Импорт смены с существующим ID заменяет её; решения мастера по старой версии остаются в журнале. Распознавание столбцов настраивается в <span class="mono">config/column_mapping.json</span>.</div>
      <div class="btn-row" style="margin-top:10px"><a class="btn ghost" href="/samples/S01_sample_canonical.zip" download>Пример канонического формата</a></div></div>
    <div class="card span-7"><div class="card-head"><h2>Результат импорта</h2>${rep ? `<span class="hint">${esc((rep.at || '').replace('T', ' '))}</span>` : ''}</div>
      ${rep ? importReport(rep) : '<div class="empty">Импорт ещё не выполнялся</div>'}</div>
    <div class="card span-12"><div class="card-head"><h2>Журнал получения данных</h2></div>${b.imports.length ? `<div class="table-wrap"><table><thead><tr><th>Время</th><th>Источник</th><th>Смены</th><th class="r">Принято</th><th class="r">Корректных</th><th class="r">Дубликатов</th><th class="r">С ошибками</th><th class="r">Предупреждений</th></tr></thead><tbody>
      ${b.imports.map((l) => `<tr><td class="num">${esc(l.at.replace('T', ' '))}</td><td>${esc(l.source)}</td><td>${esc((l.report.imported_shifts || []).join(', '))}</td><td class="r num">${l.report.counts.received}</td><td class="r num">${l.report.counts.valid}</td><td class="r num">${l.report.counts.duplicates}</td><td class="r num">${l.report.counts.errors}</td><td class="r num">${l.report.warnings.length}</td></tr>`).join('')}</tbody></table></div>` : '<div class="muted">Пусто</div>'}</div>
  </div>`;
};
function importReport(r) {
  return `<div class="kpis" style="grid-template-columns:repeat(4,1fr);margin-bottom:10px">${kpi('Принято', r.counts.received, '')}${kpi('Корректных', r.counts.valid, '', '', 'ok')}${kpi('Дубликатов', r.counts.duplicates, '', '', 'warn')}${kpi('С ошибками', r.counts.errors, '', '', 'bad')}</div>
  <div class="small" style="margin-bottom:6px">Смены: <b>${esc((r.imported_shifts || []).join(', ') || '—')}</b>${r.reasons ? ` · справочник причин: ${r.reasons.length} категорий` : ''}</div>
  <div class="table-wrap"><table><thead><tr><th>Файл / таблица</th><th>Тип</th><th class="r">Строк</th><th>Распознанные столбцы</th></tr></thead><tbody>
  ${r.files.map((f) => `<tr><td class="mono small">${esc(f.file)}</td><td>${f.kind ? `<span class="badge ok">${esc(f.kind)}</span>` : '<span class="badge bad">не распознан</span>'}</td><td class="r num">${f.rows}</td><td class="small">${esc(Object.entries(f.columns).map(([k, v]) => `${k}→${v}`).join(', '))}${f.unmapped_columns.length ? `<div class="faint">не распознаны: ${esc(f.unmapped_columns.join(', '))}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>
  ${r.errors.length || r.warnings.length ? `<h3 style="margin:12px 0 6px">Замечания</h3><div class="wlist">${r.errors.map((e) => wRow({ level: 'error', message: e.message, origin: e.origin })).join('')}${r.warnings.map((w) => wRow({ level: 'warning', message: w.message, origin: w.origin })).join('')}</div>` : ''}
  ${r.readme && r.readme.length ? r.readme.map((x) => `<h3 style="margin:12px 0 6px">README: ${esc(x.file)}</h3><pre class="json readme">${esc(x.text)}</pre>`).join('') : ''}`;
}
function bindImport() {
  const drop = $('#drop'), inp = $('#fileIn');
  drop.onclick = () => inp.click();
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); upload([...e.dataTransfer.files]); };
  inp.onchange = () => upload([...inp.files]);
}
async function upload(files) {
  if (!files.length) return;
  toast('Импорт…');
  const read = (f) => new Promise((res, rej) => {
    const r = new FileReader(); const bin = /\.(zip|xlsx|xlsm)$/i.test(f.name);
    r.onload = () => res(bin ? { name: f.name, b64: r.result.split(',')[1] } : { name: f.webkitRelativePath || f.name, text: r.result });
    r.onerror = rej; bin ? r.readAsDataURL(f) : r.readAsText(f, 'utf-8');
  });
  try {
    const payload = await Promise.all(files.map(read));
    const rep = await api('import', { method: 'POST', body: { files: payload, source: 'веб-интерфейс', mode: ($('#impMode') || {}).value || 'organizers' } });
    S.lastImport = rep;
    if (rep.imported_shifts && rep.imported_shifts.length) S.sid = rep.imported_shifts[0];
    store('sid', S.sid);
    toast(`Импорт завершён: смен ${rep.imported_shifts.length}, записей ${rep.counts.received}, предупреждений ${rep.warnings.length}`);
    await refresh();
  } catch (e) { toast('Ошибка импорта: ' + esc(e.message), true); }
}

// ---- ERP ----
V.erp = async (d) => {
  const [p, log] = await Promise.all([api('erp/preview?shift=' + encodeURIComponent(d.shift.id)), api('erp/log')]);
  return head(t('erp'), 'Подготовка структурированных данных для 1С:ERP Управление предприятием 2 для Казахстана.') +
  `<div class="notice warn"><b>Демонстрационный адаптер.</b> Реальное подключение к 1С не выполняется: нет API, прав доступа и тестового контура. Формат обмена согласовывается со специалистами «Ариды». Кнопка «Сформировать выгрузку» создаёт файл обмена в папке <span class="mono">exports/</span>.</div>
  <div class="erp-flow"><span class="nd"><i style="background:var(--emerald)"></i>ТПА / эмулятор</span><span class="ln"></span><span class="nd"><i style="background:var(--arida-2)"></i>QazFlow: OEE + AI + мастер</span><span class="ln"></span><span class="nd"><i style="background:var(--amber)"></i>Файл обмена JSON/CSV</span><span class="ln"></span><span class="nd"><i style="background:var(--arida)"></i>1С:ERP УП 2 для Казахстана · «Арида»</span></div>
  <div class="grid g-12">
    <div class="card span-5"><div class="card-head"><h2>Статус интеграции</h2><span class="badge warn">демо</span></div>
      <dl class="kv"><dt>Система</dt><dd>1С:ERP Управление предприятием 2 для Казахстана</dd><dt>Режим подключения</dt><dd>Демонстрационный адаптер (файл обмена JSON/CSV)</dd>
      <dt>Смены в системе</dt><dd>${S.shifts.map((s) => esc(s.id)).join(', ')}</dd><dt>Записей к выгрузке</dt><dd>${p.stops.length + 1} (смена + ${p.stops.length} остановок)</dd>
      <dt>Последняя выгрузка</dt><dd>${log[0] ? esc(log[0].at.replace('T', ' ')) + ' · ' + esc(log[0].shift_id) : 'не выполнялась'}</dd>
      <dt>Проверка мастером</dt><dd>${p.master_review_complete ? '<span class="badge ok">завершена</span>' : '<span class="badge warn">не завершена</span>'}</dd></dl>
      ${p.warnings.length ? `<div class="notice warn small">Предупреждения: ${p.warnings.map(esc).join('; ')}</div>` : ''}
      <div class="btn-row"><button class="btn primary" id="erpExport">Сформировать выгрузку ${esc(d.shift.id)}</button><a class="btn" href="/api/shifts/${encodeURIComponent(d.shift.id)}/export.json">Скачать JSON</a><a class="btn" href="/api/shifts/${encodeURIComponent(d.shift.id)}/export.csv">Скачать CSV</a></div>
      <h3 style="margin:16px 0 6px">Журнал операций</h3>${log.length ? `<div class="table-wrap"><table><thead><tr><th>Время</th><th>Смена</th><th class="r">Записей</th><th>Результат</th></tr></thead><tbody>${log.map((l) => `<tr><td class="num small">${esc(l.at.replace('T', ' '))}</td><td>${esc(l.shift_id)}</td><td class="r num">${l.records}</td><td class="small">${esc(l.note)}<div class="mono faint">${esc(l.file)}</div></td></tr>`).join('')}</tbody></table></div>` : '<div class="muted small">Пусто</div>'}</div>
    <div class="card span-7"><div class="card-head"><h2>Предварительный просмотр JSON</h2><span class="hint mono">${esc(p.format)}</span></div><pre class="json">${hlJson(JSON.stringify(p, null, 2))}</pre></div>
  </div>`;
};
function bindErp(d) { $('#erpExport').onclick = async () => { const r = await api('erp/export', { method: 'POST', body: { shift_id: d.shift.id } }); toast(`${esc(r.note)}<br><span class="mono">${esc(r.file)}</span>`, false, 6000); render(); }; }

// ---- emulator ----
V.emulator = (d) => {
  const e = S.emu || (S.emu = { speed: 10, cur: null, running: false, feed: [], snap: null, sid: d.shift.id });
  if (e.sid !== d.shift.id) { stopEmu(); Object.assign(e, { cur: null, feed: [], snap: null, sid: d.shift.id }); }
  if (!e.outbox) e.outbox = [];
  return head(t('emulator'), 'Программа играет роль станка: воспроизводит смену в ускоренном времени и по порядку отправляет события в аналитический модуль и в очередь выгрузки 1С:ERP.',
    `<span class="badge simulation">${d.shift.mode === 'organizers' ? 'архив организаторов' : 'симуляция · ' + esc(d.mode_label)}</span>`) +
  `<div class="grid g-12">
    <div class="card span-12" id="emuMain"><div class="emu-head">
      <div class="stack ${emuStateCls(e)}" id="emuStack" aria-hidden="true"><i class="r"></i><i class="y"></i><i class="g"></i></div>
      <div><div class="emu-clock num" id="emuClock">${e.cur ? hm(e.cur) : hm(d.shift.planned_start)}</div><div class="emu-sub"><span id="emuState" class="state idle"><i></i>ОЖИДАНИЕ</span><span class="mono">${esc(d.shift.equipment_id)} · ${esc(d.shift.id)}</span></div></div>
      <div class="emu-meta" id="emuMeta">${emuMeta(e.snap)}</div>
      <div style="display:flex;flex-direction:column;gap:8px;align-items:flex-end">
        <div class="btn-row"><button class="btn primary" id="eStart">${icon('emulator')}Начать симуляцию</button><button class="btn" id="ePause">Пауза</button><button class="btn" id="eResume">Продолжить</button><button class="btn danger" id="eReset">Сбросить</button></div>
        <div class="seg-group" role="group" aria-label="Скорость">${[1, 5, 10, 60, 300].map((s) => `<button data-speed="${s}" class="${e.speed === s ? 'on' : ''}" title="${s === 300 ? 'ускорение для показа на защите' : ''}">×${s}</button>`).join('')}</div></div>
    </div>
      <div class="emu-progress"><i id="emuProg" style="width:${emuProgress(d, e.cur)}%"></i></div>
      <div style="margin-top:12px" id="emuTl">${timeline(d, { progress: e.cur || d.shift.planned_start })}</div></div>
    <div class="card span-12" id="emuAdvice"><div class="card-head"><h2>Подсказка мастеру в реальном времени</h2><span class="hint">появляется при каждой остановке</span></div><div class="muted small">Станок работает. Когда произойдёт остановка, здесь появятся вероятная причина, советы и ответственный.</div></div>
    <div class="card span-3"><div class="card-head"><h2>OEE в реальном времени</h2></div><div style="text-align:center" id="emuGauge">${gauge(e.snap ? e.snap.oee : null, 230, false)}</div><div class="small faint" style="text-align:center">с начала смены до текущего момента</div></div>
    <div class="card span-5" id="emuKpi">${emuKpi(e.snap)}</div>
    <div class="card span-4"><div class="card-head"><h2>Исходящие в 1С:ERP</h2><span class="badge warn">демо-адаптер</span></div>
      <div class="outbox" id="emuOut">${emuOutbox(e.outbox)}</div>
      <div class="btn-row" style="margin-top:12px"><button class="btn primary" id="emuErp">${icon('erp')}Выгрузить в 1С</button><a class="btn" href="/api/shifts/${encodeURIComponent(d.shift.id)}/export.json">JSON</a><a class="btn" href="/api/shifts/${encodeURIComponent(d.shift.id)}/export.csv">CSV</a></div></div>
    <div class="card span-12"><div class="card-head"><h2>Поток событий станка</h2><span class="hint">станок · оператор · система — в хронологическом порядке</span></div><div class="feed" id="emuFeed">${e.feed.map(feedItem).join('') || '<div class="muted small">Нажмите «Начать симуляцию»</div>'}</div></div>
  </div>
  <div class="small faint" style="margin-top:12px">${d.shift.mode === 'organizers' ? 'Воспроизведение архивных данных организаторов — не прямая трансляция с завода.' : 'Симуляция на основе выбранной смены.'} Эмулятор только читает данные и не отправляет команды оборудованию.</div>`;
};
function emuStateCls(e) { return e.running ? (e.snap && e.snap.state === 'stop' ? 'stop' : 'run') : 'idle'; }
function emuProgress(d, cur) { const a = Date.parse(d.shift.planned_start), b = Date.parse(d.shift.planned_end); if (!cur || !(b > a)) return 0; return Math.max(0, Math.min(100, ((Date.parse(cur) - a) / (b - a)) * 100)); }
function emuMeta(s) {
  const i = (s && s.inputs) || {}, m = (k, v, c) => `<div class="m"><div class="k">${k}</div><div class="v num" ${c ? `style="color:${c}"` : ''}>${v}</div></div>`;
  return m('Циклов (отливок)', s ? N(i.total_count) : '—') + m('Брак', s ? N(i.scrap_count) + ' шт' : '—', 'var(--raduga-2)') + m('Простой', s ? N(i.downtime_min, 0) + ' мин' : '—', 'var(--raduga-2)') + m('OEE', s ? P(s.oee, 1) : '—', 'var(--ok)');
}
function emuOutbox(list) {
  if (!list.length) return '<div class="muted small">Очередь пуста. События остановок попадут сюда по мере воспроизведения смены.</div>';
  return list.map((p) => `<div class="packet"><div class="ph"><span>${esc(p.title)}</span><span class="q num">${hm(p.t)}</span></div>${hlJson(JSON.stringify(p.body))}</div>`).join('');
}
function hlJson(s) {
  return esc(s).replace(/(&quot;[^&]*?&quot;)(\s*:)?|(?<![#\w&])(-?\d+(?:\.\d+)?)\b|\b(true|false|null)\b/g, (m0, str, colon, num, b) =>
    str ? `<span class="${colon ? 'jk' : 'js'}">${str}</span>${colon || ''}` : num ? `<span class="jn">${num}</span>` : `<span class="jb">${b}</span>`);
}
function emuKpi(s) {
  if (!s) return '<div class="card-head"><h2>Показатели в реальном времени</h2></div><div class="muted">Нет данных</div>';
  const i = s.inputs;
  return `<div class="card-head"><h2>Показатели в реальном времени</h2><span class="hint">${s.count_source === 'interpolated' ? 'выпуск интерполирован по итогам смены' : 'по записям выпуска'}</span></div>
  <div class="kpis" style="grid-template-columns:repeat(3,minmax(0,1fr))">${kpi(t('availability'), P(s.availability, 1), '')}${kpi(t('performance'), P(s.performance, 1), '')}${kpi(t('quality'), P(s.quality, 1), '')}
  ${kpi('Прошло', N(s.elapsed_min, 0), 'мин')}${kpi(t('runTime'), N(i.run_time_min, 0), 'мин')}${kpi(t('downtimeT'), N(i.downtime_min, 0), 'мин', '', 'bad')}${kpi(t('output'), N(i.total_count), 'шт')}${kpi(t('good'), N(i.good_count), 'шт', '', 'ok')}${kpi(t('scrap'), N(i.scrap_count), 'шт', '', 'bad')}</div>`;
}
function emuAdvice(x, ended) {
  const el = $('#emuAdvice'); if (!el) return;
  const c = (S.reasons.categories.find((k) => k.name === x.category)) || {};
  el.className = 'card span-12 ' + (ended ? 'emu-ok' : 'emu-alert');
  el.innerHTML = `<div class="card-head"><h2>${ended ? '✓ Станок снова работает' : '⚠ Остановка ' + hm(x.t)} · ${esc(x.event_id)}</h2><span class="badge ${ended ? 'ok' : 'bad'}">${ended ? 'потеряно ' + N(x.duration_min, 0) + ' мин' : 'идёт простой'}</span></div>
    <div class="grid g-12"><div class="span-5"><div class="record"><div class="src"><span>Станок</span></div><div class="txt">${esc(x.machine_text || '—')}</div></div>
      ${x.operator_text && ended ? `<div class="record"><div class="src"><span>Оператор</span></div><div class="txt">${esc(x.operator_text)}</div></div>` : '<div class="small muted">Комментарий оператора поступит после остановки.</div>'}</div>
    <div class="span-7"><div class="ai-box" style="margin:0"><div class="small" style="color:var(--ai);font-weight:700">✦ Вероятная причина (AI)</div><div class="cat">${esc(x.category || '—')}</div>
      <div class="small" style="margin-top:6px"><b>Что делать сейчас</b> · ${esc(c.owner || 'мастер смены')}</div><ul class="pr-actions">${(c.actions || []).map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div></div></div>`;
}
const FEED_CLS = { 'остановка': 'stop', 'пуск': 'run', 'оператор': 'op', 'старт': 'sys', 'конец': 'sys', '1С': 'sys' };
function feedItem(f) { return `<div class="it"><span class="t num">${hm(f.t)}</span><span class="k ${FEED_CLS[f.kind] || ''}">${esc(f.kind)}</span><span class="x">${esc(f.text)}</span></div>`; }
function stopEmu() { if (S.emu && S.emu.es) { S.emu.es.close(); S.emu.es = null; } if (S.emu) S.emu.running = false; }
function startEmu(d, from) {
  const e = S.emu; stopEmu();
  const q = new URLSearchParams({ shift: d.shift.id, speed: e.speed }); if (from) q.set('from', from);
  const es = new EventSource('/api/emulator/stream?' + q); e.es = es; e.running = true;
  const push = (kind, t, text) => { e.feed.unshift({ kind, t, text }); e.feed = e.feed.slice(0, 80); const el = $('#emuFeed'); if (el) el.innerHTML = e.feed.map(feedItem).join(''); };
  es.addEventListener('hello', (m) => { const x = JSON.parse(m.data); push('старт', x.from, x.source_label); });
  es.addEventListener('stop_start', (m) => { const x = JSON.parse(m.data); push('остановка', x.t, `Станок: ${x.machine_text || '—'}`); emuAdvice(x, false); });
  const outPush = (title, t, body) => { e.outbox.unshift({ title, t, body }); const el = $('#emuOut'); if (el) el.innerHTML = emuOutbox(e.outbox); };
  es.addEventListener('stop_end', (m) => { const x = JSON.parse(m.data); push('пуск', x.t, `Остановка ${x.event_id} завершена · ${N(x.duration_min, 1)} мин · AI: ${x.category}`); emuAdvice(x, true);
    outPush('Документ «Простой оборудования»', x.t, { shift_id: d.shift.id, equipment_id: d.shift.equipment_id, event_id: x.event_id, end: x.t, duration_min: x.duration_min, reason: x.category }); });
  es.addEventListener('operator_note', (m) => { const x = JSON.parse(m.data); push('оператор', x.t, `Комментарий: ${x.operator_text}`); });
  es.addEventListener('tick', (m) => {
    const s = JSON.parse(m.data); e.cur = s.t; e.snap = s;
    if (!$('#emuClock')) return;
    $('#emuClock').textContent = hm(s.t);
    const st = $('#emuState'); st.className = 'state ' + s.state; st.innerHTML = `<i></i>${s.state === 'stop' ? 'ОСТАНОВ' : 'РАБОТА'}`;
    const sk = $('#emuStack'); if (sk) sk.className = 'stack ' + (s.state === 'stop' ? 'stop' : 'run');
    const pg = $('#emuProg'); if (pg) pg.style.width = emuProgress(d, s.t) + '%';
    const mt = $('#emuMeta'); if (mt) mt.innerHTML = emuMeta(s);
    $('#emuGauge').innerHTML = gauge(s.oee, 230, false); $('#emuKpi').innerHTML = emuKpi(s); $('#emuTl').innerHTML = timeline(d, { progress: s.t });
  });
  es.addEventListener('done', () => { push('конец', e.cur, 'Смена воспроизведена полностью'); stopEmu(); const st = $('#emuState'); if (st) { st.className = 'state idle'; st.innerHTML = '<i></i>ЗАВЕРШЕНО'; }
    const sk = $('#emuStack'); if (sk) sk.className = 'stack idle';
    const i = (e.snap && e.snap.inputs) || {};
    outPush('Документ «Выпуск продукции (смена)»', e.cur, { shift_id: d.shift.id, equipment_id: d.shift.equipment_id, total_count: i.total_count, good_count: i.good_count, scrap_count: i.scrap_count, downtime_min: i.downtime_min, oee: e.snap ? Math.round(e.snap.oee * 10000) / 10000 : null }); });
  es.onerror = () => { if (e.running) { stopEmu(); } };
}
function bindEmulator(d) {
  const e = S.emu;
  $('#eStart').onclick = () => { e.feed = []; e.outbox = []; e.cur = null; const o = $('#emuOut'); if (o) o.innerHTML = emuOutbox(e.outbox); startEmu(d, null); const sk = $('#emuStack'); if (sk) sk.className = 'stack run'; };
  $('#ePause').onclick = () => { if (e.running) { stopEmu(); const st = $('#emuState'); st.className = 'state idle'; st.innerHTML = '<i></i>ПАУЗА'; const sk = $('#emuStack'); if (sk) sk.className = 'stack idle'; } };
  $('#eResume').onclick = () => { if (!e.running && e.cur) startEmu(d, e.cur); };
  $('#eReset').onclick = () => { stopEmu(); Object.assign(e, { cur: null, feed: [], snap: null, outbox: [] }); render(); };
  $('#emuErp').onclick = async () => {
    try { const r = await api('erp/export', { method: 'POST', body: { shift_id: d.shift.id } });
      e.feed.unshift({ kind: '1С', t: e.cur || d.shift.planned_end, text: `Выгрузка сформирована: ${r.file || ''}` }); const f = $('#emuFeed'); if (f) f.innerHTML = e.feed.map(feedItem).join('');
      toast(`${esc(r.note)}<br><span class="mono">${esc(r.file)}</span>`, false, 6000);
    } catch (err) { toast(esc(err.message), true); }
  };
  $$('[data-speed]').forEach((b) => (b.onclick = () => { e.speed = +b.dataset.speed; $$('[data-speed]').forEach((x) => x.classList.toggle('on', x === b)); if (e.running) startEmu(d, e.cur); }));
}

// ---- settings ----
V.settings = async () => {
  const info = await api('ai');
  return head(t('settings')) + `<div class="grid g-12">
    <div class="card span-6"><div class="card-head"><h2>Интерфейс</h2></div>
      <div class="form-grid"><label>Тема<select id="sTheme"><option value="dark" ${S.theme === 'dark' ? 'selected' : ''}>Тёмная</option><option value="light" ${S.theme === 'light' ? 'selected' : ''}>Светлая</option></select></label>
      <label>Язык<select id="sLang"><option value="ru">Русский</option><option value="kk" ${S.lang === 'kk' ? 'selected' : ''}>Қазақша (навигация и показатели)</option><option value="en" ${S.lang === 'en' ? 'selected' : ''}>English (navigation & KPIs)</option></select></label></div>
      <div class="small muted" style="margin-top:10px">Для большого экрана в цехе откройте «Обзор производства» на экране ≥ 2200 px — шрифты увеличатся автоматически. Для планшета мастера запустите сервер с <span class="mono">--host 0.0.0.0</span>.</div></div>
    <div class="card span-6"><div class="card-head"><h2>AI</h2></div><dl class="kv"><dt>Режим</dt><dd class="mono">QAZFLOW_AI=${esc(info.mode)}</dd><dt>Движок</dt><dd>${esc(info.engine_label)}</dd></dl>
      <div class="small muted">Режим меняется в файле <span class="mono">.env</span>: ml — локальная ML-модель; ollama — локальная LLM; rules — резервный режим (не AI).</div></div>
    <div class="card span-12"><div class="card-head"><h2>Справочник причин простоев</h2>${info.reasons_provisional ? '<span class="badge warn">временный</span>' : '<span class="badge ok">из данных организаторов</span>'}</div>
      <div class="small muted" style="margin-bottom:8px">${esc(info.reasons_source)}</div>
      <table><thead><tr><th>Код</th><th>Категория</th><th>Описание</th></tr></thead><tbody>${info.categories.map((c) => `<tr><td class="mono"><span style="color:${catColor(c.id)}">●</span> ${esc(c.id)}</td><td>${esc(c.name)}</td><td class="small muted">${esc(c.description || '')}</td></tr>`).join('')}</tbody></table></div>
    <div class="card span-12"><div class="card-head"><h2>Демонстрационное состояние</h2></div><div class="small muted" style="margin-bottom:8px">Удаляет импортированные данные и решения мастера и загружает пример из презентации и демо-смены.</div>
      <button class="btn danger" id="sReset">Сбросить демо-данные</button></div></div>`;
};
function bindSettings() {
  $('#sTheme').onchange = (e) => setTheme(e.target.value);
  $('#sLang').onchange = (e) => setLang(e.target.value);
  const b = $('#sReset'); b.onclick = async () => {
    if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Нажмите ещё раз для подтверждения'; return; }
    await api('reset-demo', { method: 'POST' }); S.sid = 'S01'; S.lastDiff = null; S.chat = []; toast('Демо-данные восстановлены'); await refresh();
  };
}

// ---------- предприятие, источники данных ----------
const COMPANY = {
  name: 'Raduga KDR', city: 'Петропавловск, Казахстан', since: 1993, segment: 'хозяйственные товары из металла и пластика, цех термопластавтоматов (ТПА)',
  facts: [['На рынке', 'с 1993 года, более 30 лет'], ['Сотрудники', 'более 1700'], ['Собственная продукция', 'более 600 товаров'], ['Филиалы', '10 городов'], ['Торговые марки', 'более 15'],
    ['Направления', 'продукты питания; хозтовары из металла и пластика; товары для уборки и гигиены; изделия на заказ']],
  erp: '1С:ERP Управление предприятием 2 для Казахстана', partner: 'компания «Арида»',
  partnerFacts: [['Работает', 'с 2006 года'], ['Автоматизировано компаний', 'более 4000'], ['Статус', 'топ-10 партнёров 1С в Казахстане'], ['Специалисты 1С', 'более 105 сертифицированных'],
    ['Проект в Raduga KDR', '50 рабочих мест; старт — апрель 2023, в работе с апреля 2024'], ['Автоматизировано', 'закупки, продажи, склад, маркетинг, доставка, производство, себестоимость, кадры и зарплата']],
  note: 'Сведения о компаниях — из презентации организаторов хакатона, не независимо проверенная статистика.',
};
const catByName = (id) => S.reasons && S.reasons.categories.find((c) => c.id === id);
function dataStatus() {
  const real = S.shifts.filter((s) => s.mode === 'organizers');
  return { real: real.length > 0, realShifts: real.map((s) => s.id), modes: [...new Set(S.shifts.map((s) => s.mode_label))] };
}
async function allDetails() {
  const out = [];
  for (const s of S.shifts) out.push(s.id === S.sid && S.detail ? S.detail : await api('shifts/' + encodeURIComponent(s.id)));
  return out;
}

// ---------- нормы и разбор смены ----------
const NORMS_DEFAULT = { oee: 0.85, availability: 0.90, performance: 0.95, quality: 0.99, scrap_pct: 0.02, downtime_min: 30, max_stop_min: 15, plan_pct: 1.0 };
function getNorms() { return Object.assign({}, NORMS_DEFAULT, store('norms') || {}); }
const doneKey = (sid) => 'done.' + sid;
function isDone(sid, pid) { return !!((store(doneKey(sid)) || {})[pid]); }
function setDone(sid, pid, v) { const o = store(doneKey(sid)) || {}; if (v) o[pid] = new Date().toISOString(); else delete o[pid]; store(doneKey(sid), o); }

function analyze(d) {
  const n = getNorms(), m = d.metrics, i = m.inputs, wf = m.waterfall, cyc = i.ideal_cycle_s || null;
  const lvl = (fact, norm, higher = true, bad = 0.05) => fact == null ? 'info' : higher ? (fact >= norm ? 'ok' : fact >= norm - bad ? 'warn' : 'bad') : (fact <= norm ? 'ok' : fact <= norm * 2 ? 'warn' : 'bad');
  const pcs = (min) => (cyc ? (min * 60) / cyc : null);
  const scrapPct = i.total_count ? i.scrap_count / i.total_count : null;
  const longStops = d.events.filter((e) => e.counted && e.effective_min > n.max_stop_min);
  const planPct = m.plan.plan_effective ? i.total_count / m.plan.plan_effective : null;
  const checks = [
    { key: 'oee', label: 'OEE', norm: n.oee, fact: m.oee, normText: '≥ ' + P(n.oee, 0), factText: P(m.oee, 1), status: lvl(m.oee, n.oee, true, 0.10), hint: 'общая эффективность' },
    { key: 'availability', label: 'Доступность', normText: '≥ ' + P(n.availability, 0), factText: P(m.availability, 1), status: lvl(m.availability, n.availability), hint: 'потери на остановках' },
    { key: 'performance', label: 'Производительность', normText: '≥ ' + P(n.performance, 0), factText: P(m.performance, 1), status: lvl(m.performance, n.performance), hint: 'потери скорости' },
    { key: 'quality', label: 'Качество', normText: '≥ ' + P(n.quality, 0), factText: P(m.quality, 1), status: lvl(m.quality, n.quality, true, 0.03), hint: 'потери на браке' },
    { key: 'scrap', label: 'Доля брака', normText: '≤ ' + P(n.scrap_pct, 1), factText: P(scrapPct, 1) + ` (${N(i.scrap_count)} шт)`, status: lvl(scrapPct, n.scrap_pct, false), hint: '' },
    { key: 'downtime', label: 'Простой за смену', normText: '≤ ' + N(n.downtime_min) + ' мин', factText: N(i.downtime_min, 1) + ' мин', status: lvl(i.downtime_min, n.downtime_min, false), hint: '' },
    { key: 'long', label: `Остановки длиннее ${N(n.max_stop_min)} мин`, normText: '0', factText: String(longStops.length), status: longStops.length ? (longStops.length > 1 ? 'bad' : 'warn') : 'ok', hint: '' },
    { key: 'plan', label: m.plan.plan_source === 'file' ? 'Выполнение плана' : 'Выпуск к расчётной мощности', normText: '≥ ' + P(n.plan_pct, 0), factText: P(planPct, 1) + ` (${N(i.total_count)} из ${N(m.plan.plan_effective)} шт)`,
      status: m.plan.plan_source === 'file' ? lvl(planPct, n.plan_pct, true, 0.1) : 'info', hint: m.plan.plan_source === 'file' ? '' : 'план в источнике не задан' },
    { key: 'review', label: 'Остановки без проверки мастера', normText: '0', factText: String(d.completeness.needs_review), status: d.completeness.needs_review ? 'warn' : 'ok', hint: '' },
  ];
  const problems = [];
  const repeat = {};
  d.events.filter((e) => e.counted).forEach((e) => (repeat[e.final_category] = (repeat[e.final_category] || 0) + 1));
  d.events.filter((e) => e.counted).forEach((e) => {
    const c = catByName(e.final_category) || {};
    problems.push({ id: 'stop-' + e.id, kind: 'stop', eventId: e.id, severity: e.effective_min > n.max_stop_min ? 'bad' : 'warn',
      title: `Остановка ${hm(e.start)}–${hm(e.end)}: ${e.final_category_name}`, minutes: e.effective_min, lost_pcs: pcs(e.effective_min),
      what: `Станок: «${e.machine_text || 'нет записи'}». Оператор: «${e.operator_text || 'нет записи'}».`,
      note: [repeat[e.final_category] > 1 ? `Причина повторяется в смене ${repeat[e.final_category]} раз(а)` : '', (e.ai || {}).needs_review && e.master_status === 'pending' ? 'AI просит проверку мастера' : '', e.master_status === 'changed' ? 'Категория уточнена мастером' : ''].filter(Boolean).join(' · '),
      owner: c.owner || 'Мастер смены', actions: c.actions || ['Разобрать причину с мастером и зафиксировать её в справочнике'] });
  });
  if (wf.loss_performance_min > 0.5) {
    const actual = i.total_count ? (i.run_time_min * 60) / i.total_count : null;
    problems.push({ id: 'speed', kind: 'speed', severity: m.performance < n.performance - 0.05 ? 'bad' : 'warn', title: 'Станок работал медленнее идеального цикла', minutes: wf.loss_performance_min, lost_pcs: pcs(wf.loss_performance_min),
      what: `Средний фактический цикл ≈ ${N(actual, 2)} с против идеального ${N(cyc, 2)} с (с учётом неучтённых микроостановок).`, note: '',
      owner: 'Технолог / наладчик', actions: ['Сверить фактическое время цикла на панели ТПА с технологической картой', 'Регистрировать короткие остановки (до 5 мин) — сейчас они «прячутся» в потере скорости', 'Проверить настройку режима и износ оснастки (время охлаждения, ход плиты)'] });
  }
  if (i.scrap_count > 0) {
    const c = catByName('QUALITY') || {};
    problems.push({ id: 'scrap', kind: 'quality', severity: scrapPct > n.scrap_pct * 2 ? 'bad' : scrapPct > n.scrap_pct ? 'warn' : 'ok', title: `Брак ${N(i.scrap_count)} шт (${P(scrapPct, 1)})`, minutes: wf.loss_quality_min, lost_pcs: i.scrap_count,
      what: 'Время, затраченное на изготовление негодных изделий.', note: '', owner: c.owner || 'Технолог / ОТК', actions: c.actions || ['Разобрать виды брака с ОТК'] });
  }
  const dw = m.warnings.filter((w) => w.level !== 'info');
  if (dw.length) problems.push({ id: 'data', kind: 'data', severity: 'warn', title: `Замечания к данным: ${dw.length}`, minutes: 0, lost_pcs: null, what: dw.map((w) => w.message).join(' '), note: '',
    owner: 'Мастер / ответственный за учёт', actions: ['Проверить журнал станка и записи операторов по указанным строкам', 'Исключить повторный ввод одной остановки', 'Заполнять комментарий оператора для каждой остановки'] });
  problems.sort((a, b) => b.minutes - a.minutes);
  const worst = checks.some((c) => c.status === 'bad') ? 'bad' : checks.some((c) => c.status === 'warn') ? 'warn' : 'ok';
  return { checks, problems, status: worst };
}
const ST = { ok: ['ok', 'В норме'], warn: ['warn', 'Есть отклонения'], bad: ['bad', 'Требует действий'], info: ['neutral', 'справочно'] };
const dot = (s) => `<span class="sdot ${s}"></span>`;

V.shifts = async () => {
  const all = await allDetails(), n = getNorms();
  S._all = all;
  const cur = all.find((x) => x.shift.id === S.sid) || all[0];
  return head(t('shifts'), 'Каждая смена: нормы и факт, отклонения, проблемы, что сделать и кто отвечает. Отмечайте устранённые проблемы — прогресс виден всей смене на этом устройстве.') +
  `<details class="card no-print" style="margin-bottom:14px"><summary style="cursor:pointer;font-weight:650">Нормативы смены <span class="muted small">(ориентиры по умолчанию: OEE мирового уровня 85% = 90% × 95% × 99%; нормы завода задаёт предприятие)</span></summary>
    <div class="form-grid" style="grid-template-columns:repeat(4,minmax(0,1fr));margin-top:12px">
      ${[['oee', 'OEE, %', 100], ['availability', 'Доступность, %', 100], ['performance', 'Производительность, %', 100], ['quality', 'Качество, %', 100], ['scrap_pct', 'Брак не более, %', 100], ['downtime_min', 'Простой не более, мин', 1], ['max_stop_min', 'Одна остановка не более, мин', 1], ['plan_pct', 'Выполнение плана, %', 100]]
        .map(([k, l, f]) => `<label>${l}<input type="number" step="any" data-norm="${k}" data-f="${f}" value="${+(n[k] * f).toFixed(2)}"></label>`).join('')}
    </div><div class="btn-row" style="margin-top:10px"><button class="btn primary" id="normSave">Применить нормы</button><button class="btn ghost" id="normReset">По умолчанию</button></div></details>
  <div class="shift-board">${all.map((x) => shiftCard(x)).join('')}</div>
  <div id="review" style="margin-top:18px">${shiftReview(cur)}</div>`;
};
function shiftCard(d) {
  const a = analyze(d), m = d.metrics, done = a.problems.filter((p) => isDone(d.shift.id, p.id)).length, top = a.problems[0];
  const row = (k) => { const c = a.checks.find((x) => x.key === k); return `<div class="sc-row">${dot(c.status)}<span>${esc(c.label)}</span><b class="num">${esc(c.factText.split(' (')[0])}</b><span class="faint num">${esc(c.normText)}</span></div>`; };
  return `<button class="shift-card ${d.shift.id === S.sid ? 'on' : ''}" data-review="${esc(d.shift.id)}">
    <div class="sc-head"><div><div class="sc-id">${esc(d.shift.id)} · ${esc(d.shift.equipment_id)}</div><div class="small muted">${dmy(d.shift.date)} ${hm(d.shift.planned_start)}–${hm(d.shift.planned_end)}</div></div><span class="badge ${ST[a.status][0]}">${ST[a.status][1]}</span></div>
    <div class="sc-oee"><span class="num">${P(m.oee, 1)}</span><span class="small muted">OEE · норма ${P(getNorms().oee, 0)}</span></div>
    ${['availability', 'performance', 'quality', 'downtime'].map(row).join('')}
    <div class="sc-foot"><span class="small">${top ? 'Главное: ' + esc(top.title) : 'Проблем нет'}</span><span class="small muted">Проблем: ${a.problems.length} · устранено: ${done}</span></div>
    <span class="badge ${d.shift.mode}" style="margin-top:8px">${esc(d.mode_label)}</span></button>`;
}
function shiftReview(d) {
  const a = analyze(d), m = d.metrics, sid = d.shift.id;
  const done = a.problems.filter((p) => isDone(sid, p.id)).length;
  return `<div class="card"><div class="card-head" style="flex-wrap:wrap"><div><h2 style="font-size:18px">Разбор смены ${esc(sid)} · ${esc(d.shift.equipment_name || d.shift.equipment_id)}</h2><div class="small muted">${dmy(d.shift.date)} ${hm(d.shift.planned_start)}–${hm(d.shift.planned_end)} · ${esc(d.shift.product || '')} · ${esc(d.mode_label)}</div></div>
      <div class="btn-row no-print"><button class="btn" data-ask="Разбери смену ${esc(sid)}: что пошло не так, почему и что делать рабочим и мастеру в следующей смене">✦ Спросить AI об этой смене</button><a class="btn" href="#/master" data-sel-shift="${esc(sid)}">Экран мастера</a></div></div>
    ${modeNotice(d)}
    <div class="verdict ${a.status}">${a.status === 'ok' ? '✓ Смена прошла в пределах норм.' : a.status === 'warn' ? '! Есть отклонения от норм — см. проблемы ниже.' : '✕ Смена требует действий: показатели ниже нормы.'}
      <span>OEE ${P(m.oee, 1)} · простой ${N(m.inputs.downtime_min, 0)} мин · брак ${N(m.inputs.scrap_count)} шт · недовыпуск ${N(m.plan.shortfall_qty)} шт${m.plan.plan_source === 'capacity' ? ' (к расч. мощности)' : ''}</span></div>
    <div class="grid g-12" style="margin-top:12px">
      <div class="span-5"><h3 style="margin-bottom:8px">Нормы и факт</h3><table><thead><tr><th>Показатель</th><th class="r">Норма</th><th class="r">Факт</th><th></th></tr></thead><tbody>
        ${a.checks.map((c) => `<tr><td>${esc(c.label)}${c.hint ? `<div class="small faint">${esc(c.hint)}</div>` : ''}</td><td class="r num small">${esc(c.normText)}</td><td class="r num"><b>${esc(c.factText)}</b></td><td>${dot(c.status)}</td></tr>`).join('')}</tbody></table>
        <h3 style="margin:16px 0 8px">Лента смены</h3>${timeline(d, { byCat: true, h: 48 })}</div>
      <div class="span-7"><div class="card-head" style="margin-bottom:8px"><h3>Проблемы и что делать</h3><span class="small muted">устранено ${done} из ${a.problems.length}</span></div>
        <div class="bar" style="margin-bottom:12px"><i style="width:${a.problems.length ? (done / a.problems.length) * 100 : 100}%;background:var(--ok)"></i></div>
        ${a.problems.length ? a.problems.map((p, k) => problemCard(sid, p, k)).join('') : '<div class="empty">Проблем не обнаружено</div>'}</div>
    </div></div>${effectBlock(d, S._all || [d])}`;
}
function problemCard(sid, p, k) {
  const dn = isDone(sid, p.id);
  return `<div class="problem ${p.severity} ${dn ? 'done' : ''}">
    <div class="pr-head"><span class="pr-n">${k + 1}</span><div style="flex:1"><div class="pr-title">${esc(p.title)}</div>
      <div class="small muted">${p.minutes ? 'Потеряно ' + N(p.minutes, 1) + ' мин' : ''}${p.lost_pcs ? ` · ≈ ${N(p.lost_pcs)} шт` : ''}${p.note ? ' · ' + esc(p.note) : ''}</div></div>
      <label class="pr-done"><input type="checkbox" data-done="${esc(sid)}|${esc(p.id)}" ${dn ? 'checked' : ''}> устранено</label></div>
    <div class="small" style="margin:6px 0 6px 34px">${esc(p.what)}</div>
    <div style="margin-left:34px"><div class="small"><b>Кто:</b> ${esc(p.owner)}</div><ul class="pr-actions">${p.actions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    ${p.eventId ? `<a class="small" href="#/master" data-open-ev="${esc(sid)}|${esc(p.eventId)}">Открыть остановку на экране мастера →</a>` : ''}</div></div>`;
}
function bindShifts() {
  const v = $('#view');
  $('#normSave').onclick = () => { const o = {}; $$('[data-norm]').forEach((i) => (o[i.dataset.norm] = parseFloat(i.value) / +i.dataset.f)); store('norms', o); toast('Нормы применены'); render(); };
  $('#normReset').onclick = () => { store('norms', {}); render(); };
  v.onclick = async (ev) => {
    const card = ev.target.closest('[data-review]');
    if (card) { S.sid = card.dataset.review; store('sid', S.sid); await loadDetail(); renderTop(); await render(); $('#review').scrollIntoView({ behavior: 'smooth' }); return; }
    const ask = ev.target.closest('[data-ask]');
    if (ask) { S.pendingQuestion = ask.dataset.ask; location.hash = '#/ai'; return; }
    const op = ev.target.closest('[data-open-ev]');
    if (op) { ev.preventDefault(); const [s, e] = op.dataset.openEv.split('|'); S.sid = s; S.selEvent = e; await loadDetail(); renderTop(); location.hash = '#/master'; return; }
  };
  $$('[data-done]').forEach((c) => (c.onchange = () => { const [s, p] = c.dataset.done.split('|'); setDone(s, p, c.checked); render(); }));
}

V.company = async () => {
  const ds = dataStatus(), eqs = [...new Set(S.shifts.map((s) => s.equipment_id))];
  const node = (title, sub, status, cls) => `<div class="node"><div class="node-t">${title}</div><div class="small muted">${sub}</div><span class="badge ${cls}" style="margin-top:8px">${status}</span></div>`;
  return head(t('company'), 'К какому предприятию относится система, откуда сейчас берутся данные и что подключено на самом деле.') +
  `<div class="realbar ${ds.real ? 'ok' : 'warn'}"><b>${ds.real ? '✓ Реальные данные завода загружены' : '! Реальные данные завода пока не загружены'}</b>
    <span>${ds.real ? 'Смены из архива организаторов: ' + esc(ds.realShifts.join(', ')) : 'Сейчас показаны: ' + esc(ds.modes.join(', ')) + '. После загрузки архива организаторов (README, S01…) в разделе «Импорт данных» все экраны переключатся на реальные данные.'}</span></div>
  <div class="card" style="margin:14px 0"><div class="card-head"><h2>Схема подключения</h2><span class="hint">что работает сейчас</span></div>
    <div class="flow">
      ${node('🏭 ' + esc(COMPANY.name), 'Цех ТПА, ' + esc(COMPANY.city), 'Предприятие-заказчик', 'neutral')}
      ${node('Оборудование', eqs.map(esc).join(', ') + ' — термопластавтоматы', 'Только чтение данных', 'neutral')}
      ${node('Канал данных', 'Файлы организаторов: CSV / Excel / ZIP', ds.real ? 'Подключено' : 'Ожидает архив', ds.real ? 'ok' : 'warn')}
      ${node('QazFlow AI', 'Data Bridge · расчёт OEE · AI · экран мастера', 'Работает', 'ok')}
      ${node(esc(COMPANY.erp), 'Внедрение и сопровождение: ' + esc(COMPANY.partner), 'Демо-адаптер: файл обмена', 'warn')}
    </div>
    <div class="grid g-12" style="margin-top:14px">
      <div class="span-4 small"><b>Прямое подключение к станкам</b> (OPC UA, Modbus TCP, MQTT, выгрузки контроллеров): <span class="badge neutral">не подключено</span><br><span class="muted">Нужны тестовый контур и разрешение предприятия.</span></div>
      <div class="span-4 small"><b>Эмулятор ТПА</b>: <span class="badge ok">работает</span><br><span class="muted">Воспроизводит смены по минутам для показа «вживую».</span></div>
      <div class="span-4 small"><b>Интеграция с 1С</b>: <span class="badge warn">демо</span><br><span class="muted">Формат обмена согласуется со специалистами «Ариды».</span></div>
    </div></div>
  <div class="grid g-12">
    <div class="card span-6"><div class="card-head"><h2>${esc(COMPANY.name)}</h2><span class="hint">заказчик</span></div>
      <div class="small muted" style="margin-bottom:8px">Казахстанская торгово-производственная компания, ${esc(COMPANY.city)}. Кейс хакатона — ${esc(COMPANY.segment)}.</div>
      <dl class="kv">${COMPANY.facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>
    <div class="card span-6"><div class="card-head"><h2>Компания «Арида»</h2><span class="hint">IT-партнёр, 1С</span></div>
      <div class="small muted" style="margin-bottom:8px">Консалтинговая IT-компания Петропавловска. Внедрила в Raduga KDR систему «${esc(COMPANY.erp)}».</div>
      <dl class="kv">${COMPANY.partnerFacts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>
    <div class="card span-12"><div class="card-head"><h2>Происхождение данных по сменам</h2></div>
      <div class="table-wrap"><table><thead><tr><th>Смена</th><th>Оборудование</th><th>Дата</th><th>Источник</th><th>Реальные данные завода?</th><th class="r">OEE</th></tr></thead><tbody>
      ${S.shifts.map((s) => `<tr class="click" data-shift="${esc(s.id)}"><td class="mono">${esc(s.id)}</td><td>${esc(s.equipment_id)}</td><td>${dmy(s.date)}</td><td><span class="badge ${s.mode}">${esc(s.mode_label)}</span></td>
        <td>${s.mode === 'organizers' ? '<span class="badge ok">да</span>' : s.mode === 'presentation' ? '<span class="badge warn">нет — итоги из презентации, события реконструированы</span>' : '<span class="badge warn">нет — демонстрационные</span>'}</td><td class="r num">${P(s.oee, 1)}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="card span-12"><div class="card-head"><h2>Что нужно, чтобы показывать реальные данные завода</h2></div>
      <ol class="small" style="margin:0;padding-left:18px;line-height:1.9"><li>Загрузить архив организаторов в разделе «Импорт данных» — система распознает столбцы и пересчитает все экраны.</li>
      <li>Для постоянной работы — выгрузки журнала ТПА и записей операторов по расписанию (файлы в общей папке) или подключение к контроллерам в тестовом контуре.</li>
      <li>Согласовать с «Аридой» формат обмена и тестовую базу 1С:ERP.</li><li>Утвердить нормы смены и справочник причин простоев предприятия.</li></ol>
      <div class="small faint" style="margin-top:10px">${esc(COMPANY.note)}</div></div>
  </div>`;
};
function connStrip(d) {
  const ds = dataStatus();
  return `<a class="connstrip" href="#/company"><span><b>${esc(COMPANY.name)}</b> · цех ТПА</span><span class="arrow">→</span><span>${esc(d.shift.equipment_id)}</span><span class="arrow">→</span>
    <span>Источник: <span class="badge ${d.shift.mode}">${esc(d.mode_label)}</span></span><span class="arrow">→</span><span>QazFlow AI</span><span class="arrow">→</span><span>1С:ERP <span class="badge warn">демо</span></span>
    <span class="cs-real ${ds.real ? 'ok' : 'warn'}">${ds.real ? 'реальные данные загружены' : 'реальные данные завода не загружены'}</span></a>`;
}

function overviewAdvice(d) {
  const a = analyze(d), sid = d.shift.id;
  if (!a.problems.length) return '<div class="muted">Проблем не обнаружено</div>';
  return `<div class="advice-row">${a.problems.slice(0, 3).map((p, k) => `<div class="advice-mini ${p.severity}"><div class="small muted">#${k + 1} · потеряно ${N(p.minutes, 0)} мин${p.lost_pcs ? ' · ≈' + N(p.lost_pcs) + ' шт' : ''}</div>
    <div class="pr-title">${esc(p.title)}</div><div class="small"><b>Совет:</b> ${esc(p.actions[0])}</div><div class="small muted">Кто: ${esc(p.owner)}</div>
    ${isDone(sid, p.id) ? '<span class="badge ok">устранено</span>' : '<span class="badge neutral">открыто</span>'}</div>`).join('')}</div>`;
}
// ---------- эффект устранения: прогноз и проверка в следующей смене ----------
function whatIf(d, sel) {
  const n = getNorms(), m = d.metrics, i = m.inputs;
  if ([m.availability, m.performance, m.quality, i.ideal_cycle_s].some((x) => x == null)) return null;
  const extra = sel.filter((p) => p.kind === 'stop').reduce((a, p) => a + p.minutes, 0);
  const run2 = Math.min(i.planned_time_min, i.run_time_min + extra);
  const A2 = run2 / i.planned_time_min;
  const P2 = sel.some((p) => p.kind === 'speed') ? Math.max(m.performance, n.performance) : m.performance;
  const Q2 = sel.some((p) => p.kind === 'quality') ? Math.max(m.quality, n.quality) : m.quality;
  const total2 = (P2 * run2 * 60) / i.ideal_cycle_s, good2 = total2 * Q2;
  return { A2, P2, Q2, oee2: A2 * P2 * Q2, down2: i.planned_time_min - run2, good2, gainGood: good2 - i.good_count, extra };
}
function nextShiftOf(d, all) {
  const same = all.filter((x) => x.shift.equipment_id === d.shift.equipment_id).sort((a, b) => (a.shift.planned_start || '').localeCompare(b.shift.planned_start || ''));
  const k = same.findIndex((x) => x.shift.id === d.shift.id);
  return k >= 0 && k < same.length - 1 ? same[k + 1] : null;
}
function verifyNext(d, all) {
  const nx = nextShiftOf(d, all);
  if (!nx) return { next: null, items: [] };
  const cats = [...new Set(d.events.filter((e) => e.counted).map((e) => e.final_category))];
  const items = cats.map((c) => {
    const before = d.events.filter((e) => e.counted && e.final_category === c).reduce((a, e) => a + e.effective_min, 0);
    const after = nx.events.filter((e) => e.counted && e.final_category === c).reduce((a, e) => a + e.effective_min, 0);
    return { cat: c, name: catName(c), before, after, repeated: after > 0 };
  });
  const sp = (x) => x.metrics.waterfall.loss_performance_min || 0, sc = (x) => x.metrics.inputs.scrap_count || 0;
  items.push({ cat: 'speed', name: 'Потери скорости', before: sp(d), after: sp(nx), repeated: sp(nx) >= sp(d) - 0.5, unit: 'мин' });
  items.push({ cat: 'scrap', name: 'Брак', before: sc(d), after: sc(nx), repeated: sc(nx) >= sc(d), unit: 'шт' });
  return { next: nx, items, oeeBefore: d.metrics.oee, oeeAfter: nx.metrics.oee };
}
function effectBlock(d, all) {
  const a = analyze(d), sid = d.shift.id;
  const doneP = a.problems.filter((p) => isDone(sid, p.id) && p.kind !== 'data');
  const allP = a.problems.filter((p) => p.kind !== 'data');
  const wDone = whatIf(d, doneP), wAll = whatIf(d, allP), v = verifyNext(d, all), m = d.metrics;
  const cell = (label, w) => !w ? '' : `<div class="kpi"><div class="lbl">${label}</div><div class="val num">${P(m.oee, 1)} → <span style="color:var(--ok)">${P(w.oee2, 1)}</span></div>
    <div class="sub">простой ${N(m.inputs.downtime_min, 0)} → ${N(w.down2, 0)} мин · +${N(Math.max(0, w.gainGood))} годных шт</div></div>`;
  return `<div class="card" style="margin-top:14px"><div class="card-head"><h2>Эффект устранения</h2><span class="badge warn">прогноз + проверка по данным</span></div>
    <div class="grid g-12"><div class="span-6"><h3 style="margin-bottom:8px">Прогноз: что даст устранение</h3>
      <div class="kpis" style="grid-template-columns:1fr 1fr">${cell(`Отмечено устранённых: ${doneP.length}`, doneP.length ? wDone : null) || `<div class="kpi"><div class="lbl">Отмечено устранённых: 0</div><div class="sub">Отметьте проблемы галочкой «устранено» — здесь появится прогноз.</div></div>`}${cell('Если устранить все проблемы', wAll)}</div>
      <div class="small faint" style="margin-top:6px">Допущения прогноза: время устранённых остановок становится временем работы с той же скоростью; устранение потери скорости или брака поднимает показатель до нормы. Это оценка, а не факт.</div></div>
    <div class="span-6"><h3 style="margin-bottom:8px">Проверка: повторилось ли в следующей смене</h3>
      ${v.next ? `<div class="small muted" style="margin-bottom:6px">Следующая смена на ${esc(d.shift.equipment_id)}: <b>${esc(v.next.shift.id)}</b> (${dmy(v.next.shift.date)}) · OEE ${P(v.oeeBefore, 1)} → <b>${P(v.oeeAfter, 1)}</b></div>
        <table><thead><tr><th>Проблема</th><th class="r">Было</th><th class="r">Стало</th><th>Итог</th></tr></thead><tbody>${v.items.map((x) => `<tr><td class="small">${esc(x.name)}</td><td class="r num">${N(x.before, 0)} ${x.unit || 'мин'}</td><td class="r num">${N(x.after, 0)} ${x.unit || 'мин'}</td>
        <td>${x.repeated ? '<span class="badge bad">повторилось</span>' : '<span class="badge ok">не повторилось</span>'}</td></tr>`).join('')}</tbody></table>
        <div class="small faint" style="margin-top:6px">Сравнение по данным следующей смены того же станка. ${d.shift.mode !== 'organizers' ? 'Сейчас это пример/демо-данные — механизм проверки тот же, что будет на реальных данных.' : ''}</div>`
        : '<div class="muted small">Следующей смены этого станка в данных нет — проверка появится, когда она будет загружена.</div>'}</div></div></div>`;
}

// ---------- центр советов ----------
V.advice = async () => {
  const all = await allDetails();
  const groups = {};
  all.forEach((d) => {
    const a = analyze(d);
    a.problems.forEach((p) => {
      const key = p.kind === 'stop' ? 'cat:' + (d.events.find((e) => e.id === p.eventId) || {}).final_category : p.kind;
      const g = (groups[key] = groups[key] || { key, title: p.kind === 'stop' ? p.title.split(': ').slice(1).join(': ') : p.kind === 'speed' ? 'Станок работает медленнее идеального цикла' : p.kind === 'quality' ? 'Брак' : 'Качество данных учёта',
        owner: p.owner, actions: p.actions, minutes: 0, count: 0, shifts: new Set(), eq: new Set(), done: 0, items: [] });
      g.minutes += p.minutes; g.count++; g.shifts.add(d.shift.id); g.eq.add(d.shift.equipment_id); if (isDone(d.shift.id, p.id)) g.done++;
      g.items.push({ sid: d.shift.id, p });
    });
  });
  const list = Object.values(groups).sort((a, b) => b.minutes - a.minutes);
  const totalLoss = list.reduce((a, g) => a + g.minutes, 0);
  const log = [];
  all.forEach((d) => Object.entries(store(doneKey(d.shift.id)) || {}).forEach(([pid, at]) => { const p = analyze(d).problems.find((x) => x.id === pid); if (p) log.push({ at, sid: d.shift.id, p }); }));
  log.sort((a, b) => b.at.localeCompare(a.at));
  return head(t('advice'), 'Здесь система решает проблемы: собирает повторяющиеся потери со всех смен, ранжирует их, даёт конкретные советы с ответственными и показывает прогресс устранения.') +
  `<div class="grid g-12">
    <div class="card span-12"><div class="kpis" style="grid-template-columns:repeat(4,1fr)">${kpi('Типов проблем', list.length, '')}${kpi('Потери по всем сменам', N(totalLoss, 0), 'мин')}${kpi('Отмечено устранённых', log.length, '')}${kpi('Смен проанализировано', all.length, '')}</div></div>
    <div class="card span-8"><div class="card-head"><h2>Рекомендации по приоритету</h2><span class="hint">сначала то, что съедает больше всего времени</span></div>
      ${list.map((g, k) => `<div class="advice"><div class="pr-head"><span class="pr-n">${k + 1}</span><div style="flex:1"><div class="pr-title">${esc(g.title)}</div>
        <div class="small muted">${N(g.minutes, 0)} мин (${P(g.minutes / (totalLoss || 1), 0)} всех потерь) · случаев: ${g.count} · смены: ${esc([...g.shifts].join(', '))} · ${esc([...g.eq].join(', '))}</div></div>
        <span class="badge ${g.done === g.count ? 'ok' : g.done ? 'warn' : 'neutral'}">${g.done === g.count ? 'устранено' : g.done ? `в работе ${g.done}/${g.count}` : 'открыто'}</span></div>
        <div class="bar" style="margin:8px 0 8px 34px"><i style="width:${(g.minutes / (list[0].minutes || 1)) * 100}%;background:var(--warn)"></i></div>
        <div style="margin-left:34px"><div class="small"><b>Совет системы</b> · ответственный: ${esc(g.owner)}${g.shifts.size > 1 ? ' · <b style="color:var(--warn)">повторяется в нескольких сменах — нужна системная мера, а не разовое исправление</b>' : ''}</div>
        <ul class="pr-actions">${g.actions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        <div class="btn-row">${g.items.map((it) => `<button class="chip" data-review-go="${esc(it.sid)}">${esc(it.sid)}: ${N(it.p.minutes, 0)} мин ${isDone(it.sid, it.p.id) ? '✓' : ''}</button>`).join('')}
          <button class="chip" data-ask="Дай подробный план устранения проблемы «${esc(g.title)}»: почему возникает по записям станка и оператора, что делать, кто отвечает и как проверить результат">✦ Подробный план от AI</button></div></div></div>`).join('')}</div>
    <div class="span-4" style="display:flex;flex-direction:column;gap:14px">
      <div class="card"><div class="card-head"><h2>Журнал устранения</h2></div>${log.length ? log.map((l) => `<div class="feed it"><div class="t">${esc(l.at.slice(0, 16).replace('T', ' '))} · ${esc(l.sid)}</div><div>✓ ${esc(l.p.title)}</div></div>`).join('') : '<div class="muted small">Пока ничего не отмечено. Откройте «Смены: нормы и проблемы» и отметьте устранённые проблемы.</div>'}</div>
      <div class="card"><div class="card-head"><h2>Как система помогает</h2></div><ol class="small" style="margin:0;padding-left:18px;line-height:1.8">
        <li><b>Находит</b> потери: остановки, скорость, брак.</li><li><b>Объясняет</b> причину по записям станка и оператора.</li><li><b>Советует</b>, что делать, и называет ответственного.</li>
        <li><b>Отслеживает</b> устранение (галочки, журнал).</li><li><b>Проверяет</b>, повторилась ли проблема в следующей смене.</li></ol>
        <a class="btn" style="margin-top:10px" href="#/how">Подробно: как это работает →</a></div></div>
  </div>`;
};
function bindAdvice() {
  $('#view').onclick = async (ev) => {
    const r = ev.target.closest('[data-review-go]');
    if (r) { S.sid = r.dataset.reviewGo; store('sid', S.sid); await loadDetail(); renderTop(); location.hash = '#/shifts'; return; }
    const ask = ev.target.closest('[data-ask]');
    if (ask) { S.pendingQuestion = ask.dataset.ask; location.hash = '#/ai'; }
  };
}

// ---------- как это работает ----------
V.how = async () => {
  const all = await allDetails();
  const d = all.find((x) => x.shift.id === 'S01') || all[0];
  const e = d.events.find((x) => x.start && hm(x.start) === '09:40') || d.events.find((x) => x.counted) || {};
  const ai = e.ai || {}, m = d.metrics, i = m.inputs, c = catByName(e.final_category) || {}, a = analyze(d), v = verifyNext(d, all);
  const pr = a.problems.find((p) => p.eventId === e.id);
  const step = (n, title, what, gives, body, link, linkText) => `<div class="how-step"><div class="how-n">${n}</div><div class="how-body"><div class="how-t">${title}</div><div class="small muted">${what}</div>
    <div class="how-data">${body}</div><div class="small"><b>Что это даёт:</b> ${gives}</div>${link ? `<a class="small" href="${link}">${linkText} →</a>` : ''}</div></div>`;
  return head(t('how'), `Путь одной остановки от сигнала станка до решения — на данных системы: смена ${esc(d.shift.id)}, остановка ${esc(e.id || '—')} (${hm(e.start)}–${hm(e.end)}).`) +
  `<div class="notice">Источник примера: ${esc(d.mode_label)}. На реальных данных завода шаги те же — меняются только записи.</div>
  <div class="how">
    ${step(1, 'Станок фиксирует остановку', 'ТПА записывает событие и код в журнал контроллера.', 'точное время и длительность без ручного учёта.',
      `<div class="record"><div class="src"><span>Запись станка</span><span>${hm(e.start)}–${hm(e.end)}</span></div><div class="txt">${esc(e.machine_text || '—')}</div></div>`, '#/emulator', 'Посмотреть в эмуляторе')}
    ${step(2, 'Оператор оставляет комментарий', 'Оператор кратко пишет, что случилось, своими словами.', 'контекст, которого нет в коде аварии.',
      `<div class="record"><div class="src"><span>Комментарий оператора</span></div><div class="txt">${esc(e.operator_text || '—')}</div></div>`)}
    ${step(3, 'Data Bridge проверяет данные', 'Импорт приводит файлы к единому формату и ищет ошибки: дубли, пересечения, выход за смену, пустые поля.', 'расчёты не искажаются «грязными» данными, а ошибки видны с указанием строки файла.',
      `<div class="small">Остановок: ${d.completeness.events_unique} · дублей: ${d.completeness.duplicates} · замечаний: ${d.completeness.warnings} · с записью станка ${P(d.completeness.with_machine_record, 0)} · с комментарием ${P(d.completeness.with_operator_record, 0)}</div>`, '#/import', 'Импорт данных')}
    ${step(4, 'Система считает OEE', 'Математический модуль (не AI) считает доступность, производительность и качество.', 'объективная цифра эффективности и понимание, где именно потери.',
      `<div class="small mono">A = ${N(i.run_time_min)} / ${N(i.planned_time_min)} = ${P(m.availability)} · P = ${N(i.ideal_cycle_s, 2)} × ${N(i.total_count)} / ${N(i.run_time_min * 60)} = ${P(m.performance)} · Q = ${N(i.good_count)} / ${N(i.total_count)} = ${P(m.quality)} → <b>OEE ${P(m.oee)}</b></div>`, '#/overview', 'Обзор производства')}
    ${step(5, 'AI определяет причину и объясняет', 'Модель читает обе записи, выбирает категорию из справочника и показывает слова, на которые опиралась.', 'единая классификация причин вместо «каждый пишет по-своему».',
      `<div class="ai-box" style="margin:0"><div class="cat">${esc(e.ai_category_name || '—')}</div><div class="small" style="margin-top:6px">${esc(ai.explanation || '')}</div>${ai.needs_review ? `<div class="small" style="color:var(--warn);margin-top:6px">⚠ AI просит проверку мастера: ${esc((ai.review_reasons || []).join('; '))}</div>` : ''}</div>`, '#/master', 'Экран мастера')}
    ${step(6, 'Мастер подтверждает или исправляет', 'Последнее слово за человеком. Система хранит и вывод AI, и решение мастера, а модель учится на исправлениях.', 'контроль качества AI и его дообучение на опыте завода.',
      `<div class="small">Сейчас: <b>${esc(e.final_category_name || '—')}</b> — ${e.master_status === 'changed' ? 'изменено мастером' : e.master_status === 'confirmed' ? 'подтверждено мастером' : 'ждёт решения мастера'}. Простой и OEE при переклассификации не меняются.</div>`, '#/master', 'Принять решение')}
    ${step(7, 'Система даёт совет и называет ответственного', 'По категории причины система подсказывает конкретные действия и ответственного.', 'понятно, что делать и кому — сразу, а не после разбора на планёрке.',
      `<div class="small"><b>Ответственный:</b> ${esc(c.owner || '—')}</div><ul class="pr-actions">${(c.actions || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`, '#/advice', 'Центр советов')}
    ${step(8, 'Рабочие устраняют и отмечают', 'В разборе смены проблему отмечают «устранено», и система сразу считает ожидаемый эффект.', 'прозрачный прогресс и прогноз пользы.',
      `<div class="small">Статус: ${pr && isDone(d.shift.id, pr.id) ? '<span class="badge ok">отмечено устранённым</span>' : '<span class="badge neutral">не отмечено</span>'} · прогноз при устранении этой остановки: OEE ${P(m.oee, 1)} → <b>${pr ? P(whatIf(d, [pr]).oee2, 1) : '—'}</b></div>`, '#/shifts', 'Разбор смены')}
    ${step(9, 'Проверка в следующей смене', 'Система сравнивает следующую смену того же станка: повторилась ли причина.', 'видно, сработали ли меры на деле.',
      v.next ? `<div class="small">${esc(d.shift.id)} → ${esc(v.next.shift.id)}: ${v.items.filter((x) => x.cat !== 'speed' && x.cat !== 'scrap').map((x) => `${esc(x.name)} — ${x.repeated ? '<span class="badge bad">повторилось</span>' : '<span class="badge ok">не повторилось</span>'}`).join(' · ')}</div>` : '<div class="small muted">Нет следующей смены в данных</div>', '#/shifts', 'Эффект устранения')}
    ${step(10, 'Отчёт и передача в 1С', 'Итоги смены, причины и решения мастера уходят в отчёт и в файл обмена для 1С:ERP.', 'руководство и ERP получают проверенные данные без ручного ввода.',
      `<div class="small">Формат qazflow.shift.v1 · ${d.events.filter((x) => x.counted).length + 1} записей · демо-адаптер (реальная передача — после согласования с «Аридой»)</div>`, '#/erp', 'Интеграция с 1С')}
  </div>`;
};

// ---------- render ----------
const BINDERS = { advice: bindAdvice, shifts: bindShifts, master: bindMaster, downtime: bindDowntime, ai: bindAi, reports: bindReports, import: bindImport, erp: bindErp, emulator: bindEmulator, settings: bindSettings };
async function render() {
  const route = location.hash.slice(2) || 'overview';
  if (route !== 'emulator') stopEmu();
  renderNav();
  const view = $('#view');
  if (!S.detail) { view.innerHTML = '<div class="empty">Загрузка…</div>'; return; }
  try {
    const html = await (V[route] || V.overview)(S.detail);
    const entering = S._route !== route; S._route = route;
    const y = window.scrollY;
    view.onclick = null;
    view.innerHTML = html;
    (BINDERS[route] || (() => {}))(S.detail);
    animateView(view, entering);
    if (entering) window.scrollTo(0, 0); else window.scrollTo(0, y);
  } catch (e) { view.innerHTML = serverDown(e) || `<div class="card"><div class="empty">Ошибка: ${esc(e.message)}</div></div>`; console.error(e); }
}
function serverDown(e) {
  if (!/Failed to fetch|NetworkError|Load failed/i.test((e && e.message) || '')) return '';
  return `<div class="card"><div class="empty"><div style="font-size:16px;font-weight:700;color:var(--text);margin-bottom:6px">Нет связи с сервером QazFlow</div>
    Запустите сервер в папке проекта командой <span class="mono">python run.py</span> и нажмите «Повторить».
    <div style="margin-top:14px"><button class="btn primary" onclick="location.reload()">Повторить</button></div></div></div>`;
}

// ---------- motion: переход вкладок, каскад карточек, пересчёт чисел ----------
let revealObs = null;
function animateView(view, entering) {
  if (!entering || REDUCED) { view.querySelectorAll('.g-arc,.wf-bar,.wf-lbl,.donut-seg').forEach((el) => !entering && el.style.setProperty('animation', 'none')); return; }
  view.classList.remove('entering'); void view.offsetWidth; view.classList.add('entering');
  const cards = [...view.querySelectorAll(':scope > .grid > .card, :scope > .card, :scope > .master > div > .card, :scope > .master > #evPanel > .card, :scope > .shift-board > *, :scope > .how > .how-step, :scope > .scenario')];
  if (revealObs) revealObs.disconnect();
  let k = 0;
  revealObs = 'IntersectionObserver' in window ? new IntersectionObserver((ents) => ents.forEach((en) => {
    if (!en.isIntersecting) return; const el = en.target; el.style.setProperty('--d', Math.min(k++, 8) * 55 + 'ms'); el.classList.add('in'); revealObs.unobserve(el);
    setTimeout(() => { el.classList.remove('rv', 'in'); el.style.removeProperty('--d'); }, 1200);
  }), { rootMargin: '0px 0px -40px 0px', threshold: 0.05 }) : null;
  cards.forEach((c) => { if (c.classList.contains('panel-sticky')) return; if (revealObs) { c.classList.add('rv'); revealObs.observe(c); } });
  setTimeout(() => { k = 0; }, 600);
  countUp(view);
}
function countUp(root) {
  const fmt = (v, dec) => Number(v).toLocaleString('ru-RU', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const targets = [...root.querySelectorAll('[data-count]')].map((el) => ({ el, to: +el.dataset.count, dec: +(el.dataset.dec || 0), suf: el.dataset.suf || '', orig: el.textContent }));
  root.querySelectorAll('.kpi .val').forEach((el) => {
    const n = el.firstChild; if (!n || n.nodeType !== 3) return;
    const m = n.nodeValue.trim().match(/^(-?[\d\s  ]+(?:,\d+)?)(%?)$/); if (!m) return;
    const raw = m[1].replace(/[\s  ]/g, ''), dec = (raw.split(',')[1] || '').length;
    targets.push({ node: n, to: parseFloat(raw.replace(',', '.')), dec, suf: m[2], orig: n.nodeValue });
  });
  if (!targets.length) return;
  const t0 = performance.now(), D = 900, ease = (x) => 1 - Math.pow(1 - x, 3);
  const step = (now) => {
    const p = Math.min(1, (now - t0) / D), e = ease(p);
    targets.forEach((x) => { const txt = p >= 1 ? x.orig : fmt(x.to * e, x.dec) + x.suf; if (x.el) x.el.textContent = txt; else x.node.nodeValue = txt; });
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function setTheme(th) { S.theme = th; store('theme', th); document.documentElement.dataset.theme = th; }
function setLang(l) { S.lang = l; store('lang', l); $('#langSelect').value = l; document.documentElement.lang = l === 'kk' ? 'kk' : l; renderNav(); render(); }

document.addEventListener('click', (ev) => {
  const evEl = ev.target.closest('[data-ev]');
  if (evEl && $('#view').contains(evEl)) { S.selEvent = evEl.dataset.ev; S.lastDiff = null; if ((location.hash.slice(2) || 'overview') !== 'master') location.hash = '#/master'; else render(); return; }
  const go = ev.target.closest('[data-go-ev]');
  if (go) { S.selEvent = go.dataset.goEv; S.lastDiff = null; if ((location.hash.slice(2) || 'overview') === 'master') render(); else location.hash = '#/master'; return; }
  const sh = ev.target.closest('[data-shift]');
  if (sh) { S.sid = sh.dataset.shift; store('sid', S.sid); refresh(false).then(() => (location.hash = '#/overview')); return; }
  const se = ev.target.closest('[data-shift-ev]');
  if (se) { const [s, e] = se.dataset.shiftEv.split('|'); S.sid = s; S.selEvent = e; store('sid', s); loadDetail().then(() => { renderTop(); location.hash = '#/master'; render(); }); return; }
  if (!ev.target.closest('#bellBtn') && !ev.target.closest('#notifPanel')) $('#notifPanel').hidden = true;
  if (!ev.target.closest('#sidebar') && !ev.target.closest('#menuBtn')) $('#sidebar').classList.remove('open');
});

async function init() {
  if (window.claude && typeof window.claude.use === 'function') S.samplePromise = window.claude.use('sample').catch(() => null);
  setTheme(S.theme); $('#langSelect').value = S.lang;
  $('#themeBtn').onclick = () => setTheme(S.theme === 'dark' ? 'light' : 'dark');
  $('#langSelect').onchange = (e) => setLang(e.target.value);
  $('#bellBtn').onclick = () => ($('#notifPanel').hidden = !$('#notifPanel').hidden);
  $('#entChip') && ($('#entChip').onclick = () => (location.hash = '#/company'));
  $('#menuBtn').onclick = () => $('#sidebar').classList.toggle('open');
  $('#shiftSelect').onchange = async (e) => { S.sid = e.target.value; store('sid', S.sid); S.selEvent = null; S.lastDiff = null; await refresh(false); };
  $('#eqSelect').onchange = async (e) => { const s = S.shifts.find((x) => x.equipment_id === e.target.value); if (s) { S.sid = s.id; store('sid', S.sid); S.selEvent = null; await refresh(false); } };
  window.addEventListener('hashchange', render);
  try { S.reasons = await api('reasons'); await refresh(); } catch (e) { $('#view').innerHTML = `<div class="card"><div class="empty">Сервер недоступен: ${esc(e.message)}. Запустите <span class="mono">python run.py</span>.</div></div>`; }
  setInterval(async () => { if (document.hidden || (location.hash.slice(2) === 'emulator')) return; try { S.reasons = await api('reasons'); } catch { /* офлайн-устойчивость */ } }, 60000);
}
init();
