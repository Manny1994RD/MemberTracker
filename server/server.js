'use strict';
// Church Status server: JSON API, live updates (Server-Sent Events) and the web app.
// No outside packages: Node's built-in HTTP server, crypto and SQLite.
//
// Who can do what:
//   - The leaders' code (one for everybody, set in Ajustes): sees the teams, checks off members' monthly
//     goals, adds a person to a team and counts the team's fruit. Phone numbers and notes are never sent.
//   - The app code (default 1925): everything else — reports, settings, imports, editing and removing.
process.removeAllListeners('warning');
process.on('warning', w => { if (w.name !== 'ExperimentalWarning') console.warn(w); });

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { openDatabase } = require('./db');
const { COLS, ID, BadRequest, clean, merge, denyReason, forViewer, emptyData, exampleData, isPlainObject } = require('./data');
const { translate } = require('./i18n');
const { readXlsx, parseDirectory, norm } = require('./excel');

const VERSION = require('../package.json').version;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const SESSION_DAYS = 30;
const LEADER_DAYS = 400; // leaders type the code once; it renews each time they use the app
const COOKIE = 'cs_session';
const CODE = { min: 4, max: 8 };
const LEADER_CODE_MIN = 6; // shared by many people on an open address, so it has to be hard to guess

/* ---------------- helpers ---------------- */
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const fail = (status, message) => Object.assign(new Error(message), { status });

function checkCode(code) {
  if (typeof code !== 'string' || !/^\d+$/.test(code)) throw new BadRequest('The code can only have numbers.');
  if (code.length < CODE.min || code.length > CODE.max) throw new BadRequest(`The code needs ${CODE.min} to ${CODE.max} digits.`);
}
function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(data);
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new BadRequest('The request is too large.'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new BadRequest('The request body isn’t valid JSON.')); }
    });
    req.on('error', reject);
  });
}
function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

/* ---------------- app ---------------- */
function createApp({ dbFile, secureCookies = false, mainCode = '1925', log = console.log } = {}) {
  const db = openDatabase(dbFile);
  const clients = new Set();
  const attempts = new Map();
  let failedAll = { n: 0, reset: Date.now() + 15 * 60e3 };

  // The codes are stored as a keyed hash (HMAC-SHA256 with a random secret kept in the database).
  let secret = db.getSetting('code_secret');
  if (!secret) { secret = crypto.randomBytes(32).toString('hex'); db.putSetting('code_secret', secret); }
  const codeHash = code => crypto.createHmac('sha256', secret).update(String(code)).digest('hex');
  if (!db.getSetting('main_code')) { checkCode(mainCode); db.putSetting('main_code', codeHash(mainCode)); }
  if (db.isEmpty() && !db.getSetting('seeded')) { seed(emptyData()); db.putSetting('seeded', '1'); }

  /* sessions */
  // Changing the leaders' code ends every session opened with the old one.
  const isValid = s => !!s && s.expires >= Date.now() && (s.main || (!!s.code && s.code === db.getSetting('leader_code')));
  function getSession(req) {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (!token) return null;
    const s = db.session(sha256(token));
    return isValid(s) ? s : null;
  }
  function setCookie(res, token, days) {
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${days * 86400}${secureCookies ? '; Secure' : ''}`);
  }
  function startSession(res, s) {
    const token = crypto.randomBytes(32).toString('base64url'), days = s.main ? SESSION_DAYS : LEADER_DAYS;
    db.insertSession(sha256(token), s, Date.now() + days * 864e5);
    db.purgeSessions();
    setCookie(res, token, days);
  }
  function renewLeader(req, res, s) {
    if (s.main || s.expires > Date.now() + (LEADER_DAYS - 7) * 864e5) return;
    db.extendSession(s.tokenHash, Date.now() + LEADER_DAYS * 864e5);
    setCookie(res, parseCookies(req.headers.cookie)[COOKIE], LEADER_DAYS);
  }

  /* guessing limit for codes */
  function checkAttempts(req) {
    // Behind Tailscale (or another proxy) every phone has the same address; the proxy adds the real one last.
    const ip = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress || 'x', now = Date.now();
    const a = attempts.get(ip) || { n: 0, reset: now + 15 * 60e3 };
    if (now > a.reset) { a.n = 0; a.reset = now + 15 * 60e3; }
    if (now > failedAll.reset) failedAll = { n: 0, reset: now + 15 * 60e3 };
    if (a.n >= 8 || failedAll.n >= 40) throw fail(429, 'Too many wrong codes. Wait 15 minutes and try again.');
    return {
      async wrong() { a.n++; attempts.set(ip, a); failedAll.n++; await new Promise(r => setTimeout(r, 400)); throw fail(401, 'That code isn’t right.'); },
      ok() { attempts.delete(ip); },
    };
  }

  /* what each viewer may read */
  function visibleData(main) {
    const out = {};
    for (const col of COLS) {
      out[col] = db.docs(col);
      if (!main) for (const id of Object.keys(out[col])) out[col][id] = forViewer(main, col, out[col][id]);
    }
    return out;
  }

  /* live updates */
  function eachClient(fn) {
    for (const c of clients) {
      // An ended session is closed; the page then asks for the code.
      const s = db.session(c.tokenHash);
      if (!isValid(s)) { c.res.end(); clients.delete(c); continue; }
      fn(c, s.main);
    }
  }
  function broadcast(col, id, data) {
    eachClient((c, main) => c.res.write(`event: doc\ndata: ${JSON.stringify({ col, id, data: data && forViewer(main, col, data) })}\n\n`));
  }
  function broadcastReload() { eachClient(c => c.res.write('event: reload\ndata: {}\n\n')); }
  setInterval(() => { for (const c of clients) c.res.write(': ping\n\n'); }, 25000).unref();

  function writeDoc(main, col, id, op, data) {
    if (!COLS.includes(col)) throw new BadRequest('Unknown record type.');
    if (!ID.test(id)) throw new BadRequest('Invalid record id.');
    if (!['set', 'update', 'delete'].includes(op)) throw new BadRequest('Unknown operation.');
    const existing = db.doc(col, id);
    if (op === 'delete') {
      if (!existing) return null;
      const reason = denyReason(main, col, op, existing, null);
      if (reason) throw fail(403, reason);
      db.transaction(() => {
        db.deleteDoc(col, id);
        const dropTeam = tid => {
          const t = db.doc('teams', tid);
          for (const [mid, m] of Object.entries(db.docs('members'))) if (m.teamId === tid) { db.deleteDoc('members', mid); broadcast('members', mid, null); }
          if (t && tid !== id) { db.deleteDoc('teams', tid); broadcast('teams', tid, null); }
        };
        const dropGroup = gid => {
          const g = db.doc('groups', gid);
          for (const [tid, t] of Object.entries(db.docs('teams'))) if (t.groupId === gid) dropTeam(tid);
          if (g && gid !== id) { db.deleteDoc('groups', gid); broadcast('groups', gid, null); }
        };
        if (col === 'teams') dropTeam(id);
        if (col === 'groups') dropGroup(id);
        if (col === 'branches') {
          for (const [gid, g] of Object.entries(db.docs('groups'))) if (g.branchId === id) dropGroup(gid);
          for (const [tid, t] of Object.entries(db.docs('teams'))) if (t.branchId === id) dropTeam(tid);
        }
      });
      broadcast(col, id, null);
      return null;
    }
    const cleaned = clean(col, data, op === 'update');
    if (op === 'update' && !existing) throw Object.assign(new BadRequest('That record no longer exists.'), { status: 404 });
    const next = op === 'set' ? cleaned : merge(existing, cleaned);
    // Only the change is checked in full, so an older record with extra fields can still be updated.
    if (col !== 'teams' && !next.name) throw new BadRequest('name is required');
    const reason = denyReason(main, col, op, existing, cleaned);
    if (reason) throw fail(403, reason);
    if (col === 'members' && !db.doc('teams', next.teamId)) throw fail(404, 'That team doesn’t exist.');
    if (col === 'branches' && next.hasTeams && !existing?.hasTeams) {
      // Only one branch reports through teams.
      for (const [bid, b] of Object.entries(db.docs('branches'))) if (bid !== id && b.hasTeams) { const nb = { ...b, hasTeams: false }; db.putDoc('branches', bid, nb); broadcast('branches', bid, nb); }
    }
    db.putDoc(col, id, next);
    broadcast(col, id, next);
    return forViewer(main, col, next);
  }

  function seed(data) {
    db.transaction(() => {
      for (const col of COLS) { db.deleteCol(col); for (const [id, doc] of Object.entries(data[col])) db.putDoc(col, id, doc); }
    });
  }
  function replaceAll(data) {
    if (data.groups === undefined) data = { ...data, groups: {} };
    for (const col of COLS) if (!isPlainObject(data[col])) throw new BadRequest(`The backup is missing "${col}".`);
    const cleaned = {};
    for (const col of COLS) {
      cleaned[col] = {};
      for (const [id, doc] of Object.entries(data[col])) {
        if (!ID.test(id)) throw new BadRequest(`Invalid id "${id}" in ${col}.`);
        cleaned[col][id] = clean(col, doc, false);
      }
    }
    db.transaction(() => {
      for (const col of COLS) { db.deleteCol(col); for (const [id, doc] of Object.entries(cleaned[col])) db.putDoc(col, id, doc); }
    });
    broadcastReload();
  }

  /* Excel import: branches → groups → teams → members.
     mode "preview" only reads the file; "merge" adds and updates (keeps goals and anyone
     added in the app); "replace" first removes all groups, teams and members. */
  function importExcel(body) {
    if (typeof body.file !== 'string' || !body.file) throw new BadRequest('Choose an Excel file.');
    let parsed;
    try { parsed = parseDirectory(readXlsx(Buffer.from(body.file, 'base64'))); }
    catch (e) { throw new BadRequest('That file couldn’t be read as an Excel (.xlsx) file.'); }
    if (!parsed.branches.length) throw new BadRequest('No teams were found. Each team needs a heading like “EQUIPO 1”.');
    const mode = ['merge', 'replace'].includes(body.mode) ? body.mode : 'preview';
    const summary = parsed.branches.map(b => ({
      name: b.name, groups: b.groups.length, teams: b.groups.reduce((a, g) => a + g.teams.length, 0),
      members: b.groups.reduce((a, g) => a + g.teams.reduce((x, t) => x + t.members.length, 0), 0),
    }));
    if (mode === 'preview') return { summary, warnings: parsed.warnings, skipped: parsed.skipped };

    const stats = { branchesAdded: 0, groupsAdded: 0, teamsAdded: 0, membersAdded: 0, membersUpdated: 0 };
    db.transaction(() => {
      if (mode === 'replace') for (const col of ['groups', 'teams', 'members']) db.deleteCol(col);
      const branches = db.docs('branches'), groups = db.docs('groups'), teams = db.docs('teams'), members = db.docs('members');
      const used = new Set(Object.keys({ ...branches, ...groups, ...teams, ...members }));
      const newId = base => { let id = base.slice(0, 60), n = 2; while (used.has(id)) id = `${base.slice(0, 56)}-${n++}`; used.add(id); return id; };
      const slug = s => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
      let order = Object.values(branches).reduce((a, b) => Math.max(a, b.order ?? 0), -1);
      for (const b of parsed.branches) {
        let branchId = Object.keys(branches).find(id => norm(branches[id].name) === norm(b.name));
        if (!branchId) {
          branchId = newId(slug(b.name));
          branches[branchId] = { name: b.name, order: ++order, hasTeams: true, goals: { simple: 0, mean: 0, att: 0, tithe: 0, fruit: 0 }, months: {} };
          db.putDoc('branches', branchId, branches[branchId]); stats.branchesAdded++;
        }
        b.groups.forEach((g, gi) => {
          let groupId = Object.keys(groups).find(id => groups[id].branchId === branchId && norm(groups[id].name) === norm(g.name));
          if (!groupId) { groupId = newId(`${branchId}-g${gi + 1}`); stats.groupsAdded++; }
          groups[groupId] = { ...(groups[groupId] || {}), branchId, name: g.name, leader: groups[groupId]?.leader || g.leader, order: gi, future: !!g.future };
          db.putDoc('groups', groupId, clean('groups', groups[groupId], false));
          for (const t of g.teams) {
            let teamId = Object.keys(teams).find(id => teams[id].groupId === groupId && teams[id].num === t.num);
            const lead = t.members.find(m => m.leader);
            if (!teamId) {
              teamId = newId(`${groupId}-e${t.num}`); stats.teamsAdded++;
              teams[teamId] = { branchId, groupId, name: '', num: t.num, note: t.note, leader: lead ? lead.name : '', fruitGoal: 0, attTarget: 4, fruit: {} };
            } else {
              teams[teamId] = { ...teams[teamId], branchId, groupId, note: t.note || teams[teamId].note || '', leader: teams[teamId].leader || (lead ? lead.name : '') };
            }
            db.putDoc('teams', teamId, clean('teams', teams[teamId], false));
            for (const m of t.members) {
              const existing = Object.keys(members).find(id => members[id].teamId === teamId && norm(members[id].name) === norm(m.name));
              if (existing) {
                if (m.tag && members[existing].tag !== m.tag) { members[existing] = { ...members[existing], tag: m.tag }; db.putDoc('members', existing, members[existing]); stats.membersUpdated++; }
              } else {
                const mid = newId(`m-${teamId}-${slug(m.name)}`.slice(0, 60));
                members[mid] = { teamId, name: m.name, tag: m.tag, phone: '', notes: '', months: {} };
                db.putDoc('members', mid, clean('members', members[mid], false)); stats.membersAdded++;
              }
            }
          }
        });
      }
    });
    broadcastReload();
    log(`Excel import (${mode}): ${JSON.stringify(stats)}`);
    return { summary, warnings: parsed.warnings, skipped: parsed.skipped, stats };
  }

  /* routes */
  const routes = [];
  const route = (method, pattern, handler, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, ...opts });

  route('GET', '/api/status', () => ({ version: VERSION }), { auth: false });

  // One screen for both codes: the app code opens everything, the leaders' code opens the checklists.
  route('POST', '/api/login', async ({ req, body, res }) => {
    const guard = checkAttempts(req);
    const h = typeof body.code === 'string' && /^\d{4,8}$/.test(body.code) ? codeHash(body.code) : null;
    const main = !!h && h === db.getSetting('main_code'), leader = !!h && h === db.getSetting('leader_code');
    if (!main && !leader) await guard.wrong();
    guard.ok();
    startSession(res, main ? { main } : { main, code: h });
    return { access: { main } };
  }, { auth: false });

  route('POST', '/api/logout', ({ req, res }) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) db.deleteSession(sha256(token));
    res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureCookies ? '; Secure' : ''}`);
    return { ok: true };
  }, { auth: false });

  route('GET', '/api/data', ({ session, req, res }) => {
    renewLeader(req, res, session);
    return { access: { main: session.main, leaderCode: session.main ? !!db.getSetting('leader_code') : undefined }, ...visibleData(session.main) };
  });
  route('POST', '/api/docs/:col/:id', ({ session, params, body }) => ({ data: writeDoc(session.main, params.col, params.id, body.op, body.data) }));

  route('POST', '/api/codes/main', ({ body }) => {
    checkCode(body.code);
    if (codeHash(body.code) === db.getSetting('leader_code')) throw fail(409, 'The two codes must be different.');
    db.putSetting('main_code', codeHash(body.code));
    return { ok: true };
  }, { main: true });
  route('POST', '/api/codes/leader', ({ body }) => {
    checkCode(body.code);
    if (body.code.length < LEADER_CODE_MIN) throw new BadRequest('The leaders’ code needs 6 to 8 digits.');
    if (codeHash(body.code) === db.getSetting('main_code')) throw fail(409, 'The two codes must be different.');
    db.putSetting('leader_code', codeHash(body.code));
    eachClient(() => {}); // closes the screens opened with the old code
    return { ok: true };
  }, { main: true });

  route('GET', '/api/export', ({ res }) => {
    const data = { app: 'church-status', version: VERSION, exportedAt: new Date().toISOString(), branches: db.docs('branches'), groups: db.docs('groups'), teams: db.docs('teams'), members: db.docs('members') };
    send(res, 200, JSON.stringify(data, null, 2), { 'Content-Disposition': `attachment; filename="church-status-backup-${new Date().toISOString().slice(0, 10)}.json"` });
  }, { main: true, raw: true });
  route('POST', '/api/import', ({ body }) => { replaceAll(body); return { ok: true }; }, { main: true, limit: 20e6 });
  route('POST', '/api/import-excel', ({ body }) => importExcel(body), { main: true, limit: 30e6 });
  route('POST', '/api/example', ({ body }) => {
    seed(body.empty ? emptyData() : exampleData());
    broadcastReload();
    return { ok: true };
  }, { main: true });

  route('GET', '/api/events', ({ session, req, res }) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    const client = { res, tokenHash: session.tokenHash };
    clients.add(client);
    req.on('close', () => clients.delete(client));
  }, { raw: true });

  async function handleApi(req, res, url) {
    const found = routes.find(r => r.method === req.method && r.re.test(url.pathname));
    if (!found) return send(res, 404, { error: 'Not found.' });
    try {
      // Basic protection against cross-site requests: writes must be JSON from this site.
      if (req.method !== 'GET') {
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) throw fail(403, 'Cross-site request blocked.');
        if (!String(req.headers['content-type'] || '').includes('application/json')) throw fail(415, 'Send JSON.');
      }
      const session = getSession(req);
      if (found.auth !== false && !session) throw fail(401, 'Please enter the code.');
      if (found.main && !session.main) throw fail(403, 'This needs the app code.');
      const body = req.method === 'GET' ? {} : await readBody(req, found.limit || 1e6);
      const params = Object.fromEntries(Object.entries(url.pathname.match(found.re).groups || {}).map(([k, v]) => [k, decodeURIComponent(v)]));
      const out = await found.handler({ req, res, session, body, params, url });
      if (!found.raw) send(res, 200, out);
    } catch (e) {
      const status = e.status || (e instanceof BadRequest ? 400 : 500);
      if (status === 500) log('Error:', e);
      if (!res.headersSent) send(res, status, { error: translate(status === 500 ? 'Something went wrong on the server.' : e.message, req.headers['x-lang']) });
    }
  }

  function serveStatic(req, res, url) {
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || !path.extname(rel)) rel = '/index.html';
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      const ext = path.extname(file);
      // Phones check for a new version every time, so an update never mixes old and new files.
      const etag = `"${sha256(buf).slice(0, 20)}"`;
      const headers = { 'Cache-Control': 'no-cache', ETag: etag, ...SECURITY_HEADERS };
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', ...headers });
      res.end(buf);
    });
  }

  const server = http.createServer((req, res) => {
    // A malformed address gets an error page; it must never stop the server.
    let url;
    try { url = new URL(req.url, 'http://localhost'); decodeURIComponent(url.pathname); }
    catch { return send(res, 400, { error: 'Bad address.' }); }
    if (url.pathname === '/healthz') return send(res, 200, { ok: true });
    if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    serveStatic(req, res, url);
  });
  server.on('close', () => db.close());
  return { server };
}

module.exports = { createApp };

if (require.main === module) {
  const port = +(process.env.PORT || 8080);
  const dbFile = process.env.DB_FILE || path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'church-status.db');
  const { server } = createApp({ dbFile, secureCookies: process.env.SECURE_COOKIES === 'true', mainCode: process.env.APP_CODE || '1925' });
  server.listen(port, () => console.log(`Church Status ${VERSION} running on http://localhost:${port} (data: ${dbFile})`));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
