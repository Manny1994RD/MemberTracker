'use strict';
// API tests: run with `npm test` (Node's built-in test runner).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server/server');

async function startServer() {
  const { server } = createApp({ dbFile: ':memory:', log: () => {} });
  await new Promise(r => server.listen(0, r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}
function client(base) {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    let data = null;
    try { data = await res.json(); } catch {}
    return { status: res.status, data };
  };
}

test('leaders’ code and app code', async t => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const main = client(base), leader = client(base);

  // Nothing without a code
  for (const path of ['/api/data', '/api/events', '/api/export']) assert.equal((await leader('GET', path)).status, 401, path);
  assert.equal((await leader('POST', '/api/docs/members/x', { op: 'set', data: { teamId: 't1', name: 'X', months: {} } })).status, 401);

  assert.equal((await main('POST', '/api/login', { code: '0000' })).status, 401);
  assert.deepEqual((await main('POST', '/api/login', { code: '1925' })).data.access, { main: true });
  assert.equal((await main('POST', '/api/example', {})).status, 200);
  let data = (await main('GET', '/api/data')).data;
  assert.deepEqual(data.access, { main: true, leaderCode: false });
  assert.equal(Object.keys(data.teams).length, 5);
  const id = Object.keys(data.members).find(k => data.members[k].teamId === 't3');
  assert.equal((await main('POST', `/api/docs/members/${id}`, { op: 'update', data: { phone: '809-555-0100', notes: 'Privado' } })).data.data.phone, '809-555-0100');

  // The app code holder chooses one code for all leaders
  assert.equal((await main('POST', '/api/codes/leader', { code: '1234' })).status, 400, 'too short');
  assert.equal((await main('POST', '/api/codes/leader', { code: '246810' })).status, 200);
  assert.equal((await main('POST', '/api/codes/main', { code: '246810' })).status, 409);
  assert.equal((await main('GET', '/api/data')).data.access.leaderCode, true);
  assert.deepEqual((await leader('POST', '/api/login', { code: '246810' })).data.access, { main: false });

  // Leaders see names and goals, never phone numbers or notes
  data = (await leader('GET', '/api/data')).data;
  assert.deepEqual(data.access, { main: false });
  assert.equal(Object.keys(data.members).length, 40);
  assert.ok(Object.values(data.members).every(m => m.name && !('phone' in m) && !('notes' in m)));

  // Leaders check goals, count fruit and add a person
  const checked = await leader('POST', `/api/docs/members/${id}`, { op: 'update', data: { months: { '2026-11': { pr: 2 } } } });
  assert.equal(checked.status, 200);
  assert.equal(checked.data.data.months['2026-11'].pr, 2);
  assert.ok(!('phone' in checked.data.data) && !('notes' in checked.data.data), 'the answer has no private fields');
  assert.equal((await leader('POST', '/api/docs/teams/t1', { op: 'update', data: { fruit: { '2026-11': 1 } } })).status, 200);
  assert.equal((await leader('POST', '/api/docs/members/new1', { op: 'set', data: { teamId: 't1', name: 'Nuevo', months: {} } })).status, 200);
  assert.equal((await leader('POST', '/api/docs/members/new2', { op: 'set', data: { teamId: 'nope', name: 'X', months: {} } })).status, 404);
  assert.equal((await main('GET', '/api/data')).data.members[id].phone, '809-555-0100', 'checking a goal keeps the phone');

  // Everything else needs the app code
  const denied = [
    ['members/' + id, { op: 'update', data: { name: 'Hacked' } }], ['members/' + id, { op: 'update', data: { phone: '1' } }], ['members/' + id, { op: 'update', data: { labels: ['pending'] } }],
    ['members/' + id, { op: 'update', data: { months: {}, teamId: 't1' } }], ['members/' + id, { op: 'delete' }],
    ['members/' + id, { op: 'set', data: { teamId: 't3', name: 'Overwritten', months: {} } }],
    ['teams/t1', { op: 'update', data: { name: 'Mine' } }], ['teams/t1', { op: 'update', data: { attTarget: 1 } }], ['teams/t1', { op: 'delete' }],
    ['teams/t9', { op: 'set', data: { branchId: 'santiago', groupId: 'g-ejemplo', num: 9 } }],
    ['groups/g-ejemplo', { op: 'update', data: { fruitGoal: 1 } }], ['branches/moca', { op: 'update', data: { goals: { simple: 1 } } }], ['branches/moca', { op: 'delete' }],
  ];
  for (const [path, body] of denied) assert.equal((await leader('POST', '/api/docs/' + path, body)).status, 403, `${body.op} ${path}`);
  for (const path of ['/api/import', '/api/import-excel', '/api/codes/main', '/api/codes/leader', '/api/example']) assert.equal((await leader('POST', path, { code: '4321' })).status, 403, path);
  assert.equal((await leader('GET', '/api/export')).status, 403);

  // App code: reports, teams and members
  const rep = await main('POST', '/api/docs/branches/moca', { op: 'update', data: { months: { '2026-11': { simple: 99 } }, goals: { simple: 900 } } });
  assert.equal(rep.data.data.months['2026-11'].simple, 99);
  assert.equal((await main('POST', '/api/docs/branches/moca', { op: 'update', data: { color: 'red' } })).status, 400);
  assert.equal((await main('POST', '/api/docs/teams/t1', { op: 'update', data: { name: 'Monte', attTarget: 3 } })).status, 200);
  assert.equal((await main('POST', '/api/docs/members/new1', { op: 'delete' })).status, 200);
  assert.equal((await main('POST', '/api/codes/main', { code: '12' })).status, 400);
  assert.equal((await main('POST', '/api/codes/main', { code: '2025' })).status, 200);
  assert.equal((await client(base)('POST', '/api/login', { code: '1925' })).status, 401);
  assert.equal((await client(base)('POST', '/api/login', { code: '2025' })).status, 200);

  // Backup round-trip; removing a team removes its members
  const exp = (await main('GET', '/api/export')).data;
  assert.equal(exp.app, 'church-status');
  assert.equal((await main('POST', '/api/import', { branches: exp.branches, groups: exp.groups, teams: exp.teams, members: exp.members })).status, 200);
  assert.equal((await main('POST', '/api/docs/teams/t2', { op: 'delete' })).status, 200);
  assert.ok(!Object.values((await main('GET', '/api/data')).data.members).some(m => m.teamId === 't2'));

  // Changing the leaders' code ends the old sessions; locking ends the administrator's
  assert.equal((await leader('GET', '/api/data')).status, 200);
  assert.equal((await main('POST', '/api/codes/leader', { code: '13579000' })).status, 200);
  assert.equal((await leader('GET', '/api/data')).status, 401);
  assert.equal((await leader('POST', '/api/login', { code: '246810' })).status, 401);
  assert.equal((await main('POST', '/api/logout', {})).status, 200);
  assert.equal((await main('GET', '/api/data')).status, 401);
});

test('live updates reach leaders without private fields', async t => {
  const { server, base } = await startServer();
  t.after(() => { server.closeAllConnections(); server.close(); });
  const main = client(base);
  await main('POST', '/api/login', { code: '1925' });
  await main('POST', '/api/example', {});
  await main('POST', '/api/codes/leader', { code: '246810' });
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"code":"246810"}' });
  const events = await fetch(base + '/api/events', { headers: { Cookie: login.headers.get('set-cookie').split(';')[0] } });
  const reader = events.body.pipeThrough(new TextDecoderStream()).getReader();
  await main('POST', '/api/docs/members/m01', { op: 'update', data: { name: 'Ana Nueva', phone: '809-555-0100', notes: 'Privado' } });
  let text = '';
  while (!text.includes('Ana Nueva')) text += (await reader.read()).value;
  assert.ok(!text.includes('809-555') && !text.includes('Privado'));
  // A new code closes screens that were opened with the old one
  await main('POST', '/api/codes/leader', { code: '975310' });
  while (!(await reader.read()).done);
});

test('opens a database from version 1 and keeps its data', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-'));
  const dbFile = path.join(dir, 'church-status.db');
  const old = new DatabaseSync(dbFile);
  old.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE team_codes (team_id TEXT PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE);
    CREATE TABLE access_sessions (token_hash TEXT PRIMARY KEY, main INTEGER NOT NULL DEFAULT 0, teams TEXT NOT NULL DEFAULT '[]', expires INTEGER NOT NULL, groups TEXT NOT NULL DEFAULT '[]');
    CREATE TABLE docs (col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (col, id));
    INSERT INTO team_codes VALUES ('g:g1', 'abc');
    INSERT INTO access_sessions VALUES ('${require('node:crypto').createHash('sha256').update('oldgroup').digest('hex')}', 0, '[]', 9999999999999, '["g1"]');
    INSERT INTO docs VALUES ('groups', 'g1', '{"branchId":"moca","name":"Adultas"}', 1), ('teams', 't1', '{"branchId":"moca","groupId":"g1","num":1}', 1),
      ('members', 'm1', '{"teamId":"t1","name":"Rosa","phone":"1","notes":"","labels":["pending"],"futureField":true,"months":{"2026-11":{"tithe":1}}}', 1);`);
  old.close();
  const { server } = createApp({ dbFile, log: () => {} });
  await new Promise(r => server.listen(0, r));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const c = client(`http://127.0.0.1:${server.address().port}`);
  const old1 = await fetch(`http://127.0.0.1:${server.address().port}/api/data`, { headers: { Cookie: 'cs_session=oldgroup' } });
  assert.equal(old1.status, 401, 'old group-code sessions no longer open the app');
  assert.equal((await c('POST', '/api/login', { code: '1925' })).status, 200);
  assert.equal((await c('GET', '/api/data')).data.members.m1.months['2026-11'].tithe, 1);
  assert.equal((await c('GET', '/api/data')).data.members.m1.phone, '1');
  // Labels, and fields this version doesn't know, are kept when a goal is checked
  const upd = await c('POST', '/api/docs/members/m1', { op: 'update', data: { months: { '2026-11': { edu: 1 } } } });
  assert.equal(upd.status, 200);
  assert.deepEqual([upd.data.data.labels, upd.data.data.futureField], [['pending'], true]);
  assert.equal((await c('POST', '/api/docs/members/m1', { op: 'update', data: { labels: ['team-leader'] } })).status, 200);
  assert.equal((await c('POST', '/api/docs/members/m1', { op: 'update', data: { labels: ['boss'] } })).status, 400);
  assert.equal((await c('POST', '/api/docs/members/m1', { op: 'update', data: { name: '' } })).status, 400);
});

test('a malformed address does not stop the server', async t => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  assert.equal((await fetch(base + '/%')).status, 400);
  assert.equal((await fetch(base + '/healthz')).status, 200);
  const js = await fetch(base + '/app.js');
  assert.equal(js.headers.get('cache-control'), 'no-cache');
  assert.equal((await fetch(base + '/app.js', { headers: { 'If-None-Match': js.headers.get('etag') } })).status, 304);
});

test('wrong codes are limited', async t => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const guesser = client(base);
  const codes = [];
  for (let i = 0; i < 9; i++) codes.push((await guesser('POST', '/api/login', { code: String(3000 + i) })).status);
  assert.deepEqual(codes.slice(0, 8), Array(8).fill(401));
  assert.equal(codes[8], 429);
  assert.equal((await guesser('POST', '/api/login', { code: '1925' })).status, 429);
});

test('behind a proxy, one phone’s wrong codes do not lock out the others', async t => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const login = (ip, code) => fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify({ code }) }).then(r => r.status);
  await Promise.all(Array.from({ length: 8 }, () => login('203.0.113.1', '000000')));
  assert.equal(await login('203.0.113.1', '1925'), 429);
  assert.equal(await login('203.0.113.2', '1925'), 200);
});

test('blocks cross-site writes and non-JSON posts', async t => {
  const { server, base } = await startServer();
  t.after(() => server.close());
  const r1 = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' });
  assert.equal(r1.status, 403);
  const r2 = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' });
  assert.equal(r2.status, 415);
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Church Status/);
  assert.equal((await fetch(base + '/../package.json')).status, 404);
});

test('Excel import', async t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { server, base } = await startServer();
  t.after(() => server.close());
  const main = client(base);
  await main('POST', '/api/login', { code: '1925' });
  const file = fs.readFileSync(path.join(__dirname, 'fixtures', 'directorio-ejemplo.xlsx')).toString('base64');

  // Preview changes nothing and reports what it found
  const pv = await main('POST', '/api/import-excel', { file, mode: 'preview' });
  assert.equal(pv.status, 200);
  assert.deepEqual(pv.data.summary.map(b => [b.name, b.groups, b.teams, b.members]), [['Santiago', 2, 5, 10], ['Moca', 1, 1, 1]]);
  assert.deepEqual(pv.data.skipped.sort(), ['Comités', 'Resumen General']);
  assert.ok(pv.data.warnings.some(w => /dos veces/.test(w)), 'duplicate name in one team is reported');
  assert.ok(pv.data.warnings.some(w => /se unieron al Equipo 1/.test(w)), 'a column without heading or count joins the team on its left');
  assert.equal(Object.keys((await main('GET', '/api/data')).data.teams).length, 0);
  assert.equal((await main('POST', '/api/import-excel', { file: 'bm90IGFuIGV4Y2Vs', mode: 'preview' })).status, 400);

  // Merge imports groups, teams, members, tags and team leaders
  const im = await main('POST', '/api/import-excel', { file, mode: 'merge' });
  assert.deepEqual(im.data.stats, { branchesAdded: 0, groupsAdded: 3, teamsAdded: 6, membersAdded: 11, membersUpdated: 0 });
  let d = (await main('GET', '/api/data')).data;
  const groups = Object.entries(d.groups);
  const ana = groups.find(([, g]) => g.name === 'Adultas · Ana Prueba');
  assert.equal(ana[1].leader, 'Ana Prueba');
  assert.ok(!groups.some(([, g]) => /futuro/i.test(g.name)), 'planned teams join their group, no separate future group');
  const anaTeams = Object.entries(d.teams).filter(([, tm]) => tm.groupId === ana[0]);
  assert.equal(anaTeams.length, 4, 'Equipo 4 from the planning columns is in the same group');
  assert.equal(anaTeams.find(([, tm]) => tm.num === 1)[1].leader, 'Rosa Uno');

  // Importing again adds nothing twice; people added in the app stay
  const team1 = anaTeams.find(([, tm]) => tm.num === 1)[0];
  const leader = client(base);
  await main('POST', '/api/codes/leader', { code: '246810' });
  await leader('POST', '/api/login', { code: '246810' });
  assert.equal((await leader('POST', '/api/docs/members/new-1', { op: 'set', data: { teamId: team1, name: 'Persona Nueva', months: {} } })).status, 200);
  // Fruit goals are set per group, with the app code only
  const fg = await main('POST', '/api/docs/groups/' + ana[0], { op: 'update', data: { fruitGoal: 6 } });
  assert.equal(fg.status, 200);
  assert.equal(fg.data.data.fruitGoal, 6);
  const again = await main('POST', '/api/import-excel', { file, mode: 'merge' });
  assert.deepEqual(again.data.stats, { branchesAdded: 0, groupsAdded: 0, teamsAdded: 0, membersAdded: 0, membersUpdated: 0 });
  d = (await main('GET', '/api/data')).data;
  assert.ok(Object.values(d.members).some(m => m.name === 'Persona Nueva'));

  // Replace starts over: app-added people are gone
  const rep = await main('POST', '/api/import-excel', { file, mode: 'replace' });
  assert.equal(rep.data.stats.membersAdded, 11);
  d = (await main('GET', '/api/data')).data;
  assert.ok(!Object.values(d.members).some(m => m.name === 'Persona Nueva'));

  // Removing a group removes its teams and members
  const g2 = Object.entries(d.groups).find(([, g]) => g.name === 'Adultas · Ana Prueba')[0];
  assert.equal((await main('POST', '/api/docs/groups/' + g2, { op: 'delete' })).status, 200);
  d = (await main('GET', '/api/data')).data;
  assert.ok(!Object.values(d.teams).some(tm => tm.groupId === g2));
});
