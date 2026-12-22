import { test } from 'node:test';
import assert from 'node:assert/strict';
import { digestWindow } from '../server/lib/digest.js';

test('digest window uses IST boundaries on a UTC server', (t) => {
  const originalTZ = process.env.TZ;
  process.env.TZ = 'UTC';

  t.after(() => {
    if (originalTZ === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTZ;
    }
  });

  const now = new Date('2026-12-22T03:30:00Z');
  const { ymd, start, end } = digestWindow(now);

  assert.equal(ymd, '2026-12-21');
  assert.equal(start.toISOString(), '2026-12-20T18:30:00.000Z');
  assert.equal(end.toISOString(), '2026-12-21T18:29:59.999Z');
});
