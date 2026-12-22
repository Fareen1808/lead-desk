# Incident 1: Missing leads in daily summary

## Investigation
I checked the digestWindow function and compared its
output under UTC and Asia/Kolkata using a fixed date.
The start timestamp differed by 5 hours and 30 minutes.

## Root cause
The start timestamp relied on the server's local
timezone, whereas the end timestamp explicitly used
the IST offset. Under UTC, this excluded the first
5.5 hours of the previous IST calendar day.

## Fix
Added the explicit +05:30 offset to the start timestamp
to make the calculation independent of the host timezone.

## Verification
Added unit and integration tests covering UTC, IST,
midnight boundaries and digest email contents.

Before the fix, 2 of the 3 new tests failed.
The UTC digest returned 1 lead instead of 3.

After the fix, all 7 tests passed.

## Incident 2: Dashboard counter resets

### Investigation
I traced the dashboard counter from Dashboard.jsx
to the /api/stats endpoint. The count was maintained
in an in-memory variable inside createApp().

I submitted a lead and observed the counter increase
from 0 to 1. After restarting the server, it returned
to 0 even though the lead remained in SQLite.

### Root cause
The counter depended on process-local state.
Multiple Lambda instances maintained independent
counters, and restarting an instance lost its state.

The day rollover was also checked only when a new
lead was submitted.

### Fix
Removed the in-memory counter and replaced it with
a parameterized SQL COUNT query against SQLite.

The query uses an inclusive start and exclusive end
for the current IST calendar day. This also handles
midnight rollover without requiring a new submission.

The API response format remains unchanged.

### Verification
Added three integration tests covering:
- Persistence across server restarts.
- Multiple instances sharing a temporary SQLite database.
- IST day boundaries and midnight rollover.

Verified that all three tests failed against the
original commit (5f0bd3d).

After the fix, all 10 tests passed under both UTC
and Asia/Kolkata environments.

The tests simulate independent application instances
locally rather than running on actual AWS Lambda.

## Incident 3: Slow leads list

### Investigation
I measured the local leads API response time across
five requests, with an average of approximately 17.4 ms.

While inspecting GET /api/leads, I found additional
database queries inside leads.map() for retrieving
owner information and counting notes.

Temporary logging confirmed 670 SQL executions for
401 leads, including authentication.

### Root cause
The endpoint used an N+1 query pattern.

Production uses a hosted SQLite database with roughly
10 ms of network latency per query. This results in
approximately 6.7 seconds of estimated database
round-trip overhead for 670 sequential queries.

### Fix
Replaced the individual owner lookups with a LEFT JOIN
and note-count queries with a correlated subquery.

Added indexes on notes(lead_id) and leads(created_at)
through a new migration.

EXPLAIN QUERY PLAN confirmed that the notes lookup
now uses a covering index and the temporary sorting
B-tree is no longer required for the tested admin query.

The existing response structure, ordering and access
scope conditions are retained.

### Verification
Added regression tests using 10 and 401 leads.

Before the fix:
- 10 leads: 18 queries.
- 401 leads: 670 queries.

After the fix:
- Both datasets require only 2 queries, including
  authentication.

Tests also verify owner names, null owners, note
counts, ordering and absence of duplicate lead rows.

All 12 tests passed.

The production latency improvement is estimated from
the documented network latency, not measured against
the actual hosted database.

Also added a regression test confirming that the
optimized query preserves existing administrator and
member access rules and rejects unauthenticated requests.

## Incident 4: Unauthorized lead access

### Investigation
I inspected leadScope() and found that managers
received the same unrestricted access as admins.

Using the sales manager account, the list returned
267 sales leads and 134 accounts leads.

I also accessed an accounts lead directly through
the detail endpoint and received HTTP 200.

### Root cause
The authorization policy incorrectly granted managers
access to all leads. The detail and note creation
endpoints also retrieved leads by ID without applying
team or ownership restrictions.

### Fix
Separated manager and admin permissions in leadScope().

Managers are restricted to their own team, while
existing admin and member permissions are retained.

Added a shared visibleLead() helper to enforce the same
authorization policy for lead details and note creation.

Inaccessible leads return 404, avoiding disclosure
of whether restricted records exist.
Added an explicit member-role check and a default
deny condition for unrecognized roles.

### Verification
Added three regression tests covering:
- Manager team isolation.
- Direct lead access restrictions.
- Unauthorized note creation.

All three tests failed before the fix.

After the fix, all 16 tests passed.

The existing demonstration authentication mechanism
is unchanged.

## Incident 5: Missing notes after migration

### Investigation
I inspected the notes table and found that all 399
existing notes had body values but null content values.

The API reads content as text, which explains why
the frontend displays empty notes.

### Root cause
Migration 003 incorrectly used IS NOT NULL when
copying body into the newly created content column.

The seed script also populated only the body column.

### Fix
Added migration 005 to backfill content from body
only where content is null.

Updated the seed script to populate both columns.
Migration 003 was left unchanged because it has
already been applied in production.

### Verification
Added regression tests for existing databases and
freshly seeded databases.

The tests verify that missing content is restored,
newer content is preserved, note relationships remain
unchanged, and migrations are not repeated.

Both regression tests failed before the fix.
All 19 tests passed after the fix.

## Incident 6: Duplicate leads and thank-you emails

### Investigation
I sent two concurrent requests with the same
submission_id. Both requests created separate leads
(IDs 402 and 403) and two thank-you emails.

The frontend already generated submission IDs, but
the backend did not enforce their uniqueness.

### Root cause
The backend sent the thank-you email before inserting
the lead, and submission_id had no unique constraint.

Concurrent requests were therefore processed as
independent submissions.

### Fix
Added migration 006 to enforce a unique index on
submission_id.

Historical duplicate records are preserved. The
earliest lead remains canonical, while duplicate
submission IDs are recorded in an audit table before
being cleared.

Updated the submission handler to perform an atomic
INSERT with ON CONFLICT DO NOTHING.

Only successful new inserts trigger a thank-you email.
Duplicate requests return the existing lead ID.

Clients without submission IDs remain supported.

Requests reusing a submission ID with a different
payload return HTTP 409 Conflict.

Identical retries return the canonical lead ID.
Original submission fields are compared using the
same normalization as insertion.

### Verification
Regression tests cover concurrent submissions,
sequential retries, retries after restart, distinct
submission IDs and historical duplicate migration.

Both regression tests failed before the fix.

After the fix, all 21 tests passed.

The local database contains an audit record linking
historical duplicate lead 403 to canonical lead 402.

Added a regression test for conflicting submission
payloads. It verifies that the original lead remains
unchanged, identical retries return its original ID,
and no additional leads or emails are created.

The final test suite contains 22 passing tests.

### Limitation
If an email provider fails after a successful lead
insertion, a retry does not resend the email.
Guaranteed delivery would require a reliable
transactional outbox or another delivery mechanism.

## Final verification

The completed repository was tested using a fresh
local clone without existing dependencies or database
files.

Verification results:
- npm ci: successful, zero vulnerabilities reported
- npm run seed: 5 users and 400 leads created
- npm run migrate: no pending migrations
- TZ=UTC npm test: 22 passed, 0 failed
- TZ=Asia/Kolkata npm test: 22 passed, 0 failed
- npm run build: successful

All six reported incidents are resolved.

Testing was performed locally using SQLite and the
simulated email outbox, not actual production
infrastructure.