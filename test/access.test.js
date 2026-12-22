import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';
import { leadScope } from '../server/lib/access.js';

async function setup(t) {
  const api = await startTestServer();

  t.after(api.close);

  addUser(api.db, { id: 1, role: 'admin', team: 'sales' });
  addUser(api.db, { id: 2, role: 'manager', team: 'sales' });
  addUser(api.db, { id: 3, role: 'manager', team: 'accounts' });
  addUser(api.db, { id: 4, role: 'member', team: 'sales' });

  const insert = api.db.prepare(`
    INSERT INTO leads (name, email, message, team, owner_id)
    VALUES (?, ?, ?, ?, ?)
  `);

  insert.run('Sales Member Lead', 'a@test.example', 'Test', 'sales', 4);
  insert.run('Sales Unassigned', 'b@test.example', 'Test', 'sales', null);
  insert.run('Sales Manager Lead', 'c@test.example', 'Test', 'sales', 2);
  insert.run('Accounts Lead', 'd@test.example', 'Test', 'accounts', 3);

  return api;
}

// Test 1: Lead list authorization
test('managers only see leads from their own team', async (t) => {
  const api = await setup(t);

  async function getIds(userId) {
    const res = await api.request('/api/leads', { userId });

    assert.equal(res.status, 200);

    return res.body.map(l => l.id).sort((a, b) => a - b);
  }

  assert.deepEqual(await getIds(2), [1, 2, 3]);
  assert.deepEqual(await getIds(3), [4]);

  // Existing administrator and member permissions.
  assert.deepEqual(await getIds(1), [1, 2, 3, 4]);
  assert.deepEqual(await getIds(4), [1, 2]);
});

// Test 2: Direct lead access
test('lead details enforce team and ownership restrictions', async (t) => {
  const api = await setup(t);

  const cases = [
    { userId: 1, leadId: 4, expected: 200 },
    { userId: 2, leadId: 1, expected: 200 },
    { userId: 2, leadId: 4, expected: 404 },
    { userId: 3, leadId: 1, expected: 404 },
    { userId: 4, leadId: 1, expected: 200 },
    { userId: 4, leadId: 2, expected: 200 },
    { userId: 4, leadId: 3, expected: 404 },
    { userId: 4, leadId: 4, expected: 404 }
  ];

  for (const { userId, leadId, expected } of cases) {
    const res = await api.request(`/api/leads/${leadId}`, {
      userId
    });

    assert.equal(res.status, expected);
  }
});

// Test 3: Unauthorized note creation
test('users cannot add notes to inaccessible leads', async (t) => {
  const api = await setup(t);

  const forbidden = [
    { userId: 2, leadId: 4 },
    { userId: 3, leadId: 1 },
    { userId: 4, leadId: 3 },
    { userId: 4, leadId: 4 }
  ];

  for (const { userId, leadId } of forbidden) {
    const res = await api.request(`/api/leads/${leadId}/notes`, {
      userId,
      method: 'POST',
      body: { text: 'Unauthorized note' }
    });

    assert.equal(res.status, 404);
  }

  assert.equal(
    api.db.prepare('SELECT COUNT(*) AS n FROM notes').get().n,
    0
  );

  // Authorized note creation should still work.
  const allowed = await api.request('/api/leads/1/notes', {
    userId: 2,
    method: 'POST',
    body: { text: 'Valid note' }
  });

  assert.equal(allowed.status, 201);
});
test('unknown roles are denied access by default', () => {
  assert.deepEqual(
    leadScope({ id: 5, role: 'unknown', team: 'sales' }),
    { where: '1 = 0', params: [] }
  );
});