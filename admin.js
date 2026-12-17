// Админ-панель мини-приложения (tickets/admin-panel.md): раздел «⚙️ Админ» — сводка, календарь, сезон, конкурс, карты и замены,
// рекорды, посещения, журнал; ✏️ на карте героя и в профиле игрока (окно поверх страницы). Грузит только страница админа в Telegram
// на нашем адресе (index.html, loadAdmin). Действия — POST /api/admin/*: бот зовёт те же функции, что у своих команд.
// Опасное бот спрашивает сам ({ need: 'confirm' }) — здесь окно «Точно?» и повтор с confirm.
// Пользуется функциями страницы: $, esc, fmt, E, MEDIA, showTab, tgInitData, heroByCode, loadVisits, renderVisits, refreshBotFiles.
(() => {
  const SUBS = [
    ['summary', '📋 Сводка'], ['calendar', '📅 Календарь'], ['planner', '📅 Расписание сезона'], ['season', '🏆 Сезон'], ['contest', '🎲 Конкурс'],
    ['cards', '🃏 Карты'], ['twins', '🔗 Твинки?'], ['records', '🥇 Рекорды'], ['visits', '👁 Посещения'], ['log', '🧾 Журнал'],
  ];
  SUBS.splice(SUBS.findIndex(([id]) => id === 'cards'), 0, ['amulets', '🧿 Амулеты']); // tickets/amulets.md
  SUBS.splice(SUBS.findIndex(([id]) => id === 'cards'), 0, ['evolution', '✨ Эволюция']); // tickets/evolution-calc.md
  SUBS.splice(SUBS.findIndex(([id]) => id === 'twins') + 1, 0, ['unknown', '❓ Чьи крутки']); // tickets/admin-unknown.md
  const LOAD = { unknown: 'unknown', evolution: 'evolution', amulets: 'amulets', summary: 'summary', calendar: 'events', planner: 'planner', season: 'season', contest: 'contest', cards: 'cards', twins: 'twins', log: 'log' };
  const st = {
    sub: 'summary', data: {}, loading: '', error: '', expired: '', msg: null,
    form: null,          // календарь: { id, f: { title, start, end, time, every, ours, text }, preview, error }
    bank: { amount: '', comment: '' }, shares: null, end: { date: '', time: '' }, nick: { nick: '', id: '' }, recountHint: false,
    confirm: null,       // { action, body, text }
    sheet: null,         // окно ✏️: { kind: 'card' | 'banner' | 'tags', code, skin, id, data, error }
    tagForm: { text: '', emoji: '', color: 'gray', q: '' }, // окно «🏷 Теги»: свой тег и поиск основного
    photos: {},          // id предложения → blob: URL новой картинки
    plan: { season: '', plan: null, base: null, variant: 0, saving: false, dirty: false, saveError: '', timer: 0, post: false, importText: '' }, // «📅 Расписание сезона»
    imp: { title: '', items: [], sources: [], replace: false, reading: false, error: '', done: 0, total: 0, result: null }, // «📦 Картинки тайтла»
    amul: { form: null, tiers: null, shop: null, post: false }, // «🧿 Амулеты»: форма амулета, пороги и магазин в правке, текст для Telegram
    evo: { rates: null, cell: { rank: 'SSS', level: '', cost: '' } }, // «✨ Эволюция»: ставки в правке, форма поправки ячейки
    unk: { chat: '', q: {}, bound: {}, recount: false, poll: 0 }, // «❓ Чьи крутки»: чат, поиск игрока по нику, привязанные в этот раз
    secs: { days: 7, data: {}, loading: 0, error: '' }, // «👁 Посещения»: разделы из GoatCounter за 7 / 30 дней (tickets/admin-sections.md)
    showErrs: false,     // «Сводка»: последние ошибки под плиткой «Бот» (tickets/admin-health.md)
    mem: { open: false, data: null, loading: false, error: '' }, // «Сводка»: снимок памяти по клику на «Память» (tickets/bot-memory.md)
    topsPoll: 0,        // «Пересчитать топы»: опрос, пока идёт (tickets/admin-heroes.md, шаг 3)
    busy: false, poll: 0, previewTimer: 0,
  };

  // ---------- Запросы ----------
  async function call(action, body) {
    const r = await fetch(`api/admin/${action}`, {
      method: body ? 'POST' : 'GET', cache: 'no-store',
      headers: { Authorization: `tma ${tgInitData()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    let answer = null;
    try { answer = await r.json(); } catch (e) { /* не JSON: /api/ на сервере не настроен */ }
    if (r.status === 401) { st.expired = (answer && answer.error) || 'Вход устарел: открой мини-приложение заново'; throw new Error(st.expired); }
    if (!r.ok || !answer) throw new Error((answer && answer.error) || `Бот не ответил (${r.status})`);
    return answer;
  }
  async function load(sub = st.sub) {
    const what = LOAD[sub];
    if (!what) return;
    st.loading = sub;
    render();
    try {
      st.data[what] = await call(what === 'planner' && st.plan.season ? `planner?season=${encodeURIComponent(st.plan.season)}` : what);
      if (what === 'planner') setPlanner(st.data.planner);
      st.error = '';
    } catch (e) { st.error = e.message; }
    st.loading = '';
    render();
    if (what === 'contest') pollRecount();
    if (what === 'unknown') pollUnknown();
    if (what === 'summary') loadTops();
  }
  // Действие: ответ бота — на месте (msg), введённое в форму не сбрасывается. Подтверждение — окно, потом тот же запрос с confirm.
  async function act(action, body, { where = st.sub, after } = {}) {
    if (st.busy) return null;
    st.busy = true;
    render();
    let res = null;
    try {
      res = await call(action, body);
      if (res.need === 'confirm') { st.confirm = { action, body, text: res.text, where, after }; return res; }
      st.msg = res.ok ? { where, ok: true, text: res.text || 'Готово.' } : { where, ok: false, text: res.error || 'Не вышло.' };
      if (res.season !== undefined) st.data.season = { ...(st.data.season || {}), ...pick(res, ['season', 'log', 'chat', 'feed', 'remind', 'end']) };
      if (res.events) st.data.events = { ...(st.data.events || {}), events: res.events };
      if (res.contest !== undefined) st.data.contest = pick(res, ['contest', 'recount', 'recounting']);
      if (res.offers !== undefined && res.artOnly !== undefined) st.data.cards = pick(res, ['artOnly', 'grayFix', 'offers']);
      if (st.sheet && st.sheet.kind === 'card' && res.pics) st.sheet.data = res;
      if (st.sheet && st.sheet.kind === 'banner' && res.hist) st.sheet.data = res;
      if (st.sheet && st.sheet.kind === 'tags' && res.twins) st.sheet.data = res;
      if (res.pairs) st.data.twins = { pairs: res.pairs };
      if (res.job && res.chats) st.data.unknown = pick(res, ['chats', 'contest', 'job']);
      if (res.planner) setPlanner(res.planner);
      if (res.rows && res.amulets) st.data.amulets = res;
      if (res.rates && res.cells) st.data.evolution = res;
      if (res.progress !== undefined && res.enabled !== undefined) st.data.tops = pick(res, ['enabled', 'runner', 'job', 'progress']);
      if (res.ok && after) after(res);
      if (res.ok) freshSite(); // сайт — следом за ботом
    } catch (e) {
      st.msg = { where, ok: false, text: e.message };
    } finally {
      st.busy = false;
      render();
    }
    if (res && res.contest !== undefined) pollRecount();
    if (res && res.job) pollUnknown();
    if (res && res.progress !== undefined) pollTops();
    return res;
  }
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
  // Файлы бота на странице (cards.json, profiles.json, events.json, tags.json) — перечитать сейчас, без ожидания: страница перерисуется сама.
  function freshSite() {
    setTimeout(() => {
      if (typeof botFiles !== 'undefined') botFiles.at = 0;
      if (typeof refreshBotFiles === 'function') refreshBotFiles();
    }, 2500);
  }

  // «❓ Чьи крутки»: поиск идёт у бота в фоне — пока он идёт и раздел открыт, спрашиваем раз в 3 секунды.
  function pollUnknown() {
    clearTimeout(st.unk.poll);
    const d = st.data.unknown;
    if (!d || !d.job.running || st.sub !== 'unknown' || $('view-admin').hidden) return;
    st.unk.poll = setTimeout(async () => {
      try { st.data.unknown = await call('unknown'); } catch (e) { st.error = e.message; }
      render();
      pollUnknown();
    }, 3000);
  }

  // «Пересчитать топы» (tickets/admin-heroes.md, шаг 3): идёт около часа в отдельной службе — пока идёт и открыта «Сводка», раз в 10 секунд.
  const topsActive = (t) => !!(t && t.job && (t.job.state === 'running' || t.job.state === 'built'));
  async function loadTops() {
    try { st.data.tops = await call('tops'); } catch (e) { st.data.tops = { error: e.message }; }
    render();
    pollTops();
  }
  function pollTops() {
    clearTimeout(st.topsPoll);
    if (!topsActive(st.data.tops) || st.sub !== 'summary' || $('view-admin').hidden) return;
    st.topsPoll = setTimeout(loadTops, 10000);
  }

  // Пересчёт идёт в фоне у бота: пока он идёт и открыт «Конкурс», спрашиваем раз в 3 секунды.
  function pollRecount() {
    clearTimeout(st.poll);
    const c = st.data.contest;
    if (!c || !c.recounting || st.sub !== 'contest' || $('view-admin').hidden) return;
    st.poll = setTimeout(async () => {
      try { st.data.contest = await call('contest'); } catch (e) { st.error = e.message; }
      // Пересчёт закончился: строка «Пересчитываю…» больше не нужна — итог в блоке «Последний пересчёт».
      if (!st.data.contest.recounting && st.msg && st.msg.where === 'contest' && st.msg.recount) st.msg = null;
      render();
      pollRecount();
    }, 3000);
  }

  // ---------- Вид ----------
  const h = (s) => esc(String(s === undefined || s === null ? '' : s));
  const mskTime = (iso) => { if (!iso) return '—'; const d = new Date(Date.parse(iso) + 3 * 3600 * 1000); return `${d.toISOString().slice(8, 10)}.${d.toISOString().slice(5, 7)} ${d.toISOString().slice(11, 16)} МСК`; };
  const mskSec = (sec) => (sec ? mskTime(new Date(sec * 1000).toISOString()) : '—');
  const ago = (iso) => { if (!iso) return ''; const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? `${m} мин назад` : m < 48 * 60 ? `${Math.round(m / 60)} ч назад` : `${Math.round(m / 1440)} дн назад`; };
  const msgHtml = (where) => (st.msg && st.msg.where === where ? `<p class="adm-msg ${st.msg.ok ? 'ok' : 'bad'}" role="status">${h(st.msg.text).replace(/\n/g, '<br>')}</p>` : '');
  const tile = (label, value, sub, go) => `<button type="button" class="stat-tile adm-tile" ${go ? `data-adm-sub="${go}"` : 'disabled'}><span class="small muted">${label}</span><b>${value}</b>${sub ? `<span class="small muted">${sub}</span>` : ''}</button>`;
  // «Состояние» (tickets/admin-health.md): МБ и ГБ по-русски, ⚠️ — от 80 % предела памяти и меньше 1 ГБ диска.
  const mb = (bytes) => fmt(Math.round(bytes / 1048576));
  const gb = (bytes) => { const g = bytes / 1073741824; return `${g < 10 ? g.toFixed(1).replace('.', ',').replace(/,0$/, '') : fmt(Math.round(g))} ГБ`; };
  function healthTiles(hl) {
    const m = hl.memory;
    const d = hl.disk;
    const warnMem = m && m.limit && m.rss >= 0.8 * m.limit;
    const memBtn = (label, value, sub) => `<button type="button" class="stat-tile adm-tile" data-adm-mem aria-expanded="${!!st.mem.open}"><span class="small muted">${label} · ${st.mem.open ? 'спрятать ▴' : 'подробно ▾'}</span><b>${value}</b><span class="small muted">${sub}</span></button>`;
    return `${m ? memBtn('Память', `${warnMem ? '⚠️ ' : ''}${mb(m.rss)} МБ${m.limit ? ` из ${mb(m.limit)}` : ''}`, `пик за сутки ${mb(m.peak)} МБ`) : ''}
      ${d ? tile('Диск', `${d.free < 1073741824 ? '⚠️ ' : ''}свободно ${gb(d.free)}`, 'раздел с данными бота', '') : ''}`;
  }
  // Плитка «Бот»: по нажатию — последние ошибки (время и первая строка), ещё раз — спрятать.
  function botTile(hl) {
    const sub = `ошибок за сутки: ${hl.errors === null || hl.errors === undefined ? '—' : fmt(hl.errors)} · версия ${hl.version ? h(hl.version) : '—'}`;
    const can = Array.isArray(hl.recentErrors);
    return `<button type="button" class="stat-tile adm-tile" ${can ? `data-adm-errs aria-expanded="${!!st.showErrs}"` : 'disabled'}><span class="small muted">Бот${can ? ` · ${st.showErrs ? 'спрятать ошибки ▴' : 'последние ошибки ▾'}` : ''}</span><b>${hl.startedAt ? `с ${mskTime(hl.startedAt)}` : '—'}</b><span class="small muted">${sub}</span></button>`;
  }
  function errorsHtml(hl) {
    if (!st.showErrs || !Array.isArray(hl.recentErrors)) return '';
    return `<article class="card adm-errs"><h2>Последние ошибки</h2>${hl.recentErrors.length
      ? `<ul class="adm-list">${hl.recentErrors.map((x) => `<li><span>${h(x.text)}</span><span class="small muted">${mskTime(x.at)}</span></li>`).join('')}</ul>`
      : '<p class="small muted">С запуска ошибок нет.</p>'}</article>`;
  }
  // «Память» подробно (tickets/bot-memory.md): МБ процесса и службы, размеры структур, по часам — что растёт.
  function memHtml() {
    const mm = st.mem;
    if (!mm.open) return '';
    if (mm.loading && !mm.data) return '<article class="card adm-errs"><h2>Память</h2><p class="small muted">Загружаю…</p></article>';
    if (mm.error) return `<article class="card adm-errs"><h2>Память</h2><p class="adm-msg bad">${h(mm.error)}</p></article>`;
    const d = mm.data || {};
    const s = d.now;
    if (!s) return '<article class="card adm-errs"><h2>Память</h2><p class="small muted">Бот не прислал снимок (старая версия бота).</p></article>';
    const n = (v) => (v === null || v === undefined ? '—' : fmt(v));
    const row = (a, b) => `<li><span>${h(a)}</span><span class="small muted">${b}</span></li>`;
    const head = [
      row('Процесс (rss)', `${n(s.rss)} МБ`),
      row('Куча V8: занято / выделено', `${n(s.heapUsed)} / ${n(s.heapTotal)} МБ`),
      row('Вне кучи (external / arrayBuffers)', `${n(s.external)} / ${n(s.arrayBuffers)} МБ`),
      row('Предел кучи V8', `${n(s.heapLimit)} МБ`),
      ...(s.svc !== null || s.swap !== null ? [row('Служба (cgroup) / swap', `${n(s.svc)} / ${n(s.swap)} МБ`)] : []),
    ].join('');
    const sizes = (s.sizes || []).map((x) => row(x.name, n(x.n))).join('');
    const res = (s.resources || []).map((x) => `${h(x.name)} ${n(x.n)}`).join(' · ');
    const hours = (d.hours || []).map((x) => row(mskTime(x.at), `rss ${n(x.rss)} · куча ${n(x.heapUsed)}/${n(x.heapTotal)} · ext ${n(x.external)}${x.swap !== null && x.swap !== undefined ? ` · swap ${n(x.swap)}` : ''}`)).join('');
    return `<article class="card adm-errs"><h2>Память · ${mskTime(s.at)}</h2>
      <ul class="adm-list">${head}</ul>
      ${sizes ? `<h3>Размеры (записей)</h3><ul class="adm-list">${sizes}</ul>` : ''}
      ${res ? `<p class="small muted">Ресурсы процесса: ${res}</p>` : ''}
      <h3>По часам, МБ</h3>${hours ? `<ul class="adm-list">${hours}</ul>` : '<p class="small muted">Первый замер — через 5 минут после запуска, дальше раз в час.</p>'}
    </article>`;
  }
  async function toggleMem() {
    const mm = st.mem;
    mm.open = !mm.open;
    if (!mm.open) { render(); return; }
    mm.loading = true;
    mm.error = '';
    render();
    try { mm.data = await call('memory'); } catch (e) { mm.error = e.message; }
    mm.loading = false;
    render();
  }
  const busy = () => (st.busy ? ' disabled' : '');

  function summaryHtml() {
    const d = st.data.summary;
    if (!d) return '';
    const c = d.contest;
    const hl = d.health || {};
    const off = hl.offsite;
    const bk = hl.backup;
    return `<div class="stat-tiles adm-tiles">
      ${tile('Конкурс', c ? h(c.name) : 'не идёт', c ? `${c.week && c.week.n ? `неделя ${c.week.n} · ` : ''}участников ${fmt(c.players)}${c.leader ? ` · лидер ${h(c.leader.name)} (${fmt(c.leader.points)})` : ''}${c.endsAt ? ` · до ${mskSec(c.endsAt)}` : ''}${d.recounting ? ' · идёт пересчёт' : ''}` : 'ручной — /contest_start в чате', 'contest')}
      ${tile('Следующий «Рекрут-Фест»', d.fest ? h(E.calRangeText(d.fest.start, d.fest.end, false)) : 'нет в календаре', d.fest ? `${d.fest.going ? 'идёт · ' : ''}чат: ${d.fest.chat ? h(d.fest.chat) : '⚠️ не задан'} · лента: ${d.fest.feed ? h(d.fest.feed) : 'нет'}` : '+ Событие в календаре', 'calendar')}
      ${tile('Банк сезона', d.bank ? `${fmt(d.bank.bank)} 💎` : '—', d.bank ? h(d.bank.season) : 'нет сезона в календаре', 'season')}
      ${tile('Посещения', d.visits ? `${fmt(d.visits.today)} сегодня` : '—', d.visits ? `${fmt(d.visits.week)} за 7 дней` : '', 'visits')}
      ${tile('Замены картинок', fmt(d.offers || 0), d.offers ? 'ждут решения' : 'очередь пуста', 'cards')}
      ${botTile(hl)}
      ${healthTiles(hl)}
      ${tile('Внешняя копия', off && off.okAt ? ago(off.okAt) : 'ещё не было', off && off.fails ? `⚠️ неудачных подряд: ${off.fails}` : off && off.okAt ? `удачно, ${mskTime(off.okAt)}` : '', '')}
      ${tile('Ночная копия', bk ? (bk.ok ? ago(bk.at) : '⚠️ ошибка') : 'нет данных', bk ? mskTime(bk.at) : 'на сервере ~/backups', '')}
    </div>${errorsHtml(hl)}${memHtml()}
    <article class="card"><h2>🗂 База героев</h2><p class="small muted">Тайтлы, герои, скины, сезоны, переименования — тот же редактор, что на странице claude.ai, но база на сервере. Правки сохраняются сразу; на сайт — после «Пересчитать топы» (около часа).</p>
      <div class="tools"><a class="btn mini" href="?base=1">Открыть редактор</a>${topsButton()}</div>${topsHtml()}${msgHtml('tops')}</article>`;
  }

  // «Пересчитать топы»: состояние сборки на сервере.
  const span = (ms) => { const m = Math.max(1, Math.round(ms / 60000)); return m < 90 ? `${m} мин` : `${Math.floor(m / 60)} ч ${m % 60} мин`; };
  function topsButton() {
    const t = st.data.tops;
    if (!t || t.error || !t.enabled) return '';
    if (t.job && t.job.state === 'running') return `<button class="btn ghost mini" data-adm-do="tops_stop"${busy()}>⏹ Остановить пересчёт</button>`;
    return `<button class="btn mini" data-adm-do="tops_build"${busy()}${topsActive(t) ? ' disabled' : ''}>🔁 Пересчитать топы</button>`;
  }
  function topsHtml() {
    const t = st.data.tops;
    if (!t) return '';
    if (t.error) return `<p class="small muted">Пересчёт топов: ${h(t.error)}</p>`;
    if (!t.enabled) return '<p class="small muted">Пересчёт топов на сервере выключен: data.json собирается на ноутбуке из «Скачать файл для сайта».</p>';
    const j = t.job;
    const p = t.progress;
    if (!j) return '<p class="small muted">Топы на сервере ещё не пересчитывались.</p>';
    const counts = (c) => (c ? `тайтлов ${fmt(c.titles)}, героев ${fmt(c.heroes)}, сезонов ${fmt(c.seasons)}` : '');
    if (j.state === 'running') {
      const where = p ? `${p.pct}%${p.view ? ` · ${h(p.view)} (${fmt(p.viewAt + 1)} из ${fmt(p.views)})` : ''}${p.etaMs ? ` · осталось ≈ ${span(p.etaMs)}` : ''}` : 'служба сборки запускается…';
      return `<p class="small" role="status">⏳ Идёт пересчёт с ${mskTime(j.startedAt)}: ${where}</p><progress max="100" value="${p ? p.pct : 0}"></progress>`;
    }
    if (j.state === 'built') return `<p class="small" role="status">📤 Посчитано, кладу data.json на сайт…${j.error ? ` ${h(j.error)}` : ''}</p>`;
    if (j.state === 'published') {
      const pub = j.published || {};
      return `<p class="small">✅ Топы выложены ${mskTime(pub.at)} (${ago(pub.at)}): ${counts(pub.counts)}; считалось ${span(Date.parse(j.builtAt || pub.at) - Date.parse(j.startedAt))}${pub.peakRss ? `, пик памяти ${fmt(Math.round(pub.peakRss / 1048576))} МБ` : ''}.${pub.prev ? ' Прежний файл — data.prev.json.' : ''}</p>`;
    }
    if (j.state === 'stopped') return `<p class="small muted">Пересчёт остановлен ${mskTime(j.finishedAt)}. На сайте — прежний data.json.</p>`;
    return `<p class="adm-msg bad">⚠️ Пересчёт ${mskTime(j.startedAt)}: ${h(j.error || 'не удался')}</p>`;
  }

  // ---------- Календарь ----------
  const emptyEvent = () => ({ title: '', start: E.calToday(Date.now()), end: '', time: '', every: '', ours: false, text: '' });
  function eventForm() {
    const fm = st.form;
    const f = fm.f;
    const fest = /рекрут.?фест/i.test(f.title.replace(/ё/g, 'е'));
    return `<article class="card adm-form" id="admEventForm">
      <h2>${fm.id ? `✏️ Событие #${h(fm.id)}` : '+ Событие'}</h2>
      <label class="field">Эмодзи и название<input data-adm-ev="title" value="${h(f.title)}" maxlength="80" placeholder="🩸 Героический Штурм: D"></label>
      <div class="row">
        <label class="field">Начало<input type="date" data-adm-ev="start" value="${h(f.start)}"></label>
        <label class="field">Конец (если дольше дня)<input type="date" data-adm-ev="end" value="${h(f.end)}"></label>
        <label class="field">Время, МСК<input type="time" data-adm-ev="time" value="${h(f.time)}"></label>
        <label class="field">Повтор, каждые N дней<input type="number" min="1" max="366" inputmode="numeric" data-adm-ev="every" value="${h(f.every)}" placeholder="нет"></label>
      </div>
      <label class="check"><input type="checkbox" data-adm-ev="ours"${f.ours ? ' checked' : ''}> Наше событие (вид «наше»); иначе вид — по названию: «сезон», «рынок» или событие бота</label>
      <label class="field">Описание (по желанию)<textarea data-adm-ev="text" maxlength="500" style="min-height:70px">${h(f.text)}</textarea></label>
      ${fest ? '<p class="small muted">«Рекрут-Фест» — это неделя конкурса сезона: бот откроет её сам в 00:00 МСК первого дня.</p>' : ''}
      ${fm.preview && fm.preview.error ? `<p class="adm-msg bad">${h(fm.preview.error).replace(/\n/g, '<br>')}</p>` : ''}
      ${fm.preview && !fm.preview.error && fm.preview.note ? `<p class="adm-msg">${h(fm.preview.note).replace(/\n/g, '<br>')}</p>` : ''}
      ${fm.preview && fm.preview.line ? `<p class="small muted">Как команда: <code>/event_${fm.id ? `edit #${h(fm.id)}` : 'add'} ${h(fm.preview.line.split('\n')[0])}</code></p>` : ''}
      ${msgHtml('form')}
      <div class="actions"><button class="btn" data-adm-do="event_save"${busy()}>Сохранить</button><button class="btn ghost" data-adm-do="event_close">Закрыть</button></div>
    </article>`;
  }
  function calendarHtml() {
    const d = st.data.events;
    if (!d) return '';
    const list = d.events || [];
    const row = (ev) => {
      const at = ev.next || ev;
      return `<li class="adm-ev${ev.next ? '' : ' past'}"><span><b>${h(ev.title)}</b><span class="small muted"> · ${h(E.calRangeText(at.start, at.end))}${ev.time ? `, ${h(ev.time)}` : ''}${ev.every ? ` · каждые ${ev.every} дн.` : ''}${ev.going ? ' · идёт' : ''}${ev.next ? '' : ' · прошло'} · ${h((d.kinds || {})[ev.kind] || ev.kind)}</span>${ev.text ? `<span class="small muted adm-ev-text">${h(ev.text)}</span>` : ''}</span>
        <span class="actions"><button class="btn ghost mini" data-adm-do="event_edit" data-id="${h(ev.id)}" aria-label="Править">✏️</button><button class="btn ghost mini" data-adm-do="event_del" data-id="${h(ev.id)}" aria-label="Удалить" ${busy()}>🗑</button></span></li>`;
    };
    const now = list.filter((e) => e.next);
    const past = list.filter((e) => !e.next);
    return `${st.form ? eventForm() : '<div class="actions"><button class="btn" data-adm-do="event_new">+ Событие</button></div>'}
      ${msgHtml('calendar')}
      <article class="card"><h2>Идут и будут · ${now.length}</h2>${now.length ? `<ul class="adm-list">${now.map(row).join('')}</ul>` : '<p class="empty">Пусто.</p>'}</article>
      ${past.length ? `<details class="card"><summary>Прошли · ${past.length}</summary><ul class="adm-list">${past.map(row).join('')}</ul></details>` : ''}
      <p class="small muted">На сайте изменения — сразу. Запасной путь — команды /event_add, /event_edit, /event_del в личке бота.</p>`;
  }

  // ---------- Расписание сезона (tickets/event-planner.md) ----------
  // Правила и подсказки считает страница сразу (E.planCheck); черновик сохраняется у бота через секунду после правки.
  function setPlanner(d) {
    st.data.planner = d;
    st.plan.season = d.season.id;
    st.plan.plan = JSON.parse(JSON.stringify(d.plan));
    st.plan.base = null;
    st.plan.variant = 0;
    st.plan.dirty = false;
    st.plan.saveError = '';
  }
  const planEv = (key) => E.PLAN_EVENTS.find((e) => e.key === key);
  function planChanged() {
    st.plan.dirty = true;
    st.plan.saveError = '';
    clearTimeout(st.plan.timer);
    st.plan.timer = setTimeout(planSave, 1000);
    render();
  }
  async function planSave() {
    clearTimeout(st.plan.timer);
    const p = st.plan;
    if (!p.dirty || !p.plan) return true;
    if (p.saving) { p.timer = setTimeout(planSave, 500); return false; }
    p.saving = true;
    p.dirty = false;
    render();
    try {
      const res = await call('planner_save', { season: p.season, plan: { gaps: p.plan.gaps, blocks: p.plan.blocks } });
      if (st.data.planner && st.data.planner.season.id === p.season) Object.assign(st.data.planner.plan, { rev: res.rev, updatedAt: res.updatedAt, published: res.published });
      p.saveError = '';
    } catch (e) { p.saveError = e.message; p.dirty = true; }
    p.saving = false;
    render();
    return !p.saveError;
  }
  function plannerHtml() {
    const d = st.data.planner;
    if (!d || !st.plan.plan) return '';
    const p = st.plan.plan;
    const s = d.season;
    const chk = E.planCheck(p, d.history);
    const meta = d.plan;
    const status = s.closed ? 'сезон прошёл — только для подсказок'
      : meta.published ? (meta.published.rev === meta.rev && !st.plan.dirty ? `опубликовано ${mskTime(meta.published.at)}` : `опубликовано ${mskTime(meta.published.at)}, после этого есть правки`)
        : meta.source === 'import' ? 'взято из текста, не опубликовано' : 'черновик, не опубликовано';
    const saved = st.plan.saveError ? `<span style="color:var(--bad)">не сохранилось: ${h(st.plan.saveError)}</span>` : st.plan.saving ? 'сохраняю…' : st.plan.dirty ? 'есть несохранённые правки' : meta.updatedAt ? 'сохранено' : '';
    const names = { empty: '', draft: ' · черновик', import: ' · из текста', published: ' · ✓' };
    const seasons = `<div class="adm-subs" aria-label="Сезон">${d.seasons.map((x) => `<button type="button" class="chip" data-adm-do="plan_season" data-id="${h(x.id)}" aria-pressed="${x.id === s.id}">${h(x.name)}${names[x.status] || ''}</button>`).join('')}</div>`;
    const line = (x, cls) => `<li class="adm-plan-${cls}">${h(x.text)}</li>`;
    const rules = chk.errors.filter((x) => x.kind === 'rule');
    const fill = chk.errors.filter((x) => x.kind === 'fill');
    const cur = chk.current;
    const since = cur >= 0 ? chk.since(cur).filter((x) => planBlockKeys(p.blocks[cur]).indexOf(x.key) < 0) : [];
    const counter = chk.counts.map((c) => `<span class="chip adm-plan-count${c.low ? ' low' : ''}" title="${h(planEv(c.key).name)}">${planEv(c.key).emoji} ${c.n}${c.low ? ' ↓' : ''}</span>`).join('');
    const stormWin = chk.storm.window.filter((w) => w.ranks.length).map((w) => `${h(w.name)}: ${w.ranks.join(', ')}`).join(' · ');
    const hints = `<article class="card adm-plan-hints"><h2>Подсказки</h2>
      ${rules.length ? `<ul class="adm-plan-list">${rules.map((x) => line(x, 'bad')).join('')}</ul>` : '<p class="small" style="color:var(--good)">Жёсткие правила соблюдены.</p>'}
      ${fill.length ? `<ul class="adm-plan-list">${fill.map((x) => line(x, 'fill')).join('')}</ul>` : ''}
      ${chk.warnings.length ? `<ul class="adm-plan-list">${chk.warnings.map((x) => line(x, 'warn')).join('')}</ul>` : ''}
      <p class="small muted">Ивентов за сезон (↓ — меньше остальных):</p><div class="adm-plan-counts">${counter}</div>
      ${cur >= 0 ? `<p class="small"><b>Блок ${cur + 1}</b> — давно не было: ${since.map((x) => `${planEv(x.key).emoji} ${h(planEv(x.key).name)} — ${x.blocks === null ? 'ещё не было' : `${x.blocks} ${E.plural(x.blocks, 'блок', 'блока', 'блоков')} назад`}`).join(', ')}</p>` : ''}
      <p class="small">📗 Эпоха: ${chk.epoch.missing.length ? `ещё не было рангов ${chk.epoch.missing.join(', ')}` : 'все ранги за сезон есть'} · следующая — ${h(chk.epoch.next)}, в последней Эпохе — SS и SSS.</p>
      <p class="small">🩸 Штурм за 3 сезона: ${stormWin || 'ещё не было'} · ${chk.storm.need.length ? `нужны ${chk.storm.need.join(', ')}` : 'все 6 рангов есть'}.</p>
    </article>`;
    const n = p.blocks.length;
    const opts = (cell) => `<option value="">—</option>${E.PLAN_EVENTS.map((e) => `<option value="${e.key}" ${cell && cell.key === e.key ? ' selected' : ''}>${e.emoji} ${h(e.name)}</option>`).join('')}`;
    const ranksHtml = (cell, i, c) => {
      if (!cell) return '';
      if (cell.key === 'epoch') return `<div class="adm-plan-ranks">${E.PLAN_RANKS.map((r) => `<label><input type="checkbox" data-adm-rank="${i},${c},${r}" ${cell.ranks.includes(r) ? ' checked' : ''}${s.closed ? ' disabled' : ''}>${r}</label>`).join('')}</div>`;
      if (cell.key === 'storm') return `<select class="adm-plan-storm" data-adm-storm="${i},${c}" aria-label="Ранг Штурма" ${s.closed ? ' disabled' : ''}><option value="">ранг…</option>${E.PLAN_STORM_RANKS.map((r) => `<option${cell.ranks[0] === r ? ' selected' : ''}>${r}</option>`).join('')}</select>`;
      return '';
    };
    const blocks = p.blocks.map((b, i) => {
      const dt = chk.dates.blocks[i];
      const bad = chk.errors.some((x) => x.block === i && x.kind === 'rule');
      const marks = [i === 0 ? 'первый' : '', i % 2 === 0 && i <= n - 3 ? '🥡 Рекрут-Фест' : '', i === n - 1 ? 'последний: 💎 Престиж' : ''].filter(Boolean).join(' · ');
      return `<section class="adm-plan-block${bad ? ' bad' : ''}${i === cur ? ' cur' : ''}">
        <div class="adm-plan-head"><b>Блок ${i + 1}</b><span class="small muted">${h(E.planRangeText(dt.start, dt.end))}</span></div>
        ${marks ? `<p class="small muted adm-plan-mark">${marks}</p>` : ''}
        ${[0, 1, 2].map((c) => `<div class="adm-plan-cell"><select data-adm-plan="${i},${c}" aria-label="Блок ${i + 1}, ивент ${c + 1}" ${s.closed ? ' disabled' : ''}>${opts(b[c])}</select>${ranksHtml(b[c], i, c)}</div>`).join('')}
        ${i < n - 1 ? `<button type="button" class="btn ghost mini adm-plan-gap" data-adm-do="plan_gap" data-i="${i}" ${s.closed ? ' disabled' : ''} title="Перерыв после блока: 1 или 2 дня">перерыв ${p.gaps[i]} ${E.plural(p.gaps[i], 'день', 'дня', 'дней')} ⇄</button>` : ''}
      </section>`;
    }).join('');
    const post = st.plan.post ? `<article class="card"><h2>Текст для поста</h2><textarea id="admPlanPost" readonly class="adm-plan-post">${h(E.planPostText(p))}</textarea>
      <div class="actions"><button class="btn" data-adm-do="plan_copy">Скопировать</button><button class="btn ghost" data-adm-do="plan_post">Скрыть</button></div>${msgHtml('post')}</article>` : '';
    const canPub = chk.ok && !s.closed;
    return `${seasons}
      <article class="card"><div class="card-head"><h2>${h(s.name)}</h2><span class="small muted">${h(E.calRangeText(s.start, s.end, false))}</span></div>
        <p class="small muted">${h(status)}${saved ? ` · ${saved}` : ''}</p>
        ${chk.dates.ok ? '' : `<p class="adm-msg bad">${h(chk.dates.error)}</p>`}
        <div class="actions">
          <button class="btn" data-adm-do="plan_fill"${s.closed || !chk.empty ? ' disabled' : ''}>Заполнить пустые</button>
          ${st.plan.base ? '<button class="btn ghost" data-adm-do="plan_again">Другой вариант</button><button class="btn ghost" data-adm-do="plan_undo">Вернуть как было</button>' : ''}
          <button class="btn ghost" data-adm-do="plan_post">Текст для поста</button>
          <button class="btn" data-adm-do="plan_publish"${canPub ? busy() : ' disabled'} title="${canPub ? '' : s.closed ? 'Сезон прошёл' : 'Сначала убери красное и заполни пустое'}">Опубликовать в календарь</button>
        </div>
        ${msgHtml('planner')}
      </article>
      ${post}
      <div class="adm-plan">
        <div class="adm-plan-grid">${blocks}</div>
        ${hints}
      </div>
      <details class="card"><summary>Взять расписание из текста</summary>
        <p class="small muted">Вставь пост или черновик (как в боте: даты блока, под ними 3 ивента; ✅, «1🏆» и итоговый счётчик можно не убирать). Заменит расписание сезона «${h(s.name)}».</p>
        <textarea data-adm-import maxlength="8000" class="adm-plan-post" placeholder="1–7 декабря&#10;🥡 Рекрут-Фест&#10;…">${h(st.plan.importText)}</textarea>
        <div class="actions"><button class="btn" data-adm-do="plan_import"${busy()}>Взять из текста</button></div>
        ${msgHtml('import')}
      </details>`;
  }
  const planBlockKeys = (b) => b.filter(Boolean).map((c) => c.key);

  // ---------- Сезон ----------
  function seasonHtml() {
    const d = st.data.season;
    if (!d) return '';
    const s = d.season;
    if (!s) return '<p class="empty">Сезона нет в календаре: добавь событие «❄️ Новый сезон: …» во вкладке «Календарь».</p>';
    const shares = st.shares || s.shares.map(String);
    const sum = shares.reduce((n, x) => n + (Number(x) || 0), 0);
    const table = s.table || [];
    return `<article class="card">
        <h2>🏆 Сезон «${h(s.name)}»</h2>
        <div class="stat-tiles adm-tiles">${tile('Банк', `${fmt(s.bank)} 💎`, '', '')}${tile('Недель', fmt((s.weeks || []).length), '', '')}${tile('Участников', fmt(table.length), '', '')}</div>
        <h3>Пополнить банк</h3>
        <div class="row">
          <label class="field">Сумма, 💎 (минус — исправить)<input type="number" inputmode="numeric" data-adm-bank="amount" value="${h(st.bank.amount)}" placeholder="500"></label>
          <label class="field" style="flex:3 1 180px">Комментарий<input data-adm-bank="comment" maxlength="200" value="${h(st.bank.comment)}" placeholder="от кого или за что"></label>
          <button class="btn" data-adm-do="bank_add"${busy()}>Внести</button>
        </div>
        ${msgHtml('bank')}
        ${d.log && d.log.length ? `<details><summary class="small muted">Пополнения · ${d.log.length}</summary><ul class="adm-list small">${d.log.map((x) => `<li><span>${x.antitop != null ? `💀 приз антитопа: ${fmt(x.antitop)} 💎` : `${x.n > 0 ? '+' : '−'}${fmt(Math.abs(x.n))} 💎${x.note ? ` — ${h(x.note)}` : ''}`}</span><span class="muted">${mskTime(x.at)}</span></li>`).join('')}</ul></details>` : ''}
      </article>
      <article class="card">
        <h2>Доли мест, %</h2>
        <div class="adm-shares">${shares.map((x, i) => `<label class="field">${i + 1}<input type="number" min="0" max="100" inputmode="numeric" data-adm-share="${i}" value="${h(x)}"></label>`).join('')}</div>
        <p class="small" id="admShareSum" style="color:var(${sum === 100 ? '--good' : '--bad'})">Сумма: ${sum} из 100</p>
        <div class="actions"><button class="btn" data-adm-do="season_shares"${sum === 100 ? '' : ' disabled'}${busy()}>Сохранить доли</button>${st.shares ? '<button class="btn ghost" data-adm-do="shares_reset">Как было</button>' : ''}</div>
        ${msgHtml('shares')}
      </article>
      <article class="card">
        <h2>Таблица сезона</h2>
        ${table.length ? `<div class="table-box"><table class="m-rows"><thead><tr><th>Место</th><th class="left">Игрок</th><th>Очки</th><th>💎</th></tr></thead><tbody>${table.map((x) => `<tr><td class="m-side">${x.place}</td><td class="left m-main">${h(x.name)}</td><td class="m-side">${fmt(x.points)}</td><td class="m-meta" data-label="💎">${x.prize ? fmt(x.prize) : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Недель сезона ещё не было.</p>'}
      </article>
      <article class="card">
        <h2>Чат и лента</h2>
        <p class="small">Чат конкурса: <b>${d.chat ? h(d.chat.title || d.chat.id) : '⚠️ не задан'}</b><br>Лента бота: <b>${d.feed ? `тема ${h(d.feed.title || `#${d.feed.thread}`)} в «${h(d.feed.chatTitle || d.feed.chatId)}»` : 'нет — объявления в «Общее»'}</b></p>
        <p class="small muted">Задаются только в Telegram: /season_chat — в самом чате конкурса, /feed_topic — внутри нужной темы (бот запомнит, где написано).</p>
        <label class="check"><input type="checkbox" data-adm-do="events_remind"${d.remind ? ' checked' : ''}${busy()}> Напоминать о событиях календаря в 10:00 МСК в чат конкурса</label>
        ${msgHtml('remind')}
      </article>
      <article class="card">
        <h2>Итоги сезона</h2>
        ${d.end && d.end.id ? `<p class="small muted">Таблица уйдёт в архив, итоги — в чат конкурса, банк следующего сезона — с нуля. Перед этим покажу текст итогов.</p><div class="actions"><button class="btn ghost adm-danger" data-adm-do="season_end"${busy()}>Подвести итоги сезона</button></div>` : `<p class="small muted">${h((d.end && d.end.error) || '')}</p>`}
        ${msgHtml('end')}
      </article>`;
  }

  // ---------- Конкурс ----------
  function contestHtml() {
    const d = st.data.contest;
    if (!d) return '';
    const c = d.contest;
    const rc = d.recount;
    const recountBox = d.recounting
      ? '<p class="adm-msg" role="status">🔎 Пересчитываю по истории чата… Это может занять пару минут.</p>'
      : rc && rc.text ? `<details class="adm-recount"${rc.state === 'done' && !rc.applied ? ' open' : ''}><summary class="small">Последний пересчёт: ${rc.state === 'failed' ? 'не удался' : rc.applied ? 'применён' : 'не применён'} · ${rc.finishedAt ? mskTime(new Date(rc.finishedAt).toISOString()) : ''}</summary><p class="small adm-pre">${h(rc.text)}</p>
        ${rc.state === 'done' && !rc.applied && c ? '<div class="actions"><button class="btn ghost adm-danger" data-adm-do="recount_apply">Применить с потерями</button></div>' : ''}</details>` : '';
    if (!c) {
      return `${msgHtml('contest')}<article class="card"><h2>Конкурса сейчас нет</h2>
        <p class="small muted">Недели «Рекрут-Феста» открываются сами по календарю. Ручной конкурс запускается только в чате (там бот видит, где считать): /contest_start Название.</p></article>${recountBox}`;
    }
    const players = c.players || [];
    const nicks = c.nicks || [];
    return `<article class="card">
        <h2>🔴 ${h(c.name)}</h2>
        <p class="small muted">${c.week ? `Неделя ${c.week.n || '—'} сезона «${h(c.week.season)}» · конец по календарю: ${mskSec(c.week.stopAt)}` : `Конец: ${c.endsAt ? mskSec(c.endsAt) : 'не задан'}`} · участников: ${fmt(players.length)}</p>
        <div class="actions">
          <button class="btn ghost" data-adm-do="contest_recount"${busy()}${d.recounting ? ' disabled' : ''}>🔎 Пересчитать</button>
          <button class="btn ghost adm-danger" data-adm-do="contest_stop"${busy()}${d.recounting ? ' disabled title="Дождись конца пересчёта"' : ''}>🏁 Стоп с итогами</button>
          <button class="btn ghost adm-danger" data-adm-do="contest_cancel"${busy()}${d.recounting ? ' disabled' : ''}>🚫 Отменить без итогов</button>
        </div>
        ${msgHtml('contest')}
        ${recountBox}
        ${c.week ? '' : `<div class="row"><label class="field">Конец, день<input type="date" data-adm-end="date" value="${h(st.end.date)}"></label><label class="field">Время, МСК<input type="time" data-adm-end="time" value="${h(st.end.time)}"></label><button class="btn ghost" data-adm-do="contest_end"${busy()}>Задать конец</button></div>${msgHtml('end')}`}
      </article>
      <article class="card">
        <h2>Ники в игре</h2>
        <p class="small muted">Найм кнопкой: в сообщении бота игры только ник. Привяжи ник к игроку — его крутки засчитаются ему. Регистр в нике важен.</p>
        ${nicks.length ? `<ul class="adm-list">${nicks.map((x) => `<li><span><b>${h(x.nick)}</b> → ${h(x.name)} <span class="small muted">(${h(x.id)})</span></span><button class="btn ghost mini" data-adm-do="contest_unnick" data-nick="${h(x.nick)}" ${busy()}>Отвязать</button></li>`).join('')}</ul>` : '<p class="small muted">Привязок нет.</p>'}
        <div class="row">
          <label class="field">Ник в игре<input data-adm-nick="nick" maxlength="64" value="${h(st.nick.nick)}" autocomplete="off"></label>
          <label class="field">Игрок<select data-adm-nick="pick"><option value="">— из участников —</option>${players.map((p) => `<option value="${h(p.id)}" ${st.nick.id === p.id ? 'selected' : ''}>${h(p.name)} (${h(p.id)})</option>`).join('')}</select></label>
          <label class="field">или Telegram ID<input data-adm-nick="id" inputmode="numeric" value="${h(st.nick.id)}" placeholder="123456789"></label>
          <button class="btn" data-adm-do="contest_nick"${busy()}>Привязать</button>
        </div>
        ${msgHtml('nick')}
        ${st.recountHint ? `<div class="actions"><button class="btn ghost" data-adm-do="contest_recount"${busy()}${d.recounting ? ' disabled' : ''}>🔎 Пересчитать, чтобы прошлые крутки перешли</button></div>` : ''}
      </article>
      <article class="card">
        <h2>Таблица</h2>
        ${players.length ? `<div class="table-box"><table class="m-rows"><thead><tr><th>Место</th><th class="left">Игрок</th><th>Очки</th><th>Круток</th></tr></thead><tbody>${players.map((p, i) => `<tr><td class="m-side">${i + 1}</td><td class="left m-main">${h(p.name)}</td><td class="m-side">${fmt(p.points)}</td><td class="m-meta" data-label="круток:">${fmt(p.counted)}/${fmt(c.limit || 100)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">Пока ни одной засчитанной крутки.</p>'}
      </article>`;
  }

  // ---------- Карты и замены (часть 2) ----------
  const cardUrl = (file, v, small) => `${MEDIA}cards/${encodeURIComponent(file)}${small ? '.s' : ''}.jpg${v ? `?v=${encodeURIComponent(v)}` : ''}`;
  const heroLabel = (code, fallback) => { const hero = typeof heroByCode === 'function' ? heroByCode(code) : null; return hero ? `${hero.name} (${hero.rank})` : fallback || code; };
  function cardsHtml() {
    const d = st.data.cards;
    if (!d) return '';
    const offers = d.offers || [];
    const offer = (o) => `<li class="adm-offer">
        <p><b>${h(o.name)} (${h(o.rank)})</b>${o.skin ? ` · 🎭 ${h(o.skin)}` : ''}<br><span class="small muted">предлагает ${h(o.byName || o.by)}${o.at ? ` · ${mskTime(o.at)}` : ''}</span></p>
        <div class="adm-pair">
          <figure><img src="${h(cardUrl(o.file, o.v))}" alt="Сейчас на сайте" loading="lazy"><figcaption class="small muted">Было</figcaption></figure>
          <figure><img data-adm-photo="${h(o.id)}" alt="Новая картинка" ${st.photos[o.id] ? `src="${h(st.photos[o.id])}"` : ''}><figcaption class="small muted">Стало</figcaption></figure>
        </div>
        <div class="actions"><button class="btn" data-adm-do="offer_yes" data-id="${h(o.id)}" ${busy()}>✅ Принять</button><button class="btn ghost" data-adm-do="offer_no" data-id="${h(o.id)}" ${busy()}>❌ Отклонить</button></div>
      </li>`;
    return `${msgHtml('cards')}
      <article class="card"><h2>🔄 Замены картинок · ${offers.length}</h2>
        ${offers.length ? `<ul class="adm-list adm-offers">${offers.map(offer).join('')}</ul>` : '<p class="small muted">Очередь пуста. Игроки предлагают замену кнопкой «🔄 Предложить замену», когда пересылают карту с новой картинкой.</p>'}
        <p class="small muted">То же, что «✅ Заменить» / «❌ Оставить» в личке бота; сообщение там с кнопками останется — нажатие ответит «уже решено».</p>
      </article>
      <article class="card"><h2>Настройки карт</h2>
        <label class="check"><input type="checkbox" data-adm-do="cards_artonly"${d.artOnly ? ' checked' : ''} ${busy()}> Режим «только арт»: карты от меня дают только картинку, без коллекции и без счёта «Помощников» (/cards_artonly)</label>
        ${d.grayFix ? `<p class="small muted">Серые карты убраны ${h(d.grayFix.at)}: картинок ${fmt(d.grayFix.images)}, владений ${fmt(d.grayFix.owners)}, вкладов ${fmt(d.grayFix.credits)}. Второй раз не нужно.</p>`
    : `<div class="actions"><button class="btn ghost adm-danger" data-adm-do="card_gray_fix" ${busy()}>Убрать серые карты каталога (один раз)</button></div>`}
        <p class="small muted">Удалить картинку одного героя — ✏️ у картинки в его карточке.</p>
      </article>
      ${importHtml()}`;
  }
  // ---------- 📦 Картинки тайтла (tickets/card-import.md) ----------
  // Файлы или .zip (папки рангов, имя файла = имя героя) → герои тайтла → два JPEG в браузере (как у Telegram: 800 и 320 px,
  // качество 0.87) → бот по одной карте (cards_import), в конце — запись на сайт (cards_import_done).
  const IMP_BIG = 800;
  const IMP_SMALL = 320;
  const IMP_Q = 0.87;
  const IMP_WHY = { unknown: 'нет такого героя', many: 'несколько героев с таким именем', dup: 'второй файл того же героя', skip: 'не картинка' };
  const IMP_TYPE = { webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
  const allHeroes = () => (typeof heroes !== 'undefined' && Array.isArray(heroes) ? heroes : []);
  const impTitles = () => [...new Set(allHeroes().map((x) => x.title).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
  const impHeroes = () => allHeroes().filter((x) => x.title === st.imp.title);
  const impTodo = () => st.imp.items.filter((x) => x.pick && x.pick !== 'skip');

  // Достать файл из zip: без сжатия — как есть, deflate — DecompressionStream браузера.
  async function unzipOne(bytes, entry) {
    if (entry.encrypted) throw new Error('файл в архиве под паролем');
    const raw = bytes.subarray(entry.start, entry.start + entry.csize);
    const ext = (/\.([a-z]+)$/i.exec(entry.name) || [])[1] || '';
    const type = IMP_TYPE[ext.toLowerCase()] || '';
    if (entry.method === 0) return new Blob([raw], { type });
    if (entry.method !== 8) throw new Error('сжатие архива не поддерживается — сожми папку обычным zip');
    if (typeof DecompressionStream === 'undefined') throw new Error('браузер не распаковывает zip — выбери файлы без архива');
    const out = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
    return new Blob([out], { type });
  }

  async function impFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    st.imp = { ...st.imp, items: [], result: null, error: '', reading: true };
    st.msg = null;
    render();
    try {
      const sources = [];
      for (const f of files) {
        if (/\.zip$/i.test(f.name)) {
          const bytes = new Uint8Array(await f.arrayBuffer());
          E.zipEntries(bytes).forEach((entry) => sources.push({ path: entry.name, get: () => unzipOne(bytes, entry) }));
        } else sources.push({ path: f.webkitRelativePath || f.name, get: async () => f });
      }
      st.imp.sources = sources;
      // Тайтл по имени папки или архива, если такой есть; иначе — выбранный раньше.
      const titles = impTitles();
      const guess = [...files.map((f) => f.name.replace(/\.zip$/i, '')), ...sources.map((x) => String(x.path).split(/[\\/]/)[0])]
        .map((s) => String(s).normalize('NFC').trim()).find((s) => titles.includes(s));
      if (guess) st.imp.title = guess;
      impMatch();
    } catch (e) { st.imp.error = e.message; }
    st.imp.reading = false;
    render();
  }
  function impMatch() {
    const sources = st.imp.sources || [];
    const found = st.imp.title ? E.cardImportMatch(sources.map((x) => x.path), impHeroes()) : [];
    st.imp.items = found.filter((x) => x.why !== 'skip').map((x, i) => ({ ...x, src: sources[found.indexOf(x)], i, pick: x.code || '', status: '', note: '' }));
  }

  // Картинка → JPEG base64 не больше max px по длинной стороне; уменьшение шагами вдвое — мельче «лесенка».
  async function toJpeg(blob, max) {
    const bmp = await createImageBitmap(blob);
    let src = bmp;
    let w = bmp.width;
    let ht = bmp.height;
    const k = Math.min(1, max / Math.max(w, ht));
    const W = Math.max(1, Math.round(w * k));
    const H = Math.max(1, Math.round(ht * k));
    const canvas = (cw, ch) => { const c = document.createElement('canvas'); c.width = cw; c.height = ch; return c; };
    while (w / 2 >= W * 1.5) {
      const c = canvas(Math.round(w / 2), Math.round(ht / 2));
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(src, 0, 0, c.width, c.height);
      src = c; w = c.width; ht = c.height;
    }
    const out = canvas(W, H);
    const g = out.getContext('2d');
    g.fillStyle = '#fff'; // прозрачное у png — на белом, как у Telegram
    g.fillRect(0, 0, W, H);
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, W, H);
    if (bmp.close) bmp.close();
    const jpeg = await new Promise((ok, fail) => out.toBlob((b) => (b ? ok(b) : fail(new Error('браузер не сделал JPEG'))), 'image/jpeg', IMP_Q));
    const url = await new Promise((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => fail(new Error('не прочитал JPEG')); r.readAsDataURL(jpeg); });
    return url.slice(url.indexOf(',') + 1);
  }

  async function impRun() {
    const todo = impTodo();
    if (!todo.length || st.busy) return;
    st.busy = true;
    const res = { added: 0, replaced: 0, skipped: 0, failed: 0 };
    st.imp = { ...st.imp, result: null, error: '', done: 0, total: todo.length };
    st.imp.items.forEach((x) => { x.status = ''; x.note = ''; });
    st.msg = null;
    render();
    for (const item of todo) {
      try {
        const blob = await item.src.get();
        const big = await toJpeg(blob, IMP_BIG);
        const small = await toJpeg(blob, IMP_SMALL);
        const r = await call('cards_import', { code: item.pick, big, small, replace: !!st.imp.replace });
        if (!r.ok) { item.status = 'failed'; item.note = r.error || 'не вышло'; res.failed += 1; } else if (r.status === 'exists') { item.status = 'skipped'; item.note = 'уже есть картинка'; res.skipped += 1; } else { item.status = r.status; res[r.status === 'replaced' ? 'replaced' : 'added'] += 1; }
      } catch (e) {
        item.status = 'failed'; item.note = e.message; res.failed += 1;
        if (st.expired) break; // вход устарел — дальше бессмысленно
      }
      st.imp.done += 1;
      render();
    }
    try {
      const r = await call('cards_import_done', { title: st.imp.title, ...res });
      st.msg = { where: 'import', ok: !!r.ok, text: r.ok ? r.text : r.error };
      if (r.ok) freshSite();
    } catch (e) { st.msg = { where: 'import', ok: false, text: `Картинки в очереди бота, но запись на сайт не подтвердилась: ${e.message}. Бот запишет сам в течение 10 минут.` }; }
    st.imp.result = res;
    st.busy = false;
    render();
  }

  function importHtml() {
    const im = st.imp;
    const titles = impTitles();
    const list = impHeroes();
    const items = im.items || [];
    const matched = items.filter((x) => x.code).length;
    const odd = items.filter((x) => !x.code);
    const todo = impTodo().length;
    const taken = new Set(items.map((x) => x.pick).filter((c) => c && c !== 'skip'));
    const heroOpt = (x) => list.slice().sort((a, b) => IMPORT_ORDER.indexOf(a.rank) - IMPORT_ORDER.indexOf(b.rank) || a.name.localeCompare(b.name, 'ru'))
      .map((hero) => {
        const code = E.heroCode(hero);
        const sel = x.pick === code ? ' selected' : '';
        const busyHero = taken.has(code) && x.pick !== code ? ' (уже выбран)' : '';
        return `<option${sel} value="${h(code)}">${h(hero.rank)} · ${h(hero.name)}${busyHero}</option>`;
      }).join('');
    const status = { added: '✅', replaced: '🔄', skipped: '⏭', failed: '⚠️' };
    const done = items.filter((x) => x.status);
    return `<article class="card adm-import"><h2>📦 Картинки тайтла</h2>
        <p class="small muted">Для нового аниме: папки рангов SSS…F, имя файла = имя героя (как в базе). Можно .zip или несколько файлов (webp, jpg, png). Картинки сжимаются здесь, в браузере, и идут на сайт тем же путём, что карта из Telegram. В «Помощники» не идут; скины и коллекции не трогаются.</p>
        <label class="adm-field">Тайтл <select data-adm-imp="title" ${busy()}><option value="">— выбери —</option>${titles.map((t) => `<option${t === im.title ? ' selected' : ''}>${h(t)}</option>`).join('')}</select></label>
        <div class="actions"><label class="btn ghost${st.busy ? ' disabled' : ''}">📂 Выбрать файлы или .zip<input type="file" multiple accept=".zip,.webp,.jpg,.jpeg,.png,application/zip,image/*" data-adm-imp="files" hidden ${busy()}></label></div>
        <label class="check"><input type="checkbox" data-adm-imp="replace"${im.replace ? ' checked' : ''} ${busy()}> Заменить картинки, которые уже есть на сайте</label>
        ${im.reading ? '<p class="small muted">Читаю файлы…</p>' : ''}
        ${im.error ? `<p class="adm-msg bad">${h(im.error)}</p>` : ''}
        ${items.length && !im.title ? '<p class="small">Выбери тайтл — по нему найдутся герои.</p>' : ''}
        ${items.length && im.title ? `<p class="small">Файлов ${fmt(items.length)} · найдено героев ${fmt(matched)} из ${fmt(list.length)} в тайтле${odd.length ? ` · не найдено ${fmt(odd.length)}` : ''}</p>` : ''}
        ${odd.length && im.title ? `<ul class="adm-list adm-imp-odd">${odd.map((x) => `<li><span class="small"><b>${h(x.rank || '?')}</b> · ${h(x.name)} — ${h(IMP_WHY[x.why] || x.why)}</span>
          <select data-adm-imp="pick" data-i="${x.i}" ${busy()}><option value="">— пропустить —</option>${heroOpt(x)}</select></li>`).join('')}</ul>` : ''}
        ${im.total && st.busy ? `<p class="small" role="status">Загружаю: ${fmt(im.done)} из ${fmt(im.total)}…</p><progress max="${im.total}" value="${im.done}"></progress>` : ''}
        ${msgHtml('import')}
        ${im.result ? `<p class="small">Записано ${fmt(im.result.added)}, заменено ${fmt(im.result.replaced)}, пропущено ${fmt(im.result.skipped)} (уже были), с ошибкой ${fmt(im.result.failed)}.</p>` : ''}
        ${done.some((x) => x.status === 'failed' || x.status === 'skipped') ? `<ul class="adm-list small">${done.filter((x) => x.status === 'failed' || x.status === 'skipped').map((x) => `<li>${status[x.status]} ${h(x.rank)} · ${h(x.name)}${x.note ? ` — ${h(x.note)}` : ''}</li>`).join('')}</ul>` : ''}
        ${todo && im.title ? `<div class="actions"><button class="btn" data-adm-do="imp_start" ${busy()}>Загрузить ${fmt(todo)} ${todo % 10 === 1 && todo % 100 !== 11 ? 'картинку' : todo % 10 >= 2 && todo % 10 <= 4 && (todo % 100 < 12 || todo % 100 > 14) ? 'картинки' : 'картинок'}</button></div>` : ''}
      </article>`;
  }
  const IMPORT_ORDER = ['SSS', 'SS', 'S', 'A', 'B', 'C', 'D', 'E', 'F'];
  function onImpChange(t) {
    const what = t.dataset.admImp;
    if (what === 'files') { impFiles(t.files); return; }
    if (what === 'title') { st.imp.title = t.value; impMatch(); }
    if (what === 'replace') st.imp.replace = t.checked;
    if (what === 'pick') { const x = st.imp.items[Number(t.dataset.i)]; if (x) x.pick = t.value; }
    render();
  }

  // Новые картинки предложений лежат в Telegram: бот отдаёт их только админу (с initData), поэтому — через fetch и blob.
  async function loadPhotos() {
    const imgs = [...document.querySelectorAll('#adminOut img[data-adm-photo]:not([src])')];
    for (const img of imgs) {
      const id = img.dataset.admPhoto;
      if (st.photos[id]) { img.src = st.photos[id]; continue; }
      try {
        const r = await fetch(`api/admin/offer_photo?id=${encodeURIComponent(id)}`, { headers: { Authorization: `tma ${tgInitData()}` }, cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        st.photos[id] = URL.createObjectURL(await r.blob());
        document.querySelectorAll(`#adminOut img[data-adm-photo="${CSS.escape(id)}"]`).forEach((el) => { el.src = st.photos[id]; });
      } catch (e) { img.alt = 'Не загрузилась — открой предложение в личке бота'; }
    }
  }

  // Окно ✏️ поверх страницы: карта героя или баннер игрока.
  function sheetHtml() {
    const sh = st.sheet;
    const d = sh.data;
    const body = sh.error ? `<p class="adm-msg bad">${h(sh.error)}</p>` : !d ? '<p class="small muted">Загружаю…</p>' : sh.kind === 'card' ? cardSheet(sh, d) : sh.kind === 'tags' ? tagsSheet(d) : bannerSheet(d);
    const title = sh.kind === 'card' ? `🃏 ${h(heroLabel(sh.code))}` : sh.kind === 'tags' ? `🏷 Теги · ${h((d && d.name) || sh.id)}` : `🖼 Баннер · ${h((d && d.name) || sh.id)}`;
    return `<div class="adm-modal" role="dialog" aria-modal="true" aria-label="Админ"><div class="card adm-sheet">
      <div class="adm-head"><h2>${title}</h2><button class="btn ghost mini" data-adm-do="sheet_close" aria-label="Закрыть">✕</button></div>
      ${body}${msgHtml('sheet')}</div></div>`;
  }
  function cardSheet(sh, d) {
    const pics = d.pics || [];
    const credits = d.credits || [];
    const pic = (p) => `<li class="${p.skin === sh.skin ? 'adm-cur' : ''}"><img src="${h(cardUrl(p.file, p.v, true))}" alt="" loading="lazy"><span><b>${p.skin ? `🎭 ${h(p.skin)}` : 'Без скина'}</b>
      ${credits.filter((c) => c.skin === p.skin).map((c) => `<span class="small muted">прислал ${h(c.name || c.id)}${c.at ? ` · ${h(String(c.at).slice(0, 10).split('-').reverse().join('.'))}` : ''}${c.from === 'replace' ? ' · замена' : ''}</span>`).join('') || '<span class="small muted">кто прислал — не записано</span>'}</span>
      <button class="btn ghost mini adm-danger" data-adm-do="card_del" data-skin="${h(p.skin)}" ${busy()}>🗑 Убрать</button></li>`;
    return `${pics.length ? `<ul class="adm-list adm-pics">${pics.map(pic).join('')}</ul>` : '<p class="small muted">У бота нет картинок этого героя.</p>'}
      <p class="small muted">«Убрать» = /card_del: картинка уйдёт с сайта и возьмётся заново при следующей встрече.</p>
      ${(d.offers || []).length ? `<div class="actions"><button class="btn ghost" data-adm-do="sheet_offers">🔄 Замены этого героя: ${d.offers.length}</button></div>` : ''}`;
  }
  function bannerSheet(d) {
    const cur = d.banner;
    return `<p class="small">${cur ? `Сейчас: ${cur.video ? 'видео' : 'картинка'}, версия ${h(cur.v)}` : 'Баннера сейчас нет.'}</p>
      ${d.hist.length ? `<p class="small muted">Прежние (${d.hist.length}): ${d.hist.map((x) => `${x.video ? 'видео' : 'картинка'} v${h(x.v)}${x.at ? ` от ${h(mskTime(x.at).slice(0, 5))}` : ''}`).join(', ')}</p>` : '<p class="small muted">Прежних нет.</p>'}
      <div class="actions">
        ${cur ? `<button class="btn ghost" data-adm-do="banner_off" ${busy()}>Убрать (останется в прежних)</button>` : ''}
        ${cur || d.hist.length ? `<button class="btn ghost adm-danger" data-adm-do="banner_del" ${busy()}>Удалить вместе с прежними</button>` : ''}
      </div>
      <p class="small muted">«Убрать» — как /banner_off у самого игрока: он сможет вернуть баннер из прежних. «Удалить» — как /banner_del.</p>`;
  }
  // ---------- Теги игрока (tickets/player-tags.md) ----------
  const TAGS = [['admin', '👑 Админ'], ['mod', '🛡️ Модератор'], ['sponsor', '🎁 Спонсор']];
  const COLORS = [['red', 'красный'], ['orange', 'оранжевый'], ['green', 'зелёный'], ['blue', 'синий'], ['violet', 'фиолетовый'], ['gray', 'серый']];
  const who = (x) => `${h(x.name && x.name !== x.id ? x.name : `ID ${x.id}`)} <span class="small muted">(${h(x.id)})</span>`;
  // Поиск основного: по нику, имени и прошлым никам (как «Игроки») или по Telegram ID; только игроки с ID, не сам и не его твинки.
  function tagHits() {
    const sh = st.sheet;
    const q = st.tagForm.q.trim();
    if (!q || !sh || !sh.data) return '';
    const skip = new Set([sh.id, ...(sh.data.twins || []).map((t) => t.id)]);
    const list = typeof playerDir === 'function' ? playerDir().filter((p) => p.id && !skip.has(String(p.id))) : [];
    const byId = /^\d{3,20}$/.test(q);
    let hits = byId ? list.filter((p) => String(p.id).startsWith(q)) : list.filter((p) => E.playerMatches(p, E.normName(q)));
    if (byId && !skip.has(q) && !hits.some((p) => String(p.id) === q)) hits = [{ id: q, name: `ID ${q}` }, ...hits];
    hits = hits.slice(0, 8);
    const nameOf = (p) => (typeof shownName === 'function' ? shownName(`id:${p.id}`, p.name) : p.name);
    return hits.length ? `<ul class="adm-list adm-hits">${hits.map((p) => `<li><span>${h(nameOf(p))} <span class="small muted">(${h(p.id)})</span></span><button class="btn ghost mini" data-adm-do="twin_set" data-id="${h(p.id)}" ${busy()}>Основной</button></li>`).join('')}</ul>` : '<p class="small muted">Никого не нашёл. Можно ввести Telegram ID целиком.</p>';
  }
  function tagPreview() {
    const f = st.tagForm;
    return f.text.trim() ? `<span class="ptag" data-tag-color="${h(f.color)}">${h(f.emoji.trim() || '🏷')} ${h(f.text.trim())}</span>` : '<span class="small muted">Впиши текст — здесь будет вид тега.</span>';
  }
  function tagsSheet(d) {
    const has = (type) => (d.tags || []).some((t) => t.type === type);
    const custom = (d.tags || []).find((t) => t.type === 'custom');
    const f = st.tagForm;
    const auto = (d.auto || []).map((t) => { const info = E.TAG_INFO[t.type]; return info ? `${info.emoji} ${h(info.label)}${t.season ? ` «${h(t.season)}»` : ''}` : ''; }).filter(Boolean);
    let twin;
    if (d.main) twin = `<p class="small">🔗 Твинк игрока ${who(d.main)}</p><div class="actions"><button class="btn ghost adm-danger" data-adm-do="twin_del" ${busy()}>Снять связь</button></div>`;
    else if (d.twins && d.twins.length) twin = `<p class="small">🔗 Твинки: ${d.twins.map(who).join(', ')}</p><p class="small muted">У основного есть свои твинки — сам он твинком быть не может (цепочек нет).</p>`;
    else twin = `<label class="field">Это твинк — основной (ник или Telegram ID)<input data-adm-tag="q" value="${h(f.q)}" placeholder="ник или 123456789" autocomplete="off"></label><div id="admTagHits">${tagHits()}</div>`;
    return `<div class="adm-tags">
        ${TAGS.map(([type, label]) => `<label class="check"><input type="checkbox" data-adm-do="tag_toggle" data-type="${type}" ${has(type) ? 'checked' : ''}${busy()}> ${label}</label>`).join('')}
      </div>
      <h3>Свой тег</h3>
      ${custom ? `<p class="small">Сейчас: <span class="ptag" data-tag-color="${h(custom.color)}">${h(custom.emoji || '🏷')} ${h(custom.text)}</span></p>` : ''}
      <div class="row">
        <label class="field" style="flex:3 1 160px">Текст, до ${E.TAG_TEXT_MAX} знаков<input data-adm-tag="text" maxlength="${E.TAG_TEXT_MAX}" value="${h(f.text)}" placeholder="Художник" autocomplete="off"></label>
        <label class="field" style="flex:1 1 70px">Эмодзи<input data-adm-tag="emoji" maxlength="16" value="${h(f.emoji)}" placeholder="🎨" autocomplete="off"></label>
        <label class="field" style="flex:1 1 120px">Цвет<select data-adm-tag="color">${COLORS.map(([c, n]) => `<option value="${c}" ${f.color === c ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      </div>
      <p class="small" id="admTagPreview">${tagPreview()}</p>
      <div class="actions"><button class="btn" data-adm-do="tag_custom" ${busy()}>${custom ? 'Заменить свой тег' : 'Поставить свой тег'}</button>${custom ? `<button class="btn ghost" data-adm-do="tag_custom_del" ${busy()}>Убрать свой</button>` : ''}</div>
      ${auto.length ? `<p class="small muted">Авто (ставит бот): ${auto.join(', ')}</p>` : ''}
      <h3>Твинк</h3>
      ${twin}
      <p class="small muted">То же, что /tag и /twin в личке бота. Связь и снятие связи — через «Точно?». На сайте — сразу после ответа бота.</p>`;
  }

  async function openSheet(kind, ref) {
    if (kind === 'tags') st.tagForm = { text: '', emoji: '', color: 'gray', q: '' };
    if (kind === 'card') { const cut = ref.indexOf('|'); st.sheet = { kind, code: cut < 0 ? ref : ref.slice(0, cut), skin: cut < 0 ? '' : ref.slice(cut + 1), data: null }; }
    else st.sheet = { kind, id: ref, data: null };
    st.msg = null;
    renderLayer();
    try {
      st.sheet.data = await call(kind === 'card' ? `card?code=${encodeURIComponent(st.sheet.code)}` : `${kind === 'tags' ? 'tags' : 'banner'}?id=${encodeURIComponent(ref)}`);
      const custom = kind === 'tags' && (st.sheet.data.tags || []).find((t) => t.type === 'custom');
      if (custom) st.tagForm = { ...st.tagForm, text: custom.text, emoji: custom.emoji || '', color: custom.color };
    } catch (e) { if (st.sheet) st.sheet.error = e.message; }
    renderLayer();
  }

  // ---------- Твинки? (часть 2): подсказки по устройству и IP, решает админ ----------
  function twinsHtml() {
    const d = st.data.twins;
    if (!d) return '';
    const pairs = d.pairs || [];
    const who2 = (id, name) => `<b>${h(name && name !== id ? name : `ID ${id}`)}</b> <span class="small muted">(${h(id)})</span>`;
    const row = (x) => `<li class="adm-pair-row">
        <p>${who2(x.a, x.aName)} · ${who2(x.b, x.bName)}</p>
        <p class="small">${[x.device ? `📱 одно устройство: ${fmt(x.device)} дн.` : '', x.ip ? `🌐 один IP: ${fmt(x.ip)} дн.` : ''].filter(Boolean).join(' · ')}</p>
        <div class="actions">
          <button class="btn ghost mini" data-adm-do="pair_twin" data-id="${h(x.b)}" data-main="${h(x.a)}" ${busy()}>Твинк — ${h(x.bName || x.b)}</button>
          <button class="btn ghost mini" data-adm-do="pair_twin" data-id="${h(x.a)}" data-main="${h(x.b)}" ${busy()}>Твинк — ${h(x.aName || x.a)}</button>
          <button class="btn ghost mini" data-adm-do="twin_no" data-a="${h(x.a)}" data-b="${h(x.b)}" ${busy()}>Не твинк</button>
        </div></li>`;
    return `${msgHtml('twins')}
      <article class="card"><h2>🔗 Возможно, твинки · ${pairs.length}</h2>
        ${pairs.length ? `<ul class="adm-list adm-pairs">${pairs.map(row).join('')}</ul>` : '<p class="small muted">Пар нет. Они появятся, когда два аккаунта зайдут в мини-приложение с одного устройства или 3+ дня с одного IP.</p>'}
        <p class="small muted">📱 одно устройство — сильный признак (одна метка мини-приложения). 🌐 один IP — слабый: у мобильных операторов и VPN один адрес у сотен людей, поэтому пара — только с 3+ разных дней за 30. «Твинк — Ник»: этот аккаунт станет твинком второго (через «Точно?», как в профиле). «Не твинк» скрывает пару насовсем. Уже связанные пары здесь не видны.</p>
      </article>`;
  }

  // ---------- Разделы сайта из GoatCounter (tickets/admin-sections.md) ----------
  // Путь раздела → название по TAB_INFO страницы; все /hero/… — одна строка «Карточка героя», /player — «Профиль».
  function secKey(path) {
    const p = String(path || '');
    if (p.startsWith('/hero/')) return 'card';
    if (p === '/player') return 'profile';
    return p.replace(/^\//, '');
  }
  function secRows(rows) {
    const info = typeof TAB_INFO !== 'undefined' ? TAB_INFO : {};
    const by = new Map();
    rows.forEach((r) => {
      const key = secKey(r.path);
      const known = Object.prototype.hasOwnProperty.call(info, key);
      const id = known ? `tab:${key}` : r.path;
      if (!by.has(id)) by.set(id, { label: known ? `${info[key].icon} ${info[key].label}` : r.path, path: known && key === 'card' ? '/hero/…' : r.path, count: 0, daily: r.daily.map(() => 0) });
      const x = by.get(id);
      x.count += r.count;
      r.daily.forEach((v, i) => { x.daily[i] += v; });
    });
    return [...by.values()].sort((a, b) => b.count - a.count);
  }
  async function loadSections(days = st.secs.days) {
    st.secs.loading = days;
    st.secs.error = '';
    render();
    try { st.secs.data[days] = await call(`sections?days=${days}`); } catch (e) { st.secs.error = e.message; }
    st.secs.loading = 0;
    render();
  }
  function sectionsHtml() {
    const sc = st.secs;
    const d = sc.data[sc.days];
    if (!d && !sc.loading && !sc.error) setTimeout(() => loadSections(), 0);
    const chips = [7, 30].map((n) => `<button class="chip" data-adm-do="sections_days" data-days="${n}" aria-pressed="${sc.days === n}">${n} дней</button>`).join('');
    let body = '<p class="small muted">Загружаю…</p>';
    if (sc.error) body = `<p class="adm-msg bad">Не получилось: ${h(sc.error)}</p>`;
    else if (d && d.off) return '<article class="card"><h2>📊 Разделы</h2><p class="small muted">Нет ключа GoatCounter — см. <code>docs/goatcounter-key.md</code>.</p></article>';
    else if (d && d.error === 'later') body = '<p class="small muted">GoatCounter просит подождать — попробуй позже.</p>';
    else if (d && d.error === 'key') body = '<p class="adm-msg bad">GoatCounter не принял ключ: проверь GOATCOUNTER_TOKEN (права — чтение статистики), см. <code>docs/goatcounter-key.md</code>.</p>';
    else if (d && d.error) body = `<p class="adm-msg bad">GoatCounter не ответил${d.status ? ` (${h(d.status)})` : ''}.</p>`;
    else if (d) {
      const rows = secRows(d.rows || []);
      const bars = (daily) => { const max = Math.max(1, ...daily); return `<span class="adm-spark" aria-hidden="true">${daily.map((v, i) => `<i style="height:${v ? Math.max(8, Math.round((v / max) * 100)) : 0}%" title="${h((d.days || [])[i] || '')}: ${v}"></i>`).join('')}</span>`; };
      body = rows.length ? `<p class="small">Открытий разделов: <b>${fmt(d.total)}</b> за ${d.period} дней</p>
        <div class="table-box"><table class="m-rows adm-secs"><thead><tr><th class="left">Раздел</th><th>Открытий</th><th class="left">По дням</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td class="left m-main" title="${h(r.path)}">${h(r.label)}</td><td class="m-side">${fmt(r.count)}</td><td class="left m-meta">${bars(r.daily)}</td></tr>`).join('')}</tbody></table></div>
        ${d.more ? '<p class="small muted">Показаны 100 самых частых путей GoatCounter.</p>' : ''}` : '<p class="small muted">За этот срок открытий нет.</p>';
    }
    return `<article class="card"><div class="card-head"><h2>📊 Разделы за ${sc.days} дней</h2><div class="chips">${chips}</div></div>${body}
      <p class="small muted">Из GoatCounter: сколько раз открывали раздел, без привязки к игроку. Обновляется раз в 10 минут.</p></article>`;
  }

  // ---------- ❓ Чьи крутки (tickets/admin-unknown.md): крутки чата без игрока → «это игрок X» ----------
  // Привязка — то же действие, что «🎲 Конкурс» → «Привязать» (contest_nick = /contest_nick ник ID), с записью в журнал.
  function unkHits(nick) {
    const q = String(st.unk.q[nick] || '').trim();
    if (!q) return '';
    const list = typeof playerDir === 'function' ? playerDir().filter((p) => p.id) : [];
    const byId = /^\d{3,20}$/.test(q);
    let hits = byId ? list.filter((p) => String(p.id).startsWith(q)) : list.filter((p) => E.playerMatches(p, E.normName(q)));
    if (byId && q.length >= 5 && !hits.some((p) => String(p.id) === q)) hits = [{ id: q, name: `ID ${q}` }, ...hits];
    hits = hits.slice(0, 5);
    const nameOf = (p) => (typeof shownName === 'function' ? shownName(`id:${p.id}`, p.name) : p.name);
    return hits.length ? `<ul class="adm-list adm-hits">${hits.map((p) => `<li><span>${h(nameOf(p))} <span class="small muted">(${h(p.id)})</span></span><button class="btn ghost mini" data-adm-do="unknown_bind" data-nick="${h(nick)}" data-id="${h(p.id)}" data-name="${h(nameOf(p))}" ${busy()}>Привязать</button></li>`).join('')}</ul>`
      : '<p class="small muted">Никого не нашёл. Можно ввести Telegram ID целиком.</p>';
  }
  function unknownHtml() {
    const d = st.data.unknown;
    if (!d) return '';
    const job = d.job || {};
    const r = job.result;
    if (!st.unk.chat) st.unk.chat = (job.chat && job.chat.id) || (d.chats[0] && d.chats[0].id) || '';
    const link = (id) => (r && r.linkBase ? `<a href="${h(r.linkBase + id)}" target="_blank" rel="noopener">${h(id)}</a>` : h(id));
    const group = (g) => {
      const bound = st.unk.bound[g.nick];
      let tail = '';
      if (bound) tail = `<p class="small">✅ Привязан к ${h(bound)}</p>`;
      else if (!g.bindable) tail = '<p class="small muted">Ника в сообщении нет — привязать нечего.</p>';
      else if (d.contest) tail = `<label class="field">Игрок (ник, имя или Telegram ID)<input data-adm-unk-q="${h(g.nick)}" value="${h(st.unk.q[g.nick] || '')}" placeholder="ник или 123456789" autocomplete="off"></label><div data-adm-unk-hits="${h(g.nick)}">${unkHits(g.nick)}</div>`;
      return `<li class="adm-unk-row"><p><b>${h(g.nick)}</b> — ${fmt(g.count)} ${E.plural(g.count, 'крутка', 'крутки', 'круток')}${g.ids.length ? ` · ${g.ids.map(link).join(', ')}${g.count > g.ids.length ? ' …' : ''}` : ''}</p>${tail}</li>`;
    };
    let out = '';
    if (job.running) out = `<p class="small">⏳ Ищу в «${h(job.chat ? job.chat.title : '')}» с ${mskTime(job.startedAt)}…</p>`;
    else if (job.error) out = `<p class="adm-msg bad">Не получилось: ${h(job.error)}</p>`;
    else if (r) {
      out = `<p>«${h(job.chat ? job.chat.title : '')}»: <b>${fmt(r.total)}</b> ${E.plural(r.total, 'крутка', 'крутки', 'круток')} без игрока, ников: ${fmt(r.groups.length)}${r.missing ? ` · не найдено сообщений: ${fmt(r.missing)}` : ''} <span class="small muted">(${mskTime(job.finishedAt)})</span></p>
        ${r.groups.length ? `<ul class="adm-list adm-unk">${r.groups.map(group).join('')}</ul>` : '<p class="small muted">Круток без игрока нет ✅</p>'}`;
    }
    return `${msgHtml('unknown')}
      <article class="card"><h2>❓ Чьи крутки</h2>
        <div class="row">
          <label class="field">Чат статистики<select data-adm-unk="chat">${d.chats.map((c) => `<option value="${h(c.id)}" ${c.id === st.unk.chat ? 'selected' : ''}>${h(c.title)}${c.on ? '' : ' (выключен)'} · круток ${fmt(c.pulls)}</option>`).join('')}</select></label>
          <button class="btn" data-adm-do="unknown_find"${job.running || st.busy || !d.chats.length ? ' disabled' : ''}>${job.running ? 'Ищу…' : 'Найти'}</button>
        </div>
        <p class="small muted">Как /stats_unknown: тексты сообщений бот читает у Telegram под аккаунтом — поэтому только по кнопке и по одному поиску за раз. Ссылки — на первые 3 сообщения.</p>
        ${d.contest ? '' : '<p class="small muted">Привязать ник можно только пока идёт конкурс — как /contest_nick. Сейчас конкурса нет: список можно смотреть.</p>'}
        ${out}
        ${st.unk.recount ? `<div class="actions"><button class="btn ghost" data-adm-do="unknown_recount"${busy()}>🔎 Пересчитать конкурс, чтобы прошлые крутки перешли</button></div>` : ''}
      </article>`;
  }

  // ---------- 🧿 Амулеты (tickets/amulets.md) ----------
  const AM_FIELDS = [['name', 'Название', 'text', 'Ядро Диаблоса'], ['emoji', 'Эмодзи', 'text', '🩸'], ['release', '№ выхода', 'number', '18'], ['bm', '💥 БМ (1 ур.)', 'number', '550000'], ['hp', '❤️ ЖВ (1 ур.)', 'number', '900000'], ['cost', '🧊 Крио', 'number', '500']];
  const amEmpty = (d) => ({ id: '', name: '', emoji: '', release: String(Math.max(0, ...d.amulets.map((a) => a.release)) + 1), bm: '', hp: '', cost: '', tier: 'auto' });
  function amuletForm(d) {
    const f = st.amul.form;
    const preview = Number(f.cost) > 0 && Number(f.bm) >= 0 ? E.amuletTierInfo(E.amuletTier({ bm: Number(f.bm), cost: Number(f.cost), tier: f.tier === 'auto' ? null : f.tier }, d.thresholds)).label : '';
    return `<article class="card adm-form" id="admAmForm"><h2>${f.id ? `✏️ ${h(f.emoji)} ${h(f.name)}` : '+ Амулет'}</h2>
      <div class="row">${AM_FIELDS.map(([k, label, type, ph]) => `<label class="field">${label}<input ${type === 'number' ? 'type="number" min="0" inputmode="numeric"' : `maxlength="${k === 'emoji' ? 16 : 40}"`} data-adm-am="${k}" value="${h(f[k])}" placeholder="${h(ph)}"></label>`).join('')}
        <label class="field">Тир<select data-adm-am="tier"><option value="auto"${f.tier === 'auto' ? ' selected' : ''}>авто (по БМ/Крио)</option>${E.AMULET_TIERS.map((t) => `<option value="${t.id}" ${f.tier === t.id ? 'selected' : ''}>${h(t.label)}</option>`).join('')}</select></label></div>
      <p class="small muted" id="admAmPreview">${preview ? `Тир будет: <b>${h(preview)}</b>${f.tier === 'auto' ? ` (${(Number(f.bm) / Number(f.cost)).toFixed(1)} БМ за 1 Крио)` : ' — вручную'}` : 'Тир посчитается по БМ и цене.'}</p>
      ${msgHtml('amform')}
      <div class="actions"><button class="btn" data-adm-do="am_save"${busy()}>Сохранить</button><button class="btn ghost" data-adm-do="am_close">Закрыть</button></div></article>`;
  }
  function amuletShopEdit(d) {
    const list = st.amul.shop;
    const opts = (id) => `<option value="">—</option>${d.amulets.map((a) => `<option value="${h(a.id)}" ${a.id === id ? 'selected' : ''}>${h(a.emoji)} ${h(a.name)}</option>`).join('')}`;
    return `<article class="card adm-form"><h2>🛒 Магазин по сезонам</h2><p class="small muted">Последний сезон — «Сейчас в магазине». Уровень с кнопки магазина (0 — не знаю) хранится, на сайте не показывается.</p>
      ${list.map((s, i) => `<div class="adm-am-season"><label class="field">Сезон<input data-adm-shop="${i},season" value="${h(s.season)}" maxlength="40" placeholder="Весна 2027"></label>
        ${[0, 1, 2].map((j) => `<span class="adm-am-pick"><select data-adm-shop="${i},id,${j}" aria-label="Амулет ${j + 1}">${opts((s.items[j] || {}).id)}</select><input type="number" min="0" max="10" data-adm-shop="${i},level,${j}" value="${h((s.items[j] || {}).level || 0)}" aria-label="Уровень ${j + 1}"></span>`).join('')}
        <button class="btn ghost mini" data-adm-do="am_shop_del" data-i="${i}" aria-label="Убрать сезон">🗑</button></div>`).join('')}
      ${msgHtml('amshop')}
      <div class="actions"><button class="btn ghost" data-adm-do="am_shop_add">+ Сезон</button><button class="btn" data-adm-do="am_shop_save"${busy()}>Сохранить магазин</button><button class="btn ghost" data-adm-do="am_shop_close">Закрыть</button></div></article>`;
  }
  function amuletsHtml() {
    const d = st.data.amulets;
    if (!d) return '';
    const rows = E.amuletSort(d.rows, 'release');
    const t = st.amul.tiers || d.thresholds;
    const now = d.shop.length ? d.shop[d.shop.length - 1] : null;
    const byId = new Map(d.amulets.map((a) => [a.id, a]));
    return `${st.amul.form ? amuletForm(d) : '<div class="actions"><button class="btn" data-adm-do="am_new">+ Амулет</button><button class="btn ghost" data-adm-do="am_post">📋 Скопировать для Telegram</button></div>'}
      ${msgHtml('amulets')}
      ${st.amul.post ? `<article class="card"><h2>Текст для поста</h2><textarea id="admAmPost" readonly class="adm-plan-post">${h(d.post)}</textarea>${msgHtml('ampost')}
        <div class="actions"><button class="btn" data-adm-do="am_copy">Скопировать</button><button class="btn ghost" data-adm-do="am_post">Закрыть</button></div></article>` : ''}
      <article class="card"><h2>Амулеты · ${rows.length}</h2><ul class="adm-list">${rows.map((a) => `<li><span><b>${a.release}. ${h(a.emoji)} ${h(a.name)}</b><span class="small muted"> · 💥 ${fmt(a.bm)} · ❤️ ${fmt(a.hp)} · 🧊 ${fmt(a.cost)} · ${a.bmPer.toFixed(1)} БМ/🧊 · ${h(E.amuletTierInfo(a.tierId).label)}${a.autoTier ? '' : ' (вручную)'}</span></span>
        <span class="actions"><button class="btn ghost mini" data-adm-do="am_edit" data-id="${h(a.id)}" aria-label="Править">✏️</button><button class="btn ghost mini" data-adm-do="am_del" data-id="${h(a.id)}" aria-label="Удалить" ${busy()}>🗑</button></span></li>`).join('')}</ul></article>
      <article class="card adm-form"><h2>Пороги тиров</h2><p class="small muted">Сколько 💥 БМ даёт 1 Крио на 1 уровне; ниже «Сойдёт» — «Помойка». Ручной тир у амулета важнее.</p>
        <div class="row">${E.AMULET_TIERS.slice(0, 4).map((x) => `<label class="field">${h(x.label)} от<input type="number" min="1" step="1" data-adm-amt="${x.id}" value="${h(t[x.id])}"></label>`).join('')}</div>
        ${msgHtml('amtiers')}
        <div class="actions"><button class="btn" data-adm-do="am_tiers"${busy()}>Сохранить пороги</button>${st.amul.tiers ? '<button class="btn ghost" data-adm-do="am_tiers_reset">Как было</button>' : ''}</div></article>
      ${st.amul.shop ? amuletShopEdit(d) : `<article class="card"><h2>🛒 Сейчас в магазине${now ? ` · ${h(now.season)}` : ''}</h2>${now ? `<p>${now.items.map((i) => { const a = byId.get(i.id); return a ? `${h(a.emoji)} ${h(a.name)}${i.level ? ` <span class="small muted">(${i.level} ур.)</span>` : ''}` : ''; }).join(' · ')}</p>` : '<p class="empty">Пусто.</p>'}
        <p class="small muted">Сезонов в истории: ${d.shop.length}.</p><div class="actions"><button class="btn ghost" data-adm-do="am_shop_edit">Править магазин</button></div></article>`}
      <p class="small muted">На сайте изменения — сразу. У игроков удалённый амулет пропадает из «Моих амулетов».</p>`;
  }

  // ---------- ✨ Эволюция героя (tickets/evolution-calc.md) ----------
  const EVO_RANKS = () => E.RANKS.slice().reverse(); // F … SSS, как в таблице владельца
  function evoCellForm(d) {
    const c = st.evo.cell;
    const L = Number(c.level);
    const ok = Number.isInteger(L) && L >= 1 && L < E.EVO_MAX_LEVEL;
    const step = ok ? E.evoCosts(E.evoData(d), c.rank)[L - 1] : null;
    return `<article class="card adm-form" id="admEvoCell"><h2>Поправка ячейки</h2>
      <p class="small muted">Если в игре «Синтез: N шт.» не совпал с таблицей — впиши число. Поправка важнее формулы и меняет только свою ячейку.</p>
      <div class="row"><label class="field">Ранг<select data-adm-evc="rank">${EVO_RANKS().map((r) => `<option value="${r}" ${c.rank === r ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
        <label class="field">С уровня<input type="number" min="1" max="${E.EVO_MAX_LEVEL - 1}" inputmode="numeric" data-adm-evc="level" value="${h(c.level)}" placeholder="16"></label>
        <label class="field">🧬 Дублёров<input type="number" min="1" inputmode="numeric" data-adm-evc="cost" value="${h(c.cost)}" placeholder="${step ? step.formula : ''}"></label></div>
      <p class="small muted" id="admEvoHint">${step ? `Шаг ${L}→${L + 1}: по формуле <b>${fmt(step.formula)}</b>${step.fixed ? `, сейчас поправка <b>${fmt(step.cost)}</b>` : ''}.` : `Уровень — от 1 до ${E.EVO_MAX_LEVEL - 1}.`}</p>
      ${msgHtml('evocell')}
      <div class="actions"><button class="btn" data-adm-do="evo_cell"${busy()}>Сохранить</button>${step && step.fixed ? `<button class="btn ghost" data-adm-do="evo_cell_del" data-rank="${c.rank}" data-level="${L}" ${busy()}>Убрать поправку</button>` : ''}</div></article>`;
  }
  function evolutionHtml() {
    const d = st.data.evolution;
    if (!d) return '';
    const data = E.evoData(d);
    const r = st.evo.rates || d.rates;
    const cells = Object.keys(data.cells).map((k) => { const [rank, L] = k.split(':'); return { rank, L: Number(L), cost: data.cells[k] }; })
      .sort((a, b) => E.RANKS.indexOf(b.rank) - E.RANKS.indexOf(a.rank) || a.L - b.L);
    const ranks = EVO_RANKS();
    const table = Object.fromEntries(ranks.map((x) => [x, E.evoCosts(data, x)]));
    const rows = Array.from({ length: E.EVO_MAX_LEVEL - 1 }, (_, i) => `<tr><td>${i + 1}→${i + 2}</td>${ranks.map((x) => { const s = table[x][i]; return `<td><button type="button" class="link-btn${s.fixed ? ' adm-evo-fix' : ''}" data-adm-do="evo_pick" data-rank="${x}" data-level="${i + 1}" title="${s.fixed ? `поправка, формула ${s.formula}` : 'по формуле'}">${s.cost}${s.fixed ? '✎' : ''}</button></td>`; }).join('')}</tr>`).join('');
    const sums = ranks.map((x) => `<td><b>${fmt(table[x].reduce((n, s) => n + s.cost, 0))}</b></td>`).join('');
    return `${msgHtml('evolution')}
      <article class="card adm-form"><h2>Ставки синтеза по рангам</h2>
        <p class="small muted">Шаг 1→2 — ${E.EVO_FIRST} 🧬, дальше max(прошлый + 1, round(прошлый × r)). Все 9 сверены в игре 2026-12-05.</p>
        <div class="row">${ranks.map((x) => `<label class="field">${x}<input type="number" min="1.01" max="3" step="0.01" inputmode="decimal" data-adm-evr="${x}" value="${h(r[x])}"></label>`).join('')}</div>
        ${msgHtml('evorates')}
        <div class="actions"><button class="btn" data-adm-do="evo_rates"${busy()}>Сохранить ставки</button>${st.evo.rates ? '<button class="btn ghost" data-adm-do="evo_rates_reset">Как было</button>' : ''}</div></article>
      ${evoCellForm(d)}
      <article class="card"><h2>Поправки · ${cells.length}</h2>${cells.length ? `<ul class="adm-list">${cells.map((c) => `<li><span><b>${c.rank} · ${c.L}→${c.L + 1}</b><span class="small muted"> · ${fmt(c.cost)} 🧬 (формула ${fmt(table[c.rank][c.L - 1].formula)})</span></span>
        <span class="actions"><button class="btn ghost mini" data-adm-do="evo_pick" data-rank="${c.rank}" data-level="${c.L}" aria-label="Править">✏️</button><button class="btn ghost mini" data-adm-do="evo_cell_del" data-rank="${c.rank}" data-level="${c.L}" aria-label="Убрать" ${busy()}>🗑</button></span></li>`).join('')}</ul>` : '<p class="small muted">Нет — всё по формуле.</p>'}</article>
      <details class="card"><summary><b>Таблица стоимостей</b> <span class="small muted">— 🧬 за шаг; ✎ — поправка; нажми число, чтобы поправить</span></summary>
        <div class="table-box"><table class="adm-evo-table"><thead><tr><th>Шаг</th>${ranks.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows}<tr><td>Всего</td>${sums}</tr></tbody></table></div></details>
      <p class="small muted">Раздел «✨ Эволюция героя» на сайте видит только админ. Изменения — сразу.</p>`;
  }

  function logHtml() {
    const d = st.data.log;
    if (!d) return '';
    const names = { event_add: '📅 Событие', event_edit: '✏️ Событие', event_del: '🗑 Событие', bank_add: '💎 Банк', season_shares: '% Доли', events_remind: '📅 Напоминания', season_end: '🏁 Итоги сезона', contest_stop: '🏁 Стоп конкурса', contest_cancel: '🚫 Отмена конкурса', contest_recount: '🔎 Пересчёт', contest_end: '⏰ Конец конкурса', contest_nick: '🔗 Ник', contest_unnick: '✂️ Ник', card_del: '🗑 Картинка', cards_artonly: '🎨 Только арт', card_gray_fix: '⬜ Серые карты', cards_import: '📦 Картинки тайтла', offer_decide: '🔄 Замена', banner_remove: '🖼 Баннер', tag_set: '🏷 Тег', tag_del: '🏷 Тег снят', twin_set: '🔗 Твинк', twin_del: '✂️ Твинк', twin_no: '🙅 Не твинк', planner_import: '📅 Расписание из текста', planner_publish: '📅 Расписание в календарь', amulet_save: '🧿 Амулет', amulet_del: '🗑 Амулет', amulet_tiers: '🧿 Пороги тиров', amulet_shop: '🛒 Магазин амулетов', evo_rates: '✨ Ставки синтеза', evo_cell: '✨ Ячейка синтеза', unknown_find: '❓ Чьи крутки: поиск' };
    return d.log.length ? `<article class="card"><h2>Последние действия</h2><ul class="adm-list">${d.log.map((x) => `<li><span><b>${h(names[x.action] || x.action)}</b>${x.what ? ` — ${h(x.what)}` : ''}</span><span class="small muted">${mskTime(x.at)}</span></li>`).join('')}</ul><p class="small muted">Только действия из панели; команды бота — в его журнале.</p></article>` : '<p class="empty">Действий из панели ещё не было.</p>';
  }

  function bodyHtml() {
    if (st.sub === 'records') {
      return `<article class="card"><h2>🥇 Рекорды игроков</h2><p class="small muted">Итоги ивентов вносятся в разделе «Рекорды игроков»: вставь сообщение бота «Итоги прошлого события» — у игроков появится сразу. Пересылка итогов в личку бота работает как раньше.</p><div class="actions"><button class="btn" data-go="records">Открыть рекорды</button></div></article>`;
    }
    if (st.sub === 'visits') return sectionsHtml() + '<article class="card"><div class="card-head"><h2>👁 Посещения</h2><div class="actions"><button class="btn ghost mini" data-visits-load>Обновить</button></div></div><div id="visitsOut"></div></article>';
    const what = LOAD[st.sub];
    if (st.loading === st.sub && !st.data[what]) return '<p class="small muted">Загружаю…</p>';
    if (st.error && !st.data[what]) return `<p class="adm-msg bad">Не получилось: ${h(st.error)}</p><div class="actions"><button class="btn ghost" data-adm-do="reload">Ещё раз</button></div>`;
    return { evolution: evolutionHtml, amulets: amuletsHtml, summary: summaryHtml, calendar: calendarHtml, planner: plannerHtml, season: seasonHtml, contest: contestHtml, cards: cardsHtml, twins: twinsHtml, unknown: unknownHtml, log: logHtml }[st.sub]();
  }

  // Окна поверх страницы (✏️ карты и баннера, «Точно?») — в своём слое: раздел «Админ» может быть закрыт.
  function renderLayer() {
    let layer = $('admLayer');
    if (!layer) { layer = document.createElement('div'); layer.id = 'admLayer'; document.body.appendChild(layer); }
    layer.innerHTML = `${st.sheet ? sheetHtml() : ''}${st.confirm ? `<div class="adm-modal" role="dialog" aria-modal="true" aria-labelledby="admConfirmTitle"><div class="card"><h2 id="admConfirmTitle">Точно?</h2><p class="small adm-pre">${h(st.confirm.text)}</p>
        <div class="actions"><button class="btn adm-danger-solid" data-adm-do="confirm_yes" ${busy()}>Да</button><button class="btn ghost" data-adm-do="confirm_no">Отмена</button></div></div></div>` : ''}`;
    if (st.confirm) { const yes = layer.querySelector('[data-adm-do="confirm_yes"]'); if (yes) yes.focus({ preventScroll: true }); }
  }

  function render() {
    renderLayer();
    const box = $('adminOut');
    if (!box || $('view-admin').hidden) return;
    const focus = document.activeElement && box.contains(document.activeElement) ? document.activeElement : null;
    const key = focus && ['data-adm-ev', 'data-adm-bank', 'data-adm-share', 'data-adm-end', 'data-adm-nick', 'data-adm-plan', 'data-adm-rank', 'data-adm-storm', 'data-adm-import', 'data-adm-am', 'data-adm-amt', 'data-adm-shop', 'data-adm-evr', 'data-adm-evc', 'data-adm-unk-q'].map((a) => (focus.hasAttribute(a) ? `[${a}="${focus.getAttribute(a)}"]` : '')).join('');
    const pos = focus && typeof focus.selectionStart === 'number' ? focus.selectionStart : null;
    const visits = st.sub === 'visits' ? $('visitsOut') : null;
    box.innerHTML = `<div class="adm-head"><h1>⚙️ Админ</h1><button class="btn ghost mini" data-adm-do="reload"${st.loading ? ' disabled' : ''} aria-label="Обновить">↻</button></div>
      ${st.expired ? `<p class="adm-msg bad" role="alert">${h(st.expired)}. Закрой мини-приложение и открой его снова — Telegram даст новый вход.</p>` : ''}
      <div class="adm-subs" role="tablist" aria-label="Разделы админки">${SUBS.map(([id, label]) => `<button type="button" class="chip" role="tab" data-adm-sub="${id}" aria-pressed="${st.sub === id}" aria-selected="${st.sub === id}">${label}</button>`).join('')}</div>
      <div class="adm-body">${bodyHtml()}</div>`;
    if (st.sub === 'cards') loadPhotos();
    if (st.sub === 'visits') {
      if (visits && visits.innerHTML) $('visitsOut').replaceWith(visits);
      else if (typeof visitsAdmin !== 'undefined' && visitsAdmin.state === 'idle') loadVisits();
      else renderVisits();
    }
    if (key) {
      const el = box.querySelector(key);
      if (el) { el.focus({ preventScroll: true }); try { if (pos !== null) el.setSelectionRange(pos, pos); } catch (e) { /* поле без выделения */ } }
    }
  }

  function openSub(sub) {
    st.sub = sub;
    st.msg = null;
    if (LOAD[sub]) load(sub); else render();
  }

  // ---------- События ----------
  function previewSoon() {
    clearTimeout(st.previewTimer);
    st.previewTimer = setTimeout(async () => {
      if (!st.form || !st.form.f.title.trim() || !st.form.f.start) return;
      try { st.form.preview = await call('event_preview', { id: st.form.id || undefined, event: st.form.f }); } catch (e) { st.form.preview = { error: e.message }; }
      render();
    }, 500);
  }
  const fromEvent = (ev) => ({ title: ev.title, start: ev.start, end: ev.end !== ev.start ? ev.end : '', time: ev.time || '', every: ev.every ? String(ev.every) : '', ours: ev.kind === 'ours', text: ev.text || '' });

  function onInput(e) {
    const t = e.target;
    // Окно «🏷 Теги» — в слое поверх страницы: поля не перерисовываются (фокус остаётся), меняются только подсказки и вид тега.
    if (t.dataset && t.dataset.admTag && t.closest && t.closest('#admLayer')) {
      st.tagForm[t.dataset.admTag] = t.value;
      const hits = $('admTagHits');
      if (t.dataset.admTag === 'q' && hits) hits.innerHTML = tagHits();
      const pv = $('admTagPreview');
      if (pv) pv.innerHTML = tagPreview();
      return;
    }
    if (!t.closest || !t.closest('#adminOut')) return;
    if (t.dataset.admEv && st.form) {
      st.form.f[t.dataset.admEv] = t.type === 'checkbox' ? t.checked : t.value;
      previewSoon();
      if (t.type === 'checkbox') render();
    } else if (t.dataset.admBank) st.bank[t.dataset.admBank] = t.value;
    else if (t.dataset.admShare !== undefined) {
      const cur = st.shares || (st.data.season && st.data.season.season ? st.data.season.season.shares.map(String) : []);
      st.shares = cur.slice();
      st.shares[Number(t.dataset.admShare)] = t.value;
      const sum = st.shares.reduce((n, x) => n + (Number(x) || 0), 0);
      const el = $('admShareSum');
      if (el) { el.textContent = `Сумма: ${sum} из 100`; el.style.color = `var(${sum === 100 ? '--good' : '--bad'})`; }
      const btn = document.querySelector('#adminOut [data-adm-do="season_shares"]');
      if (btn) btn.disabled = sum !== 100 || st.busy;
    } else if (t.dataset.admEnd) st.end[t.dataset.admEnd] = t.value;
    else if (t.dataset.admUnk === 'chat') st.unk.chat = t.value;
    else if (t.dataset.admUnkQ !== undefined) {
      st.unk.q[t.dataset.admUnkQ] = t.value;
      const box = document.querySelector(`#adminOut [data-adm-unk-hits="${CSS.escape(t.dataset.admUnkQ)}"]`);
      if (box) box.innerHTML = unkHits(t.dataset.admUnkQ);
    }
    else if (t.dataset.admNick === 'nick') st.nick.nick = t.value;
    else if (t.dataset.admNick === 'id') st.nick.id = t.value.trim();
    else if (t.dataset.admNick === 'pick') { st.nick.id = t.value; render(); }
    else if (t.dataset.admImport !== undefined) st.plan.importText = t.value;
    else if (t.dataset.admAm && st.amul.form) {
      st.amul.form[t.dataset.admAm] = t.value;
      if (t.tagName === 'SELECT' || ['bm', 'cost'].includes(t.dataset.admAm)) render();
    } else if (t.dataset.admEvr) st.evo.rates = { ...(st.evo.rates || st.data.evolution.rates), [t.dataset.admEvr]: t.value };
    else if (t.dataset.admEvc) {
      st.evo.cell[t.dataset.admEvc] = t.value;
      if (t.dataset.admEvc !== 'cost') render(); // подсказка «по формуле» — под новый ранг или шаг
    } else if (t.dataset.admAmt) st.amul.tiers = { ...(st.amul.tiers || st.data.amulets.thresholds), [t.dataset.admAmt]: t.value };
    else if (t.dataset.admShop && st.amul.shop) {
      const [i, field, j] = t.dataset.admShop.split(',');
      const s = st.amul.shop[Number(i)];
      if (field === 'season') s.season = t.value;
      else {
        const items = [0, 1, 2].map((k) => s.items[k] || { id: '', level: 0 });
        items[Number(j)] = { ...items[Number(j)], [field]: field === 'level' ? Number(t.value) || 0 : t.value };
        s.items = items;
      }
    }
  }
  // Расписание сезона: выбор ивента, ранги Эпохи (галочки), ранг Штурма.
  function onPlanChange(t) {
    const p = st.plan.plan;
    if (!p) return;
    if (t.dataset.admPlan) {
      const [i, c] = t.dataset.admPlan.split(',').map(Number);
      const old = p.blocks[i][c];
      p.blocks[i][c] = t.value ? { key: t.value, ranks: old && old.key === t.value ? old.ranks : [] } : null;
    } else if (t.dataset.admRank) {
      const [i, c, r] = t.dataset.admRank.split(',');
      const cell = p.blocks[Number(i)][Number(c)];
      if (!cell) return;
      cell.ranks = E.PLAN_RANKS.filter((x) => (x === r ? t.checked : cell.ranks.includes(x)));
    } else if (t.dataset.admStorm) {
      const [i, c] = t.dataset.admStorm.split(',').map(Number);
      const cell = p.blocks[i][c];
      if (!cell) return;
      cell.ranks = t.value ? [t.value] : [];
    } else return;
    st.plan.base = null;
    planChanged();
  }

  const markRecount = () => { if (st.msg) st.msg.recount = true; };

  async function onAction(btn) {
    const what = btn.dataset.admDo;
    if (what === 'reload' && st.sub === 'planner') await planSave();
    if (what === 'reload' && st.sub === 'visits') { st.secs.data = {}; st.secs.error = ''; } // разделы — заново (у бота кэш 10 минут)
    if (what === 'reload') { st.expired = ''; if (LOAD[st.sub]) load(); else render(); return; }
    if (what === 'event_new') { st.form = { id: '', f: emptyEvent(), preview: null }; st.msg = null; render(); return; }
    if (what === 'event_close') { st.form = null; st.msg = null; render(); return; }
    if (what === 'event_edit') {
      const ev = ((st.data.events || {}).events || []).find((x) => x.id === btn.dataset.id);
      if (!ev) return;
      st.form = { id: ev.id, f: fromEvent(ev), preview: null };
      st.msg = null;
      render();
      previewSoon();
      const form = $('admEventForm');
      if (form) form.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return;
    }
    if (what === 'event_save') {
      const fm = st.form;
      const res = await act('event_save', { id: fm.id || undefined, event: fm.f }, { where: 'form' });
      if (res && res.ok) { st.msg = { where: 'calendar', ok: true, text: res.text }; st.form = null; render(); }
      return;
    }
    if (what === 'event_del') { await act('event_del', { id: btn.dataset.id }, { where: 'calendar' }); return; }
    if (what === 'plan_season') {
      if (btn.dataset.id === st.plan.season) return;
      await planSave();
      st.plan.season = btn.dataset.id;
      st.plan.post = false;
      st.msg = null;
      load('planner');
      return;
    }
    if (what === 'plan_gap') {
      const i = Number(btn.dataset.i);
      st.plan.plan.gaps[i] = st.plan.plan.gaps[i] === 1 ? 2 : 1;
      planChanged();
      return;
    }
    if (what === 'plan_fill' || what === 'plan_again') {
      if (what === 'plan_fill') { st.plan.base = JSON.parse(JSON.stringify(st.plan.plan)); st.plan.variant = 0; } else st.plan.variant += 1;
      const filled = E.planFill(st.plan.base, st.data.planner.history, st.plan.variant);
      st.plan.plan = { ...st.plan.plan, blocks: filled.blocks };
      st.msg = { where: 'planner', ok: true, text: `Заполнил пустые${st.plan.variant ? ` (вариант ${st.plan.variant + 1})` : ''}. Твоё не трогал — поправь, что не нравится.` };
      planChanged();
      return;
    }
    if (what === 'plan_undo') {
      st.plan.plan = { ...st.plan.plan, blocks: st.plan.base.blocks };
      st.plan.base = null;
      st.msg = null;
      planChanged();
      return;
    }
    if (what === 'plan_post') { st.plan.post = !st.plan.post; render(); return; }
    if (what === 'plan_copy') {
      const area = $('admPlanPost');
      let ok = false;
      try { await navigator.clipboard.writeText(area.value); ok = true; } catch (e) {
        try { area.select(); ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      }
      st.msg = { where: 'post', ok, text: ok ? 'Скопировано.' : 'Не получилось скопировать: выдели текст и скопируй сам.' };
      render();
      return;
    }
    if (what === 'plan_import') {
      await planSave();
      await act('planner_import', { season: st.plan.season, text: st.plan.importText }, { where: 'import', after: () => { st.plan.importText = ''; } });
      return;
    }
    if (what === 'plan_publish') {
      if (!(await planSave())) { st.msg = { where: 'planner', ok: false, text: 'Сначала должно сохраниться расписание: попробуй ещё раз.' }; render(); return; }
      await act('planner_publish', { season: st.plan.season, rev: st.data.planner.plan.rev }, { where: 'planner' });
      return;
    }
    if (what === 'am_new') { st.amul.form = amEmpty(st.data.amulets); st.msg = null; render(); return; }
    if (what === 'am_edit') {
      const a = st.data.amulets.amulets.find((x) => x.id === btn.dataset.id);
      if (!a) return;
      st.amul.form = { id: a.id, name: a.name, emoji: a.emoji, release: String(a.release), bm: String(a.bm), hp: String(a.hp), cost: String(a.cost), tier: a.tier || 'auto' };
      st.msg = null;
      render();
      const form = $('admAmForm');
      if (form) form.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return;
    }
    if (what === 'am_close') { st.amul.form = null; st.msg = null; render(); return; }
    if (what === 'am_save') {
      const f = st.amul.form;
      const res = await act('amulet_save', { amulet: { ...f, id: f.id || undefined } }, { where: 'amform' });
      if (res && res.ok) { st.amul.form = null; st.msg = { where: 'amulets', ok: true, text: res.text }; render(); }
      return;
    }
    if (what === 'am_del') { await act('amulet_del', { id: btn.dataset.id }, { where: 'amulets' }); return; }
    if (what === 'am_tiers') {
      const t = st.amul.tiers || st.data.amulets.thresholds;
      await act('amulet_tiers', { thresholds: Object.fromEntries(Object.keys(t).map((k) => [k, Number(t[k])])) }, { where: 'amtiers', after: () => { st.amul.tiers = null; } });
      return;
    }
    if (what === 'am_tiers_reset') { st.amul.tiers = null; render(); return; }
    if (what === 'am_shop_edit') { st.amul.shop = JSON.parse(JSON.stringify(st.data.amulets.shop)); st.msg = null; render(); return; }
    if (what === 'am_shop_add') { st.amul.shop.push({ season: '', items: [] }); render(); return; }
    if (what === 'am_shop_del') { st.amul.shop.splice(Number(btn.dataset.i), 1); render(); return; }
    if (what === 'am_shop_close') { st.amul.shop = null; st.msg = null; render(); return; }
    if (what === 'am_shop_save') {
      const shop = st.amul.shop.map((s) => ({ season: s.season.trim(), items: s.items.filter((i) => i && i.id) }));
      await act('amulet_shop', { shop }, { where: 'amshop', after: () => { st.amul.shop = null; st.msg = { where: 'amulets', ok: true, text: 'Магазин по сезонам сохранён.' }; } });
      return;
    }
    if (what === 'am_post') { st.amul.post = !st.amul.post; render(); return; }
    if (what === 'evo_rates') {
      const r = st.evo.rates || st.data.evolution.rates;
      await act('evo_rates', { rates: Object.fromEntries(Object.keys(r).map((k) => [k, String(r[k]).replace(',', '.')])) }, { where: 'evorates', after: () => { st.evo.rates = null; } });
      return;
    }
    if (what === 'evo_rates_reset') { st.evo.rates = null; render(); return; }
    if (what === 'evo_pick') {
      const fix = st.data.evolution.cells[`${btn.dataset.rank}:${btn.dataset.level}`];
      st.evo.cell = { rank: btn.dataset.rank, level: btn.dataset.level, cost: fix ? String(fix) : '' };
      st.msg = null;
      render();
      const form = $('admEvoCell');
      if (form) form.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return;
    }
    if (what === 'evo_cell') {
      const c = st.evo.cell;
      if (String(c.cost).trim() === '') { st.msg = { where: 'evocell', ok: false, text: 'Впиши стоимость или нажми «Убрать поправку».' }; render(); return; }
      await act('evo_cell', { rank: c.rank, level: Number(c.level), cost: Number(c.cost) }, { where: 'evocell' });
      return;
    }
    if (what === 'evo_cell_del') {
      await act('evo_cell', { rank: btn.dataset.rank, level: Number(btn.dataset.level), cost: null }, { where: 'evocell', after: () => { st.evo.cell.cost = ''; } });
      return;
    }
    if (what === 'am_copy') {
      const area = $('admAmPost');
      let ok = false;
      try { await navigator.clipboard.writeText(area.value); ok = true; } catch (e) {
        try { area.select(); ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      }
      st.msg = { where: 'ampost', ok, text: ok ? 'Скопировано — вставь в Telegram.' : 'Не получилось скопировать: выдели текст и скопируй сам.' };
      render();
      return;
    }
    if (what === 'bank_add') {
      await act('bank_add', { amount: Number(st.bank.amount), comment: st.bank.comment }, { where: 'bank', after: () => { st.bank = { amount: '', comment: '' }; } });
      return;
    }
    if (what === 'shares_reset') { st.shares = null; render(); return; }
    if (what === 'season_shares') {
      const shares = (st.shares || st.data.season.season.shares.map(String)).map((x) => Number(x));
      await act('season_shares', { shares }, { where: 'shares', after: () => { st.shares = null; } });
      return;
    }
    if (what === 'events_remind') { await act('events_remind', { on: btn.checked }, { where: 'remind' }); return; }
    if (what === 'season_end') { await act('season_end', { id: st.data.season.end.id }, { where: 'end' }); return; }
    if (what === 'contest_stop' || what === 'contest_cancel') { await act(what, {}, { where: 'contest' }); return; }
    if (what === 'tops_build' || what === 'tops_stop') { await act(what, {}, { where: 'tops' }); return; }
    if (what === 'contest_recount') { st.recountHint = false; await act('contest_recount', {}, { where: 'contest', after: markRecount }); return; }
    if (what === 'recount_apply') { await act('contest_recount', { apply: true }, { where: 'contest', after: markRecount }); return; }
    if (what === 'contest_end') { await act('contest_end', { date: st.end.date, time: st.end.time }, { where: 'end' }); return; }
    if (what === 'sections_days') { st.secs.days = Number(btn.dataset.days) === 30 ? 30 : 7; if (st.secs.data[st.secs.days]) render(); else loadSections(); return; }
    if (what === 'unknown_find') { await act('unknown_find', { chat: st.unk.chat }, { where: 'unknown', after: () => { st.unk.bound = {}; st.unk.q = {}; } }); return; }
    if (what === 'unknown_bind') {
      const { nick, id, name } = btn.dataset;
      await act('contest_nick', { nick, id }, { where: 'unknown', after: () => { st.unk.bound[nick] = `${name} (${id})`; st.unk.q[nick] = ''; st.unk.recount = true; } });
      return;
    }
    if (what === 'unknown_recount') { st.unk.recount = false; st.recountHint = false; openSub('contest'); await act('contest_recount', {}, { where: 'contest', after: markRecount }); return; }
    if (what === 'contest_nick') {
      await act('contest_nick', { nick: st.nick.nick, id: st.nick.id }, { where: 'nick', after: () => { st.nick = { nick: '', id: '' }; st.recountHint = true; } });
      return;
    }
    if (what === 'contest_unnick') { await act('contest_unnick', { nick: btn.dataset.nick }, { where: 'nick', after: () => { st.recountHint = true; } }); return; }
    if (what === 'offer_yes' || what === 'offer_no') { await act('offer_decide', { id: btn.dataset.id, replace: what === 'offer_yes' }, { where: 'cards' }); return; }
    if (what === 'cards_artonly') { await act('cards_artonly', { on: btn.checked }, { where: 'cards' }); return; }
    if (what === 'imp_start') { await impRun(); return; }
    if (what === 'card_gray_fix') { await act('card_gray_fix', {}, { where: 'cards' }); return; }
    if (what === 'card_del') {
      const sh = st.sheet;
      await act('card_del', { code: sh.code, skin: btn.dataset.skin || '', name: heroLabel(sh.code) }, { where: 'sheet' });
      return;
    }
    if (what === 'banner_off' || what === 'banner_del') { await act('banner_remove', { id: st.sheet.id, keep: what === 'banner_off' }, { where: 'sheet' }); return; }
    if (what === 'tag_toggle') { await act(btn.checked ? 'tag_set' : 'tag_del', { id: st.sheet.id, type: btn.dataset.type }, { where: 'sheet' }); return; }
    if (what === 'tag_custom') {
      const f = st.tagForm;
      await act('tag_set', { id: st.sheet.id, type: 'custom', text: f.text.trim(), emoji: f.emoji.trim(), color: f.color }, { where: 'sheet' });
      return;
    }
    if (what === 'tag_custom_del') {
      await act('tag_del', { id: st.sheet.id, type: 'custom' }, { where: 'sheet', after: () => { st.tagForm = { ...st.tagForm, text: '', emoji: '', color: 'gray' }; } });
      return;
    }
    if (what === 'twin_set') { await act('twin_set', { id: st.sheet.id, main: btn.dataset.id }, { where: 'sheet', after: () => { st.tagForm.q = ''; } }); return; }
    if (what === 'twin_del') { await act('twin_del', { id: st.sheet.id }, { where: 'sheet' }); return; }
    if (what === 'pair_twin') { await act('twin_set', { id: btn.dataset.id, main: btn.dataset.main }, { where: 'twins', after: () => load('twins') }); return; }
    if (what === 'twin_no') { await act('twin_no', { a: btn.dataset.a, b: btn.dataset.b }, { where: 'twins' }); return; }
    if (what === 'sheet_close') { st.sheet = null; if (st.msg && st.msg.where === 'sheet') st.msg = null; renderLayer(); return; }
    if (what === 'sheet_offers') { st.sheet = null; renderLayer(); showTab('admin'); openSub('cards'); return; }
    if (what === 'confirm_no') { st.confirm = null; render(); return; }
    if (what === 'confirm_yes') {
      const c = st.confirm;
      st.confirm = null;
      await act(c.action, { ...c.body, confirm: true }, { where: c.where, after: c.after });
    }
  }

  document.addEventListener('input', onInput);
  document.addEventListener('change', (e) => {
    const d = e.target.dataset;
    if (d && (d.admNick === 'pick' || d.admTag === 'color' || d.admUnk === 'chat')) onInput(e);
    if (d && (d.admPlan || d.admRank || d.admStorm) && e.target.closest && e.target.closest('#adminOut')) onPlanChange(e.target);
    if (d && d.admImp && e.target.closest && e.target.closest('#adminOut')) onImpChange(e.target);
    if (d && d.admShop && e.target.tagName === 'SELECT' && e.target.closest && e.target.closest('#adminOut')) onInput(e);
  });
  document.addEventListener('click', (e) => {
    const edit = e.target.closest && e.target.closest('[data-adm-edit]');
    if (edit) {
      e.preventDefault();
      e.stopPropagation();
      const kind = edit.dataset.admEdit;
      const id = edit.dataset.admId;
      if (kind === 'card' || kind === 'banner' || kind === 'tags') { openSheet(kind, id); return; } // окно поверх карточки героя или профиля
      showTab('admin');
      if (kind === 'event') {
        st.sub = 'calendar';
        load('calendar').then(() => { const btn = document.querySelector(`#adminOut [data-adm-do="event_edit"][data-id="${CSS.escape(id)}"]`); if (btn) onAction(btn); });
      } else openSub(kind === 'season' ? 'season' : kind === 'records' ? 'records' : kind === 'evolution' ? 'evolution' : 'summary');
      return;
    }
    if (!e.target.closest || !e.target.closest('#adminOut, #admLayer')) return;
    const sub = e.target.closest('[data-adm-sub]');
    if (sub) { openSub(sub.dataset.admSub); return; }
    if (e.target.closest('[data-adm-errs]')) { st.showErrs = !st.showErrs; render(); return; }
    if (e.target.closest('[data-adm-mem]')) { toggleMem(); return; }
    const btn = e.target.closest('[data-adm-do]');
    if (btn && !btn.disabled) onAction(btn);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (st.confirm) st.confirm = null; else if (st.sheet) st.sheet = null; else return;
    render();
  });

  // Свои стили — только у админа (страница игроков их не несёт).
  const css = document.createElement('style');
  css.textContent = `
    .adm-edit { background: none; border: 0; padding: 0 4px; margin-left: 4px; cursor: pointer; font-size: 14px; line-height: 1; opacity: .75; vertical-align: middle; }
    .adm-edit:hover, .adm-edit:focus-visible { opacity: 1; }
    #view-admin { display: grid; gap: 12px; }
    #view-admin[hidden] { display: none; }
    #adminOut { display: grid; gap: 12px; min-width: 0; }
    .adm-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .adm-head h1 { margin: 0; }
    .adm-subs { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px; scrollbar-width: thin; }
    .adm-subs .chip { white-space: nowrap; flex: none; }
    .adm-body { display: grid; gap: 12px; min-width: 0; }
    .adm-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 230px), 1fr)); gap: 10px; }
    .adm-tile { text-align: left; color: var(--fg); font: inherit; cursor: pointer; }
    .adm-tile:disabled { cursor: default; opacity: 1; }
    .adm-tile:not(:disabled):hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--line)); }
    .adm-tile b { font-size: 19px; overflow-wrap: anywhere; }
    .adm-list { list-style: none; margin: 0; padding: 0; display: grid; }
    .adm-list li { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--line); min-width: 0; }
    .adm-list li:last-child { border-bottom: 0; }
    .adm-list li > span:first-child { min-width: 0; overflow-wrap: anywhere; }
    .adm-list .actions { flex: none; flex-wrap: nowrap; }
    .adm-ev.past { opacity: .65; }
    .adm-ev-text { display: block; white-space: pre-line; }
    .adm-msg { margin: 0; padding: 8px 12px; border-radius: 6px; border: 1px solid var(--line); background: var(--tint); font-size: 14px; white-space: normal; overflow-wrap: anywhere; }
    .adm-msg.ok { border-color: var(--good); }
    .adm-msg.bad { border-color: var(--bad); color: var(--bad); background: transparent; }
    .adm-pre { white-space: pre-line; overflow-wrap: anywhere; }
    .btn.adm-danger { border-color: color-mix(in srgb, var(--bad) 55%, var(--line)); color: var(--bad); }
    .btn.adm-danger-solid { background: var(--bad); border-color: var(--bad); color: var(--on-accent); }
    .adm-shares { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; }
    .adm-shares input { text-align: center; }
    .adm-form .row .field { min-width: 130px; }
    .adm-am-season { display: flex; flex-wrap: wrap; gap: 6px; align-items: end; padding: 8px 0; border-bottom: 1px solid var(--line); }
    .adm-am-pick { display: inline-flex; gap: 4px; }
    .adm-am-pick select { max-width: 170px; }
    .adm-am-pick input { width: 56px; }
    .adm-evo-table td, .adm-evo-table th { text-align: right; padding: 2px 6px; font-variant-numeric: tabular-nums; }
    .adm-evo-table td:first-child { text-align: left; white-space: nowrap; color: var(--muted); }
    .adm-evo-table .link-btn { font-weight: 400; }
    .adm-evo-table .link-btn.adm-evo-fix { font-weight: 700; color: var(--accent); }
    [data-adm-evr] { width: 72px; }
    .adm-modal { position: fixed; inset: 0; z-index: 1000; background: rgba(0, 0, 0, .55); display: grid; place-items: center; padding: 16px; }
    .adm-modal .card { width: min(480px, 100%); max-height: 85vh; overflow: auto; box-shadow: 0 10px 40px rgba(0, 0, 0, .35); }
    .adm-recount summary { cursor: pointer; }
    .adm-sheet { width: min(560px, 100%); }
    .adm-tags { display: grid; gap: 4px; }
    .adm-sheet h3 { margin: 10px 0 4px; font-size: 15px; }
    .adm-hits li { padding: 6px 0; }
    .adm-spark { display: inline-flex; align-items: flex-end; gap: 1px; height: 22px; width: 100%; max-width: 220px; vertical-align: middle; }
    .adm-spark i { flex: 1; min-width: 2px; background: color-mix(in srgb, var(--accent) 70%, transparent); border-radius: 1px 1px 0 0; }
    .adm-secs td.m-meta { min-width: 120px; }
    .adm-unk-row { display: grid !important; gap: 4px; justify-content: stretch !important; }
    .adm-unk-row p { margin: 0; overflow-wrap: anywhere; }
    .adm-pairs li { display: grid; gap: 4px; justify-content: stretch; }
    .adm-pairs p { margin: 0; overflow-wrap: anywhere; }
    .adm-pairs .actions { flex-wrap: wrap; }
    .adm-pics li { justify-content: flex-start; }
    .adm-pics li > span { display: grid; gap: 2px; flex: 1; min-width: 0; }
    .adm-pics img { width: 56px; height: 74px; object-fit: contain; border-radius: 6px; background: var(--tint); flex: none; }
    .adm-pics li.adm-cur { background: var(--tint); border-radius: 6px; padding-left: 6px; padding-right: 6px; }
    .adm-offers li { display: grid; gap: 8px; justify-content: stretch; }
    .adm-offers p { margin: 0; }
    .adm-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .adm-pair figure { margin: 0; display: grid; gap: 4px; justify-items: center; }
    .adm-pair img { width: 100%; max-height: 280px; object-fit: contain; border-radius: 8px; background: var(--tint); min-height: 80px; }
    .adm-plan { display: grid; gap: 12px; grid-template-columns: minmax(0, 1fr); }
    @media (min-width: 1100px) { .adm-plan { grid-template-columns: minmax(0, 1fr) 320px; align-items: start; } .adm-plan-hints { position: sticky; top: 12px; } }
    .adm-plan-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)); gap: 10px; }
    .adm-plan-block { border: 1px solid var(--line); border-radius: 8px; padding: 10px; display: grid; gap: 6px; align-content: start; min-width: 0; background: var(--card, transparent); }
    .adm-plan-block.cur { border-color: color-mix(in srgb, var(--accent) 55%, var(--line)); }
    .adm-plan-block.bad { border-color: var(--bad); }
    .adm-plan-head { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
    .adm-plan-mark { margin: 0; }
    .adm-plan-cell { display: grid; gap: 4px; }
    .adm-plan-cell select { width: 100%; min-width: 0; }
    .adm-plan-ranks { display: flex; flex-wrap: wrap; gap: 2px 8px; font-size: 13px; }
    .adm-plan-ranks label { display: inline-flex; align-items: center; gap: 3px; cursor: pointer; }
    .adm-plan-gap { justify-self: start; }
    .adm-plan-list { margin: 0 0 8px; padding-left: 18px; display: grid; gap: 4px; font-size: 14px; }
    .adm-plan-bad { color: var(--bad); }
    .adm-plan-fill { color: var(--bad); opacity: .8; }
    .adm-plan-warn { color: var(--warn); }
    .adm-plan-counts { display: flex; flex-wrap: wrap; gap: 6px; }
    .adm-plan-count.low { border-color: var(--warn); color: var(--warn); }
    .adm-plan-post { width: 100%; min-height: 220px; font: inherit; font-size: 14px; }
    .adm-plan-hints p { margin: 6px 0 0; }
    @media (max-width: 480px) { .adm-shares { grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px; } .adm-shares input { padding: 7px 2px; } }
  `;
  document.head.appendChild(css);

  window.AniAdmin = {
    render() { if (!st.data[LOAD[st.sub]] && LOAD[st.sub] && st.loading !== st.sub) load(); else render(); pollRecount(); },
    open: openSub,
  };
})();
