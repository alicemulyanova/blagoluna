const tg = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData ? window.Telegram.WebApp : null;

// Хранилище: облако Telegram у каждого пользователя, вне Telegram localStorage для разработки.
const Store = {
  cloud: () => tg && tg.CloudStorage && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9'),
  get(key) {
    return new Promise((resolve) => {
      if (Store.cloud()) return tg.CloudStorage.getItem(key, (err, v) => resolve(err ? null : v || null));
      try { resolve(localStorage.getItem(key)); } catch (e) { resolve(null); }
    });
  },
  // Пачкой, чтобы календарь не делал 30 отдельных запросов в облако.
  getMany(keys) {
    return new Promise((resolve) => {
      if (Store.cloud()) return tg.CloudStorage.getItems(keys, (err, v) => resolve(err ? {} : v || {}));
      const out = {};
      try { keys.forEach((k) => { out[k] = localStorage.getItem(k); }); } catch (e) { /* приватный режим */ }
      resolve(out);
    });
  },
  set(key, value) {
    return new Promise((resolve) => {
      if (Store.cloud()) return tg.CloudStorage.setItem(key, value, () => resolve());
      try { localStorage.setItem(key, value); } catch (e) { /* приватный режим */ }
      resolve();
    });
  }
};

const pad = (n) => String(n).padStart(2, '0');
const isoDate = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const timeStr = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes());
const haptic = () => { if (tg && tg.HapticFeedback) tg.HapticFeedback.selectionChanged(); };
const todayIso = () => isoDate(new Date());
const PRIVACY = tg ? 'Записи видите только вы. Они хранятся в вашем Telegram.' : 'Записи видите только вы. Они хранятся на этом устройстве.';

const parse = (raw, fallback) => { try { return Object.assign(fallback, JSON.parse(raw || '{}')); } catch (e) { return fallback; } };

const emptyDay = () => ({ text: '', mood: null, insight: '', reflection: ['', '', ''], moon: '' });
const loadDay = async (iso) => parse(await Store.get('d_' + iso), emptyDay());
const saveDay = (iso, data) => Store.set('d_' + iso, JSON.stringify(data));

const emptyYear = () => ({ sankalpa: '', letter: '', wheel: {} });
const loadYear = async (y) => parse(await Store.get('y_' + y), emptyYear());
const saveYear = (y, data) => Store.set('y_' + y, JSON.stringify(data));

// Отметки состояния за месяц: { 'YYYY-MM-DD': mood }.
async function monthMoods(y, m) {
  const daysIn = new Date(y, m, 0).getDate();
  const keys = [];
  for (let d = 1; d <= daysIn; d++) keys.push('d_' + y + '-' + pad(m) + '-' + pad(d));
  const raw = await Store.getMany(keys);
  const out = {};
  keys.forEach((k) => {
    const v = parse(raw[k], {});
    if (v.mood !== null && v.mood !== undefined) out[k.slice(2)] = v.mood;
  });
  return out;
}

// Пожелание зависит от состояния и сдвигается каждый день, так подряд оно не повторяется.
const wishFor = (mood, date) => {
  const list = Content.wishes[mood];
  return list[Math.floor(Date.parse(isoDate(date)) / 864e5) % list.length];
};

// Картинки знакомства: мечта, отметка дня, цель, флажок на вершине.
const G = '#E8C872', N = '#2E3A66';
const ART = {
  dream: `<path d="M60 14l12.4 28.6 31 2.8-23.5 20.4 7 30.4L60 80.3 33.1 96.2l7-30.4-23.5-20.4 31-2.8z" fill="${G}"/><circle cx="100" cy="20" r="4" fill="${G}"/><circle cx="18" cy="96" r="3" fill="${G}"/>`,
  check: `<circle cx="60" cy="60" r="44" fill="none" stroke="${G}" stroke-width="7"/><path d="M38 61l15 15 30-32" fill="none" stroke="${N}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`,
  goal: `<circle cx="56" cy="64" r="42" fill="none" stroke="${G}" stroke-width="7"/><circle cx="56" cy="64" r="26" fill="none" stroke="${G}" stroke-width="7"/><circle cx="56" cy="64" r="9" fill="${N}"/><path d="M58 62L98 22M86 20h14v14" fill="none" stroke="${N}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`,
  flag: `<path d="M10 106l30-42 16 20 20-34 34 56z" fill="${G}"/><path d="M76 50V14" stroke="${N}" stroke-width="6" stroke-linecap="round"/><path d="M76 14l26 9-26 9z" fill="${N}"/>`
};
const artIcon = (kind, size) => `<svg width="${size}" height="${size}" viewBox="0 0 120 120" aria-hidden="true">${ART[kind]}</svg>`;

// ---------- Экраны ----------

// Один экран дня: и «Сегодня», и любой день из календаря.
async function viewDay(iso) {
  const date = parseDate(iso);
  const isToday = iso === todayIso();
  const data = await loadDay(iso);
  // Сколько дней человек идёт к цели: по самой давней из текущих целей, и сколько шагов сделано всего.
  const live = isToday ? (await loadGoals()).g.filter((g) => ['active', 'reflect', 'reviewed'].includes(g.st)) : [];
  const days = live.reduce((mx, g) => Math.max(mx, (g.w - 1) * 7 + Math.min(7, Math.max(0, g.st === 'active' ? dayOf(g) + 1 : 7))), 0);
  const steps = live.reduce((n, g) => n + doneCount(g.m) + (g.x || []).reduce((k, w) => k + doneCount(w.m), 0), 0);
  const todos = isToday ? await loadTasks() : [];
  const todosDone = todos.filter(taskDone).length;
  const path = days ? `🌿 Вы идёте к ${live.length > 1 ? 'целям' : 'цели'} ${days}-й день · сделано шагов: ${steps}` : '';
  const wd = date.getDay();

  const moods = Content.moods.map((label, i) =>
    `<button type="button" class="mood m${i} ${data.mood === i ? 'on' : ''}" data-mood="${i}"><i></i>${label}</button>`).join('');

  const satBlock = wd === 6 ? `
    <section class="plaque sat">
      <span class="eyebrow">${Content.insight.title}</span>
      <label for="f-insight"><b>${Content.insight.question}</b></label>
      <textarea id="f-insight" data-field="insight" rows="3" placeholder="Одна мысль, которую хочется забрать с собой…">${esc(data.insight)}</textarea>
    </section>` : '';
  const sunBlock = wd === 0 ? `
    <section class="plaque sun">
      <span class="eyebrow">${Content.reflection.title}</span>
      ${Content.reflection.questions.map((q, i) => `<label for="f-r${i}">${i + 1}. ${q}</label><input id="f-r${i}" data-refl="${i}" type="text" value="${esc(data.reflection[i])}">`).join('')}
    </section>` : '';

  return `
    <header class="cover">
      <div class="cover-title">${isToday ? 'GoalDone' : Content.weekdays[wd]}</div>
    </header>
    <main class="page" data-day="${iso}">
      <section class="today-card">
        <span class="day-date">${isToday ? 'Сегодня, ' : ''}${date.getDate()} ${Content.monthsGen[date.getMonth()]}</span>
        <span class="day-sub">${Content.weekdays[wd]}</span>
        ${isToday && path ? `<span class="today-hint">${path}</span>` : ''}
      </section>
      ${isToday ? (live.length
        ? `<a class="channel" href="#/goals">🎯 ${live.length > 1 ? 'Мои цели' : 'Моя цель'} и шаги <span>›</span></a>`
        : `<a class="channel" href="${BOT_GOAL_URL}" data-external target="_blank" rel="noopener">🌿 Цель маленькими шагами: шаг каждый день <span>›</span></a>`) : ''}
      ${isToday ? `<a class="channel" href="#/tasks">📝 ${todos.length
        ? `Задачи на сегодня · ${todosDone === todos.length ? 'всё сделано 🎉' : `сделано ${todosDone} из ${todos.length}`}`
        : 'Задачи на день: добавить'} <span>›</span></a>` : ''}
      <section>
        <span class="eyebrow">${isToday ? 'Как вы сегодня?' : 'Как вы были в этот день?'}</span>
        <div class="moods">${moods}</div>
        <p class="wish" id="wish" ${data.mood === null ? 'hidden' : ''}>${data.mood === null ? '' : esc(wishFor(data.mood, date))}</p>
      </section>
      <section>
        <label class="eyebrow" for="f-text">Мой день одной строкой · по желанию</label>
        <input id="f-text" data-field="text" type="text" placeholder="Сегодня я…" value="${esc(data.text)}">
      </section>
      ${satBlock}${sunBlock}
      <p class="privacy" id="saved">🔒 ${PRIVACY}</p>
    </main>`;
}

async function viewCalendar(ym) {
  const now = new Date();
  const [y, m] = ym ? ym.split('-').map(Number) : [now.getFullYear(), now.getMonth() + 1];
  const first = new Date(y, m - 1, 1, 12);
  const daysIn = new Date(y, m, 0).getDate();
  const offset = (first.getDay() + 6) % 7;
  const today = todayIso();
  const prev = m === 1 ? (y - 1) + '-12' : y + '-' + pad(m - 1);
  const next = m === 12 ? (y + 1) + '-01' : y + '-' + pad(m + 1);
  const moods = await monthMoods(y, m);
  let cells = '';
  for (let i = 0; i < offset; i++) cells += '<span class="cell empty"></span>';
  for (let d = 1; d <= daysIn; d++) {
    const date = new Date(y, m - 1, d, 12);
    const iso = isoDate(date);
    const mood = moods[iso];
    const cls = ['cell', mood !== undefined ? 'mood-' + mood : '', iso === today ? 'is-today' : ''].join(' ');
    cells += `<a class="${cls}" href="#/day/${iso}"><b>${d}</b></a>`;
  }
  return `
    <header class="cover small"><div class="cover-title">${Content.months[m - 1]}</div></header>
    <main class="page">
      <div class="month-nav">
        <a class="icon-btn" href="#/calendar/${prev}" aria-label="Предыдущий месяц">‹</a>
        <b>${Content.months[m - 1]} ${y}</b>
        <a class="icon-btn" href="#/calendar/${next}" aria-label="Следующий месяц">›</a>
      </div>
      <div class="weekdays"><span>Пн</span><span>Вт</span><span>Ср</span><span>Чт</span><span>Пт</span><span>Сб</span><span>Вс</span></div>
      <div class="calendar">${cells}</div>
      <div class="legend">${Content.moods.map((l, i) => `<span><i class="mood-${i}"></i>${l}</span>`).join('')}</div>
      <p class="muted small">Клетка окрашивается, когда вы отмечаете состояние. Нажмите на день, чтобы открыть его запись.</p>
    </main>`;
}

// Итог года: средний уровень, разброс и сравнение половин года.
function yearVerdict(all) {
  const vals = Object.keys(all).sort().map((k) => all[k]);
  if (vals.length < 14) return null;
  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  const avg = mean(vals);
  const sd = Math.sqrt(mean(vals.map((v) => (v - avg) * (v - avg))));
  const half = Math.floor(vals.length / 2);
  const share = (v) => vals.filter((x) => x === v).length / vals.length;
  let key;
  if (share(0) >= 0.35) key = 'quiet';
  else if (share(1) >= 0.35 || avg < 1.6) key = 'tired';
  else if (mean(vals.slice(half)) - mean(vals.slice(0, half)) >= 0.6) key = 'rise';
  else if (sd >= 1.3) key = 'swing';
  else if (avg >= 3.3) key = 'shine';
  else if (avg >= 2.6) key = 'warm';
  else key = 'even';
  return Content.verdicts[key];
}

function wheelSvg(values) {
  const n = Content.spheres.length, cx = 150, cy = 150, R = 105;
  const pt = (i, r) => {
    const a = -Math.PI / 2 + i * 2 * Math.PI / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  let rings = '';
  for (let k = 1; k <= 5; k++) rings += `<polygon points="${Content.spheres.map((_, i) => pt(i, R * k / 5).join(',')).join(' ')}" fill="none" stroke="#E9E9E7"/>`;
  const shape = Content.spheres.map((_, i) => pt(i, R * (values[i] || 0) / 5).join(',')).join(' ');
  const labels = Content.spheres.map((name, i) => {
    const [x, y] = pt(i, R + 14);
    const anchor = x > cx + 5 ? 'start' : x < cx - 5 ? 'end' : 'middle';
    return `<text x="${x}" y="${y}" text-anchor="${anchor}" dominant-baseline="middle" font-size="12" fill="#6B6A66">${name}</text>`;
  }).join('');
  return `<svg viewBox="-50 10 400 280" class="wheel" role="img" aria-label="Колесо баланса">${rings}<polygon points="${shape}" fill="rgba(46,58,102,.18)" stroke="#2E3A66" stroke-width="2"/>${labels}</svg>`;
}

async function viewYear() {
  const now = new Date();
  const y = now.getFullYear();
  const [year, ...months] = await Promise.all([loadYear(y), ...Array.from({ length: 12 }, (_, i) => monthMoods(y, i + 1))]);
  const all = Object.assign({}, ...months);

  let rows = '';
  months.forEach((mm, mi) => {
    const daysIn = new Date(y, mi + 1, 0).getDate();
    let cells = '';
    for (let d = 1; d <= 31; d++) {
      const v = mm[y + '-' + pad(mi + 1) + '-' + pad(d)];
      cells += d > daysIn ? '<i class="px off"></i>' : `<i class="px ${v !== undefined ? 'mood-' + v : ''}"></i>`;
    }
    rows += `<div class="px-row"><span>${Content.months[mi].slice(0, 3)}</span>${cells}</div>`;
  });

  const marked = Object.keys(all).length;
  const counts = Content.moods.map((l, i) => `<span><i class="mood-${i}"></i>${l} <b>${Object.values(all).filter((v) => v === i).length}</b></span>`).join('');
  const verdict = yearVerdict(all);
  const verdictBlock = verdict
    ? `<div class="verdict"><span class="eyebrow">Ваш год сейчас</span><b>${verdict.title}</b><p>${verdict.text}</p><p class="muted">💡 ${verdict.tip}</p></div>`
    : `<p class="muted small">Итог года появится, когда вы отметите хотя бы 14 дней. Сейчас отмечено: ${marked}.</p>`;

  const wheelFilled = Object.keys(year.wheel).length === Content.spheres.length;
  const wheelInputs = Content.spheres.map((name, si) => {
    const dots = [1, 2, 3, 4, 5].map((v) =>
      `<button type="button" class="dot ${year.wheel[si] === v ? 'on' : ''}" data-sphere="${si}" data-val="${v}" aria-label="${name}: ${v}">${v}</button>`).join('');
    return `<div class="sphere"><span>${name}</span><div class="dots">${dots}</div></div>`;
  }).join('');

  const isDecember = now.getMonth() === 11;
  const letterBlock = isDecember && year.letter
    ? `<section class="plaque sat"><span class="eyebrow">Письмо себе, написанное раньше в этом году</span><p class="letter">${esc(year.letter)}</p></section>`
    : `<section>
        <label class="eyebrow" for="f-letter">Письмо себе в декабрь</label>
        <textarea id="f-letter" data-field="letter" rows="4" placeholder="Привет, я из начала года. Я надеюсь, что ты…">${esc(year.letter)}</textarea>
        <p class="muted small">1 декабря письмо появится здесь, и вы сможете его перечитать.</p>
      </section>`;

  return `
    <header class="cover small"><div class="cover-title">Мой ${y}</div></header>
    <main class="page" data-year="${y}">
      ${isDecember ? letterBlock : ''}
      <section>
        <label class="eyebrow" for="f-sankalpa">Мечта этого года</label>
        <input id="f-sankalpa" data-field="sankalpa" type="text" placeholder="Я мечтаю…" value="${esc(year.sankalpa)}">
      </section>

      <section>
        <span class="eyebrow">Год в пикселях</span>
        <div class="pixels">${rows}</div>
        <div class="legend counts">${counts}</div>
      </section>
      ${verdictBlock}

      <section>
        <span class="eyebrow">Колесо баланса · с чего я начинаю</span>
        ${wheelSvg(year.wheel)}
        <p class="muted small">${wheelFilled ? 'Это ваша точка отсчёта. Оценки можно поправить ниже.' : 'Оцените каждую сферу от 1 до 5, и колесо нарисуется.'}</p>
        <div class="spheres">${wheelInputs}</div>
      </section>

      ${isDecember ? '' : letterBlock}
      <a class="more" href="#/welcome">Как пользоваться GoalDone</a>
      <p class="privacy" id="saved">🔒 ${PRIVACY}</p>
    </main>`;
}

// Знакомство при первом открытии: четыре экрана, на последнем мечта года.
const ONBOARDING = [
  { title: 'Приложение для ваших мечт', text: 'Мечта может стать реальностью, если идти к ней маленькими шагами. GoalDone помогает делать эти шаги каждый день, бережно к себе.', art: 'dream' },
  { title: 'Десять секунд в день', text: 'Отмечайте, как вы сегодня, одним нажатием. Календарь окрасится в цвет дня, а к концу года сложится ваша мозаика года.', art: 'check' },
  { title: 'От мечты к цели', text: 'Расскажите о мечте личному помощнику в боте. Он поможет превратить её в цель и каждый день будет присылать один маленький шаг к ней. Первая неделя бесплатно.', art: 'goal', coach: true },
  { title: 'Ваша мечта на этот год', text: 'Запишите её одной фразой. Она будет напоминать, ради чего все эти маленькие шаги.', art: 'flag', field: true }
];

// Цель ставят в боте: помощник присылает шаг каждый день.
const BOT_GOAL_URL = 'https://t.me/blagoluna_bot?start=goal';

function viewOnboarding(step) {
  const s = ONBOARDING[step];
  const dots = ONBOARDING.map((_, i) => `<i class="${i === step ? 'on' : ''}"></i>`).join('');
  return `
    <main class="onboarding">
      <div class="ob-art">${artIcon(s.art, 120)}</div>
      <h1>${s.title}</h1>
      <p>${s.text}</p>
      ${s.coach ? `<a class="more" href="${BOT_GOAL_URL}" data-external target="_blank" rel="noopener">Поставить цель ›</a>` : ''}
      ${s.field ? `<input id="ob-sankalpa" type="text" placeholder="Я мечтаю…">
        <p class="privacy">🔒 ${PRIVACY}</p>` : ''}
      <div class="ob-dots">${dots}</div>
      <button type="button" class="btn ob-next" data-step="${step}">${s.field ? 'Начать' : 'Дальше'}</button>
      ${s.field ? '<button type="button" class="ob-skip" data-step="' + step + '">Заполню позже</button>' : ''}
    </main>`;
}

async function runOnboarding() {
  document.body.classList.add('no-tabs');
  let step = 0;
  app.innerHTML = viewOnboarding(step);
  await new Promise((resolve) => {
    app.onclick = async (e) => {
      const b = e.target.closest('.ob-next, .ob-skip');
      if (!b) return;
      haptic();
      if (step < ONBOARDING.length - 1) { step++; app.innerHTML = viewOnboarding(step); return; }
      const input = document.getElementById('ob-sankalpa');
      if (b.classList.contains('ob-next') && input && input.value.trim()) {
        const y = new Date().getFullYear();
        const year = await loadYear(y);
        year.sankalpa = input.value.trim();
        await saveYear(y, year);
      }
      app.onclick = null;
      resolve();
    };
  });
  await Store.set('onboarded', '1');
  document.body.classList.remove('no-tabs');
}

// ---------- Сохранение ввода ----------

// Экран #app один на всё приложение, поэтому слушатели прошлого экрана снимаем при переходе.
let binding = null;

function bindForm(root, load, save, onChange) {
  if (binding) binding.abort();
  binding = new AbortController();
  const opts = { signal: binding.signal };
  let data = null;
  const ready = load().then((d) => { data = d; });
  let timer = null;
  const persist = () => { clearTimeout(timer); timer = setTimeout(() => save(data), 400); };

  root.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    await ready;
    if (b.dataset.mood !== undefined) {
      const v = Number(b.dataset.mood);
      data.mood = data.mood === v ? null : v;
      root.querySelectorAll('[data-mood]').forEach((x) => x.classList.toggle('on', Number(x.dataset.mood) === data.mood));
    } else if (b.dataset.sphere !== undefined) {
      const si = b.dataset.sphere, v = Number(b.dataset.val);
      if (data.wheel[si] === v) delete data.wheel[si]; else data.wheel[si] = v;
      root.querySelectorAll(`[data-sphere="${si}"]`).forEach((x) => x.classList.toggle('on', Number(x.dataset.val) === data.wheel[si]));
    } else return;
    haptic();
    if (onChange) onChange(data);
    persist();
  }, opts);

  root.addEventListener('input', async (e) => {
    await ready;
    const t = e.target;
    if (t.dataset.field) data[t.dataset.field] = t.value;
    else if (t.dataset.refl !== undefined) data.reflection[Number(t.dataset.refl)] = t.value;
    else return;
    persist();
  }, opts);
}

function bindDay(root, iso) {
  const date = parseDate(iso);
  bindForm(root, () => loadDay(iso), (d) => saveDay(iso, d), (d) => {
    const w = document.getElementById('wish');
    if (!w) return;
    w.hidden = d.mood === null;
    w.textContent = d.mood === null ? '' : wishFor(d.mood, date);
  });
}

function bindYear(root, y) {
  bindForm(root, () => loadYear(y), (d) => saveYear(y, d), (d) => {
    const old = root.querySelector('.wheel');
    if (old) old.outerHTML = wheelSvg(d.wheel);
  });
}


// ---------- Цели ----------
// Цели ведёт бот. Он кладёт их в ссылку приложения (?g=…): JSON, сжатый deflate-raw, в base64url.
// Строку храним как есть: в облаке Telegram одно значение до 4096 символов, длиннее держим только в памяти.
let goalsCache = null;
async function inflateGoals(b64) {
  const bin = Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const stream = new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return JSON.parse(await new Response(stream).text());
}
async function loadGoals() {
  if (goalsCache) return goalsCache;
  let data = null;
  try { const saved = await Store.get('goals'); if (saved) data = await inflateGoals(saved); } catch (e) { data = null; }
  const fresh = new URLSearchParams(location.search).get('g');
  if (fresh) {
    try {
      const d = await inflateGoals(fresh);
      if (!data || d.t >= data.t) { data = d; if (fresh.length <= 4000) Store.set('goals', fresh); }
    } catch (e) { /* битая ссылка: остаёмся с сохранённым */ }
  }
  goalsCache = data || { t: 0, g: [] };
  return goalsCache;
}

const shortDate = (iso) => { const d = parseDate(iso); return `${d.getDate()} ${Content.monthsGen[d.getMonth()]}`; };
const addDays = (iso, n) => { const d = parseDate(iso); d.setDate(d.getDate() + n); return isoDate(d); };
const dayOf = (g) => (g.a ? Math.round((parseDate(todayIso()) - parseDate(g.a)) / 86400000) : -1);
const doneCount = (marks) => Object.values(marks || {}).filter((v) => v === true).length;

function goalStatus(g) {
  const i = dayOf(g);
  if (g.st === 'active') return i < 0 ? `Неделя ${g.w} · начнётся ${shortDate(g.a)}` : i < 7 ? `Неделя ${g.w} · день ${i + 1} из 7` : `Неделя ${g.w} завершена`;
  if (g.st === 'reflect') return 'Неделя позади · бот ждёт ваш итог';
  if (g.st === 'reviewed') return 'Итог готов · решите в боте, что дальше';
  if (g.st === 'paused') return 'На паузе';
  if (g.st === 'done') return '🎉 Цель достигнута';
  return '';
}

function weekDots(g) {
  const i = g.st === 'active' ? dayOf(g) : 7;
  let out = '';
  for (let k = 0; k < 7; k++) {
    const m = (g.m || {})[k];
    out += `<i class="${m === true ? 'ok' : m === false ? 'miss' : k === i ? 'now' : ''}"></i>`;
  }
  return `<span class="week-dots" aria-label="Сделано ${doneCount(g.m)} из 7">${out}</span>`;
}

const goalCard = (g) => `
  <a class="goal-card" href="#/goal/${g.i}">
    <span class="eyebrow">${esc(goalStatus(g))}</span>
    <b>${esc(g.d)}</b>
    ${g.dr ? `<small>Мечта: ${esc(g.dr)}</small>` : ''}
    ${['active', 'reflect', 'reviewed'].includes(g.st) ? weekDots(g) : ''}
  </a>`;

async function viewGoals() {
  const data = await loadGoals();
  const live = data.g.filter((g) => ['active', 'reflect', 'reviewed'].includes(g.st));
  const paused = data.g.filter((g) => g.st === 'paused');
  const done = data.g.filter((g) => g.st === 'done');
  const group = (title, list) => (list.length ? `<section class="goal-list"><span class="eyebrow">${title}</span>${list.map(goalCard).join('')}</section>` : '');
  const body = data.g.length ? `
      ${group('Сейчас', live)}${group('Достигнуты', done)}${group('На паузе', paused)}
      <a class="more" href="${BOT_GOAL_URL}" data-external target="_blank" rel="noopener">+ Новая цель</a>
      <p class="privacy">Шаги отмечаются в боте. Обновлено ${new Date(data.t).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.</p>` : `
      <section class="hint goal-empty">
        <p>Целей пока нет</p>
        <span>Расскажите о мечте личному помощнику в боте. Он поможет превратить её в цель и разбить на маленькие шаги, а цель появится здесь.</span>
      </section>
      <a class="btn" href="${BOT_GOAL_URL}" data-external target="_blank" rel="noopener">Поставить цель</a>
      <p class="privacy">Если цель уже есть, откройте приложение кнопкой «Открыть» в чате с ботом, и она появится здесь.</p>`;
  return `
    <header class="cover small"><div class="cover-title">Мои цели</div></header>
    <main class="page">${body}</main>`;
}

function stepList(steps, marks, start, today) {
  return `<ol class="step-list">${steps.map((s, k) => {
    const m = (marks || {})[k];
    const cls = m === true ? 'ok' : m === false ? 'miss' : k === today ? 'now' : '';
    const label = m === true ? 'сделано' : m === false ? 'не получилось' : k === today ? 'сегодня' : '';
    return `<li class="${cls}"><span class="step-mark" aria-hidden="true"></span><div><small>День ${k + 1}${start ? ' · ' + shortDate(addDays(start, k)) : ''}${label ? ' · ' + label : ''}</small>${esc(s)}</div></li>`;
  }).join('')}</ol>`;
}

async function viewGoal(id, sub) {
  const data = await loadGoals();
  const g = data.g.find((x) => String(x.i) === String(id));
  if (!g) return `<header class="cover small"><div class="cover-title">Цель</div></header><main class="page"><p class="muted">Цель не найдена.</p><a class="more" href="#/goals">‹ Все цели</a></main>`;
  const steps = sub === 'steps';
  const total = doneCount(g.m) + (g.x || []).reduce((n, w) => n + doneCount(w.m), 0);
  const about = `
      ${g.dr ? `<section><span class="eyebrow">Мечта</span><p class="goal-text">${esc(g.dr)}</p></section>` : ''}
      <section><span class="eyebrow">Цель</span><p class="goal-text"><b>${esc(g.d)}</b></p></section>
      <section><span class="eyebrow">Как поймём, что стало лучше</span><p class="goal-text">${esc(g.s)}</p></section>
      <section class="tiles">
        <div class="tile"><b>${g.w}</b><small>${g.w === 1 ? 'неделя' : 'неделя по счёту'}</small></div>
        <div class="tile"><b>${total}</b><small>шагов сделано за всё время</small></div>
      </section>
      <p class="goal-status">${esc(goalStatus(g))}</p>`;
  const today = g.st === 'active' ? dayOf(g) : -1;
  const past = (g.x || []).slice().reverse().map((w) => `
      <details class="past-week">
        <summary>Неделя ${w.w} · сделано ${doneCount(w.m)} из ${w.p.length}</summary>
        ${stepList(w.p, w.m, null, -1)}
        ${w.r ? `<p class="review">${esc(w.r)}</p>` : ''}
      </details>`).join('');
  const stepsView = `
      <section><span class="eyebrow">Неделя ${g.w}${g.a ? ' · с ' + shortDate(g.a) : ''}</span>${stepList(g.p, g.m, g.a, today)}</section>
      ${past ? `<section><span class="eyebrow">Прошлые недели</span>${past}</section>` : ''}
      <p class="privacy">Отметить шаг можно в боте, в утреннем или вечернем сообщении.</p>`;
  return `
    <header class="cover small"><div class="cover-title">Цель</div></header>
    <main class="page">
      <a class="back" href="#/goals">‹ Все цели</a>
      <nav class="seg" aria-label="Разделы цели">
        <a href="#/goal/${g.i}" class="${steps ? '' : 'on'}">О цели</a>
        <a href="#/goal/${g.i}/steps" class="${steps ? 'on' : ''}">Шаги</a>
      </nav>
      ${steps ? stepsView : about}
    </main>`;
}

// ---------- Задачи: обычные дела на день, не связанные с мечтой ----------
// Хранятся одной строкой 'tasks' в облаке Telegram: [{i, t: текст, r: 1 если каждый день, x: дата, когда отмечена}].
// Задача сделана сегодня, если x === сегодня. Разовые задачи, сделанные в прошлые дни, убираем при загрузке.
const TASKS_MAX = 40, TASK_LEN = 120;
async function loadTasks() {
  let list = [];
  try { list = JSON.parse((await Store.get('tasks')) || '[]'); } catch (e) { list = []; }
  const today = todayIso();
  return list.filter((k) => k.r || !k.x || k.x === today);
}
const saveTasks = (list) => Store.set('tasks', JSON.stringify(list));
const taskDone = (k) => k.x === todayIso();

function taskRow(k) {
  return `<li class="${taskDone(k) ? 'ok' : ''}">
    <button type="button" class="task-check" data-task="${k.i}" aria-label="${taskDone(k) ? 'Снять отметку' : 'Отметить сделанной'}"><span class="step-mark"></span></button>
    <span class="task-text">${esc(k.t)}${k.r ? '<small>каждый день</small>' : ''}</span>
    <button type="button" class="task-del" data-del="${k.i}" aria-label="Удалить задачу">×</button>
  </li>`;
}

async function viewTasks() {
  const list = await loadTasks();
  const open = list.filter((k) => !taskDone(k)), done = list.filter(taskDone);
  return `
    <header class="cover small"><div class="cover-title">Задачи</div></header>
    <main class="page">
      <form class="task-form" id="task-form">
        <input id="task-input" type="text" maxlength="${TASK_LEN}" placeholder="Новая задача" autocomplete="off">
        <div class="task-form-row">
          <label class="task-daily"><input type="checkbox" id="task-daily"> Каждый день</label>
          <button class="btn" type="submit">Добавить</button>
        </div>
      </form>
      ${list.length ? `
        <section>
          <span class="eyebrow">На сегодня · ${open.length ? `осталось ${open.length}` : 'всё сделано 🎉'}</span>
          ${open.length ? `<ul class="step-list task-list">${open.map(taskRow).join('')}</ul>` : ''}
        </section>
        ${done.length ? `<section><span class="eyebrow">Сделано сегодня · ${done.length}</span><ul class="step-list task-list">${done.map(taskRow).join('')}</ul></section>` : ''}`
      : `<div class="hint goal-empty"><b>Задач пока нет</b><span>Сюда удобно записывать обычные дела на день: проверить почту, сделать зарядку, позвонить маме. Отметьте «Каждый день», и задача будет появляться снова каждое утро.</span></div>`}
      <p class="privacy">Шаги к мечте живут во вкладке «Цели», а здесь простые дела на день.</p>
    </main>`;
}

function bindTasks(root) {
  if (binding) binding.abort();
  binding = new AbortController();
  const opts = { signal: binding.signal };
  const rerender = async () => { root.innerHTML = await viewTasks(); };
  root.addEventListener('submit', async (e) => {
    if (e.target.id !== 'task-form') return;
    e.preventDefault();
    const input = root.querySelector('#task-input'), text = input.value.trim().slice(0, TASK_LEN);
    if (!text) { input.focus(); return; }
    const list = await loadTasks();
    if (list.length >= TASKS_MAX) { input.value = ''; input.placeholder = `Можно до ${TASKS_MAX} задач, удалите лишние`; return; }
    list.push({ i: Date.now().toString(36), t: text, r: root.querySelector('#task-daily').checked ? 1 : 0, x: '' });
    await saveTasks(list);
    await rerender();
    root.querySelector('#task-input').focus();
  }, opts);
  root.addEventListener('click', async (e) => {
    const check = e.target.closest('[data-task]'), del = e.target.closest('[data-del]');
    if (!check && !del) return;
    const list = await loadTasks();
    if (check) {
      const k = list.find((t) => t.i === check.dataset.task);
      if (!k) return;
      k.x = taskDone(k) ? '' : todayIso();
      if (tg && tg.HapticFeedback && k.x) tg.HapticFeedback.notificationOccurred('success');
      await saveTasks(list);
    } else {
      await saveTasks(list.filter((t) => t.i !== del.dataset.del));
    }
    await rerender();
  }, opts);
}

// ---------- Навигация ----------

const app = document.getElementById('app');
const tabs = document.querySelectorAll('.tabbar a');

async function route() {
  const hash = location.hash || '#/today';
  const [, name, arg, sub] = hash.split('/');
  if (name === 'welcome') {
    if (binding) binding.abort();
    await runOnboarding();
    location.hash = '#/today';
    return;
  }
  const dayIso = name === 'day' && arg ? arg : todayIso();
  if (name === 'goals') app.innerHTML = await viewGoals();
  else if (name === 'tasks') app.innerHTML = await viewTasks();
  else if (name === 'goal') app.innerHTML = await viewGoal(arg, sub);
  else if (name === 'calendar') app.innerHTML = await viewCalendar(arg);
  else if (name === 'year') app.innerHTML = await viewYear();
  else app.innerHTML = await viewDay(dayIso);
  window.scrollTo(0, 0);
  const tab = name === 'day' ? 'calendar' : name === 'goal' ? 'goals' : (name || 'today');
  tabs.forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  if (name === 'year') bindYear(app, new Date().getFullYear());
  else if (name === 'tasks') bindTasks(app);
  else if (!['calendar', 'goals', 'goal'].includes(name)) bindDay(app, dayIso);
  else if (binding) binding.abort();
  if (tg) {
    if (name === 'day' || name === 'goal') tg.BackButton.show(); else tg.BackButton.hide();
  }
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-external]');
  if (a && tg) {
    e.preventDefault();
    tg.openTelegramLink(a.href);
    // Ссылка на нашего же бота: Telegram отправит команду в чат, а приложение закрываем, чтобы человек сразу оказался в чате.
    if (a.href.startsWith('https://t.me/blagoluna_bot')) setTimeout(() => tg.close(), 300);
  }
});

if (tg) {
  tg.ready();
  tg.expand();
  if (tg.setHeaderColor) tg.setHeaderColor('#2E3A66');
  if (tg.setBackgroundColor) tg.setBackgroundColor('#FFFFFF');
  tg.BackButton.onClick(() => history.back());
}

window.addEventListener('hashchange', route);
Store.get('onboarded').then(async (done) => {
  if (!done) await runOnboarding();
  route();
});
