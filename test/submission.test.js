import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTestServer } from './helpers.js';
import { openDb, migrate } from '../server/db.js';

// Concurrent submissions using separate database connections.
test('duplicate submissions create one lead and one email', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-'));
  const dbPath = join(dir, 'test.db');

  let a;
  let b;

  t.after(async () => {
    if (a) await a.close();
    if (b) await b.close();
    rmSync(dir, { recursive: true, force: true });
  });

  a = await startTestServer({ dbPath });
  b = await startTestServer({ dbPath });

  const body = {
    name: 'Test Lead',
    email: 'test@example.com',
    message: 'Testing retries',
    submission_id: 'same-submission'
  };

  function submit(api, payload = body) {
    return api.request('/api/leads', {
      method: 'POST',
      body: payload
    });
  }

  const responses = await Promise.all([
    submit(a),
    submit(b)
  ]);

  assert.equal(
    a.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n,
    1
  );

  assert.equal(
    a.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n,
    1
  );

  assert.equal(responses[0].body.id, responses[1].body.id);

  assert.deepEqual(
    responses.map(r => r.status).sort(),
    [200, 201]
  );

  // A later retry must return the original lead.
  const retry = await submit(b);

  assert.equal(retry.status, 200);
  assert.equal(retry.body.id, responses[0].body.id);

  assert.equal(
    a.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n,
    1
  );
await b.close();
b = undefined;
b = await startTestServer({ dbPath });

const afterRestart = await submit(b);

assert.equal(afterRestart.status, 200);
assert.equal(afterRestart.body.id, responses[0].body.id);

assert.equal(
  a.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n,
  1
);

assert.equal(
  a.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n,
  1
);
  // Different submission IDs remain independent.
  const another = await submit(a, {
    ...body,
    submission_id: 'different-submission'
  });

  assert.equal(another.status, 201);

  assert.equal(
    a.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n,
    2
  );
});

// Existing databases may already contain duplicate submission IDs.
test('migration handles historical duplicate submission IDs', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-'));
  const db = openDb(':memory:');

  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const files = [
    '001_init.sql',
    '002_notes.sql',
    '003_notes_content.sql',
    '004_query_indexes.sql',
    '005_repair_notes_content.sql'
  ];

  for (const file of files) {
    cpSync(
      new URL(`../server/migrations/${file}`, import.meta.url),
      join(dir, file)
    );
  }

  migrate(db, dir);

  const insert = db.prepare(`
    INSERT INTO leads (name, email, message, submission_id)
    VALUES (?, ?, ?, ?)
  `);

  insert.run('First', 'test@example.com', 'Test', 'old-key');
  insert.run('Duplicate', 'test@example.com', 'Test', 'old-key');

  migrate(db);

  const rows = db.prepare(`
    SELECT id, submission_id FROM leads ORDER BY id
  `).all();

  // Preserve historical lead records.
  assert.equal(rows.length, 2);
  assert.equal(rows[0].submission_id, 'old-key');
  assert.equal(rows[1].submission_id, null);
  const audit = db.prepare(`
  SELECT lead_id, submission_id, canonical_lead_id
  FROM lead_submission_id_conflicts
`).get();

assert.equal(audit.lead_id, 2);
assert.equal(audit.submission_id, 'old-key');
assert.equal(audit.canonical_lead_id, 1);

  assert.throws(() => {
    insert.run('Retry', 'test@example.com', 'Test', 'old-key');
  }, /UNIQUE/);

  // Clients without submission IDs remain supported.
  insert.run('No key 1', 'test@example.com', 'Test', null);
  insert.run('No key 2', 'test@example.com', 'Test', null);

  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM leads').get().n,
    4
  );
});
test('same submission ID with different payload returns 409', async (t) => {
  const api = await startTestServer();

  t.after(api.close);

  const body = {
    name: 'Original Lead',
    email: 'test@example.com',
    message: 'First enquiry',
    submission_id: 'conflicting-id'
  };

  const first = await api.request('/api/leads', {
    method: 'POST',
    body
  });

  assert.equal(first.status, 201);

  const conflict = await api.request('/api/leads', {
    method: 'POST',
    body: {
      ...body,
      message: 'Different enquiry'
    }
  });

  assert.equal(conflict.status, 409);
    // Verify original lead remains unchanged.
  const original = api.db.prepare(
    'SELECT message FROM leads WHERE id = ?'
  ).get(first.body.id);

  assert.equal(original.message, 'First enquiry');

  // Verify identical retry returns original lead ID.
  const retry = await api.request('/api/leads', {
    method: 'POST',
    body
  });

  assert.equal(retry.status, 200);
  assert.equal(retry.body.id, first.body.id);

  assert.equal(
    api.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n,
    1
  );

  assert.equal(
    api.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n,
    1
  );
});