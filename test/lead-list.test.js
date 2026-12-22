import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, addUser } from './helpers.js';

for (const size of [10, 401]) {
  test(`lead list uses two queries for ${size} leads`, async (t) => {
    let queries = 0;

    const api = await startTestServer({
      onQuery: () => queries++
    });

    t.after(api.close);

    addUser(api.db, {
      id: 1,
      role: 'admin',
      team: 'sales'
    });

    const insert = api.db.prepare(`
      INSERT INTO leads (
        name, email, message, owner_id, created_at
      )
      VALUES (?, ?, ?, ?, ?)
    `);

    for (let i = 0; i < size; i++) {
      insert.run(
        `Lead ${i}`,
        `lead${i}@test.example`,
        'Test enquiry',
        i < Math.floor(size * 2 / 3) ? 1 : null,
        new Date(Date.UTC(2026, 11, 22, 0, 0, i)).toISOString()
      );
    }

    const addNote = api.db.prepare(`
      INSERT INTO notes (
        lead_id, author_id, body, content
      )
      VALUES (?, ?, ?, ?)
    `);

    addNote.run(1, 1, 'First note', 'First note');
    addNote.run(1, 1, 'Second note', 'Second note');

    const res = await api.request('/api/leads', {
      userId: 1
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.length, size);

    // Check that leads are sorted newest first.
    assert.equal(res.body[0].id, size);

    // Check that each lead appears only once.
    assert.equal(
      new Set(res.body.map(l => l.id)).size,
      size
    );

    // Check assigned owner and note count.
    const first = res.body.find(l => l.id === 1);

    assert.equal(first.owner_name, 'User 1');
    assert.equal(first.notes_count, 2);

    // Check unassigned owner and zero notes.
    const last = res.body.find(l => l.id === size);

    assert.equal(last.owner_name, null);
    assert.equal(last.notes_count, 0);

    // Authentication query + lead list query.
    assert.equal(queries, 2);
  });
}
test('optimized lead list preserves existing access rules', async (t) => {
  const api = await startTestServer();

  t.after(api.close);

  addUser(api.db, {
    id: 1, role: 'admin', team: 'sales'
  });

  addUser(api.db, {
    id: 2, role: 'member', team: 'sales'
  });

  const insert = api.db.prepare(`
    INSERT INTO leads (name, email, message, team, owner_id)
    VALUES (?, ?, ?, ?, ?)
  `);

  insert.run('Own Lead', 'a@test.example', 'Test', 'sales', 2);
  insert.run('Unassigned', 'b@test.example', 'Test', 'sales', null);
  insert.run('Other Owner', 'c@test.example', 'Test', 'sales', 1);
  insert.run('Accounts Lead', 'd@test.example', 'Test', 'accounts', null);

  const admin = await api.request('/api/leads', { userId: 1 });

  assert.equal(admin.status, 200);
  assert.equal(admin.body.length, 4);

  const member = await api.request('/api/leads', { userId: 2 });

  assert.equal(member.status, 200);
  assert.deepEqual(
    member.body.map(l => l.id).sort((a, b) => a - b),
    [1, 2]
  );

  const unauthorized = await api.request('/api/leads');

  assert.equal(unauthorized.status, 401);
});