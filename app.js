// Study with Gabi: daily plan + flashcards + quizzes, all from content.json.
// Progress is stored on the device (localStorage). No accounts, no server.
'use strict';

const STATE_KEY = 'study-with-gabi:state';
const app = document.getElementById('app');
let content = null;   // loaded content.json
let state = null;     // saved progress
let session = null;   // in-progress flashcard or quiz run (memory only)

/* ---------- dates (local time, YYYY-MM-DD) ---------- */
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const today = () => iso(new Date());
const pretty = s => parse(s).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

/* ---------- helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const topicById = id => content.topics.find(t => t.id === id);
// The courses she's studying now (Settings), and their topics. Progress on other courses is kept.
const isStudying = t => state.settings.courses.includes(t.course);
const studying = () => content.topics.filter(isStudying);
const courseById = id => content.courses.find(c => c.id === id);
const tp = id => (state.topics[id] ||= { done: false, attempts: 0, lastScore: null, bestScore: null, completedOn: null, nextReview: null });
const save = () => { try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch (e) { alert('Could not save progress: ' + e.message); } };

// A short message at the bottom of the screen, so an action never happens silently.
let toastTimer = null;
function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

/* ---------- state ---------- */
function defaultSettings() {
  const s = content.defaults || {};
  return {
    start: s.start || today(),
    end: s.end || addDays(today(), 20),
    offDays: s.offDays || [],          // 0=Sun … 6=Sat
    finalReview: s.finalReview !== false,
    courses: defaultCourses()
  };
}

// Courses marked "current" in content.json, else the newest semester's (the last listed), else all.
function defaultCourses() {
  const cs = content.courses;
  const cur = cs.filter(c => c.current);
  if (cur.length) return cur.map(c => c.id);
  const last = cs[cs.length - 1];
  return (last?.term ? cs.filter(c => c.term === last.term) : cs).map(c => c.id);
}

function loadState() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STATE_KEY)); } catch (e) { /* ignore */ }
  if (saved && saved.contentId === content.id) {
    state = saved;
  } else {
    // New content set (new semester) or first launch: start fresh.
    state = { contentId: content.id, settings: defaultSettings(), plan: {}, topics: {}, onboarded: false };
  }
  // Fields added later; saved progress from before them gets empty ones.
  state.log ||= {}; state.history ||= []; state.qstats ||= {}; state.mycards ||= {};
  state.settings.exams ||= [];
  state.settings.courses = (state.settings.courses || []).filter(courseById);
  if (!state.settings.courses.length) state.settings.courses = defaultCourses();
  // Make sure the plan holds exactly the topics she's studying (handles topics added mid-break).
  const planned = new Set(Object.values(state.plan).flat());
  const now = studying();
  // A course file that didn't load (offline) leaves the plan alone.
  if (!content.missing.length && (now.some(t => !planned.has(t.id)) || planned.size !== now.length)) rebuildPlan();
  save();
}

function studyDays() {
  const { start, end, offDays } = state.settings;
  const days = [];
  for (let d = start; d <= end; d = addDays(d, 1)) if (!offDays.includes(parse(d).getDay())) days.push(d);
  return days;
}

function finalDay() {
  const days = studyDays();
  return state.settings.finalReview && days.length >= 5 ? days[days.length - 1] : null;
}

// Keeps finished topics where they were, spreads unfinished ones over the remaining days.
function rebuildPlan() {
  const plan = {};
  const done = studying().filter(t => tp(t.id).done);
  const todo = studying().filter(t => !tp(t.id).done);
  for (const t of done) (plan[tp(t.id).completedOn || state.settings.start] ||= []).push(t.id);

  const fd = finalDay();
  const from = today() > state.settings.start ? today() : state.settings.start;
  let days = studyDays().filter(d => d >= from && d !== fd);
  if (!days.length) days = [from];
  // A class with an exam coming goes first, and each of its topics lands before the exam.
  const dl = t => examDeadline(t) || '9999';
  todo.sort((a, b) => dl(a) < dl(b) ? -1 : dl(a) > dl(b) ? 1 : 0);
  todo.forEach((t, i) => {
    let d = days[Math.floor(i * days.length / todo.length)];
    const lim = examDeadline(t);
    if (lim && d > lim) d = days.filter(x => x <= lim).pop() || from;
    (plan[d] ||= []).push(t.id);
  });
  state.plan = plan;
}

function plannedDate(id) {
  for (const [d, ids] of Object.entries(state.plan)) if (ids.includes(id)) return d;
  return null;
}

/* ---------- what's due today ---------- */
function dueToday() {
  const t = today();
  const firstDay = studyDays()[0] || state.settings.start;
  const horizon = t < firstDay ? firstDay : t;   // before break starts: show day 1 as a head start
  const fresh = [];
  for (const [d, ids] of Object.entries(state.plan).sort()) {
    if (d > horizon) continue;
    for (const id of ids) if (!tp(id).done && topicById(id)) fresh.push({ id, carried: d < t && t >= firstDay });
  }
  const reviews = studying()
    .filter(x => tp(x.id).done && tp(x.id).nextReview && tp(x.id).nextReview <= t)
    .sort((a, b) => (tp(a.id).lastScore ?? 0) - (tp(b.id).lastScore ?? 0))
    .slice(0, 3)
    .map(x => x.id);
  return { fresh, reviews, preview: t < firstDay };
}

// Score-based spacing: weak topics come back sooner.
function scheduleReview(id, pct) {
  const gap = pct < 60 ? 1 : pct < 80 ? 3 : 7;
  tp(id).nextReview = addDays(today(), gap);
}

/* ---------- shared bits for the views ---------- */
const PALETTE = ['#3b7dd8', '#d9485f', '#1f9d74', '#d98a1c', '#7a5bd6', '#1a9bb5', '#c94f9a', '#6b9a2a'];
function blockColor(block) {
  const blocks = [...new Set(content.topics.map(t => t.block || 'Other'))];
  return PALETTE[Math.max(0, blocks.indexOf(block || 'Other')) % PALETTE.length];
}
const scoreClass = s => s == null ? 'good' : s < 60 ? 'bad' : s < 80 ? 'warn' : 'good';
const shortDay = s => parse(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const longDay = s => parse(s).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const reviewsOn = d => studying().filter(t => tp(t.id).done && tp(t.id).nextReview === d).map(t => t.id);

// Back links. The main pages (tabs and search) are where she starts from; "back" from a topic
// goes to whichever of them she came from, and its label says which.
const MAIN_PAGES = { today: 'Today', calendar: 'Calendar', topics: 'Topics', search: 'Search', stats: 'Stats' };
let prevHash = null, curHash = null, lastMain = '#/today';
const viewOf = h => (h || '').slice(2).split('?')[0].split('/')[0] || 'today';
const mainLabel = h => MAIN_PAGES[viewOf(h)] || 'Today';
// Straight from a main page: back to it. Otherwise to the given parent page.
const backTarget = (parent, label) => prevHash && MAIN_PAGES[viewOf(prevHash)] ? [prevHash, mainLabel(prevHash)] : [parent, label];
const backToMain = () => backTarget(lastMain, mainLabel(lastMain));
const backLink = ([href, label]) => `<a class="back" href="${href}" data-back>‹ ${esc(label)}</a>`;
// "Back to today" style button for the end of a quiz or exam.
const doneBtn = (cls = '') => `<a class="btn block ${cls}" href="${lastMain}">Back to ${mainLabel(lastMain).toLowerCase()}</a>`;
function wireBack() {
  // Same page as the one before: use the browser's back so history stays tidy.
  app.querySelector('[data-back]')?.addEventListener('click', e => { if (e.currentTarget.getAttribute('href') === prevHash) { e.preventDefault(); history.back(); } });
}

function ring(pct, label) {
  const r = 30, c = 2 * Math.PI * r;
  return `<div class="ring"><svg viewBox="0 0 72 72" aria-hidden="true">
      <circle cx="36" cy="36" r="${r}" class="ring-bg"/>
      <circle cx="36" cy="36" r="${r}" class="ring-fg" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct / 100)}"/>
    </svg><div class="ring-text"><b>${pct}%</b><span>${label}</span></div></div>`;
}

function topicRow(id, { tag = '', review = false } = {}) {
  const t = topicById(id);
  const p = tp(id);
  const right = p.done && p.lastScore != null && !review
    ? `<span class="chip ${scoreClass(p.lastScore)}">${p.lastScore}%</span>`
    : p.done && !review ? `<span class="chip good">✓</span>` : `<span class="chev">›</span>`;
  return `<a class="topic-row" style="--c:${blockColor(t.block)}" href="#/topic/${encodeURIComponent(id)}${review ? '?review=1' : ''}">
    <span class="bar"></span>
    <span class="grow">
      <span class="t-title">${esc(t.title)}</span>
      <span class="t-meta">${t.block ? `<span class="block-name">${esc(t.block)}</span>` : ''}${tag}
        <span>${allCards(id).length} cards · ${t.questions?.length || 0} questions</span></span>
    </span>${right}</a>`;
}

// Status of one calendar day, shared by the week strip and the month grid.
function dayInfo(d) {
  const st = state.settings;
  const inBreak = d >= st.start && d <= st.end;
  const off = st.offDays.includes(parse(d).getDay());
  const ids = (state.plan[d] || []).filter(topicById);
  const t = today();
  const dots = ids.map(id => {
    const p = tp(id);
    return { color: blockColor(topicById(id).block), cls: p.done ? 'done' : d < t ? 'missed' : 'todo' };
  });
  return { inBreak, off, ids, dots, final: d === finalDay(), reviews: d >= t ? reviewsOn(d) : [], exams: st.exams.filter(e => e.date === d) };
}

function dotsHtml(info, max = 4) {
  const dots = info.dots.slice(0, max).map(x => `<i class="dot ${x.cls}" style="--c:${x.color}"></i>`).join('');
  const more = info.dots.length > max ? `<i class="more">+${info.dots.length - max}</i>` : '';
  const extra = (info.exams.length ? '<i class="dot exam">E</i>' : '') + (info.final ? '<i class="dot star">★</i>' : '') + (info.reviews.length && !info.dots.length ? '<i class="dot review"></i>' : '');
  return `<span class="dots">${dots}${more}${extra}</span>`;
}

/* ---------- today ---------- */
function weekStrip() {
  const t = today();
  const start = addDays(t, -parse(t).getDay());
  let h = '<div class="week">';
  for (let i = 0; i < 7; i++) {
    const d = addDays(start, i);
    const info = dayInfo(d);
    h += `<a href="#/calendar/${d}" class="wd ${d === t ? 'is-today' : ''} ${!info.inBreak || info.off ? 'is-off' : ''}">
      <span class="wd-name">${parse(d).toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
      <span class="wd-num">${parse(d).getDate()}</span>${dotsHtml(info, 3)}</a>`;
  }
  return h + '</div>';
}

function greeting() {
  const h = new Date().getHours();
  const name = state.settings.name;
  return (h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening') + (name ? `, ${esc(name)}` : '');
}

function viewToday() {
  const { fresh, reviews, preview } = dueToday();
  const total = studying().length;
  const doneCount = studying().filter(t => tp(t.id).done).length;
  const pct = total ? Math.round(doneCount / total * 100) : 0;
  const days = studyDays();
  const idx = days.indexOf(today());
  const fd = finalDay();
  const status = idx >= 0 ? `Study day ${idx + 1} of ${days.length}`
    : preview ? `Break starts ${pretty(days[0] || state.settings.start)}`
    : today() > state.settings.end ? 'Break is over. Nice work.' : 'Day off. Rest up.';

  let h = `<section class="hero">
      <div class="grow"><p class="eyebrow">${longDay(today())}</p><h1>${greeting()}</h1><p class="hero-sub">${status}</p>${streak() ? `<span class="streak-chip">🔥 ${streak()}-day streak</span>` : ''}
        <p class="hero-courses">${state.settings.courses.map(id => esc(courseById(id)?.title)).join(' · ')}</p></div>
      ${ring(pct, `${doneCount}/${total}`)}
    </section>
    ${weekStrip()}
    ${todayExtras()}
    ${backupNudge()}`;

  if (preview && fresh.length) h += `<div class="note">Head start: here's day 1 if you want to get going early.</div>`;

  if (fresh.length) {
    h += `<h2>Today's topics <span class="count">${fresh.length}</span></h2>`;
    h += fresh.map(({ id, carried }) => topicRow(id, { tag: carried ? '<span class="chip warn">Carried over</span>' : '' })).join('');
  }
  if (reviews.length) {
    h += `<h2>Review <span class="count">${reviews.length}</span></h2><p class="hint">Due for another look, weakest first.</p>`;
    h += reviews.map(id => topicRow(id, { review: true, tag: `<span class="chip ${scoreClass(tp(id).lastScore)}">Last ${tp(id).lastScore}%</span>` })).join('');
  }
  if (fd === today() || (today() > (fd || '9999') && doneCount === total)) {
    h += `<h2>Final review</h2><div class="card feature"><p>A mixed quiz across everything, weighted toward the topics you scored lowest on.</p>
      <a class="btn block" href="#/quiz/__final">Start final review</a></div>`;
  }
  if (!fresh.length && !reviews.length && fd !== today()) {
    h += `<div class="card empty"><div class="empty-icon">✓</div><p><b>Nothing due today.</b></p>
      <p class="hint">Want to keep it fresh?</p><a class="btn secondary" href="#/quiz/__mixed">Quick mixed quiz</a></div>`;
  }
  app.innerHTML = h;
  wireBackupNudge();
}

/* ---------- calendar ---------- */
function viewCalendar(sel) {
  const t = today();
  if (!sel || !/^\d{4}-\d{2}-\d{2}$/.test(sel)) sel = t < state.settings.start ? state.settings.start : t;
  const sd = parse(sel);
  const first = new Date(sd.getFullYear(), sd.getMonth(), 1);
  const prev = iso(new Date(sd.getFullYear(), sd.getMonth() - 1, 1));
  const next = iso(new Date(sd.getFullYear(), sd.getMonth() + 1, 1));
  const monthName = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const names = [0, 1, 2, 3, 4, 5, 6].map(i => new Date(2026, 1, i + 1).toLocaleDateString(undefined, { weekday: 'narrow' })); // Feb 1 2026 is a Sunday

  let grid = names.map(n => `<span class="cal-head">${n}</span>`).join('');
  for (let i = 0; i < first.getDay(); i++) grid += '<span></span>';
  for (let d = iso(first); parse(d).getMonth() === first.getMonth(); d = addDays(d, 1)) {
    const info = dayInfo(d);
    const cls = ['cal-day', d === t && 'is-today', d === sel && 'is-sel', (!info.inBreak || info.off) && 'is-off'].filter(Boolean).join(' ');
    grid += `<a href="#/calendar/${d}" class="${cls}"><span class="num">${parse(d).getDate()}</span>${dotsHtml(info, 3)}</a>`;
  }

  const done = studying().filter(x => tp(x.id).done).length;
  let h = `<div class="page-head"><h1>Calendar</h1><p class="hint">${shortDay(state.settings.start)} to ${shortDay(state.settings.end)} · ${studying().length} topics over ${studyDays().length} study days · ${done} done</p></div>
    <div class="card cal">
      <div class="cal-nav"><a href="#/calendar/${prev}" aria-label="Previous month">‹</a><b>${monthName}</b><a href="#/calendar/${next}" aria-label="Next month">›</a></div>
      <div class="cal-grid">${grid}</div>
      <div class="legend"><span><i class="dot todo" style="--c:var(--muted)"></i>Planned</span><span><i class="dot done" style="--c:var(--muted)"></i>Done</span><span><i class="dot missed" style="--c:var(--muted)"></i>Carried over</span><span><i class="dot review"></i>Review</span><span><i class="dot star">★</i>Final</span><span><i class="dot exam">E</i>Exam</span></div>
    </div>`;

  // The picked day's agenda
  const info = dayInfo(sel);
  const days = studyDays();
  const n = days.indexOf(sel);
  const label = !info.inBreak ? 'Outside the break' : info.off ? 'Day off' : `Study day ${n + 1} of ${days.length}`;
  h += `<h2 class="agenda-head">${sel === t ? 'Today · ' : ''}${longDay(sel)}</h2><p class="hint">${label}</p>`;
  h += info.exams.map(e => `<a class="card exam-card row" href="#/practice/${encodeURIComponent(e.course)}"><span class="grow"><b>${examLabel(e)}</b><span class="hint">Exam day · tap for a timed practice</span></span><span class="chev">›</span></a>`).join('');
  if (info.ids.length) h += info.ids.map(id => topicRow(id, { tag: !tp(id).done && sel < t ? '<span class="chip warn">Carried over</span>' : '' })).join('');
  if (info.reviews.length) h += `<h3>Reviews due</h3>` + info.reviews.map(id => topicRow(id, { review: true, tag: `<span class="chip ${scoreClass(tp(id).lastScore)}">Last ${tp(id).lastScore}%</span>` })).join('');
  if (info.final) h += `<a class="card feature row" href="#/quiz/__final"><span class="grow"><b>★ Final mixed review</b><br><span class="hint">Everything, weighted toward weak spots</span></span><span class="chev">›</span></a>`;
  if (!info.ids.length && !info.reviews.length && !info.final && !info.exams.length) h += `<div class="card empty small-empty"><p class="hint">Nothing planned.</p></div>`;
  app.innerHTML = h;
}

/* ---------- topics (by semester, course and block) ---------- */
// Blocks she opened or closed on the Topics page (this visit only).
const blockOpen = new Map();

function viewTopics(which) {
  const all = which === 'all';
  const courses = content.courses.filter(c => all || state.settings.courses.includes(c.id));
  let h = `<div class="page-head"><h1>Topics</h1>
    <div class="seg"><a href="#/topics" class="${all ? '' : 'on'}">Studying now</a><a href="#/topics/all" class="${all ? 'on' : ''}">All courses</a></div></div>`;
  let term = null;
  for (const c of courses) {
    const ts = content.topics.filter(t => t.course === c.id);
    if (!ts.length) continue;
    if (c.term && c.term !== term && (all || new Set(courses.map(x => x.term)).size > 1)) { term = c.term; h += `<h2 class="term">${esc(c.term)}</h2>`; }
    const done = ts.filter(t => tp(t.id).done).length;
    h += `<div class="course-head"><b class="grow">${esc(c.title)}</b><span class="hint">${done}/${ts.length} done</span></div>
      <div class="mini-progress"><div style="width:${Math.round(done / ts.length * 100)}%"></div></div>`;
    // Next up: the earliest planned topic not done yet. Its block starts open.
    const next = ts.filter(t => !tp(t.id).done).sort((a, b) => (plannedDate(a.id) || '9999') < (plannedDate(b.id) || '9999') ? -1 : 1)[0];
    const blocks = [...new Set(ts.map(t => t.block || ''))];
    for (const b of blocks) {
      const ids = ts.filter(t => (t.block || '') === b).map(t => t.id);
      const rows = ids.map(id => {
        const d = plannedDate(id);
        const p = tp(id);
        const when = p.done ? (p.nextReview && isStudying(topicById(id)) ? `Review ${p.nextReview <= today() ? 'due' : shortDay(p.nextReview)}` : '') : d ? `Planned ${shortDay(d)}` : '';
        const tag = (next && id === next.id ? '<span class="chip">Next up</span>' : '') + (when ? `<span>${when}</span> · ` : '');
        return topicRow(id, { tag });
      }).join('');
      if (blocks.length < 2) { h += rows; continue; }
      const key = c.id + '|' + b;
      const open = blockOpen.has(key) ? blockOpen.get(key) : ts.length <= 8 || (next && (next.block || '') === b);
      const bdone = ids.filter(id => tp(id).done).length;
      h += `<details class="block" data-key="${esc(key)}" style="--c:${blockColor(b)}" ${open ? 'open' : ''}>
        <summary class="block-head"><span class="swatch"></span><b class="grow">${esc(b || 'Other')}</b><span class="hint">${bdone}/${ids.length} done</span></summary>${rows}</details>`;
    }
  }
  if (!courses.length) h += `<div class="card empty"><p class="hint">No courses picked. Choose what you're studying in Settings.</p><a class="btn secondary" href="#/settings">Settings</a></div>`;
  if (content.missing.length) h += `<p class="hint">Couldn't load ${content.missing.map(esc).join(', ')}. Open the app once with internet.</p>`;
  if (!all && courses.length) h += `<div class="two topics-actions"><a class="btn secondary" href="#/quiz/__mixed">Quick mixed quiz</a><a class="btn secondary" href="#/practice">Practice exam</a></div>`;
  app.innerHTML = h;
  app.querySelectorAll('details.block').forEach(d => d.addEventListener('toggle', () => blockOpen.set(d.dataset.key, d.open)));
}

/* ---------- one topic ---------- */
function viewTopic(id) {
  const t = topicById(id);
  if (!t) return notFound();
  const p = tp(id);
  const color = blockColor(t.block);
  const cards = allCards(id);
  // A flashcard run or quiz she left part way is kept, so say where she'll pick up.
  const s = session && session.id === id ? session : null;
  const cardsLeft = s?.kind === 'cards' && s.cleared > 0 && s.queue.length ? `${s.cleared} of ${s.total} cleared, pick up where you left off` : '';
  const quizLeft = s?.kind === 'quiz' && !s.recorded && s.i > 0 ? `Pick up at question ${s.i + 1} of ${s.qs.length}` : '';
  app.innerHTML = `${backLink(backToMain())}
    <div class="topic-head" style="--c:${color}">
      <p class="eyebrow">${t.block ? esc(t.block) : ''}${t.source ? ` · ${esc(t.source)}` : ''}</p>
      <h1>${esc(t.title)}</h1>
      ${p.done ? `<p><span class="chip good">Done</span> <span class="hint">Best ${p.bestScore ?? '–'}% · last ${p.lastScore ?? '–'}%${p.nextReview ? ` · review ${p.nextReview <= today() ? 'due now' : shortDay(p.nextReview)}` : ''}</span></p>` : ''}
    </div>
    ${t.points?.length ? `<div class="card"><h3 class="card-title">Key points</h3><ul class="points">${t.points.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
    ${p.done && (p.lastScore ?? 100) < 80 ? `<a class="card deep-cta warn" href="#/deep/${encodeURIComponent(id)}"><span class="grow"><b>You scored ${p.lastScore}% last time</b><span class="hint">Go over it in depth: what you missed, full notes, worked questions</span></span><span class="chev">›</span></a>` : ''}
    <div class="steps">
      ${!p.done ? `<a class="step" href="#/deep/${encodeURIComponent(id)}"><span class="step-n alt">?</span><span class="grow"><b>Don't know this yet?</b><span class="hint">Start with the in-depth review</span></span><span class="chev">›</span></a>` : ''}
      ${cards.length ? `<a class="step" href="#/cards/${encodeURIComponent(id)}"><span class="step-n">1</span><span class="grow"><b>Flashcards</b><span class="hint">${cardsLeft || `${cards.length} cards${cards.some(c => c.mine) ? ` (${cards.filter(c => c.mine).length} yours)` : ''}`}</span></span><span class="chev">›</span></a>` : ''}
      ${t.questions?.length ? `<a class="step" href="#/quiz/${encodeURIComponent(id)}"><span class="step-n">${cards.length ? 2 : 1}</span><span class="grow"><b>Quiz</b><span class="hint">${quizLeft || `${t.questions.length} questions · ${p.done ? 'your score sets when it comes back for review' : 'finishing it checks this topic off'}`}</span></span><span class="chev">›</span></a>` : ''}
      ${p.done ? `<a class="step" href="#/deep/${encodeURIComponent(id)}"><span class="step-n alt">≡</span><span class="grow"><b>In depth</b><span class="hint">Notes, every card and worked questions</span></span><span class="chev">›</span></a>` : ''}
    </div>
    ${!t.questions?.length && !p.done ? `<button class="btn block ghost" id="markdone">Mark done</button>` : ''}
    ${myCardsSection(id)}`;
  wireBack();
  wireMyCards(id, () => viewTopic(id));
  document.getElementById('markdone')?.addEventListener('click', () => {
    Object.assign(p, { done: true, completedOn: p.completedOn || today() }); scheduleReview(id, 80); save();
    toast('Marked done'); location.hash = lastMain;
  });
}

/* ---------- in depth ---------- */
// Plain text to HTML: blank lines split paragraphs, lines starting "- " are bullets.
// Smaller, left-aligned text for long flashcard sides so they fit on a phone.
function cardSize(text) {
  const n = String(text || '').length;
  return n > 220 ? ' xlong' : n > 110 ? ' long' : '';
}

function richText(text) {
  return String(text || '').split(/\n\s*\n/).map(par => {
    const lines = par.split('\n');
    if (lines.every(l => /^\s*[-•]\s/.test(l))) return `<ul class="points">${lines.map(l => `<li>${esc(l.replace(/^\s*[-•]\s/, ''))}</li>`).join('')}</ul>`;
    return `<p>${lines.map(esc).join('<br>')}</p>`;
  }).join('');
}

function viewDeep(id) {
  const t = topicById(id);
  if (!t) return notFound();
  const p = tp(id);
  const qs = t.questions || [];
  const missed = (p.missed || []).map(q => qs.find(x => x.q === q)).filter(Boolean);
  const answer = q => q.options[q.answer];
  const sections = [];
  if (missed.length) sections.push(['missed', `What you missed (${missed.length})`, missed.map(q => `<div class="card worked miss">
      <p class="wq">${esc(q.q)}</p>${pic(q.img)}<p class="wa">✓ ${esc(answer(q))}</p>${q.explanation ? `<p class="hint">${esc(q.explanation)}</p>` : ''}</div>`).join('')]);
  if (t.notes?.length) sections.push(['notes', 'Notes', t.notes.map(n => `<div class="card notes">${n.heading ? `<h3 class="card-title">${esc(n.heading)}</h3>` : ''}${richText(n.text)}${pic(n.img)}</div>`).join('')]);
  if (t.points?.length) sections.push(['points', 'Key points', `<div class="card"><ul class="points">${t.points.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>`]);
  const cards = allCards(id);
  if (cards.length) sections.push(['cards', `All cards (${cards.length})`, `<div class="card qa-list">${cards.map(c => `<div class="qa"><p class="q">${c.mine ? '<span class="chip">Yours</span> ' : ''}${esc(c.front)}</p>${pic(c.frontImg)}<p class="a">${esc(c.back)}</p>${pic(c.backImg)}</div>`).join('')}</div>`]);
  const practice = qs.filter(q => !missed.includes(q));
  if (practice.length) sections.push(['practice', `Worked questions (${practice.length})`, `<p class="hint">Answer in your head, then tap to check.</p>` + practice.map(q => `<details class="card worked">
      <summary>${esc(q.q)}</summary>${pic(q.img)}
      <ol class="wopts">${q.options.map((o, i) => `<li class="${i === q.answer ? 'right' : ''}">${esc(o)}</li>`).join('')}</ol>
      ${q.explanation ? `<p class="hint">${esc(q.explanation)}</p>` : ''}</details>`).join('')]);

  app.innerHTML = `${backLink(backTarget('#/topic/' + encodeURIComponent(id), t.title))}
    <div class="topic-head" style="--c:${blockColor(t.block)}">
      <p class="eyebrow">In depth${t.block ? ` · ${esc(t.block)}` : ''}</p><h1>${esc(t.title)}</h1>
      <p class="hint">Take your time. Read it through, then test yourself.</p>
    </div>
    ${sections.length > 1 ? `<div class="jump">${sections.map(([k, title]) => `<button data-jump="${k}">${esc(title.replace(/ \(\d+\)$/, ''))}</button>`).join('')}</div>` : ''}
    ${sections.map(([k, title, body]) => `<h2 id="s-${k}">${esc(title)}</h2>${body}`).join('') || '<div class="card empty"><p class="hint">Nothing more on this topic yet.</p></div>'}
    <h2>Now test yourself</h2>
    <div class="two">
      ${cards.length ? `<a class="btn secondary" href="#/cards/${encodeURIComponent(id)}">Flashcards</a>` : ''}
      ${qs.length ? `<a class="btn" href="#/quiz/${encodeURIComponent(id)}">Take the quiz</a>` : ''}
    </div>`;
  wireBack();
  app.querySelectorAll('[data-jump]').forEach(b => b.onclick = () => document.getElementById('s-' + b.dataset.jump).scrollIntoView({ behavior: 'smooth' }));
}

/* ---------- flashcards ---------- */
function viewCards(id) {
  const t = topicById(id);
  if (!t) return notFound();
  if (!session || session.kind !== 'cards' || session.id !== id) {
    const cards = allCards(id);
    session = { kind: 'cards', id, queue: shuffle(cards), total: cards.length, cleared: 0, again: 0 };
  }
  const s = session;
  const back = backLink(backTarget('#/topic/' + encodeURIComponent(id), t.title));
  if (!s.total) {
    app.innerHTML = `${back}<div class="card empty"><p>No flashcards for this topic yet. You can write your own on the topic page.</p></div>`;
    wireBack(); return;
  }
  if (!s.queue.length) {
    const hasQuiz = t.questions?.length;
    app.innerHTML = `${back}<div class="card empty"><div class="empty-icon">✓</div><h1>Cards done</h1>
      <p class="hint">${s.again ? `You missed ${s.again} along the way and went back over them.` : 'Clean run.'}</p></div>
      ${hasQuiz ? `<a class="btn block" href="#/quiz/${encodeURIComponent(id)}">Take the quiz</a>` : `<a class="btn block" href="#/topic/${encodeURIComponent(id)}">Back to the topic</a>`}
      ${s.again ? `<a class="btn block secondary" href="#/deep/${encodeURIComponent(id)}">Go over it in depth${hasQuiz ? ' first' : ''}</a>` : ''}
      <button class="btn block ghost" id="again">Run cards again</button>`;
    wireBack();
    document.getElementById('again').onclick = () => { session = null; viewCards(id); };
    return;
  }
  const c = s.queue[0];
  app.innerHTML = `${back}
    <div class="run-head"><span class="hint">${s.cleared} of ${s.total} cleared</span><span class="hint">${s.queue.length} left</span></div>
    <div class="mini-progress"><div style="width:${Math.round(s.cleared / s.total * 100)}%"></div></div>
    <div class="flip-wrap" id="flip" role="button" tabindex="0" aria-label="Flip card">
      <div class="flip">
        <div class="face front${cardSize(c.front)}"><span class="side">${c.mine ? 'Your card' : 'Question'}</span><div>${esc(c.front)}</div>${pic(c.frontImg)}<span class="tap">Tap to flip</span></div>
        <div class="face back${cardSize(c.back)}"><span class="side">Answer</span><div>${esc(c.back)}</div>${pic(c.backImg)}</div>
      </div>
    </div>
    <div id="pre"><button class="btn block secondary" id="show">Show answer</button></div>
    <div class="two" id="post" hidden><button class="btn bad" id="no">Again</button><button class="btn good" id="yes">Got it</button></div>`;
  wireBack();
  const card = document.getElementById('flip');
  const flip = () => {
    const on = card.classList.toggle('flipped');
    document.getElementById('pre').hidden = on;
    document.getElementById('post').hidden = !on;
  };
  card.onclick = flip;
  card.onkeydown = e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); } };
  document.getElementById('show').onclick = flip;
  document.getElementById('yes').onclick = () => { s.queue.shift(); s.cleared++; dayLog().cards++; save(); viewCards(id); };
  document.getElementById('no').onclick = () => {
    const card = s.queue.shift(); s.again++; dayLog().cards++; save();
    s.queue.splice(Math.min(3, s.queue.length), 0, card);   // comes back a few cards later
    viewCards(id);
  };
}

/* ---------- quizzes ---------- */
function buildQuestions(id) {
  if (id === '__weak') return weakQuestions().slice(0, 20);
  if (id === '__final' || id === '__mixed') {
    const n = id === '__final' ? 25 : 10;
    // Weight toward weak topics: each question appears once, plus extra copies for low scorers.
    const pool = [];
    for (const t of studying()) for (const q of t.questions || []) {
      const sc = tp(t.id).lastScore;
      const w = sc == null ? 2 : sc < 60 ? 3 : sc < 80 ? 2 : 1;
      for (let i = 0; i < w; i++) pool.push({ ...q, topic: t.id });
    }
    const seen = new Set(); const out = [];
    for (const q of shuffle(pool)) { if (!seen.has(q.q)) { seen.add(q.q); out.push(q); } if (out.length >= n) break; }
    return out;
  }
  return shuffle((topicById(id).questions || []).map(q => ({ ...q, topic: id })));
}

function viewQuiz(id) {
  const special = id.startsWith('__');
  if (!special && !topicById(id)) return notFound();
  if (!session || session.kind !== 'quiz' || session.id !== id) {
    const qs = buildQuestions(id).map(q => {
      const order = shuffle(q.options.map((_, i) => i));
      return { ...q, options: order.map(i => q.options[i]), answer: order.indexOf(q.answer) };
    });
    session = { kind: 'quiz', id, qs, i: 0, picked: null, right: 0, byTopic: {}, missed: {} };
  }
  const s = session;
  const title = { __final: 'Final review', __mixed: 'Mixed quiz', __weak: 'Weak spots' }[id] || topicById(id).title;
  const back = backLink(special ? backToMain() : backTarget('#/topic/' + encodeURIComponent(id), title));
  if (!s.qs.length) { app.innerHTML = `${back}<div class="card empty"><p>${id === '__weak' ? 'No weak spots. Everything you missed, you have since gotten right twice.' : 'No questions yet.'}</p></div>`; wireBack(); return; }
  if (s.i >= s.qs.length) return quizResult(id, title);

  const q = s.qs[s.i];
  const answered = s.picked !== null;
  app.innerHTML = `${back}
    <div class="run-head"><span class="hint">Question ${s.i + 1} of ${s.qs.length}</span>${special ? `<span class="hint">${esc(topicById(q.topic).title)}</span>` : ''}</div>
    <div class="mini-progress"><div style="width:${Math.round(s.i / s.qs.length * 100)}%"></div></div>
    <div class="card question">${esc(q.q)}${pic(q.img)}</div>
    ${q.options.map((o, i) => {
      let cls = 'opt';
      if (answered && i === q.answer) cls += ' correct';
      else if (answered && i === s.picked) cls += ' wrong';
      return `<button class="${cls}" data-i="${i}" ${answered ? 'disabled' : ''}><span class="letter">${'ABCDEFGH'[i]}</span><span>${esc(o)}</span></button>`;
    }).join('')}
    ${answered ? `<div class="card explain ${s.picked === q.answer ? 'ok' : 'no'}"><b>${s.picked === q.answer ? 'Correct.' : 'Not quite.'}</b> ${esc(q.explanation || '')}</div>
      <button class="btn block" id="next">${s.i + 1 < s.qs.length ? 'Next question' : 'See score'}</button>` : ''}`;
  wireBack();
  app.querySelectorAll('.opt').forEach(b => b.onclick = () => {
    s.picked = Number(b.dataset.i);
    const ok = s.picked === q.answer;
    if (ok) s.right++;
    const bt = (s.byTopic[q.topic] ||= { r: 0, n: 0 }); bt.n++; if (ok) bt.r++;
    if (!ok) (s.missed[q.topic] ||= []).push(q.q);
    recordAnswer(q.topic, q, ok); save();
    viewQuiz(id);
    document.getElementById('next')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  document.getElementById('next')?.addEventListener('click', () => { s.i++; s.picked = null; viewQuiz(id); window.scrollTo(0, 0); });
}

function quizResult(id, title) {
  const s = session;
  const pct = Math.round(s.right / s.qs.length * 100);
  if (!s.recorded) {
    s.recorded = true;
    logQuiz('quiz', id, pct, s.qs.length);
    if (id.startsWith('__')) {
      // Mixed quizzes nudge each topic's review timing based on how that topic went.
      for (const [tid, { r, n }] of Object.entries(s.byTopic)) {
        const p = tp(tid); const tpct = Math.round(r / n * 100);
        if (p.done && tpct < 60) p.nextReview = today();
        if (s.missed[tid]) p.missed = [...new Set([...s.missed[tid], ...(p.missed || [])])].slice(0, 20);
      }
    } else {
      const p = tp(id);
      p.attempts++; p.lastScore = pct; p.bestScore = Math.max(p.bestScore ?? 0, pct);
      if (!p.done) { p.done = true; p.completedOn = today(); }
      scheduleReview(id, pct);
      p.missed = s.missed[id] || [];
    }
    save();
  }
  const next = id.startsWith('__') ? null : tp(id).nextReview;
  const msg = pct >= 80 ? 'Strong work.' : pct >= 60 ? 'Getting there.' : 'This one needs another pass.';
  app.innerHTML = `<div class="card result ${scoreClass(pct)}"><p class="eyebrow">${esc(title)}</p>
      <div class="score">${pct}%</div><p><b>${msg}</b></p><p class="hint">${s.right} of ${s.qs.length} correct</p>
      ${next ? `<p class="hint">Comes back for review ${next === addDays(today(), 1) ? 'tomorrow' : 'on ' + pretty(next)}.</p>` : ''}</div>
    ${!id.startsWith('__') && pct < 80 ? `<a class="btn block ${pct < 60 ? '' : 'secondary'}" href="#/deep/${encodeURIComponent(id)}">Review it in depth</a>` : ''}
    ${id.startsWith('__') && Object.keys(s.missed).length ? `<h2>Missed topics</h2>${Object.keys(s.missed).map(tid => topicRow(tid, { tag: `<span class="chip bad">${s.missed[tid].length} missed</span>` })).join('')}` : ''}
    ${doneBtn(!id.startsWith('__') && pct < 60 ? 'ghost' : '')}
    <button class="btn block ghost" id="retry">Retake quiz</button>`;
  document.getElementById('retry').onclick = () => { session = null; viewQuiz(id); };
}

/* ---------- settings ---------- */
function viewSettings(section) {
  const st = state.settings;
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const terms = [...new Set(content.courses.map(c => c.term || ''))];
  const courseBox = c => {
    const ids = content.topics.filter(t => t.course === c.id);
    const done = ids.filter(t => tp(t.id).done).length;
    return `<label class="course-pick"><input type="checkbox" value="${esc(c.id)}" ${st.courses.includes(c.id) ? 'checked' : ''}>
      <span class="grow"><b>${esc(c.title)}</b><span class="hint">${c.missing ? "Couldn't load (offline?)" : `${ids.length} topics${done ? ` · ${done} done` : ''}`}</span></span></label>`;
  };
  const last = lastBackup();
  app.innerHTML = `<div class="page-head"><h1>Settings</h1></div>
    <h2>Studying now</h2>
    <div class="card plan-form">
      <p class="hint">Pick the classes for this break. Today, the calendar and quizzes use only these. Progress on the others is kept.</p>
      ${terms.map(term => `<div class="term-group">${term ? `<div class="term-row"><b class="grow">${esc(term)}</b>${terms.length > 1 ? `<button class="linkish" data-term="${esc(term)}">Only this semester</button>` : ''}</div>` : ''}
        ${content.courses.filter(c => (c.term || '') === term).map(courseBox).join('')}</div>`).join('')}
    </div>
    <h2>Break</h2>
    <div class="card plan-form">
      <label class="field">Your name<input id="sName" class="text-in" value="${esc(st.name || '')}" placeholder="For the greeting"></label>
      <div class="two">
        <label class="field">Starts<input type="date" id="start" value="${st.start}"></label>
        <label class="field">Ends<input type="date" id="end" value="${st.end}"></label>
      </div>
      <div class="field">Days off
        <div class="days">${names.map((n, i) => `<label><input type="checkbox" value="${i}" ${st.offDays.includes(i) ? 'checked' : ''}><span>${n}</span></label>`).join('')}</div>
      </div>
      <label class="switch"><input type="checkbox" id="final" ${st.finalReview ? 'checked' : ''}><span>Save the last study day for a mixed final review</span></label>
      <p class="unsaved" id="unsaved" hidden>You have changes that aren't saved yet.</p>
      <button class="btn block" id="saveSettings">Save and rebuild plan</button>
      <p class="hint">Saves your classes, dates and days off. Finished topics stay where they are, and the rest get spread over the days left.</p>
    </div>
    ${examsCard()}
    ${installCard()}
    <h2 id="backup">Your progress</h2>
    <div class="card">
      <p class="hint">Your progress is saved on this device. It stays when you close the page or restart your phone, but clearing your browser's website data erases it.</p>
      <p class="hint">To move it to another phone, tap Export, send the file to yourself, then tap Import on the new phone.</p>
      <p class="backup-when ${!last || -daysUntil(last) >= 7 ? 'old' : ''}">${last ? `Last backup: ${ago(last)}.` : 'No backup saved yet.'}${!last || -daysUntil(last) >= 7 ? ' It\'s a good idea to export one now and then.' : ''}</p>
      <button class="btn block secondary" id="export">Export progress (save a backup file)</button>
      <label class="btn block ghost">Import progress from a file<input type="file" id="import" accept="application/json,.json" hidden></label>
      <button class="btn block ghost danger" id="reset">Reset all progress</button>
    </div>
    ${shareCard()}
    <p class="hint center">${esc(content.title)} · ${content.courses.length} course${content.courses.length === 1 ? '' : 's'} · ${content.topics.length} topics</p>`;

  // Classes, dates and days off only count once saved, so say so as soon as she changes one.
  const markDirty = () => { document.getElementById('unsaved').hidden = false; };
  app.querySelectorAll('.plan-form input').forEach(x => x.addEventListener(x.type === 'text' ? 'input' : 'change', markDirty));
  app.querySelectorAll('[data-term]').forEach(b => b.onclick = () => {
    app.querySelectorAll('.course-pick input').forEach(x => { x.checked = (courseById(x.value).term || '') === b.dataset.term; });
    markDirty();
  });

  document.getElementById('saveSettings').onclick = () => {
    const start = document.getElementById('start').value, end = document.getElementById('end').value;
    if (!start || !end || end < start) return alert('End date needs to be on or after the start date.');
    const offDays = [...app.querySelectorAll('.days input:checked')].map(x => Number(x.value));
    if (offDays.length === 7) return alert('Leave at least one study day.');
    const courses = [...app.querySelectorAll('.course-pick input:checked')].map(x => x.value);
    if (!courses.length) return alert('Pick at least one class to study.');
    Object.assign(st, { start, end, offDays, courses, name: document.getElementById('sName').value.trim(), finalReview: document.getElementById('final').checked });
    rebuildPlan(); save(); precacheImages();
    toast('Saved. Your plan is updated.');
    location.hash = '#/calendar';
  };
  wireExams(); wireShare(); wireInstall();
  document.getElementById('export').onclick = exportProgress;
  document.getElementById('import').onchange = importProgress;
  document.getElementById('reset').onclick = () => {
    if (!confirm('Erase all progress on this device? This cannot be undone. If you might want it back, tap Cancel and export a backup first.')) return;
    localStorage.removeItem(STATE_KEY); session = null; loadState(); location.hash = '#/today';
  };
  if (section) document.getElementById(section)?.scrollIntoView({ block: 'start' });
}

/* ---------- backup ---------- */
const BACKUP_KEY = 'study-with-gabi:lastBackup';        // date of the last export (kept apart from progress)
const NUDGE_KEY = 'study-with-gabi:backupNudgeHidden';   // date she last hid the reminder on Today
const getKey = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const setKey = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* not important */ } };
const lastBackup = () => getKey(BACKUP_KEY);
const ago = d => { const n = -daysUntil(d); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`; };

// On phones that can share files (iPhone), this opens the share sheet so she can pick
// Save to Files, AirDrop or email. Elsewhere it downloads the file.
async function exportProgress() {
  const name = `study-with-gabi-progress-${today()}.json`;
  const text = JSON.stringify(state, null, 2);
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  let shared = false;
  try {
    const file = new File([text], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Study with Gabi backup' }); shared = true; }
  } catch (err) { if (err.name === 'AbortError') return; }
  if (!shared) download();
  setKey(BACKUP_KEY, today());
  toast(shared ? 'Backup ready. Keep the file somewhere safe.' : 'Backup file saved.');
  if (viewOf(location.hash) === 'settings') viewSettings();
}

// From a file input: replaces the progress on this device with a backup, after asking.
async function importProgress(e) {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!data || !data.settings || !data.topics) throw new Error("this isn't a progress file from this app");
    if (data.contentId !== content.id && !confirm('This backup is from a different set of classes. Import anyway?')) return;
    const n = o => Object.values(o.topics || {}).filter(x => x.done).length;
    if (!confirm(`Replace the progress on this device with this backup?\n\nThe backup has ${n(data)} topic${n(data) === 1 ? '' : 's'} done. This device has ${n(state)}. Anything not in the backup will be lost.`)) return;
    state = { ...data, contentId: content.id, onboarded: true }; session = null;
    save(); loadState();   // fills in anything an older backup lacks, and fits it to today's classes
    rebuildPlan(); save(); precacheImages();
    toast('Progress imported.');
    location.hash = '#/today';
  } catch (err) { alert('Could not import: ' + err.message); }
}

// A gentle reminder on Today once she has real progress and no backup in the last week.
function backupNudge() {
  if (Object.values(state.topics).filter(p => p.done).length < 3) return '';
  const last = lastBackup(), hidden = getKey(NUDGE_KEY);
  if ((last && -daysUntil(last) < 7) || (hidden && -daysUntil(hidden) < 7)) return '';
  return `<div class="note backup-note"><a class="grow" href="#/settings/backup">${last ? `Your last backup was ${ago(last)}.` : "You haven't saved a backup yet."} Export one in Settings so your progress is safe.</a>
    <button class="icon-btn" id="hideNudge" aria-label="Hide this for a week">×</button></div>`;
}
function wireBackupNudge() {
  document.getElementById('hideNudge')?.addEventListener('click', e => { setKey(NUDGE_KEY, today()); e.currentTarget.parentElement.remove(); });
}

function notFound() { app.innerHTML = `<div class="card empty"><p>That page doesn't exist.</p><a class="btn" href="#/today">Go to today</a></div>`; }

/* ---------- router ---------- */
const TAB_OF = { today: 'today', calendar: 'calendar', plan: 'calendar', topics: 'topics', stats: 'stats', practice: 'stats', exam: 'stats', settings: 'settings' };
function route() {
  const [path] = location.hash.slice(2).split('?');
  let [view, raw] = path.split('/');
  if (state.onboarded === false && view !== 'welcome') { history.replaceState(null, '', '#/welcome'); view = 'welcome'; }
  prevHash = curHash; curHash = location.hash || '#/today';
  if (MAIN_PAGES[view || 'today']) lastMain = curHash;
  const id = raw ? decodeURIComponent(raw) : null;
  // A finished run starts fresh next time; one she left part way is kept so she can pick it up.
  if (session && (session.kind === 'quiz' ? session.recorded : !session.queue.length)) session = null;
  document.querySelector('.search-btn')?.classList.toggle('active', view === 'search');
  document.querySelectorAll('.tabs a').forEach(a => a.classList.toggle('active', a.dataset.tab === (TAB_OF[view || 'today'] || '')));
  document.body.dataset.view = view || 'today';
  ({
    today: viewToday, calendar: () => viewCalendar(id), plan: () => viewCalendar(), topics: () => viewTopics(id), settings: () => viewSettings(id),
    topic: () => viewTopic(id), deep: () => viewDeep(id),
    stats: viewStats, search: viewSearch, practice: () => viewPractice(id), exam: viewExam, welcome: viewWelcome, cards: () => viewCards(id), quiz: () => viewQuiz(id)
  }[view || 'today'] || viewToday)();
  if (!(view === 'settings' && id)) window.scrollTo(0, 0);
}

/* ---------- boot ---------- */
const getJSON = async url => { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return r.json(); };

// content.json lists courses (each with a term), whose topics sit inline or in their own file.
// An older content.json with just "topics" is one course. Topic ids become "<course>:<topic>".
async function loadContent() {
  const lib = await getJSON('content.json');
  const list = lib.courses || [{ id: lib.id || 'main', title: lib.title || 'Topics', topics: lib.topics }];
  const missing = [];
  const loaded = await Promise.all(list.map(async c => {
    if (c.topics || !c.file) return c.topics || [];
    try { return (await getJSON(c.file)).topics || []; } catch (e) { missing.push(c.title); return null; }
  }));
  const courses = list.map(({ topics, ...c }, i) => ({ ...c, missing: !loaded[i] }));
  const topics = list.flatMap((c, i) => (loaded[i] || []).map(t => ({ ...t, id: `${c.id}:${t.id}`, course: c.id })));
  return { id: lib.id || 'main', title: lib.title || '', defaults: lib.defaults, courses, topics, missing };
}

async function boot() {
  try {
    content = await loadContent();
  } catch (e) {
    app.innerHTML = `<p>Couldn't load study content. Open the app once with internet so it can save a copy for offline use.</p>`;
    return;
  }
  loadState();
  keepStorage();
  window.addEventListener('hashchange', route);
  route();
  precacheImages();
}

// Ask the browser not to clear saved progress when the phone is low on space.
// Chrome decides by itself (more likely once installed); Safari may grant it for Home Screen apps.
function keepStorage() {
  const s = navigator.storage;
  if (!s?.persist) return;
  (s.persisted ? s.persisted() : Promise.resolve(false)).then(yes => yes || s.persist()).catch(() => {});
}

const setOffline = () => { document.getElementById('offline').hidden = navigator.onLine; };
window.addEventListener('online', setOffline); window.addEventListener('offline', setOffline); setOffline();
if ('serviceWorker' in navigator) {
  // A new version taking over reloads the page once, so old and new files never run together.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloaded) { reloaded = true; location.reload(); }
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
}
boot();
