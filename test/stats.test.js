import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startTestServer } from './helpers.js';

const enquiry = {
  name: 'Test Lead',
  email: 'test@mail.example',
  message: 'Testing stats'
};

async function count(api) {
  const res = await api.request('/api/stats');
  assert.equal(res.status, 200);
  return res.body.leadsToday;
}

function sharedDatabase(t) {
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-'));
  const dbPath = join(dir, 'test.db');
  const servers = new Set();

  t.after(async () => {
    for (const api of servers) {
      await api.close();
    }
    rmSync(dir, { recursive: true, force: true });
  });

  return {
    async start() {
      const api = await startTestServer({ dbPath });
      servers.add(api);
      return api;
    },
    async stop(api) {
      await api.close();
      servers.delete(api);
    }
  };
}

async function submitLead(api) {
  const res = await api.request('/api/leads', {
    method: 'POST',
    body: enquiry
  });

  assert.equal(res.status, 201);
}

// Test 1: Application restart
test('lead counter survives a server restart', async (t) => {
  const setup = sharedDatabase(t);

  const a = await setup.start();

  await submitLead(a);
  assert.equal(await count(a), 1);

  await setup.stop(a);

  const b = await setup.start();

  assert.equal(await count(b), 1);
});

// Test 2: Multiple application instances
test('instances sharing a database return the same count', async (t) => {
  const setup = sharedDatabase(t);

  const a = await setup.start();
  const b = await setup.start();

  await submitLead(a);

  assert.equal(await count(a), 1);
  assert.equal(await count(b), 1);

  await submitLead(b);

  assert.equal(await count(a), 2);
  assert.equal(await count(b), 2);
});

// Test 3: IST date boundaries and midnight rollover
test('stats counts only leads from the current IST day', async (t) => {
  let now = new Date('2026-12-22T13:00:00Z');

  const api = await startTestServer({
    clock: () => now
  });

  t.after(api.close);

  const insert = api.db.prepare(`
    INSERT INTO leads (name, email, message, created_at)
    VALUES (?, ?, ?, ?)
  `);

  const timestamps = [
    '2026-12-21T18:29:59.999Z',
    '2026-12-21T18:30:00.000Z',
    '2026-12-22T08:30:00.000Z',
    '2026-12-22T18:29:59.999Z',
    '2026-12-22T18:30:00.000Z'
  ];

  timestamps.forEach((timestamp, i) => {
    insert.run(
      `Lead ${i}`,
      `lead${i}@test.example`,
      'Test enquiry',
      timestamp
    );
  });

  assert.equal(await count(api), 3);

  // Advance the clock to midnight IST.
  now = new Date('2026-12-22T18:30:00Z');

  assert.equal(await count(api), 1);
});