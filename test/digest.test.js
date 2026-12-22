import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../server/db.js';
import {
  digestWindow,
  runDigest
} from '../server/lib/digest.js';

function setTimezone(t, timezone) {
  const originalTZ = process.env.TZ;
  process.env.TZ = timezone;

  t.after(() => {
    if (originalTZ === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTZ;
    }
  });
}

const now = new Date('2026-12-22T03:30:00Z');

// Unit test
test('digest window uses IST boundaries on a UTC server', (t) => {
  setTimezone(t, 'UTC');

  const { ymd, start, end } = digestWindow(now);

  assert.equal(ymd, '2026-12-21');
  assert.equal(start.toISOString(), '2026-12-20T18:30:00.000Z');
  assert.equal(end.toISOString(), '2026-12-21T18:29:59.999Z');
});

// Integration tests
for (const timezone of ['UTC', 'Asia/Kolkata']) {
  test(`digest includes correct leads under ${timezone}`, async (t) => {
    setTimezone(t, timezone);

    const db = openDb(':memory:');
    t.after(() => db.close());

    migrate(db);

    const insert = db.prepare(`
      INSERT INTO leads (name, email, message, created_at)
      VALUES (?, ?, ?, ?)
    `);

    const timestamps = [
      '2026-12-20T18:29:59.999Z',
      '2026-12-20T18:30:00.000Z',
      '2026-12-20T20:30:00.000Z',
      '2026-12-21T18:29:59.999Z',
      '2026-12-21T18:30:00.000Z'
    ];

    const ids = timestamps.map((timestamp, i) => {
      const result = insert.run(
        `Lead ${i}`,
        `lead${i}@test.example`,
        'Test enquiry',
        timestamp
      );

      return Number(result.lastInsertRowid);
    });

    const emails = [];

    const mailer = {
      async send(email) {
        emails.push(email);
      }
    };

    const result = await runDigest(db, mailer, now);

    assert.equal(result.date, '2026-12-21');
    assert.equal(result.count, 3);

    assert.deepEqual(
      result.leads.map(lead => lead.id),
      ids.slice(1, 4)
    );

    assert.equal(emails.length, 1);
    assert.equal(emails[0].subject, 'Lead summary for 2026-12-21');
    assert.match(emails[0].body, /3 new leads on 2026-12-21/);
  });
}