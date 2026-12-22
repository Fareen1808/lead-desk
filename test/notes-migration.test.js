import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  cpSync,
  rmSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../server/db.js';

// Test existing databases with migration 003 already applied.
test('corrective migration restores missing note content', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-notes-'));
  const migrations = join(dir, 'migrations');

  mkdirSync(migrations);

  const db = openDb(':memory:');

  t.after(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function copyMigration(file) {
    cpSync(
      new URL(`../server/migrations/${file}`, import.meta.url),
      join(migrations, file)
    );
  }

  copyMigration('001_init.sql');
  copyMigration('002_notes.sql');

  migrate(db, migrations);

  db.prepare(`
    INSERT INTO users (id, name, email, role, team)
    VALUES (1, 'Test User', 'user@test.example', 'admin', 'sales')
  `).run();

  db.prepare(`
    INSERT INTO leads (id, name, email, message)
    VALUES (1, 'Test Lead', 'lead@test.example', 'Test')
  `).run();

  db.prepare(`
    INSERT INTO notes (lead_id, author_id, body)
    VALUES (1, 1, 'Original note')
  `).run();

  copyMigration('003_notes_content.sql');
  copyMigration('004_query_indexes.sql');

  migrate(db, migrations);

  // Reproduce the existing migration bug.
  assert.equal(
    db.prepare('SELECT content FROM notes').get().content,
    null
  );

  // Simulate a newer note with updated content.
  db.prepare(`
    INSERT INTO notes (lead_id, author_id, body, content)
    VALUES (1, 1, 'Old version', 'Newer version')
  `).run();

  const before = db.prepare(`
    SELECT id, lead_id, author_id, body, created_at
    FROM notes ORDER BY id
  `).all();

  // Apply remaining migrations.
  migrate(db);

  const notes = db.prepare(`
    SELECT content FROM notes ORDER BY id
  `).all();

  assert.deepEqual(
    notes.map(n => n.content),
    ['Original note', 'Newer version']
  );

  // Ensure existing data and relationships are preserved.
  assert.deepEqual(
    db.prepare(`
      SELECT id, lead_id, author_id, body, created_at
      FROM notes ORDER BY id
    `).all(),
    before
  );

  // Ensure applied migrations are not run again.
  assert.deepEqual(migrate(db), []);
});

// Test notes created by the fresh database seed.
test('fresh seed populates content for every note', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lead-desk-seed-'));
  const dbPath = join(dir, 'test.db');

  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  execFileSync(
    process.execPath,
    [fileURLToPath(new URL('../server/seed.js', import.meta.url))],
    {
      env: { ...process.env, DB_PATH: dbPath }
    }
  );

  const db = openDb(dbPath);

  try {
    const result = db.prepare(`
      SELECT COUNT(*) AS total,
             COUNT(content) AS populated
      FROM notes
    `).get();

    assert.ok(result.total > 0);
    assert.equal(result.populated, result.total);
  } finally {
    db.close();
  }
});