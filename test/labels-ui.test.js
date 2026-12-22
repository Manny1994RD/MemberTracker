'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
function ui() {
  const handlers = {};
  const app = { addEventListener: (name, fn) => { handlers[name] = fn; } };
  const ctx = vm.createContext({ document: { getElementById: () => app }, window: { addEventListener() {} }, localStorage: { getItem() {} }, fetch: () => new Promise(() => {}) });
  for (const file of ['icons.js', 'app.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../public', file), 'utf8'), ctx);
  const run = code => vm.runInContext(code, ctx);
  run(`S.teams = { t1: { name: 'Team', num: 1, groupId: 'g1' } };
    S.members = { m1: { teamId: 't1', name: 'Ana <One>', tag: 'Ayudante/Tl', labels: ['pending', 'team-leader', 'group-leader'] }, m2: { teamId: 't2', name: 'Other' } };
    ACCESS = { main: false, teams: ['t1'], groups: [] }; VIEW_TEAM = 't1'; SHEET = { type: 'team' };`);
  return { run, handlers };
}

test('pending badges are blue and member badges can wrap on narrow screens', () => {
  const css = fs.readFileSync(path.join(__dirname, '../public/styles.css'), 'utf8');
  assert.match(css, /\.member-label\.pending\s*\{[^}]*color:\s*#1d4ed8[^}]*background:\s*#dbeafe/s);
  assert.match(css, /\.who\[data-act="memberOpen"\]\s*\{[^}]*flex-wrap:\s*wrap/s);
});

test('team settings select only own members and save independent label toggles', async () => {
  const { run, handlers } = ui();
  let html = run('sheet()');
  assert.match(html, /data-act="labelMember"/);
  assert.match(html, /value="m1"/);
  assert.doesNotMatch(html, /value="m2"/);
  assert.match(html, /No otorgan permisos/);
  run('render = () => {};');
  await handlers.change({ target: { dataset: { act: 'labelMember' }, value: 'm1' } });
  html = run('sheet()');
  assert.equal((html.match(/data-act="memberLabel"/g) || []).length, 3);
  assert.equal((html.match(/data-act="memberLabel"[^>]+checked/g) || []).length, 3);
  run(`globalThis.writes = []; save = async (col, id, data) => { writes.push({col, id, data}); S[col][id] = deepMerge(S[col][id], data); return true; };`);
  const change = (label, checked, m = 'm1') => handlers.change({ target: { dataset: { act: 'memberLabel', m, label }, checked } });
  await change('pending', false);
  assert.deepEqual(JSON.parse(run('JSON.stringify(writes[0])')), { col: 'members', id: 'm1', data: { labels: ['team-leader', 'group-leader'] } });
  await change('pending', true);
  assert.equal(run('S.members.m1.labels.length'), 3);
  assert.equal(run('S.members.m1.tag'), 'Ayudante/Tl');
  await change('pending', true, 'm2');
  assert.equal(run('writes.length'), 2);
  run('ACCESS = { main: true, teams: [], groups: [] }');
  await change('pending', false);
  assert.equal(run('writes.length'), 2);
  assert.doesNotMatch(run('sheet()'), /data-act="memberLabel"|data-act="labelMember"/);
});

test('failed label saves roll back and re-enable controls', async () => {
  const { run, handlers } = ui();
  run(`render = () => {}; toast = () => {}; fetch = async () => ({ ok: false, status: 403, json: async () => ({error: 'Denied'}) });`);
  await handlers.change({ target: { dataset: { act: 'memberLabel', m: 'm1', label: 'pending' }, checked: false } });
  assert.equal(run('S.members.m1.labels.includes("pending")'), true);
  assert.equal(run('SHEET.labelsBusy'), false);
  assert.equal(run('S.members.m1.tag'), 'Ayudante/Tl');
});

test('desktop and mobile show separate translated labels without changing imported tag', () => {
  const { run } = ui();
  for (const [lang, names] of [['es', ['Pendiente', 'Líder de Equipo', 'Líder de Grupo']], ['en', ['Pending', 'Team Leader', 'Group Leader']]]) {
    run(`LANG = '${lang}'`);
    const html = run('viewTeam()');
    for (const part of [html.split('<div class="mcards">')[0], html.split('<div class="mcards">')[1]]) {
      for (const name of names) assert.ok(part.includes(name), name);
      assert.ok(part.includes('Ayudante/Tl'));
      assert.ok(part.includes('Ana &lt;One&gt;'));
      assert.match(part, /class="tag member-label pending"/);
    }
  }
  run('delete S.members.m1.labels');
  assert.doesNotThrow(() => run('viewTeam()'));
});
