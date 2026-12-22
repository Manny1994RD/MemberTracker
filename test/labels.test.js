'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { clean, BadRequest } = require('../server/data');

test('labels accept only a bounded array of distinct allowlisted values', () => {
  for (const labels of ['pending', null, {}, [1], ['admin'], ['Pendiente'], ['pending', 'pending'], ['pending', 'team-leader', 'group-leader', 'pending']]) {
    assert.throws(() => clean('members', { labels }, true), BadRequest, JSON.stringify(labels));
  }
  assert.deepEqual(clean('members', { labels: [] }, true), { labels: [] });
  assert.deepEqual(clean('members', { name: 'Legacy', teamId: 't1', tag: 'Tl' }, false), { name: 'Legacy', teamId: 't1', tag: 'Tl' });
});
