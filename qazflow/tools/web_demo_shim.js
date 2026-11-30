/* Веб-демо: заменяет HTTP API QazFlow на обработку в браузере. */
(function () {
  'use strict';
  const D = window.QF_DATA;
  const LS = 'qf.demo.state.v1';
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const cats = () => D.reasons.categories;
  const catName = (id) => { if (!id) return 'Не классифицировано'; const c = cats().find((x) => x.id === id); return c ? c.name : id; };
  const nowIso = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  const initial = clone(D.details);
  let st = { details: clone(D.details), log: [], erp: [] };
  try { const s = JSON.parse(localStorage.getItem(LS)); if (s && s.details) st = s; } catch (e) { /* хранилище недоступно */ }
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(st)); } catch (e) { /* ignore */ } };

  // ---------- ML-модель (порт qazflow/classifier.py) ----------
  const M = D.model, STOP = new Set(M.stop), KEEP = new Set(M.keep_short), VOC = new Set(M.vocab);
  let classW, featW, denom, logprior, masterN = 0;
  const stem = (w) => (w.length >= 6 ? w.slice(0, 5) : w.length === 5 ? w.slice(0, 4) : w);
  function tokenize(text) {
    if (!text) return [];
    const out = [], re = /[a-zа-яё0-9]+(?:[-_][a-zа-яё0-9]+)*/g;
    for (const raw of text.toLowerCase().replace(/ё/g, 'е').match(re) || []) {
      const parts = [raw].concat(/[-_]/.test(raw) ? raw.replace(/_/g, '-').split('-') : []);
      for (const w of parts) {
        if (!w || STOP.has(w)) continue;
        if (/\d/.test(w)) { if (w.replace(/\D/g, '').length >= 2 || /[a-zа-я]/.test(w)) out.push(['code:' + w, w]); continue; }
        if (w.length < 3 && !KEEP.has(w)) continue;
        out.push([stem(w), w]);
      }
    }
    return out;
  }
  function featurize(m, o) {
    const f = {}, origin = {};
    [['m', m], ['o', o]].forEach(([src, t]) => tokenize(t || '').forEach(([k, w]) => { const key = src + ':' + k; f[key] = (f[key] || 0) + 1; if (!(key in origin)) origin[key] = w; }));
    return [f, origin];
  }
  function fit(corrections) {
    classW = Object.assign({}, M.class_w); featW = {};
    M.classes.forEach((c) => (featW[c] = Object.assign({}, M.feat_w[c])));
    corrections.forEach(([c, m, o]) => { if (!featW[c]) return; const [f] = featurize(m, o); if (!Object.keys(f).length) return; classW[c] += 3;
      Object.entries(f).forEach(([k, n]) => { featW[c][k] = (featW[c][k] || 0) + 3 * n; VOC.add(k); }); });
    const total = Object.values(classW).reduce((a, b) => a + b, 0), K = M.classes.length, V = VOC.size;
    logprior = {}; denom = {};
    M.classes.forEach((c) => { logprior[c] = Math.log((classW[c] + 1) / (total + K)); denom[c] = Object.values(featW[c]).reduce((a, b) => a + b, 0) + M.alpha * V; });
    masterN = corrections.length;
  }
  const ll = (c, f) => Math.log(((featW[c][f] || 0) + M.alpha) / denom[c]);
  function scores(f) { const s = {}; M.classes.forEach((c) => { let v = logprior[c]; for (const k in f) v += f[k] * ll(c, k); s[c] = v; }); return s; }
  const argmax = (s) => Object.keys(s).reduce((a, b) => (s[b] > s[a] ? b : a));
  function classify(machine, operator) {
    const t0 = performance.now();
    machine = (machine || '').trim(); operator = (operator || '').trim();
    const [feats, origin] = featurize(machine, operator);
    const known = {}, km = {}, ko = {};
    for (const k in feats) if (VOC.has(k)) { known[k] = feats[k]; (k[0] === 'm' ? km : ko)[k] = feats[k]; }
    const review = [];
    if (!machine) review.push('Нет записи станка — обоснование по двум источникам невозможно');
    if (!operator) review.push('Нет комментария оператора — обоснование по двум источникам невозможно');
    const res = (top, alt, p, margin, evm, evo, vm, vo, expl) => ({
      engine: 'naive_bayes', engine_label: D.ai.engine_label, is_ai: true, category: top, category_name: top ? catName(top) : null,
      alternative: alt, alternative_name: alt ? catName(alt) : null, score: p == null ? null : Math.round(p * 1e4) / 1e4, margin,
      score_note: 'Апостериорная оценка наивного Байеса по признакам двух записей. Не является откалиброванной вероятностью правильного ответа.',
      machine_evidence: { quote: machine || null, terms: evm, vote: vm, vote_name: vm ? catName(vm) : null },
      operator_evidence: { quote: operator || null, terms: evo, vote: vo, vote_name: vo ? catName(vo) : null },
      explanation: expl, needs_review: review.length > 0 || !top, review_reasons: review, latency_ms: Math.round((performance.now() - t0) * 1000) / 1000 });
    if (!Object.keys(known).length) { review.push('Нет известных модели признаков'); return res(null, null, null, null, [], [], null, null, 'Данных недостаточно: в записях нет признаков, известных модели. Категорию определяет мастер.'); }
    const sc = scores(known), mx = Math.max(...Object.values(sc)); let z = 0; const post = {};
    for (const c in sc) { post[c] = Math.exp(sc[c] - mx); z += post[c]; } for (const c in post) post[c] /= z;
    const ranked = Object.keys(post).sort((a, b) => post[b] - post[a]), top = ranked[0], alt = ranked[1] || null;
    const vm = Object.keys(km).length ? argmax(scores(km)) : null, vo = Object.keys(ko).length ? argmax(scores(ko)) : null;
    const ev = (src) => { const it = []; for (const k in src) { const c = src[k] * (ll(top, k) - (alt ? ll(alt, k) : 0)); if (c > 0.05) it.push({ word: origin[k], weight: Math.round(c * 1000) / 1000 }); }
      it.sort((a, b) => b.weight - a.weight); const seen = new Set(); return it.filter((x) => !seen.has(x.word) && seen.add(x.word)).slice(0, 4); };
    const evm = ev(km), evo = ev(ko), p = post[top];
    if (machine && !Object.keys(km).length) review.push('В записи станка нет признаков, известных модели');
    if (operator && !Object.keys(ko).length) review.push('В комментарии оператора нет признаков, известных модели');
    if (vm && vo && vm !== vo) review.push(`Источники расходятся: станок → «${catName(vm)}», оператор → «${catName(vo)}»`);
    if (p < 0.6) review.push('Низкая апостериорная оценка модели (< 0,60)');
    const q = (a) => a.map((e) => `«${e.word}»`).join(', '), parts = [];
    if (machine) parts.push(evm.length ? `Запись станка «${machine}» содержит признаки категории: ${q(evm)}${vm ? `; сама по себе указывает на «${catName(vm)}».` : '.'}` : `Запись станка «${machine}» не добавляет признаков в пользу этой категории${vm ? ` (сама по себе указывает на «${catName(vm)}»).` : '.'}`);
    else parts.push('Записи станка нет.');
    if (operator) parts.push(evo.length ? `Комментарий оператора «${operator}» содержит признаки: ${q(evo)}${vo ? `; сам по себе указывает на «${catName(vo)}».` : '.'}` : `Комментарий оператора «${operator}» не добавляет признаков в пользу этой категории${vo ? ` (сам по себе указывает на «${catName(vo)}»).` : '.'}`);
    else parts.push('Комментария оператора нет.');
    if (!machine || !operator) parts.push('Данных недостаточно для вывода по двум источникам — нужна проверка мастером.');
    else if (vm === top && vo === top) parts.push(`Оба источника согласованно указывают на «${catName(top)}».`);
    else parts.push(`Совокупность признаков сильнее указывает на «${catName(top)}», чем на альтернативу «${catName(alt)}».`);
    return res(top, alt, p, p - (alt ? post[alt] : 0), evm, evo, vm, vo, parts.join(' '));
  }
  const corrections = () => Object.values(st.details).flatMap((d) => d.events.filter((e) => e.master_category && !e.duplicate_of).map((e) => [e.master_category, e.machine_text || '', e.operator_text || '']));
  fit(st.retrained ? corrections() : []);

  // ---------- пересчёт аналитики после решения мастера ----------
  function recompute(d) {
    d.events.forEach((e) => { const ai = e.ai || {}; e.final_category = e.master_category || ai.category || null; e.final_category_name = catName(e.final_category); e.ai_category_name = catName(ai.category); });
    const group = (key) => { const o = {}; d.events.filter((e) => e.counted).forEach((e) => { const c = (key === 'ai' ? (e.ai || {}).category : e.final_category) || 'UNCLASSIFIED'; o[c] = o[c] || { category: c, name: catName(c), minutes: 0, count: 0 }; o[c].minutes += e.effective_min; o[c].count++; }); return Object.values(o).sort((a, b) => b.minutes - a.minutes); };
    d.breakdown = group('final'); d.breakdown_ai = group('ai');
    const real = d.events.filter((e) => !e.duplicate_of), n = real.length || 1, c = d.completeness;
    c.reviewed_by_master = real.filter((e) => e.master_status === 'confirmed' || e.master_status === 'changed').length / n;
    c.needs_review = real.filter((e) => (e.ai || {}).needs_review && e.master_status === 'pending').length;
    d.insights = d.insights.filter((x) => x.kind !== 'reason' && x.kind !== 'review');
    const extra = [];
    if (d.breakdown.length) { const b = d.breakdown[0]; extra.push({ kind: 'reason', text: `Основная причина простоя — «${b.name}»: ${Math.round(b.minutes)} мин (${b.count} ост.).`, basis: 'категории AI с учётом решений мастера' }); }
    if (c.needs_review) extra.push({ kind: 'review', text: `${c.needs_review} остановк(а/и) требуют проверки мастером: AI отметил неоднозначность или нехватку данных.`, basis: 'AI-модуль' });
    const li = d.insights.findIndex((x) => x.kind === 'loss');
    d.insights.splice(li + 1, 0, ...extra);
    d.master_log = st.log.filter((l) => l.shift_id === d.shift.id);
    return d;
  }
  Object.values(st.details).forEach(recompute);

  function review(eid, action, category, comment) {
    const d = Object.values(st.details).find((x) => x.events.some((e) => e.id === eid)); if (!d) throw new Error('Событие не найдено');
    const e = d.events.find((x) => x.id === eid), aiCat = (e.ai || {}).category, old = e.master_category || aiCat;
    let cat, status;
    if (action === 'confirm') { cat = e.master_category || aiCat; if (!cat) throw new Error('Нечего подтверждать: выберите категорию'); status = cat === aiCat ? 'confirmed' : 'changed'; }
    else if (action === 'change') { if (!cats().some((c) => c.id === category)) throw new Error('Категория отсутствует в справочнике'); cat = category; status = category === aiCat ? 'confirmed' : 'changed'; }
    else if (action === 'comment') { cat = e.master_category; status = e.master_status || 'pending'; }
    else throw new Error('Неизвестное действие');
    e.master_category = cat; e.master_status = status; e.master_at = nowIso(); if (comment != null) e.master_comment = comment;
    st.log.unshift({ id: st.log.length + 1, event_id: eid, shift_id: d.shift.id, at: nowIso(), action, old_category: old, new_category: cat, comment });
    recompute(d); save(); return d;
  }

  function compare() {
    return Object.values(st.details).map((d) => { const m = d.metrics; return { id: d.shift.id, equipment_id: d.shift.equipment_id, date: d.shift.date, mode: d.shift.mode, mode_label: d.mode_label,
      oee: m.oee, availability: m.availability, performance: m.performance, quality: m.quality, downtime_min: m.inputs.downtime_min, total_count: m.inputs.total_count,
      scrap_count: m.inputs.scrap_count, top_reason: d.breakdown[0] ? d.breakdown[0].name : null, warnings: d.completeness.warnings, needs_review: d.completeness.needs_review, reviewed: d.completeness.reviewed_by_master }; });
  }
  function erp(sid) {
    const d = st.details[sid], sh = d.shift, m = d.metrics, i = m.inputs;
    return { format: 'qazflow.shift.v1', adapter: 'Демонстрационный адаптер 1С:ERP (формат обмена подлежит согласованию с «Аридой»)', generated_at: nowIso(),
      equipment_id: sh.equipment_id, shift_id: sh.id, data_mode: d.mode_label, date: sh.date, shift_start: sh.planned_start, shift_end: sh.planned_end, product: sh.product,
      plan_qty: m.plan.plan_qty, plan_source: m.plan.plan_source, output_qty: i.total_count, good_qty: i.good_count, scrap_qty: i.scrap_count,
      run_time_min: i.run_time_min, downtime_min: i.downtime_min, planned_time_min: i.planned_time_min, availability: m.availability, performance: m.performance, quality: m.quality, oee: m.oee,
      stops: d.events.filter((e) => e.counted).map((e) => ({ event_id: e.id, start: e.start, end: e.end, duration_min: e.effective_min, reason_code: e.final_category, reason_name: e.final_category_name,
        ai_reason_code: (e.ai || {}).category, master_review: e.master_status, master_comment: e.master_comment })),
      master_review_complete: d.completeness.reviewed_by_master >= 1, warnings: m.warnings.filter((w) => w.level !== 'info').map((w) => w.message) };
  }

  // ---------- Copilot (порт qazflow/copilot.py) ----------
  const pc = (x) => (x == null ? '—' : (Math.round(x * 10000) / 100).toString().replace('.', ',') + '%');
  const mn = (x) => (x == null ? '—' : Math.round(x) + ' мин');
  const INTENTS = [['why_oee', ['почему', 'oee', 'оее', '76', 'эффективн']], ['where_lost', ['где', 'потеря', 'потерял', 'больше всего', 'куда']], ['frequent', ['чаще', 'частая', 'частый', 'встречается', 'основная причина']],
    ['master', ['мастер', 'после решения', 'изменил', 'структура', 'переклассиф']], ['attention', ['внимани', 'требуют', 'проблем', 'риск', 'проверить']], ['compare', ['сравн', 'смены', 'лучш', 'худш']]];
  function copilot(sid, q) {
    const ql = (q || '').toLowerCase(), sc = Object.fromEntries(INTENTS.map(([n, ks]) => [n, ks.filter((k) => ql.includes(k)).length]));
    let intent = Object.keys(sc).reduce((a, b) => (sc[b] > sc[a] ? b : a)); if (!sc[intent]) intent = 'help';
    if (intent === 'compare' && !ql.includes('сравн') && sc.where_lost >= sc.compare) intent = 'where_lost';
    const d = st.details[sid], m = d.metrics, wf = m.waterfall, i = m.inputs; let txt, basis = [`Смена ${sid} · ${d.mode_label}`];
    if (intent === 'why_oee') { txt = `OEE = Доступность × Производительность × Качество = ${pc(m.availability)} × ${pc(m.performance)} × ${pc(m.quality)} = ${pc(m.oee)}.\n• Доступность: работа ${mn(i.run_time_min)} из ${mn(i.planned_time_min)} плана — простой ${mn(i.downtime_min)}.\n• Производительность: идеальное время ${Math.round(i.ideal_time_s)} с (${i.ideal_cycle_s} с × ${i.total_count} шт) против ${Math.round(i.run_time_min * 60)} с работы — потеря ${mn(wf.loss_performance_min)}.\n• Качество: ${i.good_count} годных из ${i.total_count} — брак ${i.scrap_count} шт, потеря ${mn(wf.loss_quality_min)}.\nПолезное время: ${mn(wf.fully_productive_min)} из ${mn(wf.planned_min)}.`; basis.push('Математический модуль OEE'); }
    else if (intent === 'where_lost') { const l = [['остановки (доступность)', wf.loss_availability_min], ['сниженная скорость (производительность)', wf.loss_performance_min], ['брак (качество)', wf.loss_quality_min]].sort((a, b) => b[1] - a[1]);
      txt = 'Потери времени смены:\n' + l.map(([n, v]) => `• ${n}: ${mn(v)}`).join('\n') + (d.breakdown[0] ? `\nВнутри простоев больше всего — «${d.breakdown[0].name}»: ${mn(d.breakdown[0].minutes)}.` : ''); basis.push('Водопад потерь', 'Категории остановок (итоговые)'); }
    else if (intent === 'frequent') { if (!d.breakdown.length) txt = 'В смене нет учтённых остановок.'; else { const bc = d.breakdown.reduce((a, b) => (b.count > a.count ? b : a)); txt = `По числу остановок чаще всего — «${bc.name}» (${bc.count}).\nПо длительности — «${d.breakdown[0].name}» (${mn(d.breakdown[0].minutes)}).\nКатегории учитывают решения мастера, где они есть.`; } basis.push('Категории остановок (итоговые)'); }
    else if (intent === 'master') { const ch = d.events.filter((e) => e.master_status === 'changed'), cf = d.events.filter((e) => e.master_status === 'confirmed'); const lines = [`Мастер подтвердил ${cf.length} и изменил ${ch.length} категорий.`];
      ch.forEach((e) => lines.push(`• ${e.id} (${mn(e.effective_min)}): AI «${e.ai_category_name}» → мастер «${e.final_category_name}».`));
      const a = Object.fromEntries(d.breakdown_ai.map((b) => [b.category, b.minutes])), f = Object.fromEntries(d.breakdown.map((b) => [b.category, b.minutes]));
      [...new Set([...Object.keys(a), ...Object.keys(f)])].sort().forEach((c) => { if (Math.abs((a[c] || 0) - (f[c] || 0)) > 1e-9) lines.push(`• «${catName(c)}»: ${mn(a[c] || 0)} → ${mn(f[c] || 0)}`); });
      lines.push(`Общий простой не изменился: ${mn(i.downtime_min)}; OEE не изменился: ${pc(m.oee)}.`); txt = lines.join('\n'); basis.push('Журнал решений мастера', 'Категории AI vs итоговые'); }
    else if (intent === 'attention') { const it = [[m.availability, 'Доступность'], [m.performance, 'Производительность'], [m.quality, 'Качество']].filter((x) => x[0] != null).sort((a, b) => a[0] - b[0]);
      const lines = [it.length ? `Самая низкая составляющая — ${it[0][1]} (${pc(it[0][0])}).` : 'Составляющие не рассчитаны.'];
      if (d.completeness.needs_review) lines.push(`Остановок, ожидающих проверки мастером: ${d.completeness.needs_review}.`);
      const w = m.warnings.filter((x) => x.level !== 'info'); if (w.length) lines.push('Предупреждения данных:\n' + w.slice(0, 5).map((x) => '• ' + x.message).join('\n'));
      if (m.plan.shortfall_qty > 0) lines.push(`Недовыпуск относительно ${m.plan.plan_source === 'file' ? 'плана из файла' : 'расчётной мощности (план в источнике не задан)'}: ${Math.round(m.plan.shortfall_qty)} шт.`);
      lines.push('Рекомендации носят информационный характер и требуют проверки ответственными специалистами.'); txt = lines.join('\n'); basis.push('Расчёт OEE', 'Проверка данных', 'AI-модуль'); }
    else if (intent === 'compare') { const rows = compare().sort((a, b) => (b.oee || 0) - (a.oee || 0)); txt = ['Смены (OEE · доступность · производительность · качество · простой):', ...rows.map((r) => `• ${r.id} ${r.equipment_id} [${r.mode_label}]: ${pc(r.oee)} · ${pc(r.availability)} · ${pc(r.performance)} · ${pc(r.quality)} · ${mn(r.downtime_min)}`),
      'Внимание: в сравнении смешаны режимы данных (пример/демо) — сравнивать их как реальные нельзя.'].join('\n'); basis = ['Расчёт OEE по всем сменам']; }
    else txt = 'Я отвечаю по данным выбранной смены. Примеры вопросов:\n• Почему OEE этой смены такой?\n• Где мы потеряли больше всего времени?\n• Какая причина простоя встречается чаще?\n• Как изменилась структура простоев после решения мастера?\n• Какие показатели требуют внимания?\n• Сравни доступные смены.';
    return { intent, answer: txt, basis, engine: 'templates', engine_label: 'Шаблоны по рассчитанным данным (офлайн)' };
  }

  // ---------- маршрутизация «API» ----------
  function route(method, path, q, body) {
    const p = path.replace(/^\/api\//, '').split('/').map(decodeURIComponent);
    if (p[0] === 'reasons') return D.reasons;
    if (p[0] === 'shifts' && p.length === 1) return compare();
    if (p[0] === 'shifts') { const d = st.details[p[1]]; if (!d) throw new Error('Смена не найдена'); return d; }
    if (p[0] === 'stops') return Object.values(st.details).flatMap((d) => d.events.map((e) => ({ id: e.id, shift_id: e.shift_id, start: e.start, end: e.end, machine_text: e.machine_text, operator_text: e.operator_text,
      final_category: e.final_category, final_category_name: e.final_category_name, ai_category_name: e.ai_category_name, master_status: e.master_status, duplicate_of: e.duplicate_of, counted: e.counted,
      effective_min: e.effective_min, raw_duration_min: e.raw_duration_min, equipment_id: d.shift.equipment_id, mode: d.shift.mode, ai_category: (e.ai || {}).category, needs_review: (e.ai || {}).needs_review })));
    if (p[0] === 'events' && p[2] === 'review') return review(p[1], body.action, body.category, body.comment);
    if (p[0] === 'events' && p[2] === 'reclassify') { const d = Object.values(st.details).find((x) => x.events.some((e) => e.id === p[1])); const e = d.events.find((x) => x.id === p[1]); e.ai = classify(e.machine_text, e.operator_text); recompute(d); save(); return e.ai; }
    if (p[0] === 'ai' && p[1] === 'classify') return classify(body.machine, body.operator);
    if (p[0] === 'ai' && p[1] === 'retrain') { fit(corrections()); st.retrained = true; save(); return { model: Object.assign({}, D.ai.model, { master_examples: masterN }) }; }
    if (p[0] === 'ai') return Object.assign({}, D.ai, { model: Object.assign({}, D.ai.model, { master_examples: masterN }) });
    if (p[0] === 'llm') { if (method === 'GET') return { available: false, engine_label: 'нет сервера' }; throw new Error('LLM сервера недоступна в веб-демо'); }
    if (p[0] === 'copilot') return copilot(body.shift_id, body.question);
    if (p[0] === 'erp' && p[1] === 'preview') return erp(q.get('shift') || 'S01');
    if (p[0] === 'erp' && p[1] === 'log') return st.erp;
    if (p[0] === 'erp' && p[1] === 'export') { const pl = erp(body.shift_id), note = 'Веб-демо: файл обмена сформирован в браузере (просмотр JSON). Передача в 1С не выполнялась: нет API, прав доступа и тестового контура.';
      st.erp.unshift({ at: nowIso(), shift_id: body.shift_id, records: pl.stops.length + 1, status: 'file_created', file: `${body.shift_id}.json (в браузере)`, note }); save(); return { file: `${body.shift_id}.json`, records: pl.stops.length + 1, status: 'file_created', note }; }
    if (p[0] === 'bridge') return { imports: [], erp: st.erp, shifts: compare(), last_import: null };
    if (p[0] === 'import') throw new Error('В веб-демо импорт файлов недоступен. Запустите локальную версию: python run.py');
    if (p[0] === 'reset-demo') { st = { details: clone(initial), log: [], erp: [] }; Object.values(st.details).forEach(recompute); fit([]); save(); return { ok: true }; }
    throw new Error('Неизвестный маршрут');
  }
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, opts = {}) => {
    const u = new URL(url, location.href);
    if (!u.pathname.startsWith('/api/')) return realFetch(url, opts);
    try {
      const data = route(opts.method || 'GET', u.pathname, u.searchParams, opts.body ? JSON.parse(opts.body) : {});
      return new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
    } catch (e) { return new Response(JSON.stringify({ error: e.message }), { status: 400, headers: { 'content-type': 'application/json' } }); }
  };

  // ---------- эмулятор: EventSource по заранее рассчитанным снимкам ----------
  window.EventSource = class {
    constructor(url) {
      const q = new URL(url, location.href).searchParams, sid = q.get('shift'), speed = +q.get('speed') || 10, from = q.get('from');
      this.h = {}; this.snaps = D.snaps[sid]; this.marks = D.marks[sid];
      this.i = from ? Math.max(0, this.snaps.findIndex((s) => s.t >= from)) : 0;
      const det = st.details[sid];
      this.emitted = new Set(this.marks.filter((m) => m.t < this.snaps[this.i].t).map((m) => m.t + m.kind + m.event_id));
      setTimeout(() => this.emit('hello', { from: this.snaps[this.i].t, source_label: `Симуляция на основе: ${det.mode_label}` }), 0);
      this.timer = setInterval(() => this.step(), 60000 / speed); setTimeout(() => this.step(), 10);
    }
    addEventListener(n, f) { this.h[n] = f; }
    emit(n, data) { if (this.h[n]) this.h[n]({ data: JSON.stringify(data) }); }
    step() {
      const s = this.snaps[this.i]; if (!s) return;
      this.marks.forEach((m) => { const k = m.t + m.kind + m.event_id; if (m.t <= s.t && !this.emitted.has(k)) { this.emitted.add(k); this.emit(m.kind, m); } });
      this.emit('tick', s);
      if (this.i >= this.snaps.length - 1) { this.emit('done', { t: s.t }); this.close(); return; }
      this.i++;
    }
    close() { clearInterval(this.timer); }
  };

  // загрузки и печать в рамке просмотра недоступны — показываем данные вместо скачивания
  document.addEventListener('click', (ev) => {
    const a = ev.target.closest('a[href^="/api/"], a[href^="/samples/"]');
    const pr = ev.target.closest('#printBtn');
    if (!a && !pr) return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    const t = document.getElementById('toast');
    t.className = 'toast'; t.hidden = false;
    t.innerHTML = 'В веб-демо скачивание и печать недоступны. Отчёт виден на странице, JSON — в разделе «Интеграция с 1С». Полная версия: <span class="mono">python run.py</span>';
    setTimeout(() => (t.hidden = true), 6000);
  }, true);
})();
