# Judge Q&A — Contractor Grievance & SLA Redressal Portal

25 concise, honest answers grounded in the actual codebase.

---

## Why This Stack

**1. Why TypeScript + Node/Express + React instead of Python/Django or Java/Spring?**
A single TypeScript monorepo (`apps/api` and `apps/web`) lets us share domain types, status/category constants, and strict linting (`eslint`) across backend and frontend with fast iteration and zero build-time impedance mismatch.

**2. Why MongoDB (replica set) instead of PostgreSQL?**
Grievance records naturally embed `assignedOfficers` snapshots (`{ l1, l2, l3 }`), `satisfactionRating`, and `internalNotes`/attachments in sibling collections while still supporting ACID multi-document transactions (`session.withTransaction`) on a replica set (`rs0`) for atomic state changes + hash-chained audit logs + outbox writes.

---

## Working-Day Convention

**3. How are working days and the 18:00 IST cutoff defined?**
In `apps/api/src/lib/workingCalendar.ts` and `apps/api/src/config/sla.ts` (`TIMEZONE: 'Asia/Kolkata'`, `BUSINESS_CUTOFF_HOUR: 18`), working days are Monday–Friday plus 1st, 3rd, and 5th Saturdays; Sundays, 2nd/4th Saturdays, and entries in `HolidayModel` are non-working. Submissions after `18:00:00` IST or on a non-working day roll forward to the next working day (`effectiveStartDate`), and `addWorkingDays(start, N)` lands at `18:00:00` IST on the Nth working day strictly after `start`.

**4. What happens if a grievance is submitted at 17:59 IST vs. 18:01 IST on a Friday?**
At `17:59` IST on Friday, Day 0 (`effectiveStartDate`) is that Friday. At `18:01` IST on Friday, Day 0 rolls forward to the next working day: if the next day is a 1st, 3rd, or 5th Saturday (not a holiday), Day 0 is that Saturday; if it is a 2nd or 4th Saturday (or holiday), Day 0 rolls forward to the next working day (e.g., Monday).

**5. Why is the acknowledgement deadline (`ackDeadline`) separate from `currentDeadline`?**
`ackDeadline` is 2 working days (`L1_ACKNOWLEDGE_WORKING_DAYS: 2`) and sets `ackOverdue: true` in `apps/api/src/lib/grievanceDto.ts` and on `/api/dashboard` when `status === 'Submitted'` and `clock.now() > ackDeadline`. Automatic escalation is driven only by `currentDeadline` (the resolve deadline) because the spec defines one escalation timer per level.

---

## How Pause Works

**6. How does pausing the SLA clock work when an officer requests info?**
When an officer transitions a grievance to `'Awaiting contractor'` (`transitionGrievanceStatus` in `apps/api/src/services/grievanceStateService.ts`), `grievance.pausedAt` is set to `await clock.now()`. While in `'Awaiting contractor'`, the escalation sweep excludes it (`status: { $ne: 'Awaiting contractor' }`).

**7. How is `currentDeadline` shifted when the contractor replies?**
On `'Awaiting contractor' -> 'Under review'`, `countPausedWorkingDays(grievance.pausedAt, now, holidays)` counts the working days spent paused, adds them to `totalPausedWorkingDays`, clears `pausedAt`, and shifts `currentDeadline` forward by `pausedDays` working days (`addWorkingDays`), while keeping `originalDeadline` untouched.

**8. Can a grievance be paused multiple times?**
Yes. Each `'Awaiting contractor' -> 'Under review'` cycle accumulates into `totalPausedWorkingDays` and shifts `currentDeadline` from its current value, while `originalDeadline` remains immutable for auditability.

---

## How Escalation Avoids Duplicates With Two Servers

**9. How do two API replicas (`api:4000`, `replicas: 2`) avoid double-escalating the same grievance?**
Three layers work together in `apps/api/src/services/escalationService.ts` and `apps/api/src/models/Escalation.ts`:
1. **Atomic claim:** `GrievanceModel.findOneAndUpdate` filters on `{ _id, currentLevel: expectedLevel, breached: false, currentDeadline: { $lte: now }, status: { $nin: [...] } }` inside a MongoDB transaction (`session.withTransaction`). Only one replica can match and mutate `currentLevel`.
2. **Unique compound index:** `escalationSchema.index({ grievanceId: 1, fromLevel: 1 }, { unique: true })` guarantees MongoDB rejects any duplicate escalation insert for the same `(grievanceId, fromLevel)`.
3. **Audit + Outbox in the same transaction:** Audit entries and notification outbox rows are written inside the same `session.withTransaction` block, so a failed/aborted claim writes nothing.

**10. What happens if both replicas run `runEscalationSweep()` at the exact same millisecond?**
Tested in `tests/escalation.test.ts` (`handles 5 concurrent sweeps via Promise.all with exactly one escalation`): one transaction claims the document and commits; the concurrent transaction either sees `findOneAndUpdate` return `null` or hits a MongoDB write conflict / duplicate key and aborts cleanly, leaving exactly 1 `Escalation` row.

**11. Why does `docker-compose.yml` run `API_REPLICAS:-2` behind Nginx?**
To prove in real E2E (`npm run e2e`) that Nginx round-robins `/api/*` across two stateless Express containers sharing MongoDB for sessions/data, `systemClock`, attachments, and atomic escalation sweeps.

---

## How Restart Is Handled

**12. What happens if an API container restarts while grievances are overdue or mid-sweep?**
Nothing is held in memory: `currentDeadline`, `currentLevel`, `pausedAt`, `resolvedAt`, and `systemClock` all live in MongoDB. On startup, `startScheduler()` (`apps/api/src/services/scheduler.ts`) runs an immediate catch-up `runEscalationSweep()` and then polls every `30_000ms` (30s); any missed deadline is caught without creating duplicates for already-escalated levels.

**13. What if the admin changes a routing rule after a grievance is already created?**
`POST /api/grievances` snapshots `{ l1, l2, l3 }` into `grievance.assignedOfficers` at creation time (`apps/api/src/routes/grievances.ts`). Updating `RoutingRuleModel` only affects newly created grievances, never in-flight ones.

---

## How Private Notes Are Protected

**14. How are internal notes and internal attachments kept hidden from contractors?**
- **Separate collections & visibility flags:** Internal notes live in `InternalNoteModel` (`internalNotes`), and attachments carry `visibility: 'public' | 'internal'`.
- **Route-level guards:** `POST`/`GET /api/grievances/:id/internal-notes` and `GET /api/internal-notes/:noteId` require `requireRole('l1_officer', 'l2_officer', 'l3_officer', 'admin')` (contractors get `403`).
- **Scoped reads:** `GET /api/grievances/:id` only queries `InternalNoteModel` and `visibility: 'internal'` attachments/audit entries when `req.user.role !== 'contractor'`.

**15. Can an officer from Package 2 read an internal note from Package 1 by guessing `:noteId`?**
No. `GET /api/internal-notes/:noteId` (`apps/api/src/routes/internalNotes.ts`) loads the note's `grievanceId`, loads the grievance, and applies the shared `canAccessGrievance(req.user!, grievance)` helper (`apps/api/src/lib/access.ts`), returning the exact same `404` (`INTERNAL_NOTE_NOT_FOUND`) whether the note doesn't exist or belongs to another package/level.

**16. Could private notes leak through CSV/Excel exports, PDFs, or notifications?**
No. `GET /api/grievances/export.csv`, `GET /api/grievances/export.xlsx`, and `GET /api/grievances/:id/acknowledgement.pdf` omit internal-note counts/text for contractors, and creating an internal note never enqueues a `NotificationOutbox` row. Verified in `tests/security.test.ts` and `tests/stretch.test.ts`.

---

## The Test Clock

**17. How does the test clock work across multiple API replicas?**
`clock.now()` in `apps/api/src/services/clock.ts` reads the `systemClock` document in MongoDB (`real`, `offset`, or `fixed` mode) with a `<= 1000ms` cache (`tests/clock.test.ts`). When an admin calls `POST /api/admin/clock/set`, `jump`, or `reset`, all replicas converge within 1 second.

**18. How do you guarantee no code accidentally calls `Date.now()` or `new Date()`?**
ESLint (`no-restricted-syntax`) and `apps/api/tests/noForbiddenDate.test.ts` scan `apps/api/src` and fail the build/tests if `Date.now()` or `new Date(...)` appears anywhere outside `clock.ts`.

**19. Is the test clock disabled in production?**
Yes. `/api/admin/clock/*` and `/api/dev/clock/*` are only mounted when `DEV_MODE=true` (`apps/api/src/app.ts`) and return `404` when `DEV_MODE=false` (verified in `tests/escalation.test.ts`).

---

## My Variant

**20. Which variant did you implement and why?**
No variant was assigned, so I implemented **Variant A (High-Value Escalation Bypass)**, isolated in `apps/api/src/lib/variantRules.ts` and configured via `SLA_CONFIG.HIGH_VALUE_THRESHOLD_INR: 2_500_000`.

**21. What exact rule does Variant A enforce?**
Grievances with `amount > 2,500,000` (strictly greater than ₹25 lakh; `2,500,000` itself stays at Level 1) skip Level 1 and start at `currentLevel: 2` with a 5-working-day resolution deadline (`L2_RESOLVE_WORKING_DAYS: 5`), still requiring L2 acknowledgement, snapshotting `{ l1, l2, l3 }`, and recording a `VARIANT_A_ROUTING` audit entry.

---

## What I Would Improve

**22. What would you improve first for a real production rollout?**
1. Move file attachments from MongoDB (`2 MB` cap) to S3/object storage with virus scanning and presigned downloads.
2. Add a background worker to drain `notificationOutbox` via a real SMTP/SES provider with retry/backoff and dead-letter handling.
3. Add distributed locking or a dedicated worker process for `runEscalationSweep` if scaling beyond a few API replicas.

**23. How would you improve the frontend and testing?**
Add browser-level Playwright tests (in addition to `scripts/e2e.mjs` HTTP E2E and Vitest API tests) and server-side pagination/filtering on `GET /api/grievances` for large datasets.

---

## Known Limitations

**24. What are the current known limitations in this demo build?**
- Attachments are capped at `2 MB` and stored in the `attachments` MongoDB collection.
- Emails are written to `notificationOutbox` (`channel: 'email'`) rather than actually sent via SMTP.
- `ackDeadline` sets `ackOverdue` and dashboard counts, but does not trigger automatic escalation on its own.
- `docker-compose.yml` defaults to `DEV_MODE=true`, `JWT_SECRET=dev-only-jwt-secret-change-me`, and publishes MongoDB port `27017:27017` for demo convenience (all documented in `README.md` under **Demo-Only Defaults**).

**25. What if a grievance is already breached at Level 3 — does anything else happen?**
No further escalation occurs: `escalationService.ts` marks `breached: true` and stops escalating (`currentLevel: 3`, `toLevel: null`), while surfacing it in the dashboard's `Breached (Past L3)` KPI and `breachRatePerOfficer` table.
