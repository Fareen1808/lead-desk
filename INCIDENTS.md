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