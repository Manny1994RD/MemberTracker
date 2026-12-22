'use strict';
/* Church Status web app (Clean design). Talks to the server's JSON API and live updates. */

/* =====================================================================
   SETTINGS & LANGUAGE
   ===================================================================== */
const THEME = 'clean';
let LANG = 'es';
try { LANG = localStorage.getItem('cs-lang') || 'es'; } catch (e) {}
const L = (en, es) => LANG === 'es' ? es : en;
const MONTH_NAMES = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  es: ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'],
};
const monthKey = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const CURRENT_MONTH = monthKey(new Date());
const shiftMonth = (k, n) => { const [y, m] = k.split('-').map(Number); return monthKey(new Date(y, m - 1 + n, 1)); };

/* =====================================================================
   GOALS & MATH
   ===================================================================== */
const GOALS = () => [
  { k: 'att',   name: L('Attendance', 'Asistencia'),          short: L('Attend', 'Asist.'),   icon: 'calendar' },
  { k: 'tithe', name: L('Tithe', 'Diezmo'),                   short: L('Tithe', 'Diezmo'),    icon: 'coin',   target: 1 },
  { k: 'edu',   name: 'EduLMS',                               short: 'EduLMS',                icon: 'laptop', target: 1 },
  { k: 'ga',    name: L('GA Signature', 'Firma de AG'),       short: L('GA sign.', 'Firma AG'), icon: 'sign', target: 1 },
  { k: 'om',    name: L('Online Mission', 'Misión en línea'), short: L('Online', 'En línea'), icon: 'globe',  target: 3 },
  { k: 'pr',    name: L('Preached', 'Predicó'),               short: L('Preached', 'Predicó'), icon: 'speech', target: 3 },
  { k: 'prep',  name: L('Preparation Day', 'Día de Preparación'), short: L('Prep. day', 'Día prep.'), icon: 'lamp', target: 1 },
];
const METRICS = () => [
  { k: 'simple', kind: 'sum', name: L('Simple Preaching', 'Predicación Simple'), short: 'Simple', desc: L('people preached to', 'personas a quienes se predicó'), icon: 'speech' },
  { k: 'mean',   kind: 'sum', name: L('Meaningful Preaching', 'Predicación Significativa'), short: L('Meaningful', 'Significativa'), desc: L('people who came to study', 'personas que vinieron a estudiar'), icon: 'speechHeart' },
  { k: 'att',    kind: 'avg', name: L('Attendance', 'Asistencia'), short: L('Attendance', 'Asistencia'), desc: L('people attending (monthly avg.)', 'personas que asisten (prom. mensual)'), icon: 'calendar' },
  { k: 'tithe',  kind: 'avg', name: L('Tithe', 'Diezmo'), short: L('Tithe', 'Diezmo'), desc: L('people tithing (monthly avg.)', 'personas que diezman (prom. mensual)'), icon: 'coin' },
  { k: 'fruit',  kind: 'sum', name: L('Fruit', 'Fruto'), short: L('Fruit', 'Fruto'), desc: L('souls baptized', 'almas bautizadas'), icon: 'fruit' },
];
const metric = k => METRICS().find(m => m.k === k);
const monthLabel = k => { const [y, m] = k.split('-'); return `${MONTH_NAMES[LANG][+m - 1]} ${y}`; };
const monthsToDate = () => { const [y, m] = CURRENT_MONTH.split('-').map(Number); return Array.from({ length: m }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`); };
let PERIOD = 'month';
function periodMonths() {
  const all = monthsToDate();
  if (PERIOD === 'month') return [CURRENT_MONTH];
  if (PERIOD === 'quarter') { const m = +CURRENT_MONTH.slice(5), qs = Math.floor((m - 1) / 3) * 3 + 1; return all.filter(k => +k.slice(5) >= qs); }
  return all;
}
const periodLabel = () => {
  const m = +CURRENT_MONTH.slice(5), y = CURRENT_MONTH.slice(0, 4);
  if (PERIOD === 'month') return monthLabel(CURRENT_MONTH);
  if (PERIOD === 'quarter') return `${L('Q', 'T')}${Math.floor((m - 1) / 3) + 1} ${y} · ${L('to date', 'a la fecha')}`;
  return `${y} · ${L('year to date', 'año a la fecha')}`;
};

/* =====================================================================
   STATE & SERVER
   ===================================================================== */
const S = { branches: {}, groups: {}, teams: {}, members: {} };
// The app code opens reports and settings (isMain). Leaders type one shared code, once per phone.
let ACCESS = { main: false }, SCREEN = 'loading', LIVE = false;
const isMain = () => ACCESS.main;
async function api(method, url, body) {
  const res = await fetch(url, {
    method, credentials: 'same-origin',
    headers: { 'X-Lang': LANG, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).catch(() => { throw new Error(L('Check the internet connection.', 'Revisa la conexión a internet.')); });
  let data = {};
  try { data = await res.json(); } catch (e) {}
  if (res.status === 401 && url !== '/api/login') askCode();
  if (res.status === 403 && isMain()) refresh(); // the app-code session may have ended
  if (!res.ok) throw Object.assign(new Error(data.error || L('Couldn’t reach the server.', 'No se pudo conectar con el servidor.')), { status: res.status });
  return data;
}

const sorted = (col, key) => Object.entries(S[col]).map(([id, d]) => ({ id, ...d })).sort((a, b) => (a[key] ?? 0) > (b[key] ?? 0) ? 1 : (a[key] ?? 0) < (b[key] ?? 0) ? -1 : String(a.name).localeCompare(String(b.name)));
const BRANCHES = () => sorted('branches', 'order');
const GROUPS = () => sorted('groups', 'order');
const branchOrder = id => S.branches[id]?.order ?? 999, groupOrder = id => S.groups[id]?.order ?? 999;
const TEAMS = () => Object.entries(S.teams).map(([id, d]) => ({ id, ...d }))
  .sort((a, b) => branchOrder(a.branchId) - branchOrder(b.branchId) || groupOrder(a.groupId) - groupOrder(b.groupId) || (a.num || 0) - (b.num || 0));
const teamsOfBranch = bid => TEAMS().filter(t => t.branchId === bid);
const groupsOfBranch = bid => GROUPS().filter(g => g.branchId === bid);
const branchHasTeams = b => TEAMS().some(t => t.branchId === b.id);
const groupName = t => S.groups[t.groupId]?.name || '';
const teamMembers = tid => Object.entries(S.members).map(([id, d]) => ({ id, ...d })).filter(m => m.teamId === tid).sort((a, b) => a.name.localeCompare(b.name));

function deepMerge(a, b) {
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b)) {
    if (v === null) delete out[k];
    else out[k] = v && typeof v === 'object' && !Array.isArray(v) ? deepMerge(out[k], v) : v;
  }
  return out;
}

// Change one record. The screen updates right away; the server confirms or the change is undone.
// Changes to the same record are sent one after another, so quick taps always end up in order.
const QUEUE = {}, CONFIRMED = {};
let PENDING = 0, STALE = false, SAVE_STATE = '', SAVE_NOTE = '';
async function save(col, id, data, op = 'update', note = '') {
  const key = `${col}/${id}`, prev = QUEUE[key] || Promise.resolve();
  if (!QUEUE[key]) CONFIRMED[key] = S[col][id];
  if (op === 'delete') delete S[col][id];
  else S[col][id] = op === 'set' ? data : deepMerge(S[col][id], data);
  PENDING++; SAVE_STATE = 'saving';
  render();
  const send = prev.then(() => api('POST', `/api/docs/${col}/${encodeURIComponent(id)}`, { op, data: op === 'delete' ? undefined : data }));
  const mine = QUEUE[key] = send.catch(() => {});
  let error = null;
  try {
    const out = await send;
    CONFIRMED[key] = op === 'delete' ? undefined : out.data;
  } catch (e) { error = e; STALE = true; }
  if (QUEUE[key] === mine) {
    // Last change to this record: show exactly what the server has.
    if (CONFIRMED[key] === undefined) delete S[col][id]; else S[col][id] = CONFIRMED[key];
    delete QUEUE[key]; delete CONFIRMED[key];
  }
  PENDING--;
  if (error) { SAVE_STATE = 'error'; SAVE_NOTE = error.message; if (isMain()) toast(error.message); }
  else if (!PENDING && SAVE_STATE === 'saving') { SAVE_STATE = 'saved'; SAVE_NOTE = note; }
  if (!PENDING && STALE) await refresh();
  render();
  return !error;
}

// Load everything again. Waits until nothing is being saved, so it can't undo a tap.
async function refresh() {
  STALE = true;
  if (PENDING) return;
  try {
    const d = await api('GET', '/api/data');
    if (PENDING) return;
    ACCESS = d.access;
    for (const col of Object.keys(S)) S[col] = d[col];
    STALE = false; render();
  } catch (e) { /* tried again when the connection comes back */ }
}

// Nobody is signed in on this device (or the leaders' code changed): show the keypad.
function askCode() {
  stopLive(); ACCESS = { main: false }; SCREEN = 'login'; SHEET = null;
  for (const col of Object.keys(S)) S[col] = {};
  render();
}
async function enter() {
  await refresh();
  if (STALE) throw new Error(L('Check the internet connection.', 'Revisa la conexión a internet.'));
  SCREEN = 'app';
  const h = location.hash, mine = remembered();
  if (isMain()) { if (!h || h === '#admin' || h === '#home') history.replaceState(null, '', '#region'); }
  else if ((!h || h === '#admin') && S.teams[mine]) history.replaceState(null, '', `#team-${mine}`);
  else if (h === '#admin') history.replaceState(null, '', '#home');
  render(); window.scrollTo(0, 0); startLive();
  if (VIEW === 'team' && !isMain() && S.teams[VIEW_TEAM]) remember(VIEW_TEAM);
}

let ES = null;
function startLive() {
  stopLive();
  ES = new EventSource('/api/events');
  // Each time the connection opens, catch up on what changed while the phone was asleep or offline.
  ES.onopen = () => { LIVE = true; refresh(); render(); };
  ES.onerror = () => {
    if (LIVE) { LIVE = false; render(); }
    if (ES && ES.readyState === EventSource.CLOSED) { stopLive(); refresh(); setTimeout(() => { if (SCREEN === 'app' && !ES) startLive(); }, 5000); }
  };
  ES.addEventListener('doc', ev => {
    const { col, id, data } = JSON.parse(ev.data);
    if (!S[col] || QUEUE[`${col}/${id}`]) return;
    if (data === null) delete S[col][id]; else S[col][id] = data;
    render();
  });
  ES.addEventListener('reload', refresh);
}
function stopLive() { if (ES) { ES.close(); ES = null; } LIVE = false; }

/* Branch & team math */
function teamFruit(t, months) { return months.reduce((a, m) => a + ((t.fruit || {})[m] || 0), 0); }
// Fruit goals are set per group; a group's fruit adds up from its teams.
function groupFruit(gid, months) { return TEAMS().filter(t => t.groupId === gid).reduce((a, t) => a + teamFruit(t, months), 0); }
function branchVal(b, k) {
  const ms = periodMonths();
  if (k === 'fruit' && branchHasTeams(b)) return teamsOfBranch(b.id).reduce((a, t) => a + teamFruit(t, ms), 0);
  const vals = ms.map(m => (b.months || {})[m]?.[k]).filter(v => typeof v === 'number');
  if (metric(k).kind === 'avg') return vals.length ? Math.round(vals.reduce((a, v) => a + v, 0) / vals.length) : 0;
  return vals.reduce((a, v) => a + v, 0);
}
function branchGoal(b, k, period = PERIOD) {
  const g = +(b.goals || {})[k] || 0;
  if (metric(k).kind === 'avg') return g;
  return period === 'month' ? Math.ceil(g / 12) : period === 'quarter' ? Math.ceil(g / 4) : g;
}
const ratio = (c, g) => g ? Math.min(1, c / g) : 0;
const branchPct = b => Math.round(METRICS().reduce((a, m) => a + ratio(branchVal(b, m.k), branchGoal(b, m.k)), 0) / 5 * 100);
const regionVal = k => BRANCHES().reduce((a, b) => a + branchVal(b, k), 0);
const regionGoal = k => BRANCHES().reduce((a, b) => a + branchGoal(b, k), 0);
const regionPct = () => { const bs = BRANCHES(); return bs.length ? Math.round(bs.reduce((a, b) => a + branchPct(b), 0) / bs.length) : 0; };
const barCls = r => r >= .8 ? '' : r >= .55 ? 'warn' : 'bad';
const bar = r => `<div class="bar ${barCls(r)}"><b style="width:${Math.round(Math.min(1, r) * 100)}%"></b></div>`;
const fmt = n => (+n || 0).toLocaleString(LANG === 'es' ? 'es-DO' : 'en-US');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const goalTarget = (t, g) => g.k === 'att' ? (t?.attTarget || 4) : g.target;
const mval = (m, k, month) => ((m.months || {})[month] || {})[k] || 0;
const mstatus = (m, t, g, month) => { const v = mval(m, g.k, month), tg = goalTarget(t, g); return v >= tg ? 'd' : v > 0 ? 'p' : 'm'; };
const mdone = (m, t, month) => GOALS().filter(g => mstatus(m, t, g, month) === 'd').length;
const teamHealth = (t, month = CURRENT_MONTH) => {
  const ms = teamMembers(t.id); return ms.length ? Math.round(ms.reduce((a, m) => a + mdone(m, t, month), 0) / (ms.length * 7) * 100) : 0;
};
const teamCount = t => teamMembers(t.id).length;
const teamName = t => t.name || `${L('Team', 'Equipo')} ${t.num}`;
const initials = n => String(n || '?').split(' ').filter(Boolean).slice(0, 2).map(s => s[0]).join('').toUpperCase();
const first = n => String(n || '').split(' ')[0];
const slug = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'item';
const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* =====================================================================
   UI STATE
   ===================================================================== */
let VIEW = 'home', VIEW_ID = null, VIEW_TEAM = null, TEAM_MONTH = CURRENT_MONTH, ADDING = false;
let SHEET = null;
let REPORT = { branch: null, month: CURRENT_MONTH, draft: {} };
let CONFIRM = null, BUSY = false, AUTH_ERR = '';
// Leaders: home (branches) → branch-<id> (groups) → group-<id> (teams) → team-<id> (checklist).
function readHash() {
  const h = location.hash.replace('#', ''), id = h.slice(h.indexOf('-') + 1);
  VIEW_ID = null;
  if (h.startsWith('team-')) { VIEW = 'team'; VIEW_TEAM = id; }
  else if (!isMain() && h.startsWith('branch-')) { VIEW = 'branch'; VIEW_ID = id; }
  else if (!isMain() && h.startsWith('group-')) { VIEW = 'group'; VIEW_ID = id; }
  else if (h === 'region' || (isMain() && ['report', 'teams', 'settings'].includes(h))) VIEW = h;
  else if (!isMain() && ['admin', 'report', 'teams', 'settings'].includes(h)) VIEW = 'admin';
  else VIEW = isMain() ? 'region' : 'home';
}
// The leader's team is remembered on this phone, so next time the checklist opens by itself.
const remembered = () => { try { return localStorage.getItem('cs-team'); } catch (e) { return null; } };
const remember = tid => { try { localStorage.setItem('cs-team', tid); } catch (e) {} };
let toastTimer;
function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3000);
}
const field = (id, label, attrs = '') => `<div class="field"><label for="${id}">${label}</label><input class="input" id="${id}" ${attrs}></div>`;
const val = id => (document.getElementById(id)?.value ?? '').trim();

/* =====================================================================
   SIGN-IN & SETUP
   ===================================================================== */
const langSeg = () => `<div class="seg"><button type="button" class="${LANG === 'es' ? 'on' : ''}" data-act="lang" data-l="es">ES</button><button type="button" class="${LANG === 'en' ? 'on' : ''}" data-act="lang" data-l="en">EN</button></div>`;
let CODE_IN = '';
const codeAttrs = len => `type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="off" maxlength="${len}"`;
// Number keypad used to enter the app code
function codePad(submitLabel) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'];
  return `<label class="sr" for="code-in">${L('Code', 'Código')}</label>
    <input id="code-in" class="pin-input" ${codeAttrs(8)} value="${esc(CODE_IN)}" placeholder="••••" aria-describedby="code-err">
    <div class="err" id="code-err" role="alert">${esc(AUTH_ERR)}</div>
    <div class="keys">${keys.map(k => k === 'del'
      ? `<button type="button" data-act="pinDel" aria-label="${L('Delete', 'Borrar')}">⌫</button>`
      : k === 'ok'
        ? `<button type="submit" class="ok" ${BUSY || CODE_IN.length < 4 ? 'disabled' : ''}>${submitLabel}</button>`
        : `<button type="button" data-act="pinKey" data-k="${k}">${k}</button>`).join('')}</div>`;
}
function viewAdmin() {
  return `<div class="auth"><form class="card pinpad" data-form="login">
    <h1>${SCREEN === 'login' ? L('Enter the code', 'Escribe el código') : L('Administrator', 'Administrador')}</h1>
    <p style="text-align:center">${SCREEN === 'login' ? L('You only do this once on this phone.', 'Solo lo haces una vez en este teléfono.') : L('Enter the app code for reports and settings.', 'Escribe el código de la app para los reportes y ajustes.')}</p>
    ${codePad(L('Enter', 'Entrar'))}
  </form></div>`;
}

// Labels are only for information. They give no permissions.
const MEMBER_LABELS = () => [
  { id: 'pending', name: L('Pending', 'Pendiente') },
  { id: 'team-leader', name: L('Team Leader', 'Líder de Equipo') },
  { id: 'group-leader', name: L('Group Leader', 'Líder de Grupo') },
];
function memberLabels(m) {
  return MEMBER_LABELS().filter(l => (m.labels || []).includes(l.id))
    .map(l => `<span class="tag member-label ${l.id}">${l.name}</span>`).join(' ');
}
// A leader's labels come from that person's own record on a team list. The name may be shorter in the
// title ("Rosa Guzmán") than on the list ("Rosa Guzmán Pérez"), so a single match with all its words counts.
const words = n => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
function findPerson(name, people) {
  const w = words(name); if (!w.length) return null;
  const same = people.filter(m => words(m.name).join(' ') === w.join(' '));
  if (same.length) return same.find(m => m.labels?.length) || same[0];
  const close = w.length > 1 ? people.filter(m => { const x = words(m.name); return w.every(k => x.includes(k)); }) : [];
  return close.length === 1 ? close[0] : null;
}
const teamLeader = t => findPerson(t.leader, teamMembers(t.id));
const groupLeader = g => findPerson(g.leader, teamsOfGroup(g.id).flatMap(t => teamMembers(t.id)));
// A leader who isn't on any team list is marked as pending in the group's or team's own settings.
const leaderLabels = (doc, person) => person ? memberLabels(person) : doc.leaderPending ? memberLabels({ labels: ['pending'] }) : '';
const teamLeaderLabels = t => leaderLabels(t, teamLeader(t));
const groupLeaderLabels = g => leaderLabels(g, groupLeader(g));
const pendingCheck = (id, doc) => `<label class="check"><input type="checkbox" id="${id}" ${doc.leaderPending ? 'checked' : ''}>${L('Leader is pending', 'Líder pendiente')}</label>`;

/* =====================================================================
   LEADERS: pick the team, then one checklist with everybody. 
   ===================================================================== */
const leadersBar = () => `<header class="ltop"><div class="lwrap">
    <a class="brand" href="#home">${icon('bible', 28)}Church Status</a>${langSeg()}</div></header>`;
const leadersFoot = () => `<footer class="lfoot"><div class="lwrap"><a href="#region">${L('Region results', 'Resultados de la región')}</a><a href="#admin">${L('Administrator', 'Administrador')}</a></div></footer>`;
const back = (href, text) => `<a class="lback" href="${href}"><span aria-hidden="true">‹</span> ${text}</a>`;
const pick = (href, title, sub, ic = 'people', labels = '') => `<a class="lpick" href="${href}"><span class="ic">${icon(ic, 28)}</span><span class="grow"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}${labels ? `<span class="llabels">${labels}</span>` : ''}</span><i aria-hidden="true">›</i></a>`;
const count = (n, one, many) => `${n}\u00a0${n === 1 ? one : many}`;
const nTeams = n => count(n, L('team', 'equipo'), L('teams', 'equipos'));
const nPeople = n => count(n, L('person', 'persona'), L('people', 'personas'));

// A question with only one answer is skipped, going forward and going back.
const branchesWithTeams = () => BRANCHES().filter(branchHasTeams);
const groupsWithTeams = bid => groupsOfBranch(bid).filter(g => TEAMS().some(t => t.groupId === g.id));
const looseTeams = bid => teamsOfBranch(bid).filter(t => !S.groups[t.groupId]);
const teamsOfGroup = gid => TEAMS().filter(t => t.groupId === gid);
const groupHref = g => { const ts = teamsOfGroup(g.id); return ts.length === 1 ? `#team-${ts[0].id}` : `#group-${g.id}`; };
const branchHref = b => { const gs = groupsWithTeams(b.id); return gs.length === 1 && !looseTeams(b.id).length ? groupHref(gs[0]) : `#branch-${b.id}`; };
const branchBack = () => branchesWithTeams().length > 1 ? '#home' : '';
const groupBack = g => groupsWithTeams(g.branchId).length > 1 || looseTeams(g.branchId).length ? `#branch-${g.branchId}` : branchBack();
const teamBack = t => {
  const g = S.groups[t.groupId];
  if (!g) return `#branch-${t.branchId}`;
  return teamsOfGroup(t.groupId).length > 1 ? `#group-${t.groupId}` : groupBack(g);
};

const nothingHere = () => `<div class="lcard lempty">${plant(1, 70)}<p>${L('This isn’t here anymore.', 'Esto ya no está aquí.')}</p><a class="lbtn" href="#home">${L('Choose my team', 'Elegir mi equipo')}</a></div>`;
function viewHome() {
  const bs = branchesWithTeams();
  if (!bs.length) return `<div class="lcard lempty">${plant(1, 70)}<p>${L('There are no teams yet. The administrator needs to add them.', 'Todavía no hay equipos. El administrador tiene que agregarlos.')}</p></div>`;
  if (bs.length === 1) return viewBranchPick(bs[0].id);
  return `<h1>${L('Which is your branch?', '¿Cuál es tu sucursal?')}</h1>
    <p class="lhint">${L('Tap your branch.', 'Toca tu sucursal.')}</p>
    <div class="lpicks">${bs.map(b => pick(branchHref(b), b.name, nTeams(teamsOfBranch(b.id).length), 'pin')).join('')}</div>`;
}
const teamPick = t => pick(`#team-${t.id}`, teamName(t), [t.leader && `${L('Leader', 'Líder')}: ${t.leader}`, nPeople(teamCount(t))].filter(Boolean).join(' · '), 'people', teamLeaderLabels(t));
function viewBranchPick(bid) {
  const b = S.branches[bid], up = branchBack();
  if (!b) return nothingHere();
  return `${up ? back(up, L('Back', 'Atrás')) : ''}
    <h1>${L('Which is your group?', '¿Cuál es tu grupo?')}</h1>
    <p class="lhint">${esc(b.name)}</p>
    <div class="lpicks">${groupsWithTeams(bid).map(g => pick(groupHref(g), g.name, nTeams(teamsOfGroup(g.id).length), 'people', groupLeaderLabels(g))).join('')}${looseTeams(bid).map(teamPick).join('')}</div>`;
}
function viewGroupPick(gid) {
  const g = S.groups[gid];
  if (!g) return nothingHere();
  const up = groupBack(g);
  return `${up ? back(up, L('Back', 'Atrás')) : ''}
    <h1>${L('Which is your team?', '¿Cuál es tu equipo?')}</h1>
    <p class="lhint">${esc(g.name)} ${groupLeaderLabels(g)}</p>
    <div class="lpicks">${teamsOfGroup(gid).map(teamPick).join('')}</div>`;
}

// One goal of one person: a box to check, or one numbered box for each time.
function checkRow(m, t, g) {
  const v = mval(m, g.k, TEAM_MONTH), tg = goalTarget(t, g);
  const box = n => {
    const on = v >= n, label = tg === 1 ? g.name : `${g.name}, ${n} ${n === 1 ? L('time', 'vez') : L('times', 'veces')}`;
    return `<button type="button" class="lbox ${on ? 'on' : ''}" id="c-${esc(m.id)}-${g.k}-${n}" data-act="check" data-m="${esc(m.id)}" data-k="${g.k}" data-n="${n}" aria-pressed="${on}" aria-label="${esc(m.name)}: ${label}">${tg === 1 ? `<span>${g.name}</span>` : ''}<i aria-hidden="true">${on ? '✓' : tg === 1 ? '' : n}</i></button>`;
  };
  if (tg === 1) return `<div class="lrow one ${v ? 'done' : ''}">${box(1)}</div>`;
  return `<div class="lrow ${v >= tg ? 'done' : ''}"><span class="lname">${g.name}</span><div class="lboxes">${Array.from({ length: tg }, (_, i) => box(i + 1)).join('')}</div></div>`;
}
function saveBar() {
  const [cls, text] = SAVE_STATE === 'error' ? ['bad', `✕ ${L('Not saved.', 'No se guardó.')} ${esc(SAVE_NOTE)}`]
    : !LIVE ? ['wait', L('No connection. Trying again…', 'Sin conexión. Intentando de nuevo…')]
    : SAVE_STATE === 'saving' ? ['wait', L('Saving…', 'Guardando…')]
    : SAVE_STATE === 'saved' ? ['ok', `✓ ${L('Saved', 'Guardado')}${SAVE_NOTE ? ` · ${esc(SAVE_NOTE)}` : ''}`]
    : ['', L('Everything you tap is saved by itself.', 'Todo lo que tocas se guarda solo.')];
  return `<div class="lsave ${cls}" role="status">${text}</div>`;
}
function viewChecklist() {
  const t = S.teams[VIEW_TEAM] ? { id: VIEW_TEAM, ...S.teams[VIEW_TEAM] } : null;
  if (!t) return nothingHere();
  const mo = TEAM_MONTH, ms = teamMembers(t.id), full = ms.filter(m => mdone(m, t, mo) === 7).length, up = teamBack(t);
  return `${up ? back(up, L('Change team', 'Cambiar de equipo')) : ''}
    <div class="lhead"><h1>${esc(teamName(t))}</h1><p class="lhint">${esc([t.leader, groupName(t), S.branches[t.branchId]?.name].filter(Boolean).join(' · '))} ${teamLeaderLabels(t)}</p></div>
    <div class="lmonth">
      <button type="button" id="month-prev" data-act="monthPrev" aria-label="${L('Previous month', 'Mes anterior')}">‹</button>
      <b>${monthLabel(mo)}</b>
      <button type="button" id="month-next" data-act="monthNext" aria-label="${L('Next month', 'Mes siguiente')}" ${mo >= CURRENT_MONTH ? 'disabled' : ''}>›</button>
    </div>
    ${mo !== CURRENT_MONTH ? `<div class="lpast"><span>${L('You’re looking at a past month.', 'Estás viendo un mes pasado.')}</span><button type="button" class="lbtn" data-act="monthNow">${L('Go to this month', 'Ir a este mes')}</button></div>` : ''}
    ${ms.length ? `<p class="lsum">${L('Tap what each person has done. To undo, tap it again.', 'Toca lo que cada persona ya hizo. Para borrar, toca otra vez.')}<br><b>${L(`${full} of ${ms.length} people have everything done`, `${full} de ${ms.length} personas tienen todo completo`)}</b></p>` : ''}
    <div class="lpeople">${ms.map(m => { const c = mdone(m, t, mo); return `<section class="lcard" aria-label="${esc(m.name)}">
      <h2><span>${esc(m.name)}${m.tag ? ` <small>${esc(m.tag)}</small>` : ''}${memberLabels(m)}</span><em class="${c === 7 ? 'ok' : ''}">${c === 7 ? `✓ ${L('All done', 'Completo')}` : L(`${c} of 7`, `${c} de 7`)}</em></h2>
      ${GOALS().map(g => checkRow(m, t, g)).join('')}
    </section>`; }).join('')}</div>
    <section class="lcard lfruit"><div class="grow"><h2>${L('Team fruit', 'Fruto del equipo')}</h2><p>${L('Souls baptized in', 'Almas bautizadas en')} ${monthLabel(mo)}</p></div>
      <div class="lcount"><button type="button" id="fruit-dec" data-act="fruitDec" aria-label="${L('One less', 'Uno menos')}" ${(t.fruit || {})[mo] ? '' : 'disabled'}>−</button><b>${(t.fruit || {})[mo] || 0}</b><button type="button" id="fruit-inc" data-act="fruitInc" aria-label="${L('One more', 'Uno más')}">+</button></div></section>
    ${ADDING ? `<form class="lcard ladd" data-form="addMember"><label for="new-member">${L('Name of the new person', 'Nombre de la persona nueva')}</label>
        <input class="input" id="new-member" autocomplete="off" maxlength="120">
        <div class="row"><button type="button" class="lbtn ghost" data-act="addCancel">${L('Cancel', 'Cancelar')}</button><button type="submit" class="lbtn grow">${L('Add', 'Agregar')}</button></div></form>`
      : `<button type="button" class="lbtn ghost wide" data-act="addOpen">+ ${L('Add a person', 'Agregar una persona')}</button>`}
    ${saveBar()}`;
}

/* =====================================================================
   VIEWS
   ===================================================================== */
const periodSeg = () => `<div class="seg" role="group" aria-label="${L('Period', 'Periodo')}">${[['month', L('Monthly', 'Mensual')], ['quarter', L('Quarterly', 'Trimestral')], ['year', L('Yearly', 'Anual')]]
  .map(([k, t]) => `<button class="${PERIOD === k ? 'on' : ''}" data-act="period" data-p="${k}">${t}</button>`).join('')}</div>`;

function topBar() {
  const tabs = [['region', 'pin', L('Region', 'Región')], ['report', 'pencil', L('Monthly report', 'Reporte mensual')], ['teams', 'people', L('Teams', 'Equipos')], ['settings', 'gear', L('Settings', 'Ajustes')]];
  const cur = VIEW === 'team' ? 'teams' : VIEW;
  return `<header class="top"><div class="wrap">
    <div class="brand">${icon('bible', 26)}<div>Church Status<small>${L('Santiago Region', 'Región Santiago')}</small></div></div>
    <nav class="tabs">${tabs.map(([h, ic, t]) => `<a href="#${h}" class="${cur === h ? 'on' : ''}">${icon(ic, 16)}${esc(t)}</a>`).join('')}</nav>
    <div class="right">
      <span class="live ${LIVE ? '' : 'off'}" title="${LIVE ? L('Changes appear live', 'Los cambios aparecen en vivo') : L('Reconnecting…', 'Reconectando…')}"><i></i>${LIVE ? L('Live', 'En vivo') : L('Reconnecting', 'Reconectando')}</span>
      ${langSeg()}
      <button class="btn ghost sm" data-act="logout">${L('Lock', 'Cerrar')}</button>
    </div>
  </div></header>`;
}

function viewRegion() {
  const rp = regionPct(), bs = BRANCHES();
  return `${isMain() ? '' : back('#home', L('Back', 'Atrás'))}
  <div class="head"><div class="grow"><h1>${L('Santiago Region', 'Región Santiago')}</h1><p>${L('General Assembly goals', 'Metas de Asamblea General')} · ${bs.length} ${L('branches', 'sucursales')} · ${periodLabel()}</p></div>
    ${periodSeg()}
    ${isMain() ? `<a class="btn" href="#report">${icon('pencil', 16)}${L('Enter monthly report', 'Ingresar reporte mensual')}</a>` : `<span class="tag info">${L('View only', 'Solo lectura')}</span>`}
  </div>
  <div class="grid kpis">
    ${METRICS().map(m => { const c = regionVal(m.k), g = regionGoal(m.k); return `<div class="card kpi">
      <div class="row"><div class="ic">${icon(m.icon, 22)}</div><div class="grow"><div class="lbl">${m.name}</div><div class="small">${m.desc}</div></div></div>
      <div class="v">${fmt(c)} <small>/ ${fmt(g)}</small></div>${bar(ratio(c, g))}<div class="small" style="margin-top:6px">${g ? `${Math.round(ratio(c, g) * 100)}% ${L('of goal', 'de la meta')}` : L('No goal set yet', 'Sin meta todavía')}</div></div>`; }).join('')}
  </div>
  <div class="grid split">
    <div class="card">
      <div class="h">${L('Branch progress', 'Progreso por sucursal')}</div>
      <div class="small" style="margin-bottom:8px">${isMain() ? L('Click a branch to enter its monthly report.', 'Haz clic en una sucursal para ingresar su reporte mensual.') : L('Updated by the Jefe de Templo.', 'Actualizado por el Jefe de Templo.')}</div>
      <div class="tablewrap"><table>
        <thead><tr><th>${L('Branch', 'Sucursal')}</th>${METRICS().map(m => `<th class="c"><div class="thi">${icon(m.icon, 18)}${m.short}</div></th>`).join('')}<th class="c">${L('Overall', 'Total')}</th></tr></thead>
        <tbody>
          ${bs.map(b => { const p = branchPct(b); return `<tr class="${isMain() ? 'click' : ''}" ${isMain() ? `data-act="openReport" data-b="${esc(b.id)}" tabindex="0"` : ''}>
            <td><div class="who">${plant(pctStage(p), 28, p < 45)}<div><b>${esc(b.name)}</b><div class="small">${branchHasTeams(b) ? `${teamsOfBranch(b.id).length} ${L('teams', 'equipos')}` : L('Monthly report', 'Reporte mensual')}</div></div></div></td>
            ${METRICS().map(m => { const c = branchVal(b, m.k), g = branchGoal(b, m.k); return `<td><div class="mcell"><div class="nums">${fmt(c)}<span>/ ${fmt(g)}</span></div>${bar(ratio(c, g))}</div></td>`; }).join('')}
            <td class="c"><span class="tag ${p >= 80 ? 'ok' : p >= 55 ? 'warn' : 'bad'}">${p}%</span></td></tr>`; }).join('')}
          <tr><td><b>${L('Region total', 'Total región')}</b></td>${METRICS().map(m => `<td><div class="mcell"><div class="nums">${fmt(regionVal(m.k))}<span>/ ${fmt(regionGoal(m.k))}</span></div></div></td>`).join('')}<td class="c"><span class="tag ${rp >= 80 ? 'ok' : rp >= 55 ? 'warn' : 'bad'}">${rp}%</span></td></tr>
        </tbody>
      </table></div>
      <div class="legend"><span><i style="background:var(--ok)"></i>${L('On track (80%+)', 'En camino (80%+)')}</span><span><i style="background:var(--warn-bar)"></i>55–79%</span><span><i style="background:var(--bad)"></i>${L('Below 55%', 'Menos de 55%')}</span><span>${L('Fruit adds up from each branch’s teams.', 'El fruto se suma desde los equipos de cada sucursal.')}</span></div>
    </div>
    <div class="grid">
      <div class="card hero">
        <div class="lbl">${L('Region health', 'Salud de la región')}</div>
        <div class="row" style="margin-top:10px;gap:14px"><div class="plantbox">${plant(pctStage(rp), 70)}</div><div class="grow"><div style="font-size:34px;font-weight:700;color:var(--gold)">${rp}%</div>${bar(rp / 100)}<div class="small" style="color:var(--hero-muted);margin-top:6px">${healthWord(rp)}</div></div></div>
        <p class="verse">${L('“The harvest is plentiful but the workers are few.”', '“La mies a la verdad es mucha, mas los obreros pocos.”')}<cite>${L('MATTHEW 9:37', 'MATEO 9:37')}</cite></p>
      </div>
      <div class="card"><div class="lbl">${L('Santiago garden', 'Jardín de Santiago')}</div>
        <div class="garden">${bs.map(b => { const p = branchPct(b); return `<div class="g">${plant(pctStage(p), 44, p < 45)}<span>${esc(b.name)}</span><span class="muted">${p}%</span></div>`; }).join('')}</div>
      </div>
    </div>
  </div>`;
}

function teamFruitMonth(b, m) { return teamsOfBranch(b.id).reduce((a, t) => a + ((t.fruit || {})[m] || 0), 0); }
function monthVal(b, k, m) { if (k === 'fruit' && branchHasTeams(b)) return teamFruitMonth(b, m); return +((b.months || {})[m] || {})[k] || 0; }
function viewReport() {
  const bs = BRANCHES();
  if (!bs.length) return `<div class="card empty"><div class="h">${L('No branches yet', 'Aún no hay sucursales')}</div><a class="btn" href="#settings">${L('Add branches in Settings', 'Agrega sucursales en Ajustes')}</a></div>`;
  const b = bs.find(x => x.id === REPORT.branch) || bs[0];
  REPORT.branch = b.id;
  const m = REPORT.month, cur = (b.months || {})[m] || {}, d = REPORT.draft;
  const v = k => d[`v-${k}`] ?? (cur[k] ?? '');
  const gv = k => d[`g-${k}`] ?? ((b.goals || {})[k] ?? '');
  const months = Array.from({ length: 18 }, (_, i) => shiftMonth(CURRENT_MONTH, -i));
  return `
  <div class="head"><div class="grow"><h1>${L('Monthly report', 'Reporte mensual')}</h1><p>${L('Enter each branch’s numbers once a month. Everyone’s dashboard updates right away.', 'Ingresa los números de cada sucursal una vez al mes. El panel de todos se actualiza de inmediato.')}</p></div></div>
  <div class="grid split">
    <div class="card">
      <div class="lbl" style="margin-bottom:8px">${L('Branch', 'Sucursal')}</div>
      <div class="chips">${bs.map(x => `<button class="chip ${x.id === b.id ? 'on' : ''}" data-act="pickBranch" data-b="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>
      <div class="row" style="margin:16px 0 4px;flex-wrap:wrap">
        <label class="lbl" for="rep-month">${L('Month', 'Mes')}</label>
        <select id="rep-month" class="sel" data-act="repMonth">${months.map(k => `<option value="${k}" ${k === m ? 'selected' : ''}>${monthLabel(k)}</option>`).join('')}</select>
      </div>
      <div class="formrow headrow"><span></span><span></span><span class="lbl" style="text-align:center">${monthLabel(m).split(' ')[0]}</span><span class="lbl" style="text-align:center">${L('Goal', 'Meta')}</span></div>
      ${METRICS().map(x => {
        const fromTeams = x.k === 'fruit' && branchHasTeams(b);
        return `<div class="formrow">${icon(x.icon, 22)}<div><div style="font-weight:500">${x.name}</div><div class="small">${x.desc}${fromTeams ? ` · ${L('comes from the teams', 'viene de los equipos')}` : ''}</div></div>
          ${fromTeams ? `<div class="input num" style="background:var(--inset)">${teamFruitMonth(b, m)}</div>` : `<input class="input num" id="v-${x.k}" type="number" min="0" inputmode="numeric" value="${esc(v(x.k))}" data-act="draft" aria-label="${x.name}">`}
          <div><input class="input num" id="g-${x.k}" type="number" min="0" inputmode="numeric" value="${esc(gv(x.k))}" data-act="draft" aria-label="${L('Goal', 'Meta')} ${x.name}"><div class="small" style="text-align:center">${x.kind === 'avg' ? L('per month', 'por mes') : L('per year', 'por año')}</div></div></div>`;
      }).join('')}
      <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn ghost" data-act="resetDraft">${L('Undo changes', 'Deshacer cambios')}</button><button class="btn" data-act="saveReport">${icon('check', 14)}${L('Save report', 'Guardar reporte')}</button></div>
    </div>
    <div class="card">
      <div class="lbl">${esc(b.name)} · ${monthLabel(m)}</div>
      ${METRICS().map(x => { const c = monthVal(b, x.k, m), g = branchGoal(b, x.k, 'month'); return `<div class="list-row">${icon(x.icon, 18)}<div class="grow"><div class="row" style="justify-content:space-between"><span>${x.name}</span><b class="num">${fmt(c)} / ${fmt(g)}</b></div><div style="margin-top:6px">${bar(ratio(c, g))}</div></div></div>`; }).join('')}
      <p class="small" style="margin:12px 0 0">${L('Attendance and tithe goals are people per month. Preaching and fruit goals are for the whole year; the monthly goal is one twelfth.', 'Las metas de asistencia y diezmo son personas por mes. Las de predicación y fruto son anuales; la meta mensual es una doceava parte.')}</p>
    </div>
  </div>`;
}

let TEAMS_BRANCH = null;
function viewTeams() {
  const bs = BRANCHES();
  const b = bs.find(x => x.id === TEAMS_BRANCH) || bs.find(x => branchHasTeams(x)) || bs[0];
  if (!b) return `<div class="card empty"><div class="h">${L('No branches yet', 'Aún no hay sucursales')}</div></div>`;
  TEAMS_BRANCH = b.id;
  const ts = teamsOfBranch(b.id), gs = groupsOfBranch(b.id), yr = monthsToDate();
  const assigned = gs.reduce((a, g) => a + (+g.fruitGoal || 0), 0), branchFruitGoal = +(b.goals || {}).fruit || 0;
  const members = ts.reduce((a, t) => a + teamCount(t), 0);
  const row = t => { const h = teamHealth(t), f = teamFruit(t, yr); return `<tr class="click" data-act="openTeam" data-t="${esc(t.id)}" tabindex="0">
      <td><div class="who">${plant(pctStage(h), 28, h < 50)}<div><b>${esc(teamName(t))}</b><div class="small">${esc(t.note)}</div></div></div></td>
      <td>${esc(t.leader) || '<span class="muted">—</span>'} ${teamLeaderLabels(t)}</td><td class="c num">${teamCount(t)}</td>
      <td><div class="mcell"><div class="nums">${h}%<span></span></div>${bar(h / 100)}</div></td>
      <td class="c num">${f}</td>
      <td><span class="btn ghost sm">${L('Open', 'Abrir')}</span></td></tr>`; };
  const head = `<thead><tr><th>${L('Team', 'Equipo')}</th><th>${L('Leader', 'Líder')}</th><th class="c">${L('Members', 'Miembros')}</th><th>${L('7 goals this month', '7 metas este mes')}</th><th class="c">${L('Fruit this year', 'Fruto este año')}</th><th></th></tr></thead>`;
  const loose = ts.filter(t => !S.groups[t.groupId]);
  return `
  <div class="head"><div class="grow"><h1>${L('Teams', 'Equipos')}</h1><p>${L('Pick a branch, then open a team.', 'Elige una sucursal y abre un equipo.')}</p></div>
    <button class="btn" data-act="addTeamOpen">${icon('people', 16)}${L('Add team', 'Agregar equipo')}</button></div>
  <div class="chips">${bs.map(x => `<button class="chip ${x.id === b.id ? 'on' : ''}" data-act="pickTeamsBranch" data-b="${esc(x.id)}">${esc(x.name)} <span class="muted">${teamsOfBranch(x.id).length}</span></button>`).join('')}</div>
  ${ts.length ? `<div class="grid split">
    <div class="grid">
      ${gs.map(g => { const gt = ts.filter(t => t.groupId === g.id), gf = groupFruit(g.id, yr), gg = +g.fruitGoal || 0; return `<div class="card">
        <div class="row" style="flex-wrap:wrap"><div class="grow"><div class="h">${esc(g.name)} ${groupLeaderLabels(g)} ${g.future ? `<span class="tag warn">${L('Future group', 'Futuro grupo')}</span>` : ''}</div>
          <div class="small">${gt.length} ${L('teams', 'equipos')} · ${gt.reduce((a, t) => a + teamCount(t), 0)} ${L('members', 'miembros')}${g.leader ? ` · ${L('Leader', 'Líder')}: ${esc(g.leader)}` : ''}</div></div>
          <div class="mcell" style="min-width:150px"><div class="nums">${icon('fruit', 14)} ${gf}<span>/ ${gg} ${L('fruit this year', 'fruto del año')}</span></div>${bar(ratio(gf, gg))}</div>
          <button class="btn ghost sm" data-act="groupSettings" data-g="${esc(g.id)}">${icon('gear', 14)}${L('Group', 'Grupo')}</button></div>
        <div class="tablewrap"><table>${head}<tbody>${gt.map(row).join('') || `<tr><td colspan="6" class="muted">${L('No teams in this group.', 'Este grupo no tiene equipos.')}</td></tr>`}</tbody></table></div>
      </div>`; }).join('')}
      ${loose.length ? `<div class="card"><div class="h">${L('Teams without a group', 'Equipos sin grupo')}</div><div class="tablewrap"><table>${head}<tbody>${loose.map(row).join('')}</tbody></table></div></div>` : ''}
    </div>
    <div class="card">
      <div class="lbl">${L('Split the yearly fruit goal', 'Repartir la meta anual de fruto')} · ${esc(b.name)}</div>
      <div class="row" style="justify-content:space-between;margin:10px 0"><span>${L('Branch fruit goal', 'Meta de fruto de la sucursal')}</span><b class="num">${branchFruitGoal}</b></div>
      ${gs.map(g => `<div class="list-row"><span class="grow">${esc(g.name)}<div class="small">${ts.filter(t => t.groupId === g.id).length} ${L('teams', 'equipos')} · ${groupFruit(g.id, yr)} ${L('so far', 'hasta ahora')}</div></span><input class="input num" style="width:80px" type="number" min="0" id="fg-${esc(g.id)}" value="${+g.fruitGoal || 0}" data-act="groupFruitGoal" data-g="${esc(g.id)}" aria-label="${L('Fruit goal', 'Meta de fruto')} ${esc(g.name)}"></div>`).join('')}
      <div style="margin-top:12px"><span class="tag ${assigned === branchFruitGoal ? 'ok' : 'warn'}">${L(`Assigned ${assigned} of ${branchFruitGoal}`, `Asignado ${assigned} de ${branchFruitGoal}`)}</span></div>
      <p class="small">${members} ${L('members in', 'miembros en')} ${ts.length} ${L('teams', 'equipos')} · ${L('Each group’s fruit adds up from its teams.', 'El fruto de cada grupo se suma desde sus equipos.')}</p>
    </div>
  </div>` : `<div class="card empty">${plant(1, 60)}<div class="h">${L('No teams in this branch yet', 'Esta sucursal aún no tiene equipos')}</div><div class="small">${L('Import them from Excel in Settings, or add the first team here.', 'Impórtalos desde Excel en Ajustes, o agrega el primer equipo aquí.')}</div></div>`}`;
}

function viewTeam() {
  const t = S.teams[VIEW_TEAM] ? { id: VIEW_TEAM, ...S.teams[VIEW_TEAM] } : null;
  if (!t) return `<div class="card empty"><div class="h">${L('That team no longer exists', 'Ese equipo ya no existe')}</div><a class="btn" href="#teams">${L('All teams', 'Todos los equipos')}</a></div>`;
  const mo = TEAM_MONTH, ms = teamMembers(t.id), h = teamHealth(t, mo), yr = monthsToDate();
  const gYear = groupFruit(t.groupId, yr), fYear = teamFruit(t, yr), fMonth = (t.fruit || {})[mo] || 0, fg = +(S.groups[t.groupId]?.fruitGoal) || 0;
  const complete = ms.filter(m => mdone(m, t, mo) === 7).length;
  const follow = ms.filter(m => mdone(m, t, mo) <= 3);
  return `
  <div class="head"><div class="grow">
      <a href="#teams" class="small" style="color:var(--accent);text-decoration:none">‹ ${L('All teams', 'Todos los equipos')}</a>
      <h1>${esc(teamName(t))}</h1><p>${esc(groupName(t))} · ${esc(S.branches[t.branchId]?.name || '')}${t.leader ? ` · ${L('Leader', 'Líder')}: ${esc(t.leader)} ${teamLeaderLabels(t)}` : ''}${t.note ? ` · <span class="tag warn">${esc(t.note)}</span>` : ''}</p></div>
    <div class="monthnav"><button data-act="monthPrev" aria-label="${L('Previous month', 'Mes anterior')}">‹</button><span>${monthLabel(mo)}</span><button data-act="monthNext" aria-label="${L('Next month', 'Mes siguiente')}" ${mo >= CURRENT_MONTH ? 'disabled' : ''}>›</button></div>
    <button class="btn ghost" data-act="teamSettings">${icon('gear', 16)}${L('Team settings', 'Ajustes del equipo')}</button>
  </div>
  <div class="grid kpis">
    <div class="card kpi"><div class="row"><div class="plantbox" style="padding:4px 8px 2px">${plant(pctStage(h), 34, h < 45)}</div><div><div class="lbl">${L('Team health', 'Salud del equipo')}</div><div class="v" style="margin:4px 0 0">${h}%</div></div></div></div>
    <div class="card kpi"><div class="row"><div class="ic">${icon('star', 22)}</div><div><div class="lbl">${L('All 7 reached', 'Las 7 logradas')}</div><div class="v" style="margin:4px 0 0">${complete} <small>/ ${ms.length}</small></div></div></div></div>
    <div class="card kpi"><div class="row"><div class="ic">${icon('hands', 22)}</div><div class="grow"><div class="lbl">${L('Need follow-up', 'Necesitan seguimiento')}</div><div class="v" style="margin:4px 0 0">${follow.length}</div></div></div><div class="small">${follow.map(m => esc(first(m.name))).join(', ') || L('Nobody right now', 'Nadie por ahora')}</div></div>
    <div class="card kpi"><div class="row"><div class="ic">${icon('fruit', 22)}</div><div class="grow"><div class="lbl">${L('Group fruit this year', 'Fruto del grupo este año')}</div><div class="v" style="margin:4px 0 0">${gYear} <small>/ ${fg}</small></div><div class="small">${L('This team', 'Este equipo')}: ${fYear}</div></div></div>
      <div class="row" style="justify-content:space-between"><span class="small">${monthLabel(mo).split(' ')[0]}: <b>${fMonth}</b></span><div class="stepper" style="gap:6px"><button data-act="fruitDec" aria-label="−" style="width:30px;height:30px">−</button><button class="plus" data-act="fruitInc" aria-label="+" style="width:30px;height:30px">+</button></div></div></div>
  </div>
  <div class="card">
    <div class="row" style="flex-wrap:wrap;margin-bottom:6px"><div class="grow" style="min-width:min(260px,100%)"><div class="h">${L('Members · 7 monthly goals', 'Miembros · 7 metas mensuales')}</div><div class="small">${L('Tap any box to update it. Tap a name to edit the member’s profile.', 'Toca una casilla para actualizarla. Toca un nombre para editar el perfil.')}</div></div>
      <form class="row" data-form="addMember" style="gap:8px;flex:1 1 260px;max-width:380px"><input class="input" id="new-member" placeholder="${L('New member name', 'Nombre del nuevo miembro')}" autocomplete="off" aria-label="${L('New member name', 'Nombre del nuevo miembro')}" maxlength="120"><button class="btn" type="submit">${L('Add', 'Agregar')}</button></form></div>
    <div class="tablewrap members-table"><table>
      <thead><tr><th>${L('Member', 'Miembro')}</th>${GOALS().map(g => `<th class="c"><div class="thi">${icon(g.icon, 18)}${g.short}${goalTarget(t, g) > 1 ? ` ${goalTarget(t, g)}x` : ''}</div></th>`).join('')}<th class="c">${L('Total', 'Total')}</th></tr></thead>
      <tbody>${ms.map(m => { const c = mdone(m, t, mo); return `<tr>
        <td><button class="who" data-act="memberOpen" data-m="${esc(m.id)}" style="border:0;background:transparent;padding:0;text-align:left">${plant(cntStage(c), 24, c <= 3)}<b>${esc(m.name)}</b>${m.tag ? ` <span class="tag info">${esc(m.tag)}</span>` : ''}${memberLabels(m)}</button></td>
        ${GOALS().map(g => { const s = mstatus(m, t, g, mo), v = mval(m, g.k, mo), tg = goalTarget(t, g); return `<td><button class="cell ${s}" data-act="goalOpen" data-m="${esc(m.id)}" data-k="${g.k}" aria-label="${esc(m.name)} · ${g.name}">${s === 'd' ? icon('check', 14).replace('#fff', 'currentColor') : tg > 1 ? `${v}/${tg}` : '—'}</button></td>`; }).join('')}
        <td class="c"><span class="tag ${c === 7 ? 'ok' : c >= 5 ? 'warn' : 'bad'}">${c}/7</span></td></tr>`; }).join('') || `<tr><td colspan="9" class="muted" style="padding:20px 8px">${L('No members yet. Add the first one above.', 'Aún no hay miembros. Agrega el primero arriba.')}</td></tr>`}</tbody>
    </table></div>
    <div class="mcards">${ms.map(m => { const c = mdone(m, t, mo); return `<div class="mcard">
      <div class="row"><button class="who grow" data-act="memberOpen" data-m="${esc(m.id)}" style="border:0;background:transparent;padding:0;text-align:left">${plant(cntStage(c), 26, c <= 3)}<b>${esc(m.name)}</b>${m.tag ? ` <span class="tag info">${esc(m.tag)}</span>` : ''}${memberLabels(m)}</button><span class="tag ${c === 7 ? 'ok' : c >= 5 ? 'warn' : 'bad'}">${c}/7</span></div>
      <div class="mgoals">${GOALS().map(g => { const s = mstatus(m, t, g, mo), v = mval(m, g.k, mo), tg = goalTarget(t, g); return `<button class="mgoal ${s}" data-act="goalOpen" data-m="${esc(m.id)}" data-k="${g.k}" aria-label="${esc(m.name)} · ${g.name}">${icon(g.icon, 18)}<span>${g.short}</span><b>${s === 'd' ? '✓' : tg > 1 ? `${v}/${tg}` : '—'}</b></button>`; }).join('')}</div>
    </div>`; }).join('') || `<p class="muted">${L('No members yet. Add the first one above.', 'Aún no hay miembros. Agrega el primero arriba.')}</p>`}</div>
    <div class="legend"><span><i style="background:var(--ok)"></i>${L('Done', 'Hecho')}</span><span><i style="background:var(--warn-bar)"></i>${L('In progress', 'En progreso')}</span><span><i style="background:var(--bad-soft);border:1px dashed var(--bad)"></i>${L('Missing', 'Falta')}</span></div>
  </div>`;
}

function viewSettings() {
  const bs = BRANCHES();
  return `
  <div class="head"><div class="grow"><h1>${L('Settings', 'Ajustes')}</h1><p>${L('App code, Excel import, branches and backups.', 'Código de la app, importar Excel, sucursales y copias de seguridad.')}</p></div></div>
  <div class="settings-grid">
    <div class="card">
      <div class="h">${L('Import teams from Excel', 'Importar equipos desde Excel')}</div>
      <p class="small">${L('Upload the church directory (.xlsx): one sheet per branch, groups with “EQUIPO 1, 2…” columns and members below. You’ll see a summary before anything changes.', 'Sube el directorio de la iglesia (.xlsx): una hoja por sucursal, grupos con columnas “EQUIPO 1, 2…” y los miembros debajo. Verás un resumen antes de cambiar nada.')}</p>
      <label class="btn" for="excel-file" style="cursor:pointer">${icon('people', 16)}${L('Choose Excel file…', 'Elegir archivo Excel…')}</label>
      <input type="file" id="excel-file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-act="excelPick" hidden>
      <p class="small" style="margin-top:8px">${L('Importing again with an updated Excel adds new teams and people and keeps goals already entered and anyone added in the app.', 'Importar de nuevo un Excel actualizado agrega equipos y personas nuevas y conserva las metas ya anotadas y a quien se haya agregado en la app.')}</p>
    </div>
    <div class="card" ${ACCESS.leaderCode ? '' : 'style="border:2px solid var(--warn-bar)"'}>
      <div class="h">${L('Leaders’ code', 'Código de los líderes')} ${ACCESS.leaderCode ? `<span class="tag ok">${L('Set', 'Listo')}</span>` : `<span class="tag warn">${L('Not set yet', 'Falta ponerlo')}</span>`}</div>
      <p class="small">${ACCESS.leaderCode ? L('One code for all leaders. Each phone asks for it once.', 'Un solo código para todos los líderes. Cada teléfono lo pide una vez.') : L('Leaders can’t get in until you choose their code.', 'Los líderes no pueden entrar hasta que elijas su código.')}</p>
      <form class="inline-form" data-form="leaderCode"><input class="input num" id="lc-new" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="off" placeholder="${L('6 to 8 digits', 'De 6 a 8 dígitos')}" aria-label="${L('New leaders’ code', 'Nuevo código de los líderes')}"><button class="btn" type="submit">${L('Save', 'Guardar')}</button></form>
      <p class="small" style="margin-top:8px">${L('If you change it, every leader has to type the new one.', 'Si lo cambias, todos los líderes tendrán que escribir el nuevo.')}</p>
    </div>
    <div class="card">
      <div class="h">${L('App code', 'Código de la app')}</div>
      <p class="small">${L('Opens the monthly reports, the teams overview and these settings. Only for administrators: don’t give it to leaders.', 'Abre los reportes mensuales, el resumen de equipos y estos ajustes. Solo para administradores: no se lo des a los líderes.')}</p>
      <form class="inline-form" data-form="mainCode"><input class="input num" id="mc-new" ${codeAttrs(8)} placeholder="${L('New code', 'Nuevo código')}" aria-label="${L('New app code', 'Nuevo código de la app')}"><input class="input num" id="mc-new2" ${codeAttrs(8)} placeholder="${L('Repeat it', 'Repítelo')}" aria-label="${L('Repeat the new app code', 'Repite el nuevo código')}"><button class="btn" type="submit">${L('Change', 'Cambiar')}</button></form>
      <p class="small" style="margin-top:8px">${L('4 to 8 digits. Everyone who uses the app code needs the new one.', 'De 4 a 8 dígitos. Todos los que usan el código de la app necesitarán el nuevo.')}</p>
    </div>
  </div>
  <div class="settings-grid">
    <div class="card">
      <div class="h">${L('Branches', 'Sucursales')}</div>
      <div class="small" style="margin-bottom:6px">${L('Removing a branch also removes its groups, teams and members.', 'Quitar una sucursal también quita sus grupos, equipos y miembros.')}</div>
      ${bs.map(b => `<div class="list-row"><input class="input" id="bn-${esc(b.id)}" value="${esc(b.name)}" data-act="branchName" data-b="${esc(b.id)}" aria-label="${L('Branch name', 'Nombre de la sucursal')}" maxlength="120">
        <button class="btn ${CONFIRM === 'b-' + b.id ? 'danger' : 'ghost'} sm" data-act="branchDelete" data-b="${esc(b.id)}">${CONFIRM === 'b-' + b.id ? L('Tap again', 'Toca otra vez') : L('Remove', 'Quitar')}</button></div>`).join('')}
      <form class="inline-form" data-form="addBranch" style="margin-top:10px"><input class="input" id="new-branch" placeholder="${L('New branch name', 'Nombre de la nueva sucursal')}" aria-label="${L('New branch name', 'Nombre de la nueva sucursal')}" maxlength="120"><button class="btn" type="submit">${L('Add branch', 'Agregar sucursal')}</button></form>
    </div>
    <div class="card">
      <div class="h">${L('Backup', 'Copia de seguridad')}</div>
      <p class="small">${L('Download a copy of all reports, groups, teams and members. Keep it somewhere safe.', 'Descarga una copia de todos los reportes, grupos, equipos y miembros. Guárdala en un lugar seguro.')}</p>
      <a class="btn ghost" href="/api/export" download>${L('Download backup', 'Descargar copia')}</a>
      <p class="small" style="margin-top:16px">${L('Restore replaces everything with the contents of a backup file.', 'Restaurar reemplaza todo con el contenido de una copia.')}</p>
      <label class="btn ghost" for="restore-file" style="cursor:pointer">${L('Restore from a backup…', 'Restaurar desde una copia…')}</label>
      <input type="file" id="restore-file" accept="application/json,.json" data-act="restore" hidden>
    </div>
    <div class="card">
      <div class="h">${L('Example data', 'Datos de ejemplo')}</div>
      <p class="small">${L('Fill the app with example data to try it, or erase everything to start fresh. Both replace all current data.', 'Llena la app con datos de ejemplo para probarla, o borra todo para empezar de nuevo. Ambas opciones reemplazan todos los datos actuales.')}</p>
      <div class="row" style="flex-wrap:wrap">
        <button class="btn ${CONFIRM === 'example' ? 'danger' : 'ghost'}" data-act="loadExample">${CONFIRM === 'example' ? L('Tap again to replace everything', 'Toca otra vez para reemplazar todo') : L('Load example data', 'Cargar datos de ejemplo')}</button>
        <button class="btn ${CONFIRM === 'empty' ? 'danger' : 'ghost'}" data-act="startEmpty">${CONFIRM === 'empty' ? L('Tap again to erase everything', 'Toca otra vez para borrar todo') : L('Start empty', 'Empezar vacío')}</button>
      </div>
    </div>
  </div>`;
}

function sheet() {
  if (!SHEET) return '';
  const close = `<button class="x" type="button" data-act="close" aria-label="${L('Close', 'Cerrar')}">×</button>`;
  let body = '';
  if (SHEET.type === 'goal') {
    const m = S.members[SHEET.m] ? { id: SHEET.m, ...S.members[SHEET.m] } : null; if (!m) return '';
    const t = { id: m.teamId, ...S.teams[m.teamId] }, g = GOALS().find(x => x.k === SHEET.k), v = mval(m, g.k, TEAM_MONTH), tg = goalTarget(t, g);
    body = `<div class="row"><div class="ic">${icon(g.icon, 22)}</div><div class="grow"><div class="h">${g.name}</div><div class="small">${esc(m.name)} · ${monthLabel(TEAM_MONTH)}</div></div>${close}</div>
      ${tg === 1
        ? `<div class="row" style="justify-content:space-between"><span style="font-weight:600">${v ? L('Done', 'Hecho') : L('Not yet', 'Pendiente')}</span><button class="switch ${v ? 'on' : ''}" data-act="goalSet" data-v="${v ? 0 : 1}" aria-label="${g.name}"></button></div>`
        : `<div class="row" style="justify-content:space-between"><span class="small">${L('Goal', 'Meta')}: ${tg} ${L('times this month', 'veces este mes')}</span><div class="stepper"><button data-act="goalSet" data-v="${Math.max(0, v - 1)}" aria-label="−">−</button><span class="val">${v}/${tg}</span><button class="plus" data-act="goalSet" data-v="${Math.min(tg, v + 1)}" aria-label="+">+</button></div></div>`}
      <div class="row" style="justify-content:space-between"><button class="btn ghost sm" data-act="goalStep" data-d="-1">‹ ${L('Previous goal', 'Meta anterior')}</button><button class="btn ghost sm" data-act="goalStep" data-d="1">${L('Next goal', 'Siguiente meta')} ›</button></div>`;
  } else if (SHEET.type === 'member') {
    const m = S.members[SHEET.m] ? { id: SHEET.m, ...S.members[SHEET.m] } : null; if (!m) return '';
    const t = { id: m.teamId, ...S.teams[m.teamId] }, c = mdone(m, t, TEAM_MONTH);
    body = `<div class="row"><div class="avatar" style="width:44px;height:44px">${esc(initials(m.name))}</div><div class="grow"><div class="h">${esc(m.name)}</div><div class="small">${c}/7 ${L('goals', 'metas')} · ${monthLabel(TEAM_MONTH)}</div></div>${close}</div>
      ${field('mp-name', L('Full name', 'Nombre completo'), `value="${esc(m.name)}" maxlength="120" autocomplete="off"`)}
      ${field('mp-phone', L('Phone', 'Teléfono'), `value="${esc(m.phone)}" inputmode="tel" maxlength="120" autocomplete="off"`)}
      <div class="field"><label for="mp-notes">${L('Notes for the leader', 'Notas para el líder')}</label><textarea class="input" id="mp-notes" rows="3" maxlength="2000">${esc(m.notes)}</textarea></div>
      <div class="row" style="justify-content:space-between">
        <button class="btn ${CONFIRM === m.id ? 'danger' : 'ghost'}" data-act="memberDelete">${CONFIRM === m.id ? L('Tap again to remove', 'Toca otra vez para quitar') : L('Remove member', 'Quitar miembro')}</button>
        <button class="btn" data-act="memberSave">${icon('check', 14)}${L('Save', 'Guardar')}</button></div>`;
  } else if (SHEET.type === 'team') {
    const t = { id: VIEW_TEAM, ...S.teams[VIEW_TEAM] };
    const labelMember = teamMembers(t.id).find(m => m.id === SHEET.labelMember);
    body = `<div class="row"><div class="h grow">${L('Team settings', 'Ajustes del equipo')}</div>${close}</div>
      ${field('ts-name', L('Team name (optional)', 'Nombre del equipo (opcional)'), `value="${esc(t.name)}" placeholder="${L('Team', 'Equipo')} ${t.num}" maxlength="120" autocomplete="off"`)}
      ${field('ts-leader', L('Team leader', 'Líder del equipo'), `value="${esc(t.leader)}" maxlength="120" autocomplete="off"`)}
      ${t.leader && !teamLeader(t) ? pendingCheck('ts-pending', t) : ''}
      <div class="small">${L('Attendance goal per month', 'Meta de asistencia por mes')}</div>
      <div class="seg">${[1, 2, 3, 4].map(n => `<button type="button" class="${(SHEET.att || t.attTarget || 4) === n ? 'on' : ''}" data-act="attTarget" data-n="${n}">${n}</button>`).join('')}</div>
      <div class="row" style="justify-content:space-between">
        <button class="btn ${CONFIRM === 't-' + t.id ? 'danger' : 'ghost'}" data-act="teamDelete">${CONFIRM === 't-' + t.id ? L('Tap again: removes the team and its members', 'Toca otra vez: quita el equipo y sus miembros') : L('Remove team', 'Quitar equipo')}</button>
        <button class="btn" data-act="teamSave">${icon('check', 14)}${L('Save', 'Guardar')}</button></div>
      <hr><div class="h">${L('Member labels', 'Etiquetas de miembros')}</div>
        <p class="small">${L('Display only. They grant no permissions. Changes are saved immediately.', 'Solo informativas. No otorgan permisos. Los cambios se guardan de inmediato.')}</p>
        <div class="field"><label for="ts-label-member">${L('Select member', 'Seleccionar miembro')}</label>
          <select class="sel" id="ts-label-member" data-act="labelMember"><option value="">${L('Select member…', 'Seleccionar miembro…')}</option>${teamMembers(t.id).map(m => `<option value="${esc(m.id)}" ${m.id === SHEET.labelMember ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>
        ${labelMember ? `<div class="member-label-controls">${MEMBER_LABELS().map(l => `<label class="check"><input type="checkbox" data-act="memberLabel" data-m="${esc(labelMember.id)}" data-label="${l.id}" ${(labelMember.labels || []).includes(l.id) ? 'checked' : ''} ${SHEET.labelsBusy ? 'disabled' : ''}><span class="tag member-label ${l.id}">${l.name}</span></label>`).join('')}</div>` : ''}`;
  } else if (SHEET.type === 'addTeam') {
    const bid = TEAMS_BRANCH || BRANCHES()[0]?.id, gs = groupsOfBranch(bid);
    body = `<div class="row"><div class="h grow">${L('Add team', 'Agregar equipo')} · ${esc(S.branches[bid]?.name || '')}</div>${close}</div>
      <div class="field"><label for="nt-group">${L('Group', 'Grupo')}</label><select class="sel" id="nt-group">${gs.map(g => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('')}<option value="__new">${L('New group…', 'Grupo nuevo…')}</option></select></div>
      ${field('nt-newgroup', L('New group name (only for a new group)', 'Nombre del grupo nuevo (solo si es nuevo)'), 'maxlength="120" autocomplete="off" placeholder="Adultas · Nombre del líder"')}
      ${field('nt-leader', L('Team leader’s full name (optional)', 'Nombre completo del líder (opcional)'), 'maxlength="120" autocomplete="off"')}
      <div class="small">${L('The team gets the next number in its group.', 'El equipo recibe el siguiente número de su grupo.')}</div>
      <div class="row" style="justify-content:flex-end"><button class="btn" data-act="teamAdd" ${BUSY ? 'disabled' : ''}>${L('Add team', 'Agregar equipo')}</button></div>`;
  }
  else if (SHEET.type === 'group') {
    const g = { id: SHEET.g, ...S.groups[SHEET.g] };
    body = `<div class="row"><div class="h grow">${L('Group settings', 'Ajustes del grupo')}</div>${close}</div>
      ${field('gs-name', L('Group name', 'Nombre del grupo'), `value="${esc(g.name)}" maxlength="120" autocomplete="off"`)}
      ${field('gs-leader', L('Group leader', 'Líder del grupo'), `value="${esc(g.leader)}" maxlength="120" autocomplete="off"`)}
      ${groupLeader(g) ? `<div class="small">${L('This leader is on a team list. Change their label in that team’s settings.', 'Este líder está en la lista de un equipo. Cambia su etiqueta en los ajustes de ese equipo.')} ${groupLeaderLabels(g)}</div>` : pendingCheck('gs-pending', g)}
      ${field('gs-fruit', L('Yearly fruit goal for the group', 'Meta anual de fruto del grupo'), `type="number" min="0" value="${+g.fruitGoal || 0}"`)}
      <label class="check"><input type="checkbox" id="gs-future" ${g.future ? 'checked' : ''}>${L('Future group (planned, not yet open)', 'Futuro grupo (planificado, aún no abierto)')}</label>
      <div class="row" style="justify-content:space-between">
        <button class="btn ${CONFIRM === 'g-' + g.id ? 'danger' : 'ghost'}" data-act="groupDelete">${CONFIRM === 'g-' + g.id ? L('Tap again: removes its teams and members', 'Toca otra vez: quita sus equipos y miembros') : L('Remove group', 'Quitar grupo')}</button>
        <button class="btn" data-act="groupSave">${icon('check', 14)}${L('Save', 'Guardar')}</button></div>`;
  } else if (SHEET.type === 'import') {
    const p = SHEET.preview;
    body = `<div class="row"><div class="h grow">${L('Import from Excel', 'Importar desde Excel')}</div>${close}</div>
      <div class="small">${esc(SHEET.fileName)}</div>
      <div class="tablewrap"><table><thead><tr><th>${L('Branch', 'Sucursal')}</th><th class="c">${L('Groups', 'Grupos')}</th><th class="c">${L('Teams', 'Equipos')}</th><th class="c">${L('People', 'Personas')}</th></tr></thead>
      <tbody>${p.summary.map(b => `<tr><td>${esc(b.name)}</td><td class="c num">${b.groups}</td><td class="c num">${b.teams}</td><td class="c num">${b.members}</td></tr>`).join('')}</tbody></table></div>
      ${p.skipped?.length ? `<p class="small" style="margin:0">${L('Sheets without teams (not imported):', 'Hojas sin equipos (no se importan):')} ${esc(p.skipped.join(', '))}</p>` : ''}
      ${p.warnings?.length ? `<div class="banner" style="background:var(--warn-soft);display:block"><b>${L('Check in the Excel', 'Revisar en el Excel')}</b><ul class="small" style="margin:6px 0 0;padding-left:18px">${p.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
      <p class="small" style="margin:0">${L('“Add and update” keeps everything already in the app (goals, people added here) and adds what’s new. “Replace” first removes all groups, teams and members.', '“Agregar y actualizar” conserva todo lo que ya está en la app (metas, personas agregadas aquí) y agrega lo nuevo. “Reemplazar” primero quita todos los grupos, equipos y miembros.')}</p>
      <div class="row" style="justify-content:space-between;flex-wrap:wrap">
        <button class="btn ${CONFIRM === 'replace' ? 'danger' : 'ghost'}" data-act="importApply" data-mode="replace" ${BUSY ? 'disabled' : ''}>${CONFIRM === 'replace' ? L('Tap again to replace everything', 'Toca otra vez para reemplazar todo') : L('Replace', 'Reemplazar')}</button>
        <button class="btn" data-act="importApply" data-mode="merge" ${BUSY ? 'disabled' : ''}>${L('Add and update', 'Agregar y actualizar')}</button></div>`;
  }
  return `<div class="overlay" data-act="overlay"><div class="sheet" role="dialog" aria-modal="true">${body}</div></div>`;
}

/* =====================================================================
   RENDER
   ===================================================================== */
function render() {
  document.documentElement.lang = LANG;
  const app = document.getElementById('app');
  const a = document.activeElement, focusId = a && a.id, selStart = a && 'selectionStart' in a ? a.selectionStart : null;
  // Keep what's typed in open forms across re-renders
  const typed = {};
  app.querySelectorAll('.sheet input[id], .sheet textarea[id], main input[id]:not([data-act])').forEach(el => { if (el.type !== 'checkbox' && el.type !== 'file' && el.id !== 'code-in') typed[el.id] = el.value; });
  if (SCREEN === 'loading') app.innerHTML = `<div class="auth"><div class="small">${L('Loading…', 'Cargando…')}</div></div>`;
  else if (SCREEN === 'login') app.innerHTML = `${leadersBar()}<main class="lwrap leader">${viewAdmin()}</main>`;
  else {
    readHash();
    if (isMain()) {
      const body = VIEW === 'report' ? viewReport() : VIEW === 'teams' ? viewTeams() : VIEW === 'settings' ? viewSettings() : VIEW === 'team' ? viewTeam() : viewRegion();
      app.innerHTML = `${topBar()}<main class="wrap">${body}</main><footer class="wrap">Church Status · ${L('Santiago Region', 'Región Santiago')}</footer>${sheet()}`;
    } else {
      const body = VIEW === 'team' ? viewChecklist() : VIEW === 'branch' ? viewBranchPick(VIEW_ID) : VIEW === 'group' ? viewGroupPick(VIEW_ID)
        : VIEW === 'region' ? viewRegion() : VIEW === 'admin' ? back('#home', L('Back', 'Atrás')) + viewAdmin() : viewHome();
      app.innerHTML = `${leadersBar()}<main class="${VIEW === 'region' ? 'wrap' : 'lwrap leader'}">${body}</main>${VIEW === 'home' || VIEW === 'branch' || VIEW === 'group' ? leadersFoot() : ''}`;
    }
  }
  for (const [id, v] of Object.entries(typed)) { const el = document.getElementById(id); if (el && el.value !== v) el.value = v; }
  if (focusId && focusId !== 'code-in') { const el = document.getElementById(focusId); if (el) { el.focus({ preventScroll: true }); try { if (selStart != null) el.setSelectionRange(selStart, selStart); } catch (e) {} } }
}

/* =====================================================================
   EVENTS
   ===================================================================== */
const app = document.getElementById('app');

async function enterCode() {
  if (CODE_IN.length < 4) return;
  BUSY = true; AUTH_ERR = ''; render();
  try {
    await api('POST', '/api/login', { code: CODE_IN });
    CODE_IN = ''; BUSY = false;
    await enter();
  } catch (x) { AUTH_ERR = x.message; CODE_IN = ''; BUSY = false; render(); }
}

app.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act;
  if (act === 'overlay' && e.target !== el) return;
  if (el.tagName === 'SELECT' || el.tagName === 'INPUT') return;
  if (!['memberDelete', 'teamDelete', 'branchDelete', 'groupDelete', 'importApply', 'loadExample', 'startEmpty'].includes(act)) CONFIRM = null;
  switch (act) {
    case 'lang': LANG = el.dataset.l; try { localStorage.setItem('cs-lang', LANG); } catch (x) {} break;
    case 'logout':
      try { await api('POST', '/api/logout', {}); } catch (x) { toast(x.message); return; }
      CODE_IN = ''; AUTH_ERR = ''; history.replaceState(null, '', location.pathname); askCode(); return;
    case 'pinKey': if (CODE_IN.length < 8) CODE_IN += el.dataset.k; AUTH_ERR = ''; break;
    case 'pinDel': CODE_IN = CODE_IN.slice(0, -1); AUTH_ERR = ''; break;
    case 'period': PERIOD = el.dataset.p; break;
    case 'openReport': REPORT = { branch: el.dataset.b, month: CURRENT_MONTH, draft: {} }; location.hash = 'report'; return;
    case 'openTeam': TEAM_MONTH = CURRENT_MONTH; location.hash = 'team-' + el.dataset.t; return;
    case 'pickBranch': REPORT = { branch: el.dataset.b, month: REPORT.month, draft: {} }; break;
    case 'resetDraft': REPORT.draft = {}; break;
    case 'saveReport': {
      const b = S.branches[REPORT.branch]; if (!b) break;
      const v = {}, goals = {};
      for (const x of METRICS()) {
        const vi = document.getElementById('v-' + x.k), gi = document.getElementById('g-' + x.k);
        if (vi && vi.value !== '') v[x.k] = Math.max(0, Math.round(+vi.value));
        if (gi && gi.value !== '') goals[x.k] = Math.max(0, Math.round(+gi.value));
      }
      const ok = await save('branches', REPORT.branch, { months: { [REPORT.month]: v }, goals });
      if (ok) { REPORT.draft = {}; toast(L(`Saved ${b.name} · ${monthLabel(REPORT.month)}`, `Guardado ${b.name} · ${monthLabel(REPORT.month)}`)); }
      break;
    }
    case 'monthPrev': TEAM_MONTH = shiftMonth(TEAM_MONTH, -1); break;
    case 'monthNext': if (TEAM_MONTH < CURRENT_MONTH) TEAM_MONTH = shiftMonth(TEAM_MONTH, 1); break;
    case 'monthNow': TEAM_MONTH = CURRENT_MONTH; break;
    case 'check': {
      const { m: id, k } = el.dataset, n = +el.dataset.n, m = S.members[id]; if (!m) return;
      const g = GOALS().find(x => x.k === k), v = mval(m, k, TEAM_MONTH), tg = goalTarget(S.teams[m.teamId], g);
      // Tapping the last checked box takes it away; any other box sets that number of times.
      const next = Math.min(v, tg) === n ? n - 1 : n;
      SAVE_STATE = '';
      save('members', id, { months: { [TEAM_MONTH]: { [k]: next } } }, 'update', `${first(m.name)}: ${g.name}${tg > 1 ? ` ${next} ${L('of', 'de')} ${tg}` : next ? ' ✓' : ` (${L('removed', 'quitado')})`}`);
      return;
    }
    case 'addOpen': ADDING = true; render(); document.getElementById('new-member').focus(); return;
    case 'addCancel': ADDING = false; document.getElementById('new-member').value = ''; break;
    case 'goalOpen': SHEET = { type: 'goal', m: el.dataset.m, k: el.dataset.k }; break;
    case 'goalSet': if (SHEET) save('members', SHEET.m, { months: { [TEAM_MONTH]: { [SHEET.k]: +el.dataset.v } } }); return;
    case 'goalStep': { const ks = GOALS().map(g => g.k), i = ks.indexOf(SHEET.k); SHEET = { ...SHEET, k: ks[(i + +el.dataset.d + ks.length) % ks.length] }; break; }
    case 'memberOpen': SHEET = { type: 'member', m: el.dataset.m }; break;
    case 'memberSave': {
      const name = val('mp-name');
      if (!name) { toast(L('Enter the member’s name.', 'Escribe el nombre del miembro.')); return; }
      const id = SHEET.m; SHEET = null;
      if (await save('members', id, { name, phone: val('mp-phone'), notes: document.getElementById('mp-notes')?.value || '' })) toast(L('Profile saved.', 'Perfil guardado.'));
      return;
    }
    case 'memberDelete':
      if (CONFIRM === SHEET.m) { const id = SHEET.m; SHEET = null; CONFIRM = null; if (await save('members', id, null, 'delete')) toast(L('Member removed.', 'Miembro quitado.')); return; }
      CONFIRM = SHEET.m; break;
    case 'teamSettings': SHEET = { type: 'team' }; break;
    case 'attTarget': SHEET = { ...SHEET, att: +el.dataset.n }; break;
    case 'teamSave': {
      const patch = { name: val('ts-name') };
      if (SHEET.att) patch.attTarget = SHEET.att;
      patch.leader = val('ts-leader');
      const tp = document.getElementById('ts-pending'); if (tp) patch.leaderPending = tp.checked;
      const id = VIEW_TEAM;
      SHEET = null;
      if (await save('teams', id, patch)) toast(L('Team saved.', 'Equipo guardado.'));
      return;
    }
    case 'teamDelete': {
      const key = 't-' + VIEW_TEAM;
      if (CONFIRM !== key) { CONFIRM = key; break; }
      const id = VIEW_TEAM; SHEET = null; CONFIRM = null; location.hash = 'teams';
      if (await save('teams', id, null, 'delete')) { await refresh(); toast(L('Team removed.', 'Equipo quitado.')); }
      return;
    }
    case 'addTeamOpen': SHEET = { type: 'addTeam' }; break;
    case 'teamAdd': {
      const leader = val('nt-leader'), bid = TEAMS_BRANCH || BRANCHES()[0]?.id;
      let groupId = document.getElementById('nt-group')?.value || '__new';
      if (groupId === '__new' && !val('nt-newgroup')) { toast(L('Write the new group’s name.', 'Escribe el nombre del grupo nuevo.')); return; }
      BUSY = true; render();
      if (groupId === '__new') {
        groupId = uid('g');
        const order = groupsOfBranch(bid).reduce((a, g) => Math.max(a, g.order ?? 0), -1) + 1;
        if (!await save('groups', groupId, { branchId: bid, name: val('nt-newgroup'), leader: '', order, future: false }, 'set')) { BUSY = false; render(); return; }
      }
      const num = TEAMS().filter(t => t.groupId === groupId).reduce((a, t) => Math.max(a, t.num || 0), 0) + 1, id = uid('t');
      const ok = await save('teams', id, { branchId: bid, groupId, name: '', num, note: '', leader, fruitGoal: 0, attTarget: 4, fruit: {} }, 'set');
      if (ok) toast(L(`Team ${num} added.`, `Equipo ${num} agregado.`));
      BUSY = false; SHEET = null; render(); return;
    }
    case 'pickTeamsBranch': TEAMS_BRANCH = el.dataset.b; break;
    case 'groupSettings': SHEET = { type: 'group', g: el.dataset.g }; break;
    case 'groupSave': {
      const id = SHEET.g, name = val('gs-name'), gp = document.getElementById('gs-pending');
      if (!name) { toast(L('Write the group’s name.', 'Escribe el nombre del grupo.')); return; }
      SHEET = null;
      if (await save('groups', id, { name, leader: val('gs-leader'), fruitGoal: Math.max(0, Math.round(+val('gs-fruit') || 0)), future: !!document.getElementById('gs-future')?.checked, ...(gp ? { leaderPending: gp.checked } : {}) })) toast(L('Group saved.', 'Grupo guardado.'));
      return;
    }
    case 'groupDelete': {
      const key = 'g-' + SHEET.g;
      if (CONFIRM !== key) { CONFIRM = key; break; }
      const id = SHEET.g; SHEET = null; CONFIRM = null;
      if (await save('groups', id, null, 'delete')) { await refresh(); toast(L('Group removed.', 'Grupo quitado.')); }
      return;
    }
    case 'importApply': {
      const mode = el.dataset.mode;
      if (mode === 'replace' && CONFIRM !== 'replace') { CONFIRM = 'replace'; break; }
      CONFIRM = null; BUSY = true; render();
      try {
        const out = await api('POST', '/api/import-excel', { file: SHEET.file, mode });
        await refresh(); SHEET = null;
        const st = out.stats;
        toast(L(`Imported: ${st.groupsAdded} groups, ${st.teamsAdded} teams and ${st.membersAdded} people added.`, `Importado: ${st.groupsAdded} grupos, ${st.teamsAdded} equipos y ${st.membersAdded} personas agregadas.`));
        location.hash = 'teams';
      } catch (x) { toast(x.message); }
      BUSY = false; break;
    }
    case 'branchDelete': {
      const key = 'b-' + el.dataset.b;
      if (CONFIRM !== key) { CONFIRM = key; break; }
      CONFIRM = null; if (await save('branches', el.dataset.b, null, 'delete')) toast(L('Branch removed.', 'Sucursal quitada.'));
      return;
    }
    case 'loadExample': case 'startEmpty': {
      const key = act === 'loadExample' ? 'example' : 'empty';
      if (CONFIRM !== key) { CONFIRM = key; break; }
      CONFIRM = null;
      try { await api('POST', '/api/example', { empty: key === 'empty' }); await refresh(); toast(key === 'empty' ? L('Everything was erased.', 'Se borró todo.') : L('Example data loaded.', 'Datos de ejemplo cargados.')); }
      catch (x) { toast(x.message); }
      break;
    }
    case 'fruitInc': case 'fruitDec': {
      const t = S.teams[VIEW_TEAM]; const cur = (t.fruit || {})[TEAM_MONTH] || 0;
      const next = act === 'fruitInc' ? cur + 1 : Math.max(0, cur - 1);
      if (next !== cur && await save('teams', VIEW_TEAM, { fruit: { [TEAM_MONTH]: next } }) && act === 'fruitInc') toast(L('Praise God! Fruit added.', '¡Gloria a Dios! Fruto agregado.'));
      return;
    }
    case 'overlay': case 'close': SHEET = null; break;
    default: return;
  }
  render();
});

app.addEventListener('change', async e => {
  const el = e.target, act = el.dataset.act;
  if (act === 'labelMember') {
    if (SHEET?.type !== 'team') return;
    SHEET.labelMember = el.value; render();
  }
  else if (act === 'memberLabel') {
    const m = S.members[el.dataset.m], label = el.dataset.label;
    if (SHEET?.type !== 'team' || SHEET.labelsBusy || !m || m.teamId !== VIEW_TEAM || !MEMBER_LABELS().some(l => l.id === label)) return;
    const labels = (m.labels || []).filter(l => l !== label);
    if (el.checked) labels.push(label);
    const currentSheet = SHEET;
    currentSheet.labelsBusy = true;
    await save('members', el.dataset.m, { labels });
    currentSheet.labelsBusy = false;
    render();
  }
  else if (act === 'repMonth') { REPORT = { ...REPORT, month: el.value, draft: {} }; render(); }
  else if (act === 'groupFruitGoal') save('groups', el.dataset.g, { fruitGoal: Math.max(0, Math.round(+el.value || 0)) });
  else if (act === 'branchName') { const name = el.value.trim(); if (name && name !== S.branches[el.dataset.b]?.name) save('branches', el.dataset.b, { name }); else render(); }
  else if (act === 'excelPick') {
    const file = el.files && el.files[0]; if (!file) return;
    el.value = '';
    if (file.size > 20e6) { toast(L('That file is too big (over 20 MB).', 'Ese archivo es muy grande (más de 20 MB).')); return; }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      const b64 = btoa(bin);
      const preview = await api('POST', '/api/import-excel', { file: b64, mode: 'preview' });
      SHEET = { type: 'import', file: b64, fileName: file.name, preview }; render();
    } catch (x) { toast(x.message); }
  }
  else if (act === 'restore') {
    const file = el.files && el.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      await api('POST', '/api/import', { branches: data.branches, groups: data.groups || {}, teams: data.teams, members: data.members });
      await refresh(); toast(L('Backup restored.', 'Copia restaurada.'));
    } catch (x) { toast(x instanceof SyntaxError ? L('That file isn’t a Church Status backup.', 'Ese archivo no es una copia de Church Status.') : x.message); }
    el.value = '';
  }
});

app.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.act === 'draft') REPORT.draft[el.id] = el.value;
  if (el.id === 'code-in') {
    CODE_IN = el.value.replace(/\D/g, '').slice(0, 8); el.value = CODE_IN; AUTH_ERR = '';
    const ok = document.querySelector('.keys .ok'); if (ok) ok.disabled = CODE_IN.length < 4;
    const err = document.getElementById('code-err'); if (err) err.textContent = '';
  }
});

app.addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.target.dataset.form;
  if (form === 'login') {
    const inp = document.getElementById('code-in');
    if (inp) CODE_IN = inp.value.replace(/\D/g, '').slice(0, 8);
    return enterCode();
  }
  if (form === 'addMember') {
    const inp = document.getElementById('new-member'), name = inp.value.trim();
    if (!name) { toast(L('Enter the member’s name.', 'Escribe el nombre del miembro.')); return; }
    if (teamMembers(VIEW_TEAM).some(m => m.name.toLowerCase() === name.toLowerCase())) { toast(L('That person is already on the list.', 'Esa persona ya está en la lista.')); return; }
    inp.value = ''; ADDING = false; SAVE_STATE = '';
    if (await save('members', uid('m'), { teamId: VIEW_TEAM, name, months: {} }, 'set')) toast(L(`${name} added.`, `${name} se agregó a la lista.`));
  }
  if (form === 'addBranch') {
    const inp = document.getElementById('new-branch'), name = inp.value.trim();
    if (!name) return;
    let id = slug(name); while (S.branches[id]) id = slug(name) + '-' + Math.random().toString(36).slice(2, 5);
    const order = BRANCHES().reduce((a, b) => Math.max(a, b.order ?? 0), -1) + 1;
    inp.value = '';
    if (await save('branches', id, { name, order, hasTeams: false, goals: { simple: 0, mean: 0, att: 0, tithe: 0, fruit: 0 }, months: {} }, 'set')) toast(L('Branch added.', 'Sucursal agregada.'));
  }
  if (form === 'leaderCode') {
    const code = val('lc-new');
    if (!/^\d{6,8}$/.test(code)) { toast(L('The leaders’ code needs 6 to 8 digits.', 'El código de los líderes necesita de 6 a 8 dígitos.')); return; }
    try { await api('POST', '/api/codes/leader', { code }); document.getElementById('lc-new').value = ''; await refresh(); toast(L('Leaders’ code saved. Share it with the leaders.', 'Código guardado. Compártelo con los líderes.')); }
    catch (x) { toast(x.message); }
  }
  if (form === 'mainCode') {
    const a = val('mc-new'), b = val('mc-new2');
    if (!/^\d{4,8}$/.test(a)) { toast(L('The code needs 4 to 8 digits.', 'El código necesita de 4 a 8 dígitos.')); return; }
    if (a !== b) { toast(L('The two codes don’t match.', 'Los dos códigos no coinciden.')); return; }
    try { await api('POST', '/api/codes/main', { code: a }); document.getElementById('mc-new').value = ''; document.getElementById('mc-new2').value = ''; toast(L('App code changed.', 'Código de la app cambiado.')); }
    catch (x) { toast(x.message); }
  }
});
app.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr[data-act]')) { e.preventDefault(); e.target.click(); }
  if (e.key === 'Escape' && SHEET) { SHEET = null; render(); }
});
window.addEventListener('hashchange', () => {
  SHEET = null; CODE_IN = ''; AUTH_ERR = ''; ADDING = false; SAVE_STATE = ''; TEAM_MONTH = CURRENT_MONTH;
  render(); window.scrollTo(0, 0);
  if (VIEW === 'team' && !isMain() && S.teams[VIEW_TEAM]) remember(VIEW_TEAM);
});
// Coming back to the app: catch up, and start over if a new month began while it was open.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || SCREEN !== 'app') return;
  if (monthKey(new Date()) !== CURRENT_MONTH) location.reload();
  else if (!ES || ES.readyState !== EventSource.OPEN) startLive();
  else refresh();
});

/* =====================================================================
   START
   ===================================================================== */
(async () => {
  try {
    await enter();
  } catch (e) {
    if (SCREEN === 'login') return;
    document.getElementById('app').innerHTML = `<div class="auth"><div class="card"><div class="h">${L('Can’t reach the Church Status server', 'No se puede conectar con el servidor de Church Status')}</div><div class="small">${esc(e.message)}</div><a class="btn" href="/">${L('Try again', 'Intentar de nuevo')}</a></div></div>`;
  }
})();
