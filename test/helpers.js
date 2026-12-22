import { openDb, migrate } from '../server/db.js';
import { createApp } from '../server/app.js';
import { createMailer } from '../server/lib/mailer.js';

// Uses an in-memory database by default, or a supplied database file.
export async function startTestServer({
  clock,
  dbPath = ':memory:'
} = {}) {
  const db = openDb(dbPath);

  migrate(db);

  const app = createApp({
    db,
    mailer: createMailer(db, { delayMs: 5 }),
    clock
  });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  const base = `http://127.0.0.1:${server.address().port}`;

  async function request(path, {
    method = 'GET',
    body,
    userId
  } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(userId ? { 'x-user-id': String(userId) } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });

    return {
      status: res.status,
      body: await res.json().catch(() => null)
    };
  }

  return {
    db,
    request,
    close: async () => {
      await new Promise((r) => server.close(r));
      db.close();
    }
  };
}

export function addUser(db, { id, role, team }) {
  db.prepare(
    'INSERT INTO users (id, name, email, role, team) VALUES (?, ?, ?, ?, ?)'
  ).run(
    id,
    `User ${id}`,
    `user${id}@test.example`,
    role,
    team
  );
}